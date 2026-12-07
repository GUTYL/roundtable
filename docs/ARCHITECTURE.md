# Roundtable（圆桌）系统架构与核心机制指南

本文档面向开发者与深度使用者，系统阐述 **Roundtable** 的整体分层架构、核心状态机、多协议控场编排、第一人称上下文投影、数据存储模型以及二次开发扩展路径。

> 领域术语约定请参阅 [`../GLOSSARY.md`](../GLOSSARY.md)，关键设计取舍背景请参阅 [`./adr/`](./adr/)。

---

## 1. 设计哲学与架构总览

Roundtable 采用 **本地优先、零外部运行时依赖（Bun + 内置 `bun:sqlite` + 原生 TypeScript 前端）** 的全栈单进程架构：

1. **后端常驻持有状态机**：发言接力循环、隐式调度器与工具执行全部驻留在 Bun 服务端（[ADR 0004](./adr/0004-server-resident-relay-engine-with-bun-sqlite.md)），刷新浏览器或跨群切换绝不断流，API 密钥亦不会暴露在前端存储中。
2. **中心化裁判 + 混合串并发编排**：由轻量级隐式调度器统一决定发言权归属（[ADR 0001](./adr/0001-centralized-moderator-scheduling.md)）；共享上下文环节严格串行防踩踏，互不可见的议会盲答首轮并发执行降延迟（[ADR 0002](./adr/0002-strict-sequential-speaking-turns.md)）。
3. **单线对称上下文 + 无损分支克隆**：单个群聊内部保持唯一公开时间线以确保消息回退与文档快照严格对齐；多路径平行对比通过派生独立 **分支群聊** 实现（[ADR 0005](./adr/0005-flat-room-isolated-timeline.md)）。

### 1.1 系统分层架构图

```mermaid
flowchart TB
  subgraph Client["浏览器三栏工作台 (src/client)"]
    UI["左栏：群聊导航 / 角色库 / 模型设置<br/>中栏：流式时间线 / 控场进度条 / @点名与文件附件输入区<br/>右栏：多标签共享文档 (预览·编辑·行级Diff) / 在场阵容"]
    MD["GFM Markdown & 行级 LCS Diff 渲染器<br/>(src/client/markdown.ts)"]
    APIClient["REST 请求客户端 & EventSource 自动重同步<br/>(src/client/api.ts, main.ts)"]
    UI --> MD
    UI --> APIClient
  end

  subgraph Server["Bun 常驻服务端 (src/server)"]
    Router["HTTP REST API & SSE 实时广播路由<br/>(src/server/app.ts)"]
    Relay["发言接力核心引擎 RelayEngine<br/>(domain/relayEngine.ts)"]
    Mod["中心化隐式调度器 Moderator<br/>(domain/moderator.ts)"]
    Proj["第一人称视角投影 & 防抢答流式守卫<br/>(domain/projection.ts)"]
    Mentions["代码/引用免疫 @点名解析器<br/>(domain/mentions.ts)"]
    Cast["智能组局推荐引擎<br/>(domain/casting.ts)"]
    Adapter["多协议流式大模型与工具适配器<br/>(domain/llmAdapter.ts)"]
    WebTools["联网搜索与防 SSRF 网页抓取<br/>(domain/webTools.ts)"]
    DB[("单文件 SQLite (WAL 模式)<br/>(src/server/db.ts)")]

    Router --> Relay
    Router --> Cast
    Router --> DB
    Relay --> Mod
    Relay --> Proj
    Relay --> Mentions
    Relay --> Adapter
    Relay --> WebTools
    Relay --> DB
  end

  subgraph External["外部模型与检索生态"]
    LLM["OpenAI / Anthropic / Gemini / DeepSeek<br/>Qwen / Kimi / GLM / SiliconFlow / Grok / Ollama / Demo"]
    Search["Tavily / Serper / Exa / DuckDuckGo"]
  end

  APIClient <-->|"HTTP JSON + SSE (/api/events)"| Router
  Adapter <-->|"Streaming SSE + Tool Calls"| LLM
  WebTools <-->|"HTTPS (公网安全校验)"| Search
```

---

## 2. 核心领域机制详解

### 2.1 发言接力状态机（Relay Lifecycle）

每个 **群聊**（`Room`）拥有独立的状态机，由 `RelayEngine` 在内存中按 `roomId` 隔离驱动，并将实时状态持久化至 SQLite：

