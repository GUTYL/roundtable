import type { Agent, Artifact, Message, Room, StageSummary } from "../../shared/types";

export interface ProjectedTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ProjectedContext {
  systemInstruction: string;
  turns: ProjectedTurn[];
  phaseTag?: string;
  isBlindCouncil: boolean;
}

export interface TurnPhaseInfo {
  isBlindCouncil: boolean;
  isCouncilSynthesis: boolean;
  phaseTag?: string;
  lastHostSeq: number;
}

export function resolveTurnPhase(params: {
  room: Room;
  speakingAgent: Agent;
  cast: Agent[];
  messages: Message[];
}): TurnPhaseInfo {
  const { room, speakingAgent, cast, messages } = params;
  const validMessages = messages.filter(
    (msg) => msg.status === "complete" || msg.status === "interrupted",
  );
  let lastHostMsg: Message | null = null;
  for (let i = validMessages.length - 1; i >= 0; i -= 1) {
    if (validMessages[i]!.senderType === "host") {
      lastHostMsg = validMessages[i]!;
      break;
    }
  }
  const lastHostSeq = lastHostMsg?.seq ?? 0;
  const postHostAgentMsgs = validMessages.filter(
    (msg) => msg.seq > lastHostSeq && msg.senderType === "agent",
  );

  const hasTargetedHostMention = Boolean(
    lastHostMsg &&
      !lastHostMsg.mentionAll &&
      lastHostMsg.mentions.length > 0 &&
      lastHostMsg.mentions.length < cast.length,
  );

  if (room.discussionMode === "council" && cast.length >= 2 && !hasTargetedHostMention) {
    const dedicatedScribe =
      cast.find((member) => member.title.includes("主笔") || member.id === "agent-scribe") ?? null;
    const spokenIds = new Set(postHostAgentMsgs.map((msg) => msg.senderId));

    if (dedicatedScribe) {
      if (speakingAgent.id !== dedicatedScribe.id && !spokenIds.has(speakingAgent.id)) {
        return {
          isBlindCouncil: true,
          isCouncilSynthesis: false,
          phaseTag: "独立盲答",
          lastHostSeq,
        };
      }
      if (speakingAgent.id === dedicatedScribe.id && postHostAgentMsgs.length > 0) {
        return {
          isBlindCouncil: false,
          isCouncilSynthesis: true,
          phaseTag: "合议裁定",
          lastHostSeq,
        };
      }
    } else if (!spokenIds.has(speakingAgent.id)) {
      return {
        isBlindCouncil: true,
        isCouncilSynthesis: false,
        phaseTag: "独立盲答",
        lastHostSeq,
      };
    } else {
      return {
        isBlindCouncil: false,
        isCouncilSynthesis: true,
        phaseTag: "合议裁定",
        lastHostSeq,
      };
    }
  }

  if (room.discussionMode === "debate") {
    const isSynthesizer =
      (speakingAgent.title.includes("主笔") || speakingAgent.id === "agent-scribe") &&
      postHostAgentMsgs.length >= 2;
    if (isSynthesizer) {
      return {
        isBlindCouncil: false,
        isCouncilSynthesis: false,
        phaseTag: "辩论收敛",
        lastHostSeq,
      };
    }
    const isNaturalChallenger = /红队|挑刺|风控|安全|审计|合规|商业|成本/.test(speakingAgent.title);
    const nonScribeCast = cast.filter(
      (member) => !member.title.includes("主笔") && member.id !== "agent-scribe",
    );
    const hasExplicitChallenger = nonScribeCast.some((member) =>
      /红队|挑刺|风控|安全|审计|合规|商业|成本/.test(member.title),
    );
    const castIdx = nonScribeCast.findIndex((member) => member.id === speakingAgent.id);
    const isConSide = hasExplicitChallenger ? isNaturalChallenger : castIdx % 2 === 1;
    return {
      isBlindCouncil: false,
      isCouncilSynthesis: false,
      phaseTag: isConSide ? "反方质询" : "正方建构",
      lastHostSeq,
    };
  }

  if (room.discussionMode === "round_robin") {
    return {
      isBlindCouncil: false,
      isCouncilSynthesis: false,
      phaseTag: "轮询表态",
      lastHostSeq,
    };
  }

  return {
    isBlindCouncil: false,
    isCouncilSynthesis: false,
    lastHostSeq,
  };
}

