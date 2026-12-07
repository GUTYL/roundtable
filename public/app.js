// src/shared/types.ts
var BUILTIN_PROVIDER_IDS = [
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
  "demo"
];

// src/client/api.ts
async function requestJson(path, init) {
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers ?? {}
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === "string" ? data.error : `请求失败 (${response.status})`);
  }
  return data;
}
var apiClient = {
  bootstrap() {
    return requestJson("/api/bootstrap");
  },
  saveSettings(patch) {
    return requestJson("/api/settings", {
      method: "PUT",
      body: JSON.stringify(patch)
    });
  },
  upsertProvider(payload) {
    return requestJson("/api/providers", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  fetchProviderModels(payload) {
    return requestJson("/api/providers/fetch-models", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  testProviderConnection(payload) {
    return requestJson("/api/providers/test", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  deleteProvider(providerId) {
    return requestJson(`/api/providers/${encodeURIComponent(providerId)}`, {
      method: "DELETE"
    });
  },
  createRosterAgent(payload) {
    return requestJson("/api/roster", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  updateAgent(agentId, patch) {
    return requestJson(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: "PUT",
      body: JSON.stringify(patch)
    });
  },
  promoteAgent(agentId) {
    return requestJson(`/api/agents/${encodeURIComponent(agentId)}/promote`, {
      method: "POST"
    });
  },
  deleteRosterAgent(agentId) {
    return requestJson(`/api/roster/${encodeURIComponent(agentId)}`, {
      method: "DELETE"
    });
  },
  importRoster(agents) {
    return requestJson("/api/roster/import", {
      method: "POST",
      body: JSON.stringify({ agents })
    });
  },
  recommendCast(topic) {
    return requestJson("/api/casting/recommend", {
      method: "POST",
      body: JSON.stringify({ topic })
    });
  },
  createRoom(payload) {
    return requestJson("/api/rooms", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  getRoomDetail(roomId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`);
  },
  updateRoom(roomId, patch) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch)
    });
  },
  deleteRoom(roomId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "DELETE"
    });
  },
  addCastMember(roomId, payload) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/cast`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  removeCastMember(roomId, agentId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/cast/${encodeURIComponent(agentId)}`, { method: "DELETE" });
  },
  postMessage(roomId, content) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ content })
    });
  },
  nudgeAgent(roomId, agentId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/nudge`, {
      method: "POST",
      body: JSON.stringify({ agentId })
    });
  },
  stopRelay(roomId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/stop`, {
      method: "POST"
    });
  },
  continueRelay(roomId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/continue`, {
      method: "POST"
    });
  },
  recoverRelay(roomId, payload) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/recover`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  regenerateLast(roomId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/regenerate`, {
      method: "POST"
    });
  },
  checkRollbackImpact(roomId, messageId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/rollback-check`);
  },
  rollbackToMessage(roomId, messageId, payload) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}/rollback`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  compactRoom(roomId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/compact`, {
      method: "POST"
    });
  },
  forkRoom(roomId, payload) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/fork`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  createArtifact(roomId, payload) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/artifacts`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },
  updateArtifact(roomId, artifactId, payload) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  },
  deleteArtifact(roomId, artifactId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}`, { method: "DELETE" });
  },
  listSnapshots(roomId, artifactId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}/snapshots`);
  },
  restoreSnapshot(roomId, artifactId, snapshotId) {
    return requestJson(`/api/rooms/${encodeURIComponent(roomId)}/artifacts/${encodeURIComponent(artifactId)}/restore`, {
      method: "POST",
      body: JSON.stringify({ snapshotId })
    });
  }
};

// src/client/markdown.ts
function escapeHtml(raw) {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function formatInlineMarkdown(escapedLine, castNames) {
  const codePlaceholders = [];
  let working = escapedLine.replace(/`([^`]+)`/g, (_whole, codeInner) => {
    const token = `@@INLINECODE_${codePlaceholders.length}@@`;
    codePlaceholders.push(`<code>${codeInner}</code>`);
    return token;
  });
  working = working.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  working = working.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  working = working.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  working = working.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  const cjkOrGeneralNames = ["全体成员", "全体", "所有人", ...castNames].filter((name) => name.trim().length > 0 && name.trim().toLowerCase() !== "all").sort((left, right) => right.length - left.length).map((name) => escapeHtml(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const mentionBranches = [
    ...cjkOrGeneralNames.map((escaped) => `${escaped}(?![A-Za-z0-9_])`),
    "all(?![A-Za-z0-9_\\u4e00-\\u9fa5])"
  ];
  const mentionPattern = new RegExp(`(^|[^A-Za-z0-9_@])@(${mentionBranches.join("|")})`, "gi");
  working = working.replace(mentionPattern, '$1<span class="mention-chip">@$2</span>');
  working = working.replace(/@@INLINECODE_(\d+)@@/g, (_whole, indexText) => {
    const idx = Number(indexText);
    return codePlaceholders[idx] ?? "";
  });
  return working;
}
function splitMarkdownTableCells(rawRow) {
  let trimmed = rawRow.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, "|").trim());
}
function isTableSeparatorRow(rawLine) {
  const trimmed = rawLine.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) {
    return false;
  }
  const cells = splitMarkdownTableCells(trimmed);
  return cells.length >= 2 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}
function parseTableAlignments(rawLine) {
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
function buildCodeBlockHtml(lang, codeContent) {
  const cleanCode = escapeHtml(codeContent.replace(/\n$/, ""));
  const label = lang.trim();
  return [
    '<div class="code-block-wrap">',
    '  <div class="code-block-bar">',
    `    <span class="code-lang">${escapeHtml(label || "code")}</span>`,
    '    <button type="button" class="link-btn code-copy-btn" data-copy-code="true">\uD83D\uDCCB 复制</button>',
    "  </div>",
    `  <pre><code>${cleanCode}</code></pre>`,
    "</div>"
  ].join("");
}
function renderMarkdownHtml(markdown, castNames = []) {
  if (!markdown) {
    return "";
  }
  const normalized = markdown.replace(/\r\n/g, `
`);
  const codeBlocks = [];
  let withPlaceholders = normalized.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_whole, lang, codeContent) => {
    const placeholder = `@@CODEBLOCK_${codeBlocks.length}@@`;
    codeBlocks.push(buildCodeBlockHtml(lang, codeContent));
    return placeholder;
  });
  withPlaceholders = withPlaceholders.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*)$/, (_whole, lang, codeContent) => {
    const placeholder = `@@CODEBLOCK_${codeBlocks.length}@@`;
    codeBlocks.push(buildCodeBlockHtml(lang, codeContent));
    return placeholder;
  });
  withPlaceholders = withPlaceholders.replace(/<\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}[\s\S]*?<\/\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*(?:function_calls|calls|invoke)\s*>/gi, "").replace(/<\s*\/?\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}[^>]*>/gi, "");
  const lines = withPlaceholders.split(`
`);
  const htmlParts = [];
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
  for (let lineIdx = 0;lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx];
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
    if (trimmed.includes("|") && lineIdx + 1 < lines.length && isTableSeparatorRow(lines[lineIdx + 1])) {
      const headerCells = splitMarkdownTableCells(rawLine);
      const alignments = parseTableAlignments(lines[lineIdx + 1]);
      if (headerCells.length >= 2) {
        closeLists();
        const colCount = Math.max(headerCells.length, alignments.length);
        const theadRow = Array.from({ length: colCount }, (_, colIdx) => {
          const align = alignments[colIdx];
          const styleAttr = align ? ` style="text-align:${align};"` : "";
          const cellHtml = formatInlineMarkdown(escapeHtml(headerCells[colIdx] ?? ""), castNames);
          return `<th${styleAttr}>${cellHtml}</th>`;
        }).join("");
        const bodyRowsHtml = [];
        lineIdx += 2;
        while (lineIdx < lines.length) {
          const candidateLine = lines[lineIdx];
          const candidateTrimmed = candidateLine.trim();
          if (!candidateTrimmed || !candidateTrimmed.includes("|") || /^@@CODEBLOCK_\d+@@$/.test(candidateTrimmed) || /^(#{1,4})\s+/.test(candidateLine) || /^---+$/.test(candidateTrimmed)) {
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
        htmlParts.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${theadRow}</tr></thead><tbody>${bodyRowsHtml.join("")}</tbody></table></div>`);
        continue;
      }
    }
    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      closeLists();
      const level = headingMatch[1].length;
      const headingHtml = formatInlineMarkdown(escapeHtml(headingMatch[2]), castNames);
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
      htmlParts.push(`<blockquote>${formatInlineMarkdown(escapeHtml(quoteMatch[1]), castNames)}</blockquote>`);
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
      htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(unorderedMatch[1]), castNames)}</li>`);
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
      htmlParts.push(`<li>${formatInlineMarkdown(escapeHtml(orderedMatch[1]), castNames)}</li>`);
      continue;
    }
    closeLists();
    htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(rawLine), castNames)}</p>`);
  }
  closeLists();
  return htmlParts.join(`
`);
}
function renderLineDiffHtml(previousContent, currentContent) {
  const oldLines = previousContent.replace(/\r\n/g, `
`).split(`
`);
  const newLines = currentContent.replace(/\r\n/g, `
`).split(`
`);
  const rowCount = oldLines.length;
  const colCount = newLines.length;
  if (rowCount * colCount > 250000) {
    return `<div class="diff-box"><div class="diff-line">文档篇幅较长，已直接展示最新版本长度：${currentContent.length} 字符（旧版 ${previousContent.length} 字符）</div></div>`;
  }
  const matrix = Array.from({ length: rowCount + 1 }, () => new Array(colCount + 1).fill(0));
  for (let oldIdx = rowCount - 1;oldIdx >= 0; oldIdx -= 1) {
    for (let newIdx = colCount - 1;newIdx >= 0; newIdx -= 1) {
      if (oldLines[oldIdx] === newLines[newIdx]) {
        matrix[oldIdx][newIdx] = 1 + matrix[oldIdx + 1][newIdx + 1];
      } else {
        matrix[oldIdx][newIdx] = Math.max(matrix[oldIdx + 1][newIdx], matrix[oldIdx][newIdx + 1]);
      }
    }
  }
  const diffRows = [];
  let oldCursor = 0;
  let newCursor = 0;
  while (oldCursor < rowCount && newCursor < colCount) {
    if (oldLines[oldCursor] === newLines[newCursor]) {
      diffRows.push(`<div class="diff-line">  ${escapeHtml(oldLines[oldCursor])}</div>`);
      oldCursor += 1;
      newCursor += 1;
    } else if (matrix[oldCursor + 1][newCursor] >= matrix[oldCursor][newCursor + 1]) {
      diffRows.push(`<div class="diff-line removed">- ${escapeHtml(oldLines[oldCursor])}</div>`);
      oldCursor += 1;
    } else {
      diffRows.push(`<div class="diff-line added">+ ${escapeHtml(newLines[newCursor])}</div>`);
      newCursor += 1;
    }
  }
  while (oldCursor < rowCount) {
    diffRows.push(`<div class="diff-line removed">- ${escapeHtml(oldLines[oldCursor])}</div>`);
    oldCursor += 1;
  }
  while (newCursor < colCount) {
    diffRows.push(`<div class="diff-line added">+ ${escapeHtml(newLines[newCursor])}</div>`);
    newCursor += 1;
  }
  return `<div class="diff-box">${diffRows.join("")}</div>`;
}

// src/client/main.ts
var state = {
  settings: null,
  providers: [],
  roster: [],
  rooms: [],
  roomSearchQuery: "",
  activeRoomId: null,
  messages: [],
  artifacts: [],
  stageSummary: null,
  unreadByRoom: new Map,
  sseConnected: true,
  composerAttachments: [],
  rightCollapsed: false,
  drawerTab: "artifacts",
  activeArtifactId: null,
  docMode: "preview",
  docDraftTitle: "",
  docDraftContent: "",
  docDraftSummary: "",
  snapshots: [],
  selectedDiffSnapshotId: null,
  swapModelOpen: false,
  swapProviderId: "",
  swapModelName: "",
  swapPersist: false,
  mentionMenuOpen: false,
  mentionQuery: "",
  mentionTriggerIndex: -1,
  mentionSelectedIndex: 0,
  modal: { kind: "none" }
};
var workbenchRoot;
var leftSidebarEl;
var roomHeaderEl;
var summaryBannerEl;
var timelineEl;
var scrollBottomBtnEl;
var relayBarEl;
var composerWrapEl;
var composerAttachmentsEl;
var quickMentionsEl;
var mentionMenuEl;
var composerInputEl;
var attachFileBtnEl;
var attachFileInputEl;
var sendBtnEl;
var rightDrawerEl;
var modalRootEl;
var pendingDeltaMessageIds = new Set;
var deltaFlushRafId = null;
var isTimelinePinnedToBottom = true;
var isProgrammaticScroll = false;
var lastTimelineScrollTop = 0;
var lastTimelineTouchY = null;
var SCENARIO_TEMPLATES = [
  {
    key: "council_arch",
    badge: "\uD83C\uDFDB️ 技术选型 · 议会盲答",
    title: "核心技术架构选型合议",
    topic: "我们要构建一套支持多端实时协作与离线编辑的知识库系统，需要在本地优先同步引擎与传统中心化读写架构之间做出首期技术选型，请综合评估复杂度、演进风险与成本。",
    discussionMode: "council",
    maxRelayTurns: 6,
    preferredNames: ["林岚", "周澈", "陆锋", "顾言", "沈知"],
    initialMessage: "请各自在互不参考他人意见的前提下，独立给出首期架构选型主张、最大隐性风险及止损指标，最后由主笔横向比对产出决策矩阵并写入共享文档。"
  },
  {
    key: "debate_mvp",
    badge: "⚔️ 产品 MVP · 红蓝挑刺",
    title: "AI 产品冷启动红蓝压力测试",
    topic: "计划面向独立开发者推出一款自动化代码审查与上线前风控订阅工具，定位于月付 SaaS，需要验证真实付费意愿、同质化壁垒与误报信任危机。",
    discussionMode: "debate",
    maxRelayTurns: 6,
    preferredNames: ["林岚", "陆锋", "顾言", "苏禾", "沈知"],
    initialMessage: "请围绕“该方向能否跑通高留存 MVP”展开正反交锋，专门刺破盲目乐观假设，最后把核心防线与验证指标沉淀到共享文档。"
  },
  {
    key: "free_design",
    badge: "\uD83D\uDCD0 系统设计 · 协同写文档",
    title: "高可靠任务编排系统设计",
    topic: "设计一套支持失败暂停恢复、幂等重试与人工接管的异步长任务调度服务，需明确状态机边界、数据表结构与异常降级策略。",
    discussionMode: "free",
    maxRelayTurns: 6,
    preferredNames: ["周澈", "陆锋", "苏禾", "沈知"],
    initialMessage: "请先从架构边界切入拆解核心状态机，再由红队挑刺并发与重入死角，并协同创建一份《系统设计规范》共享文档。"
  },
  {
    key: "round_research",
    badge: "\uD83D\uDD04 方向破局 · 全员轮询",
    title: "新业务切入点全员头脑风暴",
    topic: "团队希望在本地优先效率工具赛道寻找一个研发周期不超过 4 周的差异化切入点，兼顾口碑传播与商业化自给自足。",
    discussionMode: "round_robin",
    maxRelayTurns: 6,
    preferredNames: ["林岚", "陈默", "苏禾", "顾言", "沈知"],
    initialMessage: "@全体 请依次从你们各自的专业视角给出最看好的一个具体切入场景及一条硬性取舍原则。"
  }
];
async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "true");
    helper.style.position = "fixed";
    helper.style.top = "-9999px";
    helper.style.left = "-9999px";
    document.body.appendChild(helper);
    helper.select();
    const copied = document.execCommand("copy");
    helper.remove();
    return copied;
  } catch {
    return false;
  }
}
function resizeComposerInput() {
  if (!composerInputEl) {
    return;
  }
  composerInputEl.style.height = "auto";
  const targetHeight = Math.min(180, Math.max(62, composerInputEl.scrollHeight));
  composerInputEl.style.height = `${targetHeight}px`;
}
function updateScrollBottomButton() {
  if (!timelineEl || !scrollBottomBtnEl) {
    return;
  }
  const distance = timelineEl.scrollHeight - timelineEl.scrollTop - timelineEl.clientHeight;
  const shouldShow = distance > 180 || !isTimelinePinnedToBottom && distance > 64;
  scrollBottomBtnEl.style.display = shouldShow ? "inline-flex" : "none";
}
function getActiveRoom() {
  if (!state.activeRoomId) {
    return null;
  }
  return state.rooms.find((room) => room.id === state.activeRoomId) ?? null;
}
function getCastNames() {
  return (getActiveRoom()?.cast ?? []).map((member) => member.name);
}
function notifyToast(text, isError = false) {
  const banner = document.createElement("div");
  banner.style.position = "fixed";
  banner.style.bottom = "20px";
  banner.style.right = "20px";
  banner.style.zIndex = "200";
  banner.style.padding = "10px 16px";
  banner.style.borderRadius = "8px";
  banner.style.fontSize = "13px";
  banner.style.fontWeight = "600";
  banner.style.boxShadow = "0 8px 24px rgba(15,23,42,0.18)";
  banner.style.background = isError ? "#dc2626" : "#0f172a";
  banner.style.color = "#ffffff";
  banner.textContent = text;
  document.body.appendChild(banner);
  setTimeout(() => banner.remove(), 3200);
}
function inferCodeLangFromFilename(filename) {
  const ext = (filename.split(".").pop() ?? "").toLowerCase();
  const map = {
    ts: "ts",
    tsx: "tsx",
    js: "js",
    jsx: "jsx",
    py: "python",
    go: "go",
    rs: "rust",
    java: "java",
    sql: "sql",
    json: "json",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    sh: "bash",
    css: "css",
    html: "html",
    xml: "xml",
    csv: "csv",
    md: "markdown",
    markdown: "markdown",
    log: "text",
    txt: "text"
  };
  return map[ext] ?? "text";
}
function renderComposerAttachments() {
  if (!composerAttachmentsEl) {
    return;
  }
  if (state.composerAttachments.length === 0) {
    composerAttachmentsEl.style.display = "none";
    composerAttachmentsEl.innerHTML = "";
    return;
  }
  composerAttachmentsEl.style.display = "flex";
  composerAttachmentsEl.innerHTML = state.composerAttachments.map((att) => {
    const sizeLabel = att.originalLength >= 1000 ? `${(att.originalLength / 1000).toFixed(1)}k 字` : `${att.originalLength} 字`;
    return `
        <span class="composer-attachment-chip" title="${escapeHtml(att.name)}">
          <span>\uD83D\uDCCE ${escapeHtml(att.name)} (${sizeLabel}${att.truncated ? " · 已截断" : ""})</span>
          <button type="button" data-remove-att="${escapeHtml(att.id)}" title="移除此附件">✕</button>
        </span>
      `;
  }).join("");
  composerAttachmentsEl.querySelectorAll("[data-remove-att]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.composerAttachments = state.composerAttachments.filter((item) => item.id !== btn.dataset.removeAtt);
      renderComposerAttachments();
    });
  });
}
async function ingestAttachedFiles(files) {
  const MAX_SINGLE_FILE_CHARS = 20000;
  const MAX_ATTACHMENTS = 5;
  const list = Array.from(files);
  for (const file of list) {
    if (state.composerAttachments.length >= MAX_ATTACHMENTS) {
      notifyToast(`单条消息最多附加 ${MAX_ATTACHMENTS} 个文件`, true);
      break;
    }
    if (file.size > 2 * 1024 * 1024) {
      notifyToast(`文件「${file.name}」超过 2MB，建议裁剪或导入为共享文档`, true);
      continue;
    }
    try {
      const rawText = await file.text();
      if (rawText.includes("\x00")) {
        notifyToast(`暂不支持二进制文件「${file.name}」，请附加代码、日志、配置或文档文本`, true);
        continue;
      }
      const trimmed = rawText.replace(/\r\n/g, `
`).trim();
      if (!trimmed) {
        notifyToast(`文件「${file.name}」内容为空`, true);
        continue;
      }
      const truncated = trimmed.length > MAX_SINGLE_FILE_CHARS;
      state.composerAttachments.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        lang: inferCodeLangFromFilename(file.name),
        content: truncated ? trimmed.slice(0, MAX_SINGLE_FILE_CHARS) : trimmed,
        truncated,
        originalLength: trimmed.length
      });
    } catch {
      notifyToast(`读取文件「${file.name}」失败`, true);
    }
  }
  renderComposerAttachments();
  composerInputEl?.focus();
}
function mountSkeleton() {
  const appContainer = document.getElementById("app");
  appContainer.innerHTML = `
    <div class="workbench" id="workbench-grid">
      <aside class="left-sidebar" id="left-sidebar"></aside>
      <main class="center-stage">
        <header class="room-header" id="room-header"></header>
        <div id="summary-banner-slot"></div>
        <section class="timeline" id="timeline"></section>
        <button id="scroll-bottom-btn" class="scroll-bottom-btn" style="display:none;" title="回到最新讨论位置">⬇️ 回到底部</button>
        <div id="relay-bar-slot"></div>
        <footer class="composer-wrap" id="composer-wrap">
          <div class="mention-menu" id="mention-menu" style="display:none;"></div>
          <div class="quick-mentions" id="quick-mentions"></div>
          <div class="composer-attachments" id="composer-attachments" style="display:none;"></div>
          <div class="composer-row">
            <input
              type="file"
              id="composer-file-input"
              multiple
              accept=".md,.markdown,.txt,.json,.csv,.log,.ts,.tsx,.js,.jsx,.py,.go,.rs,.java,.sql,.yaml,.yml,.toml,.html,.css,.sh,.xml,.c,.cpp,.h"
              style="display:none;"
            />
            <button
              type="button"
              id="attach-file-btn"
              class="btn"
              style="height:42px;padding:0 11px;"
              title="附加本地代码、日志、配置或文档供全体角色审阅（支持拖拽文件到输入框）"
            >\uD83D\uDCCE 附件</button>
            <textarea
              id="composer-input"
              class="composer-input"
              placeholder="输入想法或问题，输入 @ 点名特定角色或 @全体，支持拖拽附加代码/日志/文档（Enter 发送，Shift+Enter 换行）"
            ></textarea>
            <button id="send-btn" class="btn btn-primary" style="height:42px;padding:0 18px;">发送</button>
          </div>
        </footer>
      </main>
      <aside class="right-drawer" id="right-drawer"></aside>
    </div>
    <div id="modal-root"></div>
  `;
  workbenchRoot = document.getElementById("workbench-grid");
  leftSidebarEl = document.getElementById("left-sidebar");
  roomHeaderEl = document.getElementById("room-header");
  summaryBannerEl = document.getElementById("summary-banner-slot");
  timelineEl = document.getElementById("timeline");
  scrollBottomBtnEl = document.getElementById("scroll-bottom-btn");
  relayBarEl = document.getElementById("relay-bar-slot");
  composerWrapEl = document.getElementById("composer-wrap");
  composerAttachmentsEl = document.getElementById("composer-attachments");
  quickMentionsEl = document.getElementById("quick-mentions");
  mentionMenuEl = document.getElementById("mention-menu");
  composerInputEl = document.getElementById("composer-input");
  attachFileBtnEl = document.getElementById("attach-file-btn");
  attachFileInputEl = document.getElementById("composer-file-input");
  sendBtnEl = document.getElementById("send-btn");
  rightDrawerEl = document.getElementById("right-drawer");
  modalRootEl = document.getElementById("modal-root");
  composerInputEl.addEventListener("input", handleComposerInput);
  composerInputEl.addEventListener("keydown", handleComposerKeydown);
  attachFileBtnEl.addEventListener("click", () => {
    if (getActiveRoom()) {
      attachFileInputEl.click();
    }
  });
  attachFileInputEl.addEventListener("change", () => {
    if (attachFileInputEl.files && attachFileInputEl.files.length > 0) {
      ingestAttachedFiles(attachFileInputEl.files);
      attachFileInputEl.value = "";
    }
  });
  composerWrapEl.addEventListener("dragover", (event) => {
    if (!getActiveRoom() || !event.dataTransfer?.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    composerWrapEl.classList.add("drag-over");
  });
  composerWrapEl.addEventListener("dragleave", (event) => {
    if (event.relatedTarget && composerWrapEl.contains(event.relatedTarget)) {
      return;
    }
    composerWrapEl.classList.remove("drag-over");
  });
  composerWrapEl.addEventListener("drop", (event) => {
    composerWrapEl.classList.remove("drag-over");
    if (!getActiveRoom() || !event.dataTransfer?.files.length) {
      return;
    }
    event.preventDefault();
    ingestAttachedFiles(event.dataTransfer.files);
  });
  sendBtnEl.addEventListener("click", () => {
    submitHostMessage();
  });
  timelineEl.addEventListener("wheel", (event) => {
    if (event.deltaY < 0) {
      isTimelinePinnedToBottom = false;
      updateScrollBottomButton();
    }
  }, { passive: true });
  timelineEl.addEventListener("touchstart", (event) => {
    lastTimelineTouchY = event.touches[0]?.clientY ?? null;
  }, { passive: true });
  timelineEl.addEventListener("touchmove", (event) => {
    const currentY = event.touches[0]?.clientY ?? null;
    if (currentY !== null && lastTimelineTouchY !== null && currentY - lastTimelineTouchY > 4) {
      isTimelinePinnedToBottom = false;
      updateScrollBottomButton();
    }
    lastTimelineTouchY = currentY;
  }, { passive: true });
  timelineEl.addEventListener("scroll", () => {
    if (!isProgrammaticScroll) {
      const distance = timelineEl.scrollHeight - timelineEl.scrollTop - timelineEl.clientHeight;
      if (timelineEl.scrollTop < lastTimelineScrollTop - 2) {
        isTimelinePinnedToBottom = false;
      } else if (distance <= 24) {
        isTimelinePinnedToBottom = true;
      }
    }
    lastTimelineScrollTop = timelineEl.scrollTop;
    updateScrollBottomButton();
  });
  scrollBottomBtnEl.addEventListener("click", () => {
    scrollToTimelineBottom(true);
  });
  let backdropMouseDownTarget = null;
  modalRootEl.addEventListener("mousedown", (event) => {
    backdropMouseDownTarget = event.target;
  });
  modalRootEl.addEventListener("click", (event) => {
    const target = event.target;
    if (target && target.classList.contains("modal-backdrop") && backdropMouseDownTarget === target && state.modal.kind !== "none") {
      closeModal();
    }
    backdropMouseDownTarget = null;
  });
  document.addEventListener("click", (event) => {
    const target = event.target;
    const copyCodeBtn = target?.closest("[data-copy-code]");
    if (!copyCodeBtn) {
      return;
    }
    const codeEl = copyCodeBtn.closest(".code-block-wrap")?.querySelector("pre code");
    if (!codeEl) {
      return;
    }
    copyTextToClipboard(codeEl.textContent ?? "").then((ok) => {
      if (ok) {
        const prev = copyCodeBtn.textContent;
        copyCodeBtn.textContent = "✅ 已复制";
        setTimeout(() => {
          copyCodeBtn.textContent = prev;
        }, 1400);
      } else {
        notifyToast("复制失败，请手动选中复制", true);
      }
    });
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.isComposing && state.modal.kind !== "none") {
      event.preventDefault();
      closeModal();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && state.modal.kind === "none" && state.drawerTab === "artifacts" && state.docMode === "edit" && state.activeArtifactId) {
      const saveBtn = rightDrawerEl.querySelector("#btn-save-doc-edit");
      if (saveBtn) {
        event.preventDefault();
        saveBtn.click();
      }
    }
  });
}
async function selectRoom(roomId) {
  state.activeRoomId = roomId;
  state.unreadByRoom.delete(roomId);
  state.swapModelOpen = false;
  closeMentionMenu();
  renderLeftSidebar();
  try {
    const detail = await apiClient.getRoomDetail(roomId);
    const idx = state.rooms.findIndex((room) => room.id === roomId);
    if (idx >= 0) {
      state.rooms[idx] = detail.room;
    } else {
      state.rooms.unshift(detail.room);
    }
    state.messages = detail.messages;
    state.artifacts = detail.artifacts;
    state.stageSummary = detail.stageSummary;
    if (!state.activeArtifactId || !state.artifacts.some((doc) => doc.id === state.activeArtifactId)) {
      state.activeArtifactId = state.artifacts[0]?.id ?? null;
      state.docMode = "preview";
    }
    syncDocEditorDraftFromActive();
    renderRoomStage();
    scrollToTimelineBottom(true);
  } catch (error) {
    notifyToast(error instanceof Error ? error.message : String(error), true);
  }
}
function syncDocEditorDraftFromActive() {
  const activeDoc = state.artifacts.find((doc) => doc.id === state.activeArtifactId);
  if (activeDoc) {
    state.docDraftTitle = activeDoc.title;
    state.docDraftContent = activeDoc.content;
    state.docDraftSummary = "";
  }
}
function scrollToTimelineBottom(force = false) {
  if (!timelineEl) {
    return;
  }
  if (force) {
    isTimelinePinnedToBottom = true;
  }
  if (isTimelinePinnedToBottom) {
    isProgrammaticScroll = true;
    timelineEl.scrollTop = timelineEl.scrollHeight;
    lastTimelineScrollTop = timelineEl.scrollTop;
    window.requestAnimationFrame(() => {
      isProgrammaticScroll = false;
      updateScrollBottomButton();
    });
  } else {
    updateScrollBottomButton();
  }
}
function renderRoomStage() {
  workbenchRoot.classList.toggle("right-collapsed", state.rightCollapsed);
  renderLeftSidebar();
  renderRoomHeader();
  renderSummaryBanner();
  renderTimeline();
  renderRelayBar();
  renderQuickMentions();
  renderComposerAttachments();
  renderRightDrawer();
  const hasRoom = Boolean(getActiveRoom());
  composerInputEl.disabled = !hasRoom;
  attachFileBtnEl.disabled = !hasRoom;
  sendBtnEl.disabled = !hasRoom;
}
function buildFilteredRoomItemsHtml() {
  if (state.rooms.length === 0) {
    return `<div style="padding:24px 12px;text-align:center;color:var(--text-muted);font-size:13px;">暂无圆桌群聊<br/>点击上方按钮智能组局开聊</div>`;
  }
  const kw = state.roomSearchQuery.trim().toLowerCase();
  const filtered = kw ? state.rooms.filter((room) => room.title.toLowerCase().includes(kw) || room.topic.toLowerCase().includes(kw) || (room.lastMessagePreview ?? "").toLowerCase().includes(kw)) : state.rooms;
  if (filtered.length === 0) {
    return `<div style="padding:20px 12px;text-align:center;color:var(--text-muted);font-size:12.5px;">未找到匹配的群聊</div>`;
  }
  return filtered.map((room) => {
    const isActive = room.id === state.activeRoomId;
    const unread = state.unreadByRoom.get(room.id) ?? 0;
    let badgeHtml = "";
    if (room.relayStatus === "running") {
      badgeHtml = `<span class="status-dot running">● 接力中</span>`;
    } else if (room.relayStatus === "paused_error") {
      badgeHtml = `<span class="status-dot error">! 异常</span>`;
    } else if (room.relayStatus === "paused_limit") {
      badgeHtml = `<span class="status-dot paused">⏸ 待续</span>`;
    } else if (unread > 0) {
      badgeHtml = `<span class="unread-pill">${unread}</span>`;
    }
    const avatars = room.cast.slice(0, 6).map((member) => `<span title="${escapeHtml(member.name)}">${escapeHtml(member.avatar)}</span>`).join("");
    return `
        <div class="room-card ${isActive ? "active" : ""}" data-select-room="${escapeHtml(room.id)}">
          <div class="room-card-top">
            <span class="room-card-title">${escapeHtml(room.title)}</span>
            ${badgeHtml}
          </div>
          <div class="room-card-preview">${escapeHtml(room.lastMessagePreview || room.topic)}</div>
          <div class="room-card-meta">
            <div class="avatar-stack">${avatars}</div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span>\uD83D\uDCC4 ${room.artifactCount}</span>
              <button class="link-btn" data-delete-room="${escapeHtml(room.id)}" title="删除群聊">删除</button>
            </div>
          </div>
        </div>
      `;
  }).join("");
}
function bindRoomListCardEvents(container) {
  container.querySelectorAll("[data-select-room]").forEach((card) => {
    card.addEventListener("click", (event) => {
      const target = event.target;
      if (target.closest("[data-delete-room]")) {
        return;
      }
      const roomId = card.dataset.selectRoom;
      selectRoom(roomId);
    });
  });
  container.querySelectorAll("[data-delete-room]").forEach((delBtn) => {
    delBtn.addEventListener("click", async (event) => {
      event.stopPropagation();
      const roomId = delBtn.dataset.deleteRoom;
      if (!confirm("确定要删除该圆桌群聊及其共享文档吗？")) {
        return;
      }
      const res = await apiClient.deleteRoom(roomId);
      state.rooms = res.rooms;
      if (state.activeRoomId === roomId) {
        state.activeRoomId = state.rooms[0]?.id ?? null;
        if (state.activeRoomId) {
          await selectRoom(state.activeRoomId);
        } else {
          state.messages = [];
          state.artifacts = [];
          state.stageSummary = null;
          renderRoomStage();
        }
      } else {
        renderLeftSidebar();
      }
    });
  });
}
function renderLeftSidebar() {
  const showSearch = state.rooms.length >= 2 || state.roomSearchQuery.trim().length > 0;
  const searchBarHtml = showSearch ? `<input id="room-search-input" class="room-search-input" value="${escapeHtml(state.roomSearchQuery)}" placeholder="\uD83D\uDD0D 搜索群聊标题或议题…" />` : "";
  leftSidebarEl.innerHTML = `
    <div class="brand-bar">
      <div class="brand-title-row">
        <div class="brand-logo">\uD83E\uDE91 Roundtable · 圆桌</div>
        <button class="btn btn-sm" id="btn-open-guide" title="查看快速入门指南与控场技巧">\uD83D\uDCD6 指南</button>
      </div>
      <button class="btn btn-primary" id="btn-open-new-room" style="width:100%;">＋ 新建群聊（智能组局）</button>
      ${searchBarHtml}
    </div>
    <div class="room-list" id="room-list-box">${buildFilteredRoomItemsHtml()}</div>
    <div class="sidebar-footer">
      <button class="btn btn-sm" id="btn-open-roster" style="flex:1;">\uD83C\uDFAD 角色库 (${state.roster.length})</button>
      <button class="btn btn-sm" id="btn-open-settings" style="flex:1;">⚙️ 模型与设置</button>
    </div>
  `;
  leftSidebarEl.querySelector("#btn-open-new-room")?.addEventListener("click", () => {
    openNewRoomModal();
  });
  leftSidebarEl.querySelector("#btn-open-guide")?.addEventListener("click", () => {
    state.modal = { kind: "guide" };
    renderModal();
  });
  leftSidebarEl.querySelector("#btn-open-roster")?.addEventListener("click", () => {
    state.modal = { kind: "roster", editingAgent: null };
    renderModal();
  });
  leftSidebarEl.querySelector("#btn-open-settings")?.addEventListener("click", () => {
    state.modal = { kind: "settings", editingProvider: null };
    renderModal();
  });
  const roomListBox = leftSidebarEl.querySelector("#room-list-box");
  if (roomListBox) {
    bindRoomListCardEvents(roomListBox);
  }
  leftSidebarEl.querySelector("#room-search-input")?.addEventListener("input", (event) => {
    state.roomSearchQuery = event.target.value;
    const listContainer = leftSidebarEl.querySelector("#room-list-box");
    if (listContainer) {
      listContainer.innerHTML = buildFilteredRoomItemsHtml();
      bindRoomListCardEvents(listContainer);
    }
  });
}
function renderRoomHeader() {
  const room = getActiveRoom();
  if (!room) {
    roomHeaderEl.innerHTML = `
      <div class="room-header-info">
        <div class="room-header-title">欢迎来到 Roundtable 圆桌协作空间</div>
        <div class="room-header-topic">让多个独立视角的 AI 角色在同一群聊中自由交锋、互相 @ 点名、协同沉淀共享文档</div>
      </div>
    `;
    return;
  }
  const totalTokens = state.messages.reduce((sum, msg) => sum + (msg.meta?.tokenCount ?? 0), 0);
  const tokenSummaryBadge = totalTokens > 0 ? `<span class="msg-badge" title="当前群聊累计输出估算 Token">∑ ~${totalTokens >= 1000 ? `${(totalTokens / 1000).toFixed(1)}k` : totalTokens} tok</span>` : "";
  roomHeaderEl.innerHTML = `
    <div class="room-header-info">
      <div class="room-header-title">
        <span>${escapeHtml(room.title)}</span>
        <select id="room-mode-select" class="mode-select" title="切换群聊讨论与控场协议">
          <option value="free" ${room.discussionMode === "free" ? "selected" : ""}>\uD83D\uDCAC 自由交锋</option>
          <option value="council" ${room.discussionMode === "council" ? "selected" : ""}>\uD83C\uDFDB️ 议会盲答</option>
          <option value="debate" ${room.discussionMode === "debate" ? "selected" : ""}>⚔️ 红蓝辩论</option>
          <option value="round_robin" ${room.discussionMode === "round_robin" ? "selected" : ""}>\uD83D\uDD04 全员轮询</option>
        </select>
        <span class="msg-badge" id="badge-edit-room" style="cursor:pointer;" title="点击调整单轮自动发言上限或群聊议题">单轮上限 ${room.maxRelayTurns} 条 ✎</span>
        ${tokenSummaryBadge}
        ${!state.sseConnected ? `<span class="sse-offline-pill" title="实时流断开，正在自动重连并同步最新消息">⚡ 重连同步中…</span>` : ""}
      </div>
      <div class="room-header-topic" title="${escapeHtml(room.topic)}">议题：${escapeHtml(room.topic)}</div>
    </div>
    <div class="room-header-actions">
      <button class="btn btn-sm" id="btn-edit-room" title="修改群聊标题、议题背景与接力上限">✏️ 编辑议题</button>
      <button class="btn btn-sm" id="btn-compact-summary" title="提炼早期对话为阶段摘要">\uD83D\uDCE6 阶段总结</button>
      <a class="btn btn-sm" href="/api/rooms/${encodeURIComponent(room.id)}/export" target="_blank" style="text-decoration:none;">⬇️ 导出纪要</a>
      <button class="btn btn-sm" id="btn-toggle-drawer">${state.rightCollapsed ? "展开右栏 ◀" : "收起右栏 ▶"}</button>
    </div>
  `;
  const openEditRoom = () => {
    state.modal = {
      kind: "edit_room",
      roomId: room.id,
      title: room.title,
      topic: room.topic,
      discussionMode: room.discussionMode,
      maxRelayTurns: room.maxRelayTurns
    };
    renderModal();
  };
  roomHeaderEl.querySelector("#btn-edit-room")?.addEventListener("click", openEditRoom);
  roomHeaderEl.querySelector("#badge-edit-room")?.addEventListener("click", openEditRoom);
  roomHeaderEl.querySelector("#room-mode-select")?.addEventListener("change", async (event) => {
    const nextMode = event.target.value;
    try {
      const res = await apiClient.updateRoom(room.id, { discussionMode: nextMode });
      const idx = state.rooms.findIndex((item) => item.id === room.id);
      if (idx >= 0) {
        state.rooms[idx] = res.room;
      }
      const modeTips = {
        free: "已切换至「自由交锋」：调度器仅唤醒有增量观点的角色",
        council: "已切换至「议会盲答」：各角色先互不可见独立作答，再由主笔横向合议收敛",
        debate: "已切换至「红蓝辩论」：强化正反假设质询与反例压力测试",
        round_robin: "已切换至「全员轮询」：按在场阵容顺序依次表态一轮"
      };
      notifyToast(modeTips[nextMode]);
    } catch (error) {
      notifyToast(error instanceof Error ? error.message : String(error), true);
    }
  });
  roomHeaderEl.querySelector("#btn-toggle-drawer")?.addEventListener("click", () => {
    state.rightCollapsed = !state.rightCollapsed;
    workbenchRoot.classList.toggle("right-collapsed", state.rightCollapsed);
    renderRoomHeader();
  });
  roomHeaderEl.querySelector("#btn-compact-summary")?.addEventListener("click", async () => {
    try {
      const res = await apiClient.compactRoom(room.id);
      state.stageSummary = res.stageSummary;
      renderSummaryBanner();
      notifyToast(res.stageSummary ? "已更新阶段摘要" : "当前消息条数较少，暂无需压缩归档");
    } catch (error) {
      notifyToast(error instanceof Error ? error.message : String(error), true);
    }
  });
}
function renderSummaryBanner() {
  if (!state.stageSummary || !getActiveRoom()) {
    summaryBannerEl.innerHTML = "";
    return;
  }
  summaryBannerEl.innerHTML = `
    <div class="summary-banner">
      <details>
        <summary>\uD83D\uDCCC 已启用阶段摘要（覆盖前 #1 ~ #${state.stageSummary.upToSeq} 条消息，前端保留完整历史）</summary>
        <div class="summary-banner-body">${escapeHtml(state.stageSummary.summaryText)}</div>
      </details>
    </div>
  `;
}
function buildSingleMessageInnerHtml(msg, isLastAgentMessage) {
  const castNames = getCastNames();
  if (msg.senderType === "artifact_notice") {
    const firstChange = msg.artifactChanges[0];
    const jumpAttr = firstChange ? `data-jump-artifact="${escapeHtml(firstChange.artifactId)}"` : "";
    return `
      <div class="msg-notice" data-msg-id="${escapeHtml(msg.id)}">
        <span>\uD83D\uDCDD ${escapeHtml(msg.content)}</span>
        ${firstChange ? `<button class="link-btn" ${jumpAttr}>查看文档 →</button>` : ""}
      </div>
    `;
  }
  const isHost = msg.senderType === "host";
  const reasoningHtml = msg.reasoning.trim() ? `
      <details class="fold-drawer" data-fold-kind="reasoning">
        <summary>\uD83D\uDCAD 内部思考链</summary>
        <div class="fold-drawer-body">${escapeHtml(msg.reasoning)}</div>
      </details>
    ` : "";
  const citationsHtml = msg.citations.length > 0 ? `
      <details class="fold-drawer" data-fold-kind="citations">
        <summary>\uD83C\uDF10 联网查证来源 (${msg.citations.length})</summary>
        <div class="fold-drawer-body">
          ${msg.citations.map((cite) => `<div>• <a href="${escapeHtml(cite.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cite.title)}</a>${cite.query ? ` <span>(检索词: ${escapeHtml(cite.query)})</span>` : ""}</div>`).join("")}
        </div>
      </details>
    ` : "";
  const artifactPillsHtml = msg.artifactChanges.map((change) => {
    const verb = change.action === "created" ? "创建了" : change.action === "patched" ? "局部修订了" : "重写了";
    return `
        <div class="artifact-change-pill">
          <span>\uD83D\uDCDD ${verb}共享文档 <strong>《${escapeHtml(change.artifactTitle)}》</strong> (v${change.version} · ${escapeHtml(change.summary)})</span>
          <button class="btn btn-sm" data-jump-artifact="${escapeHtml(change.artifactId)}">打开文档</button>
        </div>
      `;
  }).join("");
  const statusTag = msg.status === "interrupted" ? `<span class="msg-badge" style="color:var(--warning);">已中断</span>` : "";
  const phaseTag = msg.meta?.phaseTag;
  const phaseBadgeHtml = phaseTag ? `<span class="msg-badge phase-badge ${phaseTag === "独立盲答" ? "blind" : phaseTag === "合议裁定" || phaseTag === "辩论收敛" ? "synthesis" : phaseTag === "正方建构" ? "debate-pro" : phaseTag === "反方质询" ? "debate-con" : "debate"}">${phaseTag === "独立盲答" ? "\uD83D\uDE48 独立盲答" : phaseTag === "合议裁定" ? "⚖️ 合议裁定" : phaseTag === "辩论收敛" ? "⚖️ 辩论收敛" : phaseTag === "正方建构" ? "\uD83D\uDFE6 正方建构" : phaseTag === "反方质询" ? "\uD83D\uDFE5 反方质询" : phaseTag === "红蓝交锋" ? "⚔️ 红蓝交锋" : escapeHtml(phaseTag)}</span>` : "";
  const telemetryBadgeHtml = !isHost && (msg.meta?.latencyMs || msg.meta?.tokenCount) ? `<span class="msg-badge telemetry-badge">${msg.meta.latencyMs ? `⏱ ${(msg.meta.latencyMs / 1000).toFixed(1)}s` : ""}${msg.meta.latencyMs && msg.meta.tokenCount ? " · " : ""}${msg.meta.tokenCount ? `~${msg.meta.tokenCount} tok` : ""}</span>` : "";
  const bodyHtml = renderMarkdownHtml(msg.content || (msg.status === "streaming" ? "思考中…" : ""), castNames);
  const actionBtns = [];
  if (msg.status !== "streaming" && msg.content.trim().length > 0) {
    actionBtns.push(`<button class="link-btn" data-quote-msg="${escapeHtml(msg.id)}">\uD83D\uDCAC 引用追问</button>`, `<button class="link-btn" data-copy-msg="${escapeHtml(msg.id)}">\uD83D\uDCCB 复制</button>`);
  }
  if (isHost) {
    actionBtns.push(`<button class="link-btn" data-edit-msg="${escapeHtml(msg.id)}">✏️ 编辑并重发</button>`);
  }
  if (isLastAgentMessage && msg.status !== "streaming") {
    actionBtns.push(`<button class="link-btn" data-regen-last="true">\uD83D\uDD04 重新生成</button>`);
  }
  if (msg.status !== "streaming") {
    actionBtns.push(`<button class="link-btn" data-fork-msg="${escapeHtml(msg.id)}" title="保留当前群聊不变，基于此节点派生平行分支探索另一路径">\uD83C\uDF3F 分支探索</button>`, `<button class="link-btn" data-truncate-msg="${escapeHtml(msg.id)}">⏪ 回退至此节点前</button>`);
  }
  return `
    <div class="msg-row ${isHost ? "host" : "agent"}" data-msg-id="${escapeHtml(msg.id)}">
      <div class="msg-avatar" style="background:${escapeHtml(msg.senderColor)};">${escapeHtml(msg.senderAvatar)}</div>
      <div class="msg-main">
        <div class="msg-meta">
          <span class="msg-sender">${escapeHtml(msg.senderName)}</span>
          ${msg.modelLabel ? `<span class="msg-badge">${escapeHtml(msg.modelLabel)}</span>` : ""}
          ${phaseBadgeHtml}
          <span class="msg-badge">#${msg.seq}</span>
          ${telemetryBadgeHtml}
          ${statusTag}
        </div>
        ${!isHost ? `<div class="msg-reasoning-slot">${reasoningHtml}</div>` : ""}
        ${!isHost ? `<div class="msg-citations-slot">${citationsHtml}</div>` : ""}
        <div class="msg-card md-content ${msg.status === "streaming" ? "streaming-cursor" : ""}">
          ${bodyHtml}
        </div>
        <div class="msg-artifacts-slot">${artifactPillsHtml}</div>
        <div class="msg-actions">${actionBtns.join("")}</div>
      </div>
    </div>
  `;
}
function renderTimeline() {
  const room = getActiveRoom();
  if (!room) {
    const presetBtnsHtml = SCENARIO_TEMPLATES.map((tpl) => `<button class="btn btn-sm" data-empty-tpl="${escapeHtml(tpl.key)}">${escapeHtml(tpl.badge)}</button>`).join("");
    timelineEl.innerHTML = `
      <div class="empty-state">
        <div style="font-size:44px;margin-bottom:10px;">\uD83E\uDE91</div>
        <h2 style="margin:0 0 8px;color:var(--text-primary);">开启你的第一场多智能体圆桌讨论</h2>
        <p style="line-height:1.6;margin-bottom:18px;">
          输入任何复杂问题、产品构想或技术方案，系统将从角色库智能匹配互补专家并按需草拟特邀角色，在同一群聊内自由争鸣、互相 @ 点名并共同维护右侧共享文档。
        </p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-bottom:16px;">
          <button class="btn btn-primary" id="btn-empty-create">✨ 立即智能组局建群</button>
          <button class="btn" id="btn-empty-guide">\uD83D\uDCD6 查看 3 分钟上手指南</button>
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">或一键套用典型协作场景：</div>
        <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">${presetBtnsHtml}</div>
      </div>
    `;
    timelineEl.querySelector("#btn-empty-create")?.addEventListener("click", () => {
      openNewRoomModal();
    });
    timelineEl.querySelector("#btn-empty-guide")?.addEventListener("click", () => {
      state.modal = { kind: "guide" };
      renderModal();
    });
    timelineEl.querySelectorAll("[data-empty-tpl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openNewRoomModal(btn.dataset.emptyTpl);
      });
    });
    return;
  }
  if (state.messages.length === 0) {
    const castPills = room.cast.map((member) => `<span class="quick-chip" style="cursor:default;">${escapeHtml(member.avatar)} ${escapeHtml(member.name)} · ${escapeHtml(member.title)}</span>`).join(" ");
    timelineEl.innerHTML = `
      <div class="empty-state">
        <h3 style="color:var(--text-primary);margin-bottom:8px;">在场阵容已就绪（共 ${room.cast.length} 位角色）</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-bottom:16px;">${castPills}</div>
        <p style="font-size:13px;">直接在下方发送第一条消息（可不点名交由调度器选人破题，也可输入 <code>@角色名</code> 或 <code>@全体</code> 定向点将）。</p>
        <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px;">
          <button class="btn btn-sm" data-starter="请先各自从你的专业视角指出这个议题最核心的矛盾与关键风险，并尝试把共识沉淀为一份共享文档草案。">\uD83D\uDCA1 一键破题并发起方案草案</button>
          <button class="btn btn-sm" data-starter="@全体 请每人用三句话给出你最坚持的一条设计原则，允许直接反驳前面的人。">\uD83D\uDD25 @全体 轮流亮明核心立场</button>
        </div>
      </div>
    `;
    timelineEl.querySelectorAll("[data-starter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        composerInputEl.value = btn.dataset.starter ?? "";
        resizeComposerInput();
        submitHostMessage();
      });
    });
    return;
  }
  const lastMsg = state.messages[state.messages.length - 1];
  const html = state.messages.map((msg) => buildSingleMessageInnerHtml(msg, msg.id === lastMsg?.id && msg.senderType === "agent")).join("");
  timelineEl.innerHTML = html;
  bindTimelineEvents(timelineEl);
}
function bindTimelineEvents(container) {
  container.querySelectorAll("[data-copy-msg]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const msg = state.messages.find((item) => item.id === btn.dataset.copyMsg);
      if (!msg) {
        return;
      }
      const ok = await copyTextToClipboard(msg.content);
      notifyToast(ok ? "已复制发言内容到剪贴板" : "复制失败，请手动选中复制", !ok);
    });
  });
  container.querySelectorAll("[data-quote-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const msg = state.messages.find((item) => item.id === btn.dataset.quoteMsg);
      if (!msg) {
        return;
      }
      const flatText = msg.content.replace(/\s+/g, " ").trim();
      const excerpt = flatText.length > 96 ? `${flatText.slice(0, 96)}…` : flatText;
      const mentionTail = msg.senderType === "agent" ? `@${msg.senderName} ` : "";
      const quoteBlock = `> ${msg.senderName}：${excerpt}

${mentionTail}`;
      composerInputEl.value = composerInputEl.value.trim() ? `${composerInputEl.value.trimEnd()}

${quoteBlock}` : quoteBlock;
      resizeComposerInput();
      composerInputEl.focus();
      const endPos = composerInputEl.value.length;
      composerInputEl.setSelectionRange(endPos, endPos);
    });
  });
  container.querySelectorAll("[data-jump-artifact]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const artifactId = btn.dataset.jumpArtifact;
      state.rightCollapsed = false;
      state.drawerTab = "artifacts";
      state.activeArtifactId = artifactId;
      state.docMode = "preview";
      syncDocEditorDraftFromActive();
      workbenchRoot.classList.remove("right-collapsed");
      renderRoomHeader();
      renderRightDrawer();
    });
  });
  container.querySelectorAll("[data-regen-last]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const room = getActiveRoom();
      if (!room) {
        return;
      }
      try {
        await apiClient.regenerateLast(room.id);
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
  });
  container.querySelectorAll("[data-fork-msg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const room = getActiveRoom();
      const msg = state.messages.find((item) => item.id === btn.dataset.forkMsg);
      if (!room || !msg) {
        return;
      }
      state.modal = {
        kind: "fork_room",
        roomId: room.id,
        message: msg,
        title: `${room.title} · 分支 #${msg.seq}`,
        initialMessage: ""
      };
      renderModal();
    });
  });
  container.querySelectorAll("[data-edit-msg]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const room = getActiveRoom();
      const msg = state.messages.find((item) => item.id === btn.dataset.editMsg);
      if (!room || !msg) {
        return;
      }
      try {
        const check = await apiClient.checkRollbackImpact(room.id, msg.id);
        state.modal = {
          kind: "rollback_confirm",
          roomId: room.id,
          message: msg,
          mode: "edit",
          editedContent: msg.content,
          affectedArtifacts: check.affectedArtifactCount,
          rollbackArtifacts: true
        };
        renderModal();
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
  });
  container.querySelectorAll("[data-truncate-msg]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const room = getActiveRoom();
      const msg = state.messages.find((item) => item.id === btn.dataset.truncateMsg);
      if (!room || !msg) {
        return;
      }
      try {
        const check = await apiClient.checkRollbackImpact(room.id, msg.id);
        state.modal = {
          kind: "rollback_confirm",
          roomId: room.id,
          message: msg,
          mode: "truncate",
          editedContent: "",
          affectedArtifacts: check.affectedArtifactCount,
          rollbackArtifacts: true
        };
        renderModal();
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
  });
}
function scheduleDeltaRender(messageId) {
  pendingDeltaMessageIds.add(messageId);
  if (deltaFlushRafId !== null) {
    return;
  }
  deltaFlushRafId = window.requestAnimationFrame(() => {
    deltaFlushRafId = null;
    const idsToFlush = Array.from(pendingDeltaMessageIds);
    pendingDeltaMessageIds.clear();
    for (const id of idsToFlush) {
      const target = state.messages.find((item) => item.id === id);
      if (target) {
        patchSingleMessageInTimeline(target);
      }
    }
  });
}
function patchSingleMessageInTimeline(msg) {
  const existingNode = timelineEl.querySelector(`[data-msg-id="${CSS.escape(msg.id)}"]`);
  if (existingNode && msg.status === "streaming" && msg.senderType === "agent") {
    const cardEl = existingNode.querySelector(".msg-card");
    if (cardEl) {
      cardEl.innerHTML = renderMarkdownHtml(msg.content || "思考中…", getCastNames());
    }
    const reasoningSlot = existingNode.querySelector(".msg-reasoning-slot");
    if (reasoningSlot && msg.reasoning.trim()) {
      const existingDetails = reasoningSlot.querySelector('details[data-fold-kind="reasoning"]');
      if (existingDetails) {
        const bodyEl = existingDetails.querySelector(".fold-drawer-body");
        if (bodyEl) {
          bodyEl.textContent = msg.reasoning;
        }
      } else {
        reasoningSlot.innerHTML = `
          <details class="fold-drawer" data-fold-kind="reasoning">
            <summary>\uD83D\uDCAD 内部思考链</summary>
            <div class="fold-drawer-body">${escapeHtml(msg.reasoning)}</div>
          </details>
        `;
      }
    }
    const citationsSlot = existingNode.querySelector(".msg-citations-slot");
    if (citationsSlot && msg.citations.length > 0) {
      const wasCiteOpen = citationsSlot.querySelector('details[data-fold-kind="citations"]')?.open ?? false;
      citationsSlot.innerHTML = `
        <details class="fold-drawer" data-fold-kind="citations" ${wasCiteOpen ? "open" : ""}>
          <summary>\uD83C\uDF10 联网查证来源 (${msg.citations.length})</summary>
          <div class="fold-drawer-body">
            ${msg.citations.map((cite) => `<div>• <a href="${escapeHtml(cite.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cite.title)}</a>${cite.query ? ` <span>(检索词: ${escapeHtml(cite.query)})</span>` : ""}</div>`).join("")}
          </div>
        </details>
      `;
    }
    const artifactsSlot = existingNode.querySelector(".msg-artifacts-slot");
    if (artifactsSlot && msg.artifactChanges.length > 0) {
      artifactsSlot.innerHTML = msg.artifactChanges.map((change) => {
        const verb = change.action === "created" ? "创建了" : change.action === "patched" ? "局部修订了" : "重写了";
        return `
            <div class="artifact-change-pill">
              <span>\uD83D\uDCDD ${verb}共享文档 <strong>《${escapeHtml(change.artifactTitle)}》</strong> (v${change.version} · ${escapeHtml(change.summary)})</span>
              <button class="btn btn-sm" data-jump-artifact="${escapeHtml(change.artifactId)}">打开文档</button>
            </div>
          `;
      }).join("");
      bindTimelineEvents(artifactsSlot);
    }
    scrollToTimelineBottom(false);
    return;
  }
  const wasReasoningOpen = existingNode?.querySelector('details[data-fold-kind="reasoning"]')?.open ?? false;
  const wasCitationsOpen = existingNode?.querySelector('details[data-fold-kind="citations"]')?.open ?? false;
  const lastMsg = state.messages[state.messages.length - 1];
  const isLastAgent = msg.id === lastMsg?.id && msg.senderType === "agent";
  const wrapper = document.createElement("div");
  wrapper.innerHTML = buildSingleMessageInnerHtml(msg, isLastAgent);
  const nextElement = wrapper.firstElementChild;
  if (wasReasoningOpen) {
    const nextReasoning = nextElement.querySelector('details[data-fold-kind="reasoning"]');
    if (nextReasoning) {
      nextReasoning.open = true;
    }
  }
  if (wasCitationsOpen) {
    const nextCitations = nextElement.querySelector('details[data-fold-kind="citations"]');
    if (nextCitations) {
      nextCitations.open = true;
    }
  }
  bindTimelineEvents(nextElement);
  if (existingNode) {
    existingNode.replaceWith(nextElement);
  } else {
    if (timelineEl.querySelector(".empty-state")) {
      renderTimeline();
    } else {
      timelineEl.appendChild(nextElement);
    }
  }
  scrollToTimelineBottom(false);
}
function renderRelayBar() {
  const room = getActiveRoom();
  if (!room) {
    relayBarEl.innerHTML = "";
    return;
  }
  if (room.relayStatus === "idle") {
    if (room.moderatorNote && state.messages.length > 0 && room.cast.length > 0) {
      relayBarEl.innerHTML = `
        <div class="relay-bar idle-note">
          <span>\uD83E\uDDED <strong>本轮控场小结：</strong>${escapeHtml(room.moderatorNote)}</span>
          <button class="btn btn-sm" id="btn-idle-continue">▶️ 继续深挖一轮</button>
        </div>
      `;
      relayBarEl.querySelector("#btn-idle-continue")?.addEventListener("click", async () => {
        try {
          await apiClient.continueRelay(room.id);
        } catch (error) {
          notifyToast(error instanceof Error ? error.message : String(error), true);
        }
      });
    } else {
      relayBarEl.innerHTML = "";
    }
    return;
  }
  if (room.relayStatus === "running") {
    const streamingMsgs = state.messages.filter((msg) => msg.status === "streaming" && msg.senderType === "agent");
    const speaker = room.cast.find((member) => member.id === room.activeSpeakerId);
    const speakerStatusHtml = streamingMsgs.length > 1 ? `<strong>${streamingMsgs.map((msg) => `${escapeHtml(msg.senderAvatar)} ${escapeHtml(msg.senderName)}`).join("、")}</strong> 正在并发独立作答` : speaker ? `<strong>${escapeHtml(speaker.avatar)} ${escapeHtml(speaker.name)}</strong> 正在发言` : "调度器正在评估下一位发言者…";
    const queueNames = room.queuedSpeakerIds.map((queuedId) => room.cast.find((member) => member.id === queuedId)?.name).filter(Boolean).join(" → ");
    const interruptHint = room.pendingHostInterrupt ? ` · <strong>群主新消息已就绪，当前句收尾后立即接管</strong>` : "";
    const moderatorReasonHtml = room.moderatorNote ? `<div style="font-size:12px;opacity:0.88;margin-top:2px;">\uD83E\uDDED ${escapeHtml(room.moderatorNote)}</div>` : "";
    relayBarEl.innerHTML = `
      <div class="relay-bar running">
        <div>
          <span>\uD83C\uDF99️ ${speakerStatusHtml}</span>
          ${queueNames ? `<span style="margin-left:10px;opacity:0.85;">待接力：${escapeHtml(queueNames)}</span>` : ""}
          <span style="margin-left:10px;opacity:0.75;">(本轮第 ${Math.min(room.maxRelayTurns, room.relayTurnCount + Math.max(1, streamingMsgs.length))}/${room.maxRelayTurns} 棒)</span>
          ${interruptHint}
          ${moderatorReasonHtml}
        </div>
        <button class="btn btn-sm btn-danger" id="btn-hard-stop">⏹ 立即停止</button>
      </div>
    `;
    relayBarEl.querySelector("#btn-hard-stop")?.addEventListener("click", async () => {
      try {
        await apiClient.stopRelay(room.id);
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
    return;
  }
  if (room.relayStatus === "paused_limit") {
    relayBarEl.innerHTML = `
      <div class="relay-bar paused">
        <span>⏸ 已连续讨论达单轮上限（${room.maxRelayTurns} 条），自动暂停并交还话语权给群主。你可以直接发消息引导，或点击继续接力。</span>
        <button class="btn btn-sm btn-primary" id="btn-continue-relay">▶️ 继续讨论</button>
      </div>
    `;
    relayBarEl.querySelector("#btn-continue-relay")?.addEventListener("click", async () => {
      try {
        await apiClient.continueRelay(room.id);
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
    return;
  }
  if (room.relayStatus === "paused_error" && room.lastError) {
    const enabledProviders = state.providers.filter((prov) => prov.enabled);
    if (!state.swapProviderId && enabledProviders[0]) {
      state.swapProviderId = enabledProviders[0].id;
      state.swapModelName = enabledProviders[0].models[0] ?? "";
    }
    const selectedProv = enabledProviders.find((prov) => prov.id === state.swapProviderId) ?? enabledProviders[0];
    const swapDrawerHtml = state.swapModelOpen ? `
        <div style="width:100%;margin-top:8px;padding-top:8px;border-top:1px solid #fecaca;display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <select id="swap-provider-select" style="padding:4px 8px;border-radius:6px;border:1px solid #fca5a5;">
            ${enabledProviders.map((prov) => `<option value="${escapeHtml(prov.id)}" ${prov.id === selectedProv?.id ? "selected" : ""}>${escapeHtml(prov.name)}</option>`).join("")}
          </select>
          <input id="swap-model-input" list="swap-model-datalist" value="${escapeHtml(state.swapModelName || selectedProv?.models[0] || "")}" placeholder="模型名称" style="padding:4px 8px;border-radius:6px;border:1px solid #fca5a5;width:190px;" />
          <datalist id="swap-model-datalist">
            ${(selectedProv?.models ?? []).map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("")}
          </datalist>
          <label style="font-size:12px;display:inline-flex;align-items:center;gap:4px;">
            <input type="checkbox" id="swap-persist-check" ${state.swapPersist ? "checked" : ""} /> 永久绑定给该角色
          </label>
          <button class="btn btn-sm btn-primary" id="btn-confirm-swap">确认换模重试</button>
        </div>
      ` : "";
    relayBarEl.innerHTML = `
      <div class="relay-bar error">
        <div style="flex:1;min-width:240px;">
          <strong>⚠️ 角色「${escapeHtml(room.lastError.failedAgentName)}」调用失败，接力已安全暂停：</strong>
          <span>${escapeHtml(room.lastError.errorMessage)}</span>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="btn btn-sm" id="btn-recover-retry">\uD83D\uDD04 重试</button>
          <button class="btn btn-sm" id="btn-toggle-swap">\uD83D\uDD00 临时换模重试</button>
          <button class="btn btn-sm" id="btn-recover-skip">⏭️ 跳过该角色继续</button>
        </div>
        ${swapDrawerHtml}
      </div>
    `;
    relayBarEl.querySelector("#btn-recover-retry")?.addEventListener("click", async () => {
      await apiClient.recoverRelay(room.id, { mode: "retry" });
    });
    relayBarEl.querySelector("#btn-recover-skip")?.addEventListener("click", async () => {
      await apiClient.recoverRelay(room.id, { mode: "skip" });
    });
    relayBarEl.querySelector("#btn-toggle-swap")?.addEventListener("click", () => {
      state.swapModelOpen = !state.swapModelOpen;
      renderRelayBar();
    });
    relayBarEl.querySelector("#swap-provider-select")?.addEventListener("change", (event) => {
      const nextProvId = event.target.value;
      state.swapProviderId = nextProvId;
      const provObj = state.providers.find((prov) => prov.id === nextProvId);
      state.swapModelName = provObj?.models[0] ?? "";
      renderRelayBar();
    });
    relayBarEl.querySelector("#btn-confirm-swap")?.addEventListener("click", async () => {
      const modelVal = relayBarEl.querySelector("#swap-model-input")?.value.trim();
      const persistVal = Boolean(relayBarEl.querySelector("#swap-persist-check")?.checked);
      if (!state.swapProviderId || !modelVal) {
        notifyToast("请选择供应商并填写模型名称", true);
        return;
      }
      state.swapModelOpen = false;
      await apiClient.recoverRelay(room.id, {
        mode: "swap_model",
        providerId: state.swapProviderId,
        model: modelVal,
        persistBinding: persistVal
      });
    });
  }
}
function renderQuickMentions() {
  const room = getActiveRoom();
  if (!room || room.cast.length === 0) {
    quickMentionsEl.innerHTML = "";
    return;
  }
  const scribeInCast = room.cast.find((member) => member.title.includes("主笔") || member.id === "agent-scribe");
  const redTeamInCast = room.cast.find((member) => /红队|挑刺|风控/.test(member.title));
  const docChips = state.artifacts.map((doc) => `<button class="quick-chip doc-ref-chip" data-insert-text="《${escapeHtml(doc.title)}》" title="在输入框插入该共享文档引用">\uD83D\uDCC4 《${escapeHtml(doc.title)}》</button>`);
  const directiveChips = [
    `<button class="quick-chip directive-chip" data-directive="converge" title="填入结构化收敛写文档指令">⚡ 收敛写文档</button>`,
    `<button class="quick-chip directive-chip" data-directive="redteam" title="填入红队极限边界压力测试指令">\uD83D\uDD25 极限挑刺</button>`,
    `<button class="quick-chip directive-chip" data-directive="matrix" title="填入多方案权衡决策矩阵指令">⚖️ 决策矩阵</button>`
  ];
  const chips = [
    `<button class="quick-chip" data-insert-mention="全体">\uD83D\uDCE3 @全体</button>`,
    ...room.cast.map((member) => `<button class="quick-chip" data-insert-mention="${escapeHtml(member.name)}">${escapeHtml(member.avatar)} @${escapeHtml(member.name)}</button>`),
    ...docChips,
    ...directiveChips
  ];
  quickMentionsEl.innerHTML = chips.join("");
  quickMentionsEl.querySelectorAll("[data-insert-mention]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const targetName = chip.dataset.insertMention;
      const prefix = composerInputEl.value.endsWith(" ") || composerInputEl.value.length === 0 ? "" : " ";
      composerInputEl.value += `${prefix}@${targetName} `;
      resizeComposerInput();
      composerInputEl.focus();
    });
  });
  quickMentionsEl.querySelectorAll("[data-insert-text]").forEach((chip) => {
    chip.addEventListener("click", () => {
      composerInputEl.value += chip.dataset.insertText;
      resizeComposerInput();
      composerInputEl.focus();
    });
  });
  quickMentionsEl.querySelectorAll("[data-directive]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const kind = chip.dataset.directive;
      if (kind === "converge") {
        const prefix = scribeInCast ? `@${scribeInCast.name} ` : "";
        composerInputEl.value = `${prefix}请提炼目前达成的一致共识、尚未解决的核心分歧以及下一步行动清单，创建或更新到右侧共享文档。`;
      } else if (kind === "redteam") {
        const prefix = redTeamInCast ? `@${redTeamInCast.name} ` : "";
        composerInputEl.value = `${prefix}请跳出当前乐观假设，专门指出这套方案最可能被打穿的 3 个极端边界场景、安全死角与失败降级防线。`;
      } else if (kind === "matrix") {
        const prefix = scribeInCast ? `@${scribeInCast.name} ` : "";
        composerInputEl.value = `${prefix}请将当前讨论中的备选路径整理为多维权衡决策矩阵（核心收益、实现代价、潜在风险、推荐度），供我最终拍板。`;
      }
      resizeComposerInput();
      composerInputEl.focus();
    });
  });
}
function getMentionCandidates() {
  const room = getActiveRoom();
  if (!room) {
    return [];
  }
  const query = state.mentionQuery.toLowerCase();
  const allItems = [
    { label: "\uD83D\uDCE3 全体", insertName: "全体", subtitle: "在场全部角色依次表态" },
    ...room.cast.map((member) => ({
      label: `${member.avatar} ${member.name}`,
      insertName: member.name,
      subtitle: member.title
    }))
  ];
  return allItems.filter((item) => !query || item.insertName.toLowerCase().includes(query) || item.subtitle.toLowerCase().includes(query));
}
function closeMentionMenu() {
  state.mentionMenuOpen = false;
  mentionMenuEl.style.display = "none";
}
function renderMentionMenu() {
  if (!state.mentionMenuOpen) {
    mentionMenuEl.style.display = "none";
    return;
  }
  const candidates = getMentionCandidates();
  if (candidates.length === 0) {
    closeMentionMenu();
    return;
  }
  if (state.mentionSelectedIndex >= candidates.length) {
    state.mentionSelectedIndex = 0;
  }
  mentionMenuEl.style.display = "block";
  mentionMenuEl.innerHTML = candidates.map((item, index) => `
      <div class="mention-option ${index === state.mentionSelectedIndex ? "selected" : ""}" data-pick-idx="${index}">
        <strong>${escapeHtml(item.label)}</strong>
        <span style="color:var(--text-muted);font-size:12px;">${escapeHtml(item.subtitle)}</span>
      </div>
    `).join("");
  mentionMenuEl.querySelectorAll("[data-pick-idx]").forEach((optEl) => {
    optEl.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const picked = candidates[Number(optEl.dataset.pickIdx)];
      if (picked) {
        applyMentionSelection(picked.insertName);
      }
    });
  });
}
function applyMentionSelection(insertName) {
  const val = composerInputEl.value;
  const caret = composerInputEl.selectionStart ?? val.length;
  const before = val.slice(0, state.mentionTriggerIndex);
  const after = val.slice(caret);
  const inserted = `@${insertName} `;
  composerInputEl.value = `${before}${inserted}${after}`;
  const nextCaret = before.length + inserted.length;
  composerInputEl.setSelectionRange(nextCaret, nextCaret);
  closeMentionMenu();
  resizeComposerInput();
  composerInputEl.focus();
}
function handleComposerInput() {
  resizeComposerInput();
  const val = composerInputEl.value;
  const caret = composerInputEl.selectionStart ?? val.length;
  const beforeCaret = val.slice(0, caret);
  const atMatch = beforeCaret.match(/(?:^|[\s(（])@([^\s@]*)$/);
  if (atMatch) {
    const queryText = atMatch[1] ?? "";
    state.mentionTriggerIndex = caret - queryText.length - 1;
    state.mentionQuery = queryText;
    state.mentionSelectedIndex = 0;
    state.mentionMenuOpen = true;
    renderMentionMenu();
  } else {
    closeMentionMenu();
  }
}
function handleComposerKeydown(event) {
  if (state.mentionMenuOpen) {
    const candidates = getMentionCandidates();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      state.mentionSelectedIndex = (state.mentionSelectedIndex + 1) % Math.max(1, candidates.length);
      renderMentionMenu();
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      state.mentionSelectedIndex = (state.mentionSelectedIndex - 1 + Math.max(1, candidates.length)) % Math.max(1, candidates.length);
      renderMentionMenu();
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      const chosen = candidates[state.mentionSelectedIndex];
      if (chosen) {
        event.preventDefault();
        applyMentionSelection(chosen.insertName);
        return;
      }
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMentionMenu();
      return;
    }
  }
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    submitHostMessage();
  }
}
async function submitHostMessage() {
  const room = getActiveRoom();
  const rawText = composerInputEl.value.trim();
  const pendingAttachments = [...state.composerAttachments];
  if (!room || !rawText && pendingAttachments.length === 0) {
    return;
  }
  let composedContent = rawText;
  if (pendingAttachments.length > 0) {
    const attachmentBlocks = pendingAttachments.map((att) => {
      const truncNote = att.truncated ? `（原文共 ${att.originalLength} 字，已截取前 ${att.content.length} 字）` : "";
      return `#### \uD83D\uDCCE 附件：《${att.name}》${truncNote}
\`\`\`${att.lang}
${att.content}
\`\`\``;
    }).join(`

`);
    const leadText = rawText || "请结合以下附加文件内容进行分析与讨论：";
    composedContent = `${leadText}

${attachmentBlocks}`;
  }
  composerInputEl.value = "";
  state.composerAttachments = [];
  renderComposerAttachments();
  resizeComposerInput();
  closeMentionMenu();
  try {
    await apiClient.postMessage(room.id, composedContent);
  } catch (error) {
    composerInputEl.value = rawText;
    state.composerAttachments = pendingAttachments;
    renderComposerAttachments();
    resizeComposerInput();
    notifyToast(error instanceof Error ? error.message : String(error), true);
  }
}
async function loadSnapshotsForActiveArtifact() {
  const room = getActiveRoom();
  if (!room || !state.activeArtifactId) {
    state.snapshots = [];
    return;
  }
  const res = await apiClient.listSnapshots(room.id, state.activeArtifactId);
  state.snapshots = res.snapshots;
  state.selectedDiffSnapshotId = state.snapshots[0]?.id ?? null;
  renderRightDrawer();
}
function renderRightDrawer() {
  const room = getActiveRoom();
  if (!room) {
    rightDrawerEl.innerHTML = `
      <div style="padding:24px;color:var(--text-muted);font-size:13px;text-align:center;margin:auto;">
        选择或新建群聊后，在此协同管理<strong>共享文档</strong>与<strong>在场阵容</strong>
      </div>
    `;
    return;
  }
  const headerTabs = `
    <div class="drawer-tabs">
      <button class="drawer-tab ${state.drawerTab === "artifacts" ? "active" : ""}" data-drawer-tab="artifacts">
        \uD83D\uDCC4 共享文档 (${state.artifacts.length})
      </button>
      <button class="drawer-tab ${state.drawerTab === "cast" ? "active" : ""}" data-drawer-tab="cast">
        \uD83D\uDC65 在场阵容 (${room.cast.length})
      </button>
    </div>
  `;
  let bodyHtml = "";
  if (state.drawerTab === "artifacts") {
    const activeDoc = state.artifacts.find((doc) => doc.id === state.activeArtifactId) ?? state.artifacts[0] ?? null;
    if (activeDoc && state.activeArtifactId !== activeDoc.id) {
      state.activeArtifactId = activeDoc.id;
      syncDocEditorDraftFromActive();
    }
    const subTabsHtml = `
      <div class="doc-subtabs">
        ${state.artifacts.map((doc) => `
            <button class="doc-tab-pill ${doc.id === activeDoc?.id ? "active" : ""}" data-pick-doc="${escapeHtml(doc.id)}">
              ${escapeHtml(doc.title)} <span style="opacity:0.8;">v${doc.currentVersion}</span>
            </button>
          `).join("")}
        <button class="btn btn-sm" id="btn-create-doc">＋ 新建文档</button>
        <label class="btn btn-sm" style="cursor:pointer;" title="上传本地 Markdown 或纯文本文件作为共享文档">
          ⬆️ 导入 .md
          <input type="file" id="doc-import-file" accept=".md,.markdown,.txt" style="display:none;" />
        </label>
      </div>
    `;
    if (!activeDoc) {
      bodyHtml = `
        <div class="drawer-body">
          ${subTabsHtml}
          <div style="margin:auto;text-align:center;color:var(--text-muted);font-size:13px;padding:30px 12px;">
            暂无共享文档。<br/>讨论中可让角色沉淀方案，也可点击上方「＋ 新建文档」或「⬆️ 导入 .md」把本地草稿带入圆桌供全员审阅修订。
          </div>
        </div>
      `;
    } else {
      let mainDocSection = "";
      if (state.docMode === "preview") {
        mainDocSection = `
          <div style="font-size:12px;color:var(--text-muted);">
            当前版本 v${activeDoc.currentVersion} · 最近由 <strong>${escapeHtml(activeDoc.updatedByName)}</strong> 更新
          </div>
          <div class="doc-viewer md-content">${renderMarkdownHtml(activeDoc.content, getCastNames())}</div>
        `;
      } else if (state.docMode === "edit") {
        mainDocSection = `
          <div class="field">
            <label>文档标题</label>
            <input id="doc-edit-title" value="${escapeHtml(state.docDraftTitle)}" />
          </div>
          <div class="field" style="flex:1;display:flex;flex-direction:column;">
            <label>Markdown 内容（保存后自动生成文档快照并通知全体角色 · 支持 Ctrl/Cmd+S）</label>
            <textarea id="doc-edit-content" class="doc-editor">${escapeHtml(state.docDraftContent)}</textarea>
          </div>
          <div class="field">
            <label>修订备注（可选）</label>
            <input id="doc-edit-summary" value="${escapeHtml(state.docDraftSummary)}" placeholder="例如：补充性能指标要求" />
          </div>
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <button class="btn btn-sm" style="color:var(--danger);" id="btn-delete-doc">删除文档</button>
            <div style="display:flex;gap:8px;">
              <button class="btn btn-sm" id="btn-cancel-doc-edit">取消</button>
              <button class="btn btn-sm btn-primary" id="btn-save-doc-edit">保存生成新快照</button>
            </div>
          </div>
        `;
      } else {
        const selectedSnap = state.snapshots.find((snap) => snap.id === state.selectedDiffSnapshotId) ?? state.snapshots[0] ?? null;
        const prevSnap = selectedSnap ? state.snapshots.find((snap) => snap.version === selectedSnap.version - 1) ?? null : null;
        const diffHtml = selectedSnap ? renderLineDiffHtml(prevSnap ? prevSnap.content : "", selectedSnap.content) : "";
        mainDocSection = `
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${state.snapshots.map((snap) => `
                <div class="cast-card" style="${snap.id === selectedSnap?.id ? "border-color:var(--accent);background:var(--accent-soft);" : ""}">
                  <div class="cast-card-top">
                    <strong>v${snap.version} · ${escapeHtml(snap.authorName)}</strong>
                    <div style="display:flex;gap:6px;">
                      <button class="btn btn-sm" data-view-snap="${escapeHtml(snap.id)}">对比差异</button>
                      ${snap.version !== activeDoc.currentVersion ? `<button class="btn btn-sm" data-restore-snap="${escapeHtml(snap.id)}">恢复此版</button>` : ""}
                    </div>
                  </div>
                  <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(snap.summary)}</div>
                </div>
              `).join("")}
          </div>
          ${selectedSnap ? `<div style="margin-top:8px;"><div style="font-size:12px;font-weight:600;margin-bottom:4px;">v${selectedSnap.version} 相较上一版变更：</div>${diffHtml}</div>` : ""}
        `;
      }
      bodyHtml = `
        <div class="drawer-body">
          ${subTabsHtml}
          <div class="doc-toolbar">
            <div style="display:flex;gap:4px;">
              <button class="btn btn-sm ${state.docMode === "preview" ? "btn-primary" : ""}" data-doc-mode="preview">\uD83D\uDC41️ 预览</button>
              <button class="btn btn-sm ${state.docMode === "edit" ? "btn-primary" : ""}" data-doc-mode="edit">✏️ 编辑</button>
              <button class="btn btn-sm ${state.docMode === "history" ? "btn-primary" : ""}" data-doc-mode="history">\uD83D\uDD53 快照历史</button>
            </div>
            <div style="display:flex;gap:4px;">
              <button class="btn btn-sm" id="btn-cite-doc" title="在消息输入框插入该共享文档引用">\uD83D\uDCAC 引用讨论</button>
              <button class="btn btn-sm" id="btn-copy-doc">复制</button>
              <button class="btn btn-sm" id="btn-download-doc">.md</button>
            </div>
          </div>
          ${mainDocSection}
        </div>
      `;
    }
  } else {
    const castIdSet = new Set(room.cast.map((member) => member.id));
    const availableRoster = state.roster.filter((agent) => !castIdSet.has(agent.id));
    bodyHtml = `
      <div class="drawer-body">
        <div style="font-size:12px;color:var(--text-secondary);">
          中途新拉入的角色将自动获得本群完整前情与共享文档；不同群聊之间记忆严格隔离。
        </div>
        ${room.cast.map((member) => {
      const boundProv = member.providerId ? state.providers.find((prov) => prov.id === member.providerId)?.name ?? member.providerId : "默认模型";
      const modelBadge = member.model ? `${boundProv} · ${member.model}` : "跟随全局默认模型";
      return `
              <div class="cast-card">
                <div class="cast-card-top">
                  <div class="cast-identity">
                    <span class="msg-avatar" style="width:28px;height:28px;font-size:15px;background:${escapeHtml(member.color)};">${escapeHtml(member.avatar)}</span>
                    <div style="min-width:0;">
                      <div style="font-weight:700;font-size:13.5px;">
                        ${escapeHtml(member.name)}
                        ${member.scope === "ephemeral" ? `<span class="msg-badge" style="color:var(--accent);">临时角色</span>` : ""}
                      </div>
                      <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(member.title)} · ${escapeHtml(modelBadge)} ${member.allowWebSearch ? "· \uD83C\uDF10联网" : ""}</div>
                    </div>
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
                  <button class="btn btn-sm" data-nudge-agent="${escapeHtml(member.id)}">\uD83C\uDF99️ 点他发言</button>
                  <button class="btn btn-sm" data-edit-cast="${escapeHtml(member.id)}">⚙️ 配置/换模</button>
                  ${member.scope === "ephemeral" ? `<button class="btn btn-sm" style="color:var(--accent);border-color:#93c5fd;" data-promote-agent="${escapeHtml(member.id)}">⭐ 收编入角色库</button>` : ""}
                  <button class="btn btn-sm" style="color:var(--danger);" data-remove-cast="${escapeHtml(member.id)}">移出</button>
                </div>
              </div>
            `;
    }).join("")}

        <div style="border-top:1px solid var(--border-color);padding-top:12px;margin-top:4px;">
          <div style="font-size:12.5px;font-weight:700;margin-bottom:8px;">＋ 拉更多角色入群</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
            ${availableRoster.length > 0 ? availableRoster.map((agent) => `<button class="btn btn-sm" data-add-roster-cast="${escapeHtml(agent.id)}">${escapeHtml(agent.avatar)} ${escapeHtml(agent.name)}（${escapeHtml(agent.title)}）</button>`).join("") : `<span style="font-size:12px;color:var(--text-muted);">角色库成员已全部在场</span>`}
          </div>
          <button class="btn btn-sm" id="btn-add-ephemeral-cast" style="width:100%;">✨ 临时捏一位专精角色入群</button>
        </div>
      </div>
    `;
  }
  rightDrawerEl.innerHTML = `${headerTabs}${bodyHtml}`;
  rightDrawerEl.querySelectorAll("[data-drawer-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      state.drawerTab = tabBtn.dataset.drawerTab;
      renderRightDrawer();
    });
  });
  rightDrawerEl.querySelectorAll("[data-pick-doc]").forEach((pill) => {
    pill.addEventListener("click", () => {
      state.activeArtifactId = pill.dataset.pickDoc;
      state.docMode = "preview";
      syncDocEditorDraftFromActive();
      renderRightDrawer();
    });
  });
  rightDrawerEl.querySelector("#btn-create-doc")?.addEventListener("click", async () => {
    const title = prompt("输入新共享文档标题：", "协作决议草案");
    if (!title || !title.trim()) {
      return;
    }
    const created = await apiClient.createArtifact(room.id, {
      title: title.trim(),
      content: `# ${title.trim()}

- 待补充核心要点
`
    });
    state.activeArtifactId = created.artifact.id;
    state.docMode = "edit";
    syncDocEditorDraftFromActive();
    renderRightDrawer();
  });
  rightDrawerEl.querySelector("#doc-import-file")?.addEventListener("change", async (event) => {
    const fileInput = event.target;
    const file = fileInput.files?.[0];
    if (!file) {
      return;
    }
    try {
      const content = await file.text();
      const cleanTitle = file.name.replace(/\.(md|markdown|txt)$/i, "").trim() || "导入共享文档";
      const created = await apiClient.createArtifact(room.id, {
        title: cleanTitle,
        content: content.trim() ? content : `# ${cleanTitle}

`
      });
      state.activeArtifactId = created.artifact.id;
      state.docMode = "preview";
      syncDocEditorDraftFromActive();
      notifyToast(`已导入共享文档《${created.artifact.title}》`);
      renderRightDrawer();
      renderQuickMentions();
    } catch (error) {
      notifyToast(error instanceof Error ? error.message : String(error), true);
    } finally {
      fileInput.value = "";
    }
  });
  rightDrawerEl.querySelectorAll("[data-doc-mode]").forEach((modeBtn) => {
    modeBtn.addEventListener("click", () => {
      const nextMode = modeBtn.dataset.docMode;
      state.docMode = nextMode;
      if (nextMode === "edit") {
        syncDocEditorDraftFromActive();
      }
      if (nextMode === "history") {
        loadSnapshotsForActiveArtifact();
        return;
      }
      renderRightDrawer();
    });
  });
  rightDrawerEl.querySelector("#doc-edit-title")?.addEventListener("input", (event) => {
    state.docDraftTitle = event.target.value;
  });
  rightDrawerEl.querySelector("#doc-edit-content")?.addEventListener("input", (event) => {
    state.docDraftContent = event.target.value;
  });
  rightDrawerEl.querySelector("#doc-edit-summary")?.addEventListener("input", (event) => {
    state.docDraftSummary = event.target.value;
  });
  rightDrawerEl.querySelector("#btn-cancel-doc-edit")?.addEventListener("click", () => {
    state.docMode = "preview";
    renderRightDrawer();
  });
  rightDrawerEl.querySelector("#btn-save-doc-edit")?.addEventListener("click", async () => {
    if (!state.activeArtifactId) {
      return;
    }
    await apiClient.updateArtifact(room.id, state.activeArtifactId, {
      title: state.docDraftTitle,
      content: state.docDraftContent,
      summary: state.docDraftSummary || "群主手动编辑保存"
    });
    state.docMode = "preview";
    notifyToast("共享文档已保存并生成新快照");
    renderRightDrawer();
  });
  rightDrawerEl.querySelector("#btn-delete-doc")?.addEventListener("click", async () => {
    if (!state.activeArtifactId || !confirm("确定删除该共享文档及其历史快照吗？")) {
      return;
    }
    const res = await apiClient.deleteArtifact(room.id, state.activeArtifactId);
    state.artifacts = res.artifacts;
    state.activeArtifactId = state.artifacts[0]?.id ?? null;
    state.docMode = "preview";
    renderRightDrawer();
  });
  rightDrawerEl.querySelector("#btn-copy-doc")?.addEventListener("click", async () => {
    const doc = state.artifacts.find((item) => item.id === state.activeArtifactId);
    if (doc) {
      const ok = await copyTextToClipboard(doc.content);
      notifyToast(ok ? "已复制 Markdown 到剪贴板" : "复制失败，请使用 .md 下载按钮", !ok);
    }
  });
  rightDrawerEl.querySelector("#btn-cite-doc")?.addEventListener("click", () => {
    const doc = state.artifacts.find((item) => item.id === state.activeArtifactId);
    if (!doc) {
      return;
    }
    const refSnippet = `请结合共享文档《${doc.title}》的当前内容，`;
    composerInputEl.value = composerInputEl.value.trim() ? `${composerInputEl.value.trimEnd()} 《${doc.title}》 ` : refSnippet;
    resizeComposerInput();
    composerInputEl.focus();
  });
  rightDrawerEl.querySelector("#btn-download-doc")?.addEventListener("click", () => {
    const doc = state.artifacts.find((item) => item.id === state.activeArtifactId);
    if (!doc) {
      return;
    }
    const blob = new Blob([doc.content], { type: "text/markdown;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${doc.title}.md`;
    link.click();
    URL.revokeObjectURL(link.href);
  });
  rightDrawerEl.querySelectorAll("[data-view-snap]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedDiffSnapshotId = btn.dataset.viewSnap;
      renderRightDrawer();
    });
  });
  rightDrawerEl.querySelectorAll("[data-restore-snap]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.activeArtifactId) {
        return;
      }
      await apiClient.restoreSnapshot(room.id, state.activeArtifactId, btn.dataset.restoreSnap);
      state.docMode = "preview";
      notifyToast("已恢复至所选历史快照");
      renderRightDrawer();
    });
  });
  rightDrawerEl.querySelectorAll("[data-nudge-agent]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiClient.nudgeAgent(room.id, btn.dataset.nudgeAgent);
    });
  });
  rightDrawerEl.querySelectorAll("[data-edit-cast]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetAgent = room.cast.find((member) => member.id === btn.dataset.editCast);
      if (targetAgent) {
        state.modal = { kind: "edit_cast_agent", agent: { ...targetAgent } };
        renderModal();
      }
    });
  });
  rightDrawerEl.querySelectorAll("[data-promote-agent]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await apiClient.promoteAgent(btn.dataset.promoteAgent);
      state.roster = res.roster;
      const detail = await apiClient.getRoomDetail(room.id);
      const roomIdx = state.rooms.findIndex((item) => item.id === room.id);
      if (roomIdx >= 0) {
        state.rooms[roomIdx] = detail.room;
      }
      notifyToast(`已将「${res.agent.name}」正式收编进角色库`);
      renderRoomStage();
    });
  });
  rightDrawerEl.querySelectorAll("[data-remove-cast]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await apiClient.removeCastMember(room.id, btn.dataset.removeCast);
      const roomIdx = state.rooms.findIndex((item) => item.id === room.id);
      if (roomIdx >= 0) {
        state.rooms[roomIdx] = res.room;
      }
      renderRoomStage();
    });
  });
  rightDrawerEl.querySelectorAll("[data-add-roster-cast]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await apiClient.addCastMember(room.id, { agentId: btn.dataset.addRosterCast });
      const roomIdx = state.rooms.findIndex((item) => item.id === room.id);
      if (roomIdx >= 0) {
        state.rooms[roomIdx] = res.room;
      }
      renderRoomStage();
    });
  });
  rightDrawerEl.querySelector("#btn-add-ephemeral-cast")?.addEventListener("click", () => {
    state.modal = { kind: "add_ephemeral_to_room", roomId: room.id };
    renderModal();
  });
}
function resolveRosterIdsByNames(preferredNames) {
  const matched = state.roster.filter((agent) => preferredNames.includes(agent.name)).map((agent) => agent.id);
  if (matched.length > 0) {
    return new Set(matched);
  }
  return new Set(state.roster.slice(0, 4).map((agent) => agent.id));
}
function openNewRoomModal(templateKey) {
  const tpl = typeof templateKey === "string" ? SCENARIO_TEMPLATES.find((item) => item.key === templateKey) : undefined;
  const initialIds = tpl ? resolveRosterIdsByNames(tpl.preferredNames) : new Set(state.roster.slice(0, 3).map((agent) => agent.id));
  state.modal = {
    kind: "new_room",
    topic: tpl?.topic ?? "",
    title: tpl?.title ?? "",
    initialMessage: tpl?.initialMessage ?? "",
    discussionMode: tpl?.discussionMode ?? "free",
    maxRelayTurns: tpl?.maxRelayTurns ?? state.settings?.defaultMaxRelayTurns ?? 6,
    selectedRosterIds: initialIds,
    ephemeralDrafts: [],
    recommendReasons: new Map,
    loadingRecommend: false
  };
  renderModal();
}
function buildProviderModelSelectHtml(selectedProviderId, selectedModel, prefixId) {
  const enabledProviders = state.providers.filter((prov) => prov.enabled);
  const activeProv = enabledProviders.find((prov) => prov.id === selectedProviderId);
  const modelOptionsHtml = (activeProv?.models ?? []).map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("");
  return `
    <div class="grid-2">
      <div class="field">
        <label>绑定模型服务（留空则跟随全局默认）</label>
        <select id="${prefixId}-provider">
          <option value="">跟随全局默认模型</option>
          ${enabledProviders.map((prov) => `<option value="${escapeHtml(prov.id)}" ${prov.id === selectedProviderId ? "selected" : ""}>${escapeHtml(prov.name)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <label>指定模型名（可选）</label>
        <input id="${prefixId}-model" list="${prefixId}-model-list" value="${escapeHtml(selectedModel ?? "")}" placeholder="如 deepseek-flash / deepseek-v4-pro" />
        <datalist id="${prefixId}-model-list">${modelOptionsHtml}</datalist>
      </div>
    </div>
  `;
}
function bindProviderModelAutoFill(container, prefixId) {
  const provSelect = container.querySelector(`#${prefixId}-provider`);
  const modelInput = container.querySelector(`#${prefixId}-model`);
  const dataList = container.querySelector(`#${prefixId}-model-list`);
  if (!provSelect || !modelInput) {
    return;
  }
  provSelect.addEventListener("change", () => {
    const chosenProv = state.providers.find((prov) => prov.id === provSelect.value);
    if (!chosenProv) {
      modelInput.value = "";
      if (dataList) {
        dataList.innerHTML = "";
      }
      return;
    }
    modelInput.value = chosenProv.models[0] ?? "";
    if (dataList) {
      dataList.innerHTML = chosenProv.models.map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("");
    }
  });
}
function renderModal() {
  const modal = state.modal;
  if (modal.kind === "none") {
    modalRootEl.innerHTML = "";
    return;
  }
  if (modal.kind === "new_room") {
    const rosterCardsHtml = state.roster.map((agent) => {
      const checked = modal.selectedRosterIds.has(agent.id);
      const reason = modal.recommendReasons.get(agent.id);
      return `
          <label class="cast-card" style="cursor:pointer;${checked ? "border-color:var(--accent);background:var(--accent-soft);" : ""}">
            <div style="display:flex;align-items:center;gap:8px;">
              <input type="checkbox" data-toggle-roster="${escapeHtml(agent.id)}" ${checked ? "checked" : ""} />
              <span>${escapeHtml(agent.avatar)}</span>
              <strong>${escapeHtml(agent.name)}</strong>
              <span class="msg-badge">${escapeHtml(agent.title)}</span>
            </div>
            ${reason ? `<div style="font-size:11.5px;color:var(--accent);">${escapeHtml(reason)}</div>` : ""}
          </label>
        `;
    }).join("");
    const ephemeralHtml = modal.ephemeralDrafts.map((eph, index) => `
        <div class="cast-card" style="border-color:#0891b2;background:#ecfeff;">
          <div class="cast-card-top">
            <div>
              <span>${escapeHtml(eph.avatar)}</span>
              <strong>${escapeHtml(eph.name)}</strong>
              <span class="msg-badge">${escapeHtml(eph.title)} · 临时特邀</span>
            </div>
            <button class="link-btn" data-remove-eph="${index}">移除</button>
          </div>
          <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(eph.systemPrompt)}</div>
        </div>
      `).join("");
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel">
          <div class="modal-header">
            <span>✨ 新建圆桌群聊 · 智能组局</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label>\uD83C\uDFAF 快速套用典型场景模板（可选，点击自动预填议题、讨论协议与推荐阵容）</label>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${SCENARIO_TEMPLATES.map((tpl) => `<button type="button" class="quick-chip directive-chip" data-apply-tpl="${escapeHtml(tpl.key)}">${escapeHtml(tpl.badge)}</button>`).join("")}
              </div>
            </div>
            <div class="field">
              <label>1. 群聊议题与目标背景</label>
              <div style="display:flex;gap:8px;">
                <textarea id="nr-topic" rows="2" style="flex:1;" placeholder="例如：我们要设计一套支持离线同步与端到端加密的个人知识库，请评估架构选型、合规风险与冷启动切入点">${escapeHtml(modal.topic)}</textarea>
                <button class="btn btn-primary" id="btn-smart-recommend" ${modal.loadingRecommend ? "disabled" : ""}>
                  ${modal.loadingRecommend ? "组局中…" : "✨ 智能推荐阵容"}
                </button>
              </div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label>群聊标题（自动生成或自定义）</label>
                <input id="nr-title" value="${escapeHtml(modal.title)}" placeholder="留空则从议题自动提炼" />
              </div>
              <div class="field">
                <label>单轮自动接力发言上限</label>
                <input id="nr-max-turns" type="number" min="1" max="30" value="${modal.maxRelayTurns}" />
              </div>
            </div>
            <div class="field">
              <label>讨论与控场协议（建群后也可在顶部随时一键切换）</label>
              <select id="nr-mode">
                <option value="free" ${modal.discussionMode === "free" ? "selected" : ""}>\uD83D\uDCAC 自由交锋（默认 · 调度器按需唤醒有实质增量的角色，随时收敛）</option>
                <option value="council" ${modal.discussionMode === "council" ? "selected" : ""}>\uD83C\uDFDB️ 议会盲答（防从众锚定 · 各专家先互不可见独立盲答，再由主笔横向合议裁定）</option>
                <option value="debate" ${modal.discussionMode === "debate" ? "selected" : ""}>⚔️ 红蓝辩论（对抗压力测试 · 正反角色交替质询假设漏洞，最后收敛权衡矩阵）</option>
                <option value="round_robin" ${modal.discussionMode === "round_robin" ? "selected" : ""}>\uD83D\uDD04 全员轮询（按在场阵容顺序每人依次表态一轮）</option>
              </select>
            </div>
            <div class="field">
              <label>2. 确认在场阵容（已选 ${modal.selectedRosterIds.size + modal.ephemeralDrafts.length} 人，入群后仍可随时增减）</label>
              <div class="grid-2">${rosterCardsHtml}</div>
              ${ephemeralHtml ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">${ephemeralHtml}</div>` : ""}
            </div>
            <div class="field">
              <label>3. 开场首条发言（可选，填写后建群即开聊；支持 @角色名 或 @全体）</label>
              <textarea id="nr-initial-msg" rows="2" placeholder="例如：请先各自从专业视角指出这个方向最大的坑，并把初步共识建入共享文档。">${escapeHtml(modal.initialMessage)}</textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">取消</button>
            <button class="btn btn-primary" id="btn-confirm-create-room">\uD83D\uDE80 创建圆桌群聊</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    modalRootEl.querySelectorAll("[data-apply-tpl]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const tpl = SCENARIO_TEMPLATES.find((item) => item.key === chip.dataset.applyTpl);
        if (!tpl) {
          return;
        }
        modal.title = tpl.title;
        modal.topic = tpl.topic;
        modal.discussionMode = tpl.discussionMode;
        modal.maxRelayTurns = tpl.maxRelayTurns;
        modal.initialMessage = tpl.initialMessage;
        modal.selectedRosterIds = resolveRosterIdsByNames(tpl.preferredNames);
        modal.ephemeralDrafts = [];
        modal.recommendReasons.clear();
        renderModal();
      });
    });
    modalRootEl.querySelector("#nr-topic")?.addEventListener("input", (event) => {
      modal.topic = event.target.value;
    });
    modalRootEl.querySelector("#nr-title")?.addEventListener("input", (event) => {
      modal.title = event.target.value;
    });
    modalRootEl.querySelector("#nr-max-turns")?.addEventListener("input", (event) => {
      modal.maxRelayTurns = Number(event.target.value) || 6;
    });
    modalRootEl.querySelector("#nr-mode")?.addEventListener("change", (event) => {
      modal.discussionMode = event.target.value;
    });
    modalRootEl.querySelector("#nr-initial-msg")?.addEventListener("input", (event) => {
      modal.initialMessage = event.target.value;
    });
    modalRootEl.querySelectorAll("[data-toggle-roster]").forEach((checkbox) => {
      checkbox.addEventListener("change", () => {
        const id = checkbox.dataset.toggleRoster;
        if (checkbox.checked) {
          modal.selectedRosterIds.add(id);
        } else {
          modal.selectedRosterIds.delete(id);
        }
        renderModal();
      });
    });
    modalRootEl.querySelectorAll("[data-remove-eph]").forEach((btn) => {
      btn.addEventListener("click", () => {
        modal.ephemeralDrafts.splice(Number(btn.dataset.removeEph), 1);
        renderModal();
      });
    });
    modalRootEl.querySelector("#btn-smart-recommend")?.addEventListener("click", async () => {
      if (!modal.topic.trim()) {
        notifyToast("请先输入群聊议题再点击智能推荐阵容", true);
        return;
      }
      modal.loadingRecommend = true;
      renderModal();
      try {
        const rec = await apiClient.recommendCast(modal.topic);
        modal.title = modal.title || rec.suggestedTitle;
        modal.selectedRosterIds.clear();
        modal.ephemeralDrafts = [];
        modal.recommendReasons.clear();
        for (const item of rec.items) {
          if (item.isExistingRoster && item.agent.id) {
            modal.selectedRosterIds.add(item.agent.id);
            modal.recommendReasons.set(item.agent.id, item.reason);
          } else {
            modal.ephemeralDrafts.push(item.agent);
          }
        }
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      } finally {
        modal.loadingRecommend = false;
        renderModal();
      }
    });
    modalRootEl.querySelector("#btn-confirm-create-room")?.addEventListener("click", async () => {
      const topicVal = modal.topic.trim() || "自由研讨圆桌";
      const titleVal = modal.title.trim() || topicVal.slice(0, 18);
      const created = await apiClient.createRoom({
        title: titleVal,
        topic: topicVal,
        discussionMode: modal.discussionMode,
        maxRelayTurns: modal.maxRelayTurns,
        rosterAgentIds: Array.from(modal.selectedRosterIds),
        ephemeralAgents: modal.ephemeralDrafts,
        initialMessage: modal.initialMessage.trim() || undefined
      });
      closeModal();
      await selectRoom(created.room.id);
    });
    return;
  }
  if (modal.kind === "roster") {
    const editing = modal.editingAgent;
    const editorFormHtml = editing ? `
        <div class="cast-card" style="background:var(--bg-subtle);">
          <div style="font-weight:700;">${editing.id ? "编辑角色" : "新增角色库成员"}</div>
          <div class="grid-2">
            <div class="field"><label>名字（用于 @点名）</label><input id="ag-name" value="${escapeHtml(editing.name ?? "")}" /></div>
            <div class="field"><label>头衔</label><input id="ag-title" value="${escapeHtml(editing.title ?? "")}" /></div>
          </div>
          <div class="grid-2">
            <div class="field"><label>头像 Emoji</label><input id="ag-avatar" value="${escapeHtml(editing.avatar ?? "\uD83E\uDD16")}" /></div>
            <div class="field"><label>代表色 (#hex)</label><input id="ag-color" value="${escapeHtml(editing.color ?? "#2563eb")}" /></div>
          </div>
          <div class="field">
            <label>专长关键词（逗号分隔）</label>
            <input id="ag-strengths" value="${escapeHtml((editing.strengths ?? []).join(", "))}" />
          </div>
          <div class="field">
            <label>角色系统提示词（System Prompt）</label>
            <textarea id="ag-prompt" rows="3">${escapeHtml(editing.systemPrompt ?? "")}</textarea>
          </div>
          ${buildProviderModelSelectHtml(editing.providerId, editing.model, "ag")}
          <label style="font-size:13px;display:inline-flex;align-items:center;gap:6px;">
            <input type="checkbox" id="ag-web" ${editing.allowWebSearch ? "checked" : ""} /> 允许该角色自主调用联网搜索与网页抓取工具
          </label>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button class="btn btn-sm" id="btn-cancel-ag">取消</button>
            <button class="btn btn-sm btn-primary" id="btn-save-ag">保存角色</button>
          </div>
        </div>
      ` : "";
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel">
          <div class="modal-header">
            <span>\uD83C\uDFAD 角色库管理（跨群复用）</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-sm btn-primary" id="btn-new-ag">＋ 新建自定义角色</button>
              <div style="display:flex;gap:6px;">
                <a class="btn btn-sm" href="/api/roster/export" target="_blank" style="text-decoration:none;">⬇️ 导出 JSON</a>
                <label class="btn btn-sm" style="cursor:pointer;">
                  ⬆️ 导入 JSON
                  <input type="file" id="roster-import-file" accept=".json" style="display:none;" />
                </label>
              </div>
            </div>
            ${editorFormHtml}
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${state.roster.map((agent) => `
                  <div class="cast-card">
                    <div class="cast-card-top">
                      <div class="cast-identity">
                        <span class="msg-avatar" style="width:30px;height:30px;font-size:16px;background:${escapeHtml(agent.color)};">${escapeHtml(agent.avatar)}</span>
                        <div>
                          <strong>${escapeHtml(agent.name)}</strong> · <span style="font-size:12px;color:var(--text-secondary);">${escapeHtml(agent.title)}</span>
                          ${agent.allowWebSearch ? `<span class="msg-badge">\uD83C\uDF10 联网</span>` : ""}
                          ${agent.model ? `<span class="msg-badge">${escapeHtml(agent.model)}</span>` : ""}
                        </div>
                      </div>
                      <div style="display:flex;gap:6px;">
                        <button class="btn btn-sm" data-edit-roster="${escapeHtml(agent.id)}">编辑</button>
                        <button class="btn btn-sm" style="color:var(--danger);" data-del-roster="${escapeHtml(agent.id)}">删除</button>
                      </div>
                    </div>
                    <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(agent.systemPrompt)}</div>
                  </div>
                `).join("")}
            </div>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#btn-new-ag")?.addEventListener("click", () => {
      modal.editingAgent = {
        name: "",
        avatar: "\uD83E\uDD16",
        color: "#2563eb",
        title: "",
        systemPrompt: "",
        strengths: [],
        allowWebSearch: false
      };
      renderModal();
    });
    modalRootEl.querySelector("#btn-cancel-ag")?.addEventListener("click", () => {
      modal.editingAgent = null;
      renderModal();
    });
    bindProviderModelAutoFill(modalRootEl, "ag");
    modalRootEl.querySelector("#btn-save-ag")?.addEventListener("click", async () => {
      const name = modalRootEl.querySelector("#ag-name").value.trim();
      const title = modalRootEl.querySelector("#ag-title").value.trim();
      const avatar = modalRootEl.querySelector("#ag-avatar").value.trim() || "\uD83E\uDD16";
      const color = modalRootEl.querySelector("#ag-color").value.trim() || "#2563eb";
      const strengths = modalRootEl.querySelector("#ag-strengths").value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
      const systemPrompt = modalRootEl.querySelector("#ag-prompt").value.trim();
      const providerId = modalRootEl.querySelector("#ag-provider").value || null;
      const modelName = modalRootEl.querySelector("#ag-model").value.trim() || null;
      const allowWebSearch = modalRootEl.querySelector("#ag-web").checked;
      if (!name || !systemPrompt) {
        notifyToast("请填写角色名字与系统提示词", true);
        return;
      }
      if (editing?.id) {
        const res = await apiClient.updateAgent(editing.id, {
          name,
          title: title || "专家顾问",
          avatar,
          color,
          strengths,
          systemPrompt,
          providerId,
          model: modelName,
          allowWebSearch
        });
        state.roster = res.roster;
      } else {
        const res = await apiClient.createRosterAgent({
          name,
          title: title || "专家顾问",
          avatar,
          color,
          strengths,
          systemPrompt,
          providerId,
          model: modelName,
          allowWebSearch
        });
        state.roster = res.roster;
      }
      modal.editingAgent = null;
      renderLeftSidebar();
      renderModal();
    });
    modalRootEl.querySelectorAll("[data-edit-roster]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = state.roster.find((item) => item.id === btn.dataset.editRoster);
        if (found) {
          modal.editingAgent = { ...found };
          renderModal();
        }
      });
    });
    modalRootEl.querySelectorAll("[data-del-roster]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("确定从角色库删除该角色吗？")) {
          return;
        }
        const res = await apiClient.deleteRosterAgent(btn.dataset.delRoster);
        state.roster = res.roster;
        renderLeftSidebar();
        renderModal();
      });
    });
    modalRootEl.querySelector("#roster-import-file")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) {
        return;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed.agents ?? [];
        const res = await apiClient.importRoster(list);
        state.roster = res.roster;
        notifyToast(`成功导入 ${res.importedCount} 位角色`);
        renderLeftSidebar();
        renderModal();
      } catch {
        notifyToast("JSON 文件格式解析失败", true);
      }
    });
    return;
  }
  if (modal.kind === "settings" && state.settings) {
    const settings = state.settings;
    const enabledProviders = state.providers.filter((prov) => prov.enabled);
    const editingProv = modal.editingProvider;
    const provEditorHtml = editingProv ? `
        <div class="cast-card" style="background:var(--bg-subtle);">
          <div style="font-weight:700;">${editingProv.id ? `配置供应商：${escapeHtml(editingProv.name ?? "")}` : "新增自定义/中转供应商"}</div>
          <div class="grid-2">
            <div class="field"><label>显示名称</label><input id="pr-name" value="${escapeHtml(editingProv.name ?? "")}" /></div>
            <div class="field">
              <label>接口协议</label>
              <select id="pr-protocol">
                <option value="openai" ${editingProv.protocol === "openai" ? "selected" : ""}>OpenAI 兼容 (/chat/completions)</option>
                <option value="anthropic" ${editingProv.protocol === "anthropic" ? "selected" : ""}>Anthropic Claude (/v1/messages)</option>
                <option value="gemini" ${editingProv.protocol === "gemini" ? "selected" : ""}>Google Gemini</option>
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="field"><label>Base URL</label><input id="pr-url" value="${escapeHtml(editingProv.baseUrl ?? "https://api.openai.com/v1")}" /></div>
            <div class="field"><label>API Key</label><input id="pr-key" type="password" value="${escapeHtml(editingProv.apiKey ?? "")}" placeholder="输入密钥" /></div>
          </div>
          <div class="field">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <label>常用模型列表（逗号分隔）</label>
              <div style="display:flex;gap:10px;align-items:center;">
                <button class="link-btn" type="button" id="btn-test-pr-conn">⚡ 测试连通</button>
                <button class="link-btn" type="button" id="btn-fetch-pr-models">\uD83D\uDD04 在线拉取可用模型</button>
              </div>
            </div>
            <input id="pr-models" value="${escapeHtml((editingProv.models ?? []).join(", "))}" placeholder="deepseek-flash, deepseek-v4-pro" />
          </div>
          <label style="font-size:13px;display:inline-flex;align-items:center;gap:6px;">
            <input type="checkbox" id="pr-enabled" ${editingProv.enabled !== false ? "checked" : ""} /> 启用该供应商
          </label>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button class="btn btn-sm" id="btn-cancel-pr">取消</button>
            <button class="btn btn-sm btn-primary" id="btn-save-pr">保存供应商</button>
          </div>
        </div>
      ` : "";
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel">
          <div class="modal-header">
            <span>⚙️ 模型接入与全局控场设置</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>1. 多模型供应商列表（支持同群异构模型混搭 & 环境变量自动发现）</strong>
              <button class="btn btn-sm" id="btn-add-provider">＋ 添加中转站 / 供应商</button>
            </div>
            ${provEditorHtml}
            <div style="display:flex;flex-direction:column;gap:6px;">
              ${state.providers.map((prov) => `
                  <div class="cast-card">
                    <div class="cast-card-top">
                      <div>
                        <strong>${escapeHtml(prov.name)}</strong>
                        <span class="msg-badge">${escapeHtml(prov.protocol)}</span>
                        ${prov.fromEnv ? `<span class="msg-badge" style="color:var(--success);">环境变量已识别</span>` : ""}
                        ${prov.enabled ? `<span class="msg-badge" style="color:var(--accent);">已启用</span>` : `<span class="msg-badge">未启用</span>`}
                      </div>
                      <div style="display:flex;gap:6px;">
                        ${prov.protocol !== "demo" ? `<button class="btn btn-sm" data-edit-prov="${escapeHtml(prov.id)}">配置密钥/模型</button>` : ""}
                        ${!BUILTIN_PROVIDER_IDS.includes(prov.id) ? `<button class="btn btn-sm" style="color:var(--danger);" data-del-prov="${escapeHtml(prov.id)}">删除</button>` : ""}
                      </div>
                    </div>
                    <div style="font-size:12px;color:var(--text-muted);">模型：${escapeHtml(prov.models.join(", "))}</div>
                  </div>
                `).join("")}
            </div>

            <hr style="border:none;border-top:1px solid var(--border-color);width:100%;" />
            <strong>2. 全局默认模型与隐式调度器模型</strong>
            <div class="grid-2">
              <div class="field">
                <label>全局默认供应商</label>
                <select id="st-def-prov">
                  ${enabledProviders.map((prov) => `<option value="${escapeHtml(prov.id)}" ${prov.id === settings.defaultProviderId ? "selected" : ""}>${escapeHtml(prov.name)}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label>全局默认模型名</label>
                <input id="st-def-model" list="st-def-model-list" value="${escapeHtml(settings.defaultModel)}" />
                <datalist id="st-def-model-list">
                  ${(enabledProviders.find((prov) => prov.id === settings.defaultProviderId)?.models ?? []).map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("")}
                </datalist>
              </div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label>幕后调度器（Moderator）供应商</label>
                <select id="st-mod-prov">
                  ${enabledProviders.map((prov) => `<option value="${escapeHtml(prov.id)}" ${prov.id === settings.moderatorProviderId ? "selected" : ""}>${escapeHtml(prov.name)}</option>`).join("")}
                </select>
              </div>
              <div class="field">
                <label>幕后调度器轻量模型名</label>
                <input id="st-mod-model" list="st-mod-model-list" value="${escapeHtml(settings.moderatorModel)}" />
                <datalist id="st-mod-model-list">
                  ${(enabledProviders.find((prov) => prov.id === settings.moderatorProviderId)?.models ?? []).map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("")}
                </datalist>
              </div>
            </div>

            <div class="grid-2">
              <div class="field">
                <label>默认单轮连续接力上限</label>
                <input id="st-max-relay" type="number" min="1" max="30" value="${settings.defaultMaxRelayTurns}" />
              </div>
              <div class="field">
                <label>自动阶段摘要触发消息数阈值</label>
                <input id="st-sum-thresh" type="number" min="8" max="200" value="${settings.contextSummaryThreshold}" />
              </div>
            </div>

            <div class="grid-2">
              <div class="field">
                <label>联网查证搜索引擎后端</label>
                <select id="st-search-backend">
                  <option value="auto" ${settings.searchBackend === "auto" ? "selected" : ""}>自动（有 Key 走 API，无 Key 走免密钥搜索）</option>
                  <option value="tavily" ${settings.searchBackend === "tavily" ? "selected" : ""}>Tavily Search API</option>
                  <option value="serper" ${settings.searchBackend === "serper" ? "selected" : ""}>Serper (Google)</option>
                  <option value="exa" ${settings.searchBackend === "exa" ? "selected" : ""}>Exa AI Search</option>
                  <option value="duckduckgo" ${settings.searchBackend === "duckduckgo" ? "selected" : ""}>DuckDuckGo 免密钥检索</option>
                </select>
              </div>
              <div class="field">
                <label>搜索服务 API Key（可选）</label>
                <input id="st-search-key" type="password" value="${escapeHtml(settings.searchApiKey)}" placeholder="tvly-...（免密钥模式可留空）" />
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">关闭</button>
            <button class="btn btn-primary" id="btn-save-settings">保存全局设置</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#btn-add-provider")?.addEventListener("click", () => {
      modal.editingProvider = {
        name: "",
        protocol: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        models: ["deepseek-flash"],
        enabled: true
      };
      renderModal();
    });
    modalRootEl.querySelector("#st-def-prov")?.addEventListener("change", (event) => {
      const nextProvId = event.target.value;
      const chosen = state.providers.find((prov) => prov.id === nextProvId);
      const modelEl = modalRootEl.querySelector("#st-def-model");
      const listEl = modalRootEl.querySelector("#st-def-model-list");
      if (chosen && modelEl) {
        modelEl.value = chosen.models[0] ?? "";
      }
      if (listEl) {
        listEl.innerHTML = (chosen?.models ?? []).map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("");
      }
    });
    modalRootEl.querySelector("#st-mod-prov")?.addEventListener("change", (event) => {
      const nextProvId = event.target.value;
      const chosen = state.providers.find((prov) => prov.id === nextProvId);
      const modelEl = modalRootEl.querySelector("#st-mod-model");
      const listEl = modalRootEl.querySelector("#st-mod-model-list");
      if (chosen && modelEl) {
        modelEl.value = chosen.models[0] ?? "";
      }
      if (listEl) {
        listEl.innerHTML = (chosen?.models ?? []).map((modelItem) => `<option value="${escapeHtml(modelItem)}"></option>`).join("");
      }
    });
    modalRootEl.querySelectorAll("[data-edit-prov]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = state.providers.find((prov) => prov.id === btn.dataset.editProv);
        if (target) {
          modal.editingProvider = { ...target };
          renderModal();
        }
      });
    });
    modalRootEl.querySelectorAll("[data-del-prov]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiClient.deleteProvider(btn.dataset.delProv);
        state.providers = res.providers;
        renderModal();
      });
    });
    modalRootEl.querySelector("#btn-cancel-pr")?.addEventListener("click", () => {
      modal.editingProvider = null;
      renderModal();
    });
    modalRootEl.querySelector("#btn-test-pr-conn")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      const protocol = modalRootEl.querySelector("#pr-protocol").value;
      const baseUrl = modalRootEl.querySelector("#pr-url").value.trim();
      const apiKey = modalRootEl.querySelector("#pr-key").value;
      const firstModel = modalRootEl.querySelector("#pr-models").value.split(/[,，]/).map((item) => item.trim()).filter(Boolean)[0];
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = "⏳ 测试中…";
      try {
        const res = await apiClient.testProviderConnection({
          id: editingProv?.id,
          protocol,
          baseUrl,
          apiKey,
          model: firstModel
        });
        notifyToast(`✅ 连通正常 · ${res.model} (${res.latencyMs}ms)`);
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    });
    modalRootEl.querySelector("#btn-fetch-pr-models")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      const protocol = modalRootEl.querySelector("#pr-protocol").value;
      const baseUrl = modalRootEl.querySelector("#pr-url").value.trim();
      const apiKey = modalRootEl.querySelector("#pr-key").value;
      const modelsInput = modalRootEl.querySelector("#pr-models");
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = "⏳ 正在拉取…";
      try {
        const res = await apiClient.fetchProviderModels({
          id: editingProv?.id,
          protocol,
          baseUrl,
          apiKey
        });
        if (res.models.length === 0) {
          notifyToast("接口返回模型列表为空，请手动填写", true);
        } else {
          modelsInput.value = res.models.join(", ");
          notifyToast(`已从服务端拉取 ${res.models.length} 个可用模型`);
        }
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    });
    modalRootEl.querySelector("#btn-save-pr")?.addEventListener("click", async () => {
      const name = modalRootEl.querySelector("#pr-name").value.trim();
      const protocol = modalRootEl.querySelector("#pr-protocol").value;
      const baseUrl = modalRootEl.querySelector("#pr-url").value.trim();
      const apiKey = modalRootEl.querySelector("#pr-key").value;
      const models = modalRootEl.querySelector("#pr-models").value.split(/[,，]/).map((item) => item.trim()).filter(Boolean);
      const enabled = modalRootEl.querySelector("#pr-enabled").checked;
      const res = await apiClient.upsertProvider({
        id: editingProv?.id,
        name: name || "自定义服务",
        protocol,
        baseUrl,
        apiKey,
        models: models.length > 0 ? models : ["deepseek-flash"],
        enabled
      });
      state.providers = res.providers;
      modal.editingProvider = null;
      notifyToast("供应商配置已更新");
      renderModal();
    });
    modalRootEl.querySelector("#btn-save-settings")?.addEventListener("click", async () => {
      const res = await apiClient.saveSettings({
        defaultProviderId: modalRootEl.querySelector("#st-def-prov").value,
        defaultModel: modalRootEl.querySelector("#st-def-model").value.trim(),
        moderatorProviderId: modalRootEl.querySelector("#st-mod-prov").value,
        moderatorModel: modalRootEl.querySelector("#st-mod-model").value.trim(),
        defaultMaxRelayTurns: Number(modalRootEl.querySelector("#st-max-relay").value),
        contextSummaryThreshold: Number(modalRootEl.querySelector("#st-sum-thresh").value),
        searchBackend: modalRootEl.querySelector("#st-search-backend").value,
        searchApiKey: modalRootEl.querySelector("#st-search-key").value
      });
      state.settings = res.settings;
      notifyToast("全局设置已保存");
      closeModal();
    });
    return;
  }
  if (modal.kind === "edit_cast_agent") {
    const agent = modal.agent;
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel" style="max-width:560px;">
          <div class="modal-header">
            <span>⚙️ 调整角色配置：${escapeHtml(agent.avatar)} ${escapeHtml(agent.name)}</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div class="grid-2">
              <div class="field"><label>名字</label><input id="ec-name" value="${escapeHtml(agent.name)}" /></div>
              <div class="field"><label>头衔</label><input id="ec-title" value="${escapeHtml(agent.title)}" /></div>
            </div>
            <div class="grid-2">
              <div class="field">
                <label>专长关键词（逗号分隔）</label>
                <input id="ec-strengths" value="${escapeHtml((agent.strengths ?? []).join(", "))}" />
              </div>
              <div class="field">
                <label>发散温度 Temperature (0 ~ 1.5)</label>
                <input id="ec-temp" type="number" min="0" max="1.5" step="0.1" value="${agent.temperature}" />
              </div>
            </div>
            <div class="field">
              <label>角色系统提示词</label>
              <textarea id="ec-prompt" rows="4">${escapeHtml(agent.systemPrompt)}</textarea>
            </div>
            ${buildProviderModelSelectHtml(agent.providerId, agent.model, "ec")}
            <label style="font-size:13px;display:inline-flex;align-items:center;gap:6px;">
              <input type="checkbox" id="ec-web" ${agent.allowWebSearch ? "checked" : ""} /> 允许联网查证
            </label>
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">取消</button>
            <button class="btn btn-primary" id="btn-save-cast-agent">保存更改</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    bindProviderModelAutoFill(modalRootEl, "ec");
    modalRootEl.querySelector("#btn-save-cast-agent")?.addEventListener("click", async () => {
      try {
        const rawTemp = Number(modalRootEl.querySelector("#ec-temp").value);
        const temperature = Number.isFinite(rawTemp) ? Math.max(0, Math.min(1.5, rawTemp)) : agent.temperature;
        const strengths = modalRootEl.querySelector("#ec-strengths").value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
        const res = await apiClient.updateAgent(agent.id, {
          name: modalRootEl.querySelector("#ec-name").value.trim() || agent.name,
          title: modalRootEl.querySelector("#ec-title").value.trim() || agent.title,
          strengths,
          temperature,
          systemPrompt: modalRootEl.querySelector("#ec-prompt").value.trim() || agent.systemPrompt,
          providerId: modalRootEl.querySelector("#ec-provider").value || null,
          model: modalRootEl.querySelector("#ec-model").value.trim() || null,
          allowWebSearch: modalRootEl.querySelector("#ec-web").checked
        });
        state.roster = res.roster;
        if (state.activeRoomId) {
          await selectRoom(state.activeRoomId);
        }
        closeModal();
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
    return;
  }
  if (modal.kind === "fork_room") {
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel" style="max-width:540px;">
          <div class="modal-header">
            <span>\uD83C\uDF3F 从节点 #${modal.message.seq} 派生平行分支群聊</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
              原群聊保持完整无损；新分支群聊将完整继承截至 <strong>#${modal.message.seq}（${escapeHtml(modal.message.senderName)}）</strong> 的在场阵容、历史对话以及该时间点的共享文档快照，方便平行对比不同假设或路线。
            </div>
            <div class="field">
              <label>分支群聊标题</label>
              <input id="fk-title" value="${escapeHtml(modal.title)}" />
            </div>
            <div class="field">
              <label>分支首条引导消息（可选，填写后自动在新分支发起讨论）</label>
              <textarea id="fk-msg" rows="3" placeholder="例如：如果我们换一条技术路径，假设禁止引入外部中间件，方案该如何重构？">${escapeHtml(modal.initialMessage)}</textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">取消</button>
            <button class="btn btn-primary" id="btn-confirm-fork">\uD83C\uDF3F 创建并进入分支</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#btn-confirm-fork")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      const titleVal = modalRootEl.querySelector("#fk-title").value.trim();
      const msgVal = modalRootEl.querySelector("#fk-msg").value.trim();
      btn.disabled = true;
      try {
        const res = await apiClient.forkRoom(modal.roomId, {
          upToMessageId: modal.message.id,
          title: titleVal || undefined,
          initialMessage: msgVal || undefined
        });
        closeModal();
        await selectRoom(res.room.id);
        notifyToast(`已创建分支群聊「${res.room.title}」`);
      } catch (error) {
        btn.disabled = false;
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
    return;
  }
  if (modal.kind === "add_ephemeral_to_room") {
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel" style="max-width:540px;">
          <div class="modal-header">
            <span>✨ 临时捏一位特邀角色入群</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div style="font-size:12px;color:var(--text-secondary);">
              临时角色默认仅存活于当前群聊（不污染全局角色库），后续若表现惊艳可一键收编进角色库。
            </div>
            <div class="grid-2">
              <div class="field"><label>名字</label><input id="ep-name" placeholder="如：王安全" /></div>
              <div class="field"><label>头衔</label><input id="ep-title" placeholder="如：渗透测试专家" /></div>
            </div>
            <div class="grid-2">
              <div class="field"><label>头像 Emoji</label><input id="ep-avatar" value="\uD83D\uDD75️" /></div>
              <div class="field"><label>代表色</label><input id="ep-color" value="#0891b2" /></div>
            </div>
            <div class="field">
              <label>角色设定与立场要求</label>
              <textarea id="ep-prompt" rows="3" placeholder="你是专注于权限绕过与输入注入审计的安全专家……"></textarea>
            </div>
            ${buildProviderModelSelectHtml(null, null, "ep")}
            <label style="font-size:13px;display:inline-flex;align-items:center;gap:6px;">
              <input type="checkbox" id="ep-web" checked /> 允许联网查证
            </label>
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">取消</button>
            <button class="btn btn-primary" id="btn-confirm-ep">拉入本群</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    bindProviderModelAutoFill(modalRootEl, "ep");
    modalRootEl.querySelector("#btn-confirm-ep")?.addEventListener("click", async () => {
      const name = modalRootEl.querySelector("#ep-name").value.trim();
      const systemPrompt = modalRootEl.querySelector("#ep-prompt").value.trim();
      if (!name || !systemPrompt) {
        notifyToast("请填写名字与角色设定", true);
        return;
      }
      const res = await apiClient.addCastMember(modal.roomId, {
        ephemeralAgent: {
          name,
          title: modalRootEl.querySelector("#ep-title").value.trim() || "特邀顾问",
          avatar: modalRootEl.querySelector("#ep-avatar").value.trim() || "✨",
          color: modalRootEl.querySelector("#ep-color").value.trim() || "#0891b2",
          systemPrompt,
          providerId: modalRootEl.querySelector("#ep-provider").value || null,
          model: modalRootEl.querySelector("#ep-model").value.trim() || null,
          allowWebSearch: modalRootEl.querySelector("#ep-web").checked
        }
      });
      const idx = state.rooms.findIndex((item) => item.id === modal.roomId);
      if (idx >= 0) {
        state.rooms[idx] = res.room;
      }
      closeModal();
      renderRoomStage();
    });
    return;
  }
  if (modal.kind === "rollback_confirm") {
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel" style="max-width:520px;">
          <div class="modal-header">
            <span>${modal.mode === "edit" ? "✏️ 编辑消息并从此处重新接力" : "⏪ 回退群聊时间线"}</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div style="font-size:13px;color:var(--text-secondary);">
              将裁剪自 <strong>#${modal.message.seq}（${escapeHtml(modal.message.senderName)}）</strong> 起的后续对话，保持单时间线干净清晰。
            </div>
            ${modal.mode === "edit" ? `
                  <div class="field">
                    <label>修改后的发言内容</label>
                    <textarea id="rb-content" rows="3">${escapeHtml(modal.editedContent)}</textarea>
                  </div>
                ` : ""}
            ${modal.affectedArtifacts > 0 ? `
                  <label class="cast-card" style="background:var(--warning-soft);border-color:#fde68a;cursor:pointer;">
                    <div style="display:flex;align-items:center;gap:8px;">
                      <input type="checkbox" id="rb-artifacts" ${modal.rollbackArtifacts ? "checked" : ""} />
                      <strong>同步将期间修订过的 ${modal.affectedArtifacts} 份共享文档回滚至该节点前的历史快照</strong>
                    </div>
                  </label>
                ` : ""}
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">取消</button>
            <button class="btn btn-primary" id="btn-confirm-rb">确认执行</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#btn-confirm-rb")?.addEventListener("click", async () => {
      const newContent = modal.mode === "edit" ? modalRootEl.querySelector("#rb-content").value.trim() : undefined;
      if (modal.mode === "edit" && !newContent) {
        notifyToast("编辑后的内容不能为空", true);
        return;
      }
      const rbCheck = modalRootEl.querySelector("#rb-artifacts");
      const rollbackArtifacts = rbCheck ? rbCheck.checked : false;
      closeModal();
      await apiClient.rollbackToMessage(modal.roomId, modal.message.id, {
        newHostContent: newContent,
        rollbackArtifacts
      });
    });
    return;
  }
  if (modal.kind === "edit_room") {
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel" style="max-width:560px;">
          <div class="modal-header">
            <span>✏️ 编辑群聊议题与控场参数</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body">
            <div class="grid-2">
              <div class="field">
                <label>群聊标题</label>
                <input id="er-title" value="${escapeHtml(modal.title)}" />
              </div>
              <div class="field">
                <label>单轮自动接力发言上限（1 ~ 30 条）</label>
                <input id="er-max-turns" type="number" min="1" max="30" value="${modal.maxRelayTurns}" />
              </div>
            </div>
            <div class="field">
              <label>讨论与控场协议</label>
              <select id="er-mode">
                <option value="free" ${modal.discussionMode === "free" ? "selected" : ""}>\uD83D\uDCAC 自由交锋（智能调度按需唤醒）</option>
                <option value="council" ${modal.discussionMode === "council" ? "selected" : ""}>\uD83C\uDFDB️ 议会盲答（首轮互不可见独立盲答 + 主笔合议）</option>
                <option value="debate" ${modal.discussionMode === "debate" ? "selected" : ""}>⚔️ 红蓝辩论（正反交替质询与压力测试）</option>
                <option value="round_robin" ${modal.discussionMode === "round_robin" ? "selected" : ""}>\uD83D\uDD04 全员轮询（按在场阵容顺序依次表态）</option>
              </select>
            </div>
            <div class="field">
              <label>议题背景与目标（更新后将实时同步至全体在场角色的上下文）</label>
              <textarea id="er-topic" rows="4">${escapeHtml(modal.topic)}</textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn" id="modal-cancel">取消</button>
            <button class="btn btn-primary" id="btn-save-edit-room">保存修改</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#modal-cancel")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#btn-save-edit-room")?.addEventListener("click", async () => {
      const nextTitle = modalRootEl.querySelector("#er-title").value.trim();
      const nextTopic = modalRootEl.querySelector("#er-topic").value.trim();
      const nextMode = modalRootEl.querySelector("#er-mode").value;
      const nextMaxTurns = Number(modalRootEl.querySelector("#er-max-turns").value) || 6;
      if (!nextTitle || !nextTopic) {
        notifyToast("群聊标题与议题不能为空", true);
        return;
      }
      try {
        const res = await apiClient.updateRoom(modal.roomId, {
          title: nextTitle,
          topic: nextTopic,
          discussionMode: nextMode,
          maxRelayTurns: nextMaxTurns
        });
        const idx = state.rooms.findIndex((item) => item.id === modal.roomId);
        if (idx >= 0) {
          state.rooms[idx] = res.room;
        }
        closeModal();
        renderRoomStage();
        notifyToast("群聊议题与控场参数已更新");
      } catch (error) {
        notifyToast(error instanceof Error ? error.message : String(error), true);
      }
    });
    return;
  }
  if (modal.kind === "guide") {
    modalRootEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-panel" style="max-width:740px;">
          <div class="modal-header">
            <span>\uD83D\uDCD6 Roundtable 圆桌快速上手与控场指南</span>
            <button class="link-btn" id="modal-close">关闭 ✕</button>
          </div>
          <div class="modal-body md-content" style="gap:12px;">
            <div class="guide-section">
              <h3>\uD83D\uDE80 1. 三步开启多智能体协作</h3>
              <ul>
                <li><strong>零配置即刻体验</strong>：默认启用「内置离线演练引擎」，无需填写任何密钥即可直接点击<strong>新建群聊</strong>套用场景模板体验全链路。</li>
                <li><strong>接入真实大模型</strong>：点击左下角 <code>⚙️ 模型与设置</code>，任选 OpenAI / Claude / Gemini / DeepSeek / 百炼 Qwen / Kimi / 智谱 / 硅基流动 / Ollama 填入 API Key，支持 <code>\uD83D\uDD04 在线拉取可用模型</code> 与 <code>⚡ 测试连通</code>。</li>
                <li><strong>黄金异构混搭配方</strong>：将「全局默认模型」设为强推理主力模型（如 <code>deepseek-v4-pro</code> / <code>gpt-6.2-sol</code> / <code>claude-sonnet-5-5</code>），将「幕后调度器模型」设为高速轻量模型（如 <code>deepseek-flash</code> / <code>gpt-6-luna</code>），兼顾深度与低延迟。</li>
              </ul>
            </div>
            <div class="guide-section">
              <h3>\uD83E\uDDED 2. 四种讨论与控场协议怎么选？（支持中途一键切换）</h3>
              <div class="md-table-wrap">
                <table class="md-table">
                  <thead>
                    <tr><th>模式</th><th>核心机制</th><th>最适用场景</th></tr>
                  </thead>
                  <tbody>
                    <tr><td><strong>\uD83D\uDCAC 自由交锋</strong></td><td>支持 <code>@点名</code>（防双人乒乓死循环）；无点名时由调度器结合阶段摘要与文档状态按需唤醒</td><td>日常方案打磨、开放式追问、渐进式写文档</td></tr>
                    <tr><td><strong>\uD83C\uDFDB️ 议会盲答</strong></td><td>首轮全员在<strong>互不可见隔离态下并发</strong>独立盲答（防从众且提速），随后主笔横向合议裁定</td><td>重大技术选型、架构评审，消除顺从与锚定偏见</td></tr>
                    <tr><td><strong>⚔️ 红蓝辩论</strong></td><td>显式分配 <code>\uD83D\uDFE6 正方建构</code> 与 <code>\uD83D\uDFE5 反方质询</code> 多轮交替抗辩，末棒主笔 <code>⚖️ 辩论收敛</code></td><td>MVP 假设验证、安全与极端边界压力测试</td></tr>
                    <tr><td><strong>\uD83D\uDD04 全员轮询</strong></td><td>零额外调度开销，按在场阵容顺序每人依次发言一轮</td><td>快速头脑风暴、全员逐一亮明核心原则</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div class="guide-section">
              <h3>\uD83C\uDF9B️ 3. 高效控场、代码附件、平行分支与共享文档技巧</h3>
              <ul>
                <li><strong>定向点名与代码/日志附件</strong>：输入 <code>@</code> 唤起成员菜单（兼容中文连写与 <code>@全体</code>）；点击输入框左侧 <code>\uD83D\uDCCE 附件</code> 或直接拖拽本地源码、日志、配置文件进输入框即可供全体角色审阅。</li>
                <li><strong>引用追问与无损平行分支</strong>：悬停任意历史消息可点击 <code>\uD83D\uDCAC 引用追问</code> 定向深挖，或点击 <code>\uD83C\uDF3F 分支探索</code> 在原群聊毫发无损的前提下连同当时的文档快照派生新分支群聊。</li>
                <li><strong>柔和插话 vs 强停</strong>：发言接力途中直接发送新消息，当前角色自然说完本句后会自动清空旧队列围绕你的新指令重排；点击 <code>⏹ 立即停止</code> 则瞬间中断生成。</li>
                <li><strong>共享文档双模协同与 Token 治理</strong>：右侧支持 <code>⬆️ 导入 .md</code> 上传本地草稿供全员精确打补丁（<code>Ctrl/Cmd + S</code> 快存），回退消息支持<strong>同步回滚文档快照</strong>；长对话达条数或 10k Token 阈值会自动提炼阶段摘要。</li>
                <li><strong>单点故障自愈与断线重同步</strong>：单个模型超时或限流会自动暂停，可一键 <code>\uD83D\uDD04 重试</code>、<code>\uD83D\uDD00 临时换模重试</code> 或 <code>⏭️ 跳过该角色继续</code>；网络波动恢复后 SSE 会自动同步最新状态。</li>
              </ul>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn" id="btn-guide-settings">⚙️ 配置模型密钥</button>
            <button class="btn btn-primary" id="btn-guide-create">✨ 去新建圆桌群聊</button>
          </div>
        </div>
      </div>
    `;
    modalRootEl.querySelector("#modal-close")?.addEventListener("click", closeModal);
    modalRootEl.querySelector("#btn-guide-settings")?.addEventListener("click", () => {
      state.modal = { kind: "settings", editingProvider: null };
      renderModal();
    });
    modalRootEl.querySelector("#btn-guide-create")?.addEventListener("click", () => {
      openNewRoomModal();
    });
  }
}
function closeModal() {
  state.modal = { kind: "none" };
  modalRootEl.innerHTML = "";
}
function connectEventStream() {
  let hasConnectedOnce = false;
  const source = new EventSource("/api/events");
  source.onopen = async () => {
    const wasOffline = !state.sseConnected;
    state.sseConnected = true;
    if (hasConnectedOnce || wasOffline) {
      try {
        const fresh = await apiClient.bootstrap();
        state.settings = fresh.settings;
        state.providers = fresh.providers;
        state.roster = fresh.roster;
        state.rooms = fresh.rooms;
        if (state.activeRoomId && state.rooms.some((item) => item.id === state.activeRoomId)) {
          await selectRoom(state.activeRoomId);
        } else {
          renderRoomStage();
        }
      } catch {
        renderRoomHeader();
      }
    }
    hasConnectedOnce = true;
  };
  source.onerror = () => {
    if (state.sseConnected) {
      state.sseConnected = false;
      renderRoomHeader();
    }
  };
  source.onmessage = (rawEvent) => {
    try {
      const event = JSON.parse(rawEvent.data);
      handleServerEvent(event);
    } catch {
      return;
    }
  };
}
function handleServerEvent(event) {
  if (event.type === "room_updated") {
    const idx = state.rooms.findIndex((room) => room.id === event.room.id);
    if (idx >= 0) {
      state.rooms[idx] = event.room;
    } else {
      state.rooms.unshift(event.room);
    }
    renderLeftSidebar();
    if (event.room.id === state.activeRoomId) {
      renderRoomHeader();
      renderRelayBar();
      renderQuickMentions();
      if (state.drawerTab === "cast") {
        renderRightDrawer();
      }
    }
    return;
  }
  if (event.type === "message_created") {
    if (event.roomId !== state.activeRoomId) {
      state.unreadByRoom.set(event.roomId, (state.unreadByRoom.get(event.roomId) ?? 0) + 1);
      renderLeftSidebar();
      return;
    }
    if (!state.messages.some((msg) => msg.id === event.message.id)) {
      state.messages.push(event.message);
      patchSingleMessageInTimeline(event.message);
      if (event.message.senderType === "host") {
        scrollToTimelineBottom(true);
      }
      renderRelayBar();
    }
    return;
  }
  if (event.type === "message_delta") {
    if (event.roomId !== state.activeRoomId) {
      return;
    }
    const target = state.messages.find((msg) => msg.id === event.messageId);
    if (!target) {
      return;
    }
    if (event.contentDelta) {
      target.content += event.contentDelta;
    }
    if (event.reasoningDelta) {
      target.reasoning += event.reasoningDelta;
    }
    if (event.citation) {
      target.citations.push(event.citation);
    }
    if (event.artifactChange) {
      target.artifactChanges.push(event.artifactChange);
    }
    scheduleDeltaRender(target.id);
    return;
  }
  if (event.type === "message_completed") {
    if (event.roomId !== state.activeRoomId) {
      return;
    }
    pendingDeltaMessageIds.delete(event.message.id);
    const idx = state.messages.findIndex((msg) => msg.id === event.message.id);
    if (idx >= 0) {
      state.messages[idx] = event.message;
    } else {
      state.messages.push(event.message);
    }
    patchSingleMessageInTimeline(event.message);
    renderRoomHeader();
    renderRelayBar();
    return;
  }
  if (event.type === "message_deleted") {
    if (event.roomId !== state.activeRoomId) {
      return;
    }
    pendingDeltaMessageIds.delete(event.messageId);
    state.messages = state.messages.filter((msg) => msg.id !== event.messageId);
    const existingNode = timelineEl.querySelector(`[data-msg-id="${CSS.escape(event.messageId)}"]`);
    if (existingNode) {
      existingNode.remove();
    }
    renderRelayBar();
    return;
  }
  if (event.type === "messages_truncated") {
    if (event.roomId !== state.activeRoomId) {
      return;
    }
    state.messages = state.messages.filter((msg) => msg.seq < event.fromSeqInclusive);
    renderTimeline();
    return;
  }
  if (event.type === "artifact_updated") {
    if (event.roomId !== state.activeRoomId) {
      return;
    }
    const idx = state.artifacts.findIndex((doc) => doc.id === event.artifact.id);
    if (idx >= 0) {
      state.artifacts[idx] = event.artifact;
    } else {
      state.artifacts.push(event.artifact);
    }
    if (!state.activeArtifactId) {
      state.activeArtifactId = event.artifact.id;
    }
    if (state.docMode !== "edit") {
      if (state.activeArtifactId === event.artifact.id) {
        syncDocEditorDraftFromActive();
      }
      renderRightDrawer();
    }
    renderQuickMentions();
    return;
  }
  if (event.type === "artifacts_reloaded") {
    if (event.roomId !== state.activeRoomId) {
      return;
    }
    state.artifacts = event.artifacts;
    if (state.activeArtifactId && !state.artifacts.some((doc) => doc.id === state.activeArtifactId)) {
      state.activeArtifactId = state.artifacts[0]?.id ?? null;
    }
    syncDocEditorDraftFromActive();
    renderRightDrawer();
    renderQuickMentions();
    return;
  }
  if (event.type === "summary_updated") {
    if (event.roomId === state.activeRoomId) {
      state.stageSummary = event.summary;
      renderSummaryBanner();
    }
  }
}
async function bootstrapApp() {
  mountSkeleton();
  try {
    const initial = await apiClient.bootstrap();
    state.settings = initial.settings;
    state.providers = initial.providers;
    state.roster = initial.roster;
    state.rooms = initial.rooms;
    connectEventStream();
    if (state.rooms.length > 0) {
      await selectRoom(state.rooms[0].id);
    } else {
      renderRoomStage();
    }
  } catch (error) {
    notifyToast(error instanceof Error ? error.message : String(error), true);
  }
}
bootstrapApp();
