import type {
  Agent,
  ArtifactChangeRef,
  Message,
  ProviderConfig,
  Room,
  RoomSummary,
  ServerEvent,
  StageSummary,
  WebCitation,
} from "../../shared/types";
import type { AppDatabase } from "../db";
import {
  estimateTokenCount,
  generateQuickCompletion,
  streamAgentTurn,
  type ToolDefinition,
} from "./llmAdapter";
import { parseMentionsFromText } from "./mentions";
import { buildCouncilQueue, selectNextSpeakerByModerator } from "./moderator";
import {
  buildFirstPersonContext,
  ImpersonationStreamGuard,
  resolveTurnPhase,
} from "./projection";
import { executeReadWebpage, executeWebSearch } from "./webTools";

type EventListener = (event: ServerEvent) => void;

interface ActiveRoomExecution {
  abortController: AbortController | null;
  transientModelOverrides: Map<string, { providerId: string; model: string }>;
}

export class RelayEngine {
  private readonly db: AppDatabase;
  private readonly listeners = new Set<EventListener>();
  private readonly activeExecutions = new Map<string, ActiveRoomExecution>();

  constructor(db: AppDatabase) {
    this.db = db;
  }

  public subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public emit(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        this.listeners.delete(listener);
      }
    }
  }

  private resolveProviderAndModel(
    preferredProviderId: string | null,
    preferredModel: string | null,
  ): { provider: ProviderConfig; model: string } {
    const settings = this.db.getSettings(false);
    const providers = this.db.listProviders(false);

    const chosenProviderId = preferredProviderId || settings.defaultProviderId;
    let provider =
      providers.find((item) => item.id === chosenProviderId && item.enabled) ??
      providers.find((item) => item.id === settings.defaultProviderId && item.enabled) ??
      providers.find((item) => item.protocol !== "demo" && item.enabled && item.apiKey.trim().length > 0) ??
      providers.find((item) => item.id === "demo")!;

    if (provider.protocol !== "demo" && !provider.apiKey.trim() && provider.id !== "ollama") {
      const configuredReal = providers.find(
        (item) =>
          item.protocol !== "demo" &&
          item.enabled &&
          (item.apiKey.trim().length > 0 || item.id === "ollama"),
      );
      const demoFallback = providers.find((item) => item.id === "demo");
      if (!preferredProviderId || preferredProviderId === settings.defaultProviderId) {
        provider = configuredReal ?? demoFallback ?? provider;
      }
    }

    const chosenModel =
      preferredModel && preferredModel.trim().length > 0
        ? preferredModel.trim()
        : provider.id === settings.defaultProviderId && settings.defaultModel
          ? settings.defaultModel
          : (provider.models[0] ?? "council-simulator-v1");

    if (provider.protocol !== "demo" && chosenModel === "council-simulator-v1") {
      return {
        provider,
        model: provider.models[0] ?? "deepseek-flash",
      };
    }

    return { provider, model: chosenModel };
  }

  private resolveModeratorModel(): { provider: ProviderConfig; model: string } {
    const settings = this.db.getSettings(false);
    return this.resolveProviderAndModel(settings.moderatorProviderId, settings.moderatorModel);
  }

  private expandMentionsToQueue(
    mentionIds: string[],
    mentionAll: boolean,
    cast: Agent[],
    excludeSenderId?: string,
  ): string[] {
    if (mentionAll) {
      return cast
        .filter((member) => member.id !== excludeSenderId)
        .map((member) => member.id);
    }
    const castIdSet = new Set(cast.map((member) => member.id));
    return mentionIds.filter((agentId) => castIdSet.has(agentId) && agentId !== excludeSenderId);
  }

  private planInitialQueueForHostTurn(
    room: Room,
    cast: Agent[],
    mentionIds: string[],
    mentionAll: boolean,
  ): { queue: string[]; moderatorNote: string | null; minTurnsNeeded: number } {
    if (cast.length === 0) {
      return { queue: [], moderatorNote: null, minTurnsNeeded: room.maxRelayTurns };
    }
    if (mentionAll || mentionIds.length > 0) {
      const explicitQueue = this.expandMentionsToQueue(mentionIds, mentionAll, cast);
      return {
        queue: explicitQueue,
        moderatorNote: mentionAll
          ? "响应群主 @全体 点名，按在场阵容顺序依次接力"
          : "响应群主 @点名 指定角色优先接力",
        minTurnsNeeded: Math.max(room.maxRelayTurns, explicitQueue.length),
      };
    }
    if (room.discussionMode === "council" && cast.length >= 2) {
      const councilQueue = buildCouncilQueue(cast);
      return {
        queue: councilQueue,
        moderatorNote: "议会合议模式：先由各角色互不可见独立盲答，最后交叉评议收敛",
        minTurnsNeeded: Math.max(room.maxRelayTurns, councilQueue.length),
      };
    }
    if (room.discussionMode === "round_robin") {
      const rrQueue = cast.map((member) => member.id);
      return {
        queue: rrQueue,
        moderatorNote: "全员轮询模式：按在场阵容顺序依次发言一轮",
        minTurnsNeeded: Math.max(room.maxRelayTurns, rrQueue.length),
      };
    }
    return {
      queue: [],
      moderatorNote: null,
      minTurnsNeeded: room.maxRelayTurns,
    };
  }

  public async postHostMessage(roomId: string, rawContent: string): Promise<Message> {
    const content = rawContent.trim();
    if (!content) {
      throw new Error("消息内容不能为空");
    }
    const room = this.db.getRoom(roomId);
    if (!room) {
      throw new Error(`未找到群聊: ${roomId}`);
    }
    const cast = this.db.getRoomCast(roomId);
    const { mentionIds, mentionAll } = parseMentionsFromText(content, cast);

    const hostMessage = this.db.createMessage({
      roomId,
      senderType: "host",
      senderId: "host",
      senderName: "群主",
      senderAvatar: "👤",
      senderColor: "#0f172a",
      modelLabel: null,
      content,
      mentions: mentionIds,
      mentionAll,
      status: "complete",
    });
    this.emit({ type: "message_created", roomId, message: hostMessage });

    if (this.activeExecutions.has(roomId)) {
      const updatedSummary = this.db.updateRoomState(roomId, {
        pendingHostInterrupt: true,
        queuedSpeakerIds: [],
        lastError: null,
        touchUpdatedAt: true,
      });
      this.emit({ type: "room_updated", room: updatedSummary });
      return hostMessage;
    }

    const planned = this.planInitialQueueForHostTurn(room, cast, mentionIds, mentionAll);
    const updatedSummary = this.db.updateRoomState(roomId, {
      relayStatus: cast.length > 0 ? "running" : "idle",
      queuedSpeakerIds: planned.queue,
      maxRelayTurns: planned.minTurnsNeeded,
      relayTurnCount: 0,
      moderatorNote: planned.moderatorNote,
      pendingHostInterrupt: false,
      lastError: null,
      touchUpdatedAt: true,
    });
    this.emit({ type: "room_updated", room: updatedSummary });

    if (cast.length > 0) {
      this.launchRoomLoop(roomId);
    }
    return hostMessage;
  }

  public async nudgeSingleAgent(roomId: string, agentId: string): Promise<void> {
    const room = this.db.getRoom(roomId);
    if (!room) {
      throw new Error(`未找到群聊: ${roomId}`);
    }
    const cast = this.db.getRoomCast(roomId);
    const targetAgent = cast.find((member) => member.id === agentId);
    if (!targetAgent) {
      throw new Error("该角色不在当前群聊阵容中");
    }
    const isCurrentlyRunning = this.activeExecutions.has(roomId);
    const nextQueue = [...room.queuedSpeakerIds.filter((queuedId) => queuedId !== agentId), agentId];
    const nextTurnCount = isCurrentlyRunning ? room.relayTurnCount : 0;
    const neededMaxTurns = Math.max(room.maxRelayTurns, nextTurnCount + nextQueue.length);

    const updated = this.db.updateRoomState(roomId, {
      queuedSpeakerIds: nextQueue,
      relayTurnCount: nextTurnCount,
      maxRelayTurns: neededMaxTurns,
      moderatorNote: isCurrentlyRunning
        ? room.moderatorNote
        : `响应群主手动点将：请 ${targetAgent.name} 发言`,
      relayStatus: "running",
      lastError: null,
      touchUpdatedAt: true,
    });
    this.emit({ type: "room_updated", room: updated });
    if (!isCurrentlyRunning) {
      this.launchRoomLoop(roomId);
    }
  }

  public async continueRelay(roomId: string): Promise<RoomSummary> {
    const room = this.db.getRoom(roomId);
    if (!room) {
      throw new Error(`未找到群聊: ${roomId}`);
    }
    const cast = this.db.getRoomCast(roomId);
    let nextQueue = room.queuedSpeakerIds;
    let nextMaxTurns = room.maxRelayTurns;
    if (nextQueue.length === 0 && cast.length > 0) {
      if (room.discussionMode === "council" && cast.length >= 2) {
        nextQueue = buildCouncilQueue(cast);
        nextMaxTurns = Math.max(nextMaxTurns, nextQueue.length);
      } else if (room.discussionMode === "round_robin") {
        nextQueue = cast.map((member) => member.id);
        nextMaxTurns = Math.max(nextMaxTurns, nextQueue.length);
      }
    }
    const updated = this.db.updateRoomState(roomId, {
      relayStatus: "running",
      queuedSpeakerIds: nextQueue,
      maxRelayTurns: nextMaxTurns,
      relayTurnCount: 0,
      lastError: null,
    });
    this.emit({ type: "room_updated", room: updated });
    if (!this.activeExecutions.has(roomId)) {
      this.launchRoomLoop(roomId);
    }
    return updated;
  }

  public hardStopRelay(roomId: string): RoomSummary {
    const activeExec = this.activeExecutions.get(roomId);
    if (activeExec?.abortController) {
      activeExec.abortController.abort();
    }
    this.activeExecutions.delete(roomId);

    const messages = this.db.listMessages(roomId);
    for (const msg of messages) {
      if (msg.status === "streaming") {
        const interrupted = this.db.updateMessage(msg.id, { status: "interrupted" });
        this.emit({ type: "message_completed", roomId, message: interrupted });
      }
    }

    const updated = this.db.updateRoomState(roomId, {
      relayStatus: "idle",
      activeSpeakerId: null,
      queuedSpeakerIds: [],
      pendingHostInterrupt: false,
    });
    this.emit({ type: "room_updated", room: updated });
    return updated;
  }

  public async recoverFromError(
    roomId: string,
    input: {
      mode: "retry" | "skip" | "swap_model";
      providerId?: string;
      model?: string;
      persistBinding?: boolean;
    },
  ): Promise<RoomSummary> {
    const room = this.db.getRoom(roomId);
    if (!room || !room.lastError) {
      throw new Error("当前群聊没有待恢复的异常状态");
    }
    const errorState = room.lastError;
    let nextQueue: string[];
    const transientOverrides = new Map<string, { providerId: string; model: string }>();

    if (input.mode === "skip") {
      nextQueue = [...errorState.remainingQueueIds];
    } else {
      nextQueue = [
        errorState.failedAgentId,
        ...errorState.remainingQueueIds.filter((agentId) => agentId !== errorState.failedAgentId),
      ];
      if (input.mode === "swap_model" && input.providerId && input.model) {
        if (input.persistBinding) {
          this.db.updateAgent(errorState.failedAgentId, {
            providerId: input.providerId,
            model: input.model,
          });
        } else {
          transientOverrides.set(errorState.failedAgentId, {
            providerId: input.providerId,
            model: input.model,
          });
        }
      }
    }

    const updated = this.db.updateRoomState(roomId, {
      relayStatus: "running",
      queuedSpeakerIds: nextQueue,
      lastError: null,
    });
    this.emit({ type: "room_updated", room: updated });
    this.launchRoomLoop(roomId, transientOverrides);
    return updated;
  }

  public async regenerateLastAgentMessage(roomId: string): Promise<void> {
    this.hardStopRelay(roomId);
    const messages = this.db.listMessages(roomId);
    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.senderType !== "agent") {
      throw new Error("最后一条消息不是 Agent 发言，无法重新生成");
    }
    const targetAgentId = lastMsg.senderId;
    this.db.truncateMessagesFromSeq(roomId, lastMsg.seq, true);
    this.emit({ type: "messages_truncated", roomId, fromSeqInclusive: lastMsg.seq });
    this.emit({
      type: "artifacts_reloaded",
      roomId,
      artifacts: this.db.listArtifacts(roomId),
    });
    this.emit({
      type: "summary_updated",
      roomId,
      summary: this.db.getLatestStageSummary(roomId),
    });

    const updated = this.db.updateRoomState(roomId, {
      relayStatus: "running",
      queuedSpeakerIds: [targetAgentId],
      relayTurnCount: 0,
      lastError: null,
    });
    this.emit({ type: "room_updated", room: updated });
    this.launchRoomLoop(roomId);
  }

  public async rollbackToMessage(
    roomId: string,
    messageId: string,
    options: { newHostContent?: string; rollbackArtifacts: boolean },
  ): Promise<void> {
    this.hardStopRelay(roomId);
    const targetMsg = this.db.getMessage(messageId);
    if (!targetMsg || targetMsg.roomId !== roomId) {
      throw new Error("未找到目标消息节点");
    }

    this.db.truncateMessagesFromSeq(roomId, targetMsg.seq, options.rollbackArtifacts);
    this.emit({ type: "messages_truncated", roomId, fromSeqInclusive: targetMsg.seq });
    this.emit({
      type: "artifacts_reloaded",
      roomId,
      artifacts: this.db.listArtifacts(roomId),
    });
    this.emit({
      type: "summary_updated",
      roomId,
      summary: this.db.getLatestStageSummary(roomId),
    });

    const idleRoom = this.db.updateRoomState(roomId, {
      relayStatus: "idle",
      activeSpeakerId: null,
      queuedSpeakerIds: [],
      relayTurnCount: 0,
      pendingHostInterrupt: false,
      lastError: null,
      touchUpdatedAt: true,
    });
    this.emit({ type: "room_updated", room: idleRoom });

    if (options.newHostContent && options.newHostContent.trim().length > 0) {
      await this.postHostMessage(roomId, options.newHostContent);
    }
  }

  private launchRoomLoop(
    roomId: string,
    initialTransientOverrides?: Map<string, { providerId: string; model: string }>,
  ): void {
    if (this.activeExecutions.has(roomId)) {
      return;
    }
    const executionState: ActiveRoomExecution = {
      abortController: null,
      transientModelOverrides: initialTransientOverrides ?? new Map(),
    };
    this.activeExecutions.set(roomId, executionState);

    void this.runRoomLoop(roomId, executionState).finally(() => {
      if (this.activeExecutions.get(roomId) === executionState) {
        this.activeExecutions.delete(roomId);
      }
    });
  }

  private async runRoomLoop(roomId: string, executionState: ActiveRoomExecution): Promise<void> {
    while (this.activeExecutions.get(roomId) === executionState) {
      const room = this.db.getRoom(roomId);
      if (!room) {
        return;
      }
      const cast = this.db.getRoomCast(roomId);
      if (cast.length === 0) {
        const idleSummary = this.db.updateRoomState(roomId, {
          relayStatus: "idle",
          activeSpeakerId: null,
          queuedSpeakerIds: [],
          pendingHostInterrupt: false,
        });
        this.emit({ type: "room_updated", room: idleSummary });
        return;
      }

      if (room.pendingHostInterrupt) {
        const messages = this.db.listMessages(roomId);
        const latestHostMessage = [...messages]
          .reverse()
          .find((message) => message.senderType === "host");
        const planned = latestHostMessage
          ? this.planInitialQueueForHostTurn(
              room,
              cast,
              latestHostMessage.mentions,
              latestHostMessage.mentionAll,
            )
          : { queue: [], moderatorNote: null, minTurnsNeeded: room.maxRelayTurns };
        const resetSummary = this.db.updateRoomState(roomId, {
          pendingHostInterrupt: false,
          queuedSpeakerIds: planned.queue,
          maxRelayTurns: planned.minTurnsNeeded,
          relayTurnCount: 0,
          moderatorNote: planned.moderatorNote,
          relayStatus: "running",
          activeSpeakerId: null,
        });
        this.emit({ type: "room_updated", room: resetSummary });
        continue;
      }

      let currentQueue = room.queuedSpeakerIds.filter((agentId) =>
        cast.some((member) => member.id === agentId),
      );

      if (
        currentQueue.length === 0 &&
        room.relayTurnCount > 0 &&
        (room.discussionMode === "council" || room.discussionMode === "round_robin")
      ) {
        const doneSummary = this.db.updateRoomState(roomId, {
          relayStatus: "idle",
          activeSpeakerId: null,
          queuedSpeakerIds: [],
          moderatorNote:
            room.discussionMode === "council"
              ? "议会独立盲答与合议裁定已完成，交还话语权等待群主拍板"
              : "全员轮询表态完毕，交还话语权给群主",
        });
        this.emit({ type: "room_updated", room: doneSummary });
        await this.compactRoomHistoryIfNeeded(roomId, false);
        return;
      }

      if (room.relayTurnCount >= room.maxRelayTurns) {
        const pausedSummary = this.db.updateRoomState(roomId, {
          relayStatus: "paused_limit",
          activeSpeakerId: null,
        });
        this.emit({ type: "room_updated", room: pausedSummary });
        await this.compactRoomHistoryIfNeeded(roomId, false);
        return;
      }

      if (room.discussionMode === "council" && currentQueue.length >= 2) {
        const priorMessages = this.db.listMessages(roomId);
        const blindAgents: Agent[] = [];
        const seenBlindIds = new Set<string>();
        for (const candidateId of currentQueue) {
          if (seenBlindIds.has(candidateId)) {
            break;
          }
          const candidate = cast.find((member) => member.id === candidateId);
          if (!candidate) {
            break;
          }
          const phase = resolveTurnPhase({
            room,
            speakingAgent: candidate,
            cast,
            messages: priorMessages,
          });
          if (!phase.isBlindCouncil) {
            break;
          }
          seenBlindIds.add(candidateId);
          blindAgents.push(candidate);
        }

        if (blindAgents.length >= 2) {
          const remainingAfterBlind = currentQueue.slice(blindAgents.length);
          const batchOutcome = await this.executeParallelBlindCouncilBatch(
            roomId,
            blindAgents,
            cast,
            remainingAfterBlind,
            executionState,
          );
          if (batchOutcome === "aborted" || batchOutcome === "paused_error") {
            return;
          }
          continue;
        }
      }

      let nextAgentId: string | null = currentQueue[0] ?? null;
      let turnNote: string | null = room.moderatorNote;

      if (nextAgentId) {
        currentQueue = currentQueue.slice(1);
        const queuedTarget = cast.find((member) => member.id === nextAgentId);
        if (queuedTarget) {
          const phasePreview = resolveTurnPhase({
            room,
            speakingAgent: queuedTarget,
            cast,
            messages: this.db.listMessages(roomId),
          });
          if (phasePreview.isBlindCouncil) {
            turnNote = `议会盲答阶段：${queuedTarget.name} 正在独立作答（已隔离同轮其他角色观点）`;
          } else if (phasePreview.isCouncilSynthesis) {
            turnNote = `议会合议阶段：${queuedTarget.name} 正在横向对比盲答分歧并收敛方案`;
          } else if (room.discussionMode === "round_robin") {
            turnNote = `轮询表态：按阵容顺序由 ${queuedTarget.name} 发言`;
          } else {
            turnNote = `点名队列接力：由 ${queuedTarget.name} 响应发言`;
          }
        }
      } else {
        const messages = this.db.listMessages(roomId);
        const artifacts = this.db.listArtifacts(roomId);
        const stageSummary = this.db.getLatestStageSummary(roomId);
        const moderatorConfig = this.resolveModeratorModel();
        const controller = new AbortController();
        executionState.abortController = controller;
        const decision = await selectNextSpeakerByModerator({
          room,
          cast,
          messages,
          artifacts,
          stageSummary,
          relayTurnCount: room.relayTurnCount,
          provider: moderatorConfig.provider,
          model: moderatorConfig.model,
          signal: controller.signal,
        });
        executionState.abortController = null;

        if (controller.signal.aborted || this.activeExecutions.get(roomId) !== executionState) {
          return;
        }

        const refreshedRoom = this.db.getRoom(roomId);
        if (refreshedRoom?.pendingHostInterrupt) {
          continue;
        }

        if (decision.action === "yield" || !decision.nextAgentId) {
          const doneSummary = this.db.updateRoomState(roomId, {
            relayStatus: "idle",
            activeSpeakerId: null,
            queuedSpeakerIds: [],
            moderatorNote: decision.reason,
          });
          this.emit({ type: "room_updated", room: doneSummary });
          await this.compactRoomHistoryIfNeeded(roomId, false);
          return;
        }
        nextAgentId = decision.nextAgentId;
        turnNote = decision.reason;
      }

      const speakingAgent = cast.find((member) => member.id === nextAgentId);
      if (!speakingAgent) {
        this.db.updateRoomState(roomId, { queuedSpeakerIds: currentQueue });
        continue;
      }

      const speakingSummary = this.db.updateRoomState(roomId, {
        relayStatus: "running",
        activeSpeakerId: speakingAgent.id,
        queuedSpeakerIds: currentQueue,
        moderatorNote: turnNote,
      });
      this.emit({ type: "room_updated", room: speakingSummary });

      const turnOutcome = await this.executeSingleAgentTurn(
        roomId,
        speakingAgent,
        cast,
        currentQueue,
        executionState,
      );

      if (turnOutcome === "aborted" || turnOutcome === "paused_error") {
        return;
      }
    }
  }

  private buildAgentTools(
    roomId: string,
    speakingAgent: Agent,
    messageId: string,
    signal: AbortSignal,
    onCitation: (citation: WebCitation) => void,
    onArtifactChange: (change: ArtifactChangeRef) => void,
  ): {
    tools: ToolDefinition[];
    executeTool: (toolName: string, args: Record<string, unknown>) => Promise<string>;
  } {
    const tools: ToolDefinition[] = [
      {
        name: "create_artifact",
        description: "在当前群聊中创建一份新的 Markdown 共享文档，用于沉淀结构化方案、结论或清单。",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string", description: "共享文档标题" },
            content: { type: "string", description: "完整 Markdown 正文内容" },
            summary: { type: "string", description: "本次创建的简短说明" },
          },
          required: ["title", "content"],
        },
      },
      {
        name: "patch_artifact",
        description:
          "对当前群聊已有的共享文档进行局部精确替换修订（优先用于长文档，避免重写全文）。",
        parameters: {
          type: "object",
          properties: {
            artifactTitleOrId: { type: "string", description: "目标共享文档的 ID 或标题" },
            targetText: { type: "string", description: "原文中需要被替换的精确片段" },
            replacementText: { type: "string", description: "替换后的新 Markdown 片段" },
            summary: { type: "string", description: "本次修订的一句话说明" },
          },
          required: ["artifactTitleOrId", "targetText", "replacementText"],
        },
      },
      {
        name: "rewrite_artifact",
        description: "全量重写当前群聊中某份已有共享文档的完整 Markdown 内容。",
        parameters: {
          type: "object",
          properties: {
            artifactTitleOrId: { type: "string", description: "目标共享文档的 ID 或标题" },
            content: { type: "string", description: "更新后的完整 Markdown 内容" },
            summary: { type: "string", description: "本次重写说明" },
          },
          required: ["artifactTitleOrId", "content"],
        },
      },
      {
        name: "read_artifact",
        description: "读取当前群聊中指定共享文档的完整最新 Markdown 原文（当文档较长被预览截断或需核对精确上下文时使用）。",
        parameters: {
          type: "object",
          properties: {
            artifactTitleOrId: { type: "string", description: "目标共享文档的 ID 或标题" },
          },
          required: ["artifactTitleOrId"],
        },
      },
    ];

    if (speakingAgent.allowWebSearch) {
      tools.push(
        {
          name: "web_search",
          description: "联网搜索外部公开事实、技术文档、竞品信息或最新进展。",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "精准搜索关键词" },
            },
            required: ["query"],
          },
        },
        {
          name: "read_webpage",
          description: "抓取并读取指定网页 URL 的正文纯文本内容。",
          parameters: {
            type: "object",
            properties: {
              url: { type: "string", description: "完整 http/https 链接" },
            },
            required: ["url"],
          },
        },
      );
    }

    const executeTool = async (
      toolName: string,
      args: Record<string, unknown>,
    ): Promise<string> => {
      if (toolName === "create_artifact") {
        const title = String(args.title ?? "未命名协作文档").trim();
        const content = String(args.content ?? "");
        const summary = String(args.summary ?? "创建共享文档");
        const existing = this.db.findArtifactByTitleOrId(roomId, title);
        if (existing) {
          const { artifact, snapshot } = this.db.updateArtifactWithSnapshot({
            artifactId: existing.id,
            content,
            authorType: "agent",
            authorId: speakingAgent.id,
            authorName: speakingAgent.name,
            messageId,
            action: "rewritten",
            summary,
          });
          const changeRef: ArtifactChangeRef = {
            artifactId: artifact.id,
            artifactTitle: artifact.title,
            snapshotId: snapshot.id,
            version: snapshot.version,
            action: "rewritten",
            summary: snapshot.summary,
          };
          onArtifactChange(changeRef);
          this.emit({ type: "artifact_updated", roomId, artifact, snapshot });
          return `已更新同名共享文档《${artifact.title}》至 v${artifact.currentVersion}`;
        }

        const { artifact, snapshot } = this.db.createArtifactWithSnapshot({
          roomId,
          title,
          content,
          authorType: "agent",
          authorId: speakingAgent.id,
          authorName: speakingAgent.name,
          messageId,
          summary,
        });
        const changeRef: ArtifactChangeRef = {
          artifactId: artifact.id,
          artifactTitle: artifact.title,
          snapshotId: snapshot.id,
          version: snapshot.version,
          action: "created",
          summary: snapshot.summary,
        };
        onArtifactChange(changeRef);
        this.emit({ type: "artifact_updated", roomId, artifact, snapshot });
        return `已创建共享文档《${artifact.title}》(ID: ${artifact.id}, v1)`;
      }

      if (toolName === "read_artifact") {
        const identifier = String(args.artifactTitleOrId ?? "");
        const existing = this.db.findArtifactByTitleOrId(roomId, identifier);
        if (!existing) {
          return `错误：未找到标题或 ID 为 "${identifier}" 的共享文档`;
        }
        return `### 《${existing.title}》 (ID: ${existing.id}, v${existing.currentVersion}, 最近更新: ${existing.updatedByName})\n\n${existing.content}`;
      }

      if (toolName === "patch_artifact") {
        const identifier = String(args.artifactTitleOrId ?? "");
        const targetText = String(args.targetText ?? "");
        const replacementText = String(args.replacementText ?? "");
        const summary = String(args.summary ?? "局部修订共享文档");
        const existing = this.db.findArtifactByTitleOrId(roomId, identifier);
        if (!existing) {
          return `错误：未找到标题或 ID 为 "${identifier}" 的共享文档`;
        }
        const firstMatchIdx = targetText ? existing.content.indexOf(targetText) : -1;
        if (!targetText || firstMatchIdx < 0) {
          return `错误：在《${existing.title}》中未精确匹配到目标片段，请先调用 read_artifact 核对原文或改用 rewrite_artifact`;
        }
        const secondMatchIdx = existing.content.indexOf(
          targetText,
          firstMatchIdx + targetText.length,
        );
        if (secondMatchIdx >= 0) {
          return `错误：目标片段在《${existing.title}》中出现了多次，存在替换歧义；请在 targetText 中附带前后相邻行以确保唯一匹配`;
        }
        const updatedContent =
          existing.content.slice(0, firstMatchIdx) +
          replacementText +
          existing.content.slice(firstMatchIdx + targetText.length);
        const { artifact, snapshot } = this.db.updateArtifactWithSnapshot({
          artifactId: existing.id,
          content: updatedContent,
          authorType: "agent",
          authorId: speakingAgent.id,
          authorName: speakingAgent.name,
          messageId,
          action: "patched",
          summary,
        });
        const changeRef: ArtifactChangeRef = {
          artifactId: artifact.id,
          artifactTitle: artifact.title,
          snapshotId: snapshot.id,
          version: snapshot.version,
          action: "patched",
          summary: snapshot.summary,
        };
        onArtifactChange(changeRef);
        this.emit({ type: "artifact_updated", roomId, artifact, snapshot });
        return `已成功局部修订《${artifact.title}》至 v${artifact.currentVersion}`;
      }

      if (toolName === "rewrite_artifact") {
        const identifier = String(args.artifactTitleOrId ?? "");
        const content = String(args.content ?? "");
        const summary = String(args.summary ?? "重写共享文档");
        const existing = this.db.findArtifactByTitleOrId(roomId, identifier);
        if (!existing) {
          const { artifact, snapshot } = this.db.createArtifactWithSnapshot({
            roomId,
            title: identifier || "协作共享文档",
            content,
            authorType: "agent",
            authorId: speakingAgent.id,
            authorName: speakingAgent.name,
            messageId,
            summary,
          });
          const changeRef: ArtifactChangeRef = {
            artifactId: artifact.id,
            artifactTitle: artifact.title,
            snapshotId: snapshot.id,
            version: snapshot.version,
            action: "created",
            summary: snapshot.summary,
          };
          onArtifactChange(changeRef);
          this.emit({ type: "artifact_updated", roomId, artifact, snapshot });
          return `未找到旧文档，已直接创建《${artifact.title}》v1`;
        }

        const { artifact, snapshot } = this.db.updateArtifactWithSnapshot({
          artifactId: existing.id,
          content,
          authorType: "agent",
          authorId: speakingAgent.id,
          authorName: speakingAgent.name,
          messageId,
          action: "rewritten",
          summary,
        });
        const changeRef: ArtifactChangeRef = {
          artifactId: artifact.id,
          artifactTitle: artifact.title,
          snapshotId: snapshot.id,
          version: snapshot.version,
          action: "rewritten",
          summary: snapshot.summary,
        };
        onArtifactChange(changeRef);
        this.emit({ type: "artifact_updated", roomId, artifact, snapshot });
        return `已全量更新《${artifact.title}》至 v${artifact.currentVersion}`;
      }

      if (toolName === "web_search") {
        const query = String(args.query ?? "");
        const settings = this.db.getSettings(false);
        const citations = await executeWebSearch(query, settings, signal);
        for (const citation of citations) {
          onCitation(citation);
        }
        if (citations.length === 0) {
          return `未检索到与 "${query}" 相关的外部网页结果，请结合已有专业知识谨慎作答。`;
        }
        return citations
          .map(
            (citation, index) =>
              `[${index + 1}] ${citation.title}\nURL: ${citation.url}\n摘要: ${citation.snippet}`,
          )
          .join("\n\n");
      }

      if (toolName === "read_webpage") {
        const url = String(args.url ?? "");
        const page = await executeReadWebpage(url, signal);
        onCitation({
          title: page.title,
          url: page.url,
          snippet: page.content.slice(0, 240),
        });
        return `标题: ${page.title}\n正文摘录:\n${page.content}`;
      }

      return `未知工具: ${toolName}`;
    };

    return { tools, executeTool };
  }

  private isExcessivePairPingPong(
    messages: Message[],
    currentSpeakerId: string,
    targetId: string,
  ): boolean {
    let lastHostIdx = -1;
    for (let idx = messages.length - 1; idx >= 0; idx -= 1) {
      if (messages[idx]!.senderType === "host") {
        lastHostIdx = idx;
        break;
      }
    }
    const postHostAgentMsgs = messages
      .slice(lastHostIdx + 1)
      .filter((msg) => msg.senderType === "agent" && msg.status === "complete");
    if (postHostAgentMsgs.length < 4) {
      return false;
    }
    const lastFour = postHostAgentMsgs.slice(-4);
    const pairSet = new Set([currentSpeakerId, targetId]);
    return lastFour.every((msg) => pairSet.has(msg.senderId));
  }

  private async executeParallelBlindCouncilBatch(
    roomId: string,
    blindAgents: Agent[],
    cast: Agent[],
    remainingAfterBlind: string[],
    executionState: ActiveRoomExecution,
  ): Promise<"completed" | "aborted" | "paused_error"> {
    const room = this.db.getRoom(roomId);
    if (!room) {
      return "aborted";
    }

    const priorMessages = this.db.listMessages(roomId);
    const artifacts = this.db.listArtifacts(roomId);
    const stageSummary = this.db.getLatestStageSummary(roomId);

    const namesLabel = blindAgents.map((member) => member.name).join("、");
    const batchRoomSummary = this.db.updateRoomState(roomId, {
      relayStatus: "running",
      activeSpeakerId: blindAgents[0]?.id ?? null,
      queuedSpeakerIds: remainingAfterBlind,
      moderatorNote: `议会盲答阶段：${namesLabel} 正在互不可见隔离态下并发独立作答…`,
    });
    this.emit({ type: "room_updated", room: batchRoomSummary });

    const batchController = new AbortController();
    executionState.abortController = batchController;

    const preparedEntries = blindAgents.map((speakingAgent) => {
      const transientOverride = executionState.transientModelOverrides.get(speakingAgent.id);
      const { provider, model } = this.resolveProviderAndModel(
        transientOverride?.providerId ?? speakingAgent.providerId,
        transientOverride?.model ?? speakingAgent.model,
      );
      const modelLabel = `${provider.name} · ${model}`;
      const projected = buildFirstPersonContext({
        room,
        speakingAgent,
        cast,
        messages: priorMessages,
        artifacts,
        stageSummary,
        hasArtifactTools: false,
        hasWebTools: speakingAgent.allowWebSearch,
      });
      const streamingMessage = this.db.createMessage({
        roomId,
        senderType: "agent",
        senderId: speakingAgent.id,
        senderName: speakingAgent.name,
        senderAvatar: speakingAgent.avatar,
        senderColor: speakingAgent.color,
        modelLabel,
        content: "",
        reasoning: "",
        meta: { phaseTag: "独立盲答" },
        status: "streaming",
      });
      this.emit({ type: "message_created", roomId, message: streamingMessage });
      return {
        speakingAgent,
        provider,
        model,
        projected,
        streamingMessage,
      };
    });

    interface BlindTaskResult {
      agent: Agent;
      status: "completed" | "aborted" | "error";
      errorMessage?: string;
    }

    const results: BlindTaskResult[] = await Promise.all(
      preparedEntries.map(async (entry): Promise<BlindTaskResult> => {
        const { speakingAgent, provider, model, projected, streamingMessage } = entry;
        const turnStartedAt = Date.now();
        let reportedOutputTokens = 0;
        let reasoningAcc = "";
        const citationsAcc: WebCitation[] = [];

        const otherNames = cast
          .filter((member) => member.id !== speakingAgent.id)
          .map((member) => member.name);
        const guard = new ImpersonationStreamGuard(speakingAgent.name, otherNames);

        const { tools, executeTool } = this.buildAgentTools(
          roomId,
          speakingAgent,
          streamingMessage.id,
          batchController.signal,
          (citation) => {
            citationsAcc.push(citation);
            this.emit({
              type: "message_delta",
              roomId,
              messageId: streamingMessage.id,
              citation,
            });
          },
          () => {},
        );
        const webOnlyTools = tools.filter(
          (tool) => tool.name === "web_search" || tool.name === "read_webpage",
        );

        try {
          await streamAgentTurn({
            provider,
            model,
            temperature: speakingAgent.temperature,
            systemInstruction: projected.systemInstruction,
            turns: projected.turns,
            tools: webOnlyTools,
            executeTool,
            onContentDelta: (rawDelta) => {
              const { safeDelta, impersonationDetected } = guard.push(rawDelta);
              if (safeDelta.length > 0) {
                this.emit({
                  type: "message_delta",
                  roomId,
                  messageId: streamingMessage.id,
                  contentDelta: safeDelta,
                });
              }
              return impersonationDetected;
            },
            onReasoningDelta: (reasoningDelta) => {
              reasoningAcc += reasoningDelta;
              this.emit({
                type: "message_delta",
                roomId,
                messageId: streamingMessage.id,
                reasoningDelta,
              });
            },
            onUsageTokens: (tokens) => {
              if (tokens > 0) {
                reportedOutputTokens += tokens;
              }
            },
            signal: batchController.signal,
            demoContext: {
              room,
              speakingAgent,
              cast,
              messages: priorMessages,
              artifacts,
              phaseTag: "独立盲答",
              isBlindCouncil: true,
            },
          });
        } catch (error) {
          if (batchController.signal.aborted || this.activeExecutions.get(roomId) !== executionState) {
            return { agent: speakingAgent, status: "aborted" };
          }
          const flushedOnError = guard.flush();
          if (!flushedOnError.finalContent) {
            this.db.deleteMessageById(streamingMessage.id);
            this.emit({
              type: "message_deleted",
              roomId,
              messageId: streamingMessage.id,
            });
          } else {
            const partialSaved = this.db.updateMessage(streamingMessage.id, {
              content: flushedOnError.finalContent,
              reasoning: reasoningAcc,
              citations: citationsAcc,
              status: "interrupted",
            });
            this.emit({ type: "message_completed", roomId, message: partialSaved });
          }
          return {
            agent: speakingAgent,
            status: "error",
            errorMessage: error instanceof Error ? error.message : String(error),
          };
        }

        const flushed = guard.flush();
        if (flushed.safeDelta.length > 0) {
          this.emit({
            type: "message_delta",
            roomId,
            messageId: streamingMessage.id,
            contentDelta: flushed.safeDelta,
          });
        }

        if (batchController.signal.aborted || this.activeExecutions.get(roomId) !== executionState) {
          const interruptedMsg = this.db.updateMessage(streamingMessage.id, {
            content: flushed.finalContent,
            reasoning: reasoningAcc,
            citations: citationsAcc,
            status: "interrupted",
          });
          this.emit({ type: "message_completed", roomId, message: interruptedMsg });
          return { agent: speakingAgent, status: "aborted" };
        }

        const latencyMs = Math.max(1, Date.now() - turnStartedAt);
        const tokenCount =
          reportedOutputTokens > 0
            ? reportedOutputTokens
            : estimateTokenCount(`${flushed.finalContent}\n${reasoningAcc}`);
        const completedMsg = this.db.updateMessage(streamingMessage.id, {
          content: flushed.finalContent,
          reasoning: reasoningAcc,
          mentions: [],
          mentionAll: false,
          citations: citationsAcc,
          meta: {
            latencyMs,
            tokenCount,
            phaseTag: "独立盲答",
          },
          status: "complete",
        });
        this.emit({ type: "message_completed", roomId, message: completedMsg });
        return { agent: speakingAgent, status: "completed" };
      }),
    );

    executionState.abortController = null;

    if (batchController.signal.aborted || this.activeExecutions.get(roomId) !== executionState) {
      return "aborted";
    }

    const completedCount = results.filter((res) => res.status === "completed").length;
    const failedResults = results.filter((res) => res.status === "error");

    const refreshedRoom = this.db.getRoom(roomId);
    if (!refreshedRoom) {
      return "aborted";
    }

    if (failedResults.length > 0) {
      const primaryFailed = failedResults[0]!;
      const retryOthers = failedResults.slice(1).map((item) => item.agent.id);
      const remainingQueue = [...retryOthers, ...remainingAfterBlind];
      const erroredRoom = this.db.updateRoomState(roomId, {
        relayStatus: "paused_error",
        activeSpeakerId: null,
        queuedSpeakerIds: remainingQueue,
        relayTurnCount: refreshedRoom.relayTurnCount + completedCount,
        lastError: {
          failedAgentId: primaryFailed.agent.id,
          failedAgentName: primaryFailed.agent.name,
          errorMessage: primaryFailed.errorMessage ?? "盲答调用失败",
          remainingQueueIds: remainingQueue,
          occurredAt: new Date().toISOString(),
        },
      });
      this.emit({ type: "room_updated", room: erroredRoom });
      return "paused_error";
    }

    if (refreshedRoom.pendingHostInterrupt) {
      return "completed";
    }

    const nextSummary = this.db.updateRoomState(roomId, {
      activeSpeakerId: null,
      queuedSpeakerIds: remainingAfterBlind,
      relayTurnCount: refreshedRoom.relayTurnCount + completedCount,
      touchUpdatedAt: true,
    });
    this.emit({ type: "room_updated", room: nextSummary });
    return "completed";
  }

  private async executeSingleAgentTurn(
    roomId: string,
    speakingAgent: Agent,
    cast: Agent[],
    remainingQueueBeforeTurn: string[],
    executionState: ActiveRoomExecution,
  ): Promise<"completed" | "aborted" | "paused_error"> {
    const room = this.db.getRoom(roomId);
    if (!room) {
      return "aborted";
    }

    const transientOverride = executionState.transientModelOverrides.get(speakingAgent.id);

    const { provider, model } = this.resolveProviderAndModel(
      transientOverride?.providerId ?? speakingAgent.providerId,
      transientOverride?.model ?? speakingAgent.model,
    );
    const modelLabel = `${provider.name} · ${model}`;

    const priorMessages = this.db.listMessages(roomId);
    const artifacts = this.db.listArtifacts(roomId);
    const stageSummary = this.db.getLatestStageSummary(roomId);
    const turnPhase = resolveTurnPhase({
      room,
      speakingAgent,
      cast,
      messages: priorMessages,
    });

    const projected = buildFirstPersonContext({
      room,
      speakingAgent,
      cast,
      messages: priorMessages,
      artifacts,
      stageSummary,
      hasArtifactTools: !turnPhase.isBlindCouncil,
      hasWebTools: speakingAgent.allowWebSearch,
    });

    const turnStartedAt = Date.now();
    let reportedOutputTokens = 0;

    const streamingMessage = this.db.createMessage({
      roomId,
      senderType: "agent",
      senderId: speakingAgent.id,
      senderName: speakingAgent.name,
      senderAvatar: speakingAgent.avatar,
      senderColor: speakingAgent.color,
      modelLabel,
      content: "",
      reasoning: "",
      meta: turnPhase.phaseTag ? { phaseTag: turnPhase.phaseTag } : {},
      status: "streaming",
    });
    this.emit({ type: "message_created", roomId, message: streamingMessage });

    const controller = new AbortController();
    executionState.abortController = controller;

    const otherNames = cast
      .filter((member) => member.id !== speakingAgent.id)
      .map((member) => member.name);
    const guard = new ImpersonationStreamGuard(speakingAgent.name, otherNames);

    let reasoningAcc = "";
    const citationsAcc: WebCitation[] = [];
    const artifactChangesAcc: ArtifactChangeRef[] = [];

    const { tools, executeTool } = this.buildAgentTools(
      roomId,
      speakingAgent,
      streamingMessage.id,
      controller.signal,
      (citation) => {
        citationsAcc.push(citation);
        this.emit({
          type: "message_delta",
          roomId,
          messageId: streamingMessage.id,
          citation,
        });
      },
      (artifactChange) => {
        artifactChangesAcc.push(artifactChange);
        this.emit({
          type: "message_delta",
          roomId,
          messageId: streamingMessage.id,
          artifactChange,
        });
      },
    );

    try {
      await streamAgentTurn({
        provider,
        model,
        temperature: speakingAgent.temperature,
        systemInstruction: projected.systemInstruction,
        turns: projected.turns,
        tools,
        executeTool,
        onContentDelta: (rawDelta) => {
          const { safeDelta, impersonationDetected } = guard.push(rawDelta);
          if (safeDelta.length > 0) {
            this.emit({
              type: "message_delta",
              roomId,
              messageId: streamingMessage.id,
              contentDelta: safeDelta,
            });
          }
          return impersonationDetected;
        },
        onReasoningDelta: (reasoningDelta) => {
          reasoningAcc += reasoningDelta;
          this.emit({
            type: "message_delta",
            roomId,
            messageId: streamingMessage.id,
            reasoningDelta,
          });
        },
        onUsageTokens: (tokens) => {
          if (tokens > 0) {
            reportedOutputTokens += tokens;
          }
        },
        signal: controller.signal,
        demoContext: {
          room,
          speakingAgent,
          cast,
          messages: priorMessages,
          artifacts,
          phaseTag: turnPhase.phaseTag,
          isBlindCouncil: turnPhase.isBlindCouncil,
        },
      });
    } catch (error) {
      executionState.abortController = null;
      if (controller.signal.aborted || this.activeExecutions.get(roomId) !== executionState) {
        return "aborted";
      }

      const flushedOnError = guard.flush();
      if (!flushedOnError.finalContent && artifactChangesAcc.length === 0) {
        this.db.deleteMessageById(streamingMessage.id);
        this.emit({
          type: "messages_truncated",
          roomId,
          fromSeqInclusive: streamingMessage.seq,
        });
      } else {
        const partialSaved = this.db.updateMessage(streamingMessage.id, {
          content: flushedOnError.finalContent,
          reasoning: reasoningAcc,
          citations: citationsAcc,
          artifactChanges: artifactChangesAcc,
          status: "interrupted",
        });
        this.emit({ type: "message_completed", roomId, message: partialSaved });
      }

      const errorText = error instanceof Error ? error.message : String(error);
      const erroredRoom = this.db.updateRoomState(roomId, {
        relayStatus: "paused_error",
        activeSpeakerId: null,
        queuedSpeakerIds: remainingQueueBeforeTurn,
        lastError: {
          failedAgentId: speakingAgent.id,
          failedAgentName: speakingAgent.name,
          errorMessage: errorText,
          remainingQueueIds: remainingQueueBeforeTurn,
          occurredAt: new Date().toISOString(),
        },
      });
      this.emit({ type: "room_updated", room: erroredRoom });
      return "paused_error";
    }

    executionState.abortController = null;
    const flushed = guard.flush();
    if (flushed.safeDelta.length > 0) {
      this.emit({
        type: "message_delta",
        roomId,
        messageId: streamingMessage.id,
        contentDelta: flushed.safeDelta,
      });
    }

    const finalContent =
      flushed.finalContent ||
      (artifactChangesAcc.length > 0
        ? `已完成对共享文档《${artifactChangesAcc[artifactChangesAcc.length - 1]!.artifactTitle}》的更新。`
        : "");

    if (controller.signal.aborted || this.activeExecutions.get(roomId) !== executionState) {
      const interruptedMsg = this.db.updateMessage(streamingMessage.id, {
        content: finalContent,
        reasoning: reasoningAcc,
        citations: citationsAcc,
        artifactChanges: artifactChangesAcc,
        status: "interrupted",
      });
      this.emit({ type: "message_completed", roomId, message: interruptedMsg });
      return "aborted";
    }

    const latestCast = this.db.getRoomCast(roomId);
    const parsedMentions = turnPhase.isBlindCouncil
      ? { mentionIds: [] as string[], mentionAll: false }
      : parseMentionsFromText(finalContent, latestCast, speakingAgent.id);
    const latencyMs = Math.max(1, Date.now() - turnStartedAt);
    const tokenCount =
      reportedOutputTokens > 0
        ? reportedOutputTokens
        : estimateTokenCount(`${finalContent}\n${reasoningAcc}`);

    const completedMsg = this.db.updateMessage(streamingMessage.id, {
      content: finalContent,
      reasoning: reasoningAcc,
      mentions: parsedMentions.mentionIds,
      mentionAll: parsedMentions.mentionAll,
      citations: citationsAcc,
      artifactChanges: artifactChangesAcc,
      meta: {
        latencyMs,
        tokenCount,
        ...(turnPhase.phaseTag ? { phaseTag: turnPhase.phaseTag } : {}),
      },
      status: "complete",
    });
    this.emit({ type: "message_completed", roomId, message: completedMsg });

    const refreshedRoom = this.db.getRoom(roomId);
    if (!refreshedRoom) {
      return "aborted";
    }
    if (refreshedRoom.pendingHostInterrupt) {
      return "completed";
    }

    const rawNewlyMentioned =
      turnPhase.isBlindCouncil || room.discussionMode === "round_robin"
        ? []
        : this.expandMentionsToQueue(
            parsedMentions.mentionIds,
            parsedMentions.mentionAll,
            latestCast,
            speakingAgent.id,
          );
    const updatedMessagesForGuard = [...priorMessages, completedMsg];
    const newlyMentioned =
      room.discussionMode === "free" && !parsedMentions.mentionAll
        ? rawNewlyMentioned.filter(
            (targetId) =>
              !this.isExcessivePairPingPong(updatedMessagesForGuard, speakingAgent.id, targetId),
          )
        : rawNewlyMentioned;

    const mergedQueue = [...refreshedRoom.queuedSpeakerIds];
    for (const targetId of newlyMentioned) {
      if (!mergedQueue.includes(targetId)) {
        mergedQueue.push(targetId);
      }
    }

    const nextRoomSummary = this.db.updateRoomState(roomId, {
      activeSpeakerId: null,
      queuedSpeakerIds: mergedQueue,
      relayTurnCount: refreshedRoom.relayTurnCount + 1,
      touchUpdatedAt: true,
    });
    this.emit({ type: "room_updated", room: nextRoomSummary });
    return "completed";
  }

  public async compactRoomHistoryIfNeeded(
    roomId: string,
    forceManual: boolean,
  ): Promise<StageSummary | null> {
    const settings = this.db.getSettings(false);
    const messages = this.db
      .listMessages(roomId)
      .filter((msg) => msg.status === "complete" && msg.content.trim().length > 0);
    const existingSummary = this.db.getLatestStageSummary(roomId);
    const summarizedUpTo = existingSummary?.upToSeq ?? 0;
    const uncompacted = messages.filter((msg) => msg.seq > summarizedUpTo);

    const uncompactedTokens = uncompacted.reduce(
      (sum, msg) => sum + estimateTokenCount(msg.content),
      0,
    );
    const hitTokenBudget = !forceManual && uncompacted.length >= 6 && uncompactedTokens >= 10000;
    const minRequired = forceManual ? 4 : settings.contextSummaryThreshold;
    const keepRecent = forceManual
      ? Math.min(4, Math.floor(messages.length / 2))
      : hitTokenBudget
        ? Math.min(settings.recentVerbatimCount, Math.max(4, Math.floor(uncompacted.length / 2)))
        : settings.recentVerbatimCount;

    if ((!hitTokenBudget && uncompacted.length < minRequired) || messages.length <= keepRecent + 1) {
      return existingSummary;
    }

    const sliceEndIndex = messages.length - keepRecent;
    const toSummarize = messages.filter(
      (msg, idx) => idx < sliceEndIndex && msg.seq > summarizedUpTo,
    );
    if (toSummarize.length === 0) {
      return existingSummary;
    }

    const targetUpToSeq = toSummarize[toSummarize.length - 1]!.seq;
    const moderatorConfig = this.resolveModeratorModel();

    const transcriptBlock = toSummarize
      .map((msg) => `[#${msg.seq} ${msg.senderName}]: ${msg.content.slice(0, 400)}`)
      .join("\n");

    let summaryBody = "";
    if (moderatorConfig.provider.protocol !== "demo") {
      try {
        summaryBody = await generateQuickCompletion({
          provider: moderatorConfig.provider,
          model: moderatorConfig.model,
          systemInstruction:
            "你是多智能体群聊的上下文压缩器。请将给定的早期对话与既有摘要合并提炼为结构化「阶段摘要」（包含：1. 群主明确的目标与硬约束；2. 各角色已达成的关键共识；3. 尚未解决的核心分歧）。控制在 350 字以内，不要寒暄。",
          userPrompt: `${
            existingSummary ? `既有阶段摘要：\n${existingSummary.summaryText}\n\n` : ""
          }新增归档对话（截至 #${targetUpToSeq}）：\n${transcriptBlock}`,
          temperature: 0.2,
        });
      } catch {
        summaryBody = "";
      }
    }

    if (!summaryBody) {
      const hostPoints = toSummarize
        .filter((msg) => msg.senderType === "host")
        .map((msg) => `- 群主诉求 (#${msg.seq}): ${msg.content.replace(/\s+/g, " ").slice(0, 90)}`);
      const agentPoints = toSummarize
        .filter((msg) => msg.senderType === "agent")
        .slice(-5)
        .map((msg) => `- ${msg.senderName} (#${msg.seq}): ${msg.content.replace(/\s+/g, " ").slice(0, 90)}`);
      summaryBody = [
        existingSummary ? `【前序脉络】\n${existingSummary.summaryText}` : "",
        `【归档要点（截至 #${targetUpToSeq}）】`,
        ...(hostPoints.length > 0 ? hostPoints : ["- 围绕群聊初始议题展开多轮推演"]),
        ...agentPoints,
      ]
        .filter(Boolean)
        .join("\n");
    }

    const saved = this.db.saveStageSummary(roomId, targetUpToSeq, summaryBody);
    this.emit({ type: "summary_updated", roomId, summary: saved });
    return saved;
  }
}