```mermaid
stateDiagram-v2
  [*] --> idle: 新建群聊 / 服务启动自动恢复
  idle --> running: 群主发送消息 / 点击「继续深挖」/ 手动「点他发言」
  running --> running: 串行下一棒 (点名队列优先 -> 调度器选人)<br/>或 议会盲答并发批次完成转入主笔合议
  running --> running: 群主中途发新消息 (pendingHostInterrupt)<br/>当前句自然收尾后清空旧队列重排
  running --> idle: 调度器判定收敛 (yield) / 轮询或合议结束 / 群主点击「立即停止」
  running --> paused_limit: 连续 AI 发言达到单轮上限 (maxRelayTurns)
  running --> paused_error: 单个 Agent 模型超时 / 限流 / 报错
  paused_limit --> running: 群主发新消息 / 点击「继续讨论」/ 手动「点他发言」
  paused_error --> running: 一键重试 / 临时换模重试 (swap_model) / 跳过该角色 (skip)
```

- **柔和收尾插队（Soft Host Interrupt）**：当 `relayStatus === "running"` 时，群主直接发送新消息不会粗暴截断正在生成的半句话，而是置位 `pendingHostInterrupt = true` 并清空旧排队。当前发言者一结束，循环立即围绕群主最新指示重新规划队列。
- **立即强停（Hard Stop）**：触发当前活跃 `AbortController.abort()`（在并发盲答阶段会同时中断同批次所有流），将未完成消息标记为 `interrupted`，立即归还话语权。
- **单点容错与热换模**：某个角色绑定的供应商限流或断连时，群聊安全停在 `paused_error` 并保留剩余排队名单（`remainingQueueIds`），支持临时指定备用模型跑完本轮或永久改绑模型。

### 2.2 四种讨论与控场协议

| 协议 (`DiscussionMode`) | 队列生成与调度路径 | 上下文可见性与工具权限 |
| :--- | :--- | :--- |
| **`free`（自由交锋）** | 显式 `@点名` / `@全体` 优先入队（双角色连续往复互 `@` 超 4 轮自动收回裁判权）；队列为空时由 `Moderator` 结合近期消息、阶段摘要与共享文档动态选人或 `yield` | 全员公开可见；开放全部共享文档读写工具与联网工具 |
| **`council`（议会盲答）** | `buildCouncilQueue` 将非主笔专家编入首轮盲答批次，结构化主笔（或首位角色）置于末棒 | **盲答阶段**：屏蔽同轮其他 Agent 发言、禁用共享文档写工具，**多角色并发流式作答**；**合议阶段**：解锁全部盲答原文与文档工具，由主笔串行横向裁定 |
| **`debate`（红蓝辩论）** | 自动识别挑刺/风控角色与正向建构角色，按 `🟦 正方建构` ⇄ `🟥 反方质询` 多轮交替抗辩，末棒调度主笔执行 `⚖️ 辩论收敛` | 全员公开可见；注入显式正反立场指令，拒绝和稀泥折中，末棒输出多维权衡矩阵 |
| **`round_robin`（全员轮询）** | 跳过调度器模型调用，严格按 `room_cast` 阵容顺序每人依次发言一轮后自动回到 `idle` | 全员公开可见；忽略 Agent 发言中的二级 `@` 扩展，确保严格一轮表态 |

#### 议会盲答（`council`）并发隔离与合议时序图

```mermaid
sequenceDiagram
  actor Host as 👤 群主
  participant Engine as RelayEngine
  participant Experts as 🙈 专家 A / B / C (并发盲答)
  participant Scribe as ⚖️ 结构化主笔 (合议裁定)
  participant Doc as 📄 共享文档 (SQLite)

  Host->>Engine: 发送议题提问
  Engine->>Engine: 按阵容顺序预分配确定性消息序号 (#2, #3, #4)
  par 互不可见隔离态并发流式生成 (禁用文档写工具)
    Engine->>Experts: 专家 A 仅见群主提问与前序历史
    Engine->>Experts: 专家 B 仅见群主提问与前序历史
    Engine->>Experts: 专家 C 仅见群主提问与前序历史
  end
  Experts-->>Engine: 各自独立完成盲答并实时推送 SSE 增量
  Engine->>Scribe: 解锁 #2/#3/#4 全部盲答原文 + 开放共享文档工具
  Scribe->>Doc: create_artifact / patch_artifact 沉淀真共识与分歧矩阵
  Scribe-->>Host: 输出合议裁定结论，状态切回 idle 等待拍板
```

### 2.3 第一人称动态视角投影与精准防抢答

多智能体共用同一聊天历史时，若把其他 AI 的历史发言也作为 `assistant` 角色传给大模型，模型极易发生**人设串味**或**在一次回复里替多个角色写台词**（[ADR 0003](./adr/0003-per-agent-first-person-message-projection.md)）。

