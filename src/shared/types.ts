export type ModelProtocol = "openai" | "anthropic" | "gemini" | "demo";

export const BUILTIN_PROVIDER_IDS = [
  "openai",
  "anthropic",
  "gemini",
  "deepseek",
  "qwen",
  "kimi",
  "zhipu",
  "siliconflow",
  "xai",
  "openrouter",
  "ollama",
  "demo",
] as const;

export interface ProviderConfig {
  id: string;
  name: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey: string;
  hasApiKey?: boolean;
  fromEnv?: boolean;
  models: string[];
  enabled: boolean;
}

export type SearchBackend = "auto" | "tavily" | "serper" | "exa" | "duckduckgo";

export interface GlobalSettings {
  defaultProviderId: string;
  defaultModel: string;
  moderatorProviderId: string;
  moderatorModel: string;
  defaultMaxRelayTurns: number;
  contextSummaryThreshold: number;
  recentVerbatimCount: number;
  searchBackend: SearchBackend;
  searchApiKey: string;
  hasSearchApiKey?: boolean;
}

export type AgentScope = "roster" | "ephemeral";

export interface Agent {
  id: string;
  name: string;
  avatar: string;
  color: string;
  title: string;
  systemPrompt: string;
  strengths: string[];
  providerId: string | null;
  model: string | null;
  temperature: number;
  allowWebSearch: boolean;
  scope: AgentScope;
  originRoomId: string | null;
  createdAt: string;
}

export type RelayStatus = "idle" | "running" | "paused_limit" | "paused_error";
export type DiscussionMode = "free" | "council" | "debate" | "round_robin";

export interface RelayErrorState {
  failedAgentId: string;
  failedAgentName: string;
  errorMessage: string;
  remainingQueueIds: string[];
  occurredAt: string;
}

export interface Room {
  id: string;
  title: string;
  topic: string;
  discussionMode: DiscussionMode;
  maxRelayTurns: number;
  relayStatus: RelayStatus;
  activeSpeakerId: string | null;
  queuedSpeakerIds: string[];
  relayTurnCount: number;
  moderatorNote: string | null;
  pendingHostInterrupt: boolean;
  lastError: RelayErrorState | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomSummary extends Room {
  cast: Agent[];
  messageCount: number;
  artifactCount: number;
  lastMessagePreview: string | null;
}

export interface WebCitation {
  query?: string;
  title: string;
  url: string;
  snippet: string;
}

export interface ArtifactChangeRef {
  artifactId: string;
  artifactTitle: string;
  snapshotId: string;
  version: number;
  action: "created" | "patched" | "rewritten" | "restored" | "host_edited";
  summary: string;
}

export type SenderType = "host" | "agent" | "artifact_notice";
export type MessageStatus = "streaming" | "complete" | "interrupted";

export interface MessageMeta {
  latencyMs?: number;
  tokenCount?: number;
  phaseTag?: string;
}

export interface Message {
  id: string;
  roomId: string;
  seq: number;
  senderType: SenderType;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  senderColor: string;
  modelLabel: string | null;
  content: string;
  reasoning: string;
  mentions: string[];
  mentionAll: boolean;
  citations: WebCitation[];
  artifactChanges: ArtifactChangeRef[];
  meta?: MessageMeta;
  status: MessageStatus;
  createdAt: string;
}

export interface Artifact {
  id: string;
  roomId: string;
  title: string;
  content: string;
  currentVersion: number;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactSnapshot {
  id: string;
  artifactId: string;
  roomId: string;
  version: number;
  title: string;
  content: string;
  authorType: "host" | "agent";
  authorId: string;
  authorName: string;
  messageId: string | null;
  action: "created" | "patched" | "rewritten" | "restored" | "host_edited";
  summary: string;
  createdAt: string;
}

export interface StageSummary {
  id: string;
  roomId: string;
  upToSeq: number;
  summaryText: string;
  createdAt: string;
}

export interface CastRecommendationItem {
  agent: Omit<Agent, "id" | "createdAt"> & { id?: string };
  isExistingRoster: boolean;
  reason: string;
}

export interface CastRecommendationResult {
  suggestedTitle: string;
  items: CastRecommendationItem[];
}

export type ServerEvent =
  | { type: "room_updated"; room: RoomSummary }
  | { type: "message_created"; roomId: string; message: Message }
  | {
      type: "message_delta";
      roomId: string;
      messageId: string;
      contentDelta?: string;
      reasoningDelta?: string;
      citation?: WebCitation;
      artifactChange?: ArtifactChangeRef;
    }
  | { type: "message_completed"; roomId: string; message: Message }
  | { type: "message_deleted"; roomId: string; messageId: string }
  | { type: "messages_truncated"; roomId: string; fromSeqInclusive: number }
  | { type: "artifact_updated"; roomId: string; artifact: Artifact; snapshot: ArtifactSnapshot }
  | { type: "artifacts_reloaded"; roomId: string; artifacts: Artifact[] }
  | { type: "summary_updated"; roomId: string; summary: StageSummary | null };