export function buildFirstPersonContext(params: {
  room: Room;
  speakingAgent: Agent;
  cast: Agent[];
  messages: Message[];
  artifacts: Artifact[];
  stageSummary: StageSummary | null;
  hasArtifactTools: boolean;
  hasWebTools: boolean;
}): ProjectedContext {
  const {
    room,
    speakingAgent,
    cast,
    messages,
    artifacts,
    stageSummary,
    hasArtifactTools,
    hasWebTools,
  } = params;

  const turnPhase = resolveTurnPhase({ room, speakingAgent, cast, messages });

  const otherCastLines = cast
    .filter((member) => member.id !== speakingAgent.id)
    .map(
      (member) =>
        `- @${member.name}（${member.title}）：专长 ${member.strengths.join("、") || "综合协作"}`,
    )
    .join("\n");

  const MAX_TOTAL_ARTIFACT_CHARS = 24000;
  const MAX_SINGLE_ARTIFACT_CHARS = 10000;
  const totalArtifactChars = artifacts.reduce((sum, item) => sum + item.content.length, 0);
  const shouldTruncateLargeArtifacts = totalArtifactChars > MAX_TOTAL_ARTIFACT_CHARS;

  const artifactSection =
    artifacts.length === 0
      ? "当前群聊尚无共享文档。"
      : artifacts
          .map((artifact) => {
            const overBudget =
              shouldTruncateLargeArtifacts && artifact.content.length > MAX_SINGLE_ARTIFACT_CHARS;
            const renderedContent = overBudget
              ? `${artifact.content.slice(0, MAX_SINGLE_ARTIFACT_CHARS)}\n\n…（文档全文共 ${artifact.content.length} 字符，此处已截断预览；如需精准编辑后半部分，请先调用 read_artifact 读取全文）`
              : artifact.content;
            return `### 《${artifact.title}》 (ID: ${artifact.id}, v${artifact.currentVersion}, 最近更新: ${artifact.updatedByName})\n\`\`\`markdown\n${renderedContent}\n\`\`\``;
          })
          .join("\n\n");

  const summarySection = stageSummary
    ? `\n## 早期讨论阶段摘要（截至第 ${stageSummary.upToSeq} 条消息）\n${stageSummary.summaryText}\n`
    : "";

  const toolGuidanceLines: string[] = [];
  if (hasArtifactTools) {
    toolGuidanceLines.push(
      "- 当讨论形成值得沉淀的方案、清单或架构结论时，可调用 `create_artifact` 新建共享文档，或优先调用 `patch_artifact` 对现有共享文档做局部精确修订（短文档也可用 `rewrite_artifact`，长文档截断时可先调用 `read_artifact` 查看全文）。调用工具后请在发言中简要说明你的核心改动或判断。",
    );
  }
  if (hasWebTools) {
    toolGuidanceLines.push(
      "- 当涉及外部事实、技术标准或竞品现状且不确定时，可调用 `web_search` 或 `read_webpage` 查证，切勿凭空编造。",
    );
  }

  const modeGuidanceLines: string[] = [];
  if (turnPhase.isBlindCouncil) {
    modeGuidanceLines.push(
      "",
      "## 当前讨论机制：议会独立盲答阶段（Blind First-Opinion）",
      "- 本轮采用「先独立盲答、后合议裁定」机制，系统已暂时屏蔽同轮其他角色的回答，以彻底消除群体锚定与从众效应。",
      `- 请完全立足「${speakingAgent.title}」的独立专业判断直击核心问题，鲜明给出你的方案主张、关键论据与边界条件。`,
      "- 盲答阶段请勿使用 @ 点名其他角色，待全员盲答完毕后将自动进入公开交叉评议与主笔收敛阶段。",
    );
  } else if (turnPhase.isCouncilSynthesis) {
    modeGuidanceLines.push(
      "",
      "## 当前讨论机制：议会交叉评议与合议裁定阶段（Council Synthesis）",
      "- 前序在场角色已在互不可见的「独立盲答」状态下各自提交了无锚定判断，你现在可以看到全部盲答原文。",
      "- 请你承担本轮合议收敛职责：1) 提炼各方不谋而合的「高置信真共识」；2) 尖锐点出各方观点冲突的「核心分歧与隐含前提差异」；3) 给出综合权衡建议或供群主拍板的决策选项，并在合适时将结构化结论创建或更新至共享文档。",
    );
  } else if (room.discussionMode === "debate") {
    if (turnPhase.phaseTag === "辩论收敛") {
      modeGuidanceLines.push(
        "",
        "## 当前讨论机制：红蓝辩论收敛阶段",
        "- 前序角色已完成多轮正反交锋。请客观梳理正反双方最有说服力的论据、已被证伪的假设以及核心权衡矩阵，整理进共享文档或供群主最终裁决。",
      );
    } else if (turnPhase.phaseTag === "反方质询") {
      modeGuidanceLines.push(
        "",
        "## 当前讨论机制：红蓝对抗辩论 · 反方（红队质询立场）",
        "- 你在本轮担任【反方 / 压力质询官】，严禁和稀泥式的折中附和。",
        "- 请专门瞄准前序正方方案的隐性假设、极端失败边界、成本失控点或安全盲区发起硬核反例质询，并提出必须满足的底线防线。",
      );
    } else {
      modeGuidanceLines.push(
        "",
        "## 当前讨论机制：红蓝对抗辩论 · 正方（方案建构与抗辩立场）",
        "- 你在本轮担任【正方 / 方案建构与抗辩者】，严禁空泛妥协。",
        "- 若尚无具体方案，请给出主张鲜明、边界清晰的可行方案；若前序反方提出了尖锐质疑，请正面拆解其反例，给出具体的工程/业务应对防线或取舍依据。",
      );
    }
  }

  const systemInstruction = [
    `你是「${speakingAgent.name}」（头衔：${speakingAgent.title}）。`,
    speakingAgent.systemPrompt,
    "",
    `## 当前群聊议题`,
    `标题：${room.title}`,
    `背景与目标：${room.topic}`,
    "",
    `## 在场阵容（群主与同群其他角色）`,
    `- 群主（人类主导者，拥有最高决策权）`,
    otherCastLines || "- 当前群内暂无其他 AI 角色",
    summarySection,
    `## 当前群内共享文档状态`,
    artifactSection,
    "",
    `## 群聊发言铁律`,
    `1. 始终以「${speakingAgent.name}」第一人称直接发言，开头不要加「[${speakingAgent.name}]:」或「${speakingAgent.name}：」前缀。`,
    `2. 严禁替其他角色或群主编写台词，严禁一人分饰多角。`,
    `3. 拒绝无效客套与空洞附和（不要说“我非常同意楼上的观点”），直奔增量洞察、具体分歧、边界反例或落地动作。`,
    `4. 如需向同群其他角色追问或交棒，请在正文中准确使用「@角色名」（必须严格匹配在场阵容中的名字）。`,
    ...toolGuidanceLines,
    ...modeGuidanceLines,
  ]
    .filter((segment) => segment !== "")
    .join("\n");

  const cutoffSeq = stageSummary ? stageSummary.upToSeq : 0;
  const activeMessages = messages.filter(
    (message) =>
      message.seq > cutoffSeq &&
      message.content.trim().length > 0 &&
      (message.status === "complete" || message.status === "interrupted") &&
      !(
        turnPhase.isBlindCouncil &&
        message.seq > turnPhase.lastHostSeq &&
        message.senderType !== "host"
      ),
  );

  const rawTurns: ProjectedTurn[] = [];
  for (const message of activeMessages) {
    if (message.senderType === "agent" && message.senderId === speakingAgent.id) {
      rawTurns.push({
        role: "assistant",
        content: message.content.trim(),
      });
    } else if (message.senderType === "host") {
      rawTurns.push({
        role: "user",
        content: `[群主]: ${message.content.trim()}`,
      });
    } else if (message.senderType === "artifact_notice") {
      rawTurns.push({
        role: "user",
        content: `[共享文档动态]: ${message.content.trim()}`,
      });
    } else {
      rawTurns.push({
        role: "user",
        content: `[${message.senderName}（${
          cast.find((member) => member.id === message.senderId)?.title ?? "群成员"
        }）]: ${message.content.trim()}`,
      });
    }
  }

  const mergedTurns: ProjectedTurn[] = [];
  for (const turn of rawTurns) {
    const previous = mergedTurns[mergedTurns.length - 1];
    if (previous && previous.role === turn.role) {
      previous.content = `${previous.content}\n\n${turn.content}`;
    } else {
      mergedTurns.push({ ...turn });
    }
  }

  if (mergedTurns.length === 0) {
    mergedTurns.push({
      role: "user",
      content: `[群主]: 请围绕议题「${room.topic}」发表你的开场判断。`,
    });
  } else if (mergedTurns[mergedTurns.length - 1]!.role === "assistant") {
    mergedTurns.push({
      role: "user",
      content: `[系统提示]: 请基于当前讨论进展继续补充你的新判断（切勿重复你自己上一条已说过的话）。`,
    });
  }

  return {
    systemInstruction,
    turns: mergedTurns,
    phaseTag: turnPhase.phaseTag,
    isBlindCouncil: turnPhase.isBlindCouncil,
  };
}

