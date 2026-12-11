import type { WireProtocol } from '../src/types/pica';
import { StreamUnmasker } from './streamUnmask';

export interface UnifiedToolDef {
  name: string;
  description?: string;
  parameters: Record<string, unknown>;
}

export interface UnifiedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface UnifiedMessage {
  role: 'user' | 'assistant' | 'tool';
  text?: string;
  reasoning?: string;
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
  reasoningEffort?: 'low' | 'medium' | 'high';
}

export interface UnifiedResponse {
  id: string;
  model: string;
  text: string;
  reasoning?: string;
  toolCalls: UnifiedToolCall[];
  finishReason: 'stop' | 'tool_calls' | 'length';
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    reasoningTokens: number;
  };
}

function asArray<T = unknown>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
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

  if (protocol === 'anthropic-messages') {
    const system = extractTextBlocks(body.system);
    const messages: UnifiedMessage[] = [];
    for (const msg of asArray<Record<string, unknown>>(body.messages)) {
      const role = msg.role === 'assistant' ? 'assistant' : 'user';
      if (typeof msg.content === 'string') {
        messages.push({ role, text: msg.content });
        continue;
      }
      const blocks = asArray<Record<string, unknown>>(msg.content);
      const textParts: string[] = [];
      const thinkingParts: string[] = [];
      const toolCalls: UnifiedToolCall[] = [];
      const toolResults: UnifiedMessage[] = [];

      for (const b of blocks) {
        if (b.type === 'text' && typeof b.text === 'string') {
          textParts.push(b.text);
        } else if (b.type === 'thinking' && typeof b.thinking === 'string') {
          thinkingParts.push(b.thinking);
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

      if (toolResults.length > 0) {
        messages.push(...toolResults);
      }
      if (textParts.length > 0 || toolCalls.length > 0 || thinkingParts.length > 0) {
        messages.push({
          role,
          text: textParts.join('\n') || undefined,
          reasoning: thinkingParts.join('\n') || undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        });
      }
    }

    const tools: UnifiedToolDef[] = asArray<Record<string, unknown>>(body.tools).map((t) => ({
      name: String(t.name ?? 'tool'),
      description: typeof t.description === 'string' ? t.description : undefined,
      parameters: (t.input_schema as Record<string, unknown>) ?? { type: 'object', properties: {} },
    }));

    let reasoningEffort: UnifiedChatRequest['reasoningEffort'];
    const thinking = body.thinking as Record<string, unknown> | undefined;
    if (thinking && thinking.type === 'enabled') {
      const budget = Number(thinking.budget_tokens ?? 8000);
      reasoningEffort = budget >= 12000 ? 'high' : budget >= 4000 ? 'medium' : 'low';
    }

    return { model, system, messages, tools, temperature, maxTokens, stream, reasoningEffort };
  }

  if (protocol === 'openai-responses') {
    const system = typeof body.instructions === 'string' ? body.instructions : '';
    const messages: UnifiedMessage[] = [];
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
      const role = item.role === 'assistant' ? 'assistant' : item.role === 'system' ? 'user' : 'user';
      const text = extractTextBlocks(item.content);
      if (text) messages.push({ role, text });
    }

    const tools: UnifiedToolDef[] = asArray<Record<string, unknown>>(body.tools).map((t) => ({
      name: String(t.name ?? 'tool'),
      description: typeof t.description === 'string' ? t.description : undefined,
      parameters: (t.parameters as Record<string, unknown>) ?? { type: 'object', properties: {} },
    }));

    const reasoningObj = body.reasoning as Record<string, unknown> | undefined;
    const effortRaw = reasoningObj?.effort;
    const reasoningEffort =
      effortRaw === 'low' || effortRaw === 'medium' || effortRaw === 'high'
        ? effortRaw
        : undefined;

    return { model, system, messages, tools, temperature, maxTokens, stream, reasoningEffort };
  }

  if (protocol === 'google-gemini') {
    const sysInst = body.systemInstruction as Record<string, unknown> | undefined;
    const system = sysInst ? extractTextBlocks(sysInst.parts) : '';
    const messages: UnifiedMessage[] = [];
    for (const c of asArray<Record<string, unknown>>(body.contents)) {
      const role = c.role === 'model' ? 'assistant' : 'user';
      const parts = asArray<Record<string, unknown>>(c.parts);
      const textParts: string[] = [];
      const toolCalls: UnifiedToolCall[] = [];
      for (const p of parts) {
        if (typeof p.text === 'string') textParts.push(p.text);
        if (p.functionCall && typeof p.functionCall === 'object') {
          const fc = p.functionCall as Record<string, unknown>;
          toolCalls.push({
            id: `call_${Math.random().toString(36).slice(2, 8)}`,
            name: String(fc.name ?? 'tool'),
            argumentsJson: JSON.stringify(fc.args ?? {}),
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
      if (textParts.length > 0 || toolCalls.length > 0) {
        messages.push({
          role,
          text: textParts.join('\n') || undefined,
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
    return { model, system, messages, tools, temperature: geminiTemp, maxTokens, stream };
  }

  // openai-chat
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

  const effortRaw = body.reasoning_effort;
  const reasoningEffort =
    effortRaw === 'low' || effortRaw === 'medium' || effortRaw === 'high' ? effortRaw : undefined;

  return {
    model,
    system: sysParts.join('\n'),
    messages,
    tools,
    temperature,
    maxTokens,
    stream,
    reasoningEffort,
  };
}

export function encodeOutgoingRequest(
  protocol: WireProtocol,
  req: UnifiedChatRequest,
  targetModelId: string
): Record<string, unknown> {
  if (protocol === 'anthropic-messages') {
    const messages = req.messages.map((m) => {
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
      if (m.role === 'assistant' && m.toolCalls?.length) {
        const blocks: Record<string, unknown>[] = [];
        if (m.text) blocks.push({ type: 'text', text: m.text });
        for (const tc of m.toolCalls) {
          let parsedInput: unknown = {};
          try {
            parsedInput = JSON.parse(tc.argumentsJson);
          } catch {
            parsedInput = { raw: tc.argumentsJson };
          }
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: parsedInput });
        }
        return { role: 'assistant', content: blocks };
      }
      return { role: m.role, content: m.text ?? '' };
    });

    const payload: Record<string, unknown> = {
      model: targetModelId,
      max_tokens: req.maxTokens ?? 4096,
      stream: req.stream,
      messages,
    };
    if (req.system) payload.system = req.system;
    if (req.temperature !== undefined) payload.temperature = req.temperature;
    if (req.tools.length > 0) {
      payload.tools = req.tools.map((t) => ({
        name: t.name,
        description: t.description ?? '',
        input_schema: t.parameters,
      }));
    }
    if (req.reasoningEffort) {
      payload.thinking = {
        type: 'enabled',
        budget_tokens:
          req.reasoningEffort === 'high' ? 16000 : req.reasoningEffort === 'medium' ? 6000 : 2048,
      };
    }
    return payload;
  }

  if (protocol === 'openai-responses') {
    const input: Record<string, unknown>[] = [];
    for (const m of req.messages) {
      if (m.role === 'tool') {
        input.push({
          type: 'function_call_output',
          call_id: m.toolCallId ?? 'call_0',
          output: m.text ?? '',
        });
      } else if (m.role === 'assistant' && m.toolCalls?.length) {
        for (const tc of m.toolCalls) {
          input.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.name,
            arguments: tc.argumentsJson,
          });
        }
      } else {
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
      if (m.text) parts.push({ text: m.text });
      for (const tc of m.toolCalls ?? []) {
        let args: unknown = {};
        try {
          args = JSON.parse(tc.argumentsJson);
        } catch {
          args = {};
        }
        parts.push({ functionCall: { name: tc.name, args } });
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });

    const payload: Record<string, unknown> = { contents };
    if (req.system) payload.systemInstruction = { parts: [{ text: req.system }] };
    if (req.temperature !== undefined || req.maxTokens !== undefined) {
      payload.generationConfig = {
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.maxTokens !== undefined ? { maxOutputTokens: req.maxTokens } : {}),
      };
    }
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

  // openai-chat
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
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.argumentsJson },
        })),
      });
    } else {
      messages.push({ role: m.role, content: m.text ?? '' });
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

export function extractUsageFromJson(
  protocol: WireProtocol,
  json: Record<string, unknown>
): UnifiedResponse['usage'] {
  if (protocol === 'anthropic-messages') {
    const u = (json.usage as Record<string, unknown>) ?? {};
    return {
      inputTokens: Number(u.input_tokens ?? 0),
      outputTokens: Number(u.output_tokens ?? 0),
      cacheReadTokens: Number(u.cache_read_input_tokens ?? 0),
      reasoningTokens: 0,
    };
  }
  if (protocol === 'google-gemini') {
    const u = (json.usageMetadata as Record<string, unknown>) ?? {};
    return {
      inputTokens: Number(u.promptTokenCount ?? 0),
      outputTokens: Number(u.candidatesTokenCount ?? 0),
      cacheReadTokens: Number(u.cachedContentTokenCount ?? 0),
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
      reasoningTokens: Number(outDetails.reasoning_tokens ?? 0),
    };
  }
  // openai-chat
  const u = (json.usage as Record<string, unknown>) ?? {};
  const promptDetails = (u.prompt_tokens_details as Record<string, unknown>) ?? {};
  const compDetails = (u.completion_tokens_details as Record<string, unknown>) ?? {};
  return {
    inputTokens: Number(u.prompt_tokens ?? u.input_tokens ?? 0),
    outputTokens: Number(u.completion_tokens ?? u.output_tokens ?? 0),
    cacheReadTokens: Number(promptDetails.cached_tokens ?? 0),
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
    const reasonings: string[] = [];
    const toolCalls: UnifiedToolCall[] = [];
    for (const block of content) {
      if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
      if (block.type === 'thinking' && typeof block.thinking === 'string') {
        reasonings.push(block.thinking);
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
      reasoning: reasonings.join('\n') || undefined,
      toolCalls,
      finishReason: json.stop_reason === 'tool_use' ? 'tool_calls' : json.stop_reason === 'max_tokens' ? 'length' : 'stop',
      usage,
    };
  }

  if (protocol === 'openai-responses') {
    const texts: string[] = [];
    const toolCalls: UnifiedToolCall[] = [];
    if (typeof json.output_text === 'string') texts.push(json.output_text);
    for (const item of asArray<Record<string, unknown>>(json.output)) {
      if (item.type === 'message') {
        texts.push(extractTextBlocks(item.content));
      } else if (item.type === 'function_call') {
        toolCalls.push({
          id: String(item.call_id ?? item.id ?? 'call_0'),
          name: String(item.name ?? 'tool'),
          argumentsJson: String(item.arguments ?? '{}'),
        });
      }
    }
    return {
      id: String(json.id ?? `resp_${Date.now().toString(36)}`),
      model: String(json.model ?? fallbackModel),
      text: texts.filter(Boolean).join('\n'),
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
    const toolCalls: UnifiedToolCall[] = [];
    for (const p of parts) {
      if (typeof p.text === 'string') texts.push(p.text);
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
      toolCalls,
      finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
      usage,
    };
  }

  // openai-chat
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
    reasoning:
      typeof message.reasoning_content === 'string' ? message.reasoning_content : undefined,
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
    if (resp.reasoning) {
      content.push({ type: 'thinking', thinking: resp.reasoning });
    }
    if (resp.text || resp.toolCalls.length === 0) {
      content.push({ type: 'text', text: resp.text });
    }
    for (const tc of resp.toolCalls) {
      let input: unknown = {};
      try {
        input = JSON.parse(tc.argumentsJson);
      } catch {
        input = { raw: tc.argumentsJson };
      }
      content.push({ type: 'tool_use', id: tc.id, name: tc.name, input });
    }
    return {
      id: resp.id,
      type: 'message',
      role: 'assistant',
      model: requestModel,
      content,
      stop_reason: resp.toolCalls.length > 0 ? 'tool_use' : resp.finishReason === 'length' ? 'max_tokens' : 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: resp.usage.inputTokens,
        output_tokens: resp.usage.outputTokens,
        cache_read_input_tokens: resp.usage.cacheReadTokens,
      },
    };
  }

  if (protocol === 'openai-responses') {
    const output: Record<string, unknown>[] = [];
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
    if (resp.text) parts.push({ text: resp.text });
    for (const tc of resp.toolCalls) {
      let args: unknown = {};
      try {
        args = JSON.parse(tc.argumentsJson);
      } catch {
        args = {};
      }
      parts.push({ functionCall: { name: tc.name, args } });
    }
    return {
      candidates: [
        {
          content: { role: 'model', parts },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: {
        promptTokenCount: resp.usage.inputTokens,
        candidatesTokenCount: resp.usage.outputTokens,
        totalTokenCount: resp.usage.inputTokens + resp.usage.outputTokens,
      },
    };
  }

  // openai-chat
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
        finish_reason: resp.finishReason,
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

/**
 * Stateful streaming SSE translator that reads raw upstream SSE frames,
 * extracts text/thinking/usage deltas, and emits valid frames in the client's ingress protocol.
 */
export function createSseTranslator(
  upstreamProto: WireProtocol,
  ingressProto: WireProtocol,
  requestModel: string,
  placeholderToReal?: Record<string, string>
): SseTranslator {
  let lineBuffer = '';
  let started = false;
  let blockStarted = false;
  let finished = false;
  const msgId = `msg_${Date.now().toString(36)}`;
  const usage: UnifiedResponse['usage'] = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    reasoningTokens: 0,
  };
  const hasPlaceholders =
    Boolean(placeholderToReal) && Object.keys(placeholderToReal!).length > 0;
  const textUnmasker = hasPlaceholders ? new StreamUnmasker(placeholderToReal!) : null;
  const thinkingUnmasker = hasPlaceholders
    ? new StreamUnmasker(placeholderToReal!)
    : null;

  const emitRawDelta = (textDelta: string, thinkingDelta?: string): string => {
    let out = '';
    if (ingressProto === 'anthropic-messages') {
      if (!started) {
        started = true;
        out += formatSse('message_start', {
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
      if (!blockStarted) {
        blockStarted = true;
        out += formatSse('content_block_start', {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        });
      }
      if (textDelta) {
        out += formatSse('content_block_delta', {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: textDelta },
        });
      }
      return out;
    }

    if (ingressProto === 'openai-responses') {
      if (!started) {
        started = true;
        out += formatSse('response.created', {
          type: 'response.created',
          response: { id: msgId, model: requestModel, status: 'in_progress' },
        });
      }
      if (textDelta) {
        out += formatSse('response.output_text.delta', {
          type: 'response.output_text.delta',
          delta: textDelta,
        });
      }
      return out;
    }

    if (ingressProto === 'google-gemini') {
      if (textDelta) {
        out += formatSse(null, {
          candidates: [{ content: { role: 'model', parts: [{ text: textDelta }] } }],
        });
      }
      return out;
    }

    // openai-chat
    if (textDelta || thinkingDelta) {
      out += formatSse(null, {
        id: msgId,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: requestModel,
        choices: [
          {
            index: 0,
            delta: {
              ...(textDelta ? { content: textDelta } : {}),
              ...(thinkingDelta ? { reasoning_content: thinkingDelta } : {}),
            },
            finish_reason: null,
          },
        ],
      });
    }
    return out;
  };

  const emitDelta = (textDelta: string, thinkingDelta?: string): string => {
    const safeText = textUnmasker && textDelta ? textUnmasker.push(textDelta) : textDelta;
    const safeThinking =
      thinkingUnmasker && thinkingDelta
        ? thinkingUnmasker.push(thinkingDelta)
        : thinkingDelta;
    return emitRawDelta(safeText, safeThinking);
  };

  const emitDone = (): string => {
    if (finished) return '';
    finished = true;
    let out = '';

    const tailText = textUnmasker ? textUnmasker.flush() : '';
    const tailThinking = thinkingUnmasker ? thinkingUnmasker.flush() : '';
    if (tailText || tailThinking) {
      out += emitRawDelta(tailText, tailThinking);
    }

    if (ingressProto === 'anthropic-messages') {
      if (!started) {
        out += emitRawDelta('');
      }
      if (blockStarted) {
        out += formatSse('content_block_stop', { type: 'content_block_stop', index: 0 });
      }
      out += formatSse('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: usage.outputTokens },
      });
      out += formatSse('message_stop', { type: 'message_stop' });
      return out;
    }
    if (ingressProto === 'openai-responses') {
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
    if (ingressProto === 'google-gemini') {
      return out;
    }
    out += formatSse(null, {
      id: msgId,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: requestModel,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: usage.inputTokens,
        completion_tokens: usage.outputTokens,
        total_tokens: usage.inputTokens + usage.outputTokens,
      },
    });
    out += formatSse(null, '[DONE]');
    return out;
  };

  const processDataPayload = (dataStr: string): string => {
    if (!dataStr) return '';
    if (dataStr === '[DONE]') {
      return emitDone();
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(dataStr) as Record<string, unknown>;
    } catch {
      return '';
    }

    if (upstreamProto === 'openai-chat') {
      if (parsed.usage && typeof parsed.usage === 'object') {
        const u = extractUsageFromJson('openai-chat', parsed);
        usage.inputTokens = u.inputTokens || usage.inputTokens;
        usage.outputTokens = u.outputTokens || usage.outputTokens;
        usage.cacheReadTokens = u.cacheReadTokens || usage.cacheReadTokens;
        usage.reasoningTokens = u.reasoningTokens || usage.reasoningTokens;
      }
      const choice = asArray<Record<string, unknown>>(parsed.choices)[0];
      if (!choice) return '';
      const delta = (choice.delta as Record<string, unknown>) ?? {};
      const text = typeof delta.content === 'string' ? delta.content : '';
      const thinking =
        typeof delta.reasoning_content === 'string' ? delta.reasoning_content : undefined;
      let out = emitDelta(text, thinking);
      if (choice.finish_reason) {
        out += emitDone();
      }
      return out;
    }

    if (upstreamProto === 'anthropic-messages') {
      if (parsed.type === 'message_start') {
        const msg = (parsed.message as Record<string, unknown>) ?? {};
        const u = extractUsageFromJson('anthropic-messages', msg);
        usage.inputTokens = u.inputTokens || usage.inputTokens;
        usage.cacheReadTokens = u.cacheReadTokens || usage.cacheReadTokens;
      } else if (parsed.type === 'content_block_delta') {
        const delta = (parsed.delta as Record<string, unknown>) ?? {};
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          return emitDelta(delta.text);
        }
        if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          return emitDelta('', delta.thinking);
        }
      } else if (parsed.type === 'message_delta') {
        const u = extractUsageFromJson('anthropic-messages', parsed);
        usage.outputTokens = u.outputTokens || usage.outputTokens;
      } else if (parsed.type === 'message_stop') {
        return emitDone();
      }
      return '';
    }

    if (upstreamProto === 'openai-responses') {
      if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
        return emitDelta(parsed.delta);
      }
      if (parsed.type === 'response.completed') {
        const resp = (parsed.response as Record<string, unknown>) ?? {};
        const u = extractUsageFromJson('openai-responses', resp);
        usage.inputTokens = u.inputTokens || usage.inputTokens;
        usage.outputTokens = u.outputTokens || usage.outputTokens;
        return emitDone();
      }
      return '';
    }

    // google-gemini
    const cand = asArray<Record<string, unknown>>(parsed.candidates)[0];
    const parts = asArray<Record<string, unknown>>(
      ((cand?.content as Record<string, unknown>) ?? {}).parts
    );
    const text = parts
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join('');
    if (parsed.usageMetadata) {
      const u = extractUsageFromJson('google-gemini', parsed);
      usage.inputTokens = u.inputTokens || usage.inputTokens;
      usage.outputTokens = u.outputTokens || usage.outputTokens;
    }
    let out = text ? emitDelta(text) : '';
    if (cand?.finishReason === 'STOP') {
      out += emitDone();
    }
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
          const payload = line.slice(5).trim();
          out += processDataPayload(payload);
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
