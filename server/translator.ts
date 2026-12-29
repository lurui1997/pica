import type { WireProtocol } from '../src/types/pica';
import { StreamUnmasker } from './streamUnmask';

export type ReasoningEffortValue = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface UnifiedToolDef {
  name: string;
  description?: string;
  parameters: Record<string, unknown>;
}

export interface UnifiedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
  thoughtSignature?: string;
}

export interface UnifiedThinkingBlock {
  type: 'thinking' | 'redacted_thinking';
  thinking?: string;
  signature?: string;
  data?: string;
}

export interface UnifiedEncryptedReasoning {
  id?: string;
  encrypted_content: string;
  summary?: string;
}

export interface UnifiedMessage {
  role: 'user' | 'assistant' | 'tool';
  text?: string;
  reasoning?: string;
  thinkingBlocks?: UnifiedThinkingBlock[];
  thoughtSignature?: string;
  toolCalls?: UnifiedToolCall[];
  toolCallId?: string;
}

export interface UnifiedChatRequest {
  model: string;
  system: string;
  messages: UnifiedMessage[];
  tools: UnifiedToolDef[];
  temperature?: number;
  maxTokens?: number;
  stream: boolean;
  reasoningEffort?: ReasoningEffortValue;
  systemCacheControl?: unknown;
  promptCacheKey?: string;
  encryptedReasoning?: UnifiedEncryptedReasoning[];
}

export interface UnifiedResponse {
  id: string;
  model: string;
  text: string;
  reasoning?: string;
  thinkingBlocks?: UnifiedThinkingBlock[];
  thoughtSignature?: string;
  toolCalls: UnifiedToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length';
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens: number;
  };
}

const EFFORTS: ReasoningEffortValue[] = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

function asArray<T = unknown>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function asEffort(value: unknown): ReasoningEffortValue | undefined {
  return typeof value === 'string' && (EFFORTS as string[]).includes(value)
    ? (value as ReasoningEffortValue)
    : undefined;
}

function thinkingBudget(effort: ReasoningEffortValue): number {
  if (effort === 'max') return 32000;
  if (effort === 'xhigh') return 24000;
  if (effort === 'high') return 16000;
  if (effort === 'medium') return 6000;
  if (effort === 'low') return 2048;
  return 1024;
}

function extractTextBlocks(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const p = part as Record<string, unknown>;
        if (typeof p.text === 'string') return p.text;
        if (typeof p.content === 'string') return p.content;
      }
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function parseSystemAnthropic(system: unknown): { text: string; cacheControl?: unknown } {
  if (typeof system === 'string') return { text: system };
  if (!Array.isArray(system)) return { text: '' };
  const texts: string[] = [];
  let cacheControl: unknown;
  for (const part of system) {
    if (typeof part === 'string') {
      texts.push(part);
      continue;
    }
    if (part && typeof part === 'object') {
      const p = part as Record<string, unknown>;
      if (typeof p.text === 'string') texts.push(p.text);
      if (p.cache_control) cacheControl = p.cache_control;
    }
  }
  return { text: texts.join('\n'), cacheControl };
}

