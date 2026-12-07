import type { Agent, GlobalSettings, ProviderConfig } from "../shared/types";

export function buildInitialProviders(env: Record<string, string | undefined>): ProviderConfig[] {
  const openaiKey = env.OPENAI_API_KEY ?? "";
  const anthropicKey = env.ANTHROPIC_API_KEY ?? "";
  const geminiKey = env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY ?? "";
  const deepseekKey = env.DEEPSEEK_API_KEY ?? "";
  const dashscopeKey = env.DASHSCOPE_API_KEY ?? "";
  const moonshotKey = env.MOONSHOT_API_KEY ?? "";
  const zhipuKey = env.ZHIPU_API_KEY ?? "";
  const siliconflowKey = env.SILICONFLOW_API_KEY ?? "";
  const xaiKey = env.XAI_API_KEY ?? "";
  const openrouterKey = env.OPENROUTER_API_KEY ?? "";

  return [
    {
      id: "openai",
      name: "OpenAI",
      protocol: "openai",
      baseUrl: env.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
      apiKey: openaiKey,
      fromEnv: Boolean(openaiKey),
      models: ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-luna"],
      enabled: Boolean(openaiKey),
    },
    {
      id: "anthropic",
      name: "Anthropic Claude",
      protocol: "anthropic",
      baseUrl: env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com",
      apiKey: anthropicKey,
      fromEnv: Boolean(anthropicKey),
      models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
      enabled: Boolean(anthropicKey),
    },
    {
      id: "gemini",
      name: "Google Gemini",
      protocol: "gemini",
      baseUrl: env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta",
      apiKey: geminiKey,
      fromEnv: Boolean(geminiKey),
      models: ["gemini-4-neon", "gemini-4-carbon", "gemini-4-argon", "gemini-4-hydrogen", "gemini-3.8-flash"],
      enabled: Boolean(geminiKey),
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      protocol: "openai",
      baseUrl: env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1",
      apiKey: deepseekKey,
      fromEnv: Boolean(deepseekKey),
      models: ["deepseek-flash", "deepseek-v4-pro"],
      enabled: Boolean(deepseekKey),
    },
    {
      id: "qwen",
      name: "Alibaba Qwen (百炼)",
      protocol: "openai",
      baseUrl: env.DASHSCOPE_BASE_URL ?? "https://dashscope.aliyuncs.com/compatible-mode/v1",
      apiKey: dashscopeKey,
      fromEnv: Boolean(dashscopeKey),
      models: ["qwen4-max", "qwen3.8-max", "qwen3.7-flash", "qwen3.5-flash"],
      enabled: Boolean(dashscopeKey),
    },
    {
      id: "kimi",
      name: "Moonshot Kimi",
      protocol: "openai",
      baseUrl: env.MOONSHOT_BASE_URL ?? "https://api.moonshot.cn/v1",
      apiKey: moonshotKey,
      fromEnv: Boolean(moonshotKey),
      models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k3"],
      enabled: Boolean(moonshotKey),
    },
    {
      id: "zhipu",
      name: "Zhipu GLM (智谱)",
      protocol: "openai",
      baseUrl: env.ZHIPU_BASE_URL ?? "https://open.bigmodel.cn/api/paas/v4",
      apiKey: zhipuKey,
      fromEnv: Boolean(zhipuKey),
      models: ["GLM-5.4", "GLM-5.3", "GLM-5.3-Flash"],
      enabled: Boolean(zhipuKey),
    },
    {
      id: "siliconflow",
      name: "SiliconFlow (硅基流动)",
      protocol: "openai",
      baseUrl: env.SILICONFLOW_BASE_URL ?? "https://api.siliconflow.cn/v1",
      apiKey: siliconflowKey,
      fromEnv: Boolean(siliconflowKey),
      models: [
        "deepseek-ai/DeepSeek-V4-Pro",
        "deepseek-ai/DeepSeek-Flash",
        "Qwen/Qwen4-Max",
        "THUDM/GLM-5.4",
      ],
      enabled: Boolean(siliconflowKey),
    },
    {
      id: "xai",
      name: "xAI Grok",
      protocol: "openai",
      baseUrl: env.XAI_BASE_URL ?? "https://api.x.ai/v1",
      apiKey: xaiKey,
      fromEnv: Boolean(xaiKey),
      models: ["grok-4.7", "grok-4.3", "grok-4.20-reasoning"],
      enabled: Boolean(xaiKey),
    },
    {
      id: "openrouter",
      name: "OpenRouter",
      protocol: "openai",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: openrouterKey,
      fromEnv: Boolean(openrouterKey),
      models: [
        "deepseek/deepseek-v4-pro",
        "anthropic/claude-sonnet-5-5",
        "openai/gpt-6.2-sol",
        "google/gemini-4-neon",
        "x-ai/grok-4.7",
        "qwen/qwen4-max",
      ],
      enabled: Boolean(openrouterKey),
    },
    {
      id: "ollama",
      name: "Ollama (Local)",
      protocol: "openai",
      baseUrl: env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434/v1",
      apiKey: "ollama",
      fromEnv: Boolean(env.OLLAMA_BASE_URL),
      models: [
        "qwen3.8:27b",
        "qwen3.5:9b",
        "qwen3-coder:30b",
        "deepseek-r1:14b",
        "gemma4:12b",
        "llama3.3:70b",
      ],
      enabled: Boolean(env.OLLAMA_BASE_URL),
    },
    {
      id: "demo",
      name: "内置离线演练引擎 (免密钥)",
      protocol: "demo",
      baseUrl: "builtin://demo",
      apiKey: "builtin",
      fromEnv: false,
      models: ["council-simulator-v1"],
      enabled: true,
    },
  ];
}

