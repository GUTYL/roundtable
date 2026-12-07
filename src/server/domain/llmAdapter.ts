import type { Agent, Artifact, Message, ProviderConfig, Room } from "../../shared/types";
import type { ProjectedTurn } from "./projection";

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCallRequest {
  callId: string;
  name: string;
  argumentsJson: string;
}

export interface StreamTurnParams {
  provider: ProviderConfig;
  model: string;
  temperature: number;
  systemInstruction: string;
  turns: ProjectedTurn[];
  tools: ToolDefinition[];
  executeTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  onContentDelta: (delta: string) => boolean | void;
  onReasoningDelta: (delta: string) => void;
  onUsageTokens?: (tokens: number) => void;
  signal: AbortSignal;
  demoContext?: {
    room: Room;
    speakingAgent: Agent;
    cast: Agent[];
    messages: Message[];
    artifacts: Artifact[];
    phaseTag?: string;
    isBlindCouncil?: boolean;
  };
}

export function estimateTokenCount(text: string): number {
  if (!text) {
    return 0;
  }
  let cjkCount = 0;
  let otherChars = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x2e80 && code <= 0x9fff) {
      cjkCount += 1;
    } else {
      otherChars += 1;
    }
  }
  return Math.max(1, Math.round(cjkCount * 0.65 + otherChars / 3.8));
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const DSML_TAG_OPEN_REGEX = /<\s*\/?\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}/i;
const DSML_PARTIAL_TAIL_REGEX =
  /^<\s*\/?\s*[|｜]{0,2}\s*(?:D(?:S(?:M(?:L(?:\s*[|｜]{0,2})?)?)?)?)?$/i;
const DSML_CLOSE_CONTAINER_REGEX =
  /<\/\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*(?:function_calls|calls)\s*>/i;

export function parseDsmlToolCalls(rawDsml: string, round = 0): ToolCallRequest[] {
  if (!rawDsml) {
    return [];
  }
  const invokeRegex =
    /<\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*invoke\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*invoke\s*>/gi;
  const paramRegex =
    /<\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*parameter\s+name="([^"]+)"([^>]*)>([\s\S]*?)<\/\s*[|｜]{1,2}\s*DSML\s*[|｜]{1,2}\s*parameter\s*>/gi;

  const calls: ToolCallRequest[] = [];
  let invokeIdx = 0;
  for (const invMatch of rawDsml.matchAll(invokeRegex)) {
    const toolName = (invMatch[1] ?? "").trim();
    const invokeBody = invMatch[2] ?? "";
    if (!toolName) {
      continue;
    }
    const argsObj: Record<string, unknown> = {};
    for (const paramMatch of invokeBody.matchAll(paramRegex)) {
      const paramName = (paramMatch[1] ?? "").trim();
      const paramAttrs = paramMatch[2] ?? "";
      const rawVal = (paramMatch[3] ?? "").replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      if (!paramName) {
        continue;
      }
      if (/string\s*=\s*"false"/i.test(paramAttrs)) {
        try {
          argsObj[paramName] = JSON.parse(rawVal.trim());
        } catch {
          argsObj[paramName] = rawVal;
        }
      } else {
        argsObj[paramName] = rawVal;
      }
    }
    calls.push({
      callId: `dsml_call_${round}_${invokeIdx}`,
      name: toolName,
      argumentsJson: JSON.stringify(argsObj),
    });
    invokeIdx += 1;
  }
  return calls;
}

export class DsmlStreamExtractor {
  private insideDsml = false;
  private pendingTail = "";
  private activeBlockBuffer = "";
  private readonly capturedBlocks: string[] = [];