export function parseIncomingRequest(
  protocol: WireProtocol,
  body: Record<string, unknown>,
  urlModel?: string
): UnifiedChatRequest {
  const model = String(body.model ?? urlModel ?? '');
  const stream = Boolean(body.stream);
  const temperature = typeof body.temperature === 'number' ? body.temperature : undefined;
  const maxTokens =
    typeof body.max_tokens === 'number'
      ? body.max_tokens
      : typeof body.max_output_tokens === 'number'
        ? body.max_output_tokens
        : undefined;
  const promptCacheKey =
    typeof body.prompt_cache_key === 'string' ? body.prompt_cache_key : undefined;

  if (protocol === 'anthropic-messages') {
    const sys = parseSystemAnthropic(body.system);
    const messages: UnifiedMessage[] = [];
    for (const msg of asArray<Record<string, unknown>>(body.messages)) {
      const role = msg.role === 'assistant' ? 'assistant' : 'user';
      if (typeof msg.content === 'string') {
        messages.push({ role, text: msg.content });
        continue;
      }
      const blocks = asArray<Record<string, unknown>>(msg.content);
      const textParts: string[] = [];
      const thinkingBlocks: UnifiedThinkingBlock[] = [];
      const toolCalls: UnifiedToolCall[] = [];
      const toolResults: UnifiedMessage[] = [];

      for (const b of blocks) {
        if (b.type === 'text' && typeof b.text === 'string') {
          textParts.push(b.text);
        } else if (b.type === 'thinking') {
          thinkingBlocks.push({
            type: 'thinking',
            thinking: typeof b.thinking === 'string' ? b.thinking : '',
            signature: typeof b.signature === 'string' ? b.signature : undefined,
          });
        } else if (b.type === 'redacted_thinking') {
          thinkingBlocks.push({
            type: 'redacted_thinking',
            data: typeof b.data === 'string' ? b.data : '',
          });
        } else if (b.type === 'tool_use') {
          toolCalls.push({
            id: String(b.id ?? `call_${Date.now().toString(36)}`),
            name: String(b.name ?? 'tool'),
            argumentsJson: JSON.stringify(b.input ?? {}),
          });
        } else if (b.type === 'tool_result') {
          toolResults.push({
            role: 'tool',
            toolCallId: String(b.tool_use_id ?? 'call_0'),
            text: extractTextBlocks(b.content),
          });
        }
      }

      if (toolResults.length > 0) messages.push(...toolResults);
      if (
        textParts.length > 0 ||
        toolCalls.length > 0 ||
        thinkingBlocks.length > 0
      ) {
        messages.push({
          role,
          text: textParts.join('\n') || undefined,
          reasoning: thinkingBlocks
            .filter((b) => b.type === 'thinking' && b.thinking)
            .map((b) => b.thinking)
            .join('\n') || undefined,
          thinkingBlocks: thinkingBlocks.length > 0 ? thinkingBlocks : undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        });
      }
    }

    const tools: UnifiedToolDef[] = asArray<Record<string, unknown>>(body.tools).map((t) => ({
      name: String(t.name ?? 'tool'),
      description: typeof t.description === 'string' ? t.description : undefined,
      parameters: (t.input_schema as Record<string, unknown>) ?? { type: 'object', properties: {} },
    }));

    let reasoningEffort = asEffort(body.reasoning_effort);
    const thinking = body.thinking as Record<string, unknown> | undefined;
    if (!reasoningEffort && thinking && thinking.type === 'enabled') {
      const budget = Number(thinking.budget_tokens ?? 8000);
      reasoningEffort = budget >= 24000 ? 'xhigh' : budget >= 12000 ? 'high' : budget >= 4000 ? 'medium' : 'low';
    }

    return {
      model,
      system: sys.text,
      systemCacheControl: sys.cacheControl,
      messages,
      tools,
      temperature,
      maxTokens,
      stream,
      reasoningEffort,
      promptCacheKey,
    };
  }

  if (protocol === 'openai-responses') {
    const system = typeof body.instructions === 'string' ? body.instructions : '';
    const messages: UnifiedMessage[] = [];
    const encryptedReasoning: UnifiedEncryptedReasoning[] = [];
    for (const item of asArray<Record<string, unknown>>(body.input)) {
      if (item.type === 'function_call_output') {
        messages.push({
          role: 'tool',
          toolCallId: String(item.call_id ?? 'call_0'),
          text: String(item.output ?? ''),
        });
        continue;
      }
      if (item.type === 'function_call') {
        messages.push({
          role: 'assistant',
          toolCalls: [
            {
              id: String(item.call_id ?? item.id ?? 'call_0'),
              name: String(item.name ?? 'tool'),
              argumentsJson: String(item.arguments ?? '{}'),
            },
          ],
        });
        continue;
      }
      if (item.type === 'reasoning') {
        if (typeof item.encrypted_content === 'string') {
          encryptedReasoning.push({
            id: typeof item.id === 'string' ? item.id : undefined,
            encrypted_content: item.encrypted_content,
            summary: extractTextBlocks(item.summary),
          });
        }
        const summary = extractTextBlocks(item.summary) || extractTextBlocks(item.content);
        if (summary) {
          messages.push({ role: 'assistant', reasoning: summary, text: undefined });
        }
        continue;
      }
      const role = item.role === 'assistant' ? 'assistant' : 'user';
      const text = extractTextBlocks(item.content);
      if (text) messages.push({ role, text });
    }

    const tools: UnifiedToolDef[] = asArray<Record<string, unknown>>(body.tools).map((t) => ({
      name: String(t.name ?? 'tool'),
      description: typeof t.description === 'string' ? t.description : undefined,
      parameters: (t.parameters as Record<string, unknown>) ?? { type: 'object', properties: {} },
    }));

    const reasoningObj = body.reasoning as Record<string, unknown> | undefined;
    return {
      model,
      system,
      messages,
      tools,
      temperature,
      maxTokens,
      stream,
      reasoningEffort: asEffort(reasoningObj?.effort) ?? asEffort(body.reasoning_effort),
      promptCacheKey,
      encryptedReasoning: encryptedReasoning.length > 0 ? encryptedReasoning : undefined,
    };
  }

  if (protocol === 'google-gemini') {
    const sysInst = body.systemInstruction as Record<string, unknown> | undefined;
    const system = sysInst ? extractTextBlocks(sysInst.parts) : '';
    const messages: UnifiedMessage[] = [];
    for (const c of asArray<Record<string, unknown>>(body.contents)) {
      const role = c.role === 'model' ? 'assistant' : 'user';
      const parts = asArray<Record<string, unknown>>(c.parts);
      const textParts: string[] = [];
      const thinkingParts: string[] = [];
      const toolCalls: UnifiedToolCall[] = [];
      let thoughtSignature: string | undefined;
      for (const p of parts) {
        if (typeof p.thoughtSignature === 'string') thoughtSignature = p.thoughtSignature;
        if (p.thought === true && typeof p.text === 'string') {
          thinkingParts.push(p.text);
        } else if (typeof p.text === 'string') {
          textParts.push(p.text);
        }
        if (p.functionCall && typeof p.functionCall === 'object') {
          const fc = p.functionCall as Record<string, unknown>;
          toolCalls.push({
            id: `call_${Math.random().toString(36).slice(2, 8)}`,
            name: String(fc.name ?? 'tool'),
            argumentsJson: JSON.stringify(fc.args ?? {}),
            thoughtSignature:
              typeof p.thoughtSignature === 'string' ? p.thoughtSignature : undefined,
          });
        }
        if (p.functionResponse && typeof p.functionResponse === 'object') {
          const fr = p.functionResponse as Record<string, unknown>;
          messages.push({
            role: 'tool',
            toolCallId: String(fr.name ?? 'tool'),
            text: JSON.stringify(fr.response ?? {}),
          });
        }
      }
      if (textParts.length > 0 || toolCalls.length > 0 || thinkingParts.length > 0) {
        messages.push({
          role,
          text: textParts.join('\n') || undefined,
          reasoning: thinkingParts.join('\n') || undefined,
          thoughtSignature,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        });
      }
    }

    const tools: UnifiedToolDef[] = [];
    for (const t of asArray<Record<string, unknown>>(body.tools)) {
      for (const decl of asArray<Record<string, unknown>>(t.functionDeclarations)) {
        tools.push({
          name: String(decl.name ?? 'tool'),
          description: typeof decl.description === 'string' ? decl.description : undefined,
          parameters: (decl.parameters as Record<string, unknown>) ?? { type: 'object', properties: {} },
        });
      }
    }

    const genCfg = body.generationConfig as Record<string, unknown> | undefined;
    const geminiTemp = typeof genCfg?.temperature === 'number' ? genCfg.temperature : temperature;
    return {
      model,
      system,
      messages,
      tools,
      temperature: geminiTemp,
      maxTokens,
      stream,
      reasoningEffort: asEffort(body.reasoning_effort),
      promptCacheKey,
    };
  }

  const sysParts: string[] = [];
  const messages: UnifiedMessage[] = [];
  for (const m of asArray<Record<string, unknown>>(body.messages)) {
    if (m.role === 'system' || m.role === 'developer') {
      const t = extractTextBlocks(m.content);
      if (t) sysParts.push(t);
      continue;
    }
    if (m.role === 'tool') {
      messages.push({
        role: 'tool',
        toolCallId: String(m.tool_call_id ?? 'call_0'),
        text: extractTextBlocks(m.content),
      });
      continue;
    }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const toolCalls = asArray<Record<string, unknown>>(m.tool_calls).map((tc) => {
      const fn = (tc.function as Record<string, unknown>) ?? {};
      return {
        id: String(tc.id ?? 'call_0'),
        name: String(fn.name ?? 'tool'),
        argumentsJson: String(fn.arguments ?? '{}'),
      };
    });
    messages.push({
      role,
      text: extractTextBlocks(m.content) || undefined,
      reasoning: typeof m.reasoning_content === 'string' ? m.reasoning_content : undefined,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    });
  }

  const tools: UnifiedToolDef[] = asArray<Record<string, unknown>>(body.tools).map((t) => {
    const fn = (t.function as Record<string, unknown>) ?? t;
    return {
      name: String(fn.name ?? 'tool'),
      description: typeof fn.description === 'string' ? fn.description : undefined,
      parameters: (fn.parameters as Record<string, unknown>) ?? { type: 'object', properties: {} },
    };
  });

  return {
    model,
    system: sysParts.join('\n'),
    messages,
    tools,
    temperature,
    maxTokens,
    stream,
    reasoningEffort: asEffort(body.reasoning_effort),
    promptCacheKey,
  };
}