export class ImpersonationStreamGuard {
  private readonly selfName: string;
  private readonly forbiddenPatterns: RegExp[];
  private fullBuffer = "";
  private emittedLength = 0;
  private strippedLeadingSelf = false;
  private halted = false;

  constructor(selfName: string, otherSpeakerNames: string[]) {
    this.selfName = selfName;
    const namesToBlock = Array.from(new Set([...otherSpeakerNames, "群主"])).filter(
      (speakerName) => speakerName !== selfName && speakerName.trim().length > 0,
    );
    this.forbiddenPatterns = [];
    for (const speakerName of namesToBlock) {
      const escaped = speakerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // 1. Bracketed transcript header (e.g. `[林岚]:`, `[林岚（产品负责人）]:`, `**[群主]**:`)
      this.forbiddenPatterns.push(
        new RegExp(
          `(?:^|\\n)[ \\t]*(?:\\*\\*)?\\[${escaped}(?:（[^）\\n]*）|\\([^)\\n]*\\))?\\][ \\t]*(?:\\*\\*)?[:：]`,
        ),
      );
      // 2. Unbracketed `角色名（头衔）：` header at line start
      this.forbiddenPatterns.push(
        new RegExp(`(?:^|\\n)[ \\t]*${escaped}（[^）\\n]{1,24}）[ \\t]*[:：]`),
      );
      // 3. Standalone dialogue paragraph starting with `角色名：我/咱们/同意/反对/补充...` (avoids false positives on `**林岚**：负责需求` or `- 林岚：...`)
      this.forbiddenPatterns.push(
        new RegExp(
          `(?:^|\\n[ \\t]*\\n)[ \\t]*${escaped}[ \\t]*[:：][ \\t]*(?:[“"「]?\\s*(?:我|咱们|本人|作为|完全同意|非常赞同|同意|反对|补充一点|针对|站在))`,
        ),
      );
    }
  }

