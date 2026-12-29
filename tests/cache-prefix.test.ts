import assert from 'node:assert/strict';
import {
  computePrefixHash,
  detectPrefixChangeCause,
  detectToolFollowup,
  normalizeToolSchemas,
  sessionFingerprint,
  stableStringify,
} from '../server/prefix';
import { parseIncomingRequest } from '../server/translator';
import {
  computeCacheSavingsUsd,
  computeRequestCostUsd,
  createSseUsageTap,
  resolveCachePricePerM,
} from '../server/usageTap';

function testStableStringifyAndShuffledToolKeys() {
  const a = { z: 1, a: { d: 2, b: 3 }, list: [{ y: 1, x: 2 }] };
  const b = { a: { b: 3, d: 2 }, z: 1, list: [{ x: 2, y: 1 }] };
  assert.equal(stableStringify(a), stableStringify(b));
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));

  const toolsLeft = [
    {
      name: 'read_file',
      description: 'read',
      parameters: { type: 'object', properties: { path: { type: 'string' }, encoding: { type: 'string' } } },
    },
  ];
  const toolsRight = [
    {
      description: 'read',
      name: 'read_file',
      parameters: { properties: { encoding: { type: 'string' }, path: { type: 'string' } }, type: 'object' },
    },
  ];

  const rawLeft = computePrefixHash({
    system: 'sys',
    tools: toolsLeft,
    messages: [{ role: 'user', text: 'hi' }],
    normalizeTools: false,
  });
  const rawRight = computePrefixHash({
    system: 'sys',
    tools: toolsRight,
    messages: [{ role: 'user', text: 'hi' }],
    normalizeTools: false,
  });
  assert.notEqual(rawLeft, rawRight, 'ordinary JSON key order must change the raw prefix hash');

  const normLeft = computePrefixHash({
    system: 'sys',
    tools: toolsLeft,
    messages: [{ role: 'user', text: 'hi' }],
    normalizeTools: true,
  });
  const normRight = computePrefixHash({
    system: 'sys',
    tools: toolsRight,
    messages: [{ role: 'user', text: 'hi' }],
    normalizeTools: true,
  });
  assert.equal(normLeft, normRight, 'Pica stableJSON must keep the prefix hash identical');

  const normalized = normalizeToolSchemas(toolsRight);
  assert.equal(stableStringify(normalized), stableStringify(normalizeToolSchemas(toolsLeft)));
}

function testPrefixChangeCauses() {
  assert.equal(
    detectPrefixChangeCause({
      previous: { system: 'a', toolsJson: '[]', model: 'm1', toolKeysNormalized: false },
      next: { system: 'a', toolsJson: '[]', model: 'm1', toolKeysNormalized: true },
    }),
    'tool_key_order_normalized'
  );
  assert.equal(
    detectPrefixChangeCause({
      previous: { system: 'a', toolsJson: '[]', model: 'm1', toolKeysNormalized: true },
      next: { system: 'b', toolsJson: '[]', model: 'm1', toolKeysNormalized: true },
    }),
    'system_changed'
  );
  assert.equal(
    detectPrefixChangeCause({
      previous: { system: 'a', toolsJson: '[{"name":"a"}]', model: 'm1', toolKeysNormalized: true },
      next: { system: 'a', toolsJson: '[{"name":"b"}]', model: 'm1', toolKeysNormalized: true },
    }),
    'tool_content_changed'
  );
  assert.equal(
    detectPrefixChangeCause({
      previous: { system: 'a', toolsJson: '[]', model: 'm1', toolKeysNormalized: true },
      next: { system: 'a', toolsJson: '[]', model: 'm2', toolKeysNormalized: true },
    }),
    'model_switched'
  );
}

function testToolFollowupAcrossProtocols() {
  const anthropic = parseIncomingRequest('anthropic-messages', {
    model: 'claude',
    messages: [
      { role: 'user', content: 'read it' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call_1', name: 'read_file', input: { path: 'a.ts' } }],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'call_1', content: 'ok' },
          { type: 'text', text: 'continue' },
        ],
      },
    ],
  });
  assert.equal(detectToolFollowup(anthropic), true);

  const chat = parseIncomingRequest('openai-chat', {
    model: 'gpt',
    messages: [
      { role: 'user', content: 'read it' },
      {
        role: 'assistant',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' },
    ],
  });
  assert.equal(detectToolFollowup(chat), true);

  const responses = parseIncomingRequest('openai-responses', {
    model: 'gpt',
    input: [
      { role: 'user', content: [{ type: 'input_text', text: 'read it' }] },
      { type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'ok' },
    ],
  });
  assert.equal(detectToolFollowup(responses), true);

  const gemini = parseIncomingRequest('google-gemini', {
    contents: [
      { role: 'user', parts: [{ text: 'read it' }] },
      { role: 'model', parts: [{ functionCall: { name: 'read_file', args: {} } }] },
      { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { content: 'ok' } } }] },
    ],
  });
  assert.equal(detectToolFollowup(gemini), true);

  const fp = sessionFingerprint({
    tenantId: 'tenant-atelier',
    callerId: 'claude-code',
    firstUserTurn: 'read it',
    prefixHash: 'abc',
  });
  assert.equal(fp.length >= 12, true);
}