function parseArgs(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return { raw: json };
  }
}

export function encodeOutgoingRequest(
  protocol: WireProtocol,
  req: UnifiedChatRequest,
  targetModelId: string
): Record<string, unknown> {
  if (protocol === 'anthropic-messages') {
    const messages = req.messages
      .filter((m) => !(m.role === 'assistant' && m.reasoning && !m.text && !m.toolCalls && !m.thinkingBlocks))
      .map((m) => {
        if (m.role === 'tool') {
          return {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: m.toolCallId ?? 'call_0',
                content: m.text ?? '',
              },
            ],
          };
        }
        const blocks: Record<string, unknown>[] = [];
        if (m.thinkingBlocks?.length) {
          for (const tb of m.thinkingBlocks) {
            if (tb.type === 'redacted_thinking') {
              blocks.push({ type: 'redacted_thinking', data: tb.data ?? '' });
            } else {
              blocks.push({
                type: 'thinking',
                thinking: tb.thinking ?? '',
                ...(tb.signature ? { signature: tb.signature } : {}),
              });
            }
          }
        } else if (m.reasoning) {
          blocks.push({ type: 'thinking', thinking: m.reasoning });
        }
        if (m.role === 'assistant' && m.toolCalls?.length) {
          if (m.text) blocks.push({ type: 'text', text: m.text });
          for (const tc of m.toolCalls) {
            blocks.push({
              type: 'tool_use',
              id: tc.id,
              name: tc.name,
              input: parseArgs(tc.argumentsJson),
            });
          }
          return { role: 'assistant', content: blocks };
        }
        if (blocks.length > 0) {
          if (m.text) blocks.push({ type: 'text', text: m.text });
          return { role: m.role, content: blocks };
        }
        return { role: m.role, content: m.text ?? '' };
      });

    const budget = req.reasoningEffort ? thinkingBudget(req.reasoningEffort) : 0;
    const payload: Record<string, unknown> = {
      model: targetModelId,
      max_tokens: Math.max(req.maxTokens ?? 4096, budget > 0 ? budget + 2048 : 0),
      stream: req.stream,
      messages,
    };
    if (req.system) {
      payload.system = req.systemCacheControl
        ? [{ type: 'text', text: req.system, cache_control: req.systemCacheControl }]
        : req.system;
    }
    if (req.temperature !== undefined) payload.temperature = req.temperature;
    if (req.tools.length > 0) {
      payload.tools = req.tools.map((t) => ({
        name: t.name,
        description: t.description ?? '',
        input_schema: t.parameters,
      }));
    }
    if (req.reasoningEffort) {
      payload.thinking = { type: 'enabled', budget_tokens: thinkingBudget(req.reasoningEffort) };
    }
    return payload;
  }

  if (protocol === 'openai-responses') {
    const input: Record<string, unknown>[] = [];
    for (const enc of req.encryptedReasoning ?? []) {
      input.push({
        type: 'reasoning',
        ...(enc.id ? { id: enc.id } : {}),
        encrypted_content: enc.encrypted_content,
        ...(enc.summary ? { summary: [{ type: 'summary_text', text: enc.summary }] } : {}),
      });
    }
    for (const m of req.messages) {
      if (m.role === 'tool') {
        input.push({
          type: 'function_call_output',
          call_id: m.toolCallId ?? 'call_0',
          output: m.text ?? '',
        });
      } else if (m.role === 'assistant' && m.toolCalls?.length) {
        if (m.reasoning) {
          input.push({
            type: 'reasoning',
            summary: [{ type: 'summary_text', text: m.reasoning }],
          });
        }
        for (const tc of m.toolCalls) {
          input.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.name,
            arguments: tc.argumentsJson,
          });
        }
      } else {
        if (m.reasoning) {
          input.push({
            type: 'reasoning',
            summary: [{ type: 'summary_text', text: m.reasoning }],
          });
        }
        input.push({
          role: m.role,
          content: [{ type: m.role === 'assistant' ? 'output_text' : 'input_text', text: m.text ?? '' }],
        });
      }
    }
    const payload: Record<string, unknown> = {
      model: targetModelId,
      stream: req.stream,
      input,
    };
    if (req.system) payload.instructions = req.system;
    if (req.reasoningEffort) payload.reasoning = { effort: req.reasoningEffort };
    if (req.promptCacheKey) payload.prompt_cache_key = req.promptCacheKey;
    if (req.tools.length > 0) {
      payload.tools = req.tools.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description ?? '',
        parameters: t.parameters,
      }));
    }
    return payload;
  }

  if (protocol === 'google-gemini') {
    const contents = req.messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: m.toolCallId ?? 'tool',
                response: { content: m.text ?? '' },
              },
            },
          ],
        };
      }
      const parts: Record<string, unknown>[] = [];
      if (m.reasoning) {
        parts.push({
          text: m.reasoning,
          thought: true,
          ...(m.thoughtSignature ? { thoughtSignature: m.thoughtSignature } : {}),
        });
      }
      if (m.text) parts.push({ text: m.text });
      for (const tc of m.toolCalls ?? []) {
        parts.push({
          functionCall: { name: tc.name, args: parseArgs(tc.argumentsJson) },
          ...(tc.thoughtSignature || m.thoughtSignature
            ? { thoughtSignature: tc.thoughtSignature ?? m.thoughtSignature }
            : {}),
        });
      }
      if (parts.length === 0) parts.push({ text: '' });
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });

    const payload: Record<string, unknown> = { contents };
    if (req.system) payload.systemInstruction = { parts: [{ text: req.system }] };
    const gen: Record<string, unknown> = {};
    if (req.temperature !== undefined) gen.temperature = req.temperature;
    if (req.maxTokens !== undefined) gen.maxOutputTokens = req.maxTokens;
    if (req.reasoningEffort) {
      gen.thinkingConfig = { thinkingBudget: thinkingBudget(req.reasoningEffort) };
    }
    if (Object.keys(gen).length > 0) payload.generationConfig = gen;
    if (req.tools.length > 0) {
      payload.tools = [
        {
          functionDeclarations: req.tools.map((t) => ({
            name: t.name,
            description: t.description ?? '',
            parameters: t.parameters,
          })),
        },
      ];
    }
    return payload;
  }

  const messages: Record<string, unknown>[] = [];
  if (req.system) messages.push({ role: 'system', content: req.system });
  for (const m of req.messages) {
    if (m.role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: m.toolCallId ?? 'call_0',
        content: m.text ?? '',
      });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      messages.push({
        role: 'assistant',
        content: m.text ?? null,
        ...(m.reasoning ? { reasoning_content: m.reasoning } : {}),
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.argumentsJson },
        })),
      });
    } else {
      messages.push({
        role: m.role,
        content: m.text ?? '',
        ...(m.reasoning ? { reasoning_content: m.reasoning } : {}),
      });
    }
  }

  const payload: Record<string, unknown> = {
    model: targetModelId,
    stream: req.stream,
    messages,
  };
  if (req.stream) payload.stream_options = { include_usage: true };
  if (req.temperature !== undefined) payload.temperature = req.temperature;
  if (req.maxTokens !== undefined) payload.max_tokens = req.maxTokens;
  if (req.reasoningEffort) payload.reasoning_effort = req.reasoningEffort;
  if (req.promptCacheKey) payload.prompt_cache_key = req.promptCacheKey;
  if (req.tools.length > 0) {
    payload.tools = req.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description ?? '',
        parameters: t.parameters,
      },
    }));
  }
  return payload;
}

