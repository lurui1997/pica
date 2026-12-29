import assert from 'node:assert/strict';
import { createSseTranslator } from '../server/translator';
import type { WireProtocol } from '../src/types/pica';

const PROTOCOLS: WireProtocol[] = [
  'openai-chat',
  'openai-responses',
  'anthropic-messages',
  'google-gemini',
];

function sse(event: string | null, data: unknown): string {
  const json = typeof data === 'string' ? data : JSON.stringify(data);
  return event ? `event: ${event}\ndata: ${json}\n\n` : `data: ${json}\n\n`;
}

function openaiChatToolStream(): string {
  return (
    sse(null, {
      id: 'chatcmpl_tool',
      object: 'chat.completion.chunk',
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: 'call_read',
                type: 'function',
                function: { name: 'read_file', arguments: '' },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    }) +
    sse(null, {
      id: 'chatcmpl_tool',
      object: 'chat.completion.chunk',
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ index: 0, function: { arguments: '{"path":' } }],
          },
          finish_reason: null,
        },
      ],
    }) +
    sse(null, {
      id: 'chatcmpl_tool',
      object: 'chat.completion.chunk',
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [{ index: 0, function: { arguments: '"src/a.ts"}' } }],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }) +
    sse(null, '[DONE]')
  );
}

function openaiResponsesToolStream(): string {
  return (
    sse('response.created', {
      type: 'response.created',
      response: { id: 'resp_tool', status: 'in_progress' },
    }) +
    sse('response.output_item.added', {
      type: 'response.output_item.added',
      output_index: 0,
      item: {
        type: 'function_call',
        id: 'fc_1',
        call_id: 'call_read',
        name: 'read_file',
        arguments: '',
      },
    }) +
    sse('response.function_call_arguments.delta', {
      type: 'response.function_call_arguments.delta',
      item_id: 'fc_1',
      output_index: 0,
      delta: '{"path":"src/a.ts"}',
    }) +
    sse('response.function_call_arguments.done', {
      type: 'response.function_call_arguments.done',
      item_id: 'fc_1',
      output_index: 0,
      arguments: '{"path":"src/a.ts"}',
    }) +
    sse('response.completed', {
      type: 'response.completed',
      response: {
        id: 'resp_tool',
        status: 'completed',
        usage: { input_tokens: 11, output_tokens: 7 },
      },
    })
  );
}

function anthropicToolStream(): string {
  return (
    sse('message_start', {
      type: 'message_start',
      message: {
        id: 'msg_tool',
        type: 'message',
        role: 'assistant',
        content: [],
        usage: { input_tokens: 9, output_tokens: 0 },
      },
    }) +
    sse('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id: 'call_read', name: 'read_file', input: {} },
    }) +
    sse('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: '{"path":' },
    }) +
    sse('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'input_json_delta', partial_json: '"src/a.ts"}' },
    }) +
    sse('content_block_stop', { type: 'content_block_stop', index: 0 }) +
    sse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'tool_use', stop_sequence: null },
      usage: { output_tokens: 8 },
    }) +
    sse('message_stop', { type: 'message_stop' })
  );
}

function geminiToolStream(): string {
  return (
    sse(null, {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ functionCall: { name: 'read_file', args: { path: 'src/a.ts' } } }],
          },
        },
      ],
    }) +
    sse(null, {
      candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 6 },
    })
  );
}

function streamFor(protocol: WireProtocol): string {
  if (protocol === 'openai-chat') return openaiChatToolStream();
  if (protocol === 'openai-responses') return openaiResponsesToolStream();
  if (protocol === 'anthropic-messages') return anthropicToolStream();
  return geminiToolStream();
}

function assertIngressToolStream(protocol: WireProtocol, body: string) {
  if (protocol === 'openai-chat') {
    assert.ok(body.includes('tool_calls'), 'openai-chat must emit tool_calls deltas');
    assert.ok(body.includes('read_file'));
    assert.ok(body.includes('src/a.ts') || body.includes('src\\/a.ts'));
    assert.ok(body.includes('"finish_reason":"tool_calls"') || body.includes('"finish_reason": "tool_calls"'));
  } else if (protocol === 'openai-responses') {
    assert.ok(
      body.includes('function_call') || body.includes('response.function_call_arguments'),
      'responses stream must emit function_call events'
    );
    assert.ok(body.includes('read_file'));
  } else if (protocol === 'anthropic-messages') {
    assert.ok(body.includes('tool_use'), 'anthropic stream must emit tool_use blocks');
    assert.ok(body.includes('input_json_delta') || body.includes('partial_json'));
    assert.ok(body.includes('"stop_reason":"tool_use"') || body.includes('"stop_reason": "tool_use"'));
  } else {
    assert.ok(body.includes('functionCall'), 'gemini stream must emit functionCall');
    assert.ok(body.includes('read_file'));
  }
}

function translate(upstream: WireProtocol, ingress: WireProtocol): string {
  const translator = createSseTranslator(upstream, ingress, 'demo-model');
  const raw = streamFor(upstream);
  let out = '';
  for (let i = 0; i < raw.length; i += 17) {
    out += translator.pushUpstreamChunk(raw.slice(i, i + 17));
  }
  out += translator.finish();
  return out;
}

for (const upstream of PROTOCOLS) {
  for (const ingress of PROTOCOLS) {
    const body = translate(upstream, ingress);
    assertIngressToolStream(ingress, body);
  }
}

{
  const translator = createSseTranslator('anthropic-messages', 'openai-chat', 'demo-model');
  const raw =
    sse('message_start', {
      type: 'message_start',
      message: { id: 'msg_th', content: [], usage: { input_tokens: 3, output_tokens: 0 } },
    }) +
    sse('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    }) +
    sse('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'step-1' },
    }) +
    sse('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'signature_delta', signature: 'sig_stream_keep' },
    }) +
    sse('content_block_stop', { type: 'content_block_stop', index: 0 }) +
    sse('content_block_start', {
      type: 'content_block_start',
      index: 1,
      content_block: { type: 'text', text: '' },
    }) +
    sse('content_block_delta', {
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'text_delta', text: 'done' },
    }) +
    sse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn' },
      usage: { output_tokens: 4 },
    }) +
    sse('message_stop', { type: 'message_stop' });
  const out = translator.pushUpstreamChunk(raw) + translator.finish();
  assert.ok(out.includes('step-1') || out.includes('reasoning_content'));
  assert.ok(out.includes('done'));
}

console.log('✓ streaming tool-call round trips across 4 protocol pairs passed');
