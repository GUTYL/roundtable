import type { Agent } from "../../shared/types";

export function stripCodeAndQuotes(rawText: string): string {
  const withoutFencedCode = rawText.replace(/```[\s\S]*?```/g, " ");
  const withoutInlineCode = withoutFencedCode.replace(/`[^`\n]+`/g, " ");
  const visibleLines = withoutInlineCode
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line));
  return visibleLines.join("\n");
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseMentionsFromText(
  rawText: string,
  cast: Agent[],
  excludeAgentId?: string,
): { mentionIds: string[]; mentionAll: boolean } {
  const cleanedText = stripCodeAndQuotes(rawText);
  const mentionAllPattern =
    /(?:^|[^A-Za-z0-9_@])@(?:(?:全体成员|全体|所有人)(?![A-Za-z0-9_])|all(?![A-Za-z0-9_\u4e00-\u9fa5]))/i;
  const mentionAll = mentionAllPattern.test(cleanedText);

  const candidates = [...cast].sort(
    (leftAgent, rightAgent) => rightAgent.name.length - leftAgent.name.length,
  );
  if (candidates.length === 0) {
    return { mentionIds: [], mentionAll };
  }

  const nameToAgent = new Map<string, Agent>();
  for (const member of candidates) {
    nameToAgent.set(member.name.toLowerCase(), member);
  }

  const alternation = candidates.map((member) => escapeRegExp(member.name)).join("|");
  const mentionRegex = new RegExp(`(?:^|[^A-Za-z0-9_@])@(${alternation})(?![A-Za-z0-9_])`, "gi");

  const orderedIds: string[] = [];
  const seenIds = new Set<string>();

  for (const match of cleanedText.matchAll(mentionRegex)) {
    const matchedName = (match[1] ?? "").toLowerCase();
    const targetAgent = nameToAgent.get(matchedName);
    if (!targetAgent) {
      continue;
    }
    if (excludeAgentId && targetAgent.id === excludeAgentId) {
      continue;
    }
    if (!seenIds.has(targetAgent.id)) {
      seenIds.add(targetAgent.id);
      orderedIds.push(targetAgent.id);
    }
  }

  return { mentionIds: orderedIds, mentionAll };
}