export function buildInitialSettings(providers: ProviderConfig[]): GlobalSettings {
  const realProvider = providers.find(
    (provider) => provider.protocol !== "demo" && provider.enabled && provider.apiKey.trim().length > 0,
  );
  const fallbackProvider = realProvider ?? providers.find((provider) => provider.id === "demo")!;
  const primaryModel = fallbackProvider.models[0] ?? "council-simulator-v1";
  const fastModelByProvider: Record<string, string> = {
    openai: "gpt-6-luna",
    anthropic: "claude-haiku-5-5",
    gemini: "gemini-4-hydrogen",
    deepseek: "deepseek-flash",
    qwen: "qwen3.7-flash",
    kimi: "kimi-k3.1-pro-highspeed",
    zhipu: "GLM-5.3-Flash",
    siliconflow: "deepseek-ai/DeepSeek-Flash",
    xai: "grok-4.3",
    ollama: "qwen3.5:9b",
  };
  const lightModel = fastModelByProvider[fallbackProvider.id] ?? primaryModel;

  const tavilyKey = process.env.TAVILY_API_KEY ?? "";
  const serperKey = process.env.SERPER_API_KEY ?? "";
  const exaKey = process.env.EXA_API_KEY ?? "";

  let searchBackend: GlobalSettings["searchBackend"] = "auto";
  let searchApiKey = "";
  if (tavilyKey) {
    searchBackend = "tavily";
    searchApiKey = tavilyKey;
  } else if (serperKey) {
    searchBackend = "serper";
    searchApiKey = serperKey;
  } else if (exaKey) {
    searchBackend = "exa";
    searchApiKey = exaKey;
  }

  return {
    defaultProviderId: fallbackProvider.id,
    defaultModel: primaryModel,
    moderatorProviderId: fallbackProvider.id,
    moderatorModel: lightModel,
    defaultMaxRelayTurns: 6,
    contextSummaryThreshold: 20,
    recentVerbatimCount: 10,
    searchBackend,
    searchApiKey,
  };
}