export function translatePayload(
  source: WireProtocol,
  target: WireProtocol,
  body: Record<string, unknown>,
  targetModel?: string
): Record<string, unknown> {
  const ir = parseIncomingRequest(source, body);
  return encodeOutgoingRequest(target, ir, targetModel ?? ir.model);
}

export function extractUsageFromJson(
  protocol: WireProtocol,
  json: Record<string, unknown>
): UnifiedResponse['usage'] {
  const empty = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  };
  if (protocol === 'anthropic-messages') {
    const u = (json.usage as Record<string, unknown>) ?? json;
    return {
      inputTokens: Number(u.input_tokens ?? 0),
      outputTokens: Number(u.output_tokens ?? 0),
      cacheReadTokens: Number(u.cache_read_input_tokens ?? 0),
      cacheWriteTokens: Number(u.cache_creation_input_tokens ?? 0),
      reasoningTokens: 0,
    };
  }
  if (protocol === 'google-gemini') {
    const u = (json.usageMetadata as Record<string, unknown>) ?? {};
    return {
      inputTokens: Number(u.promptTokenCount ?? 0),
      outputTokens: Number(u.candidatesTokenCount ?? 0),
      cacheReadTokens: Number(u.cachedContentTokenCount ?? 0),
      cacheWriteTokens: 0,
      reasoningTokens: Number(u.thoughtsTokenCount ?? 0),
    };
  }
  if (protocol === 'openai-responses') {
    const u = (json.usage as Record<string, unknown>) ?? {};
    const details = (u.input_tokens_details as Record<string, unknown>) ?? {};
    const outDetails = (u.output_tokens_details as Record<string, unknown>) ?? {};
    return {
      inputTokens: Number(u.input_tokens ?? 0),
      outputTokens: Number(u.output_tokens ?? 0),
      cacheReadTokens: Number(details.cached_tokens ?? 0),
      cacheWriteTokens: 0,
      reasoningTokens: Number(outDetails.reasoning_tokens ?? 0),
    };
  }
  const u = (json.usage as Record<string, unknown>) ?? {};
  if (!json.usage && !u.prompt_tokens && !u.input_tokens) return empty;
  const promptDetails = (u.prompt_tokens_details as Record<string, unknown>) ?? {};
  const compDetails = (u.completion_tokens_details as Record<string, unknown>) ?? {};
  return {
    inputTokens: Number(u.prompt_tokens ?? u.input_tokens ?? 0),
    outputTokens: Number(u.completion_tokens ?? u.output_tokens ?? 0),
    cacheReadTokens: Number(promptDetails.cached_tokens ?? 0),
    cacheWriteTokens: 0,
    reasoningTokens: Number(compDetails.reasoning_tokens ?? 0),
  };
}