`buildFirstPersonContext`（[`src/server/domain/projection.ts`](../src/server/domain/projection.ts)）在每次调用前按当前发言者的身份动态翻转消息角色：

- **当前发言 Agent 自己的历史发言** ➔ `role: "assistant"`（且彻底剥离所有角色的内部 `reasoning` 思考链，互不泄露）。
- **群主发言** ➔ `role: "user"`，内容前缀 `[群主]: ...`。
- **其他同群 Agent 发言** ➔ `role: "user"`，内容前缀 `[林岚（产品负责人）]: ...`。
- **共享文档变更通知** ➔ `role: "user"`，内容前缀 `[共享文档动态]: ...`。
- 相邻同为 `user` 的消息块自动合并，确保严格满足 Anthropic / Gemini 等协议的 `user` / `assistant` 交替约束。

同时，流式输出管道挂载 `ImpersonationStreamGuard`：
1. 自动剥离模型在开头多余输出的 `[自己的名字]:` 前缀；
2. 一旦检测到伪造同群其他成员或群主署名的台词头（如 `[林岚]:`、`陆锋（红队挑刺官）：` 或独立成段的 `林岚：我认为...`），立即截断后续伪造流并提前结束本回合；
3. 对正常的 Markdown 结构化分工列表（如 `**林岚**：负责需求边界`、`- 陆锋：补充压测用例`）予以放行，避免误杀。

### 2.4 Token 预算感知的三段式上下文治理

为兼顾前端完整历史回溯与大模型上下文窗口效率，传入模型的上下文由三部分组成：

1. **早期阶段摘要（`StageSummary`）**：当未归档消息条数达到阈值（默认 `20` 条）**或**未归档正文累计达到 `10,000` 估算 Token 时，`compactRoomHistoryIfNeeded` 自动调用轻量调度器模型将早期对话提炼为 350 字以内的结构化摘要（群主硬约束 + 已达成共识 + 未决分歧），前端顶部以可折叠横幅透明展示。
2. **近期逐字原文（Recent Verbatim Messages）**：保留 `upToSeq` 之后的近期完整交锋细节。
3. **当前共享文档状态（`Artifacts`）**：注入 System Prompt；当多份文档总字数超过 `24,000` 字符时，超长单篇文档自动截断至前 `10,000` 字符预览，并引导 Agent 按需调用 `read_artifact` 读取完整原文后再执行精确 `patch_artifact`（拒绝重复歧义片段并原样保留 `$` 等特殊字符）。

---

## 3. 数据存储与快照分支模型

系统使用 `bun:sqlite` 单文件数据库（默认 `data/roundtable.sqlite`，开启 `WAL` 并发读写与外键级联清理），启动时自动执行幂等 Schema 迁移与环境变量密钥同步。

```mermaid
erDiagram
  PROVIDERS {
    text id PK
    text protocol "openai | anthropic | gemini | demo"
    text base_url
    text api_key
    text models_json
    int enabled
  }
  AGENTS {
    text id PK
    text name
    text title
    text system_prompt
    text strengths_json
    text provider_id
    text model
    real temperature
    int allow_web_search
    text scope "roster | ephemeral"
    text origin_room_id
  }
  ROOMS {
    text id PK
    text title
    text topic
    text discussion_mode "free | council | debate | round_robin"
    int max_relay_turns
    text relay_status "idle | running | paused_limit | paused_error"
    text queued_speaker_ids_json
    int relay_turn_count
  }
  ROOM_CAST {
    text room_id PK, FK
    text agent_id PK, FK
    int position
  }
  MESSAGES {
    text id PK
    text room_id FK
    int seq
    text sender_type "host | agent | artifact_notice"
    text content
    text reasoning
    text mentions_json
    text artifact_changes_json
    text meta_json
    text status
  }
  ARTIFACTS {
    text id PK
    text room_id FK
    text title
    text content
    int current_version
  }
  ARTIFACT_SNAPSHOTS {
    text id PK
    text artifact_id
    text room_id FK
    int version
    text message_id "关联触发此快照的消息节点"
    text action
    text content
  }
  STAGE_SUMMARIES {
    text id PK
    text room_id FK
    int up_to_seq
    text summary_text
  }

  ROOMS ||--o{ ROOM_CAST : "在场阵容"
  AGENTS ||--o{ ROOM_CAST : "参会"
  ROOMS ||--o{ MESSAGES : "单线消息流"
  ROOMS ||--o{ ARTIFACTS : "当前共享文档"
  ARTIFACTS ||--o{ ARTIFACT_SNAPSHOTS : "历史版本链"
  MESSAGES |o--o{ ARTIFACT_SNAPSHOTS : "消息绑定快照"
  ROOMS ||--o{ STAGE_SUMMARIES : "阶段压缩摘要"
```

