import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Agent,
  Artifact,
  ArtifactChangeRef,
  ArtifactSnapshot,
  DiscussionMode,
  GlobalSettings,
  Message,
  MessageMeta,
  MessageStatus,
  ProviderConfig,
  RelayErrorState,
  RelayStatus,
  Room,
  RoomSummary,
  StageSummary,
  WebCitation,
} from "../shared/types";
import { buildInitialProviders, buildInitialSettings, SEED_ROSTER_AGENTS } from "./seed";

function nowIso(): string {
  return new Date().toISOString();
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

export class AppDatabase {
  public readonly sqlite: Database;

  constructor(dbPath: string) {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.sqlite = new Database(dbPath, { create: true });
    this.sqlite.exec("PRAGMA journal_mode = WAL;");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    this.initializeSchema();
    this.seedDefaultsIfEmpty();
  }

  private initializeSchema(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        protocol TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key TEXT NOT NULL,
        from_env INTEGER NOT NULL DEFAULT 0,
        models_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        avatar TEXT NOT NULL,
        color TEXT NOT NULL,
        title TEXT NOT NULL,
        system_prompt TEXT NOT NULL,
        strengths_json TEXT NOT NULL,
        provider_id TEXT,
        model TEXT,
        temperature REAL NOT NULL DEFAULT 0.7,
        allow_web_search INTEGER NOT NULL DEFAULT 0,
        scope TEXT NOT NULL DEFAULT 'roster',
        origin_room_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        discussion_mode TEXT NOT NULL DEFAULT 'free',
        max_relay_turns INTEGER NOT NULL DEFAULT 6,
        relay_status TEXT NOT NULL DEFAULT 'idle',
        active_speaker_id TEXT,
        queued_speaker_ids_json TEXT NOT NULL DEFAULT '[]',
        relay_turn_count INTEGER NOT NULL DEFAULT 0,
        moderator_note TEXT,
        pending_host_interrupt INTEGER NOT NULL DEFAULT 0,
        last_error_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_cast (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (room_id, agent_id)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        sender_type TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        sender_avatar TEXT NOT NULL,
        sender_color TEXT NOT NULL,
        model_label TEXT,
        content TEXT NOT NULL,
        reasoning TEXT NOT NULL DEFAULT '',
        mentions_json TEXT NOT NULL DEFAULT '[]',
        mention_all INTEGER NOT NULL DEFAULT 0,
        citations_json TEXT NOT NULL DEFAULT '[]',
        artifact_changes_json TEXT NOT NULL DEFAULT '[]',
        meta_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'complete',
        created_at TEXT NOT NULL,
        UNIQUE (room_id, seq)
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        current_version INTEGER NOT NULL DEFAULT 1,
        updated_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifact_snapshots (
        id TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        author_type TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        message_id TEXT,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS stage_summaries (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        up_to_seq INTEGER NOT NULL,
        summary_text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    this.migrateSchemaColumns();
  }

  private migrateSchemaColumns(): void {
    const roomCols = new Set(
      (this.sqlite.query("PRAGMA table_info(rooms)").all() as Array<{ name: string }>).map(
        (col) => col.name,
      ),
    );
    if (!roomCols.has("discussion_mode")) {
      this.sqlite.exec("ALTER TABLE rooms ADD COLUMN discussion_mode TEXT NOT NULL DEFAULT 'free';");
    }
    if (!roomCols.has("moderator_note")) {
      this.sqlite.exec("ALTER TABLE rooms ADD COLUMN moderator_note TEXT;");
    }

    const msgCols = new Set(
      (this.sqlite.query("PRAGMA table_info(messages)").all() as Array<{ name: string }>).map(
        (col) => col.name,
      ),
    );
    if (!msgCols.has("meta_json")) {
      this.sqlite.exec("ALTER TABLE messages ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}';");
    }
  }

  private seedDefaultsIfEmpty(): void {
    const providerCountRow = this.sqlite
      .query("SELECT COUNT(*) as count FROM providers")
      .get() as { count: number };
    if (providerCountRow.count === 0) {
      const initialProviders = buildInitialProviders(process.env);
      const insertProvider = this.sqlite.prepare(`
        INSERT INTO providers (id, name, protocol, base_url, api_key, from_env, models_json, enabled, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      initialProviders.forEach((provider, index) => {
        insertProvider.run(
          provider.id,
          provider.name,
          provider.protocol,
          provider.baseUrl,
          provider.apiKey,
          provider.fromEnv ? 1 : 0,
          JSON.stringify(provider.models),
          provider.enabled ? 1 : 0,
          index,
        );
      });

      const initialSettings = buildInitialSettings(initialProviders);
      this.saveSettings(initialSettings);
    } else {
      this.syncEnvKeysIntoProviders();
      this.migrateLegacyProviderModelsAndSettings();
    }

    const agentCountRow = this.sqlite
      .query("SELECT COUNT(*) as count FROM agents WHERE scope = 'roster'")
      .get() as { count: number };
    if (agentCountRow.count === 0) {
      const timestamp = nowIso();
      const insertAgent = this.sqlite.prepare(`
        INSERT INTO agents (
          id, name, avatar, color, title, system_prompt, strengths_json,
          provider_id, model, temperature, allow_web_search, scope, origin_room_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const seedAgent of SEED_ROSTER_AGENTS) {
        insertAgent.run(
          seedAgent.id,
          seedAgent.name,
          seedAgent.avatar,
          seedAgent.color,
          seedAgent.title,
          seedAgent.systemPrompt,
          JSON.stringify(seedAgent.strengths),
          seedAgent.providerId,
          seedAgent.model,
          seedAgent.temperature,
          seedAgent.allowWebSearch ? 1 : 0,
          seedAgent.scope,
          seedAgent.originRoomId,
          timestamp,
        );
      }
    }

    this.sqlite.exec(`
      UPDATE rooms
      SET relay_status = 'idle',
          active_speaker_id = NULL,
          queued_speaker_ids_json = '[]',
          pending_host_interrupt = 0
      WHERE relay_status = 'running';
      UPDATE messages
      SET status = 'interrupted'
      WHERE status = 'streaming';
    `);
  }

  private syncEnvKeysIntoProviders(): void {
    const envMap: Array<{ id: string; key: string | undefined }> = [
      { id: "openai", key: process.env.OPENAI_API_KEY },
      { id: "anthropic", key: process.env.ANTHROPIC_API_KEY },
      { id: "gemini", key: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY },
      { id: "deepseek", key: process.env.DEEPSEEK_API_KEY },
      { id: "qwen", key: process.env.DASHSCOPE_API_KEY },
      { id: "kimi", key: process.env.MOONSHOT_API_KEY },
      { id: "zhipu", key: process.env.ZHIPU_API_KEY },
      { id: "siliconflow", key: process.env.SILICONFLOW_API_KEY },
      { id: "xai", key: process.env.XAI_API_KEY },
      { id: "openrouter", key: process.env.OPENROUTER_API_KEY },
    ];
    for (const entry of envMap) {
      if (entry.key && entry.key.trim().length > 0) {
        this.sqlite
          .prepare(
            "UPDATE providers SET api_key = ?, from_env = 1, enabled = 1 WHERE id = ? AND (api_key = '' OR from_env = 1)",
          )
          .run(entry.key.trim(), entry.id);
      }
    }
  }

  private migrateLegacyProviderModelsAndSettings(): void {
    const freshDefaults = buildInitialProviders(process.env);
    const outdatedFirstMarkers = new Set([
      "deepseek-chat",
      "gpt-4o",
      "claude-3-7-sonnet-latest",
      "gemini-2.5-pro",
      "anthropic/claude-3.7-sonnet",
      "qwen2.5:14b",
    ]);

    const maxOrderRow = this.sqlite
      .query("SELECT COALESCE(MAX(sort_order), 0) as maxOrder FROM providers")
      .get() as { maxOrder: number };
    let nextOrder = maxOrderRow.maxOrder + 20;

    freshDefaults.forEach((template, idx) => {
      const existing = this.getProvider(template.id);
      if (!existing) {
        this.sqlite
          .prepare(`
            INSERT INTO providers (id, name, protocol, base_url, api_key, from_env, models_json, enabled, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            template.id,
            template.name,
            template.protocol,
            template.baseUrl,
            template.apiKey,
            template.fromEnv ? 1 : 0,
            JSON.stringify(template.models),
            template.enabled ? 1 : 0,
            idx,
          );
        nextOrder += 1;
      } else {
        this.sqlite.prepare("UPDATE providers SET sort_order = ? WHERE id = ?").run(idx, template.id);
        if (
          outdatedFirstMarkers.has(existing.models[0] ?? "") ||
          (template.id === "openrouter" && existing.models.length < 6)
        ) {
          this.sqlite
            .prepare("UPDATE providers SET models_json = ? WHERE id = ?")
            .run(JSON.stringify(template.models), template.id);
        }
      }
    });

    const retiredModelMap: Record<string, string> = {
      "deepseek-chat": "deepseek-flash",
      "deepseek-reasoner": "deepseek-v4-pro",
      "gpt-4o": "gpt-6.2-sol",
      "gpt-4o-mini": "gpt-6-luna",
      "o3-mini": "gpt-6.2-astra",
      "claude-3-7-sonnet-latest": "claude-sonnet-5-5",
      "claude-3-5-haiku-latest": "claude-haiku-5-5",
      "gemini-2.5-pro": "gemini-4-neon",
      "gemini-2.5-flash": "gemini-4-hydrogen",
      "qwen2.5:14b": "qwen3.8:27b",
      "llama3.2:latest": "llama3.3:70b",
    };

    for (const [oldModel, newModel] of Object.entries(retiredModelMap)) {
      this.sqlite.prepare("UPDATE agents SET model = ? WHERE model = ?").run(newModel, oldModel);
    }

    const settings = this.getSettings(false);
    const defaultProv = this.getProvider(settings.defaultProviderId);
    const modProv = this.getProvider(settings.moderatorProviderId);
    const settingsPatch: Partial<GlobalSettings> = {};

    if (defaultProv && defaultProv.protocol !== "demo") {
      if (settings.defaultModel === "council-simulator-v1" || !settings.defaultModel.trim()) {
        settingsPatch.defaultModel = defaultProv.models[0] ?? "deepseek-flash";
      } else if (retiredModelMap[settings.defaultModel]) {
        settingsPatch.defaultModel = retiredModelMap[settings.defaultModel];
      }
    }

    if (modProv && modProv.protocol !== "demo") {
      if (settings.moderatorModel === "council-simulator-v1" || !settings.moderatorModel.trim()) {
        settingsPatch.moderatorModel = modProv.models[0] ?? "deepseek-flash";
      } else if (retiredModelMap[settings.moderatorModel]) {
        settingsPatch.moderatorModel = retiredModelMap[settings.moderatorModel];
      }
    }

    if (Object.keys(settingsPatch).length > 0) {
      this.saveSettings(settingsPatch);
    }
  }

  public listProviders(maskSecrets = false): ProviderConfig[] {
    const rows = this.sqlite
      .query("SELECT * FROM providers ORDER BY sort_order ASC, id ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => {
      const rawKey = String(row.api_key ?? "");
      const hasApiKey = rawKey.trim().length > 0;
      return {
        id: String(row.id),
        name: String(row.name),
        protocol: String(row.protocol) as ProviderConfig["protocol"],
        baseUrl: String(row.base_url),
        apiKey: maskSecrets ? (hasApiKey ? "••••••••" : "") : rawKey,
        hasApiKey,
        fromEnv: Boolean(row.from_env),
        models: JSON.parse(String(row.models_json)) as string[],
        enabled: Boolean(row.enabled),
      };
    });
  }

  public getProvider(providerId: string): ProviderConfig | null {
    const row = this.sqlite
      .query("SELECT * FROM providers WHERE id = ?")
      .get(providerId) as Record<string, unknown> | null;
    if (!row) {
      return null;
    }
    const rawKey = String(row.api_key ?? "");
    return {
      id: String(row.id),
      name: String(row.name),
      protocol: String(row.protocol) as ProviderConfig["protocol"],
      baseUrl: String(row.base_url),
      apiKey: rawKey,
      hasApiKey: rawKey.trim().length > 0,
      fromEnv: Boolean(row.from_env),
      models: JSON.parse(String(row.models_json)) as string[],
      enabled: Boolean(row.enabled),
    };
  }

  public upsertProvider(input: {
    id?: string;
    name: string;
    protocol: ProviderConfig["protocol"];
    baseUrl: string;
    apiKey?: string;
    models: string[];
    enabled: boolean;
  }): ProviderConfig {
    const providerId = input.id?.trim() || createId("prov");
    const existing = this.getProvider(providerId);
    const resolvedKey =
      input.apiKey === undefined || input.apiKey === "••••••••"
        ? (existing?.apiKey ?? "")
        : input.apiKey.trim();
    const fromEnv =
      existing?.fromEnv && (input.apiKey === undefined || input.apiKey === "••••••••") ? 1 : 0;

    if (existing) {
      this.sqlite
        .prepare(`
          UPDATE providers
          SET name = ?, protocol = ?, base_url = ?, api_key = ?, from_env = ?, models_json = ?, enabled = ?
          WHERE id = ?
        `)
        .run(
          input.name.trim(),
          input.protocol,
          input.baseUrl.trim(),
          resolvedKey,
          fromEnv,
          JSON.stringify(input.models),
          input.enabled ? 1 : 0,
          providerId,
        );
    } else {
      const maxOrderRow = this.sqlite
        .query("SELECT COALESCE(MAX(sort_order), 0) as maxOrder FROM providers")
        .get() as { maxOrder: number };
      this.sqlite
        .prepare(`
          INSERT INTO providers (id, name, protocol, base_url, api_key, from_env, models_json, enabled, sort_order)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
        `)
        .run(
          providerId,
          input.name.trim(),
          input.protocol,
          input.baseUrl.trim(),
          resolvedKey,
          JSON.stringify(input.models),
          input.enabled ? 1 : 0,
          maxOrderRow.maxOrder + 1,
        );
    }
    return this.getProvider(providerId)!;
  }

  public deleteProvider(providerId: string): void {
    if (providerId === "demo") {
      throw new Error("内置离线演练引擎不可删除");
    }
    this.sqlite.prepare("DELETE FROM providers WHERE id = ?").run(providerId);
    this.sqlite
      .prepare("UPDATE agents SET provider_id = NULL, model = NULL WHERE provider_id = ?")
      .run(providerId);
  }

  public getSettings(maskSecrets = false): GlobalSettings {
    const row = this.sqlite
      .query("SELECT value FROM settings WHERE key = 'global'")
      .get() as { value: string } | null;
    const defaults: GlobalSettings = {
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
      defaultMaxRelayTurns: 6,
      contextSummaryThreshold: 20,
      recentVerbatimCount: 10,
      searchBackend: "auto",
      searchApiKey: "",
    };
    const parsed = row
      ? ({ ...defaults, ...(JSON.parse(row.value) as Partial<GlobalSettings>) } as GlobalSettings)
      : buildInitialSettings(this.listProviders(false));
    const hasSearchApiKey = Boolean(parsed.searchApiKey && parsed.searchApiKey.trim().length > 0);
    if (maskSecrets) {
      return {
        ...parsed,
        searchApiKey: hasSearchApiKey ? "••••••••" : "",
        hasSearchApiKey,
      };
    }
    return {
      ...parsed,
      hasSearchApiKey,
    };
  }

  public saveSettings(nextSettings: Partial<GlobalSettings>): GlobalSettings {
    const row = this.sqlite
      .query("SELECT value FROM settings WHERE key = 'global'")
      .get() as { value: string } | null;
    const current: GlobalSettings = row
      ? (JSON.parse(row.value) as GlobalSettings)
      : {
          defaultProviderId: "demo",
          defaultModel: "council-simulator-v1",
          moderatorProviderId: "demo",
          moderatorModel: "council-simulator-v1",
          defaultMaxRelayTurns: 6,
          contextSummaryThreshold: 20,
          recentVerbatimCount: 10,
          searchBackend: "auto",
          searchApiKey: "",
        };

    const resolvedSearchKey =
      nextSettings.searchApiKey === undefined || nextSettings.searchApiKey === "••••••••"
        ? current.searchApiKey
        : nextSettings.searchApiKey.trim();

    const merged: GlobalSettings = {
      ...current,
      ...nextSettings,
      searchApiKey: resolvedSearchKey,
    };
    delete merged.hasSearchApiKey;

    this.sqlite
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('global', ?)")
      .run(JSON.stringify(merged));
    return this.getSettings(false);
  }

  private mapAgentRow(row: Record<string, unknown>): Agent {
    return {
      id: String(row.id),
      name: String(row.name),
      avatar: String(row.avatar),
      color: String(row.color),
      title: String(row.title),
      systemPrompt: String(row.system_prompt),
      strengths: JSON.parse(String(row.strengths_json)) as string[],
      providerId: row.provider_id ? String(row.provider_id) : null,
      model: row.model ? String(row.model) : null,
      temperature: Number(row.temperature),
      allowWebSearch: Boolean(row.allow_web_search),
      scope: String(row.scope) as Agent["scope"],
      originRoomId: row.origin_room_id ? String(row.origin_room_id) : null,
      createdAt: String(row.created_at),
    };
  }

  public listRosterAgents(): Agent[] {
    const rows = this.sqlite
      .query("SELECT * FROM agents WHERE scope = 'roster' ORDER BY created_at ASC, id ASC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapAgentRow(row));
  }

  public getAgent(agentId: string): Agent | null {
    const row = this.sqlite
      .query("SELECT * FROM agents WHERE id = ?")
      .get(agentId) as Record<string, unknown> | null;
    return row ? this.mapAgentRow(row) : null;
  }

  public createAgent(input: {
    id?: string;
    name: string;
    avatar?: string;
    color?: string;
    title: string;
    systemPrompt: string;
    strengths?: string[];
    providerId?: string | null;
    model?: string | null;
    temperature?: number;
    allowWebSearch?: boolean;
    scope?: Agent["scope"];
    originRoomId?: string | null;
  }): Agent {
    const agentId = input.id?.trim() || createId("agent");
    const createdAt = nowIso();
    this.sqlite
      .prepare(`
        INSERT INTO agents (
          id, name, avatar, color, title, system_prompt, strengths_json,
          provider_id, model, temperature, allow_web_search, scope, origin_room_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        agentId,
        input.name.trim(),
        input.avatar?.trim() || "🤖",
        input.color?.trim() || "#475569",
        input.title.trim(),
        input.systemPrompt.trim(),
        JSON.stringify(input.strengths ?? []),
        input.providerId ?? null,
        input.model ?? null,
        input.temperature ?? 0.7,
        input.allowWebSearch ? 1 : 0,
        input.scope ?? "roster",
        input.originRoomId ?? null,
        createdAt,
      );
    return this.getAgent(agentId)!;
  }

  public updateAgent(
    agentId: string,
    patch: Partial<Omit<Agent, "id" | "createdAt">>,
  ): Agent {
    const existing = this.getAgent(agentId);
    if (!existing) {
      throw new Error(`未找到 Agent: ${agentId}`);
    }
    const merged: Agent = {
      ...existing,
      ...patch,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      title: patch.title !== undefined ? patch.title.trim() : existing.title,
      systemPrompt:
        patch.systemPrompt !== undefined ? patch.systemPrompt.trim() : existing.systemPrompt,
    };
    this.sqlite
      .prepare(`
        UPDATE agents
        SET name = ?, avatar = ?, color = ?, title = ?, system_prompt = ?, strengths_json = ?,
            provider_id = ?, model = ?, temperature = ?, allow_web_search = ?, scope = ?, origin_room_id = ?
        WHERE id = ?
      `)
      .run(
        merged.name,
        merged.avatar,
        merged.color,
        merged.title,
        merged.systemPrompt,
        JSON.stringify(merged.strengths),
        merged.providerId,
        merged.model,
        merged.temperature,
        merged.allowWebSearch ? 1 : 0,
        merged.scope,
        merged.originRoomId,
        agentId,
      );
    return this.getAgent(agentId)!;
  }

  public promoteAgentToRoster(agentId: string): Agent {
    const existing = this.getAgent(agentId);
    if (!existing) {
      throw new Error(`未找到 Agent: ${agentId}`);
    }
    const rosterNames = new Set(
      this.listRosterAgents()
        .filter((agent) => agent.id !== agentId)
        .map((agent) => agent.name),
    );
    let finalName = existing.name;
    let suffix = 2;
    while (rosterNames.has(finalName)) {
      finalName = `${existing.name}-${suffix}`;
      suffix += 1;
    }
    return this.updateAgent(agentId, {
      name: finalName,
      scope: "roster",
    });
  }

  public deleteRosterAgent(agentId: string): void {
    this.sqlite.prepare("DELETE FROM agents WHERE id = ?").run(agentId);
  }

  public importRosterAgents(items: Array<Partial<Agent>>): Agent[] {
    const imported: Agent[] = [];
    for (const item of items) {
      if (!item.name || !item.systemPrompt) {
        continue;
      }
      const created = this.createAgent({
        name: item.name,
        avatar: item.avatar ?? "🤖",
        color: item.color ?? "#3b82f6",
        title: item.title ?? "自定义专家",
        systemPrompt: item.systemPrompt,
        strengths: Array.isArray(item.strengths) ? item.strengths : [],
        providerId: item.providerId ?? null,
        model: item.model ?? null,
        temperature: typeof item.temperature === "number" ? item.temperature : 0.7,
        allowWebSearch: Boolean(item.allowWebSearch),
        scope: "roster",
      });
      imported.push(created);
    }
    return imported;
  }

  private mapRoomRow(row: Record<string, unknown>): Room {
    const rawMode = String(row.discussion_mode ?? "free");
    const discussionMode: DiscussionMode =
      rawMode === "council" || rawMode === "debate" || rawMode === "round_robin"
        ? rawMode
        : "free";
    return {
      id: String(row.id),
      title: String(row.title),
      topic: String(row.topic),
      discussionMode,
      maxRelayTurns: Number(row.max_relay_turns),
      relayStatus: String(row.relay_status) as RelayStatus,
      activeSpeakerId: row.active_speaker_id ? String(row.active_speaker_id) : null,
      queuedSpeakerIds: JSON.parse(String(row.queued_speaker_ids_json)) as string[],
      relayTurnCount: Number(row.relay_turn_count),
      moderatorNote: row.moderator_note ? String(row.moderator_note) : null,
      pendingHostInterrupt: Boolean(row.pending_host_interrupt),
      lastError: row.last_error_json
        ? (JSON.parse(String(row.last_error_json)) as RelayErrorState)
        : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public getRoom(roomId: string): Room | null {
    const row = this.sqlite
      .query("SELECT * FROM rooms WHERE id = ?")
      .get(roomId) as Record<string, unknown> | null;
    return row ? this.mapRoomRow(row) : null;
  }

  public getRoomCast(roomId: string): Agent[] {
    const rows = this.sqlite
      .query(`
        SELECT a.*
        FROM room_cast rc
        JOIN agents a ON a.id = rc.agent_id
        WHERE rc.room_id = ?
        ORDER BY rc.position ASC, rc.joined_at ASC
      `)
      .all(roomId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapAgentRow(row));
  }

  public listRoomIdsContainingAgent(agentId: string): string[] {
    const rows = this.sqlite
      .query("SELECT room_id FROM room_cast WHERE agent_id = ?")
      .all(agentId) as Array<{ room_id: string }>;
    return rows.map((row) => String(row.room_id));
  }

  public getRoomSummary(roomId: string): RoomSummary | null {
    const room = this.getRoom(roomId);
    if (!room) {
      return null;
    }
    const cast = this.getRoomCast(roomId);
    const msgStats = this.sqlite
      .query("SELECT COUNT(*) as count FROM messages WHERE room_id = ?")
      .get(roomId) as { count: number };
    const artStats = this.sqlite
      .query("SELECT COUNT(*) as count FROM artifacts WHERE room_id = ?")
      .get(roomId) as { count: number };
    const lastMsg = this.sqlite
      .query("SELECT sender_name, content FROM messages WHERE room_id = ? ORDER BY seq DESC LIMIT 1")
      .get(roomId) as { sender_name: string; content: string } | null;
    return {
      ...room,
      cast,
      messageCount: msgStats.count,
      artifactCount: artStats.count,
      lastMessagePreview: lastMsg
        ? `${lastMsg.sender_name}: ${lastMsg.content.replace(/\s+/g, " ").slice(0, 60)}`
        : null,
    };
  }

  public listRooms(): RoomSummary[] {
    const rows = this.sqlite
      .query("SELECT id FROM rooms ORDER BY updated_at DESC, created_at DESC")
      .all() as Array<{ id: string }>;
    return rows
      .map((row) => this.getRoomSummary(row.id))
      .filter((summary): summary is RoomSummary => summary !== null);
  }

  public createRoom(input: {
    title: string;
    topic: string;
    discussionMode?: DiscussionMode;
    maxRelayTurns?: number;
    rosterAgentIds?: string[];
    ephemeralAgents?: Array<Omit<Agent, "id" | "createdAt" | "scope" | "originRoomId">>;
  }): RoomSummary {
    const roomId = createId("room");
    const timestamp = nowIso();
    const settings = this.getSettings(false);
    const discussionMode: DiscussionMode = input.discussionMode ?? "free";
    const maxRelayTurns = input.maxRelayTurns ?? settings.defaultMaxRelayTurns;

    const transaction = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(`
          INSERT INTO rooms (
            id, title, topic, discussion_mode, max_relay_turns, relay_status, active_speaker_id,
            queued_speaker_ids_json, relay_turn_count, moderator_note, pending_host_interrupt, last_error_json,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'idle', NULL, '[]', 0, NULL, 0, NULL, ?, ?)
        `)
        .run(
          roomId,
          input.title.trim(),
          input.topic.trim(),
          discussionMode,
          maxRelayTurns,
          timestamp,
          timestamp,
        );

      let position = 0;
      const insertCast = this.sqlite.prepare(
        "INSERT OR IGNORE INTO room_cast (room_id, agent_id, position, joined_at) VALUES (?, ?, ?, ?)",
      );
      for (const agentId of input.rosterAgentIds ?? []) {
        if (this.getAgent(agentId)) {
          insertCast.run(roomId, agentId, position, timestamp);
          position += 1;
        }
      }
      for (const draft of input.ephemeralAgents ?? []) {
        const created = this.createAgent({
          ...draft,
          scope: "ephemeral",
          originRoomId: roomId,
        });
        insertCast.run(roomId, created.id, position, timestamp);
        position += 1;
      }
    });

    transaction();
    return this.getRoomSummary(roomId)!;
  }

  public updateRoomState(
    roomId: string,
    patch: Partial<
      Pick<
        Room,
        | "title"
        | "topic"
        | "discussionMode"
        | "maxRelayTurns"
        | "relayStatus"
        | "activeSpeakerId"
        | "queuedSpeakerIds"
        | "relayTurnCount"
        | "moderatorNote"
        | "pendingHostInterrupt"
        | "lastError"
      >
    > & { touchUpdatedAt?: boolean },
  ): RoomSummary {
    const existing = this.getRoom(roomId);
    if (!existing) {
      throw new Error(`未找到群聊: ${roomId}`);
    }
    const merged = {
      title: patch.title !== undefined ? patch.title.trim() : existing.title,
      topic: patch.topic !== undefined ? patch.topic.trim() : existing.topic,
      discussionMode: patch.discussionMode ?? existing.discussionMode,
      maxRelayTurns: patch.maxRelayTurns ?? existing.maxRelayTurns,
      relayStatus: patch.relayStatus ?? existing.relayStatus,
      activeSpeakerId:
        patch.activeSpeakerId !== undefined ? patch.activeSpeakerId : existing.activeSpeakerId,
      queuedSpeakerIds: patch.queuedSpeakerIds ?? existing.queuedSpeakerIds,
      relayTurnCount: patch.relayTurnCount ?? existing.relayTurnCount,
      moderatorNote:
        patch.moderatorNote !== undefined ? patch.moderatorNote : existing.moderatorNote,
      pendingHostInterrupt:
        patch.pendingHostInterrupt !== undefined
          ? patch.pendingHostInterrupt
          : existing.pendingHostInterrupt,
      lastError: patch.lastError !== undefined ? patch.lastError : existing.lastError,
      updatedAt: patch.touchUpdatedAt ? nowIso() : existing.updatedAt,
    };
    this.sqlite
      .prepare(`
        UPDATE rooms
        SET title = ?, topic = ?, discussion_mode = ?, max_relay_turns = ?, relay_status = ?, active_speaker_id = ?,
            queued_speaker_ids_json = ?, relay_turn_count = ?, moderator_note = ?, pending_host_interrupt = ?,
            last_error_json = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(
        merged.title,
        merged.topic,
        merged.discussionMode,
        merged.maxRelayTurns,
        merged.relayStatus,
        merged.activeSpeakerId,
        JSON.stringify(merged.queuedSpeakerIds),
        merged.relayTurnCount,
        merged.moderatorNote,
        merged.pendingHostInterrupt ? 1 : 0,
        merged.lastError ? JSON.stringify(merged.lastError) : null,
        merged.updatedAt,
        roomId,
      );
    return this.getRoomSummary(roomId)!;
  }

  public addAgentToRoomCast(roomId: string, agentId: string): RoomSummary {
    const maxRow = this.sqlite
      .query("SELECT COALESCE(MAX(position), -1) as maxPos FROM room_cast WHERE room_id = ?")
      .get(roomId) as { maxPos: number };
    this.sqlite
      .prepare(
        "INSERT OR IGNORE INTO room_cast (room_id, agent_id, position, joined_at) VALUES (?, ?, ?, ?)",
      )
      .run(roomId, agentId, maxRow.maxPos + 1, nowIso());
    return this.updateRoomState(roomId, { touchUpdatedAt: true });
  }

  public removeAgentFromRoomCast(roomId: string, agentId: string): RoomSummary {
    const room = this.getRoom(roomId);
    if (!room) {
      throw new Error(`未找到群聊: ${roomId}`);
    }
    this.sqlite
      .prepare("DELETE FROM room_cast WHERE room_id = ? AND agent_id = ?")
      .run(roomId, agentId);
    const filteredQueue = room.queuedSpeakerIds.filter((queuedId) => queuedId !== agentId);
    return this.updateRoomState(roomId, {
      queuedSpeakerIds: filteredQueue,
      touchUpdatedAt: true,
    });
  }

  public deleteRoom(roomId: string): void {
    const transaction = this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
      this.sqlite
        .prepare("DELETE FROM agents WHERE scope = 'ephemeral' AND origin_room_id = ?")
        .run(roomId);
    });
    transaction();
  }

  private mapMessageRow(row: Record<string, unknown>): Message {
    let parsedMeta: MessageMeta = {};
    if (row.meta_json) {
      try {
        parsedMeta = JSON.parse(String(row.meta_json)) as MessageMeta;
      } catch {
        parsedMeta = {};
      }
    }
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      seq: Number(row.seq),
      senderType: String(row.sender_type) as Message["senderType"],
      senderId: String(row.sender_id),
      senderName: String(row.sender_name),
      senderAvatar: String(row.sender_avatar),
      senderColor: String(row.sender_color),
      modelLabel: row.model_label ? String(row.model_label) : null,
      content: String(row.content),
      reasoning: String(row.reasoning ?? ""),
      mentions: JSON.parse(String(row.mentions_json)) as string[],
      mentionAll: Boolean(row.mention_all),
      citations: JSON.parse(String(row.citations_json)) as WebCitation[],
      artifactChanges: JSON.parse(String(row.artifact_changes_json)) as ArtifactChangeRef[],
      meta: parsedMeta,
      status: String(row.status) as MessageStatus,
      createdAt: String(row.created_at),
    };
  }

  public listMessages(roomId: string): Message[] {
    const rows = this.sqlite
      .query("SELECT * FROM messages WHERE room_id = ? ORDER BY seq ASC")
      .all(roomId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapMessageRow(row));
  }

  public getMessage(messageId: string): Message | null {
    const row = this.sqlite
      .query("SELECT * FROM messages WHERE id = ?")
      .get(messageId) as Record<string, unknown> | null;
    return row ? this.mapMessageRow(row) : null;
  }

  public createMessage(input: {
    roomId: string;
    senderType: Message["senderType"];
    senderId: string;
    senderName: string;
    senderAvatar: string;
    senderColor: string;
    modelLabel?: string | null;
    content: string;
    reasoning?: string;
    mentions?: string[];
    mentionAll?: boolean;
    citations?: WebCitation[];
    artifactChanges?: ArtifactChangeRef[];
    meta?: MessageMeta;
    status?: MessageStatus;
  }): Message {
    const messageId = createId("msg");
    const timestamp = nowIso();
    const seqRow = this.sqlite
      .query("SELECT COALESCE(MAX(seq), 0) as maxSeq FROM messages WHERE room_id = ?")
      .get(input.roomId) as { maxSeq: number };
    const nextSeq = seqRow.maxSeq + 1;

    this.sqlite
      .prepare(`
        INSERT INTO messages (
          id, room_id, seq, sender_type, sender_id, sender_name, sender_avatar, sender_color,
          model_label, content, reasoning, mentions_json, mention_all, citations_json,
          artifact_changes_json, meta_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        messageId,
        input.roomId,
        nextSeq,
        input.senderType,
        input.senderId,
        input.senderName,
        input.senderAvatar,
        input.senderColor,
        input.modelLabel ?? null,
        input.content,
        input.reasoning ?? "",
        JSON.stringify(input.mentions ?? []),
        input.mentionAll ? 1 : 0,
        JSON.stringify(input.citations ?? []),
        JSON.stringify(input.artifactChanges ?? []),
        JSON.stringify(input.meta ?? {}),
        input.status ?? "complete",
        timestamp,
      );

    this.sqlite
      .prepare("UPDATE rooms SET updated_at = ? WHERE id = ?")
      .run(timestamp, input.roomId);
    return this.getMessage(messageId)!;
  }

  public updateMessage(
    messageId: string,
    patch: Partial<
      Pick<
        Message,
        | "content"
        | "reasoning"
        | "mentions"
        | "mentionAll"
        | "citations"
        | "artifactChanges"
        | "meta"
        | "status"
      >
    >,
  ): Message {
    const existing = this.getMessage(messageId);
    if (!existing) {
      throw new Error(`未找到消息: ${messageId}`);
    }
    const merged = {
      content: patch.content !== undefined ? patch.content : existing.content,
      reasoning: patch.reasoning !== undefined ? patch.reasoning : existing.reasoning,
      mentions: patch.mentions !== undefined ? patch.mentions : existing.mentions,
      mentionAll: patch.mentionAll !== undefined ? patch.mentionAll : existing.mentionAll,
      citations: patch.citations !== undefined ? patch.citations : existing.citations,
      artifactChanges:
        patch.artifactChanges !== undefined ? patch.artifactChanges : existing.artifactChanges,
      meta: patch.meta !== undefined ? { ...(existing.meta ?? {}), ...patch.meta } : existing.meta,
      status: patch.status !== undefined ? patch.status : existing.status,
    };
    this.sqlite
      .prepare(`
        UPDATE messages
        SET content = ?, reasoning = ?, mentions_json = ?, mention_all = ?,
            citations_json = ?, artifact_changes_json = ?, meta_json = ?, status = ?
        WHERE id = ?
      `)
      .run(
        merged.content,
        merged.reasoning,
        JSON.stringify(merged.mentions),
        merged.mentionAll ? 1 : 0,
        JSON.stringify(merged.citations),
        JSON.stringify(merged.artifactChanges),
        JSON.stringify(merged.meta ?? {}),
        merged.status,
        messageId,
      );
    return this.getMessage(messageId)!;
  }

  public deleteMessageById(messageId: string): void {
    this.sqlite.prepare("DELETE FROM messages WHERE id = ?").run(messageId);
  }

  private mapArtifactRow(row: Record<string, unknown>): Artifact {
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      title: String(row.title),
      content: String(row.content),
      currentVersion: Number(row.current_version),
      updatedByName: String(row.updated_by_name),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapSnapshotRow(row: Record<string, unknown>): ArtifactSnapshot {
    return {
      id: String(row.id),
      artifactId: String(row.artifact_id),
      roomId: String(row.room_id),
      version: Number(row.version),
      title: String(row.title),
      content: String(row.content),
      authorType: String(row.author_type) as ArtifactSnapshot["authorType"],
      authorId: String(row.author_id),
      authorName: String(row.author_name),
      messageId: row.message_id ? String(row.message_id) : null,
      action: String(row.action) as ArtifactSnapshot["action"],
      summary: String(row.summary),
      createdAt: String(row.created_at),
    };
  }

  public listArtifacts(roomId: string): Artifact[] {
    const rows = this.sqlite
      .query("SELECT * FROM artifacts WHERE room_id = ? ORDER BY created_at ASC, id ASC")
      .all(roomId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapArtifactRow(row));
  }

  public getArtifact(artifactId: string): Artifact | null {
    const row = this.sqlite
      .query("SELECT * FROM artifacts WHERE id = ?")
      .get(artifactId) as Record<string, unknown> | null;
    return row ? this.mapArtifactRow(row) : null;
  }

  public findArtifactByTitleOrId(roomId: string, identifier: string): Artifact | null {
    const trimmed = identifier.trim();
    const direct = this.sqlite
      .query("SELECT * FROM artifacts WHERE room_id = ? AND (id = ? OR LOWER(title) = LOWER(?))")
      .get(roomId, trimmed, trimmed) as Record<string, unknown> | null;
    return direct ? this.mapArtifactRow(direct) : null;
  }

  public listArtifactSnapshots(artifactId: string): ArtifactSnapshot[] {
    const rows = this.sqlite
      .query("SELECT * FROM artifact_snapshots WHERE artifact_id = ? ORDER BY version DESC")
      .all(artifactId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapSnapshotRow(row));
  }

  public getArtifactSnapshot(snapshotId: string): ArtifactSnapshot | null {
    const row = this.sqlite
      .query("SELECT * FROM artifact_snapshots WHERE id = ?")
      .get(snapshotId) as Record<string, unknown> | null;
    return row ? this.mapSnapshotRow(row) : null;
  }

  public createArtifactWithSnapshot(input: {
    roomId: string;
    title: string;
    content: string;
    authorType: "host" | "agent";
    authorId: string;
    authorName: string;
    messageId: string | null;
    summary: string;
  }): { artifact: Artifact; snapshot: ArtifactSnapshot } {
    const artifactId = createId("art");
    const snapshotId = createId("snap");
    const timestamp = nowIso();

    const transaction = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(`
          INSERT INTO artifacts (
            id, room_id, title, content, current_version, updated_by_name, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
        `)
        .run(
          artifactId,
          input.roomId,
          input.title.trim(),
          input.content,
          input.authorName,
          timestamp,
          timestamp,
        );

      this.sqlite
        .prepare(`
          INSERT INTO artifact_snapshots (
            id, artifact_id, room_id, version, title, content, author_type, author_id,
            author_name, message_id, action, summary, created_at
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'created', ?, ?)
        `)
        .run(
          snapshotId,
          artifactId,
          input.roomId,
          input.title.trim(),
          input.content,
          input.authorType,
          input.authorId,
          input.authorName,
          input.messageId,
          input.summary.trim() || "创建共享文档",
          timestamp,
        );
    });

    transaction();
    return {
      artifact: this.getArtifact(artifactId)!,
      snapshot: this.getArtifactSnapshot(snapshotId)!,
    };
  }

  public updateArtifactWithSnapshot(input: {
    artifactId: string;
    title?: string;
    content: string;
    authorType: "host" | "agent";
    authorId: string;
    authorName: string;
    messageId: string | null;
    action: ArtifactSnapshot["action"];
    summary: string;
  }): { artifact: Artifact; snapshot: ArtifactSnapshot } {
    const existing = this.getArtifact(input.artifactId);
    if (!existing) {
      throw new Error(`未找到共享文档: ${input.artifactId}`);
    }
    const maxVerRow = this.sqlite
      .query("SELECT COALESCE(MAX(version), 0) as maxVer FROM artifact_snapshots WHERE artifact_id = ?")
      .get(input.artifactId) as { maxVer: number };
    const nextVersion = Math.max(existing.currentVersion, maxVerRow.maxVer) + 1;
    const snapshotId = createId("snap");
    const nextTitle = input.title?.trim() || existing.title;
    const timestamp = nowIso();

    const transaction = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(`
          UPDATE artifacts
          SET title = ?, content = ?, current_version = ?, updated_by_name = ?, updated_at = ?
          WHERE id = ?
        `)
        .run(nextTitle, input.content, nextVersion, input.authorName, timestamp, input.artifactId);

      this.sqlite
        .prepare(`
          INSERT INTO artifact_snapshots (
            id, artifact_id, room_id, version, title, content, author_type, author_id,
            author_name, message_id, action, summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          snapshotId,
          input.artifactId,
          existing.roomId,
          nextVersion,
          nextTitle,
          input.content,
          input.authorType,
          input.authorId,
          input.authorName,
          input.messageId,
          input.action,
          input.summary.trim() || "修订共享文档",
          timestamp,
        );
    });

    transaction();
    return {
      artifact: this.getArtifact(input.artifactId)!,
      snapshot: this.getArtifactSnapshot(snapshotId)!,
    };
  }

  public deleteArtifact(artifactId: string): void {
    const transaction = this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM artifacts WHERE id = ?").run(artifactId);
      this.sqlite.prepare("DELETE FROM artifact_snapshots WHERE artifact_id = ?").run(artifactId);
    });
    transaction();
  }

  public checkArtifactsAffectedFromSeq(roomId: string, fromSeqInclusive: number): number {
    const row = this.sqlite
      .query(`
        SELECT COUNT(DISTINCT s.artifact_id) as count
        FROM artifact_snapshots s
        JOIN messages m ON m.id = s.message_id
        WHERE s.room_id = ? AND m.seq >= ?
      `)
      .get(roomId, fromSeqInclusive) as { count: number };
    return row.count;
  }

  public truncateMessagesFromSeq(
    roomId: string,
    fromSeqInclusive: number,
    rollbackArtifacts: boolean,
  ): void {
    const transaction = this.sqlite.transaction(() => {
      const doomedMessages = this.sqlite
        .query("SELECT id FROM messages WHERE room_id = ? AND seq >= ?")
        .all(roomId, fromSeqInclusive) as Array<{ id: string }>;
      const doomedIds = new Set(doomedMessages.map((item) => item.id));

      if (rollbackArtifacts && doomedIds.size > 0) {
        const roomSnapshots = this.sqlite
          .query("SELECT * FROM artifact_snapshots WHERE room_id = ? ORDER BY version ASC")
          .all(roomId) as Array<Record<string, unknown>>;
        const byArtifact = new Map<string, ArtifactSnapshot[]>();
        for (const rawSnap of roomSnapshots) {
          const snap = this.mapSnapshotRow(rawSnap);
          const list = byArtifact.get(snap.artifactId) ?? [];
          list.push(snap);
          byArtifact.set(snap.artifactId, list);
        }

        for (const [artifactId, snapshots] of byArtifact.entries()) {
          const hadAffected = snapshots.some(
            (snap) => snap.messageId !== null && doomedIds.has(snap.messageId),
          );
          if (!hadAffected) {
            continue;
          }
          for (const snap of snapshots) {
            if (snap.messageId !== null && doomedIds.has(snap.messageId)) {
              this.sqlite.prepare("DELETE FROM artifact_snapshots WHERE id = ?").run(snap.id);
            }
          }
          const remaining = snapshots.filter(
            (snap) => snap.messageId === null || !doomedIds.has(snap.messageId),
          );
          if (remaining.length === 0) {
            this.sqlite.prepare("DELETE FROM artifacts WHERE id = ?").run(artifactId);
          } else {
            const latestValid = remaining[remaining.length - 1]!;
            this.sqlite
              .prepare(`
                UPDATE artifacts
                SET title = ?, content = ?, current_version = ?, updated_by_name = ?, updated_at = ?
                WHERE id = ?
              `)
              .run(
                latestValid.title,
                latestValid.content,
                latestValid.version,
                latestValid.authorName,
                nowIso(),
                artifactId,
              );
          }
        }
      }

      this.sqlite
        .prepare("DELETE FROM messages WHERE room_id = ? AND seq >= ?")
        .run(roomId, fromSeqInclusive);

      this.sqlite
        .prepare("DELETE FROM stage_summaries WHERE room_id = ? AND up_to_seq >= ?")
        .run(roomId, fromSeqInclusive);

      this.sqlite
        .prepare("UPDATE rooms SET updated_at = ? WHERE id = ?")
        .run(nowIso(), roomId);
    });

    transaction();
  }

  public getLatestStageSummary(roomId: string): StageSummary | null {
    const row = this.sqlite
      .query("SELECT * FROM stage_summaries WHERE room_id = ? ORDER BY up_to_seq DESC LIMIT 1")
      .get(roomId) as Record<string, unknown> | null;
    if (!row) {
      return null;
    }
    return {
      id: String(row.id),
      roomId: String(row.room_id),
      upToSeq: Number(row.up_to_seq),
      summaryText: String(row.summary_text),
      createdAt: String(row.created_at),
    };
  }

  public saveStageSummary(roomId: string, upToSeq: number, summaryText: string): StageSummary {
    const summaryId = createId("sum");
    const createdAt = nowIso();
    this.sqlite
      .prepare(
        "INSERT INTO stage_summaries (id, room_id, up_to_seq, summary_text, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(summaryId, roomId, upToSeq, summaryText.trim(), createdAt);
    return {
      id: summaryId,
      roomId,
      upToSeq,
      summaryText: summaryText.trim(),
      createdAt,
    };
  }

  public forkRoomFromMessage(input: {
    sourceRoomId: string;
    upToMessageId?: string;
    title?: string;
  }): RoomSummary {
    const sourceRoom = this.getRoom(input.sourceRoomId);
    if (!sourceRoom) {
      throw new Error(`未找到源群聊: ${input.sourceRoomId}`);
    }
    const allSourceMessages = this.listMessages(input.sourceRoomId).filter(
      (msg) => msg.status === "complete" || msg.status === "interrupted",
    );
    let cutoffSeq =
      allSourceMessages.length > 0 ? allSourceMessages[allSourceMessages.length - 1]!.seq : 0;

    if (input.upToMessageId) {
      const targetMsg = this.getMessage(input.upToMessageId);
      if (!targetMsg || targetMsg.roomId !== input.sourceRoomId) {
        throw new Error("未找到指定的分支起点消息");
      }
      cutoffSeq = targetMsg.seq;
    }

    const keptMessages = allSourceMessages.filter((msg) => msg.seq <= cutoffSeq);
    const sourceCast = this.getRoomCast(input.sourceRoomId);
    const newRoomId = createId("room");
    const timestamp = nowIso();
    const forkTitle =
      input.title?.trim() ||
      `${sourceRoom.title} · 分支${cutoffSeq > 0 ? ` #${cutoffSeq}` : ""}`;

    const transaction = this.sqlite.transaction(() => {
      this.sqlite
        .prepare(`
          INSERT INTO rooms (
            id, title, topic, discussion_mode, max_relay_turns, relay_status, active_speaker_id,
            queued_speaker_ids_json, relay_turn_count, moderator_note, pending_host_interrupt, last_error_json,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'idle', NULL, '[]', 0, ?, 0, NULL, ?, ?)
        `)
        .run(
          newRoomId,
          forkTitle,
          sourceRoom.topic,
          sourceRoom.discussionMode,
          sourceRoom.maxRelayTurns,
          cutoffSeq > 0 ? `自「${sourceRoom.title}」#${cutoffSeq} 节点派生分支` : null,
          timestamp,
          timestamp,
        );

      const agentIdMap = new Map<string, string>();
      const insertCast = this.sqlite.prepare(
        "INSERT OR IGNORE INTO room_cast (room_id, agent_id, position, joined_at) VALUES (?, ?, ?, ?)",
      );
      sourceCast.forEach((member, position) => {
        let targetAgentId = member.id;
        if (member.scope === "ephemeral") {
          const clonedEphemeral = this.createAgent({
            name: member.name,
            avatar: member.avatar,
            color: member.color,
            title: member.title,
            systemPrompt: member.systemPrompt,
            strengths: member.strengths,
            providerId: member.providerId,
            model: member.model,
            temperature: member.temperature,
            allowWebSearch: member.allowWebSearch,
            scope: "ephemeral",
            originRoomId: newRoomId,
          });
          targetAgentId = clonedEphemeral.id;
        }
        agentIdMap.set(member.id, targetAgentId);
        insertCast.run(newRoomId, targetAgentId, position, timestamp);
      });

      const keptOldMsgIds = new Set(keptMessages.map((msg) => msg.id));
      const excludedOldMsgIds = new Set(
        allSourceMessages.filter((msg) => msg.seq > cutoffSeq).map((msg) => msg.id),
      );

      const messageIdMap = new Map<string, string>();
      for (const oldMsg of keptMessages) {
        messageIdMap.set(oldMsg.id, createId("msg"));
      }

      const sourceArtifacts = this.listArtifacts(input.sourceRoomId);
      const artifactIdMap = new Map<string, string>();
      const snapshotIdMap = new Map<string, string>();

      for (const oldArt of sourceArtifacts) {
        const allSnapsAsc = this.listArtifactSnapshots(oldArt.id).reverse();
        const validSnaps = allSnapsAsc.filter((snap) => {
          if (snap.messageId) {
            return keptOldMsgIds.has(snap.messageId) && !excludedOldMsgIds.has(snap.messageId);
          }
          if (keptMessages.length === 0) {
            return cutoffSeq === 0 && allSourceMessages.length === 0;
          }
          const lastKeptTime = keptMessages[keptMessages.length - 1]!.createdAt;
          return snap.createdAt <= lastKeptTime;
        });

        if (validSnaps.length === 0) {
          continue;
        }

        const newArtifactId = createId("art");
        artifactIdMap.set(oldArt.id, newArtifactId);
        const latestSnap = validSnaps[validSnaps.length - 1]!;

        this.sqlite
          .prepare(`
            INSERT INTO artifacts (
              id, room_id, title, content, current_version, updated_by_name, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            newArtifactId,
            newRoomId,
            latestSnap.title,
            latestSnap.content,
            latestSnap.version,
            latestSnap.authorName,
            oldArt.createdAt,
            timestamp,
          );

        const insertSnap = this.sqlite.prepare(`
          INSERT INTO artifact_snapshots (
            id, artifact_id, room_id, version, title, content, author_type, author_id,
            author_name, message_id, action, summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const snap of validSnaps) {
          const newSnapId = createId("snap");
          snapshotIdMap.set(snap.id, newSnapId);
          const mappedAuthorId =
            snap.authorType === "agent"
              ? (agentIdMap.get(snap.authorId) ?? snap.authorId)
              : snap.authorId;
          const mappedMsgId = snap.messageId ? (messageIdMap.get(snap.messageId) ?? null) : null;
          insertSnap.run(
            newSnapId,
            newArtifactId,
            newRoomId,
            snap.version,
            snap.title,
            snap.content,
            snap.authorType,
            mappedAuthorId,
            snap.authorName,
            mappedMsgId,
            snap.action,
            snap.summary,
            snap.createdAt,
          );
        }
      }

      const insertMsg = this.sqlite.prepare(`
        INSERT INTO messages (
          id, room_id, seq, sender_type, sender_id, sender_name, sender_avatar, sender_color,
          model_label, content, reasoning, mentions_json, mention_all, citations_json,
          artifact_changes_json, meta_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      keptMessages.forEach((oldMsg, idx) => {
        const newMsgId = messageIdMap.get(oldMsg.id)!;
        const mappedSenderId =
          oldMsg.senderType === "agent"
            ? (agentIdMap.get(oldMsg.senderId) ?? oldMsg.senderId)
            : oldMsg.senderId;
        const mappedMentions = oldMsg.mentions.map((id) => agentIdMap.get(id) ?? id);
        const mappedChanges = oldMsg.artifactChanges
          .filter((ch) => artifactIdMap.has(ch.artifactId))
          .map((ch) => ({
            ...ch,
            artifactId: artifactIdMap.get(ch.artifactId)!,
            snapshotId: snapshotIdMap.get(ch.snapshotId) ?? ch.snapshotId,
          }));

        insertMsg.run(
          newMsgId,
          newRoomId,
          idx + 1,
          oldMsg.senderType,
          mappedSenderId,
          oldMsg.senderName,
          oldMsg.senderAvatar,
          oldMsg.senderColor,
          oldMsg.modelLabel,
          oldMsg.content,
          oldMsg.reasoning,
          JSON.stringify(mappedMentions),
          oldMsg.mentionAll ? 1 : 0,
          JSON.stringify(oldMsg.citations),
          JSON.stringify(mappedChanges),
          JSON.stringify(oldMsg.meta ?? {}),
          oldMsg.status,
          oldMsg.createdAt,
        );
      });

      const summaries = this.sqlite
        .query(
          "SELECT * FROM stage_summaries WHERE room_id = ? AND up_to_seq <= ? ORDER BY up_to_seq ASC",
        )
        .all(input.sourceRoomId, cutoffSeq) as Array<Record<string, unknown>>;
      const insertSummary = this.sqlite.prepare(
        "INSERT INTO stage_summaries (id, room_id, up_to_seq, summary_text, created_at) VALUES (?, ?, ?, ?, ?)",
      );
      for (const sumRow of summaries) {
        insertSummary.run(
          createId("sum"),
          newRoomId,
          Number(sumRow.up_to_seq),
          String(sumRow.summary_text),
          String(sumRow.created_at),
        );
      }
    });

    transaction();
    return this.getRoomSummary(newRoomId)!;
  }
}