  public push(chunk: string): string {
    if (!chunk) {
      return "";
    }
    let working = this.pendingTail + chunk;
    this.pendingTail = "";
    let visibleOut = "";

    while (working.length > 0) {
      if (!this.insideDsml) {
        const openMatch = DSML_TAG_OPEN_REGEX.exec(working);
        if (openMatch && openMatch.index >= 0) {
          visibleOut += working.slice(0, openMatch.index);
          this.insideDsml = true;
          working = working.slice(openMatch.index);
          continue;
        }

        const searchStart = Math.max(0, working.length - 20);
        const lastLt = working.lastIndexOf("<");
        if (lastLt >= searchStart) {
          const candidateTail = working.slice(lastLt);
          if (DSML_PARTIAL_TAIL_REGEX.test(candidateTail)) {
            visibleOut += working.slice(0, lastLt);
            this.pendingTail = candidateTail;
            break;
          }
        }

        visibleOut += working;
        break;
      } else {
        this.activeBlockBuffer += working;
        working = "";
        const closeMatch = DSML_CLOSE_CONTAINER_REGEX.exec(this.activeBlockBuffer);
        if (closeMatch && closeMatch.index >= 0) {
          const endIdx = closeMatch.index + closeMatch[0].length;
          this.capturedBlocks.push(this.activeBlockBuffer.slice(0, endIdx));
          const remainder = this.activeBlockBuffer.slice(endIdx);
          this.activeBlockBuffer = "";
          this.insideDsml = false;
          working = remainder;
        }
      }
    }

    return visibleOut;
  }

  public flush(): { trailingVisible: string; capturedToolCalls: (round?: number) => ToolCallRequest[] } {
    let trailingVisible = "";
    if (this.insideDsml) {
      if (this.activeBlockBuffer) {
        this.capturedBlocks.push(this.activeBlockBuffer);
        this.activeBlockBuffer = "";
      }
      this.insideDsml = false;
    } else if (this.pendingTail) {
      if (!DSML_TAG_OPEN_REGEX.test(this.pendingTail)) {
        trailingVisible = this.pendingTail;
      } else {
        this.capturedBlocks.push(this.pendingTail);
      }
      this.pendingTail = "";
    }

    const joined = this.capturedBlocks.join("\n");
    return {
      trailingVisible,
      capturedToolCalls: (round = 0) => parseDsmlToolCalls(joined, round),
    };
  }
}

async function* readSseLines(
  response: Response,
  signal: AbortSignal,
): AsyncGenerator<{ eventName: string; data: string }> {
  if (!response.body) {
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "message";
  let dataLines: string[] = [];

  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (line === "") {
          if (dataLines.length > 0) {
            yield { eventName: currentEvent, data: dataLines.join("\n") };
            dataLines = [];
          }
          currentEvent = "message";
        } else if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
    }
    if (dataLines.length > 0) {
      yield { eventName: currentEvent, data: dataLines.join("\n") };
    }
  } finally {
    reader.releaseLock();
  }
}

const MAX_TOOL_ROUNDS = 5;