- **回退重来联动回滚（`truncateMessagesFromSeq`）**：裁剪 `seq >= N` 的消息时，若勾选联动回滚文档，事务会自动剔除绑定在这些被删消息上的 `artifact_snapshots`，并将每份 `artifacts` 精确还原到节点 `N` 之前的最后一个快照版本（若文档是在 `N` 之后才新建的，则一并清理）。
- **无损分支探索（`forkRoomFromMessage`）**：在事务内克隆新 `Room`、复制 `seq <= N` 的消息与阶段摘要、独立克隆 `ephemeral` 临时角色（避免原群删除时牵连分支群），并根据快照链精确重建截至节点 `N` 时刻的共享文档状态。

---

## 4. 大模型协议适配与工具安全边界

### 4.1 四协议统一流式与 `5 + 1` 工具调用闭环

[`src/server/domain/llmAdapter.ts`](../src/server/domain/llmAdapter.ts) 在零第三方 SDK 依赖下原生实现了四大协议的流式 SSE 解析与多轮 Function/Tool Calling：

- **`openai` 协议**：覆盖 OpenAI、DeepSeek、百炼 Qwen、Kimi、智谱 GLM、硅基流动、xAI Grok、OpenRouter、Ollama 及任意中转站，支持流式 `reasoning_content` 与 `tool_calls` 分片拼接。
- **`anthropic` 协议**：原生支持 `/v1/messages` 流式块解析，在多轮工具回调中完整保留 `thinking` 与 `signature` 签名块。
- **`gemini` 协议**：原生支持 `:streamGenerateContent?alt=sse`，在多轮 `functionCall` / `functionResponse` 往返中完整保留 `thought` 与 `thoughtSignature` 字段。
- **`demo` 协议**：内置离线演练模拟器，按角色头衔、专长与当前阶段（盲答/合议/辩论/自由交锋）模拟流式思考链、互相 `@点名`、Markdown 决策矩阵与共享文档创建/打补丁。
- **末轮保底汇总机制**：单回合最多允许连续执行 `5` 轮工具调用；若第 5 轮仍触发了工具，第 `6` 轮自动剥离 `tools` 定义发起保底汇总请求，确保 Agent 必定输出自然语言结论而不会“只调工具不说话”。

### 4.2 内置 Agent 工具集与 SSRF 防护

| 工具名称 | 开放条件 | 职责与安全约束 |
| :--- | :--- | :--- |
| `create_artifact` | 非议会盲答阶段 | 新建 Markdown 共享文档（若存在同名文档则平滑转为新快照更新） |
| `patch_artifact` | 非议会盲答阶段 | 精确子串唯一匹配局部替换（拒绝多处匹配歧义，规避 `$` 替换转义污染） |
| `rewrite_artifact` | 非议会盲答阶段 | 全量重写指定共享文档并生成新快照 |
| `read_artifact` | 非议会盲答阶段 | 读取被上下文预算截断的超长共享文档完整原文 |
| `web_search` | `agent.allowWebSearch === true` | 按全局配置调用 Tavily / Serper / Exa 或免密钥 DuckDuckGo 检索并记录 `WebCitation` |
| `read_webpage` | `agent.allowWebSearch === true` | `isSafePublicHttpUrl` 校验拦截非 HTTP(S)、`localhost`、`127.0.0.0/8`、RFC1918 私网、IPv6 回环/链路本地、云元数据 IP（`169.254.169.254`）及重定向内网逃逸，过滤非文本二进制响应 |

---

## 5. HTTP REST API 与 SSE 事件契约速查

### 5.1 核心 REST 路由（`src/server/app.ts`）

- **初始化与实时流**
  - `GET /api/bootstrap`：一次性拉取脱敏后的全局设置、供应商列表、角色库与群聊列表。
  - `GET /api/events`：建立长连接 SSE 实时事件流（每 15s 心跳保活，前端断线重连后自动调用 `bootstrap` + `getRoomDetail` 对齐状态）。
- **模型供应商与全局设置**
  - `PUT /api/settings`：更新全局默认模型、调度器模型、接力上限、摘要阈值与搜索后端。
  - `POST /api/providers` / `DELETE /api/providers/:id`：新增、修改或删除自定义供应商。
  - `POST /api/providers/fetch-models`：在线拉取供应商远端 `/models` 真实可用模型列表。
  - `POST /api/providers/test`：发起连通性探针测试并返回端到端耗时。