  public push(chunk: string): { safeDelta: string; impersonationDetected: boolean } {
    if (this.halted || !chunk) {
      return { safeDelta: "", impersonationDetected: this.halted };
    }

    this.fullBuffer += chunk;

    if (!this.strippedLeadingSelf) {
      if (this.fullBuffer.length < this.selfName.length + 8 && !this.fullBuffer.includes("\n")) {
        const selfEscaped = this.selfName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const leadingSelfRegex = new RegExp(
          `^\\s*(?:\\[${selfEscaped}(?:（[^）]*）)?\\]|${selfEscaped})\\s*[:：]\\s*`,
        );
        if (leadingSelfRegex.test(this.fullBuffer)) {
          this.fullBuffer = this.fullBuffer.replace(leadingSelfRegex, "");
          this.strippedLeadingSelf = true;
        } else if (this.fullBuffer.length >= this.selfName.length + 6) {
          this.strippedLeadingSelf = true;
        } else {
          return { safeDelta: "", impersonationDetected: false };
        }
      } else {
        const selfEscaped = this.selfName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const leadingSelfRegex = new RegExp(
          `^\\s*(?:\\[${selfEscaped}(?:（[^）]*）)?\\]|${selfEscaped})\\s*[:：]\\s*`,
        );
        this.fullBuffer = this.fullBuffer.replace(leadingSelfRegex, "");
        this.strippedLeadingSelf = true;
      }
    }

    for (const pattern of this.forbiddenPatterns) {
      const match = pattern.exec(this.fullBuffer);
      if (match && match.index >= 0) {
        this.halted = true;
        const cleanTotal = this.fullBuffer.slice(0, match.index).trimEnd();
        const safeDelta =
          cleanTotal.length > this.emittedLength ? cleanTotal.slice(this.emittedLength) : "";
        this.emittedLength = cleanTotal.length;
        this.fullBuffer = cleanTotal;
        return { safeDelta, impersonationDetected: true };
      }
    }

    const lastNewlineIndex = this.fullBuffer.lastIndexOf("\n");
    let safeEnd = this.fullBuffer.length;
    if (lastNewlineIndex >= 0 && this.fullBuffer.length - lastNewlineIndex < 24) {
      safeEnd = lastNewlineIndex;
    }

    const safeDelta =
      safeEnd > this.emittedLength ? this.fullBuffer.slice(this.emittedLength, safeEnd) : "";
    if (safeEnd > this.emittedLength) {
      this.emittedLength = safeEnd;
    }
    return { safeDelta, impersonationDetected: false };
  }

