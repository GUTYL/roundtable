import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { createAppHandler } from "../src/server/app";
import { AppDatabase } from "../src/server/db";
import { parseMentionsFromText } from "../src/server/domain/mentions";
import { buildFirstPersonContext, ImpersonationStreamGuard } from "../src/server/domain/projection";
import { RelayEngine } from "../src/server/domain/relayEngine";
import type { Agent } from "../src/shared/types";

function makeSampleCast(): Agent[] {
  const now = new Date().toISOString();
  return [
    {
      id: "ag-arch-short",
      name: "架构",
      avatar: "🧱",
      color: "#334155",
      title: "基础顾问",
      systemPrompt: "你是基础顾问。",
      strengths: ["基础"],
      providerId: null,
      model: null,
      temperature: 0.5,
      allowWebSearch: false,
      scope: "roster",
      originRoomId: null,
      createdAt: now,
    },
    {
      id: "ag-arch-full",
      name: "系统架构师",
      avatar: "🏗️",
      color: "#0f766e",
      title: "首席架构",
      systemPrompt: "你是首席架构师。",
      strengths: ["架构"],
      providerId: null,
      model: null,
      temperature: 0.5,
      allowWebSearch: false,
      scope: "roster",
      originRoomId: null,
      createdAt: now,
    },
    {
      id: "ag-red",
      name: "陆锋",
      avatar: "🔥",
      color: "#dc2626",
      title: "红队挑刺官",
      systemPrompt: "你是红队。",
      strengths: ["安全"],
      providerId: null,
      model: null,
      temperature: 0.6,
      allowWebSearch: false,
      scope: "roster",
      originRoomId: null,
      createdAt: now,
    },
  ];
}

async function waitForRoomIdle(db: AppDatabase, roomId: string, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const room = db.getRoom(roomId);
    if (room && room.relayStatus !== "running") {
      return;
    }
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 40));
  }
  throw new Error(`等待群聊 ${roomId} 接力收敛超时`);
}

describe("Mention parser", () => {
  test("matches longest cast names in order while ignoring code blocks, quotes, and self", () => {
    const cast = makeSampleCast();
    const sampleInput = [
      "请 @系统架构师 先评估，再请 @陆锋 挑刺。",
      "> @架构 这行是引用块不应触发",
      "`@架构` 以及代码块：",
      "```ts",
      "const tag = '@全体 @架构';",
      "```",
      "另外 @不存在的人 也不应被识别。",
    ].join("\n");

    const parsed = parseMentionsFromText(sampleInput, cast, "ag-arch-short");
    expect(parsed.mentionAll).toBe(false);
    expect(parsed.mentionIds).toEqual(["ag-arch-full", "ag-red"]);
  });

  test("recognizes @全体 keyword outside code blocks", () => {
    const cast = makeSampleCast();
    const parsed = parseMentionsFromText("@全体 大家依次谈谈看法", cast);
    expect(parsed.mentionAll).toBe(true);
  });
});

describe("First-person projection and anti-impersonation guard", () => {
  test("maps only speaking agent turns to assistant and hides private reasoning", () => {
    const db = new AppDatabase(":memory:");
    const roster = db.listRosterAgents();
    const lead = roster[0]!;
    const architect = roster[1]!;
    const room = db.createRoom({
      title: "投影测试",
      topic: "测试多角色第一人称视角",
      rosterAgentIds: [lead.id, architect.id],
    });

    db.createMessage({
      roomId: room.id,
      senderType: "host",
      senderId: "host",
      senderName: "群主",
      senderAvatar: "👤",
      senderColor: "#000",
      content: "请讨论架构边界",
      status: "complete",
    });
    db.createMessage({
      roomId: room.id,
      senderType: "agent",
      senderId: lead.id,
      senderName: lead.name,
      senderAvatar: lead.avatar,
      senderColor: lead.color,
      content: "我建议先聚焦核心闭环。",
      reasoning: "这段内部机密思考绝不能泄露给其他角色",
      status: "complete",
    });
    db.createMessage({
      roomId: room.id,
      senderType: "agent",
      senderId: architect.id,
      senderName: architect.name,
      senderAvatar: architect.avatar,
      senderColor: architect.color,
      content: "我主张使用单文件 SQLite。",
      reasoning: "架构师自己的思考",
      status: "complete",
    });

    const projected = buildFirstPersonContext({
      room,
      speakingAgent: architect,
      cast: room.cast,
      messages: db.listMessages(room.id),
      artifacts: [],
      stageSummary: null,
      hasArtifactTools: true,
      hasWebTools: false,
    });

    expect(projected.turns.length).toBe(3);
    expect(projected.turns[0]!.role).toBe("user");
    expect(projected.turns[0]!.content).toContain(`[群主]: 请讨论架构边界`);
    expect(projected.turns[0]!.content).toContain(`[${lead.name}`);
    expect(projected.turns[0]!.content).not.toContain("这段内部机密思考绝不能泄露给其他角色");
    expect(projected.turns[1]!.role).toBe("assistant");
    expect(projected.turns[1]!.content).toBe("我主张使用单文件 SQLite。");
    expect(projected.turns[2]!.role).toBe("user");
  });

  test("ImpersonationStreamGuard strips self prefix and truncates forged peer lines", () => {
    const guard = new ImpersonationStreamGuard("周澈", ["林岚", "陆锋"]);
    const chunks = [
      "[周澈]: 我认为状态机必须放在后端。",
      "\n这样切群不会断流。\n",
      "[林岚]: 我完全同意周澈的说法！",
    ];
    let halted = false;
    let collected = "";
    for (const part of chunks) {
      const res = guard.push(part);
      collected += res.safeDelta;
      if (res.impersonationDetected) {
        halted = true;
        break;
      }
    }
    const tail = guard.flush();
    collected += tail.safeDelta;

    expect(halted || tail.impersonationDetected).toBe(true);
    expect(tail.finalContent).toBe("我认为状态机必须放在后端。\n这样切群不会断流。");
    expect(tail.finalContent).not.toContain("林岚");
  });
});