- **角色库与智能组局**
  - `GET /api/roster` / `POST /api/roster` / `DELETE /api/roster/:id`：管理跨群复用角色库。
  - `PUT /api/agents/:id` / `POST /api/agents/:id/promote`：更新角色配置（实时广播至所在群聊）或将群内临时角色收编入库。
  - `GET /api/roster/export` / `POST /api/roster/import`：角色库 JSON 导入导出。
  - `POST /api/casting/recommend`：根据议题智能匹配现有角色并按需草拟临时特邀专家。
- **群聊生命周期与控场**
  - `GET /api/rooms` / `POST /api/rooms` / `GET /api/rooms/:id` / `PATCH /api/rooms/:id` / `DELETE /api/rooms/:id`：群聊 CRUD 与协议/议题动态修改。
  - `POST /api/rooms/:id/cast` / `DELETE /api/rooms/:id/cast/:agentId`：讨论中途动态拉人或移出阵容。
  - `POST /api/rooms/:id/messages`：发送群主消息（运行中自动转为柔和收尾插队）。
  - `POST /api/rooms/:id/nudge` / `stop` / `continue` / `recover` / `regenerate` / `compact`：手动点将、强停、续聊、异常恢复（重试/跳过/换模）、重生成末条回复、手动提炼阶段摘要。
  - `GET /api/rooms/:id/messages/:msgId/rollback-check` / `POST .../rollback`：检查受影响文档数并执行回退。
  - `POST /api/rooms/:id/fork`：从指定历史消息节点无损克隆 **分支群聊**。
  - `GET /api/rooms/:id/export`：导出包含共享文档产物与完整对话纪要的 Markdown 报告。
- **共享文档与版本快照**
  - `POST /api/rooms/:id/artifacts` / `PUT .../artifacts/:artId` / `DELETE .../artifacts/:artId`：手动新建、保存或删除共享文档。
  - `GET .../artifacts/:artId/snapshots` / `POST .../artifacts/:artId/restore`：查看快照历史或一键恢复指定历史版本。

### 5.2 SSE 服务端推送事件（`ServerEvent`）

| 事件 `type` | 触发时机与前端行为 |
| :--- | :--- |
| `room_updated` | 群聊状态（运行/暂停/报错/队列/控场理由/阵容）变更，更新左栏卡片、顶栏与底部进度条 |
| `message_created` | 新消息入库（群主发言、Agent 开始流式生成、文档变更通知），非活跃群聊累加未读角标 |
| `message_delta` | 流式推送 `contentDelta`、`reasoningDelta`、`citation` 或 `artifactChange`，前端通过 `requestAnimationFrame` 帧级合并原地更新 DOM（保持已展开的思考链抽屉不折叠） |
| `message_completed` | 单条发言完成或中断，写入耗时与 Token 统计并渲染消息操作栏 |
| `message_deleted` | 并发批次中空内容的异常占位消息被清理，精准移除对应 DOM 节点 |
| `messages_truncated` | 时间线回退或重生成，裁剪 `seq >= fromSeqInclusive` 的消息 |
| `artifact_updated` / `artifacts_reloaded` | 共享文档新增、修订或随消息联动回滚，实时刷新右栏预览与 `@` 快捷引用胶囊 |
| `summary_updated` | 阶段摘要生成或随回退清理，刷新顶栏摘要折叠横幅 |

---

## 6. 二次开发与扩展指南

1. **新增预置专家角色或智能组局蓝图**：
   - 全局默认种子角色定义在 [`src/server/seed.ts`](../src/server/seed.ts) 的 `SEED_ROSTER_AGENTS`；
   - 离线启发式特邀角色蓝图定义在 [`src/server/domain/casting.ts`](../src/server/domain/casting.ts) 的 `SPECIALIST_BLUEPRINTS`。
2. **为 Agent 扩展自定义工具（如代码执行、数据库查询或 MCP 桥接）**：
   - 在 [`src/server/domain/relayEngine.ts`](../src/server/domain/relayEngine.ts) 的 `buildAgentTools` 中追加 `ToolDefinition` Schema 与 `executeTool` 分支；
   - 在 [`src/server/domain/projection.ts`](../src/server/domain/projection.ts) 的 `toolGuidanceLines` 中补充一行简明调用时机提示即可自动对 OpenAI / Anthropic / Gemini 全协议生效。
3. **修改前端工作台后构建与测试**：
   ```bash
   # 重新打包浏览器端产物 (src/client/main.ts -> public/app.js)
   bun run build:client

   # 运行全套领域单元与端到端集成测试
   bun test
   ```
