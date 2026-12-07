import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderMarkdownHtml } from "../src/client/markdown";
import { createAppHandler } from "../src/server/app";
import { AppDatabase } from "../src/server/db";
import { DsmlStreamExtractor, parseDsmlToolCalls } from "../src/server/domain/llmAdapter";
import { parseMentionsFromText } from "../src/server/domain/mentions";
import { buildFirstPersonContext, ImpersonationStreamGuard } from "../src/server/domain/projection";
import { RelayEngine } from "../src/server/domain/relayEngine";
import { executeReadWebpage, isSafePublicHttpUrl } from "../src/server/domain/webTools";
import type { Agent } from "../src/shared/types";

function makeSampleCast(): Agent[] {
  const now = new Date().toISOString();
  return [
    {
      id: "ag-arch-short",
      name: "架构",
      avatar: "🧱",
      color: "#334155",
      title: "基础顾问",
      systemPrompt: "你是基础顾问。",
      strengths: ["基础"],
      providerId: null,
      model: null,
      temperature: 0.5,
      allowWebSearch: false,
      scope: "roster",
      originRoomId: null,
      createdAt: now,
    },
    {
      id: "ag-arch-full",
      name: "系统架构师",
      avatar: "🏗️",
      color: "#0f766e",
      title: "首席架构",
      systemPrompt: "你是首席架构师。",
      strengths: ["架构"],
      providerId: null,
      model: null,
      temperature: 0.5,
      allowWebSearch: false,
      scope: "roster",
      originRoomId: null,
      createdAt: now,
    },
    {
      id: "ag-red",
      name: "陆锋",
      avatar: "🔥",
      color: "#dc2626",
      title: "红队挑刺官",
      systemPrompt: "你是红队。",
      strengths: ["安全"],
      providerId: null,
      model: null,
      temperature: 0.6,
      allowWebSearch: false,
      scope: "roster",
      originRoomId: null,
      createdAt: now,
    },
  ];
}

async function waitForRoomIdle(db: AppDatabase, roomId: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const room = db.getRoom(roomId);
    if (room && room.relayStatus !== "running") {
      return;
    }
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 40));
  }
  throw new Error(`等待群聊 ${roomId} 接力收敛超时`);
}

describe("Mention parser", () => {
  test("matches longest cast names in order while ignoring code blocks, quotes, and self", () => {
    const cast = makeSampleCast();
    const sampleInput = [
      "请 @系统架构师 先评估，再请 @陆锋 挑刺。",
      "> @架构 这行是引用块不应触发",
      "`@架构` 以及代码块：",
      "```ts",
      "const tag = '@全体 @架构';",
      "```",
      "另外 @不存在的人 也不应被识别。",
    ].join("\n");

    const parsed = parseMentionsFromText(sampleInput, cast, "ag-arch-short");
    expect(parsed.mentionAll).toBe(false);
    expect(parsed.mentionIds).toEqual(["ag-arch-full", "ag-red"]);
  });

  test("recognizes @全体 keyword outside code blocks", () => {
    const cast = makeSampleCast();
    const parsed = parseMentionsFromText("@全体 大家依次谈谈看法", cast);
    expect(parsed.mentionAll).toBe(true);
  });
});

describe("First-person projection and anti-impersonation guard", () => {
  test("maps only speaking agent turns to assistant and hides private reasoning", () => {
    const db = new AppDatabase(":memory:");
    const roster = db.listRosterAgents();
    const lead = roster[0]!;
    const architect = roster[1]!;
    const room = db.createRoom({
      title: "投影测试",
      topic: "测试多角色第一人称视角",
      rosterAgentIds: [lead.id, architect.id],
    });

    db.createMessage({
      roomId: room.id,
      senderType: "host",
      senderId: "host",
      senderName: "群主",
      senderAvatar: "👤",
      senderColor: "#000",
      content: "请讨论架构边界",
      status: "complete",
    });
    db.createMessage({
      roomId: room.id,
      senderType: "agent",
      senderId: lead.id,
      senderName: lead.name,
      senderAvatar: lead.avatar,
      senderColor: lead.color,
      content: "我建议先聚焦核心闭环。",
      reasoning: "这段内部机密思考绝不能泄露给其他角色",
      status: "complete",
    });
    db.createMessage({
      roomId: room.id,
      senderType: "agent",
      senderId: architect.id,
      senderName: architect.name,
      senderAvatar: architect.avatar,
      senderColor: architect.color,
      content: "我主张使用单文件 SQLite。",
      reasoning: "架构师自己的思考",
      status: "complete",
    });

    const projected = buildFirstPersonContext({
      room,
      speakingAgent: architect,
      cast: room.cast,
      messages: db.listMessages(room.id),
      artifacts: [],
      stageSummary: null,
      hasArtifactTools: true,
      hasWebTools: false,
    });

    expect(projected.turns.length).toBe(3);
    expect(projected.turns[0]!.role).toBe("user");
    expect(projected.turns[0]!.content).toContain(`[群主]: 请讨论架构边界`);
    expect(projected.turns[0]!.content).toContain(`[${lead.name}`);
    expect(projected.turns[0]!.content).not.toContain("这段内部机密思考绝不能泄露给其他角色");
    expect(projected.turns[1]!.role).toBe("assistant");
    expect(projected.turns[1]!.content).toBe("我主张使用单文件 SQLite。");
    expect(projected.turns[2]!.role).toBe("user");
  });

  test("ImpersonationStreamGuard strips self prefix and truncates forged peer lines", () => {
    const guard = new ImpersonationStreamGuard("周澈", ["林岚", "陆锋"]);
    const chunks = [
      "[周澈]: 我认为状态机必须放在后端。",
      "\n这样切群不会断流。\n",
      "[林岚]: 我完全同意周澈的说法！",
    ];
    let halted = false;
    let collected = "";
    for (const part of chunks) {
      const res = guard.push(part);
      collected += res.safeDelta;
      if (res.impersonationDetected) {
        halted = true;
        break;
      }
    }
    const tail = guard.flush();
    collected += tail.safeDelta;

    expect(halted || tail.impersonationDetected).toBe(true);
    expect(tail.finalContent).toBe("我认为状态机必须放在后端。\n这样切群不会断流。");
    expect(tail.finalContent).not.toContain("林岚");
  });
});