function testMeasuredUsageTap() {
  const tap = createSseUsageTap('openai-chat');
  tap.push(
    'data: {"id":"c","choices":[{"delta":{"content":"hi"},"finish_reason":null}]}\n\n'
  );
  tap.push(
    'data: {"id":"c","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":40,"completion_tokens":12,"prompt_tokens_details":{"cached_tokens":16}}}\n\n'
  );
  tap.push('data: [DONE]\n\n');
  const usage = tap.finish();
  assert.equal(usage.usageSource, 'measured');
  assert.equal(usage.inputTokens, 40);
  assert.equal(usage.outputTokens, 12);
  assert.equal(usage.cacheReadTokens, 16);

  const anthropic = createSseUsageTap('anthropic-messages');
  anthropic.push(
    'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":20,"cache_read_input_tokens":8,"cache_creation_input_tokens":2}}}\n\n'
  );
  anthropic.push(
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":9}}\n\n'
  );
  const aUsage = anthropic.finish();
  assert.equal(aUsage.usageSource, 'measured');
  assert.equal(aUsage.inputTokens, 20);
  assert.equal(aUsage.outputTokens, 9);
  assert.equal(aUsage.cacheReadTokens, 8);
  assert.equal(aUsage.cacheWriteTokens, 2);

  const omitted = createSseUsageTap('openai-chat');
  omitted.push('data: {"choices":[{"delta":{"content":"hello world"},"finish_reason":"stop"}]}\n\n');
  const estimated = omitted.finish({ fallbackOutputText: 'hello world' });
  assert.equal(estimated.usageSource, 'estimated');
}

function testExplicitZeroCachePrice() {
  assert.equal(resolveCachePricePerM(0, 3), 0);
  assert.equal(resolveCachePricePerM(null, 3), 3);
  assert.equal(resolveCachePricePerM(undefined, 3), 3);
  assert.equal(resolveCachePricePerM(0.3, 3), 0.3);

  const freeCache = computeRequestCostUsd({
    protocol: 'anthropic-messages',
    inputTokens: 1000,
    outputTokens: 100,
    cacheReadTokens: 800,
    cacheWriteTokens: 0,
    inputPricePerM: 3,
    outputPricePerM: 15,
    cacheReadPricePerM: 0,
    cacheWritePricePerM: 3.75,
  });
  const unknownCache = computeRequestCostUsd({
    protocol: 'anthropic-messages',
    inputTokens: 1000,
    outputTokens: 100,
    cacheReadTokens: 800,
    cacheWriteTokens: 0,
    inputPricePerM: 3,
    outputPricePerM: 15,
    cacheReadPricePerM: null,
    cacheWritePricePerM: undefined,
  });
  assert.ok(freeCache < unknownCache, 'explicit 0 cache price must be cheaper than unknown fallback');

  const openaiCost = computeRequestCostUsd({
    protocol: 'openai-chat',
    inputTokens: 1000,
    outputTokens: 0,
    cacheReadTokens: 400,
    cacheWriteTokens: 0,
    inputPricePerM: 2,
    outputPricePerM: 8,
    cacheReadPricePerM: 0.5,
  });
  // OpenAI prompt_tokens includes cached_tokens: 600 uncached * 2 + 400 * 0.5
  assert.equal(Number(openaiCost.toFixed(6)), Number(((600 / 1e6) * 2 + (400 / 1e6) * 0.5).toFixed(6)));

  const anthropicCost = computeRequestCostUsd({
    protocol: 'anthropic-messages',
    inputTokens: 600,
    outputTokens: 0,
    cacheReadTokens: 400,
    cacheWriteTokens: 0,
    inputPricePerM: 2,
    outputPricePerM: 8,
    cacheReadPricePerM: 0.5,
  });
  // Anthropic input_tokens excludes cache_read
  assert.equal(
    Number(anthropicCost.toFixed(6)),
    Number(((600 / 1e6) * 2 + (400 / 1e6) * 0.5).toFixed(6))
  );

  const savings = computeCacheSavingsUsd({
    protocol: 'openai-chat',
    cacheReadTokens: 400,
    inputPricePerM: 2,
    cacheReadPricePerM: 0.5,
  });
  assert.equal(Number(savings.toFixed(6)), Number(((400 / 1e6) * 1.5).toFixed(6)));
}

testStableStringifyAndShuffledToolKeys();
testPrefixChangeCauses();
testToolFollowupAcrossProtocols();
testMeasuredUsageTap();

{
  const cacheOnly = createSseUsageTap('anthropic-messages');
  cacheOnly.push('data: {"type":"message_start","message":{"usage":{"input_tokens":0,"cache_creation_input_tokens":24}}}\n\n');
  const result = cacheOnly.finish();
  assert.equal(result.usageSource, 'measured');
  assert.equal(result.cacheWriteTokens, 24);
}
testExplicitZeroCachePrice();

console.log('✓ cache prefix, usage tap, and cache price tests passed');
