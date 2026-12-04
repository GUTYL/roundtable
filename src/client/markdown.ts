export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdown(escapedLine: string, castNames: string[]): string {
  const codePlaceholders: string[] = [];
  let working = escapedLine.replace(/`([^`]+)`/g, (_whole, codeInner: string) => {
    const token = `@@INLINECODE_${codePlaceholders.length}@@`;
    codePlaceholders.push(`<code>${codeInner}</code>`);
    return token;
  });

  working = working.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
  working = working.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  working = working.replace(/\*([^*]+)\*/g, "<em>$1</em>");

  const allNames = ["全体成员", "全体", "所有人", "all", ...castNames]
    .filter((name) => name.trim().length > 0)
    .sort((left, right) => right.length - left.length)
    .map((name) => escapeHtml(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  if (allNames.length > 0) {
    const mentionPattern = new RegExp(`@(${allNames.join("|")})(?![\\w\\u4e00-\\u9fa5])`, "gi");
    working = working.replace(mentionPattern, '<span class="mention-chip">@$1</span>');
  }

  working = working.replace(/@@INLINECODE_(\d+)@@/g, (_whole, indexText: string) => {
    const idx = Number(indexText);
    return codePlaceholders[idx] ?? "";
  });

  return working;
}

export function renderMarkdownHtml(markdown: string, castNames: string[] = []): string {
  if (!markdown) {
    return "";
  }
  const normalized = markdown.replace(/\r\n/g, "\n");
  const codeBlocks: string[] = [];
  const withPlaceholders = normalized.replace(
    /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g,
    (_whole, _lang: string, codeContent: string) => {
      const placeholder = `@@CODEBLOCK_${codeBlocks.length}@@`;
      codeBlocks.push(`<pre><code>${escapeHtml(codeContent.replace(/\n$/, ""))}</code></pre>`);
      return placeholder;
    },
  );

  const lines = withPlaceholders.split("\n");
  const htmlParts: string[] = [];
  let inUnorderedList = false;
  let inOrderedList = false;

  const closeLists = () => {
    if (inUnorderedList) {
      htmlParts.push("</ul>");
      inUnorderedList = false;
    }
    if (inOrderedList) {
      htmlParts.push("</ol>");
      inOrderedList = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const blockMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (blockMatch) {
      closeLists();
      htmlParts.push(codeBlocks[Number(blockMatch[1])] ?? "");
      continue;
    }

    if (trimmed === "") {
      closeLists();
      continue;
    }

    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeLists();
      const level = headingMatch[1]!.length;
      const headingHtml = formatInlineMarkdown(escapeHtml(headingMatch[2]!), castNames);
      htmlParts.push(`<h${level}>${headingHtml}</h${level}>`);
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      closeLists();
      htmlParts.push("<hr />");
      continue;
    }

    const quoteMatch = rawLine.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      closeLists();
      htmlParts.push(
        `<blockquote>${formatInlineMarkdown(escapeHtml(quoteMatch[1]!), castNames)}</blockquote>`,
      );
      continue;
    }

    const unorderedMatch = rawLine.match(/^\s*[-*]\s+(.+)$/);
    if (unorderedMatch) {
      if (inOrderedList) {
        htmlParts.push("</ol>");
        inOrderedList = false;
      }
      if (!inUnorderedList) {
        htmlParts.push("<ul>");
        inUnorderedList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(unorderedMatch[1]!), castNames)}</li>`);
      continue;
    }

    const orderedMatch = rawLine.match(/^\s*\d+\.\s+(.+)$/);
    if (orderedMatch) {
      if (inUnorderedList) {
        htmlParts.push("</ul>");
        inUnorderedList = false;
      }
      if (!inOrderedList) {
        htmlParts.push("<ol>");
        inOrderedList = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(orderedMatch[1]!), castNames)}</li>`);
      continue;
    }

    closeLists();
    htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(rawLine), castNames)}</p>`);
  }

  closeLists();
  return htmlParts.join("\n");
}

export function renderLineDiffHtml(previousContent: string, currentContent: string): string {
  const oldLines = previousContent.replace(/\r\n/g, "\n").split("\n");
  const newLines = currentContent.replace(/\r\n/g, "\n").split("\n");

  const rowCount = oldLines.length;
  const colCount = newLines.length;

  if (rowCount * colCount > 250000) {
    return `<div class="diff-box"><div class="diff-line">文档篇幅较长，已直接展示最新版本长度：${currentContent.length} 字符（旧版 ${previousContent.length} 字符）</div></div>`;
  }

  const matrix: number[][] = Array.from({ length: rowCount + 1 }, () =>
    new Array<number>(colCount + 1).fill(0),
  );

  for (let oldIdx = rowCount - 1; oldIdx >= 0; oldIdx -= 1) {
    for (let newIdx = colCount - 1; newIdx >= 0; newIdx -= 1) {
      if (oldLines[oldIdx] === newLines[newIdx]) {
        matrix[oldIdx]![newIdx] = 1 + matrix[oldIdx + 1]![newIdx + 1]!;
      } else {
        matrix[oldIdx]![newIdx] = Math.max(
          matrix[oldIdx + 1]![newIdx]!,
          matrix[oldIdx]![newIdx + 1]!,
        );
      }
    }
  }

  const diffRows: string[] = [];
  let oldCursor = 0;
  let newCursor = 0;
  while (oldCursor < rowCount && newCursor < colCount) {
    if (oldLines[oldCursor] === newLines[newCursor]) {
      diffRows.push(`<div class="diff-line">  ${escapeHtml(oldLines[oldCursor]!)}</div>`);
      oldCursor += 1;
      newCursor += 1;
    } else if (matrix[oldCursor + 1]![newCursor]! >= matrix[oldCursor]![newCursor + 1]!) {
      diffRows.push(
        `<div class="diff-line removed">- ${escapeHtml(oldLines[oldCursor]!)}</div>`,
      );
      oldCursor += 1;
    } else {
      diffRows.push(`<div class="diff-line added">+ ${escapeHtml(newLines[newCursor]!)}</div>`);
      newCursor += 1;
    }
  }
  while (oldCursor < rowCount) {
    diffRows.push(`<div class="diff-line removed">- ${escapeHtml(oldLines[oldCursor]!)}</div>`);
    oldCursor += 1;
  }
  while (newCursor < colCount) {
    diffRows.push(`<div class="diff-line added">+ ${escapeHtml(newLines[newCursor]!)}</div>`);
    newCursor += 1;
  }

  return `<div class="diff-box">${diffRows.join("")}</div>`;
}
