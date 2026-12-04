import type { Agent, Artifact, Message, Room, StageSummary } from "../../shared/types";

export interface ProjectedTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ProjectedContext {
  systemInstruction: string;
  turns: ProjectedTurn[];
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

  const otherCastLines = cast
    .filter((member) => member.id !== speakingAgent.id)
    .map(
      (member) =>
        `- @${member.name}（${member.title}）：专长 ${member.strengths.join("、") || "综合协作"}`,
    )
    .join("\n");

  const artifactSection =
    artifacts.length === 0
      ? "当前群聊尚无共享文档。"
      : artifacts
          .map(
            (artifact) =>
              `### 《${artifact.title}》 (ID: ${artifact.id}, v${artifact.currentVersion}, 最近更新: ${artifact.updatedByName})\n\`\`\`markdown\n${artifact.content}\n\`\`\``,
          )
          .join("\n\n");

  const summarySection = stageSummary
    ? `\n## 早期讨论阶段摘要（截至第 ${stageSummary.upToSeq} 条消息）\n${stageSummary.summaryText}\n`
    : "";

  const toolGuidanceLines: string[] = [];
  if (hasArtifactTools) {
    toolGuidanceLines.push(
      "- 当讨论形成值得沉淀的方案、清单或架构结论时，可调用 `create_artifact` 新建共享文档，或优先调用 `patch_artifact` 对现有共享文档做局部精确修订（短文档也可用 `rewrite_artifact`）。调用工具后请在发言中简要说明你的核心改动或判断。",
    );
  }
  if (hasWebTools) {
    toolGuidanceLines.push(
      "- 当涉及外部事实、技术标准或竞品现状且不确定时，可调用 `web_search` 或 `read_webpage` 查证，切勿凭空编造。",
    );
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
  ]
    .filter((segment) => segment !== "")
    .join("\n");

  const cutoffSeq = stageSummary ? stageSummary.upToSeq : 0;
  const activeMessages = messages.filter(
    (message) =>
      message.seq > cutoffSeq &&
      message.content.trim().length > 0 &&
      (message.status === "complete" || message.status === "interrupted"),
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
    this.forbiddenPatterns = namesToBlock.map((speakerName) => {
      const escaped = speakerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(
        `(?:^|\\n)\\s*(?:\\*\\*)?(?:\\[${escaped}(?:（[^）]*）)?\\]|${escaped})\\s*(?:\\*\\*)?[:：]`,
      );
    });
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
