import type { MiddlewarePlugin, WireProtocol } from '../types/pica';

export interface CanonicalRequest {
  model: string;
  system: string;
  userMessage: string;
  temperature: number;
  reasoningEffort: 'low' | 'medium' | 'high';
  stream: boolean;
  toolName: string;
}

export const SAMPLE_CANONICAL_REQUEST: CanonicalRequest = {
  model: 'deepseek/deepseek-v4-pro',
  system: 'You are a meticulous coding agent. Edit files surgically and verify with tests.',
  userMessage: '帮我排查 gateway.ts 中 SSE 流式 tool_use 拼接截断的原因，并给出最小补丁。',
  temperature: 0.2,
  reasoningEffort: 'high',
  stream: true,
  toolName: 'read_file',
};

export function protocolLabel(protocol: WireProtocol): string {
  switch (protocol) {
    case 'anthropic-messages':
      return 'Anthropic Messages';
    case 'openai-responses':
      return 'OpenAI Responses';
    case 'openai-chat':
      return 'OpenAI Chat';
    case 'google-gemini':
      return 'Google Gemini';
  }
}

export function protocolEndpoint(protocol: WireProtocol, model: string): string {
  switch (protocol) {
    case 'anthropic-messages':
      return 'POST /v1/messages';
    case 'openai-responses':
      return 'POST /v1/responses';
    case 'openai-chat':
      return 'POST /v1/chat/completions';
    case 'google-gemini':
      return `POST /v1beta/models/${model.split('/').pop()}:streamGenerateContent?alt=sse`;
  }
}

export function buildProtocolPayload(
  protocol: WireProtocol,
  req: CanonicalRequest
): Record<string, unknown> {
  const bareModel = req.model.includes('/') ? req.model.split('/').slice(1).join('/') : req.model;

  if (protocol === 'anthropic-messages') {
    const budgetTokens = req.reasoningEffort === 'high' ? 16000 : req.reasoningEffort === 'medium' ? 6000 : 2048;
    return {
      model: bareModel,
      max_tokens: Math.max(8192, budgetTokens + 2048),
      stream: req.stream,
      system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
      thinking: {
        type: 'enabled',
        budget_tokens: budgetTokens,
      },
      tools: [
        {
          name: req.toolName,
          description: 'Read UTF-8 file contents by path',
          input_schema: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      ],
      messages: [{ role: 'user', content: req.userMessage }],
    };
  }

  if (protocol === 'openai-responses') {
    return {
      model: bareModel,
      stream: req.stream,
      instructions: req.system,
      reasoning: { effort: req.reasoningEffort, summary: 'auto' },
      tools: [
        {
          type: 'function',
          name: req.toolName,
          description: 'Read UTF-8 file contents by path',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      ],
      input: [
        {
          role: 'user',
          content: [{ type: 'input_text', text: req.userMessage }],
        },
      ],
    };
  }

  if (protocol === 'google-gemini') {
    return {
      systemInstruction: { parts: [{ text: req.system }] },
      generationConfig: {
        temperature: req.temperature,
        thinkingConfig: {
          thinkingBudget: req.reasoningEffort === 'high' ? 16384 : 4096,
        },
      },
      tools: [
        {
          functionDeclarations: [
            {
              name: req.toolName,
              description: 'Read UTF-8 file contents by path',
              parameters: {
                type: 'OBJECT',
                properties: { path: { type: 'STRING' } },
                required: ['path'],
              },
            },
          ],
        },
      ],
      contents: [{ role: 'user', parts: [{ text: req.userMessage }] }],
    };
  }

  // OpenAI Chat Completions
  return {
    model: bareModel,
    stream: req.stream,
    temperature: req.temperature,
    reasoning_effort: req.reasoningEffort,
    stream_options: { include_usage: true },
    tools: [
      {
        type: 'function',
        function: {
          name: req.toolName,
          description: 'Read UTF-8 file contents by path',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path'],
          },
        },
      },
    ],
    messages: [
      { role: 'system', content: req.system },
      { role: 'user', content: req.userMessage },
    ],
  };
}

export interface MiddlewareRunResult {
  outputBody: Record<string, unknown>;
  logs: string[];
  blocked: boolean;
  error?: string;
}

export function applyMiddlewaresToPayload(
  initialBody: Record<string, unknown>,
  middlewares: MiddlewarePlugin[]
): MiddlewareRunResult {
  let body = structuredClone(initialBody);
  const logs: string[] = [];

  for (const mw of middlewares) {
    if (!mw.enabled || mw.phase !== 'onRequest') continue;
    try {
      const cfg = JSON.parse(mw.configJson || '{}') as Record<string, unknown>;
      if (mw.id === 'model-map') {
        const mapping = (cfg.mapping ?? {}) as Record<string, string>;
        const curModel = String(body.model ?? '');
        if (mapping[curModel]) {
          logs.push(`[model-map] ${curModel} → ${mapping[curModel]} (响应将保留原名)`);
          body = { ...body, model: mapping[curModel] };
        } else {
          logs.push(`[model-map] 未命中别名表，保持 ${curModel || '(inline)'}`);
        }
      } else if (mw.id === 'param-override') {
        body = { ...body, ...cfg };
        logs.push(`[param-override] 已合并覆写字段：${Object.keys(cfg).join(', ')}`);
      } else if (mw.id === 'system-prompt') {
        const prepend = String(cfg.prepend ?? '');
        if (prepend) {
          if (typeof body.system === 'string') {
            body.system = body.system ? `${prepend}\n${body.system}` : prepend;
          } else if (Array.isArray(body.system)) {
            body.system.unshift({ type: 'text', text: prepend });
          } else if (
            body.systemInstruction &&
            typeof body.systemInstruction === 'object' &&
            Array.isArray((body.systemInstruction as Record<string, unknown>).parts)
          ) {
            const instruction = body.systemInstruction as Record<string, unknown>;
            instruction.parts = [{ text: prepend }, ...(instruction.parts as unknown[])];
          } else if (typeof body.instructions === 'string') {
            body.instructions = body.instructions ? `${prepend}\n${body.instructions}` : prepend;
          } else if (Array.isArray(body.messages)) {
            const first = body.messages[0] as { role?: string; content?: unknown } | undefined;
            if (first?.role === 'system' || first?.role === 'developer') {
              if (Array.isArray(first.content)) {
                first.content = [{ type: 'text', text: prepend }, ...first.content];
              } else {
                first.content = first.content ? `${prepend}\n${String(first.content)}` : prepend;
              }
            } else {
              body.messages.unshift({ role: 'system', content: prepend });
            }
          } else if (!Array.isArray(body.contents) && body.input !== undefined) {
            body.instructions = prepend;
          }
          logs.push(`[system-prompt] 已前置团队工程提示词 (${prepend.length} 字符)`);
        }
      } else if (mw.id === 'word-guard') {
        const patterns = (cfg.blockPatterns ?? []) as string[];
        const serialized = JSON.stringify(body);
        const hit = patterns.find((p) => p && serialized.includes(p));
        if (hit) {
          logs.push(`[word-guard] 命中危险模式「${hit}」，已拒绝放行！`);
          return {
            outputBody: body,
            logs,
            blocked: true,
            error: `Blocked by word-guard: matched "${hit}"`,
          };
        }
        logs.push('[word-guard] 安全扫描通过');
      }
    } catch (err) {
      logs.push(`[${mw.id}] 配置解析异常，按 Magpie 容错原则原样放行 (${String(err)})`);
    }
  }

  return { outputBody: body, logs, blocked: false };
}
