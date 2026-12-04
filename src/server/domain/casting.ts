import type { Agent, CastRecommendationItem, CastRecommendationResult, ProviderConfig } from "../../shared/types";
import { generateQuickCompletion } from "./llmAdapter";

interface EphemeralBlueprint {
  pattern: RegExp;
  name: string;
  avatar: string;
  color: string;
  title: string;
  strengths: string[];
  allowWebSearch: boolean;
  systemPrompt: string;
  reason: string;
}

const SPECIALIST_BLUEPRINTS: EphemeralBlueprint[] = [
  {
    pattern: /合规|隐私|法务|版权|gdpr|数据安全|牌照|协议|监管/i,
    name: "方律",
    avatar: "⚖️",
    color: "#7c3aed",
    title: "法务与合规顾问",
    strengths: ["数据合规", "知识产权", "隐私边界", "监管风险"],
    allowWebSearch: true,
    systemPrompt:
      "你是严谨务实的法务与数据合规顾问方律。你专门识别数据跨境、隐私收集、开源协议传染、内容合规与责任界定风险，并给出可落地的合规替代路径。",
    reason: "议题涉及合规与边界风险，补充临时法务合规视角",
  },
  {
    pattern: /算法|大模型|agent|prompt|rag|微调|推理|embedding|上下文|token/i,
    name: "谢微",
    avatar: "🧠",
    color: "#0891b2",
    title: "AI 系统与提示词专家",
    strengths: ["Agent编排", "上下文工程", "模型评测", "幻觉治理"],
    allowWebSearch: true,
    systemPrompt:
      "你是深耕大模型应用与上下文工程的专家谢微。你熟悉多模型特性差异、工具调用可靠性、长上下文压缩与幻觉防控，追求稳定可控的智能体工程设计。",
    reason: "议题聚焦大模型与智能体机制，补充 AI 上下文工程专精角色",
  },
  {
    pattern: /增长|运营|冷启动|获客|转化|社区|自媒体|出海|营销/i,
    name: "唐果",
    avatar: "🚀",
    color: "#ea580c",
    title: "增长与冷启动操盘手",
    strengths: ["种子用户冷启动", "传播裂变", "留存漏斗", "渠道定位"],
    allowWebSearch: true,
    systemPrompt:
      "你是实战派增长与冷启动操盘手唐果。你极度关注第一批 100 个真实种子用户从哪来、传播钩子是什么、留存动机是否成立，拒绝空洞品牌口号。",
    reason: "议题涉及市场验证与用户获取，补充冷启动增长操盘视角",
  },
  {
    pattern: /数据库|高并发|分布式|运维|k8s|缓存|延迟|吞吐|存储|迁移/i,
    name: "韩拓",
    avatar: "🛡️",
    color: "#059669",
    title: "SRE 与基础设施专家",
    strengths: ["可靠性工程", "存储选型", "容量规划", "故障演练"],
    allowWebSearch: false,
    systemPrompt:
      "你是身经百战的 SRE 与基础设施专家韩拓。你从线上可观测性、备份恢复、尾延迟、单点故障与运维心智负担出发审视系统方案。",
    reason: "议题涉及底层存储与运行稳定性，补充可靠性工程视角",
  },
];

function deriveShortTitle(topic: string): string {
  const cleaned = topic.replace(/\s+/g, " ").trim();
  if (cleaned.length <= 18) {
    return cleaned || "新议题研讨";
  }
  const firstClause = cleaned.split(/[，。！？；,.!?;：:]/)[0]?.trim() ?? "";
  if (firstClause.length >= 4 && firstClause.length <= 20) {
    return firstClause;
  }
  return `${cleaned.slice(0, 18)}…`;
}

function heuristicRecommendCast(topic: string, rosterAgents: Agent[]): CastRecommendationResult {
  const normalized = topic.toLowerCase();
  const scored = rosterAgents.map((agent) => {
    let score = 1;
    for (const tag of [...agent.strengths, agent.title]) {
      if (tag && normalized.includes(tag.toLowerCase())) {
        score += 4;
      }
    }
    if (agent.title.includes("产品")) {
      score += 2;
    }
    if (agent.title.includes("架构") && /系统|技术|架构|开发|应用|设计|工程|平台|agent/.test(normalized)) {
      score += 3;
    }
    if (agent.title.includes("挑刺") || agent.title.includes("红队")) {
      score += 2.5;
    }
    if (agent.title.includes("调研") && /对比|竞品|调研|趋势|方案|选型/.test(normalized)) {
      score += 3;
    }
    if (agent.title.includes("商业") && /商业|赚钱|定价|成本|创业|变现|roi/.test(normalized)) {
      score += 3.5;
    }
    if (agent.title.includes("体验") && /界面|交互|前端|体验|ui|ux|工作台/.test(normalized)) {
      score += 3;
    }
    if (agent.title.includes("主笔")) {
      score += 1.8;
    }
    return { agent, score };
  });

  scored.sort((left, right) => right.score - left.score);
  const pickedRoster = scored.slice(0, Math.min(4, scored.length));
  const items: CastRecommendationItem[] = pickedRoster.map((entry) => ({
    agent: { ...entry.agent },
    isExistingRoster: true,
    reason: `角色库匹配 · 擅长${entry.agent.strengths.slice(0, 3).join("、") || entry.agent.title}`,
  }));

  const existingNames = new Set(rosterAgents.map((agent) => agent.name));
  for (const blueprint of SPECIALIST_BLUEPRINTS) {
    if (blueprint.pattern.test(topic) && !existingNames.has(blueprint.name)) {
      items.push({
        agent: {
          name: blueprint.name,
          avatar: blueprint.avatar,
          color: blueprint.color,
          title: blueprint.title,
          systemPrompt: blueprint.systemPrompt,
          strengths: blueprint.strengths,
          providerId: null,
          model: null,
          temperature: 0.6,
          allowWebSearch: blueprint.allowWebSearch,
          scope: "ephemeral",
          originRoomId: null,
        },
        isExistingRoster: false,
        reason: blueprint.reason,
      });
      break;
    }
  }

  return {
    suggestedTitle: deriveShortTitle(topic),
    items,
  };
}

