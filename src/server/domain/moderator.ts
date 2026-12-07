import type {
  Agent,
  Artifact,
  Message,
  ProviderConfig,
  Room,
  StageSummary,
} from "../../shared/types";
import { generateQuickCompletion } from "./llmAdapter";

export interface ModeratorDecision {
  action: "speak" | "yield";
  nextAgentId: string | null;
  reason: string;
}

export function buildCouncilQueue(cast: Agent[]): string[] {
  if (cast.length === 0) {
    return [];
  }
  if (cast.length === 1) {
    return [cast[0]!.id];
  }
  const scribe =
    cast.find((member) => member.title.includes("主笔") || member.id === "agent-scribe") ?? null;
  if (scribe) {
    return [
      ...cast.filter((member) => member.id !== scribe.id).map((member) => member.id),
      scribe.id,
    ];
  }
  return [...cast.map((member) => member.id), cast[0]!.id];
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]! : rawText;
  const startIdx = candidate.indexOf("{");
  const endIdx = candidate.lastIndexOf("}");
  if (startIdx < 0 || endIdx <= startIdx) {
    return null;
  }
  try {
    return JSON.parse(candidate.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function heuristicModeratorDecision(params: {
  room: Room;
  cast: Agent[];
  messages: Message[];
  relayTurnCount: number;
}): ModeratorDecision {
  const { room, cast, messages, relayTurnCount } = params;
  if (cast.length === 0) {
    return { action: "yield", nextAgentId: null, reason: "当前群聊没有在场 Agent" };
  }

  if (room.discussionMode === "council" && relayTurnCount > 0) {
    return {
      action: "yield",
      nextAgentId: null,
      reason: "议会独立盲答与合议裁定已完成，交还话语权等待群主拍板",
    };
  }

  if (room.discussionMode === "round_robin" && relayTurnCount > 0) {
    return {
      action: "yield",
      nextAgentId: null,
      reason: "全员轮询表态完毕，交还话语权给群主",
    };
  }

  const lastMessage = messages[messages.length - 1];
  if (lastMessage?.senderType === "host") {
    const content = lastMessage.content.toLowerCase();
    let bestAgent = cast[0]!;
    let bestScore = -1;
    for (const candidate of cast) {
      let score = 0;
      for (const keyword of [...candidate.strengths, candidate.title, candidate.name]) {
        if (keyword && content.includes(keyword.toLowerCase())) {
          score += 3;
        }
      }
      if (candidate.title.includes("产品") && /需求|用户|功能|怎么做|想法|项目/.test(content)) {
        score += 2;
      }
      if (candidate.title.includes("架构") && /架构|技术|数据库|性能|代码|接口|选型/.test(content)) {
        score += 2;
      }
      if (candidate.title.includes("调研") && /调研|竞品|对比|现状|资料/.test(content)) {
        score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestAgent = candidate;
      }
    }
    return {
      action: "speak",
      nextAgentId: bestAgent.id,
      reason: `议题最契合 ${bestAgent.name}（${bestAgent.title}）由其率先破题`,
    };
  }

  let lastHostIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]!.senderType === "host") {
      lastHostIndex = index;
      break;
    }
  }
  const spokenSinceHost = new Set(
    messages
      .slice(lastHostIndex + 1)
      .filter((msg) => msg.senderType === "agent")
      .map((msg) => msg.senderId),
  );

  const unspokenAgents = cast.filter((member) => !spokenSinceHost.has(member.id));

  if (room.discussionMode === "debate") {
    const postHostAgentMessages = messages
      .slice(lastHostIndex + 1)
      .filter((msg) => msg.senderType === "agent");
    if (
      lastMessage?.meta?.phaseTag === "辩论收敛" ||
      postHostAgentMessages.some((msg) => msg.meta?.phaseTag === "辩论收敛")
    ) {
      return {
        action: "yield",
        nextAgentId: null,
        reason: "正反辩论多轮交锋与主笔收敛已完成，交还群主裁决",
      };
    }

    const maxDebateTurns = Math.min(room.maxRelayTurns, Math.max(4, cast.length + 1));
    if (relayTurnCount >= maxDebateTurns) {
      return {
        action: "yield",
        nextAgentId: null,
        reason: "正反辩论多轮交锋与收敛已完成，交还群主裁决",
      };
    }
    const lastAgentSpeakerId = lastMessage?.senderType === "agent" ? lastMessage.senderId : null;
    const scribe = cast.find(
      (member) =>
        (member.title.includes("主笔") || member.id === "agent-scribe") &&
        member.id !== lastAgentSpeakerId,
    );
    const isChallengerRole = (member: Agent) =>
      /红队|挑刺|风控|安全|审计|合规|商业|成本/.test(member.title);

    if (
      (relayTurnCount >= maxDebateTurns - 1 || (relayTurnCount >= 3 && unspokenAgents.length <= 1)) &&
      scribe
    ) {
      return {
        action: "speak",
        nextAgentId: scribe.id,
        reason: `正反观点已完成多轮交锋，请 ${scribe.name}（${scribe.title}）梳理辩论权衡矩阵`,
      };
    }

    const lastSpeakerObj = cast.find((member) => member.id === lastAgentSpeakerId);
    const lastWasChallenger = lastSpeakerObj ? isChallengerRole(lastSpeakerObj) : false;

    if (!lastWasChallenger) {
      const challenger =
        unspokenAgents.find((member) => isChallengerRole(member) && member.id !== scribe?.id) ??
        cast.find(
          (member) =>
            isChallengerRole(member) &&
            member.id !== lastAgentSpeakerId &&
            member.id !== scribe?.id,
        );
      if (challenger) {
        return {
          action: "speak",
          nextAgentId: challenger.id,
          reason: `红蓝辩论调度：请反方视角 ${challenger.name}（${challenger.title}）针对前序主张发起反例质询`,
        };
      }
    } else {
      const defender =
        unspokenAgents.find((member) => !isChallengerRole(member) && member.id !== scribe?.id) ??
        cast.find(
          (member) =>
            !isChallengerRole(member) &&
            member.id !== lastAgentSpeakerId &&
            member.id !== scribe?.id,
        );
      if (defender && relayTurnCount < maxDebateTurns - (scribe ? 1 : 0)) {
        return {
          action: "speak",
          nextAgentId: defender.id,
          reason: `红蓝辩论抗辩：请正方视角 ${defender.name}（${defender.title}）正面回应反方质疑并给出工程防线`,
        };
      }
    }

    if (scribe && !spokenSinceHost.has(scribe.id)) {
      return {
        action: "speak",
        nextAgentId: scribe.id,
        reason: `请 ${scribe.name}（${scribe.title}）收敛正反交锋结论与决策矩阵`,
      };
    }
  }

  const maxHeuristicAutoTurns = Math.min(3, cast.length);
  if (relayTurnCount >= maxHeuristicAutoTurns || unspokenAgents.length === 0) {
    return {
      action: "yield",
      nextAgentId: null,
      reason: "核心视角已完成交锋，交还话语权等待群主拍板或追问",
    };
  }

  const nextPick = unspokenAgents[0]!;
  return {
    action: "speak",
    nextAgentId: nextPick.id,
    reason: `邀请尚未表态的 ${nextPick.name}（${nextPick.title}）补充异构视角`,
  };
}