describe("End-to-end RelayEngine, Smart Casting, Artifact Snapshots, Rollback & Error Recovery", () => {
  test("executes sequential relay, creates artifacts, promotes ephemeral agent, and rolls back snapshots", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });
    const relay = new RelayEngine(db);
    const handler = createAppHandler({
      db,
      relay,
      publicDir: resolve(import.meta.dir, "../public"),
    });

    const recRes = await handler(
      new Request("http://localhost/api/casting/recommend", {
        method: "POST",
        body: JSON.stringify({ topic: "设计支持 GDPR 数据合规审计的多 Agent 架构方案" }),
      }),
    );
    const recJson = (await recRes.json()) as {
      suggestedTitle: string;
      items: Array<{ isExistingRoster: boolean; agent: Partial<Agent> }>;
    };
    expect(recJson.items.length).toBeGreaterThanOrEqual(4);
    const ephemeralItem = recJson.items.find((entry) => !entry.isExistingRoster);
    expect(ephemeralItem).toBeDefined();

    const rosterIds = db
      .listRosterAgents()
      .filter((ag) => ["林岚", "周澈", "陆锋", "沈知"].includes(ag.name))
      .map((ag) => ag.id);

    const createRoomRes = await handler(
      new Request("http://localhost/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          title: "合规架构圆桌",
          topic: "设计多 Agent 协作系统并沉淀技术方案",
          maxRelayTurns: 4,
          rosterAgentIds: rosterIds,
          ephemeralAgents: ephemeralItem ? [ephemeralItem.agent] : [],
          initialMessage: "@周澈 @陆锋 请评估架构方案并把核心设计沉淀到共享文档",
        }),
      }),
    );
    const createdPayload = (await createRoomRes.json()) as { room: { id: string } };
    const roomId = createdPayload.room.id;

    await waitForRoomIdle(db, roomId);

    const messages = db.listMessages(roomId);
    expect(messages.length).toBeGreaterThanOrEqual(3);
    expect(messages[0]!.senderType).toBe("host");
    expect(messages[1]!.senderName).toBe("周澈");
    expect(messages[2]!.senderName).toBe("陆锋");

    const artifacts = db.listArtifacts(roomId);
    expect(artifacts.length).toBe(1);
    expect(artifacts[0]!.currentVersion).toBeGreaterThanOrEqual(1);

    const castMembers = db.getRoomCast(roomId);
    const ephInCast = castMembers.find((member) => member.scope === "ephemeral");
    expect(ephInCast).toBeDefined();
    const promoted = db.promoteAgentToRoster(ephInCast!.id);
    expect(promoted.scope).toBe("roster");

    const secondAgentMsg = messages[1]!;
    const impact = db.checkArtifactsAffectedFromSeq(roomId, secondAgentMsg.seq);
    expect(impact).toBe(1);

    await relay.rollbackToMessage(roomId, secondAgentMsg.id, {
      rollbackArtifacts: true,
    });
    expect(db.listMessages(roomId).length).toBe(1);
    expect(db.listArtifacts(roomId).length).toBe(0);
  });

  test("pauses cleanly on single-agent model failure and recovers via swap_model", async () => {
    const db = new AppDatabase(":memory:");
    db.saveSettings({
      defaultProviderId: "demo",
      defaultModel: "council-simulator-v1",
      moderatorProviderId: "demo",
      moderatorModel: "council-simulator-v1",
    });
    const brokenProvider = db.upsertProvider({
      id: "broken-local",
      name: "Broken Endpoint",
      protocol: "openai",
      baseUrl: "http://127.0.0.1:1",
      apiKey: "bad-key",
      models: ["broken-model"],
      enabled: true,
    });

    const roster = db.listRosterAgents();
    const brokenAgent = db.updateAgent(roster[0]!.id, {
      providerId: brokenProvider.id,
      model: "broken-model",
    });
    const healthyAgent = roster[1]!;

    const room = db.createRoom({
      title: "容错恢复测试",
      topic: "测试单点故障暂停与临时换模恢复",
      rosterAgentIds: [brokenAgent.id, healthyAgent.id],
    });

    const relay = new RelayEngine(db);
    await relay.postHostMessage(room.id, `@${brokenAgent.name} @${healthyAgent.name} 请依次发言`);
    await waitForRoomIdle(db, room.id);

    const pausedRoom = db.getRoom(room.id)!;
    expect(pausedRoom.relayStatus).toBe("paused_error");
    expect(pausedRoom.lastError?.failedAgentId).toBe(brokenAgent.id);
    expect(db.listMessages(room.id).length).toBe(1);

    await relay.recoverFromError(room.id, {
      mode: "swap_model",
      providerId: "demo",
      model: "council-simulator-v1",
      persistBinding: false,
    });
    await waitForRoomIdle(db, room.id);

    const recoveredRoom = db.getRoom(room.id)!;
    expect(recoveredRoom.lastError).toBeNull();
    const finalMessages = db.listMessages(room.id);
    expect(finalMessages.some((msg) => msg.senderId === brokenAgent.id)).toBe(true);
    expect(finalMessages.some((msg) => msg.senderId === healthyAgent.id)).toBe(true);
  });
});