describe("End-to-end RelayEngine, Smart Casting, Artifact Snapshots, Rollback & Error Recovery", () => {
  test("executes sequential relay, creates artifacts, promotes ephemeral agent, and rolls back snapshots", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });
    const relay = new RelayEngine(db);
    const handler = createAppHandler({
      db,
      relay,
      publicDir: resolve(import.meta.dir, "../public"),
    });

    const recRes = await handler(
      new Request("http://localhost/api/casting/recommend", {
        method: "POST",
        body: JSON.stringify({ topic: "设计支持 GDPR 数据合规审计的多 Agent 架构方案" }),
      }),
    );
    const recJson = (await recRes.json()) as {
      suggestedTitle: string;
      items: Array<{ isExistingRoster: boolean; agent: Partial<Agent> }>;
    };
    expect(recJson.items.length).toBeGreaterThanOrEqual(4);
    const ephemeralItem = recJson.items.find((entry) => !entry.isExistingRoster);
    expect(ephemeralItem).toBeDefined();

    const rosterIds = db
      .listRosterAgents()
      .filter((ag) => ["林岚", "周澈", "陆锋", "沈知"].includes(ag.name))
      .map((ag) => ag.id);

    const createRoomRes = await handler(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          title: "合规架构圆桌",
          topic: "设计多 Agent 协作系统并沉淀技术方案",
          maxRelayTurns: 4,
          rosterAgentIds: rosterIds,
          ephemeralAgents: ephemeralItem ? [ephemeralItem.agent] : [],
          initialMessage: "@周澈 @陆锋 请评估架构方案并把核心设计沉淀到共享文档",
        }),
      }),
    );
    const createdPayload = (await createRoomRes.json()) as { room: { id: string } };
    const roomId = createdPayload.room.id;

    await waitForRoomIdle(db, roomId);

    const messages = db.listMessages(roomId);
    expect(messages.length).toBeGreaterThanOrEqual(3);
    expect(messages[0]!.senderType).toBe("host");
    expect(messages[1]!.senderName).toBe("周澈");
    expect(messages[2]!.senderName).toBe("陆锋");

    const artifacts = db.listArtifacts(roomId);
    expect(artifacts.length).toBe(1);
    expect(artifacts[0]!.currentVersion).toBeGreaterThanOrEqual(1);

    const castMembers = db.getRoomCast(roomId);
    const ephInCast = castMembers.find((member) => member.scope === "ephemeral");
    expect(ephInCast).toBeDefined();
    const promoted = db.promoteAgentToRoster(ephInCast!.id);
    expect(promoted.scope).toBe("roster");

    const secondAgentMsg = messages[1]!;
    const impact = db.checkArtifactsAffectedFromSeq(roomId, secondAgentMsg.seq);
    expect(impact).toBe(1);

    await relay.rollbackToMessage(roomId, secondAgentMsg.id, {
      rollbackArtifacts: true,
    });
    expect(db.listMessages(roomId).length).toBe(1);
    expect(db.listArtifacts(roomId).length).toBe(0);
  });

  test("pauses cleanly on single-agent model failure and recovers via swap_model", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });
    const brokenProvider = db.upsertProvider({
      id: "broken-local",
      name: "Broken Endpoint",
      protocol: "openai",
      baseUrl: "http://127.0.0.1:1",
      apiKey: "bad-key",
      models: ["broken-model"],
      enabled: true,
    });

    const roster = db.listRosterAgents();
    const brokenAgent = db.updateAgent(roster[0]!.id, {
      providerId: brokenProvider.id,
      model: "broken-model",
    });
    const healthyAgent = roster[1]!;

    const room = db.createRoom({
      title: "容错恢复测试",
      topic: "测试单点故障暂停与临时换模恢复",
      rosterAgentIds: [brokenAgent.id, healthyAgent.id],
    });

    const relay = new RelayEngine(db);
    await relay.postHostMessage(room.id, `@${brokenAgent.name} @${healthyAgent.name} 请依次发言`);
    await waitForRoomIdle(db, room.id);

    const pausedRoom = db.getRoom(room.id)!;
    expect(pausedRoom.relayStatus).toBe("paused_error");
    expect(pausedRoom.lastError?.failedAgentId).toBe(brokenAgent.id);
    expect(db.listMessages(room.id).length).toBe(1);

    await relay.recoverFromError(room.id, {
      mode: "swap_model",
      providerId: "demo",
      model: "council-simulator-v1",
      persistBinding: false,
    });
    await waitForRoomIdle(db, room.id);

    const recoveredRoom = db.getRoom(room.id)!;
    expect(recoveredRoom.lastError).toBeNull();
    const finalMessages = db.listMessages(room.id);
    expect(finalMessages.some((msg) => msg.senderId === brokenAgent.id)).toBe(true);
    expect(finalMessages.some((msg) => msg.senderId === healthyAgent.id)).toBe(true);
  });

  test("executes council blind first-opinion isolation followed by scribe synthesis and records telemetry", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });

    const roster = db.listRosterAgents();
    const picked = roster.filter((ag) => ["林岚", "周澈", "陆锋", "沈知"].includes(ag.name));
    const room = db.createRoom({
      title: "议会盲答测试",
      topic: "评估本地优先多智能体架构的核心权衡",
      discussionMode: "council",
      maxRelayTurns: 2,
      rosterAgentIds: picked.map((ag) => ag.id),
    });

    const relay = new RelayEngine(db);
    await relay.postHostMessage(room.id, "请各自独立判断这套系统的最大风险与核心防线，最后合议沉淀。");
    await waitForRoomIdle(db, room.id);

    const finalRoom = db.getRoom(room.id)!;
    expect(finalRoom.relayStatus).toBe("idle");
    expect(finalRoom.moderatorNote).toContain("议会");

    const allMessages = db.listMessages(room.id).filter((msg) => msg.senderType === "agent");
    expect(allMessages.length).toBe(4);
    expect(allMessages[0]!.meta?.phaseTag).toBe("独立盲答");
    expect(allMessages[1]!.meta?.phaseTag).toBe("独立盲答");
    expect(allMessages[2]!.meta?.phaseTag).toBe("独立盲答");
    expect(allMessages[3]!.senderName).toBe("沈知");
    expect(allMessages[3]!.meta?.phaseTag).toBe("合议裁定");
    expect(allMessages[3]!.meta?.latencyMs).toBeGreaterThan(0);
    expect(allMessages[3]!.meta?.tokenCount).toBeGreaterThan(0);

    const partialHistory = db.listMessages(room.id).slice(0, 2);
    const secondAgent = picked.find((ag) => ag.name === "周澈")!;
    const blindProjected = buildFirstPersonContext({
      room: finalRoom,
      speakingAgent: secondAgent,
      cast: picked,
      messages: partialHistory,
      artifacts: [],
      stageSummary: null,
      hasArtifactTools: false,
      hasWebTools: false,
    });
    expect(blindProjected.isBlindCouncil).toBe(true);
    expect(blindProjected.turns.length).toBe(1);
    expect(blindProjected.turns[0]!.content).not.toContain("林岚");
  });

  test("migrates legacy SQLite schema, retired models, and missing built-in 2026 providers", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "roundtable-mig-"));
    const dbFile = join(tempDir, "legacy.sqlite");
    try {
      const raw = new Database(dbFile, { create: true });
      raw.exec(`
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE providers (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, protocol TEXT NOT NULL,
          base_url TEXT NOT NULL, api_key TEXT NOT NULL, from_env INTEGER NOT NULL DEFAULT 0,
          models_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE agents (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL, color TEXT NOT NULL,
          title TEXT NOT NULL, system_prompt TEXT NOT NULL, strengths_json TEXT NOT NULL,
          provider_id TEXT, model TEXT, temperature REAL NOT NULL DEFAULT 0.7,
          allow_web_search INTEGER NOT NULL DEFAULT 0, scope TEXT NOT NULL DEFAULT 'roster',
          origin_room_id TEXT, created_at TEXT NOT NULL
        );
        CREATE TABLE rooms (
          id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT NOT NULL,
          max_relay_turns INTEGER NOT NULL DEFAULT 6, relay_status TEXT NOT NULL DEFAULT 'idle',
          active_speaker_id TEXT, queued_speaker_ids_json TEXT NOT NULL DEFAULT '[]',
          relay_turn_count INTEGER NOT NULL DEFAULT 0, pending_host_interrupt INTEGER NOT NULL DEFAULT 0,
          last_error_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE room_cast (
          room_id TEXT NOT NULL, agent_id TEXT NOT NULL, position INTEGER NOT NULL, joined_at TEXT NOT NULL,
          PRIMARY KEY (room_id, agent_id)
        );
        CREATE TABLE messages (
          id TEXT PRIMARY KEY, room_id TEXT NOT NULL, seq INTEGER NOT NULL,
          sender_type TEXT NOT NULL, sender_id TEXT NOT NULL, sender_name TEXT NOT NULL,
          sender_avatar TEXT NOT NULL, sender_color TEXT NOT NULL, model_label TEXT,
          content TEXT NOT NULL, reasoning TEXT NOT NULL DEFAULT '', mentions_json TEXT NOT NULL DEFAULT '[]',
          mention_all INTEGER NOT NULL DEFAULT 0, citations_json TEXT NOT NULL DEFAULT '[]',
          artifact_changes_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'complete',
          created_at TEXT NOT NULL
        );
      `);
      raw
        .prepare(
          "INSERT INTO providers VALUES ('deepseek', 'DeepSeek', 'openai', 'https://api.deepseek.com/v1', 'sk-test', 0, ?, 1, 0)",
        )
        .run(JSON.stringify(["deepseek-chat", "deepseek-reasoner"]));
      raw
        .prepare("INSERT INTO settings VALUES ('global', ?)")
        .run(
          JSON.stringify({
            defaultProviderId: "deepseek",
            defaultModel: "deepseek-chat",
            moderatorProviderId: "deepseek",
            moderatorModel: "council-simulator-v1",
            defaultMaxRelayTurns: 6,
            contextSummaryThreshold: 20,
            searchBackend: "auto",
            searchApiKey: "",
          }),
        );
      raw.close();

      const migratedDb = new AppDatabase(dbFile);
      const providers = migratedDb.listProviders(true);
      expect(providers.length).toBe(12);
      expect(providers.find((p) => p.id === "deepseek")?.models).toEqual([
        "deepseek-flash",
        "deepseek-v4-pro",
      ]);
      expect(providers.find((p) => p.id === "qwen")?.models[0]).toBe("qwen4-max");
      expect(providers.find((p) => p.id === "siliconflow")?.models[0]).toBe(
        "deepseek-ai/DeepSeek-V4-Pro",
      );
      expect(providers[providers.length - 1]?.id).toBe("demo");

      const migratedSettings = migratedDb.getSettings(false);
      expect(migratedSettings.defaultModel).toBe("deepseek-flash");
      expect(migratedSettings.moderatorModel).toBe("deepseek-flash");
      expect(migratedSettings.recentVerbatimCount).toBe(10);
      migratedDb.sqlite.close();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("renders GFM markdown tables with alignments, escaped pipes, mentions, and streaming code blocks", () => {
    const md = [
      "| 方案 | 负责人 | 评分 |",
      "| :--- | :---: | ---: |",
      "| 方案 A\\|极简版 | @周澈 | **95** |",
      "| ~~旧方案~~ | @陆锋 | 60 |",
      "",
      "```ts",
      "const ok = 1 < 2;",
    ].join("\n");

    const html = renderMarkdownHtml(md, ["周澈", "陆锋"]);
    expect(html).toContain('<table class="md-table">');
    expect(html).toContain('<th style="text-align:left;">方案</th>');
    expect(html).toContain('<th style="text-align:center;">负责人</th>');
    expect(html).toContain('<th style="text-align:right;">评分</th>');
    expect(html).toContain("方案 A|极简版");
    expect(html).toContain('<span class="mention-chip">@周澈</span>');
    expect(html).toContain("<del>旧方案</del>");
    expect(html).toContain('data-copy-code="true"');
    expect(html).toContain('<span class="code-lang">ts</span>');
    expect(html).toContain("const ok = 1 &lt; 2;");
  });

  test("updates room metadata, exports RFC5987 UTF-8 filename, and probes provider connectivity", async () => {
    const db = new AppDatabase(":memory:");
    const relay = new RelayEngine(db);
    const handler = createAppHandler({
      db,
      relay,
      publicDir: resolve(import.meta.dir, "../public"),
    });

    const createdResp = await handler(
      new Request("http://local/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "初始标题",
          topic: "初始议题",
          discussionMode: "free",
          maxRelayTurns: 5,
          rosterAgentIds: [],
        }),
      }),
    );
    const createdData = (await createdResp.json()) as { room: { id: string } };
    const roomId = createdData.room.id;

    const patchResp = await handler(
      new Request(`http://local/api/rooms/${roomId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "架构选型圆桌",
          topic: "更新后的深模块边界议题",
          discussionMode: "debate",
          maxRelayTurns: 99,
        }),
      }),
    );
    expect(patchResp.status).toBe(200);
    const patchedData = (await patchResp.json()) as {
      room: { title: string; topic: string; discussionMode: string; maxRelayTurns: number };
    };
    expect(patchedData.room.title).toBe("架构选型圆桌");
    expect(patchedData.room.topic).toBe("更新后的深模块边界议题");
    expect(patchedData.room.discussionMode).toBe("debate");
    expect(patchedData.room.maxRelayTurns).toBe(30);

    const exportResp = await handler(new Request(`http://local/api/rooms/${roomId}/export`));
    expect(exportResp.status).toBe(200);
    const disposition = exportResp.headers.get("Content-Disposition") ?? "";
    expect(disposition).toContain("filename*=UTF-8''%E6%9E%B6%E6%9E%84%E9%80%89%E5%9E%8B%E5%9C%86%E6%A1%8C.md");

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => {
        const sseBody = [
          'data: {"choices":[{"delta":{"content":"OK"}}]}',
          "",
          "data: [DONE]",
          "",
        ].join("\n");
        return new Response(sseBody, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }) as unknown as typeof fetch;

      const probeResp = await handler(
        new Request("http://local/api/providers/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: "deepseek",
            protocol: "openai",
            baseUrl: "https://api.deepseek.com/v1",
            apiKey: "sk-mock",
            model: "deepseek-flash",
          }),
        }),
      );
      expect(probeResp.status).toBe(200);
      const probeData = (await probeResp.json()) as {
        ok: boolean;
        model: string;
        replyPreview: string;
      };
      expect(probeData.ok).toBe(true);
      expect(probeData.model).toBe("deepseek-flash");
      expect(probeData.replyPreview).toBe("OK");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("handles contiguous Chinese @mentions without spaces while avoiding @allocate / email false matches", () => {
    const cast = makeSampleCast();
    const contiguous = parseMentionsFromText("同意@陆锋的判断，另外请@系统架构师评估落地代价", cast);
    expect(contiguous.mentionAll).toBe(false);
    expect(contiguous.mentionIds).toEqual(["ag-red", "ag-arch-full"]);

    const allNoSpace = parseMentionsFromText("@全体请各自用一句话表态", cast);
    expect(allNoSpace.mentionAll).toBe(true);

    const falseAll = parseMentionsFromText("请联系 dev@all.com 或使用 @allocate 装饰器", cast);
    expect(falseAll.mentionAll).toBe(false);

    const rendered = renderMarkdownHtml("完全赞同@陆锋的方案", ["陆锋", "周澈"]);
    expect(rendered).toContain('<span class="mention-chip">@陆锋</span>的方案');
  });

  test("ImpersonationStreamGuard preserves bold Markdown role summaries while blocking forged speaker headers", () => {
    const summaryGuard = new ImpersonationStreamGuard("沈知", ["林岚", "陆锋"]);
    const legitimateSummary = [
      "综合本轮讨论，行动分工如下：\n",
      "**林岚**：负责收敛 MVP 首期需求边界\n",
      "**陆锋**：负责补充极端并发压力测试清单\n",
      "- 林岚：下周二前输出用户故事",
    ];
    for (const chunk of legitimateSummary) {
      const res = summaryGuard.push(chunk);
      expect(res.impersonationDetected).toBe(false);
    }
    const summaryFlushed = summaryGuard.flush();
    expect(summaryFlushed.impersonationDetected).toBe(false);
    expect(summaryFlushed.finalContent).toContain("**林岚**：负责收敛 MVP 首期需求边界");
    expect(summaryFlushed.finalContent).toContain("**陆锋**：负责补充极端并发压力测试清单");

    const roleplayGuard = new ImpersonationStreamGuard("周澈", ["林岚", "陆锋"]);
    roleplayGuard.push("架构侧我的建议如上。\n\n陆锋（红队挑刺官）：我不同意这个乐观假设！");
    const roleplayFlushed = roleplayGuard.flush();
    expect(roleplayFlushed.impersonationDetected).toBe(true);
    expect(roleplayFlushed.finalContent).toBe("架构侧我的建议如上。");
  });

  test("blocks SSRF private/loopback/metadata URLs in webTools", async () => {
    expect(isSafePublicHttpUrl("http://127.0.0.1:3456/api/bootstrap").ok).toBe(false);
    expect(isSafePublicHttpUrl("http://localhost:11434/api/tags").ok).toBe(false);
    expect(isSafePublicHttpUrl("http://169.254.169.254/latest/meta-data/").ok).toBe(false);
    expect(isSafePublicHttpUrl("http://192.168.1.10/admin").ok).toBe(false);
    expect(isSafePublicHttpUrl("http://10.0.0.5:8080").ok).toBe(false);
    expect(isSafePublicHttpUrl("http://[::1]:3456").ok).toBe(false);
    expect(isSafePublicHttpUrl("file:///etc/passwd").ok).toBe(false);
    expect(isSafePublicHttpUrl("https://example.com/docs/spec").ok).toBe(true);

    const blockedPage = await executeReadWebpage("http://127.0.0.1:3456/api/bootstrap");
    expect(blockedPage.content).toContain("拦截");
  });

  test("nudgeSingleAgent resumes cleanly even after room reached paused_limit", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });
    const roster = db.listRosterAgents();
    const lead = roster[0]!;
    const architect = roster[1]!;
    const room = db.createRoom({
      title: "上限后手动点将测试",
      topic: "验证 paused_limit 后点单人发言不会立刻重回暂停",
      maxRelayTurns: 1,
      rosterAgentIds: [lead.id, architect.id],
    });

    const relay = new RelayEngine(db);
    await relay.postHostMessage(room.id, `@${lead.name} 先谈谈想法`);
    await waitForRoomIdle(db, room.id);

    expect(db.getRoom(room.id)?.relayStatus).toBe("paused_limit");
    const countBeforeNudge = db.listMessages(room.id).length;

    await relay.nudgeSingleAgent(room.id, architect.id);
    await waitForRoomIdle(db, room.id);

    const afterMessages = db.listMessages(room.id);
    expect(afterMessages.length).toBeGreaterThan(countBeforeNudge);
    expect(afterMessages.some((msg) => msg.senderId === architect.id && msg.status === "complete")).toBe(
      true,
    );
  });

  test("forks room at historical message node with exact snapshot state while leaving original room intact", async () => {
    const db = new AppDatabase(":memory:");
    const relay = new RelayEngine(db);
    const handler = createAppHandler({
      db,
      relay,
      publicDir: resolve(import.meta.dir, "../public"),
    });

    const roster = db.listRosterAgents();
    const room = db.createRoom({
      title: "主干方案群",
      topic: "测试历史节点无损分支克隆",
      rosterAgentIds: [roster[0]!.id, roster[1]!.id],
      ephemeralAgents: [
        {
          name: "方律",
          avatar: "⚖️",
          color: "#7c3aed",
          title: "法务顾问",
          systemPrompt: "你是法务顾问。",
          strengths: ["合规"],
          providerId: null,
          model: null,
          temperature: 0.5,
          allowWebSearch: false,
        },
      ],
    });

    const m1 = db.createMessage({
      roomId: room.id,
      senderType: "host",
      senderId: "host",
      senderName: "群主",
      senderAvatar: "👤",
      senderColor: "#0f172a",
      content: "请先输出 v1 架构草案",
      status: "complete",
    });
    const m2 = db.createMessage({
      roomId: room.id,
      senderType: "agent",
      senderId: roster[1]!.id,
      senderName: roster[1]!.name,
      senderAvatar: roster[1]!.avatar,
      senderColor: roster[1]!.color,
      content: "已建立 v1 版本",
      status: "complete",
    });
    const createdDoc = db.createArtifactWithSnapshot({
      roomId: room.id,
      title: "架构规范",
      content: "# 架构规范\n- 版本: v1 ($100 budget)",
      authorType: "agent",
      authorId: roster[1]!.id,
      authorName: roster[1]!.name,
      messageId: m2.id,
      summary: "创建 v1",
    });
    db.updateMessage(m2.id, {
      artifactChanges: [
        {
          artifactId: createdDoc.artifact.id,
          artifactTitle: createdDoc.artifact.title,
          snapshotId: createdDoc.snapshot.id,
          version: 1,
          action: "created",
          summary: "创建 v1",
        },
      ],
    });

    const m3 = db.createMessage({
      roomId: room.id,
      senderType: "agent",
      senderId: roster[0]!.id,
      senderName: roster[0]!.name,
      senderAvatar: roster[0]!.avatar,
      senderColor: roster[0]!.color,
      content: "已升级到 v2 版本",
      status: "complete",
    });
    db.updateArtifactWithSnapshot({
      artifactId: createdDoc.artifact.id,
      content: "# 架构规范\n- 版本: v2 (重型分布式)",
      authorType: "agent",
      authorId: roster[0]!.id,
      authorName: roster[0]!.name,
      messageId: m3.id,
      action: "patched",
      summary: "升级 v2",
    });

    const forkRes = await handler(
      new Request(`http://local/api/rooms/${room.id}/fork`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          upToMessageId: m2.id,
          title: "轻量化平行分支",
        }),
      }),
    );
    expect(forkRes.status).toBe(201);
    const forkJson = (await forkRes.json()) as { room: { id: string; title: string } };
    const forkedRoomId = forkJson.room.id;

    expect(forkJson.room.title).toBe("轻量化平行分支");
    expect(db.listMessages(room.id).length).toBe(3);
    expect(db.listArtifacts(room.id)[0]?.currentVersion).toBe(2);

    const forkedMsgs = db.listMessages(forkedRoomId);
    expect(forkedMsgs.length).toBe(2);
    expect(forkedMsgs[0]?.content).toBe(m1.content);

    const forkedDocs = db.listArtifacts(forkedRoomId);
    expect(forkedDocs.length).toBe(1);
    expect(forkedDocs[0]?.currentVersion).toBe(1);
    expect(forkedDocs[0]?.content).toContain("v1 ($100 budget)");

    const origEphemeral = db.getRoomCast(room.id).find((ag) => ag.scope === "ephemeral");
    const forkEphemeral = db.getRoomCast(forkedRoomId).find((ag) => ag.scope === "ephemeral");
    expect(origEphemeral && forkEphemeral && origEphemeral.id !== forkEphemeral.id).toBe(true);
  });

  test("preserves literal $ signs in patch_artifact, rejects ambiguous multi-match patches, and finishes final synthesis after 5 tool rounds", async () => {
    const db = new AppDatabase(":memory:");
    const mockProvider = db.upsertProvider({
      id: "mock-openai",
      name: "Mock OpenAI",
      protocol: "openai",
      baseUrl: "http://mock.local/v1",
      apiKey: "sk-mock",
      models: ["mock-gpt"],
      enabled: true,
    });
    db.saveSettings({
      defaultProviderId: mockProvider.id,
      defaultModel: "mock-gpt",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });

    const architect = db.listRosterAgents().find((ag) => ag.name === "周澈")!;
    const room = db.createRoom({
      title: "工具鲁棒性测试",
      topic: "测试 patch_artifact 特殊字符与 5 轮工具调用收尾",
      maxRelayTurns: 1,
      rosterAgentIds: [architect.id],
    });
    db.createArtifactWithSnapshot({
      roomId: room.id,
      title: "配置清单",
      content: "## 预算\nPRICE_PLACEHOLDER\n\n## 备注\nDUP_LINE\nDUP_LINE",
      authorType: "host",
      authorId: "host",
      authorName: "群主",
      messageId: null,
      summary: "初始配置",
    });

    const originalFetch = globalThis.fetch;
    let callRound = 0;
    const toolResultsSeenByLlm: string[] = [];
    try {
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const reqBody = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content?: string }>;
          tools?: unknown[];
        };
        const latestTools = (reqBody.messages ?? []).filter((m) => m.role === "tool");
        if (latestTools.length > 0) {
          toolResultsSeenByLlm.push(String(latestTools[latestTools.length - 1]?.content ?? ""));
        }

        let sseLines: string[];
        if (callRound === 0) {
          // Ambiguous patch (DUP_LINE appears twice)
          const args = JSON.stringify({
            artifactTitleOrId: "配置清单",
            targetText: "DUP_LINE",
            replacementText: "FIXED",
          });
          sseLines = [
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: "c0", function: { name: "patch_artifact", arguments: args } },
                    ],
                  },
                },
              ],
            })}`,
            "",
            "data: [DONE]",
            "",
          ];
        } else if (callRound === 1) {
          // Literal $& and $$VAR replacement
          const args = JSON.stringify({
            artifactTitleOrId: "配置清单",
            targetText: "PRICE_PLACEHOLDER",
            replacementText: "单价 $100，正则替换符 $& 与环境变量 $$HOME 均原样保留",
            summary: "写入含美元符配置",
          });
          sseLines = [
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      { index: 0, id: "c1", function: { name: "patch_artifact", arguments: args } },
                    ],
                  },
                },
              ],
            })}`,
            "",
            "data: [DONE]",
            "",
          ];
        } else if (callRound < 5) {
          // Rounds 2, 3, 4: call read_artifact to exhaust all 5 tool rounds
          const args = JSON.stringify({ artifactTitleOrId: "配置清单" });
          sseLines = [
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: `c${callRound}`,
                        function: { name: "read_artifact", arguments: args },
                      },
                    ],
                  },
                },
              ],
            })}`,
            "",
            "data: [DONE]",
            "",
          ];
        } else {
          // Round 5: guaranteed final synthesis round (tools omitted!)
          expect(reqBody.tools).toBeUndefined();
          sseLines = [
            `data: ${JSON.stringify({
              choices: [{ delta: { content: "已完成 5 轮工具核验并精确写入含 $ 符号的配置。" } }],
            })}`,
            "",
            "data: [DONE]",
            "",
          ];
        }
        callRound += 1;
        return new Response(sseLines.join("\n"), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }) as unknown as typeof fetch;

      const relay = new RelayEngine(db);
      await relay.postHostMessage(room.id, "@周澈 请更新配置清单");
      await waitForRoomIdle(db, room.id);

      expect(callRound).toBe(6);
      expect(toolResultsSeenByLlm[0]).toContain("出现了多次");
      const updatedDoc = db.findArtifactByTitleOrId(room.id, "配置清单")!;
      expect(updatedDoc.content).toContain("单价 $100，正则替换符 $& 与环境变量 $$HOME 均原样保留");

      const agentMsg = db
        .listMessages(room.id)
        .find((m) => m.senderType === "agent" && m.senderId === architect.id)!;
      expect(agentMsg.content).toBe("已完成 5 轮工具核验并精确写入含 $ 符号的配置。");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("assigns adversarial Pro/Con/Synthesis phases in debate mode and auto-compacts on high token volume", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
      contextSummaryThreshold: 50,
    });
    const roster = db.listRosterAgents();
    const picked = roster.filter((ag) => ["林岚", "周澈", "陆锋", "沈知"].includes(ag.name));
    const room = db.createRoom({
      title: "红蓝抗辩与长文本压缩测试",
      topic: "评估微服务拆分边界",
      discussionMode: "debate",
      maxRelayTurns: 6,
      rosterAgentIds: picked.map((ag) => ag.id),
    });

    const relay = new RelayEngine(db);
    await relay.postHostMessage(room.id, "请针对是否首期拆分微服务展开正反交锋并最终收敛");
    await waitForRoomIdle(db, room.id);

    const agentMsgs = db.listMessages(room.id).filter((msg) => msg.senderType === "agent");
    const phaseTags = agentMsgs.map((msg) => msg.meta?.phaseTag);
    expect(phaseTags).toContain("正方建构");
    expect(phaseTags).toContain("反方质询");
    expect(phaseTags[phaseTags.length - 1]).toBe("辩论收敛");

    // Append large messages totaling >10,000 estimated tokens while message count remains well below 50
    const bigBlock = "架构压测数据与长日志分析明细 ".repeat(1800);
    for (let idx = 0; idx < 4; idx += 1) {
      db.createMessage({
        roomId: room.id,
        senderType: "agent",
        senderId: picked[0]!.id,
        senderName: picked[0]!.name,
        senderAvatar: picked[0]!.avatar,
        senderColor: picked[0]!.color,
        content: bigBlock,
        status: "complete",
      });
    }
    const autoSummary = await relay.compactRoomHistoryIfNeeded(room.id, false);
    expect(autoSummary).not.toBeNull();
    expect(autoSummary!.upToSeq).toBeGreaterThan(0);
  });

  test("intercepts streamed <｜｜DSML｜｜ calls> raw markup, strips it from chat output, and executes parsed tool calls", async () => {
    const rawSample = [
      "我先检索核实四条相关线索：\n\n",
      "<｜｜DSML｜｜ calls>\n\n",
      '<｜｜DSML｜｜ invoke name="create_artifact">\n',
      '<｜｜DSML｜｜ parameter name="title" string="true">调研速记</｜｜DSML｜｜ parameter>\n',
      '<｜｜DSML｜｜ parameter name="content" string="true"># 调研速记\n- 已完成四项检索核实</｜｜DSML｜｜ parameter>\n',
      "</｜｜DSML｜｜ invoke>\n\n",
      "</｜｜DSML｜｜ calls>",
    ].join("");

    // 1) Unit test character-by-character streaming extraction
    const extractor = new DsmlStreamExtractor();
    let visible = "";
    for (let i = 0; i < rawSample.length; i += 3) {
      visible += extractor.push(rawSample.slice(i, i + 3));
    }
    const flushed = extractor.flush();
    visible += flushed.trailingVisible;
    expect(visible.trim()).toBe("我先检索核实四条相关线索：");
    expect(visible).not.toContain("DSML");

    const parsedCalls = flushed.capturedToolCalls(0);
    expect(parsedCalls.length).toBe(1);
    expect(parsedCalls[0]?.name).toBe("create_artifact");
    expect(JSON.parse(parsedCalls[0]!.argumentsJson).title).toBe("调研速记");

    // 2) Verify defensive markdown cleanup for legacy stored messages
    const legacyRendered = renderMarkdownHtml(`前缀结论\n\n${rawSample}`);
    expect(legacyRendered).toContain("前缀结论");
    expect(legacyRendered).not.toContain("DSML");

    // 3) End-to-end RelayEngine execution when provider leaks DSML in delta.content
    const db = new AppDatabase(":memory:");
    const dsProvider = db.upsertProvider({
      id: "mock-dsml",
      name: "Mock DeepSeek Gateway",
      protocol: "openai",
      baseUrl: "http://mock-dsml.local/v1",
      apiKey: "sk-dsml",
      models: ["deepseek-v4-pro"],
      enabled: true,
    });
    db.saveSettings({
      defaultProviderId: dsProvider.id,
      defaultModel: "deepseek-v4-pro",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });

    const researcher = db.listRosterAgents().find((ag) => ag.name === "陈默")!;
    const room = db.createRoom({
      title: "DSML 拦截执行测试",
      topic: "测试原生 DSML 标签转真实工具调用",
      maxRelayTurns: 1,
      rosterAgentIds: [researcher.id],
    });

    const originalFetch = globalThis.fetch;
    let roundIdx = 0;
    try {
      globalThis.fetch = (async () => {
        const ssePayload =
          roundIdx === 0
            ? [
                `data: ${JSON.stringify({ choices: [{ delta: { content: rawSample.slice(0, 28) } }] })}`,
                "",
                `data: ${JSON.stringify({ choices: [{ delta: { content: rawSample.slice(28) } }] })}`,
                "",
                "data: [DONE]",
                "",
              ]
            : [
                `data: ${JSON.stringify({
                  choices: [{ delta: { content: "\n\n核查完毕，已将结果整理写入《调研速记》。" } }],
                })}`,
                "",
                "data: [DONE]",
                "",
              ];
        roundIdx += 1;
        return new Response(ssePayload.join("\n"), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }) as unknown as typeof fetch;

      const relay = new RelayEngine(db);
      await relay.postHostMessage(room.id, "@陈默 请检索核实并沉淀速记");
      await waitForRoomIdle(db, room.id);

      expect(roundIdx).toBe(2);
      const docs = db.listArtifacts(room.id);
      expect(docs.length).toBe(1);
      expect(docs[0]?.title).toBe("调研速记");

      const replyMsg = db.listMessages(room.id).find((m) => m.senderType === "agent")!;
      expect(replyMsg.content).not.toContain("DSML");
      expect(replyMsg.content).toContain("核查完毕，已将结果整理写入《调研速记》。");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
