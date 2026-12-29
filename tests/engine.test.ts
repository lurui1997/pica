import assert from 'node:assert/strict';
import { INITIAL_STATE } from '../src/data/seed';
import { executePicaCli } from '../src/engine/cli';
import { createTaskInState, decideApprovalInState } from '../src/engine/collaboration';
import { generateSurgicalConfigDiff } from '../src/engine/configDiff';
import { isValidChineseId, isValidLuhn, restoreMaskedText, runPrivacyMasking } from '../src/engine/masking';
import {
  applyMiddlewaresToPayload,
  buildProtocolPayload,
  SAMPLE_CANONICAL_REQUEST,
} from '../src/engine/protocol';
import {
  evaluateProjectBudget,
  hasPermission,
  isIpAllowed,
  isIpInCidr,
} from '../src/engine/rbac';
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

function testRbacAndNetworkCidrs() {
  assert.equal(hasPermission('owner', 'security:manage'), true);
  assert.equal(hasPermission('admin', 'remote:manage'), true);
  assert.equal(hasPermission('admin', 'security:manage'), false);
  assert.equal(hasPermission('maintainer', 'approvals:decide'), true);
  assert.equal(hasPermission('maintainer', 'remote:manage'), false);
  assert.equal(hasPermission('developer', 'tasks:write'), true);
  assert.equal(hasPermission('developer', 'approvals:decide'), false);
  assert.equal(hasPermission('viewer', 'workspace:read'), true);
  assert.equal(hasPermission('viewer', 'gateway:invoke'), false);

  assert.equal(isIpInCidr('::ffff:127.0.0.1', '127.0.0.1/32'), true);
  assert.equal(isIpInCidr('10.24.8.20', '10.24.0.0/16'), true);
  assert.equal(isIpInCidr('192.168.1.44', '192.168.1.0/24'), true);
  assert.equal(isIpAllowed('203.0.113.42', ['127.0.0.1/32', '10.24.0.0/16']), false);

  const proj = INITIAL_STATE.projects[0];
  const okEval = evaluateProjectBudget(proj, INITIAL_STATE.tenants[0]);
  assert.equal(okEval.blocked, false);

  const exceededEval = evaluateProjectBudget(
    { ...proj, dailyBudgetUsd: 5, spendTodayUsd: 6 },
    INITIAL_STATE.tenants[0]
  );
  assert.equal(exceededEval.blocked, true);
}

function testCollaborationAndHitl() {
  const highRes = createTaskInState(INITIAL_STATE, {
    projectId: 'proj-pica-core',
    title: '高风险发布验证',
    description: '触发 HITL 审批流测试',
    riskLevel: 'high',
    humanOwner: 'Lin Chen',
    runtimeId: 'rt-claude-local',
    actionType: 'git_push',
  });
  assert.equal(highRes.task.status, 'awaiting_approval');
  assert.ok(highRes.createdApproval, 'High-risk task must generate HITL approval');
  assert.equal(highRes.createdApproval.status, 'pending');

  const approvedRes = decideApprovalInState(
    highRes.nextState,
    highRes.createdApproval.id,
    'approve',
    'Su Ran',
    'Diff reviewed ok'
  );
  const updatedTask = approvedRes.nextState.tasks.find((t) => t.id === highRes.task.id)!;
  assert.equal(updatedTask.status, 'completed');
  assert.ok(approvedRes.auditEvent?.action === 'approval:approve');

  const rejectRes = decideApprovalInState(
    highRes.nextState,
    highRes.createdApproval.id,
    'reject',
    'Su Ran',
    'Please add unit tests'
  );
  assert.equal(
    rejectRes.nextState.tasks.find((t) => t.id === highRes.task.id)!.status,
    'changes_requested'
  );

  const takeoverRes = decideApprovalInState(
    highRes.nextState,
    highRes.createdApproval.id,
    'takeover',
    'Su Ran',
    'Taking over manually'
  );
  const takenTask = takeoverRes.nextState.tasks.find((t) => t.id === highRes.task.id)!;
  assert.equal(takenTask.status, 'in_progress');
  assert.equal(takenTask.humanOwner, 'Su Ran');

  const tenantCli = executePicaCli('pica tenant ls', INITIAL_STATE);
  assert.ok(tenantCli.lines.some((l) => l.includes('tenant-finsec')));
}


function chineseIdWithChecksum(body17: string): string {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(body17[i]) * weights[i];
  return body17 + codes[sum % 11];
}

assert.equal(isValidChineseId(chineseIdWithChecksum('11010119900101001')), true);
assert.equal(isValidChineseId(chineseIdWithChecksum('11010120000229001')), true);
assert.equal(isValidChineseId(chineseIdWithChecksum('11010119900229001')), false);
assert.equal(isValidChineseId(chineseIdWithChecksum('11010119900231001')), false);
assert.equal(isValidChineseId(chineseIdWithChecksum('11010119900431001')), false);

testPrivacyMasking();
testSmartRoutingAndFailover();
testProtocolAndMiddleware();
testSurgicalDiffAndCli();
testRbacAndNetworkCidrs();
testCollaborationAndHitl();

console.log(
  '✓ All Pica v2 core engine tests passed (masking, routing, protocol, RBAC/CIDR, budget, HITL collab, CLI).'
);

for (const effort of ['low', 'medium', 'high'] as const) {
  const payload = buildProtocolPayload('anthropic-messages', {
    ...SAMPLE_CANONICAL_REQUEST,
    reasoningEffort: effort,
  });
  const thinking = payload.thinking as { budget_tokens: number };
  assert.ok((payload.max_tokens as number) > thinking.budget_tokens, effort);
  if (effort !== 'high') assert.equal(payload.max_tokens, 8192);
}

{
  const base = INITIAL_STATE.groups.find((g) => g.id === 'coding-intent')!;
  const target = base.members.find((m) => m !== base.defaultModel) ?? base.members[0];
  const rule = { ...base.intentRules[0], targetModel: target, keywords: ['', '   '] };
  const group = { ...base, intentRules: [rule] };
  const unmatched = simulateRoute(group, 'unrelated prompt', INITIAL_STATE.providers, 0, false);
  assert.equal(unmatched.selectedModel, base.defaultModel);
  const padded = { ...base, intentRules: [{ ...rule, keywords: ['  special-keyword  '] }] };
  assert.equal(
    simulateRoute(padded, 'contains SPECIAL-KEYWORD here', INITIAL_STATE.providers, 0, false).selectedModel,
    target
  );
}

{
  const base = INITIAL_STATE.groups.find((g) => g.id === 'coding-intent')!;
  const empty = { ...base, strategy: 'smart' as const, members: [] };
  const result = simulateRoute(empty, 'hello', INITIAL_STATE.providers, 0, false);
  assert.equal(result.selectedModel, base.defaultModel);
}