  public flush(): { safeDelta: string; finalContent: string; impersonationDetected: boolean } {
    if (this.halted) {
      return {
        safeDelta: "",
        finalContent: this.fullBuffer.trim(),
        impersonationDetected: true,
      };
    }
    if (!this.strippedLeadingSelf) {
      const selfEscaped = this.selfName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const leadingSelfRegex = new RegExp(
        `^\\s*(?:\\[${selfEscaped}(?:（[^）]*）)?\\]|${selfEscaped})\\s*[:：]\\s*`,
      );
      this.fullBuffer = this.fullBuffer.replace(leadingSelfRegex, "");
      this.strippedLeadingSelf = true;
    }
    for (const pattern of this.forbiddenPatterns) {
      const match = pattern.exec(this.fullBuffer);
      if (match && match.index >= 0) {
        this.halted = true;
        this.fullBuffer = this.fullBuffer.slice(0, match.index).trimEnd();
        break;
      }
    }
    const safeDelta =
      this.fullBuffer.length > this.emittedLength
        ? this.fullBuffer.slice(this.emittedLength)
        : "";
    this.emittedLength = this.fullBuffer.length;
    return {
      safeDelta,
      finalContent: this.fullBuffer.trim(),
      impersonationDetected: this.halted,
    };
  }
}