async function streamOpenAiCompatible(params: StreamTurnParams): Promise<void> {
  const endpoint = `${params.provider.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const apiMessages: Array<Record<string, unknown>> = [
    { role: "system", content: params.systemInstruction },
    ...params.turns.map((turn) => ({ role: turn.role, content: turn.content })),
  ];

  const openAiTools =
    params.tools.length > 0
      ? params.tools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          },
        }))
      : undefined;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    if (params.signal.aborted) {
      return;
    }
    const isFinalSynthesisRound = round === MAX_TOOL_ROUNDS;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (params.provider.apiKey.trim()) {
      headers.Authorization = `Bearer ${params.provider.apiKey.trim()}`;
    }

    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: params.model,
        temperature: params.temperature,
        stream: true,
        messages: apiMessages,
        ...(openAiTools && !isFinalSynthesisRound ? { tools: openAiTools } : {}),
      }),
      signal: params.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`${params.provider.name} 请求失败 (${response.status}): ${errText.slice(0, 240)}`);
    }

    let assistantContent = "";
    let assistantReasoning = "";
    const toolCallsByIndex = new Map<number, ToolCallRequest>();
    const dsmlExtractor = new DsmlStreamExtractor();
    let haltedEarly = false;

    for await (const packet of readSseLines(response, params.signal)) {
      if (packet.data === "[DONE]") {
        break;
      }
      const parsed = safeJsonParse(packet.data);
      const usageObj = parsed.usage as Record<string, unknown> | undefined;
      if (usageObj && typeof usageObj.completion_tokens === "number" && params.onUsageTokens) {
        params.onUsageTokens(usageObj.completion_tokens);
      }
      const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
      const firstChoice = choices[0] as Record<string, unknown> | undefined;
      const delta = (firstChoice?.delta ?? {}) as Record<string, unknown>;

      if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
        assistantReasoning += delta.reasoning_content;
        params.onReasoningDelta(delta.reasoning_content);
      }
      if (typeof delta.content === "string" && delta.content.length > 0) {
        const cleanDelta = dsmlExtractor.push(delta.content);
        if (cleanDelta.length > 0) {
          assistantContent += cleanDelta;
          const stopRequested = params.onContentDelta(cleanDelta);
          if (stopRequested === true) {
            haltedEarly = true;
            break;
          }
        }
      }
      if (!isFinalSynthesisRound && Array.isArray(delta.tool_calls)) {
        for (const rawToolDelta of delta.tool_calls) {
          const toolDelta = rawToolDelta as Record<string, unknown>;
          const idx = typeof toolDelta.index === "number" ? toolDelta.index : 0;
          const existing = toolCallsByIndex.get(idx) ?? {
            callId: typeof toolDelta.id === "string" ? toolDelta.id : `call_${idx}_${round}`,
            name: "",
            argumentsJson: "",
          };
          if (typeof toolDelta.id === "string" && toolDelta.id) {
            existing.callId = toolDelta.id;
          }
          const fnObj = (toolDelta.function ?? {}) as Record<string, unknown>;
          if (typeof fnObj.name === "string") {
            existing.name += fnObj.name;
          }
          if (typeof fnObj.arguments === "string") {
            existing.argumentsJson += fnObj.arguments;
          }
          toolCallsByIndex.set(idx, existing);
        }
      }
    }

    const dsmlFlushed = dsmlExtractor.flush();
    if (!haltedEarly && dsmlFlushed.trailingVisible.length > 0) {
      assistantContent += dsmlFlushed.trailingVisible;
      const stopRequested = params.onContentDelta(dsmlFlushed.trailingVisible);
      if (stopRequested === true) {
        haltedEarly = true;
      }
    }

    if (!isFinalSynthesisRound && toolCallsByIndex.size === 0) {
      const dsmlCalls = dsmlFlushed.capturedToolCalls(round);
      dsmlCalls.forEach((call, idx) => {
        toolCallsByIndex.set(idx, call);
      });
    }

    if (haltedEarly || isFinalSynthesisRound || toolCallsByIndex.size === 0) {
      return;
    }

    const collectedCalls = Array.from(toolCallsByIndex.values()).filter((call) => call.name.length > 0);
    if (collectedCalls.length === 0) {
      return;
    }

    apiMessages.push({
      role: "assistant",
      content: assistantContent || null,
      ...(assistantReasoning ? { reasoning_content: assistantReasoning } : {}),
      tool_calls: collectedCalls.map((call) => ({
        id: call.callId,
        type: "function",
        function: {
          name: call.name,
          arguments: call.argumentsJson || "{}",
        },
      })),
    });

    for (const call of collectedCalls) {
      if (params.signal.aborted) {
        return;
      }
      const toolArgs = safeJsonParse(call.argumentsJson);
      const toolResult = await params.executeTool(call.name, toolArgs);
      apiMessages.push({
        role: "tool",
        tool_call_id: call.callId,
        content: toolResult,
      });
    }
  }
}

async function streamAnthropic(params: StreamTurnParams): Promise<void> {
  const base = params.provider.baseUrl.replace(/\/+$/, "");
  const endpoint = base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;

  const conversation: Array<Record<string, unknown>> = params.turns.map((turn) => ({
    role: turn.role,
    content: turn.content,
  }));

  const anthropicTools =
    params.tools.length > 0
      ? params.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        }))
      : undefined;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    if (params.signal.aborted) {
      return;
    }
    const isFinalSynthesisRound = round === MAX_TOOL_ROUNDS;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": params.provider.apiKey.trim(),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: params.model,
        max_tokens: 8192,
        temperature: params.temperature,
        system: params.systemInstruction,
        stream: true,
        messages: conversation,
        ...(anthropicTools && !isFinalSynthesisRound ? { tools: anthropicTools } : {}),
      }),
      signal: params.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Anthropic 请求失败 (${response.status}): ${errText.slice(0, 240)}`);
    }

    const contentBlocks: Array<Record<string, unknown>> = [];
    const toolBlocksByIndex = new Map<number, ToolCallRequest>();
    const thinkingBlocksByIndex = new Map<number, { thinking: string; signature: string }>();
    let textBuffer = "";
    let haltedEarly = false;

    for await (const packet of readSseLines(response, params.signal)) {
      const payload = safeJsonParse(packet.data);
      const eventType = String(payload.type ?? packet.eventName);
      if (eventType === "message_delta" && params.onUsageTokens) {
        const usage = payload.usage as Record<string, unknown> | undefined;
        if (usage && typeof usage.output_tokens === "number") {
          params.onUsageTokens(usage.output_tokens);
        }
      }
      if (eventType === "content_block_start") {
        const idx = typeof payload.index === "number" ? payload.index : 0;
        const block = (payload.content_block ?? {}) as Record<string, unknown>;
        if (!isFinalSynthesisRound && block.type === "tool_use") {
          toolBlocksByIndex.set(idx, {
            callId: String(block.id ?? `toolu_${idx}_${round}`),
            name: String(block.name ?? ""),
            argumentsJson: "",
          });
        } else if (block.type === "thinking") {
          thinkingBlocksByIndex.set(idx, {
            thinking: typeof block.thinking === "string" ? block.thinking : "",
            signature: typeof block.signature === "string" ? block.signature : "",
          });
        }
      } else if (eventType === "content_block_delta") {
        const idx = typeof payload.index === "number" ? payload.index : 0;
        const delta = (payload.delta ?? {}) as Record<string, unknown>;
        if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
          const entry = thinkingBlocksByIndex.get(idx) ?? { thinking: "", signature: "" };
          entry.thinking += delta.thinking;
          thinkingBlocksByIndex.set(idx, entry);
          params.onReasoningDelta(delta.thinking);
        } else if (delta.type === "signature_delta" && typeof delta.signature === "string") {
          const entry = thinkingBlocksByIndex.get(idx) ?? { thinking: "", signature: "" };
          entry.signature += delta.signature;
          thinkingBlocksByIndex.set(idx, entry);
        } else if (delta.type === "text_delta" && typeof delta.text === "string") {
          textBuffer += delta.text;
          const stopRequested = params.onContentDelta(delta.text);
          if (stopRequested === true) {
            haltedEarly = true;
            break;
          }
        } else if (
          !isFinalSynthesisRound &&
          delta.type === "input_json_delta" &&
          typeof delta.partial_json === "string"
        ) {
          const toolEntry = toolBlocksByIndex.get(idx);
          if (toolEntry) {
            toolEntry.argumentsJson += delta.partial_json;
          }
        }
      }
    }

    if (haltedEarly || isFinalSynthesisRound || toolBlocksByIndex.size === 0) {
      return;
    }

    for (const thinkingBlock of thinkingBlocksByIndex.values()) {
      if (thinkingBlock.thinking || thinkingBlock.signature) {
        contentBlocks.push({
          type: "thinking",
          thinking: thinkingBlock.thinking,
          ...(thinkingBlock.signature ? { signature: thinkingBlock.signature } : {}),
        });
      }
    }
    if (textBuffer) {
      contentBlocks.push({ type: "text", text: textBuffer });
    }
    const toolResults: Array<Record<string, unknown>> = [];
    for (const call of toolBlocksByIndex.values()) {
      if (params.signal.aborted) {
        return;
      }
      const parsedInput = safeJsonParse(call.argumentsJson || "{}");
      contentBlocks.push({
        type: "tool_use",
        id: call.callId,
        name: call.name,
        input: parsedInput,
      });
      const resultText = await params.executeTool(call.name, parsedInput);
      toolResults.push({
        type: "tool_result",
        tool_use_id: call.callId,
        content: resultText,
      });
    }

    conversation.push({ role: "assistant", content: contentBlocks });
    conversation.push({ role: "user", content: toolResults });
  }
}

