import { join, resolve } from "node:path";
import type { Agent, DiscussionMode } from "../shared/types";
import type { AppDatabase } from "./db";
import { recommendCastForTopic } from "./domain/casting";
import { formatRoomMarkdownExport, formatRosterJsonExport } from "./domain/exportService";
import { generateQuickCompletion } from "./domain/llmAdapter";
import type { RelayEngine } from "./domain/relayEngine";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createAppHandler(params: {
  db: AppDatabase;
  relay: RelayEngine;
  publicDir: string;
}): (request: Request) => Promise<Response> {
  const { db, relay, publicDir } = params;

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    try {
      if (method === "GET" && pathname === "/api/events") {
        let cleanup: (() => void) | null = null;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            const sendRaw = (rawText: string) => {
              try {
                controller.enqueue(encoder.encode(rawText));
              } catch {
                if (cleanup) {
                  cleanup();
                }
              }
            };

            sendRaw(": connected\n\n");
            const unsubscribe = relay.subscribe((event) => {
              sendRaw(`data: ${JSON.stringify(event)}\n\n`);
            });
            const heartbeat = setInterval(() => {
              sendRaw(": ping\n\n");
            }, 15000);

            cleanup = () => {
              clearInterval(heartbeat);
              unsubscribe();
            };
            request.signal.addEventListener("abort", () => {
              if (cleanup) {
                cleanup();
              }
            });
          },
          cancel() {
            if (cleanup) {
              cleanup();
            }
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          },
        });
      }

      if (method === "GET" && pathname === "/api/bootstrap") {
        return jsonResponse({
          settings: db.getSettings(true),
          providers: db.listProviders(true),
          roster: db.listRosterAgents(),
          rooms: db.listRooms(),
        });
      }

      if (method === "PUT" && pathname === "/api/settings") {
        const body = await parseJsonBody(request);
        db.saveSettings({
          defaultProviderId:
            typeof body.defaultProviderId === "string" ? body.defaultProviderId : undefined,
          defaultModel: typeof body.defaultModel === "string" ? body.defaultModel : undefined,
          moderatorProviderId:
            typeof body.moderatorProviderId === "string" ? body.moderatorProviderId : undefined,
          moderatorModel: typeof body.moderatorModel === "string" ? body.moderatorModel : undefined,
          defaultMaxRelayTurns:
            typeof body.defaultMaxRelayTurns === "number"
              ? Math.max(1, Math.min(30, body.defaultMaxRelayTurns))
              : undefined,
          contextSummaryThreshold:
            typeof body.contextSummaryThreshold === "number"
              ? Math.max(6, body.contextSummaryThreshold)
              : undefined,
          recentVerbatimCount:
            typeof body.recentVerbatimCount === "number"
              ? Math.max(4, body.recentVerbatimCount)
              : undefined,
          searchBackend:
            typeof body.searchBackend === "string"
              ? (body.searchBackend as ReturnType<typeof db.getSettings>["searchBackend"])
              : undefined,
          searchApiKey: typeof body.searchApiKey === "string" ? body.searchApiKey : undefined,
        });
        return jsonResponse({ settings: db.getSettings(true) });
      }

      if (method === "POST" && pathname === "/api/providers") {
        const body = await parseJsonBody(request);
        const models = Array.isArray(body.models)
          ? body.models.map((item) => String(item).trim()).filter(Boolean)
          : [];
        db.upsertProvider({
          id: typeof body.id === "string" ? body.id : undefined,
          name: String(body.name ?? "自定义供应商"),
          protocol:
            body.protocol === "anthropic" || body.protocol === "gemini" || body.protocol === "demo"
              ? body.protocol
              : "openai",
          baseUrl: String(body.baseUrl ?? ""),
          apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
          models,
          enabled: body.enabled !== false,
        });
        return jsonResponse({ providers: db.listProviders(true) });
      }

      if (method === "POST" && pathname === "/api/providers/fetch-models") {
        const body = await parseJsonBody(request);
        const providerId = typeof body.id === "string" ? body.id : "";
        const existing = providerId ? db.getProvider(providerId) : null;
        const protocol =
          body.protocol === "anthropic" || body.protocol === "gemini" ? body.protocol : "openai";
        const baseUrl = String(body.baseUrl ?? existing?.baseUrl ?? "").replace(/\/+$/, "");
        const rawKey =
          typeof body.apiKey === "string" && body.apiKey !== "••••••••" && body.apiKey.trim()
            ? body.apiKey.trim()
            : (existing?.apiKey ?? "");

        if (!baseUrl) {
          return jsonResponse({ error: "请先填写 Base URL" }, 400);
        }

        let discoveredModels: string[] = [];
        const fetchSignal = AbortSignal.timeout(10000);
        if (protocol === "gemini") {
          const resp = await fetch(`${baseUrl}/models?key=${encodeURIComponent(rawKey)}`, {
            signal: fetchSignal,
          });
          if (!resp.ok) {
            throw new Error(`拉取 Gemini 模型列表失败 (${resp.status})`);
          }
          const data = (await resp.json()) as { models?: Array<{ name?: string }> };
          discoveredModels = (data.models ?? [])
            .map((entry) => String(entry.name ?? "").replace(/^models\//, ""))
            .filter(Boolean);
        } else if (protocol === "anthropic") {
          const endpoint = baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`;
          const resp = await fetch(endpoint, {
            headers: {
              "x-api-key": rawKey,
              "anthropic-version": "2023-06-01",
            },
            signal: fetchSignal,
          });
          if (!resp.ok) {
            throw new Error(`拉取 Anthropic 模型列表失败 (${resp.status})`);
          }
          const data = (await resp.json()) as { data?: Array<{ id?: string }> };
          discoveredModels = (data.data ?? [])
            .map((entry) => String(entry.id ?? ""))
            .filter(Boolean);
        } else {
          const headers: Record<string, string> = {};
          if (rawKey) {
            headers.Authorization = `Bearer ${rawKey}`;
          }
          const resp = await fetch(`${baseUrl}/models`, { headers, signal: fetchSignal });
          if (!resp.ok) {
            throw new Error(`拉取模型列表失败 (${resp.status})`);
          }
          const data = (await resp.json()) as { data?: Array<{ id?: string }> };
          discoveredModels = (data.data ?? [])
            .map((entry) => String(entry.id ?? ""))
            .filter(Boolean);
        }
        return jsonResponse({ models: discoveredModels.slice(0, 60) });
      }

      if (method === "POST" && pathname === "/api/providers/test") {
        const body = await parseJsonBody(request);
        const providerId = typeof body.id === "string" ? body.id : "";
        const existing = providerId ? db.getProvider(providerId) : null;
        const protocol =
          body.protocol === "anthropic" ||
          body.protocol === "gemini" ||
          body.protocol === "demo"
            ? body.protocol
            : "openai";
        if (protocol === "demo") {
          return jsonResponse({
            ok: true,
            model: "council-simulator-v1",
            latencyMs: 1,
            replyPreview: "OK (内置离线演练引擎就绪)",
          });
        }
        const baseUrl = String(body.baseUrl ?? existing?.baseUrl ?? "").replace(/\/+$/, "");
        const rawKey =
          typeof body.apiKey === "string" && body.apiKey !== "••••••••" && body.apiKey.trim()
            ? body.apiKey.trim()
            : (existing?.apiKey ?? "");
        const candidateModel =
          (typeof body.model === "string" ? body.model.trim() : "") ||
          existing?.models[0] ||
          "";
        if (!baseUrl || !candidateModel) {
          return jsonResponse({ error: "请先填写 Base URL 与至少一个可用模型名称" }, 400);
        }
        const startedAt = Date.now();
        const reply = await generateQuickCompletion({
          provider: {
            id: providerId || "probe",
            name: existing?.name ?? "Probe",
            protocol,
            baseUrl,
            apiKey: rawKey,
            fromEnv: false,
            models: [candidateModel],
            enabled: true,
          },
          model: candidateModel,
          systemInstruction: "You are a connectivity check. Reply concisely with OK.",
          userPrompt: "ping",
          temperature: 0,
          signal: AbortSignal.timeout(12000),
        });
        const latencyMs = Math.max(1, Date.now() - startedAt);
        return jsonResponse({
          ok: true,
          model: candidateModel,
          latencyMs,
          replyPreview: reply.trim().slice(0, 60) || "OK",
        });
      }

      const providerDeleteMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
      if (method === "DELETE" && providerDeleteMatch) {
        db.deleteProvider(decodeURIComponent(providerDeleteMatch[1]!));
        return jsonResponse({ providers: db.listProviders(true) });
      }

      if (method === "GET" && pathname === "/api/roster") {
        return jsonResponse({ roster: db.listRosterAgents() });
      }

      if (method === "GET" && pathname === "/api/roster/export") {
        const jsonContent = formatRosterJsonExport(db.listRosterAgents());
        return new Response(jsonContent, {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": 'attachment; filename="roundtable-roster.json"',
          },
        });
      }

      if (method === "POST" && pathname === "/api/roster/import") {
        const body = await parseJsonBody(request);
        const rawAgents = Array.isArray(body.agents) ? (body.agents as Array<Partial<Agent>>) : [];
        const imported = db.importRosterAgents(rawAgents);
        return jsonResponse({ importedCount: imported.length, roster: db.listRosterAgents() });
      }

      if (method === "POST" && pathname === "/api/roster") {
        const body = await parseJsonBody(request);
        const created = db.createAgent({
          name: String(body.name ?? "新角色"),
          avatar: typeof body.avatar === "string" ? body.avatar : "🤖",
          color: typeof body.color === "string" ? body.color : "#3b82f6",
          title: String(body.title ?? "领域顾问"),
          systemPrompt: String(body.systemPrompt ?? ""),
          strengths: Array.isArray(body.strengths)
            ? body.strengths.map((tag) => String(tag).trim()).filter(Boolean)
            : [],
          providerId: typeof body.providerId === "string" && body.providerId ? body.providerId : null,
          model: typeof body.model === "string" && body.model ? body.model : null,
          temperature: typeof body.temperature === "number" ? body.temperature : 0.7,
          allowWebSearch: Boolean(body.allowWebSearch),
          scope: "roster",
        });
        return jsonResponse({ agent: created, roster: db.listRosterAgents() }, 201);
      }

      const agentUpdateMatch = pathname.match(/^\/api\/agents\/([^/]+)$/);
      if (method === "PUT" && agentUpdateMatch) {
        const agentId = decodeURIComponent(agentUpdateMatch[1]!);
        const body = await parseJsonBody(request);
        const updated = db.updateAgent(agentId, {
          name: typeof body.name === "string" ? body.name : undefined,
          avatar: typeof body.avatar === "string" ? body.avatar : undefined,
          color: typeof body.color === "string" ? body.color : undefined,
          title: typeof body.title === "string" ? body.title : undefined,
          systemPrompt: typeof body.systemPrompt === "string" ? body.systemPrompt : undefined,
          strengths: Array.isArray(body.strengths)
            ? body.strengths.map((tag) => String(tag).trim()).filter(Boolean)
            : undefined,
          providerId:
            body.providerId === null
              ? null
              : typeof body.providerId === "string"
                ? body.providerId || null
                : undefined,
          model:
            body.model === null
              ? null
              : typeof body.model === "string"
                ? body.model || null
                : undefined,
          temperature: typeof body.temperature === "number" ? body.temperature : undefined,
          allowWebSearch:
            typeof body.allowWebSearch === "boolean" ? body.allowWebSearch : undefined,
        });
        for (const affectedRoomId of db.listRoomIdsContainingAgent(agentId)) {
          const summary = db.getRoomSummary(affectedRoomId);
          if (summary) {
            relay.emit({ type: "room_updated", room: summary });
          }
        }
        return jsonResponse({ agent: updated, roster: db.listRosterAgents() });
      }

      const agentPromoteMatch = pathname.match(/^\/api\/agents\/([^/]+)\/promote$/);
      if (method === "POST" && agentPromoteMatch) {
        const agentId = decodeURIComponent(agentPromoteMatch[1]!);
        const promoted = db.promoteAgentToRoster(agentId);
        if (promoted.originRoomId) {
          const summary = db.getRoomSummary(promoted.originRoomId);
          if (summary) {
            relay.emit({ type: "room_updated", room: summary });
          }
        }
        return jsonResponse({ agent: promoted, roster: db.listRosterAgents() });
      }

      const rosterDeleteMatch = pathname.match(/^\/api\/roster\/([^/]+)$/);
      if (method === "DELETE" && rosterDeleteMatch) {
        db.deleteRosterAgent(decodeURIComponent(rosterDeleteMatch[1]!));
        return jsonResponse({ roster: db.listRosterAgents() });
      }

      if (method === "POST" && pathname === "/api/casting/recommend") {
        const body = await parseJsonBody(request);
        const topic = String(body.topic ?? "").trim();
        const settings = db.getSettings(false);
        const providers = db.listProviders(false);
        const modProvider =
          providers.find((prov) => prov.id === settings.moderatorProviderId && prov.enabled) ??
          providers.find((prov) => prov.id === "demo")!;
        const recommendation = await recommendCastForTopic({
          topic,
          rosterAgents: db.listRosterAgents(),
          provider: modProvider,
          model: settings.moderatorModel || modProvider.models[0] || "council-simulator-v1",
        });
        return jsonResponse(recommendation);
      }

      if (method === "GET" && pathname === "/api/rooms") {
        return jsonResponse({ rooms: db.listRooms() });
      }

      if (method === "POST" && pathname === "/api/rooms") {
        const body = await parseJsonBody(request);
        const topic = String(body.topic ?? "").trim() || "自由研讨议题";
        const title = String(body.title ?? "").trim() || topic.slice(0, 18);
        const rosterAgentIds = Array.isArray(body.rosterAgentIds)
          ? body.rosterAgentIds.map((item) => String(item))
          : [];
        const rawEphemerals = Array.isArray(body.ephemeralAgents) ? body.ephemeralAgents : [];
        const ephemeralAgents = rawEphemerals
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          .map((item) => ({
            name: String(item.name ?? "特邀专家"),
            avatar: String(item.avatar ?? "✨"),
            color: String(item.color ?? "#0891b2"),
            title: String(item.title ?? "领域顾问"),
            systemPrompt: String(item.systemPrompt ?? ""),
            strengths: Array.isArray(item.strengths) ? item.strengths.map((tag) => String(tag)) : [],
            providerId: typeof item.providerId === "string" && item.providerId ? item.providerId : null,
            model: typeof item.model === "string" && item.model ? item.model : null,
            temperature: typeof item.temperature === "number" ? item.temperature : 0.6,
            allowWebSearch: Boolean(item.allowWebSearch),
          }));

        const room = db.createRoom({
          title,
          topic,
          discussionMode:
            body.discussionMode === "council" ||
            body.discussionMode === "debate" ||
            body.discussionMode === "round_robin"
              ? (body.discussionMode as DiscussionMode)
              : "free",
          maxRelayTurns:
            typeof body.maxRelayTurns === "number" ? body.maxRelayTurns : undefined,
          rosterAgentIds,
          ephemeralAgents,
        });
        relay.emit({ type: "room_updated", room });

        const initialMessage =
          typeof body.initialMessage === "string" ? body.initialMessage.trim() : "";
        if (initialMessage) {
          await relay.postHostMessage(room.id, initialMessage);
        }
        return jsonResponse({ room: db.getRoomSummary(room.id) }, 201);
      }

      const roomDetailMatch = pathname.match(/^\/api\/rooms\/([^/]+)$/);
      if (roomDetailMatch) {
        const roomId = decodeURIComponent(roomDetailMatch[1]!);
        if (method === "GET") {
          const summary = db.getRoomSummary(roomId);
          if (!summary) {
            return jsonResponse({ error: "未找到群聊" }, 404);
          }
          return jsonResponse({
            room: summary,
            messages: db.listMessages(roomId),
            artifacts: db.listArtifacts(roomId),
            stageSummary: db.getLatestStageSummary(roomId),
          });
        }
        if (method === "PATCH") {
          const body = await parseJsonBody(request);
          const nextMode: DiscussionMode | undefined =
            body.discussionMode === "free" ||
            body.discussionMode === "council" ||
            body.discussionMode === "debate" ||
            body.discussionMode === "round_robin"
              ? body.discussionMode
              : undefined;
          const updated = db.updateRoomState(roomId, {
            title: typeof body.title === "string" ? body.title : undefined,
            topic: typeof body.topic === "string" ? body.topic : undefined,
            discussionMode: nextMode,
            maxRelayTurns:
              typeof body.maxRelayTurns === "number"
                ? Math.max(1, Math.min(30, body.maxRelayTurns))
                : undefined,
            touchUpdatedAt: true,
          });
          relay.emit({ type: "room_updated", room: updated });
          return jsonResponse({ room: updated });
        }
        if (method === "DELETE") {
          relay.hardStopRelay(roomId);
          db.deleteRoom(roomId);
          return jsonResponse({ deleted: true, rooms: db.listRooms() });
        }
      }

      const castAddMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/cast$/);
      if (method === "POST" && castAddMatch) {
        const roomId = decodeURIComponent(castAddMatch[1]!);
        const body = await parseJsonBody(request);
        let agentId = typeof body.agentId === "string" ? body.agentId : "";
        if (!agentId && body.ephemeralAgent && typeof body.ephemeralAgent === "object") {
          const draft = body.ephemeralAgent as Record<string, unknown>;
          const created = db.createAgent({
            name: String(draft.name ?? "特邀角色"),
            avatar: String(draft.avatar ?? "✨"),
            color: String(draft.color ?? "#0891b2"),
            title: String(draft.title ?? "顾问"),
            systemPrompt: String(draft.systemPrompt ?? ""),
            strengths: Array.isArray(draft.strengths)
              ? draft.strengths.map((tag) => String(tag))
              : [],
            providerId:
              typeof draft.providerId === "string" && draft.providerId ? draft.providerId : null,
            model: typeof draft.model === "string" && draft.model ? draft.model : null,
            temperature: typeof draft.temperature === "number" ? draft.temperature : 0.6,
            allowWebSearch: Boolean(draft.allowWebSearch),
            scope: "ephemeral",
            originRoomId: roomId,
          });
          agentId = created.id;
        }
        const updated = db.addAgentToRoomCast(roomId, agentId);
        relay.emit({ type: "room_updated", room: updated });
        return jsonResponse({ room: updated });
      }

      const castRemoveMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/cast\/([^/]+)$/);
      if (method === "DELETE" && castRemoveMatch) {
        const roomId = decodeURIComponent(castRemoveMatch[1]!);
        const agentId = decodeURIComponent(castRemoveMatch[2]!);
        const updated = db.removeAgentFromRoomCast(roomId, agentId);
        relay.emit({ type: "room_updated", room: updated });
        return jsonResponse({ room: updated });
      }

      const postMsgMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/);
      if (method === "POST" && postMsgMatch) {
        const roomId = decodeURIComponent(postMsgMatch[1]!);
        const body = await parseJsonBody(request);
        const message = await relay.postHostMessage(roomId, String(body.content ?? ""));
        return jsonResponse({ message }, 201);
      }

      const nudgeMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/nudge$/);
      if (method === "POST" && nudgeMatch) {
        const roomId = decodeURIComponent(nudgeMatch[1]!);
        const body = await parseJsonBody(request);
        await relay.nudgeSingleAgent(roomId, String(body.agentId ?? ""));
        return jsonResponse({ ok: true });
      }

      const stopMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/stop$/);
      if (method === "POST" && stopMatch) {
        const roomId = decodeURIComponent(stopMatch[1]!);
        const room = relay.hardStopRelay(roomId);
        return jsonResponse({ room });
      }

      const continueMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/continue$/);
      if (method === "POST" && continueMatch) {
        const roomId = decodeURIComponent(continueMatch[1]!);
        const room = await relay.continueRelay(roomId);
        return jsonResponse({ room });
      }

      const recoverMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/recover$/);
      if (method === "POST" && recoverMatch) {
        const roomId = decodeURIComponent(recoverMatch[1]!);
        const body = await parseJsonBody(request);
        const mode =
          body.mode === "skip" || body.mode === "swap_model" ? body.mode : "retry";
        const room = await relay.recoverFromError(roomId, {
          mode,
          providerId: typeof body.providerId === "string" ? body.providerId : undefined,
          model: typeof body.model === "string" ? body.model : undefined,
          persistBinding: Boolean(body.persistBinding),
        });
        return jsonResponse({ room });
      }

      const regenerateMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/regenerate$/);
      if (method === "POST" && regenerateMatch) {
        const roomId = decodeURIComponent(regenerateMatch[1]!);
        await relay.regenerateLastAgentMessage(roomId);
        return jsonResponse({ ok: true });
      }

      const rollbackCheckMatch = pathname.match(
        /^\/api\/rooms\/([^/]+)\/messages\/([^/]+)\/rollback-check$/,
      );
      if (method === "GET" && rollbackCheckMatch) {
        const roomId = decodeURIComponent(rollbackCheckMatch[1]!);
        const messageId = decodeURIComponent(rollbackCheckMatch[2]!);
        const targetMsg = db.getMessage(messageId);
        if (!targetMsg || targetMsg.roomId !== roomId) {
          return jsonResponse({ error: "消息不存在" }, 404);
        }
        const affectedArtifactCount = db.checkArtifactsAffectedFromSeq(roomId, targetMsg.seq);
        return jsonResponse({ affectedArtifactCount });
      }

      const rollbackMatch = pathname.match(
        /^\/api\/rooms\/([^/]+)\/messages\/([^/]+)\/rollback$/,
      );
      if (method === "POST" && rollbackMatch) {
        const roomId = decodeURIComponent(rollbackMatch[1]!);
        const messageId = decodeURIComponent(rollbackMatch[2]!);
        const body = await parseJsonBody(request);
        await relay.rollbackToMessage(roomId, messageId, {
          newHostContent:
            typeof body.newHostContent === "string" ? body.newHostContent : undefined,
          rollbackArtifacts: body.rollbackArtifacts !== false,
        });
        return jsonResponse({
          room: db.getRoomSummary(roomId),
          messages: db.listMessages(roomId),
          artifacts: db.listArtifacts(roomId),
        });
      }

      const compactMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/compact$/);
      if (method === "POST" && compactMatch) {
        const roomId = decodeURIComponent(compactMatch[1]!);
        const stageSummary = await relay.compactRoomHistoryIfNeeded(roomId, true);
        return jsonResponse({ stageSummary });
      }

      const forkMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/fork$/);
      if (method === "POST" && forkMatch) {
        const sourceRoomId = decodeURIComponent(forkMatch[1]!);
        const body = await parseJsonBody(request);
        const forkedRoom = db.forkRoomFromMessage({
          sourceRoomId,
          upToMessageId:
            typeof body.upToMessageId === "string" && body.upToMessageId.trim()
              ? body.upToMessageId.trim()
              : undefined,
          title: typeof body.title === "string" ? body.title : undefined,
        });
        relay.emit({ type: "room_updated", room: forkedRoom });

        const initialMessage =
          typeof body.initialMessage === "string" ? body.initialMessage.trim() : "";
        if (initialMessage) {
          await relay.postHostMessage(forkedRoom.id, initialMessage);
        }
        return jsonResponse({ room: db.getRoomSummary(forkedRoom.id) }, 201);
      }

      const artifactsCollectionMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/artifacts$/);
      if (method === "POST" && artifactsCollectionMatch) {
        const roomId = decodeURIComponent(artifactsCollectionMatch[1]!);
        const body = await parseJsonBody(request);
        const title = String(body.title ?? "新建共享文档").trim();
        const content = String(body.content ?? `# ${title}\n\n`);
        const { artifact, snapshot } = db.createArtifactWithSnapshot({
          roomId,
          title,
          content,
          authorType: "host",
          authorId: "host",
          authorName: "群主",
          messageId: null,
          summary: "群主创建了共享文档",
        });
        const notice = db.createMessage({
          roomId,
          senderType: "artifact_notice",
          senderId: "host",
          senderName: "群主",
          senderAvatar: "📝",
          senderColor: "#475569",
          content: `群主 创建了共享文档《${artifact.title}》(v1)`,
          artifactChanges: [
            {
              artifactId: artifact.id,
              artifactTitle: artifact.title,
              snapshotId: snapshot.id,
              version: 1,
              action: "created",
              summary: snapshot.summary,
            },
          ],
          status: "complete",
        });
        relay.emit({ type: "artifact_updated", roomId, artifact, snapshot });
        relay.emit({ type: "message_created", roomId, message: notice });
        const updatedRoom = db.getRoomSummary(roomId);
        if (updatedRoom) {
          relay.emit({ type: "room_updated", room: updatedRoom });
        }
        return jsonResponse({ artifact, snapshot }, 201);
      }

      const artifactItemMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/artifacts\/([^/]+)$/);
      if (artifactItemMatch) {
        const roomId = decodeURIComponent(artifactItemMatch[1]!);
        const artifactId = decodeURIComponent(artifactItemMatch[2]!);
        if (method === "PUT") {
          const body = await parseJsonBody(request);
          const { artifact, snapshot } = db.updateArtifactWithSnapshot({
            artifactId,
            title: typeof body.title === "string" ? body.title : undefined,
            content: String(body.content ?? ""),
            authorType: "host",
            authorId: "host",
            authorName: "群主",
            messageId: null,
            action: "host_edited",
            summary:
              typeof body.summary === "string" && body.summary.trim()
                ? body.summary.trim()
                : "群主手动修订文档",
          });
          const notice = db.createMessage({
            roomId,
            senderType: "artifact_notice",
            senderId: "host",
            senderName: "群主",
            senderAvatar: "📝",
            senderColor: "#475569",
            content: `群主 手动更新了《${artifact.title}》至 v${artifact.currentVersion}`,
            artifactChanges: [
              {
                artifactId: artifact.id,
                artifactTitle: artifact.title,
                snapshotId: snapshot.id,
                version: snapshot.version,
                action: "host_edited",
                summary: snapshot.summary,
              },
            ],
            status: "complete",
          });
          relay.emit({ type: "artifact_updated", roomId, artifact, snapshot });
          relay.emit({ type: "message_created", roomId, message: notice });
          return jsonResponse({ artifact, snapshot });
        }
        if (method === "DELETE") {
          db.deleteArtifact(artifactId);
          relay.emit({
            type: "artifacts_reloaded",
            roomId,
            artifacts: db.listArtifacts(roomId),
          });
          const updatedRoom = db.getRoomSummary(roomId);
          if (updatedRoom) {
            relay.emit({ type: "room_updated", room: updatedRoom });
          }
          return jsonResponse({ artifacts: db.listArtifacts(roomId) });
        }
      }

      const snapshotsMatch = pathname.match(
        /^\/api\/rooms\/([^/]+)\/artifacts\/([^/]+)\/snapshots$/,
      );
      if (method === "GET" && snapshotsMatch) {
        const artifactId = decodeURIComponent(snapshotsMatch[2]!);
        return jsonResponse({ snapshots: db.listArtifactSnapshots(artifactId) });
      }

      const restoreMatch = pathname.match(
        /^\/api\/rooms\/([^/]+)\/artifacts\/([^/]+)\/restore$/,
      );
      if (method === "POST" && restoreMatch) {
        const roomId = decodeURIComponent(restoreMatch[1]!);
        const artifactId = decodeURIComponent(restoreMatch[2]!);
        const body = await parseJsonBody(request);
        const targetSnap = db.getArtifactSnapshot(String(body.snapshotId ?? ""));
        if (!targetSnap || targetSnap.artifactId !== artifactId) {
          return jsonResponse({ error: "未找到指定的文档快照" }, 404);
        }
        const { artifact, snapshot } = db.updateArtifactWithSnapshot({
          artifactId,
          title: targetSnap.title,
          content: targetSnap.content,
          authorType: "host",
          authorId: "host",
          authorName: "群主",
          messageId: null,
          action: "restored",
          summary: `回滚恢复自 v${targetSnap.version}`,
        });
        const notice = db.createMessage({
          roomId,
          senderType: "artifact_notice",
          senderId: "host",
          senderName: "群主",
          senderAvatar: "📝",
          senderColor: "#475569",
          content: `群主 将《${artifact.title}》回滚至 v${targetSnap.version} 内容（当前版本 v${artifact.currentVersion}）`,
          artifactChanges: [
            {
              artifactId: artifact.id,
              artifactTitle: artifact.title,
              snapshotId: snapshot.id,
              version: snapshot.version,
              action: "restored",
              summary: snapshot.summary,
            },
          ],
          status: "complete",
        });
        relay.emit({ type: "artifact_updated", roomId, artifact, snapshot });
        relay.emit({ type: "message_created", roomId, message: notice });
        return jsonResponse({ artifact, snapshot });
      }

      const exportMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/export$/);
      if (method === "GET" && exportMatch) {
        const roomId = decodeURIComponent(exportMatch[1]!);
        const summary = db.getRoomSummary(roomId);
        if (!summary) {
          return jsonResponse({ error: "未找到群聊" }, 404);
        }
        const markdown = formatRoomMarkdownExport(
          summary,
          db.listMessages(roomId),
          db.listArtifacts(roomId),
        );
        const safeName = encodeURIComponent(summary.title || "roundtable-room");
        return new Response(markdown, {
          headers: {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": `attachment; filename="roundtable-room.md"; filename*=UTF-8''${safeName}.md`,
          },
        });
      }

      if (method === "GET" || method === "HEAD") {
        const normalizedPublicRoot = resolve(publicDir);
        const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        const candidatePath = resolve(normalizedPublicRoot, relativePath);
        if (
          candidatePath === normalizedPublicRoot ||
          candidatePath.startsWith(`${normalizedPublicRoot}/`)
        ) {
          const file = Bun.file(candidatePath);
          if (await file.exists()) {
            return new Response(file);
          }
        }
        const fallbackHtml = Bun.file(join(publicDir, "index.html"));
        if (await fallbackHtml.exists()) {
          return new Response(fallbackHtml);
        }
      }

      return jsonResponse({ error: `未找到路由: ${method} ${pathname}` }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return jsonResponse({ error: message }, 400);
    }
  };
}
