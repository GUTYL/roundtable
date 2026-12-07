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
  working = working.replace(/~~([^~]+)~~/g, "<del>$1</del>");

  const cjkOrGeneralNames = ["全体成员", "全体", "所有人", ...castNames]
    .filter((name) => name.trim().length > 0 && name.trim().toLowerCase() !== "all")
    .sort((left, right) => right.length - left.length)
    .map((name) => escapeHtml(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  const mentionBranches = [
    ...cjkOrGeneralNames.map((escaped) => `${escaped}(?![A-Za-z0-9_])`),
    "all(?![A-Za-z0-9_\\u4e00-\\u9fa5])",
  ];

  const mentionPattern = new RegExp(
    `(^|[^A-Za-z0-9_@])@(${mentionBranches.join("|")})`,
    "gi",
  );
  working = working.replace(mentionPattern, '$1<span class="mention-chip">@$2</span>');

  working = working.replace(/@@INLINECODE_(\d+)@@/g, (_whole, indexText: string) => {
    const idx = Number(indexText);
    return codePlaceholders[idx] ?? "";
  });

  return working;
}

function splitMarkdownTableCells(rawRow: string): string[] {
  let trimmed = rawRow.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isTableSeparatorRow(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) {
    return false;
  }
  const cells = splitMarkdownTableCells(trimmed);
  return cells.length >= 2 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function parseTableAlignments(rawLine: string): Array<"left" | "center" | "right" | null> {
  return splitMarkdownTableCells(rawLine).map((cell) => {
    const startsColon = cell.startsWith(":");
    const endsColon = cell.endsWith(":");
    if (startsColon && endsColon) {
      return "center";
    }
    if (endsColon) {
      return "right";
    }
    if (startsColon) {
      return "left";
    }
    return null;
  });
}

function buildCodeBlockHtml(lang: string, codeContent: string): string {
  const cleanCode = escapeHtml(codeContent.replace(/\n$/, ""));
  const label = lang.trim();
  return [
    '<div class="code-block-wrap">',
    '  <div class="code-block-bar">',
    `    <span class="code-lang">${escapeHtml(label || "code")}</span>`,
    '    <button type="button" class="link-btn code-copy-btn" data-copy-code="true">📋 复制</button>',
    "  </div>",
    `  <pre><code>${cleanCode}</code></pre>`,
    "</div>",
  ].join("");
}

export function renderMarkdownHtml(markdown: string, castNames: string[] = []): string {
  if (!markdown) {
    return "";
  }
  const normalized = markdown.replace(/\r\n/g, "\n");
  const codeBlocks: string[] = [];
  let withPlaceholders = normalized.replace(
    /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g,
    (_whole, lang: string, codeContent: string) => {
      const placeholder = `@@CODEBLOCK_${codeBlocks.length}@@`;
      codeBlocks.push(buildCodeBlockHtml(lang, codeContent));
      return placeholder;
    },
  );
  withPlaceholders = withPlaceholders.replace(
    /```([a-zA-Z0-9_+-]*)\n([\s\S]*)$/,
    (_whole, lang: string, codeContent: string) => {
      const placeholder = `@@CODEBLOCK_${codeBlocks.length}@@`;
      codeBlocks.push(buildCodeBlockHtml(lang, codeContent));
      return placeholder;
    },
  );
  // Strip any leaked raw DSML tool-call markup outside fenced code blocks
  withPlaceholders = withPlaceholders
    .replace(
      /<\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}[\s\S]*?<\/\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*(?:function_calls|calls|invoke)\s*>/gi,
      "",
    )
    .replace(/<\s*\/?\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}[^>]*>/gi, "");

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

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx]!;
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

    if (
      trimmed.includes("|") &&
      lineIdx + 1 < lines.length &&
      isTableSeparatorRow(lines[lineIdx + 1]!)
    ) {
      const headerCells = splitMarkdownTableCells(rawLine);
      const alignments = parseTableAlignments(lines[lineIdx + 1]!);
      if (headerCells.length >= 2) {
        closeLists();
        const colCount = Math.max(headerCells.length, alignments.length);
        const theadRow = Array.from({ length: colCount }, (_, colIdx) => {
          const align = alignments[colIdx];
          const styleAttr = align ? ` style="text-align:${align};"` : "";
          const cellHtml = formatInlineMarkdown(escapeHtml(headerCells[colIdx] ?? ""), castNames);
          return `<th${styleAttr}>${cellHtml}</th>`;
        }).join("");

        const bodyRowsHtml: string[] = [];
        lineIdx += 2;
        while (lineIdx < lines.length) {
          const candidateLine = lines[lineIdx]!;
          const candidateTrimmed = candidateLine.trim();
          if (
            !candidateTrimmed ||
            !candidateTrimmed.includes("|") ||
            /^@@CODEBLOCK_\d+@@$/.test(candidateTrimmed) ||
            /^(#{1,4})\s+/.test(candidateLine) ||
            /^---+$/.test(candidateTrimmed)
          ) {
            lineIdx -= 1;
            break;
          }
          const rowCells = splitMarkdownTableCells(candidateLine);
          const trInner = Array.from({ length: colCount }, (_, colIdx) => {
            const align = alignments[colIdx];
            const styleAttr = align ? ` style="text-align:${align};"` : "";
            const cellHtml = formatInlineMarkdown(escapeHtml(rowCells[colIdx] ?? ""), castNames);
            return `<td${styleAttr}>${cellHtml}</td>`;
          }).join("");
          bodyRowsHtml.push(`<tr>${trInner}</tr>`);
          lineIdx += 1;
        }

        htmlParts.push(
          `<div class="md-table-wrap"><table class="md-table"><thead><tr>${theadRow}</tr></thead><tbody>${bodyRowsHtml.join("")}</tbody></table></div>`,
        );
        continue;
      }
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
