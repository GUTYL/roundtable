import type { Agent, Message, ProviderConfig, Room } from "../../shared/types";
import { generateQuickCompletion } from "./llmAdapter";

export interface ModeratorDecision {
  action: "speak" | "yield";
  nextAgentId: string | null;
  reason: string;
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
  const { cast, messages, relayTurnCount } = params;
  if (cast.length === 0) {
    return { action: "yield", nextAgentId: null, reason: "当前群聊没有在场 Agent" };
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
  relayTurnCount: number;
  provider: ProviderConfig;
  model: string;
  signal?: AbortSignal;
}): Promise<ModeratorDecision> {
  const { room, cast, messages, relayTurnCount, provider, model, signal } = params;
  if (cast.length === 0) {
    return { action: "yield", nextAgentId: null, reason: "群内无可用 Agent" };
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
    "严格准则：",
    "1. 如果最新一条消息来自「群主」，必须从候选阵容中选出最匹配的一位 Agent（action = \"speak\"）。",
    "2. 如果已经有 Agent 回答过，只有当其他在场角色存在明显专业盲区需补齐、存在尖锐风险需反驳、或需要将多方争论收敛进文档时，才继续唤醒下一位（action = \"speak\"）。",
    "3. 严禁为了客套附和而唤醒角色；若核心视角已充分表达或需要群主做决定，立即返回 action = \"yield\"。",
    "4. 只输出合法 JSON，格式严格为：{\"action\":\"speak\"|\"yield\",\"nextAgentId\":\"候选id或null\",\"reason\":\"一句话理由\"}",
  ].join("\n");

  const userPrompt = [
    `群聊议题：${room.title} — ${room.topic}`,
    `本轮已连续 AI 发言条数：${relayTurnCount} / ${room.maxRelayTurns}`,
    `可唤醒的候选角色：\n${castDirectory}`,
    `最近对话记录：\n${recentTranscript || "（暂无）"}`,
  ].join("\n\n");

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