export async function recommendCastForTopic(params: {
  topic: string;
  rosterAgents: Agent[];
  provider: ProviderConfig;
  model: string;
}): Promise<CastRecommendationResult> {
  const { topic, rosterAgents, provider, model } = params;
  const baseRecommendation = heuristicRecommendCast(topic, rosterAgents);
  if (provider.protocol === "demo" || !topic.trim()) {
    return baseRecommendation;
  }

  const rosterSummary = rosterAgents
    .map(
      (agent) =>
        `- id="${agent.id}", name="${agent.name}", title="${agent.title}", strengths="${agent.strengths.join("、")}"`,
    )
    .join("\n");

  const systemInstruction = [
    "你是多智能体群聊的「智能组局」策划官。",
    "根据用户给出的群聊议题：",
    "1. 拟定一个简短精炼的群聊标题（suggestedTitle，不超过 16 字）。",
    "2. 从现有角色库中挑选 3~4 位最能形成视角互补与交锋的成员（selectedRosterIds）。",
    "3. 判断现有角色库是否缺少针对该具体议题的垂直领域专家；若确实缺失，草拟 1 位临时专家角色（ephemeralAgent），若不缺则为 null。",
    "严格只输出 JSON：",
    "{\"suggestedTitle\":\"...\",\"selectedRosterIds\":[{\"id\":\"...\",\"reason\":\"...\"}],\"ephemeralAgent\":{\"name\":\"两到三字中文名\",\"avatar\":\"单个emoji\",\"color\":\"#hex\",\"title\":\"头衔\",\"systemPrompt\":\"第二人称人设指令\",\"strengths\":[\"专长1\",\"专长2\"],\"allowWebSearch\":true,\"reason\":\"补充理由\"} | null}",
  ].join("\n");

  try {
    const raw = await generateQuickCompletion({
      provider,
      model,
      systemInstruction,
      userPrompt: `议题：${topic}\n\n现有角色库：\n${rosterSummary}`,
      temperature: 0.4,
    });
    const startIdx = raw.indexOf("{");
    const endIdx = raw.lastIndexOf("}");
    if (startIdx >= 0 && endIdx > startIdx) {
      const parsed = JSON.parse(raw.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
      const selectedList = Array.isArray(parsed.selectedRosterIds) ? parsed.selectedRosterIds : [];
      const items: CastRecommendationItem[] = [];
      for (const rawEntry of selectedList) {
        const entry = rawEntry as Record<string, unknown>;
        const found = rosterAgents.find((agent) => agent.id === entry.id || agent.name === entry.id);
        if (found) {
          items.push({
            agent: { ...found },
            isExistingRoster: true,
            reason: typeof entry.reason === "string" ? entry.reason : `匹配 ${found.title} 视角`,
          });
        }
      }
      if (items.length > 0) {
        if (parsed.ephemeralAgent && typeof parsed.ephemeralAgent === "object") {
          const eph = parsed.ephemeralAgent as Record<string, unknown>;
          if (typeof eph.name === "string" && typeof eph.systemPrompt === "string") {
            items.push({
              agent: {
                name: eph.name.trim(),
                avatar: typeof eph.avatar === "string" ? eph.avatar : "✨",
                color: typeof eph.color === "string" ? eph.color : "#0891b2",
                title: typeof eph.title === "string" ? eph.title : "特邀领域专家",
                systemPrompt: eph.systemPrompt.trim(),
                strengths: Array.isArray(eph.strengths)
                  ? eph.strengths.map((tag) => String(tag))
                  : [],
                providerId: null,
                model: null,
                temperature: 0.6,
                allowWebSearch: Boolean(eph.allowWebSearch),
                scope: "ephemeral",
                originRoomId: null,
              },
              isExistingRoster: false,
              reason: typeof eph.reason === "string" ? eph.reason : "针对议题临时增补垂直领域视角",
            });
          }
        }
        return {
          suggestedTitle:
            typeof parsed.suggestedTitle === "string" && parsed.suggestedTitle.trim()
              ? parsed.suggestedTitle.trim()
              : baseRecommendation.suggestedTitle,
          items,
        };
      }
    }
  } catch {
    return baseRecommendation;
  }

  return baseRecommendation;
}
