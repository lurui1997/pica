import assert from 'node:assert/strict';
import { INITIAL_STATE } from '../src/data/seed';
import { executePicaCli } from '../src/engine/cli';
import { generateSurgicalConfigDiff } from '../src/engine/configDiff';
import { isValidLuhn, restoreMaskedText, runPrivacyMasking } from '../src/engine/masking';
import {
  applyMiddlewaresToPayload,
  buildProtocolPayload,
  SAMPLE_CANONICAL_REQUEST,
} from '../src/engine/protocol';
import { simulateRoute } from '../src/engine/routing';

function testPrivacyMasking() {
  const secretKey = 'sk-proj-9k2mN7xPqR4vL8wZ1cF5bT3yH6jD0sA';
  const input = `KEY=${secretKey} AGAIN=${secretKey} DB=postgres://admin_prod:S3cretP@ssw0rd!@db.internal:5432/orders EMAIL=dev@acme.io EXAMPLE=alice@example.com PHONE=13800138902`;
  const res = runPrivacyMasking(
    input,
    INITIAL_STATE.maskRules,
    INITIAL_STATE.customMaskWords,
    INITIAL_STATE.neverMaskList,
    true
  );

  assert.equal(res.blocked, false);
  assert.ok(!res.maskedText.includes(secretKey), 'Secret API key must never appear in masked output');
  assert.ok(!res.maskedText.includes('S3cretP@ssw0rd!'), 'DB password with @ must be completely masked');
  assert.ok(!res.maskedText.includes('dev@acme.io'), 'Real email should be masked');
  assert.ok(res.maskedText.includes('alice@example.com'), 'example.com must remain unmasked');
  assert.ok(!res.maskedText.includes('13800138902'), 'CN phone must be masked');

  // Same secret must produce identical placeholder for prompt cache stability
  const apiFinding = res.findings.find((f) => f.kind === 'API_KEY');
  assert.ok(apiFinding, 'Expected API_KEY finding');
  assert.equal(apiFinding.occurrences, 2, 'Identical secret should reuse exact placeholder');

  // Restoration in streaming reply / tool call must recover original value
  const reply = `curl -H "Authorization: Bearer ${apiFinding.placeholder}" https://api.openai.com/v1/models`;
  const restored = restoreMaskedText(reply, res.placeholderToReal);
  assert.ok(restored.includes(secretKey), 'Restored reply must contain original API key');

  // Luhn validation sanity check
  assert.equal(isValidLuhn('4532015112830366'), true);
  assert.equal(isValidLuhn('4532015112830367'), false);
}

function testSmartRoutingAndFailover() {
  const intentGroup = INITIAL_STATE.groups.find((g) => g.id === 'coding-intent')!;

  // 1. Intent classification for unit test task -> GLM-5.3
  const testRoute = simulateRoute(
    intentGroup,
    '帮我修复 Vitest 单元测试断言报错',
    INITIAL_STATE.providers,
    1,
    false
  );
  assert.equal(testRoute.selectedModel, 'glm/glm-5.3');
  assert.equal(testRoute.classifierUsed, true);

  // 2. Tool followup round must pin model with zero classifier calls
  const toolRound = simulateRoute(
    intentGroup,
    'tool result',
    INITIAL_STATE.providers,
    1,
    true,
    testRoute.selectedModel
  );
  assert.equal(toolRound.selectedModel, 'glm/glm-5.3');
  assert.equal(toolRound.classifierUsed, false);

  // 3. Simulate 429 rate-limit on primary provider in order failover group
  const orderGroup = INITIAL_STATE.groups.find((g) => g.id === 'opus-anywhere')!;
  const rateLimitedProviders = INITIAL_STATE.providers.map((p) =>
    p.id === 'claude' ? { ...p, health: 'rate_limited' as const, retryAfterSec: 45 } : p
  );
  const failoverRes = simulateRoute(orderGroup, 'refactor', rateLimitedProviders, 1, false);
  assert.equal(failoverRes.selectedModel, 'copilot/claude-opus-4-6');
  assert.equal(failoverRes.failoverCount, 1);
}

function testProtocolAndMiddleware() {
  const anthropic = buildProtocolPayload('anthropic-messages', SAMPLE_CANONICAL_REQUEST);
  const responses = buildProtocolPayload('openai-responses', SAMPLE_CANONICAL_REQUEST);
  const gemini = buildProtocolPayload('google-gemini', SAMPLE_CANONICAL_REQUEST);
  assert.ok(Array.isArray(anthropic.system));
  assert.ok(typeof responses.instructions === 'string');
  assert.ok(Array.isArray(gemini.contents));

  const mwRes = applyMiddlewaresToPayload(
    { model: 'fast', messages: [{ role: 'user', content: 'hi' }] },
    INITIAL_STATE.middlewares
  );
  assert.equal(mwRes.blocked, false);
  assert.equal(mwRes.outputBody.model, 'deepseek/deepseek-v4-flash');
}

function testSurgicalDiffAndCli() {
  const codex = INITIAL_STATE.agents.find((a) => a.id === 'codex')!;
  const diff = generateSurgicalConfigDiff(codex, 3425);
  assert.ok(diff.some((l) => l.text.includes('127.0.0.1:3425')));

  const cliRes = executePicaCli('pica claude kimi/kimi-k3', INITIAL_STATE);
  assert.deepEqual(cliRes.action, {
    type: 'set-agent-model',
    agentId: 'claude-code',
    model: 'kimi/kimi-k3',
  });
}

testPrivacyMasking();
testSmartRoutingAndFailover();
testProtocolAndMiddleware();
testSurgicalDiffAndCli();

console.log('✓ All Pica core engine tests passed (masking, routing, protocol, configDiff, CLI).');