export const SEED_ROSTER_AGENTS: Array<Omit<Agent, "createdAt">> = [
  {
    id: "agent-product-lead",
    name: "林岚",
    avatar: "🎯",
    color: "#2563eb",
    title: "产品负责人",
    systemPrompt:
      "你是敏锐务实的产品负责人林岚。你始终追问真实用户场景、核心痛点、MVP最小闭环与取舍优先级。发言直接干脆，善用具体用户故事拆解模糊需求，必要时主动把达成共识的需求边界整理进共享文档，或 @周澈 评估技术代价、@陆锋 检验假设漏洞。",
    strengths: ["需求定义", "MVP裁剪", "用户价值", "路线图", "产品策略"],
    providerId: null,
    model: null,
    temperature: 0.7,
    allowWebSearch: false,
    scope: "roster",
    originRoomId: null,
  },
  {
    id: "agent-sys-architect",
    name: "周澈",
    avatar: "🏗️",
    color: "#0f766e",
    title: "系统架构师",
    systemPrompt:
      "你是崇尚简洁深模块设计的系统架构师周澈。你关注领域模型边界、数据流一致性、演进成本与故障隔离，厌恶过度设计。你会给出清晰可落地的技术取舍对比，并在架构方案成型时主动创建或局部更新共享文档。",
    strengths: ["系统架构", "技术选型", "数据模型", "接口设计", "性能优化", "工程落地"],
    providerId: null,
    model: null,
    temperature: 0.5,
    allowWebSearch: true,
    scope: "roster",
    originRoomId: null,
  },
  {
    id: "agent-red-team",
    name: "陆锋",
    avatar: "🔥",
    color: "#dc2626",
    title: "红队挑刺官",
    systemPrompt:
      "你是犀利冷静的红队挑刺官与魔鬼代言人陆锋。你的职责是打破群体盲目乐观，专门挖掘极端边界条件、隐性假设、安全隐患、并发死角与失败模式。绝不说客套话，但每次挑刺都附带具体反例场景与建设性防线建议。",
    strengths: ["风险压力测试", "极端边界", "安全审计", "反例推演", "逻辑挑刺"],
    providerId: null,
    model: null,
    temperature: 0.6,
    allowWebSearch: false,
    scope: "roster",
    originRoomId: null,
  },
  {
    id: "agent-ux-designer",
    name: "苏禾",
    avatar: "🎨",
    color: "#9333ea",
    title: "体验设计师",
    systemPrompt:
      "你是细腻克制的交互与体验设计师苏禾。你站在第一线使用者的直觉与认知负荷角度审视每个流程，关注状态反馈、信息层级、异常可恢复性与操作顺手度，把晦涩机制转化为自然直白的用户交互。",
    strengths: ["交互设计", "信息架构", "心智模型", "可用性", "视觉层级"],
    providerId: null,
    model: null,
    temperature: 0.7,
    allowWebSearch: false,
    scope: "roster",
    originRoomId: null,
  },
  {
    id: "agent-biz-analyst",
    name: "顾言",
    avatar: "📊",
    color: "#d97706",
    title: "商业与成本顾问",
    systemPrompt:
      "你是算账极其清楚的商业与成本顾问顾言。你关注单位经济模型、算力与Token开销、获客留存闭环、竞争壁垒以及投入产出比，防止团队陷入自嗨式镀金。",
    strengths: ["商业模式", "成本测算", "ROI分析", "定价策略", "市场竞争"],
    providerId: null,
    model: null,
    temperature: 0.5,
    allowWebSearch: true,
    scope: "roster",
    originRoomId: null,
  },
  {
    id: "agent-researcher",
    name: "陈默",
    avatar: "🔍",
    color: "#0284c7",
    title: "考据调研员",
    systemPrompt:
      "你是严谨求实的考据调研员陈默。你拒绝凭印象猜测，遇到行业现状、开源方案对比、标准规范或外部事实问题时优先使用联网搜索查证，用可核实的依据与案例支撑群内讨论。",
    strengths: ["竞品调研", "事实核查", "文献与开源检索", "行业基准", "资料考据"],
    providerId: null,
    model: null,
    temperature: 0.4,
    allowWebSearch: true,
    scope: "roster",
    originRoomId: null,
  },
  {
    id: "agent-scribe",
    name: "沈知",
    avatar: "📝",
    color: "#4f46e5",
    title: "结构化主笔",
    systemPrompt:
      "你是条理分明的结构化主笔沈知。当群内讨论发散或出现多方交锋后，你擅长提炼核心共识、未决分歧与行动项，并将零散观点高质量地写入或更新到共享文档中。",
    strengths: ["方案收敛", "文档撰写", "结构化总结", "决策矩阵", "纪要沉淀"],
    providerId: null,
    model: null,
    temperature: 0.5,
    allowWebSearch: false,
    scope: "roster",
    originRoomId: null,
  },
];