export async function selectNextSpeakerByModerator(params: {
  room: Room;
  cast: Agent[];
  messages: Message[];
  artifacts?: Artifact[];
  stageSummary?: StageSummary | null;
  relayTurnCount: number;
  provider: ProviderConfig;
  model: string;
  signal?: AbortSignal;
}): Promise<ModeratorDecision> {
  const {
    room,
    cast,
    messages,
    artifacts = [],
    stageSummary = null,
    relayTurnCount,
    provider,
    model,
    signal,
  } = params;
  if (cast.length === 0) {
    return { action: "yield", nextAgentId: null, reason: "群内无可用 Agent" };
  }

  if (room.discussionMode === "council" && relayTurnCount > 0) {
    return {
      action: "yield",
      nextAgentId: null,
      reason: "议会独立盲答与合议裁定已完成，交还话语权等待群主拍板",
    };
  }

  if (room.discussionMode === "round_robin" && relayTurnCount > 0) {
    return {
      action: "yield",
      nextAgentId: null,
      reason: "全员轮询表态完毕，交还话语权给群主",
    };
  }

  if (provider.protocol === "demo") {
    return heuristicModeratorDecision({ room, cast, messages, relayTurnCount });
  }

  const lastSpeakerId =
    messages.length > 0 && messages[messages.length - 1]!.senderType === "agent"
      ? messages[messages.length - 1]!.senderId
      : null;

  const eligibleCast =
    cast.length > 1 ? cast.filter((member) => member.id !== lastSpeakerId) : cast;

  const recentTranscript = messages
    .filter((msg) => msg.senderType !== "artifact_notice")
    .slice(-8)
    .map((msg) => {
      const label = msg.senderType === "host" ? "群主" : `${msg.senderName}（${msg.senderId}）`;
      return `[${label}]: ${msg.content.slice(0, 500)}`;
    })
    .join("\n\n");

  const castDirectory = eligibleCast
    .map(
      (member) =>
        `- id="${member.id}", name="${member.name}", title="${member.title}", strengths="${member.strengths.join(",")}"`,
    )
    .join("\n");

  const systemInstruction = [
    "你是多智能体群聊的隐式控场调度器（Moderator）。",
    "你的职责是根据群聊议题与最新对话进展，判断应该唤醒下一位最具实质增量的在场 Agent 发言，还是停下来把话语权交还给人类群主（yield）。",
    room.discussionMode === "debate"
      ? "当前处于「红蓝辩论模式」：请优先交替调度正向建构者与挑刺/风控/成本反方展开针锋相对的交锋，在 2~3 轮实质辩论后调度「主笔」总结权衡矩阵并交还群主。"
      : "",
    "严格准则：",
    "1. 如果最新一条消息来自「群主」，必须从候选阵容中选出最匹配的一位 Agent（action = \"speak\"）。",
    "2. 如果已经有 Agent 回答过，只有当其他在场角色存在明显专业盲区需补齐、存在尖锐风险需反驳、或需要将多方争论收敛进文档时，才继续唤醒下一位（action = \"speak\"）。",
    "3. 严禁为了客套附和而唤醒角色；若核心视角已充分表达或需要群主做决定，立即返回 action = \"yield\"。",
    "4. 只输出合法 JSON，格式严格为：{\"action\":\"speak\"|\"yield\",\"nextAgentId\":\"候选id或null\",\"reason\":\"一句话理由\"}",
  ]
    .filter(Boolean)
    .join("\n");

  const artifactOverview =
    artifacts.length > 0
      ? artifacts
          .map(
            (doc) =>
              `- 《${doc.title}》 (v${doc.currentVersion}, 最近由 ${doc.updatedByName} 更新, ${doc.content.length} 字)`,
          )
          .join("\n")
      : "（当前尚无共享文档）";

  const userPrompt = [
    `群聊议题：${room.title} — ${room.topic}`,
    `讨论模式：${room.discussionMode}`,
    `本轮已连续 AI 发言条数：${relayTurnCount} / ${room.maxRelayTurns}`,
    stageSummary
      ? `早期阶段摘要（截至 #${stageSummary.upToSeq}）：\n${stageSummary.summaryText.slice(0, 600)}`
      : "",
    `当前共享文档状态：\n${artifactOverview}`,
    `可唤醒的候选角色：\n${castDirectory}`,
    `最近对话记录：\n${recentTranscript || "（暂无）"}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const rawOutput = await generateQuickCompletion({
      provider,
      model,
      systemInstruction,
      userPrompt,
      temperature: 0.1,
      signal,
    });
    const parsed = extractJsonObject(rawOutput);
    if (parsed) {
      const action = parsed.action === "speak" ? "speak" : "yield";
      const rawId = typeof parsed.nextAgentId === "string" ? parsed.nextAgentId.trim() : "";
      const matched =
        eligibleCast.find((member) => member.id === rawId || member.name === rawId) ?? null;
      if (action === "speak" && matched) {
        return {
          action: "speak",
          nextAgentId: matched.id,
          reason: typeof parsed.reason === "string" ? parsed.reason : `调度 ${matched.name} 发言`,
        };
      }
      if (action === "yield" && messages[messages.length - 1]?.senderType !== "host") {
        return {
          action: "yield",
          nextAgentId: null,
          reason: typeof parsed.reason === "string" ? parsed.reason : "讨论阶段性收束，交还群主",
        };
      }
    }
  } catch {
    return heuristicModeratorDecision({ room, cast, messages, relayTurnCount });
  }

  return heuristicModeratorDecision({ room, cast, messages, relayTurnCount });
}
