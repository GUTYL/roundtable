import type {
  Agent,
  Artifact,
  ArtifactSnapshot,
  CastRecommendationResult,
  DiscussionMode,
  GlobalSettings,
  Message,
  ProviderConfig,
  RoomSummary,
  StageSummary,
} from "../shared/types";

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : `请求失败 (${response.status})`);
  }
  return data as T;
}

export const apiClient = {
  bootstrap(): Promise<{
    settings: GlobalSettings;
    providers: ProviderConfig[];
    roster: Agent[];
    rooms: RoomSummary[];
  }> {
    return requestJson("/api/bootstrap");
  },

  saveSettings(patch: Partial<GlobalSettings>): Promise<{ settings: GlobalSettings }> {
    return requestJson("/api/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  },

  upsertProvider(payload: {
    id?: string;
    name: string;
    protocol: ProviderConfig["protocol"];
    baseUrl: string;
    apiKey?: string;
    models: string[];
    enabled: boolean;
  }): Promise<{ providers: ProviderConfig[] }> {
    return requestJson("/api/providers", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  fetchProviderModels(payload: {
    id?: string;
    protocol: ProviderConfig["protocol"];
    baseUrl: string;
    apiKey?: string;
  }): Promise<{ models: string[] }> {
    return requestJson("/api/providers/fetch-models", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  testProviderConnection(payload: {
    id?: string;
    protocol: ProviderConfig["protocol"];
    baseUrl: string;
    apiKey?: string;
    model?: string;
  }): Promise<{ ok: boolean; model: string; latencyMs: number; replyPreview: string }> {
    return requestJson("/api/providers/test", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  deleteProvider(providerId: string): Promise<{ providers: ProviderConfig[] }> {
    return requestJson(`/api/providers/${encodeURIComponent(providerId)}`, {
      method: "DELETE",
    });
  },

  createRosterAgent(payload: Partial<Agent>): Promise<{ agent: Agent; roster: Agent[] }> {
    return requestJson("/api/roster", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAgent(
    agentId: string,
    patch: Partial<Agent>,
  ): Promise<{ agent: Agent; roster: Agent[] }> {
    return requestJson(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
  },

  promoteAgent(agentId: string): Promise<{ agent: Agent; roster: Agent[] }> {
    return requestJson(`/api/agents/${encodeURIComponent(agentId)}/promote`, {
      method: "POST",
    });
  },

  deleteRosterAgent(agentId: string): Promise<{ roster: Agent[] }> {
    return requestJson(`/api/roster/${encodeURIComponent(agentId)}`, {
      method: "DELETE",
    });
  },

  importRoster(agents: Array<Partial<Agent>>): Promise<{ importedCount: number; roster: Agent[] }> {
    return requestJson("/api/roster/import", {
      method: "POST",
      body: JSON.stringify({ agents }),
    });
  },

  recommendCast(topic: string): Promise<CastRecommendationResult> {
    return requestJson("/api/casting/recommend", {
      method: "POST",
      body: JSON.stringify({ topic }),
    });
  },

  createRoom(payload: {
    title: string;
    topic: string;
    discussionMode?: DiscussionMode;
    maxRelayTurns?: number;
    rosterAgentIds: string[];
    ephemeralAgents: Array<Partial<Agent>>;
    initialMessage?: string;
  }): Promise<{ room: RoomSummary }> {
    return requestJson("/api/rooms", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getRoomDetail(roomId: string): Promise<{
    room: RoomSummary;
    messages: Message[];
    artifacts: Artifact[];
    stageSummary: StageSummary | null;
  }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`);
  },

  updateRoom(
    roomId: string,
    patch: {
      title?: string;
      topic?: string;
      discussionMode?: DiscussionMode;
      maxRelayTurns?: number;
    },
  ): Promise<{ room: RoomSummary }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  deleteRoom(roomId: string): Promise<{ deleted: boolean; rooms: RoomSummary[] }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "DELETE",
    });
  },

  addCastMember(
    roomId: string,
    payload: { agentId?: string; ephemeralAgent?: Partial<Agent> },
  ): Promise<{ room: RoomSummary }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/cast`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  removeCastMember(roomId: string, agentId: string): Promise<{ room: RoomSummary }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/cast/${encodeURIComponent(agentId)}`,
      { method: "DELETE" },
    );
  },

  postMessage(roomId: string, content: string): Promise<{ message: Message }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ content }),
    });
  },

  nudgeAgent(roomId: string, agentId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/nudge`, {
      method: "POST",
      body: JSON.stringify({ agentId }),
    });
  },

  stopRelay(roomId: string): Promise<{ room: RoomSummary }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/stop`, {
      method: "POST",
    });
  },

  continueRelay(roomId: string): Promise<{ room: RoomSummary }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/continue`, {
      method: "POST",
    });
  },

  recoverRelay(
    roomId: string,
    payload: {
      mode: "retry" | "skip" | "swap_model";
      providerId?: string;
      model?: string;
      persistBinding?: boolean;
    },
  ): Promise<{ room: RoomSummary }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/recover`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  regenerateLast(roomId: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/regenerate`, {
      method: "POST",
    });
  },

  checkRollbackImpact(
    roomId: string,
    messageId: string,
  ): Promise<{ affectedArtifactCount: number }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/rollback-check`,
    );
  },

  rollbackToMessage(
    roomId: string,
    messageId: string,
    payload: { newHostContent?: string; rollbackArtifacts: boolean },
  ): Promise<{ room: RoomSummary; messages: Message[]; artifacts: Artifact[] }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/rollback`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  compactRoom(roomId: string): Promise<{ stageSummary: StageSummary | null }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/compact`, {
      method: "POST",
    });
  },

  forkRoom(
    roomId: string,
    payload: { upToMessageId?: string; title?: string; initialMessage?: string },
  ): Promise<{ room: RoomSummary }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/fork`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  createArtifact(
    roomId: string,
    payload: { title: string; content: string },
  ): Promise<{ artifact: Artifact; snapshot: ArtifactSnapshot }> {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/artifacts`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateArtifact(
    roomId: string,
    artifactId: string,
    payload: { title?: string; content: string; summary?: string },
  ): Promise<{ artifact: Artifact; snapshot: ArtifactSnapshot }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}`,
      {
        method: "PUT",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteArtifact(roomId: string, artifactId: string): Promise<{ artifacts: Artifact[] }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}`,
      { method: "DELETE" },
    );
  },

  listSnapshots(roomId: string, artifactId: string): Promise<{ snapshots: ArtifactSnapshot[] }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}/snapshots`,
    );
  },

  restoreSnapshot(
    roomId: string,
    artifactId: string,
    snapshotId: string,
  ): Promise<{ artifact: Artifact; snapshot: ArtifactSnapshot }> {
    return requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}/restore`,
      {
        method: "POST",
        body: JSON.stringify({ snapshotId }),
      },
    );
  },
};
