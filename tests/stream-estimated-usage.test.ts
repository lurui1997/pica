import assert from 'node:assert/strict';
import { createSseUsageTap, estimateUsageFromText } from '../server/usageTap';
import type { WireProtocol } from '../src/types/pica';

const cases: [WireProtocol, unknown, string][] = [
  ['openai-chat', { choices: [{ delta: { content: 'abcdefgh' } }] }, 'abcdefgh'],
  ['openai-chat', { choices: [{ delta: { tool_calls: [{ function: { name: 'read', arguments: '{"a":1}' } }] } }] }, 'read{"a":1}'],
  ['anthropic-messages', { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hello world!' } }, 'hello world!'],
  ['anthropic-messages', { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{"key":1}' } }, '{"key":1}'],
  ['openai-responses', { type: 'response.output_text.delta', delta: 'response text' }, 'response text'],
  ['openai-responses', { type: 'response.function_call_arguments.delta', delta: '{"id":42}' }, '{"id":42}'],
  ['google-gemini', { candidates: [{ content: { parts: [{ text: 'gemini output' }] } }] }, 'gemini output'],
];

const LF = String.fromCharCode(10);
const CRLF = String.fromCharCode(13, 10);
for (const [protocol, event, expected] of cases) {
  const tap = createSseUsageTap(protocol);
  const frame = 'data: ' + JSON.stringify(event) + CRLF + CRLF;
  tap.push(frame.slice(0, 9));
  tap.push(frame.slice(9));
  tap.push('data: [DONE]' + LF + LF);
  assert.deepEqual(tap.finish({ promptChars: 80 }), estimateUsageFromText(expected, 80));
  assert.deepEqual(
    createSseUsageTap(protocol).finish({ fallbackOutputText: 'plain text fallback' }),
    estimateUsageFromText('plain text fallback'),
  );
  const raw = createSseUsageTap(protocol);
  raw.push(frame);
  assert.deepEqual(
    raw.finish({ fallbackOutputText: frame, promptChars: 80, preferCollectedContent: true }),
    estimateUsageFromText(expected, 80),
  );
}
const completed = createSseUsageTap('openai-responses');
completed.push('data: {"type":"response.output_text.done","text":"already emitted"}');
assert.deepEqual(completed.finish(), estimateUsageFromText(''));
const plain = createSseUsageTap('openai-chat');
plain.push('plain text fallback');
assert.deepEqual(
  plain.finish({ fallbackOutputText: 'plain text fallback', preferCollectedContent: true }),
  estimateUsageFromText('plain text fallback'),
);
console.log('Stream estimated usage tests passed');