async function streamGemini(params: StreamTurnParams): Promise<void> {
  const base = params.provider.baseUrl.replace(/\/+$/, "");
  const keyParam = encodeURIComponent(params.provider.apiKey.trim());
  const endpoint = `${base}/models/${encodeURIComponent(params.model)}:streamGenerateContent?alt=sse&key=${keyParam}`;

  const contents: Array<Record<string, unknown>> = params.turns.map((turn) => ({
    role: turn.role === "assistant" ? "model" : "user",
    parts: [{ text: turn.content }],
  }));

  const geminiTools =
    params.tools.length > 0
      ? [
          {
            functionDeclarations: params.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            })),
          },
        ]
      : undefined;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    if (params.signal.aborted) {
      return;
    }
    const isFinalSynthesisRound = round === MAX_TOOL_ROUNDS;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.systemInstruction }] },
        contents,
        generationConfig: { temperature: params.temperature },
        ...(geminiTools && !isFinalSynthesisRound ? { tools: geminiTools } : {}),
      }),
      signal: params.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Gemini 请求失败 (${response.status}): ${errText.slice(0, 240)}`);
    }

    const functionCalls: Array<{
      name: string;
      args: Record<string, unknown>;
      rawPart: Record<string, unknown>;
    }> = [];
    const preservedThoughtParts: Array<Record<string, unknown>> = [];
    let accumulatedText = "";
    let haltedEarly = false;

    for await (const packet of readSseLines(response, params.signal)) {
      const payload = safeJsonParse(packet.data);
      const usageMeta = payload.usageMetadata as Record<string, unknown> | undefined;
      if (
        usageMeta &&
        typeof usageMeta.candidatesTokenCount === "number" &&
        params.onUsageTokens
      ) {
        params.onUsageTokens(usageMeta.candidatesTokenCount);
      }
      const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
      const firstCandidate = candidates[0] as Record<string, unknown> | undefined;
      const contentObj = (firstCandidate?.content ?? {}) as Record<string, unknown>;
      const parts = Array.isArray(contentObj.parts) ? contentObj.parts : [];
      for (const rawPart of parts) {
        const part = rawPart as Record<string, unknown>;
        if (part.thought === true && typeof part.text === "string") {
          params.onReasoningDelta(part.text);
          preservedThoughtParts.push({ ...part });
        } else if (typeof part.text === "string" && part.text.length > 0) {
          accumulatedText += part.text;
          const stopRequested = params.onContentDelta(part.text);
          if (stopRequested === true) {
            haltedEarly = true;
            break;
          }
        } else if (
          !isFinalSynthesisRound &&
          part.functionCall &&
          typeof part.functionCall === "object"
        ) {
          const fnCall = part.functionCall as Record<string, unknown>;
          functionCalls.push({
            name: String(fnCall.name ?? ""),
            args:
              fnCall.args && typeof fnCall.args === "object"
                ? (fnCall.args as Record<string, unknown>)
                : {},
            rawPart: { ...part },
          });
        }
      }
      if (haltedEarly) {
        break;
      }
    }

    if (haltedEarly || isFinalSynthesisRound || functionCalls.length === 0) {
      return;
    }

    const modelParts: Array<Record<string, unknown>> = [...preservedThoughtParts];
    if (accumulatedText) {
      modelParts.push({ text: accumulatedText });
    }
    const responseParts: Array<Record<string, unknown>> = [];
    for (const call of functionCalls) {
      if (params.signal.aborted) {
        return;
      }
      modelParts.push(call.rawPart);
      const resultText = await params.executeTool(call.name, call.args);
      responseParts.push({
        functionResponse: {
          name: call.name,
          response: { result: resultText },
        },
      });
    }
    contents.push({ role: "model", parts: modelParts });
    contents.push({ role: "user", parts: responseParts });
  }
}

async function sleepMs(durationMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || durationMs <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, durationMs);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

async function streamDemoSimulator(params: StreamTurnParams): Promise<void> {
  const ctx = params.demoContext;
  const agentName = ctx?.speakingAgent.name ?? "顾问";
  const agentTitle = ctx?.speakingAgent.title ?? "专家";
  const roomTopic = ctx?.room.topic ?? "当前议题";
  const isBlind = Boolean(ctx?.isBlindCouncil);
  const phaseTag = ctx?.phaseTag;
  const peers = (ctx?.cast ?? []).filter((member) => member.id !== ctx?.speakingAgent.id);
  const visibleMessages = isBlind
    ? (ctx?.messages ?? []).filter((msg) => msg.senderType === "host")
    : (ctx?.messages ?? []);
  const latestMessage = visibleMessages[visibleMessages.length - 1];
  const latestSpeaker = latestMessage
    ? latestMessage.senderType === "host"
      ? "群主"
      : latestMessage.senderName
    : "群主";
  const latestSnippet = latestMessage
    ? latestMessage.content.replace(/\s+/g, " ").slice(0, 80)
    : roomTopic;

  const reasoningText = isBlind
    ? `【议会盲答隔离中】暂不读取同轮其他同僚观点，纯粹从「${agentTitle}」独立视角审视群主诉求（“${latestSnippet}”），构建不受他人锚定的首轮判断……`
    : phaseTag === "合议裁定"
      ? `【议会交叉评议】已解锁同轮全部角色的独立盲答，正在横向比对各方不谋而合的真共识与隐含前提冲突，准备提炼结构化裁定方案……`
      : `正在以「${agentTitle}」视角审视${latestSpeaker}刚提出的要点（“${latestSnippet}”），结合议题「${roomTopic.slice(0, 40)}」筛选最具增量价值的切入点与协作交棒对象……`;
  for (const segment of reasoningText.match(/.{1,12}/g) ?? []) {
    if (params.signal.aborted) {
      return;
    }
    params.onReasoningDelta(segment);
    await sleepMs(12, params.signal);
  }

  const wantsDocAction =
    params.tools.some((tool) => tool.name === "create_artifact") &&
    ctx &&
    (agentTitle.includes("主笔") ||
      agentTitle.includes("架构") ||
      /文档|方案|草案|沉淀|整理|总结/.test(latestSnippet)) &&
    ctx.artifacts.length === 0 &&
    ctx.messages.length >= 2;

  const wantsDocPatch =
    params.tools.some((tool) => tool.name === "patch_artifact") &&
    ctx &&
    ctx.artifacts.length > 0 &&
    (agentTitle.includes("挑刺") || agentTitle.includes("主笔") || /补充|修订|更新文档/.test(latestSnippet));

  if (wantsDocAction && ctx) {
    await params.executeTool("create_artifact", {
      title: `${ ctx.room.title } · 协作方案草案`,
      summary: `由 ${agentName} 建立初始结构化方案框架`,
      content: [
        `# ${ctx.room.title} · 方案草案`,
        "",
        `## 1. 议题目标`,
        `- ${roomTopic}`,
        "",
        `## 2. 核心设计主张`,
        `- **最小闭环优先**：围绕核心场景收敛首版边界，拒绝早期过度耦合。`,
        `- **关键约束**：由 ${agentName}（${agentTitle}）基于前序群内讨论初步梳理。`,
        "",
        `## 3. 待决风险与防线`,
        `- 待风控与各领域视角进一步补充验证。`,
      ].join("\n"),
    });
  } else if (wantsDocPatch && ctx && ctx.artifacts[0]) {
    const targetDoc = ctx.artifacts[0];
    const anchor = `- 待风控与各领域视角进一步补充验证。`;
    if (targetDoc.content.includes(anchor)) {
      await params.executeTool("patch_artifact", {
        artifactTitleOrId: targetDoc.id,
        targetText: anchor,
        replacementText: `- **${agentName}（${agentTitle}）补充**：需明确异常降级路径、边界输入校验与关键指标观测点。`,
        summary: `${agentName} 补充了风险防线与验收要点`,
      });
    }
  }

  let responseBody = "";
  const architectPeer = peers.find((peer) => peer.title.includes("架构"));
  const redTeamPeer = peers.find((peer) => peer.title.includes("挑刺") || peer.title.includes("红队"));
  const scribePeer = peers.find((peer) => peer.title.includes("主笔"));
  const fallbackPeer = peers[0];

  if (phaseTag === "合议裁定") {
    const blindCount = (ctx?.messages ?? []).filter((msg) => msg.meta?.phaseTag === "独立盲答").length;
    responseBody = [
      `综合本轮 ${blindCount || peers.length} 位同僚在互不可见状态下的独立盲答，合议裁定如下：`,
      `- **高置信真共识**：各方在无锚定前提下均主张围绕「${roomTopic.slice(0, 32)}」收敛首期核心闭环，保持状态边界清晰。`,
      `- **关键视角分歧**：正向建设视角侧重快速交付闭环，而风控视角对极端异常降级提出了更严苛的前置门禁。`,
      "",
      "| 评估方案 | 核心收益 | 实现代价 | 潜在风险 | 推荐度 |",
      "| :--- | :--- | :---: | :--- | :---: |",
      "| 方案 A：极简闭环 + 显式暂停兜底 | 快速验证核心价值，状态单向可控 | 低 | 极端长尾场景需人工恢复 | ⭐⭐⭐⭐⭐ |",
      "| 方案 B：全量重型高可用架构 | 早期覆盖复杂边缘特例 | 高 | 研发周期拉长、过度耦合 | ⭐⭐⭐ |",
      "",
      `- **建议拍板路径**：优先落地**方案 A**（单核极简主干 + 显式故障暂停兜底）。${wantsDocAction || wantsDocPatch ? "已将本次议会合议结论同步写入右侧共享文档。" : ""}`,
    ].join("\n");
  } else if (agentTitle.includes("产品")) {
    const nextTarget = architectPeer ?? fallbackPeer;
    responseBody = `从用户核心价值与 MVP 边界来看，围绕「${roomTopic.slice(0, 36)}」，我建议先把首期目标收敛在**高频主路径的确定性体验**上，砍掉非核心外围配置。\n\n具体回应 ${latestSpeaker} 刚才提到的方向：我们需要明确“用户前 3 分钟如何感知到价值闭环”，而不是一上来堆砌复杂概念。${!isBlind && nextTarget ? `@${nextTarget.name} 从落地复杂度与模块拆分来看，哪一块是当前的硬骨头？` : ""}`;
  } else if (agentTitle.includes("架构")) {
    const nextTarget = redTeamPeer ?? fallbackPeer;
    responseBody = `落到工程架构与状态边界上，针对「${roomTopic.slice(0, 36)}」，核心在于把**状态所有权与并发边界**划清楚：写入与控制流保持单通道串行确定性，读取与展示走实时流式订阅，避免引入隐式分布式状态同步。${wantsDocAction ? "\n\n我已经把核心架构骨架建入了右侧共享文档。" : ""}${!isBlind && nextTarget ? `\n\n@${nextTarget.name} 请重点审视这套边界下最可能被打穿的失败场景。` : ""}`;
  } else if (agentTitle.includes("挑刺") || agentTitle.includes("红队")) {
    const isDebateEarly =
      ctx?.room.discussionMode === "debate" && (ctx?.room.relayTurnCount ?? 0) < 2;
    const rebuttalTarget = peers.find(
      (peer) =>
        peer.id !== scribePeer?.id &&
        peer.id !== latestMessage?.senderId &&
        !/挑刺|红队/.test(peer.title),
    );
    const nextTarget = isDebateEarly
      ? (rebuttalTarget ?? architectPeer ?? scribePeer)
      : (scribePeer ?? peers.find((peer) => peer.id !== latestMessage?.senderId));
    const handoffPrompt = isDebateEarly
      ? `请正面回应上述两项极端边界如何兜底，不要回避代价。`
      : `建议把上述约束纳入最终收敛结论。`;
    responseBody = `我直接泼一盆冷水指出两个隐患：\n1. **异常恢复盲区**：当外部依赖超时或输入歧义时，如果缺少显式暂停与回退机制，整条链路会直接卡死。\n2. **复杂度膨胀风险**：如果不在入口处做强约束，边缘特例会迅速腐蚀主流程。${wantsDocPatch ? "\n\n我已将对应的风险防线增补进共享文档。" : ""}${!isBlind && nextTarget && (ctx?.room.relayTurnCount ?? 0) < 2 ? `\n\n@${nextTarget.name} ${handoffPrompt}` : "\n\n建议群主拍板确认我们对上述两项风险的容忍边界。"}`;
  } else if (agentTitle.includes("体验") || agentTitle.includes("设计")) {
    const nextTarget = architectPeer ?? scribePeer;
    responseBody = `从一线使用者的交互心智与认知负荷出发，围绕「${roomTopic.slice(0, 36)}」，最怕把底层机制原封不动暴露成满屏开关：\n- **零门槛渐进披露**：首屏只保留最核心的动作入口，高级控场能力按情境浮出。\n- **实时状态可预期**：多步异步过程必须给出清晰的当前责任人与一键可逆入口（暂停/回退）。${!isBlind && nextTarget && (ctx?.room.relayTurnCount ?? 0) < 2 ? `\n\n@${nextTarget.name} 请确认前端状态订阅能否低延迟支撑这种渐进式反馈？` : ""}`;
  } else if (agentTitle.includes("商业") || agentTitle.includes("成本")) {
    const nextTarget = redTeamPeer ?? scribePeer;
    responseBody = `算一笔清晰的单位经济模型（Unit Economics）账：针对「${roomTopic.slice(0, 36)}」，我们必须把**单次任务推理/调用成本**与**用户留存复购频次**对齐：\n- **轻重分层控本**：高频调度与摘要路由走低成本轻量通道，仅在核心攻坚节点调用重型资源，预计可削减 60% 以上冗余开销。\n- **商业化验证指标**：优先观测首周真实任务完结率，而非单纯看注册量。${!isBlind && nextTarget && (ctx?.room.relayTurnCount ?? 0) < 2 ? `\n\n@${nextTarget.name} 请补充评估这套控本策略下的极端流量刺穿风险。` : ""}`;
  } else if (agentTitle.includes("调研") || agentTitle.includes("考据")) {
    const nextTarget = architectPeer ?? scribePeer;
    responseBody = `对标业界已验证的同类实践与开源基准，针对「${roomTopic.slice(0, 36)}」补充两点事实依据：\n1. **主流演进共识**：成熟方案普遍放弃了全网广播式自治抢答，转向“显式调度 + 共享结构化工作区”以降低噪音。\n2. **常见踩坑样本**：早期缺乏版本快照与上下文摘要治理的项目，在超过 15 轮对话后结论漂移率显著上升。${!isBlind && nextTarget && (ctx?.room.relayTurnCount ?? 0) < 2 ? `\n\n@${nextTarget.name} 建议在我们的首版数据结构里前置考虑这一基准结论。` : ""}`;
  } else if (agentTitle.includes("主笔")) {
    const matrixBlock = /矩阵|对比|取舍/.test(latestSnippet)
      ? [
          "",
          "| 备选路径 | 核心收益 | 落地成本 | 关键风险 | 推荐 |",
          "| :--- | :--- | :---: | :--- | :---: |",
          "| 路径一：MVP 最小闭环先行 | 交付极快、边界清晰 | 低 | 扩展能力延后释放 | ✅ 首推 |",
          "| 路径二：首期一步到位扩展 | 初期功能面完整 | 高 | 排期拖延与维护负担 | ⚠️ 备选 |",
          "",
        ].join("\n")
      : "\n";
    responseBody = `综合在场各位的交锋，目前我们已经形成两条清晰共识与一项待群主定夺的取舍：\n- **已收敛共识**：优先跑通核心价值闭环，底层保持清晰单向状态流并内置异常兜底。\n- **待群主决策**：首期范围是极致精简快发，还是同步补齐高级扩展能力。${matrixBlock}${wantsDocAction || wantsDocPatch ? "相关结构化要点已同步沉淀至右侧共享文档，供随时审阅修订。" : ""}`;
  } else {
    const strengthsHint = (ctx?.speakingAgent.strengths ?? []).slice(0, 3).join("、");
    responseBody = `站在「${agentTitle}」${strengthsHint ? `（聚焦 ${strengthsHint}）` : ""}的垂直视角补充关键约束：针对 ${latestSpeaker} 刚才的论述，建议把核心假设转化为上线前可量化的验收门禁与回退预案，确保方案在真实复杂输入下依然稳健可控。`;
  }

  const chunks = responseBody.match(/.{1,8}/gs) ?? [responseBody];
  for (const chunk of chunks) {
    if (params.signal.aborted) {
      return;
    }
    const stopRequested = params.onContentDelta(chunk);
    if (stopRequested === true) {
      return;
    }
    await sleepMs(16, params.signal);
  }
}

export async function streamAgentTurn(params: StreamTurnParams): Promise<void> {
  if (params.provider.protocol === "demo") {
    await streamDemoSimulator(params);
    return;
  }
  if (params.provider.protocol === "anthropic") {
    await streamAnthropic(params);
    return;
  }
  if (params.provider.protocol === "gemini") {
    await streamGemini(params);
    return;
  }
  await streamOpenAiCompatible(params);
}

export async function generateQuickCompletion(params: {
  provider: ProviderConfig;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  temperature?: number;
  signal?: AbortSignal;
}): Promise<string> {
  if (params.provider.protocol === "demo") {
    return "";
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  if (params.signal) {
    params.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  let collected = "";
  try {
    await streamAgentTurn({
      provider: params.provider,
      model: params.model,
      temperature: params.temperature ?? 0.2,
      systemInstruction: params.systemInstruction,
      turns: [{ role: "user", content: params.userPrompt }],
      tools: [],
      executeTool: async () => "",
      onContentDelta: (delta) => {
        collected += delta;
      },
      onReasoningDelta: () => {},
      signal: controller.signal,
    });
    return collected.trim();
  } finally {
    clearTimeout(timeout);
  }
}
