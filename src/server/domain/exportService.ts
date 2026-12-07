import type { Agent, Artifact, Message, RoomSummary } from "../../shared/types";

export function formatRoomMarkdownExport(
  room: RoomSummary,
  messages: Message[],
  artifacts: Artifact[],
): string {
  const lines: string[] = [];
  lines.push(`# ${room.title}`);
  lines.push("");
  lines.push(`- **议题**：${room.topic}`);
  const modeLabelMap: Record<string, string> = {
    free: "自由交锋（智能调度）",
    council: "议会合议（独立盲答 + 主笔收敛）",
    debate: "红蓝辩论（正反交锋）",
    round_robin: "全员轮询（依次表态）",
  };
  lines.push(`- **讨论模式**：${modeLabelMap[room.discussionMode] ?? room.discussionMode}`);
  lines.push(
    `- **在场阵容**：${room.cast.map((member) => `${member.avatar} ${member.name}（${member.title}）`).join("、") || "无"}`,
  );
  lines.push(`- **导出时间**：${new Date().toISOString()}`);
  lines.push("");

  if (artifacts.length > 0) {
    lines.push(`## 共享文档产物`);
    lines.push("");
    for (const artifact of artifacts) {
      lines.push(`### 《${artifact.title}》 (v${artifact.currentVersion} · 最近修订：${artifact.updatedByName})`);
      lines.push("");
      lines.push(artifact.content);
      lines.push("");
      lines.push("---");
      lines.push("");
    }
  }

  lines.push(`## 群聊讨论纪要`);
  lines.push("");
  for (const message of messages) {
    if (message.senderType === "artifact_notice") {
      lines.push(`> 📝 *${message.content}*`);
      lines.push("");
      continue;
    }
    const roleTag =
      message.senderType === "host"
        ? "👤 群主"
        : `${message.senderAvatar} ${message.senderName}${message.modelLabel ? ` [${message.modelLabel}]` : ""}${message.meta?.phaseTag ? ` · ${message.meta.phaseTag}` : ""}`;
    lines.push(`### #${message.seq} ${roleTag}`);
    lines.push("");
    lines.push(message.content);
    if (message.citations.length > 0) {
      lines.push("");
      lines.push("**参考来源**：");
      for (const citation of message.citations) {
        lines.push(`- [${citation.title}](${citation.url})`);
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function formatRosterJsonExport(agents: Agent[]): string {
  const portable = agents.map((agent) => ({
    name: agent.name,
    avatar: agent.avatar,
    color: agent.color,
    title: agent.title,
    systemPrompt: agent.systemPrompt,
    strengths: agent.strengths,
    providerId: agent.providerId,
    model: agent.model,
    temperature: agent.temperature,
    allowWebSearch: agent.allowWebSearch,
  }));
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), agents: portable }, null, 2);
}