export function extractUnifiedResponse(
  protocol: WireProtocol,
  json: Record<string, unknown>,
  fallbackModel: string
): UnifiedResponse {
  const usage = extractUsageFromJson(protocol, json);

  if (protocol === 'anthropic-messages') {
    const content = asArray<Record<string, unknown>>(json.content);
    const texts: string[] = [];
    const thinkingBlocks: UnifiedThinkingBlock[] = [];
    const toolCalls: UnifiedToolCall[] = [];
    for (const block of content) {
      if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
      if (block.type === 'thinking') {
        thinkingBlocks.push({
          type: 'thinking',
          thinking: typeof block.thinking === 'string' ? block.thinking : '',
          signature: typeof block.signature === 'string' ? block.signature : undefined,
        });
      }
      if (block.type === 'redacted_thinking') {
        thinkingBlocks.push({
          type: 'redacted_thinking',
          data: typeof block.data === 'string' ? block.data : '',
        });
      }
      if (block.type === 'tool_use') {
        toolCalls.push({
          id: String(block.id ?? 'call_0'),
          name: String(block.name ?? 'tool'),
          argumentsJson: JSON.stringify(block.input ?? {}),
        });
      }
    }
    return {
      id: String(json.id ?? `msg_${Date.now().toString(36)}`),
      model: String(json.model ?? fallbackModel),
      text: texts.join('\n'),
      reasoning: thinkingBlocks
        .filter((b) => b.thinking)
        .map((b) => b.thinking)
        .join('\n') || undefined,
      thinkingBlocks: thinkingBlocks.length ? thinkingBlocks : undefined,
      toolCalls,
      finishReason:
        json.stop_reason === 'tool_use' ? 'tool_calls' : json.stop_reason === 'max_tokens' ? 'length' : 'stop',
      usage,
    };
  }

  if (protocol === 'openai-responses') {
    const texts: string[] = [];
    const toolCalls: UnifiedToolCall[] = [];
    let reasoning: string | undefined;
    if (typeof json.output_text === 'string') texts.push(json.output_text);
    for (const item of asArray<Record<string, unknown>>(json.output)) {
      if (item.type === 'message') texts.push(extractTextBlocks(item.content));
      else if (item.type === 'function_call') {
        toolCalls.push({
          id: String(item.call_id ?? item.id ?? 'call_0'),
          name: String(item.name ?? 'tool'),
          argumentsJson: String(item.arguments ?? '{}'),
        });
      } else if (item.type === 'reasoning') {
        reasoning = extractTextBlocks(item.summary) || reasoning;
      }
    }
    return {
      id: String(json.id ?? `resp_${Date.now().toString(36)}`),
      model: String(json.model ?? fallbackModel),
      text: texts.filter(Boolean).join('\n'),
      reasoning,
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
      usage,
    };
  }

  if (protocol === 'google-gemini') {
    const cand = asArray<Record<string, unknown>>(json.candidates)[0] ?? {};
    const content = (cand.content as Record<string, unknown>) ?? {};
    const parts = asArray<Record<string, unknown>>(content.parts);
    const texts: string[] = [];
    const thoughts: string[] = [];
    const toolCalls: UnifiedToolCall[] = [];
    let thoughtSignature: string | undefined;
    for (const p of parts) {
      if (typeof p.thoughtSignature === 'string') thoughtSignature = p.thoughtSignature;
      if (p.thought === true && typeof p.text === 'string') thoughts.push(p.text);
      else if (typeof p.text === 'string') texts.push(p.text);
      if (p.functionCall && typeof p.functionCall === 'object') {
        const fc = p.functionCall as Record<string, unknown>;
        toolCalls.push({
          id: `call_${Math.random().toString(36).slice(2, 8)}`,
          name: String(fc.name ?? 'tool'),
          argumentsJson: JSON.stringify(fc.args ?? {}),
        });
      }
    }
    return {
      id: `gem_${Date.now().toString(36)}`,
      model: fallbackModel,
      text: texts.join('\n'),
      reasoning: thoughts.join('\n') || undefined,
      thoughtSignature,
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
      usage,
    };
  }

  const choice = asArray<Record<string, unknown>>(json.choices)[0] ?? {};
  const message = (choice.message as Record<string, unknown>) ?? {};
  const toolCalls = asArray<Record<string, unknown>>(message.tool_calls).map((tc) => {
    const fn = (tc.function as Record<string, unknown>) ?? {};
    return {
      id: String(tc.id ?? 'call_0'),
      name: String(fn.name ?? 'tool'),
      argumentsJson: String(fn.arguments ?? '{}'),
    };
  });
  return {
    id: String(json.id ?? `chatcmpl_${Date.now().toString(36)}`),
    model: String(json.model ?? fallbackModel),
    text: typeof message.content === 'string' ? message.content : '',
    reasoning: typeof message.reasoning_content === 'string' ? message.reasoning_content : undefined,
    toolCalls,
    finishReason:
      choice.finish_reason === 'tool_calls'
        ? 'tool_calls'
        : choice.finish_reason === 'length'
          ? 'length'
          : 'stop',
    usage,
  };
}

export function renderUnifiedResponse(
  protocol: WireProtocol,
  resp: UnifiedResponse,
  requestModel: string
): Record<string, unknown> {
  if (protocol === 'anthropic-messages') {
    const content: Record<string, unknown>[] = [];
    if (resp.thinkingBlocks?.length) {
      for (const tb of resp.thinkingBlocks) {
        if (tb.type === 'redacted_thinking') content.push({ type: 'redacted_thinking', data: tb.data ?? '' });
        else {
          content.push({
            type: 'thinking',
            thinking: tb.thinking ?? '',
            ...(tb.signature ? { signature: tb.signature } : {}),
          });
        }
      }
    } else if (resp.reasoning) {
      content.push({ type: 'thinking', thinking: resp.reasoning });
    }
    if (resp.text || resp.toolCalls.length === 0) content.push({ type: 'text', text: resp.text });
    for (const tc of resp.toolCalls) {
      content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: parseArgs(tc.argumentsJson) });
    }
    return {
      id: resp.id,
      type: 'message',
      role: 'assistant',
      model: requestModel,
      content,
      stop_reason:
        resp.toolCalls.length > 0 ? 'tool_use' : resp.finishReason === 'length' ? 'max_tokens' : 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: resp.usage.inputTokens,
        output_tokens: resp.usage.outputTokens,
        cache_read_input_tokens: resp.usage.cacheReadTokens,
        cache_creation_input_tokens: resp.usage.cacheWriteTokens,
      },
    };
  }

  if (protocol === 'openai-responses') {
    const output: Record<string, unknown>[] = [];
    if (resp.reasoning) {
      output.push({
        type: 'reasoning',
        summary: [{ type: 'summary_text', text: resp.reasoning }],
      });
    }
    if (resp.text) {
      output.push({
        id: `msg_${Date.now().toString(36)}`,
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: resp.text, annotations: [] }],
      });
    }
    for (const tc of resp.toolCalls) {
      output.push({
        id: `fc_${tc.id}`,
        type: 'function_call',
        call_id: tc.id,
        name: tc.name,
        arguments: tc.argumentsJson,
      });
    }
    return {
      id: resp.id,
      object: 'response',
      status: 'completed',
      model: requestModel,
      output_text: resp.text,
      output,
      usage: {
        input_tokens: resp.usage.inputTokens,
        output_tokens: resp.usage.outputTokens,
        total_tokens: resp.usage.inputTokens + resp.usage.outputTokens,
      },
    };
  }

  if (protocol === 'google-gemini') {
    const parts: Record<string, unknown>[] = [];
    if (resp.reasoning) {
      parts.push({
        text: resp.reasoning,
        thought: true,
        ...(resp.thoughtSignature ? { thoughtSignature: resp.thoughtSignature } : {}),
      });
    }
    if (resp.text) parts.push({ text: resp.text });
    for (const tc of resp.toolCalls) {
      parts.push({ functionCall: { name: tc.name, args: parseArgs(tc.argumentsJson) } });
    }
    return {
      candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }],
      usageMetadata: {
        promptTokenCount: resp.usage.inputTokens,
        candidatesTokenCount: resp.usage.outputTokens,
        totalTokenCount: resp.usage.inputTokens + resp.usage.outputTokens,
        cachedContentTokenCount: resp.usage.cacheReadTokens,
      },
    };
  }

  return {
    id: resp.id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: requestModel,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: resp.text,
          ...(resp.reasoning ? { reasoning_content: resp.reasoning } : {}),
          ...(resp.toolCalls.length > 0
            ? {
                tool_calls: resp.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.name, arguments: tc.argumentsJson },
                })),
              }
            : {}),
        },
        finish_reason: resp.toolCalls.length > 0 ? 'tool_calls' : resp.finishReason,
      },
    ],
    usage: {
      prompt_tokens: resp.usage.inputTokens,
      completion_tokens: resp.usage.outputTokens,
      total_tokens: resp.usage.inputTokens + resp.usage.outputTokens,
    },
  };
}

export interface SseTranslator {
  pushUpstreamChunk(chunk: string): string;
  finish(): string;
  getUsage(): UnifiedResponse['usage'];
}

function formatSse(eventName: string | null, data: unknown): string {
  const json = typeof data === 'string' ? data : JSON.stringify(data);
  return eventName ? `event: ${eventName}\ndata: ${json}\n\n` : `data: ${json}\n\n`;
}

type IrEvent =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | { kind: 'signature'; signature: string }
  | { kind: 'tool_start'; index: number; id: string; name: string }
  | { kind: 'tool_args'; index: number; delta: string }
  | { kind: 'stop'; reason: 'stop' | 'tool_calls' | 'length' };

export function createSseTranslator(
  upstreamProto: WireProtocol,
  ingressProto: WireProtocol,
  requestModel: string,
  placeholderToReal?: Record<string, string>
): SseTranslator {
  let lineBuffer = '';
  let finished = false;
  const msgId = `msg_${Date.now().toString(36)}`;
  const usage: UnifiedResponse['usage'] = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
  };
  const hasPlaceholders = Boolean(placeholderToReal) && Object.keys(placeholderToReal!).length > 0;
  const textUnmasker = hasPlaceholders ? new StreamUnmasker(placeholderToReal!) : null;
  const thinkingUnmasker = hasPlaceholders ? new StreamUnmasker(placeholderToReal!) : null;
  const toolUnmasker = hasPlaceholders ? new StreamUnmasker(placeholderToReal!) : null;

  let started = false;
  let nextIndex = 0;
  let openKind: 'text' | 'thinking' | 'tool' | null = null;
  let openIndex = 0;
  const tools = new Map<number, { id: string; name: string; args: string; emittedStart: boolean }>();
  let sawTools = false;
  let stopReason: 'stop' | 'tool_calls' | 'length' = 'stop';

  const emitIngressStart = (): string => {
    if (started) return '';
    started = true;
    if (ingressProto === 'anthropic-messages') {
      return formatSse('message_start', {
        type: 'message_start',
        message: {
          id: msgId,
          type: 'message',
          role: 'assistant',
          model: requestModel,
          content: [],
          usage: { input_tokens: usage.inputTokens, output_tokens: 0 },
        },
      });
    }
    if (ingressProto === 'openai-responses') {
      return formatSse('response.created', {
        type: 'response.created',
        response: { id: msgId, model: requestModel, status: 'in_progress' },
      });
    }
    return '';
  };

  const closeOpenBlock = (): string => {
    if (ingressProto !== 'anthropic-messages' || !openKind) return '';
    const out = formatSse('content_block_stop', { type: 'content_block_stop', index: openIndex });
    openKind = null;
    return out;
  };

  const ensureAnthropicBlock = (kind: 'text' | 'thinking' | 'tool', tool?: { id: string; name: string }): string => {
    let out = emitIngressStart();
    if (openKind === kind && kind !== 'tool') return out;
    if (openKind) out += closeOpenBlock();
    openKind = kind;
    openIndex = nextIndex++;
    if (kind === 'text') {
      out += formatSse('content_block_start', {
        type: 'content_block_start',
        index: openIndex,
        content_block: { type: 'text', text: '' },
      });
    } else if (kind === 'thinking') {
      out += formatSse('content_block_start', {
        type: 'content_block_start',
        index: openIndex,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      });
    } else {
      out += formatSse('content_block_start', {
        type: 'content_block_start',
        index: openIndex,
        content_block: { type: 'tool_use', id: tool?.id ?? 'call_0', name: tool?.name ?? 'tool', input: {} },
      });
    }
    return out;
  };

  const emitEvent = (ev: IrEvent): string => {
    let out = '';
    if (ev.kind === 'text') {
      const text = textUnmasker ? textUnmasker.push(ev.text) : ev.text;
      if (!text) return '';
      if (ingressProto === 'anthropic-messages') {
        out += ensureAnthropicBlock('text');
        out += formatSse('content_block_delta', {
          type: 'content_block_delta',
          index: openIndex,
          delta: { type: 'text_delta', text },
        });
        return out;
      }
      if (ingressProto === 'openai-responses') {
        out += emitIngressStart();
        out += formatSse('response.output_text.delta', { type: 'response.output_text.delta', delta: text });
        return out;
      }
      if (ingressProto === 'google-gemini') {
        return formatSse(null, { candidates: [{ content: { role: 'model', parts: [{ text }] } }] });
      }
      return formatSse(null, {
        id: msgId,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: requestModel,
        choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
      });
    }

    if (ev.kind === 'thinking') {
      const text = thinkingUnmasker ? thinkingUnmasker.push(ev.text) : ev.text;
      if (!text) return '';
      if (ingressProto === 'anthropic-messages') {
        out += ensureAnthropicBlock('thinking');
        out += formatSse('content_block_delta', {
          type: 'content_block_delta',
          index: openIndex,
          delta: { type: 'thinking_delta', thinking: text },
        });
        return out;
      }
      if (ingressProto === 'openai-chat') {
        return formatSse(null, {
          id: msgId,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: requestModel,
          choices: [{ index: 0, delta: { reasoning_content: text }, finish_reason: null }],
        });
      }
      if (ingressProto === 'openai-responses') {
        out += emitIngressStart();
        return out + formatSse('response.reasoning_text.delta', { type: 'response.reasoning_text.delta', delta: text });
      }
      return formatSse(null, {
        candidates: [{ content: { role: 'model', parts: [{ text, thought: true }] } }],
      });
    }

    if (ev.kind === 'signature') {
      if (ingressProto === 'anthropic-messages') {
        out += ensureAnthropicBlock('thinking');
        out += formatSse('content_block_delta', {
          type: 'content_block_delta',
          index: openIndex,
          delta: { type: 'signature_delta', signature: ev.signature },
        });
        return out;
      }
      if (ingressProto === 'google-gemini') {
        return formatSse(null, {
          candidates: [{ content: { role: 'model', parts: [{ thoughtSignature: ev.signature }] } }],
        });
      }
      return '';
    }

    if (ev.kind === 'tool_start') {
      sawTools = true;
      const slot = tools.get(ev.index) ?? { id: ev.id, name: ev.name, args: '', emittedStart: false };
      slot.id = ev.id || slot.id;
      slot.name = ev.name || slot.name;
      tools.set(ev.index, slot);
      if (ingressProto === 'anthropic-messages') {
        out += ensureAnthropicBlock('tool', { id: slot.id, name: slot.name });
        slot.emittedStart = true;
        return out;
      }
      if (ingressProto === 'openai-chat') {
        slot.emittedStart = true;
        return formatSse(null, {
          id: msgId,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: requestModel,
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: ev.index,
                    id: slot.id,
                    type: 'function',
                    function: { name: slot.name, arguments: '' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        });
      }
      if (ingressProto === 'openai-responses') {
        slot.emittedStart = true;
        out += emitIngressStart();
        return (
          out +
          formatSse('response.output_item.added', {
            type: 'response.output_item.added',
            output_index: ev.index,
            item: {
              type: 'function_call',
              id: slot.id,
              call_id: slot.id,
              name: slot.name,
              arguments: '',
            },
          })
        );
      }
      slot.emittedStart = true;
      return '';
    }

    if (ev.kind === 'tool_args') {
      sawTools = true;
      const delta = toolUnmasker ? toolUnmasker.push(ev.delta) : ev.delta;
      const slot = tools.get(ev.index) ?? {
        id: `call_${ev.index}`,
        name: 'tool',
        args: '',
        emittedStart: false,
      };
      if (!slot.emittedStart) {
        out += emitEvent({ kind: 'tool_start', index: ev.index, id: slot.id, name: slot.name });
      }
      slot.args += delta;
      tools.set(ev.index, slot);
      if (!delta) return out;
      if (ingressProto === 'anthropic-messages') {
        if (openKind !== 'tool') out += ensureAnthropicBlock('tool', { id: slot.id, name: slot.name });
        out += formatSse('content_block_delta', {
          type: 'content_block_delta',
          index: openIndex,
          delta: { type: 'input_json_delta', partial_json: delta },
        });
        return out;
      }
      if (ingressProto === 'openai-chat') {
        return (
          out +
          formatSse(null, {
            id: msgId,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model: requestModel,
            choices: [
              {
                index: 0,
                delta: { tool_calls: [{ index: ev.index, function: { arguments: delta } }] },
                finish_reason: null,
              },
            ],
          })
        );
      }
      if (ingressProto === 'openai-responses') {
        return (
          out +
          formatSse('response.function_call_arguments.delta', {
            type: 'response.function_call_arguments.delta',
            item_id: slot.id,
            output_index: ev.index,
            delta,
          })
        );
      }
      return out;
    }

    if (ev.kind === 'stop') {
      stopReason = ev.reason === 'stop' && sawTools ? 'tool_calls' : ev.reason;
    }
    return '';
  };

  const emitDone = (): string => {
    if (finished) return '';
    finished = true;
    let out = '';
    const tailText = textUnmasker ? textUnmasker.flush() : '';
    const tailThinking = thinkingUnmasker ? thinkingUnmasker.flush() : '';
    const tailTool = toolUnmasker ? toolUnmasker.flush() : '';
    if (tailText) out += emitEvent({ kind: 'text', text: tailText });
    if (tailThinking) out += emitEvent({ kind: 'thinking', text: tailThinking });
    if (tailTool) out += emitEvent({ kind: 'tool_args', index: 0, delta: tailTool });

    if (sawTools) stopReason = 'tool_calls';

    if (ingressProto === 'google-gemini') {
      for (const [index, slot] of tools.entries()) {
        let args: unknown = {};
        try {
          args = slot.args ? JSON.parse(slot.args) : {};
        } catch {
          args = { raw: slot.args };
        }
        out += formatSse(null, {
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ functionCall: { name: slot.name, args } }],
              },
              finishReason: 'STOP',
            },
          ],
        });
        void index;
      }
      return out;
    }

    if (ingressProto === 'anthropic-messages') {
      out += emitIngressStart();
      if (!openKind && !sawTools) out += ensureAnthropicBlock('text');
      if (openKind) out += closeOpenBlock();
      out += formatSse('message_delta', {
        type: 'message_delta',
        delta: {
          stop_reason: stopReason === 'tool_calls' ? 'tool_use' : stopReason === 'length' ? 'max_tokens' : 'end_turn',
          stop_sequence: null,
        },
        usage: { output_tokens: usage.outputTokens },
      });
      out += formatSse('message_stop', { type: 'message_stop' });
      return out;
    }

    if (ingressProto === 'openai-responses') {
      out += emitIngressStart();
      out += formatSse('response.completed', {
        type: 'response.completed',
        response: {
          id: msgId,
          status: 'completed',
          model: requestModel,
          usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens },
        },
      });
      return out;
    }

    out += formatSse(null, {
      id: msgId,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: requestModel,
      choices: [
        {
          index: 0,
          delta: {},
          finish_reason: stopReason === 'tool_calls' ? 'tool_calls' : stopReason === 'length' ? 'length' : 'stop',
        },
      ],
      usage: {
        prompt_tokens: usage.inputTokens,
        completion_tokens: usage.outputTokens,
        total_tokens: usage.inputTokens + usage.outputTokens,
      },
    });
    out += formatSse(null, '[DONE]');
    return out;
  };

  const applyUsage = (u: UnifiedResponse['usage']) => {
    usage.inputTokens = u.inputTokens || usage.inputTokens;
    usage.outputTokens = u.outputTokens || usage.outputTokens;
    usage.cacheReadTokens = u.cacheReadTokens || usage.cacheReadTokens;
    usage.cacheWriteTokens = u.cacheWriteTokens || usage.cacheWriteTokens;
    usage.reasoningTokens = u.reasoningTokens || usage.reasoningTokens;
  };

  const parseUpstream = (parsed: Record<string, unknown>): IrEvent[] => {
    const events: IrEvent[] = [];
    if (upstreamProto === 'openai-chat') {
      if (parsed.usage) applyUsage(extractUsageFromJson('openai-chat', parsed));
      const choice = asArray<Record<string, unknown>>(parsed.choices)[0];
      if (!choice) return events;
      const delta = (choice.delta as Record<string, unknown>) ?? {};
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        events.push({ kind: 'thinking', text: delta.reasoning_content });
      }
      if (typeof delta.content === 'string' && delta.content) {
        events.push({ kind: 'text', text: delta.content });
      }
      for (const tc of asArray<Record<string, unknown>>(delta.tool_calls)) {
        const index = Number(tc.index ?? 0);
        const fn = (tc.function as Record<string, unknown>) ?? {};
        if (tc.id || fn.name) {
          events.push({
            kind: 'tool_start',
            index,
            id: String(tc.id ?? `call_${index}`),
            name: String(fn.name ?? 'tool'),
          });
        }
        if (typeof fn.arguments === 'string' && fn.arguments) {
          events.push({ kind: 'tool_args', index, delta: fn.arguments });
        }
      }
      if (choice.finish_reason === 'tool_calls') events.push({ kind: 'stop', reason: 'tool_calls' });
      else if (choice.finish_reason === 'length') events.push({ kind: 'stop', reason: 'length' });
      else if (choice.finish_reason) events.push({ kind: 'stop', reason: 'stop' });
      return events;
    }

    if (upstreamProto === 'anthropic-messages') {
      if (parsed.type === 'message_start') {
        applyUsage(extractUsageFromJson('anthropic-messages', (parsed.message as Record<string, unknown>) ?? {}));
      } else if (parsed.type === 'content_block_start') {
        const block = (parsed.content_block as Record<string, unknown>) ?? {};
        const index = Number(parsed.index ?? 0);
        if (block.type === 'tool_use') {
          events.push({
            kind: 'tool_start',
            index,
            id: String(block.id ?? `call_${index}`),
            name: String(block.name ?? 'tool'),
          });
        }
      } else if (parsed.type === 'content_block_delta') {
        const delta = (parsed.delta as Record<string, unknown>) ?? {};
        const index = Number(parsed.index ?? 0);
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          events.push({ kind: 'text', text: delta.text });
        } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          events.push({ kind: 'thinking', text: delta.thinking });
        } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
          events.push({ kind: 'signature', signature: delta.signature });
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          events.push({ kind: 'tool_args', index, delta: delta.partial_json });
        }
      } else if (parsed.type === 'message_delta') {
        applyUsage(extractUsageFromJson('anthropic-messages', parsed));
        const delta = (parsed.delta as Record<string, unknown>) ?? {};
        if (delta.stop_reason === 'tool_use') events.push({ kind: 'stop', reason: 'tool_calls' });
        else if (delta.stop_reason === 'max_tokens') events.push({ kind: 'stop', reason: 'length' });
        else if (delta.stop_reason) events.push({ kind: 'stop', reason: 'stop' });
      } else if (parsed.type === 'message_stop') {
        events.push({ kind: 'stop', reason: sawTools ? 'tool_calls' : 'stop' });
      }
      return events;
    }

    if (upstreamProto === 'openai-responses') {
      if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
        events.push({ kind: 'text', text: parsed.delta });
      } else if (
        (parsed.type === 'response.reasoning_text.delta' || parsed.type === 'response.reasoning_summary_text.delta') &&
        typeof parsed.delta === 'string'
      ) {
        events.push({ kind: 'thinking', text: parsed.delta });
      } else if (parsed.type === 'response.output_item.added') {
        const item = (parsed.item as Record<string, unknown>) ?? {};
        if (item.type === 'function_call') {
          events.push({
            kind: 'tool_start',
            index: Number(parsed.output_index ?? 0),
            id: String(item.call_id ?? item.id ?? 'call_0'),
            name: String(item.name ?? 'tool'),
          });
        }
      } else if (parsed.type === 'response.function_call_arguments.delta' && typeof parsed.delta === 'string') {
        events.push({
          kind: 'tool_args',
          index: Number(parsed.output_index ?? 0),
          delta: parsed.delta,
        });
      } else if (parsed.type === 'response.completed') {
        const resp = (parsed.response as Record<string, unknown>) ?? {};
        applyUsage(extractUsageFromJson('openai-responses', resp));
        events.push({ kind: 'stop', reason: sawTools ? 'tool_calls' : 'stop' });
      }
      return events;
    }

    const cand = asArray<Record<string, unknown>>(parsed.candidates)[0];
    const parts = asArray<Record<string, unknown>>(((cand?.content as Record<string, unknown>) ?? {}).parts);
    for (const p of parts) {
      if (typeof p.thoughtSignature === 'string') {
        events.push({ kind: 'signature', signature: p.thoughtSignature });
      }
      if (p.thought === true && typeof p.text === 'string') {
        events.push({ kind: 'thinking', text: p.text });
      } else if (typeof p.text === 'string' && p.text) {
        events.push({ kind: 'text', text: p.text });
      }
      if (p.functionCall && typeof p.functionCall === 'object') {
        const fc = p.functionCall as Record<string, unknown>;
        const index = tools.size;
        events.push({
          kind: 'tool_start',
          index,
          id: `call_${index}`,
          name: String(fc.name ?? 'tool'),
        });
        events.push({ kind: 'tool_args', index, delta: JSON.stringify(fc.args ?? {}) });
      }
    }
    if (parsed.usageMetadata) applyUsage(extractUsageFromJson('google-gemini', parsed));
    if (cand?.finishReason === 'STOP') events.push({ kind: 'stop', reason: sawTools ? 'tool_calls' : 'stop' });
    return events;
  };

  const processDataPayload = (dataStr: string): string => {
    if (!dataStr) return '';
    if (dataStr === '[DONE]') return emitDone();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(dataStr) as Record<string, unknown>;
    } catch {
      return '';
    }
    let out = '';
    let shouldFinish = false;
    for (const ev of parseUpstream(parsed)) {
      if (ev.kind === 'stop') {
        stopReason = ev.reason;
        shouldFinish = true;
      } else {
        out += emitEvent(ev);
      }
    }
    if (shouldFinish) out += emitDone();
    return out;
  };

  return {
    pushUpstreamChunk(chunk: string): string {
      lineBuffer += chunk;
      let out = '';
      let nlIdx: number;
      while ((nlIdx = lineBuffer.indexOf('\n')) !== -1) {
        const line = lineBuffer.slice(0, nlIdx).replace(/\r$/, '');
        lineBuffer = lineBuffer.slice(nlIdx + 1);
        if (line.startsWith('data:')) {
          out += processDataPayload(line.slice(5).trim());
        }
      }
      return out;
    },
    finish(): string {
      let out = '';
      if (lineBuffer.trim().startsWith('data:')) {
        out += processDataPayload(lineBuffer.trim().slice(5).trim());
        lineBuffer = '';
      }
      out += emitDone();
      return out;
    },
    getUsage() {
      return usage;
    },
  };
}
