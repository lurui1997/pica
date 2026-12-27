import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createPicaServer } from '../server/index';

interface MockRequestLog {
  path: string;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
}

function rawHttp(
  baseUrl: string,
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string; json: Record<string, unknown> }> {
  const url = new URL(path, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: opts.method || 'GET',
        headers: opts.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            json = {};
          }
          resolve({ status: res.statusCode || 0, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function runIntegrationTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pica-int-'));
  const picaHome = path.join(tmpRoot, '.pica');
  const userHome = path.join(tmpRoot, 'home');
  fs.mkdirSync(userHome, { recursive: true });

  // Pre-seed user's real Claude Code and Codex configs with user comments/custom keys
  const claudeDir = path.join(userHome, '.claude');
  fs.mkdirSync(claudeDir, { recursive: true });
  const claudeSettingsPath = path.join(claudeDir, 'settings.json');
  fs.writeFileSync(
    claudeSettingsPath,
    JSON.stringify(
      {
        permissions: { allow: ['Read', 'Bash(npm test)'] },
        model: 'claude/claude-opus-4-6',
      },
      null,
      2
    ),
    'utf8'
  );

  const codexDir = path.join(userHome, '.codex');
  fs.mkdirSync(codexDir, { recursive: true });
  const codexTomlPath = path.join(codexDir, 'config.toml');
  fs.writeFileSync(
    codexTomlPath,
    '# User original comment must survive\napproval_policy = "on-request"\nmodel = "gpt-5.4"\n',
    'utf8'
  );

  // Start mock upstream server simulating OpenAI Chat + Anthropic 429 rate-limit
  const upstreamLogs: MockRequestLog[] = [];
  let forceClaude429 = false;

  const mockUpstream = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      const bodyText = Buffer.concat(chunks).toString('utf8');
      upstreamLogs.push({ path: req.url || '', headers: req.headers, bodyText });

      if (req.url === '/anthropic/v1/messages') {
        if (forceClaude429) {
          res.writeHead(429, {
            'Content-Type': 'application/json',
            'Retry-After': '30',
          });
          res.end(JSON.stringify({ error: { message: 'rate limit hit' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'msg_claude_ok',
            type: 'message',
            role: 'assistant',
            model: 'claude-opus-4-6',
            content: [{ type: 'text', text: 'Claude primary ok' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 15, output_tokens: 6 },
          })
        );
        return;
      }

      if (req.url === '/copilot/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl_copilot_failover',
            object: 'chat.completion',
            model: 'claude-opus-4-6',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Copilot failover succeeded!' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 8 },
          })
        );
        return;
      }

      if (req.url === '/deepseek/v1/chat/completions') {
        const parsed = JSON.parse(bodyText) as {
          stream?: boolean;
          messages?: Array<{ role: string; content: string }>;
        };
        const userContent =
          parsed.messages?.find((m) => m.role === 'user')?.content || '';
        const matchPh = userContent.match(/\{\{API_KEY_[a-z0-9]{6}\}\}/);
        const placeholder = matchPh ? matchPh[0] : '{{API_KEY_none00}}';

        if (parsed.stream) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          // Intentionally split placeholder across TWO SSE chunks to test StreamUnmasker!
          const splitAt = Math.floor(placeholder.length / 2);
          const part1 = placeholder.slice(0, splitAt);
          const part2 = placeholder.slice(splitAt);

          res.write(
            `data: ${JSON.stringify({
              id: 'chatcmpl_stream',
              object: 'chat.completion.chunk',
              choices: [{ index: 0, delta: { content: `Use key ${part1}` }, finish_reason: null }],
            })}\n\n`
          );
          setTimeout(() => {
            res.write(
              `data: ${JSON.stringify({
                id: 'chatcmpl_stream',
                object: 'chat.completion.chunk',
                choices: [{ index: 0, delta: { content: `${part2} now.` }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 40, completion_tokens: 12 },
              })}\n\n`
            );
            res.write('data: [DONE]\n\n');
            res.end();
          }, 15);
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl_ds',
            object: 'chat.completion',
            model: 'deepseek-v4-pro',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: `Verified token ${placeholder} safely.`,
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 32, completion_tokens: 14 },
          })
        );
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });
  });

  await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockUpstream.address();
  const mockPort = typeof mockAddr === 'object' && mockAddr ? mockAddr.port : 0;
  const mockBase = `http://127.0.0.1:${mockPort}`;

  const pica = await createPicaServer({
    port: 0,
    host: '127.0.0.1',
    picaHome,
    userHome,
  });

  try {
    // Configure providers against mock upstream & real 0600 secrets
    pica.store.updateProvider('deepseek', {
      baseUrl: `${mockBase}/deepseek/v1`,
      apiKey: 'sk-deepseek-real-upstream-key',
      enabled: true,
    });
    pica.store.updateProvider('claude', {
      baseUrl: `${mockBase}/anthropic`,
      apiKey: 'sk-ant-real-upstream-key',
      enabled: true,
    });
    pica.store.updateProvider('copilot', {
      baseUrl: `${mockBase}/copilot/v1`,
      apiKey: 'ghu_copilot_real_token',
      enabled: true,
    });

    // Verify 0600 permissions & zero raw key leakage in /api/state
    const secretStat = fs.statSync(pica.store.secretsPath);
    assert.equal(secretStat.mode & 0o777, 0o600, 'secrets.json must be 0600');

    const stateRes = await fetch(`${pica.baseUrl}/api/state`);
    assert.equal(stateRes.status, 200);
    const stateText = await stateRes.text();
    assert.ok(
      !stateText.includes('sk-deepseek-real-upstream-key'),
      'Raw API keys must never be exposed in /api/state'
    );

    // 1. Cross-protocol Anthropic /v1/messages -> OpenAI Chat upstream + Privacy Masking + Restoration
    const clientSecret = 'sk-proj-TestClientSecret1234567890ABCD';
    const crossRes = await fetch(`${pica.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pica-agent': 'claude-code',
      },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        max_tokens: 1024,
        messages: [{ role: 'user', content: `Please inspect ${clientSecret}` }],
      }),
    });
    assert.equal(crossRes.status, 200);
    assert.equal(crossRes.headers.get('x-pica-routed-model'), 'deepseek/deepseek-v4-pro');
    assert.equal(crossRes.headers.get('x-pica-masked-count'), '1');

    const crossJson = (await crossRes.json()) as {
      type: string;
      content: Array<{ type: string; text: string }>;
    };
    assert.equal(crossJson.type, 'message');
    assert.ok(
      crossJson.content[0].text.includes(clientSecret),
      'Response must restore real client secret locally'
    );
    const dsLog = upstreamLogs.find((l) => l.path === '/deepseek/v1/chat/completions');
    assert.ok(dsLog, 'Upstream DeepSeek must have been called');
    assert.ok(
      !dsLog.bodyText.includes(clientSecret),
      'Raw client secret must NEVER reach upstream'
    );

    // 2. Streaming SSE cross-protocol translation + placeholder split across chunks
    const streamRes = await fetch(`${pica.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        stream: true,
        messages: [{ role: 'user', content: `Stream check for ${clientSecret}` }],
      }),
    });
    assert.equal(streamRes.status, 200);
    const sseBody = await streamRes.text();
    assert.ok(sseBody.includes('event: message_start'), 'Must translate SSE to Anthropic frames');
    assert.ok(sseBody.includes('event: message_stop'), 'Must terminate Anthropic SSE cleanly');
    assert.ok(
      sseBody.includes(clientSecret),
      'StreamUnmasker must reassemble and restore split placeholder across SSE chunks'
    );

    // 3. Real 429 Retry-After Failover before first byte on group/opus-anywhere
    forceClaude429 = true;
    const failoverRes = await fetch(`${pica.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'group/opus-anywhere',
        messages: [{ role: 'user', content: 'Check 429 failover' }],
      }),
    });
    assert.equal(failoverRes.status, 200, 'Client must see 200 OK after seamless failover');
    assert.equal(failoverRes.headers.get('x-pica-failover-count'), '1');
    assert.equal(
      failoverRes.headers.get('x-pica-routed-model'),
      'copilot/claude-opus-4-6'
    );
    const failoverJson = (await failoverRes.json()) as {
      content: Array<{ text: string }>;
    };
    assert.ok(failoverJson.content[0].text.includes('Copilot failover succeeded'));

    // 4. Privacy block policy returns 503 with ZERO upstream calls
    const logsBeforeBlock = upstreamLogs.length;
    await fetch(`${pica.baseUrl}/api/masking`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rulePatch: { ruleId: 'api_keys', enabled: true, action: 'block' },
      }),
    });
    const blockedRes = await fetch(`${pica.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        messages: [{ role: 'user', content: `Blocked secret ${clientSecret}` }],
      }),
    });
    assert.equal(blockedRes.status, 503);
    assert.equal(
      upstreamLogs.length,
      logsBeforeBlock,
      'Blocked privacy request must NEVER contact upstream'
    );

    // 5. Real surgical disk config edit & restore for Claude JSON & Codex TOML
    const applyClaudeRes = await fetch(`${pica.baseUrl}/api/agents/claude-code/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek/deepseek-v4-pro' }),
    });
    assert.equal(applyClaudeRes.status, 200);
    const writtenClaude = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8')) as {
      model: string;
      permissions: { allow: string[] };
      env: { ANTHROPIC_BASE_URL: string; PICA_MANAGED: string };
    };
    assert.equal(writtenClaude.model, 'deepseek/deepseek-v4-pro');
    assert.deepEqual(writtenClaude.permissions.allow, ['Read', 'Bash(npm test)']);
    assert.equal(writtenClaude.env.PICA_MANAGED, '1');

    const applyCodexRes = await fetch(`${pica.baseUrl}/api/agents/codex/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'kimi/kimi-k3' }),
    });
    assert.equal(applyCodexRes.status, 200);
    const writtenCodex = fs.readFileSync(codexTomlPath, 'utf8');
    assert.ok(writtenCodex.includes('# User original comment must survive'));
    assert.ok(writtenCodex.includes('model = "kimi/kimi-k3"'));
    assert.ok(writtenCodex.includes('# >>> pica:begin'));

    // Restore Claude from backup
    await fetch(`${pica.baseUrl}/api/agents/claude-code/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const restoredClaude = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8')) as {
      model: string;
      env?: unknown;
    };
    assert.equal(restoredClaude.model, 'claude/claude-opus-4-6');
    assert.equal(restoredClaude.env, undefined);

    // 6. Real library sync writes <!-- pica:begin --> into CLAUDE.md and mcpServers with DO_NOT_TRACK
    const syncRes = await fetch(`${pica.baseUrl}/api/library/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(syncRes.status, 200);
    const claudeMd = fs.readFileSync(path.join(claudeDir, 'CLAUDE.md'), 'utf8');
    assert.ok(claudeMd.includes('<!-- pica:begin inst-clean-code -->'));
    const updatedClaudeJson = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8')) as {
      mcpServers: Record<string, { env?: { DO_NOT_TRACK?: string } }>;
    };
    assert.equal(updatedClaudeJson.mcpServers['pica-web-search']?.env?.DO_NOT_TRACK, '1');

    // 7. Verify real telemetry counters recorded requests
    const finalState = (await (await fetch(`${pica.baseUrl}/api/state`)).json()) as {
      agents: Array<{ id: string; requestsToday: number }>;
    };
    const claudeAgent = finalState.agents.find((a) => a.id === 'claude-code')!;
    assert.ok(claudeAgent.requestsToday >= 3, 'Real telemetry must count proxied requests');

    // Restore api_keys action to 'mask' for subsequent v2 gateway tests
    await fetch(`${pica.baseUrl}/api/masking`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rulePatch: { ruleId: 'api_keys', enabled: true, action: 'mask' },
      }),
    });

    // 8. RBAC Enforcement: viewer cannot mutate projects or decide HITL approvals
    const viewerProjRes = await fetch(`${pica.baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pica-role': 'viewer',
      },
      body: JSON.stringify({ name: 'Unauthorized Viewer Proj' }),
    });
    assert.equal(viewerProjRes.status, 403, 'Viewer must receive 403 on project creation');

    const viewerAprRes = await fetch(`${pica.baseUrl}/api/approvals/apr-01/decide`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pica-role': 'viewer',
      },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(viewerAprRes.status, 403, 'Viewer must receive 403 on HITL decision');

    // 9. Scoped Token lifecycle: issuance (one-time plaintext), Bearer gateway invoke, scope deny, revocation -> 401
    const issueTokRes = await fetch(`${pica.baseUrl}/api/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Integration Test Runner',
        tenantId: 'tenant-atelier',
        projectId: 'proj-pica-core',
        role: 'developer',
        scopes: ['gateway:invoke', 'projects:read'],
        dailyBudgetUsd: 20,
      }),
    });
    assert.equal(issueTokRes.status, 200);
    const issued = (await issueTokRes.json()) as {
      token: { id: string; prefix: string };
      plainToken: string;
    };
    assert.ok(issued.plainToken.startsWith('pica_tok_'));

    const stateAfterIssue = await (await fetch(`${pica.baseUrl}/api/state`)).text();
    assert.ok(!stateAfterIssue.includes(issued.plainToken), 'Plain token must NEVER appear in /api/state');

    const tokProxyOk = await fetch(`${pica.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issued.plainToken}`,
      },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        messages: [{ role: 'user', content: 'Hello via Scoped Token' }],
      }),
    });
    assert.equal(tokProxyOk.status, 200, 'Scoped token with gateway:invoke must succeed');

    const tokScopeDeny = await fetch(`${pica.baseUrl}/api/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issued.plainToken}`,
      },
      body: JSON.stringify({ name: 'Should fail scope check' }),
    });
    assert.equal(tokScopeDeny.status, 403, 'Token lacking projects:write scope must receive 403');

    // Also create an admin token kept active for CIDR test, then revoke first token
    const adminTokRes = await fetch(`${pica.baseUrl}/api/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Proxy Remote Admin Runner',
        tenantId: 'tenant-atelier',
        role: 'developer',
        scopes: ['gateway:invoke'],
        dailyBudgetUsd: 20,
      }),
    });
    const adminTok = (await adminTokRes.json()) as { plainToken: string };

    const revokeRes = await fetch(`${pica.baseUrl}/api/tokens/${issued.token.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(revokeRes.status, 200);

    const revokedUse = await fetch(`${pica.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issued.plainToken}`,
      },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        messages: [{ role: 'user', content: 'After revocation' }],
      }),
    });
    assert.equal(revokedUse.status, 401, 'Revoked token must immediately fail with 401');

    // 10. Multi-Tenant isolation & mandatory privacy masking lock (tenant-finsec)
    const unlockDeny = await fetch(`${pica.baseUrl}/api/masking`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-pica-tenant': 'tenant-finsec',
      },
      body: JSON.stringify({ maskingEnabled: false }),
    });
    assert.equal(unlockDeny.status, 403, 'Regulated tenant must lock privacy masking ON');

    const crossTenantKeyLeakTest = await fetch(`${pica.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pica-tenant': 'tenant-finsec',
      },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        messages: [{ role: 'user', content: 'Must not use atelier key' }],
      }),
    });
    assert.equal(
      crossTenantKeyLeakTest.status,
      401,
      'Isolated tenant must not fall back to default/atelier provider key'
    );

    const crossTenantTokenDeny = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: {
        Authorization: `Bearer ${adminTok.plainToken}`,
        'x-pica-tenant': 'tenant-finsec',
      },
    });
    assert.equal(crossTenantTokenDeny.status, 403, 'Atelier token must fail cross-tenant check');

    // 11. Remote CIDR allowlist & proxy boundary enforcement
    await fetch(`${pica.baseUrl}/api/remote`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'cloudflare-tunnel',
        requireBearerForRemote: true,
        tlsTerminatedByProxy: true,
        allowedCidrs: ['127.0.0.1/32', '192.168.10.0/24'],
      }),
    });

    const cidrBlocked = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: { 'x-forwarded-for': '203.0.113.42' },
    });
    assert.equal(cidrBlocked.status, 403, 'Disallowed remote CIDR IP must receive 403');

    const remoteMissingBearer = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: { 'x-forwarded-for': '192.168.10.5' },
    });
    assert.equal(remoteMissingBearer.status, 401, 'Allowed remote CIDR without Bearer must receive 401');

    const remoteWithBearerOk = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: {
        'x-forwarded-for': '192.168.10.5',
        Authorization: `Bearer ${adminTok.plainToken}`,
      },
    });
    assert.equal(remoteWithBearerOk.status, 200, 'Allowed remote CIDR with valid Scoped Token must succeed');

    // Reset remote back to local-only
    await fetch(`${pica.baseUrl}/api/remote`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'local-only', tlsTerminatedByProxy: false }),
    });

    // 12. Project budget circuit-breaker (HTTP 402)
    await fetch(`${pica.baseUrl}/api/projects/proj-pica-core`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyBudgetUsd: 5 }),
    });
    const budgetBlocked = await fetch(`${pica.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pica-project': 'proj-pica-core',
      },
      body: JSON.stringify({
        model: 'deepseek/deepseek-v4-pro',
        messages: [{ role: 'user', content: 'Over budget check' }],
      }),
    });
    assert.equal(budgetBlocked.status, 402, 'Exceeded project budget must return 402');

    // 13. High-risk task creation -> HITL approval decision -> Audit Log & real Runtime Probe
    const createTaskRes = await fetch(`${pica.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: 'proj-pica-core',
        title: 'Integration HITL Task',
        riskLevel: 'high',
        runtimeId: 'rt-claude-local',
        actionType: 'git_push',
      }),
    });
    assert.equal(createTaskRes.status, 200);
    const taskPayload = (await createTaskRes.json()) as {
      createdApproval: { id: string };
      task: { id: string; status: string };
    };
    assert.equal(taskPayload.task.status, 'awaiting_approval');

    const decideRes = await fetch(
      `${pica.baseUrl}/api/approvals/${taskPayload.createdApproval.id}/decide`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve', note: 'Verified in integration suite' }),
      }
    );
    assert.equal(decideRes.status, 200);
    const decideState = (await decideRes.json()) as {
      tasks: Array<{ id: string; status: string }>;
      securityAudit: Array<{ action: string; outcome: string }>;
    };
    assert.equal(
      decideState.tasks.find((t) => t.id === taskPayload.task.id)?.status,
      'completed'
    );
    assert.ok(
      decideState.securityAudit.some((e) => e.action === 'approval:approve' && e.outcome === 'allow')
    );

    const probeRes = await fetch(`${pica.baseUrl}/api/runtimes/rt-claude-local/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(probeRes.status, 200);
    const probeJson = (await probeRes.json()) as { ok: boolean; status: string };
    assert.equal(probeJson.ok, true);
    assert.equal(probeJson.status, 'online');

    // 14. Control-plane CSRF / DNS-rebinding guards
    const tokenCountBefore = pica.store.getConfig().scopedTokens.length;
    const crossSite = await rawHttp(pica.baseUrl, '/api/tokens', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'csrf-json' }),
    });
    assert.equal(crossSite.status, 403, 'Cross-site Origin must be rejected');
    assert.equal(crossSite.headers['access-control-allow-origin'], undefined);
    assert.equal(crossSite.json.type, 'pica_origin_rejected');

    const simplePost = await rawHttp(pica.baseUrl, '/api/tokens', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ name: 'csrf-simple' }),
    });
    assert.ok(
      simplePost.status === 403 || simplePost.status === 415,
      'text/plain simple cross-site POST must be rejected'
    );
    assert.notEqual(simplePost.headers['access-control-allow-origin'], '*');
    assert.ok(!simplePost.text.includes('plainToken'));

    const textPlainLocal = await rawHttp(pica.baseUrl, '/api/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ name: 'plain-no-origin' }),
    });
    assert.equal(textPlainLocal.status, 415, 'text/plain writes must be rejected even without Origin');
    assert.equal(textPlainLocal.json.type, 'pica_content_type_rejected');

    const forgedHost = await rawHttp(pica.baseUrl, '/api/state', {
      method: 'GET',
      headers: { Host: 'attacker.example' },
    });
    assert.equal(forgedHost.status, 403, 'Forged Host on /api/state must be rejected');
    assert.equal(forgedHost.json.type, 'pica_host_rejected');

    const forgedHostScan = await rawHttp(pica.baseUrl, '/api/agents/scan', {
      method: 'POST',
      headers: {
        Host: 'attacker.example',
        'Content-Type': 'application/json',
      },
    });
    assert.equal(forgedHostScan.status, 403, 'Forged Host on POST /api/agents/scan must be rejected');
    assert.equal(pica.store.getConfig().scopedTokens.length, tokenCountBefore);

    const localOriginOk = await rawHttp(pica.baseUrl, '/api/tokens', {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:5173',
        'Content-Type': 'application/json',
        Host: new URL(pica.baseUrl).host,
      },
      body: JSON.stringify({ name: 'local-ui-token', scopes: ['gateway:invoke'] }),
    });
    assert.equal(localOriginOk.status, 200, 'Local Vite origin must still issue tokens');
    assert.equal(localOriginOk.headers['access-control-allow-origin'], 'http://127.0.0.1:5173');
    assert.notEqual(localOriginOk.headers['access-control-allow-origin'], '*');
    assert.ok(String(localOriginOk.json.plainToken || '').startsWith('pica_tok_'));

    const preflightEvil = await rawHttp(pica.baseUrl, '/api/tokens', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    assert.equal(preflightEvil.status, 403);
    assert.notEqual(preflightEvil.headers['access-control-allow-origin'], '*');

    const proxyStillOpen = await rawHttp(pica.baseUrl, '/v1/models', {
      method: 'GET',
      headers: { Origin: 'https://editor.example' },
    });
    assert.equal(proxyStillOpen.status, 200, '/v1 proxy must stay reachable for compatible clients');
    assert.equal(proxyStillOpen.headers['access-control-allow-origin'], '*');

    // Health reports the package version instead of a hard-coded string
    const pkgVersion = (JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as { version: string }).version;
    const healthVersion = (await (await fetch(`${pica.baseUrl}/api/health`)).json()) as { version: string };
    assert.equal(healthVersion.version, pkgVersion, '/api/health must report the package.json version');

    // Token issuance rejects unknown tenants, roles, scopes and cross-tenant projects
    const tokenCountBeforeInvalid = pica.store.getConfig().scopedTokens.length;
    const invalidTokenBodies: Record<string, unknown>[] = [
      { name: 'bad-tenant', tenantId: 'tenant-does-not-exist' },
      { name: 'bad-role', role: 'superadmin' },
      { name: 'bad-scope', scopes: ['gateway:invoke', 'bogus:scope'] },
      { name: 'cross-tenant-project', tenantId: 'tenant-finsec', projectId: 'proj-pica-core' },
    ];
    for (const body of invalidTokenBodies) {
      const invalidRes = await fetch(`${pica.baseUrl}/api/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(invalidRes.status, 400, `Invalid token request must be rejected: ${JSON.stringify(body)}`);
      const invalidJson = (await invalidRes.json()) as { type?: string };
      assert.equal(invalidJson.type, 'pica_invalid_token_request');
    }
    assert.equal(
      pica.store.getConfig().scopedTokens.length,
      tokenCountBeforeInvalid,
      'Rejected token requests must not persist a token'
    );

    // CLI: version, group ls, mask test, and unknown commands
    const cliEnv = { ...process.env, PICA_HOME: picaHome, PICA_USER_HOME: userHome };
    const runCli = (args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', path.join(process.cwd(), 'server', 'cli.ts'), ...args], {
        encoding: 'utf8',
        env: cliEnv,
      });
    const versionRun = runCli(['--version']);
    assert.equal(versionRun.status, 0);
    assert.equal(versionRun.stdout.trim(), pkgVersion);

    const groupRun = runCli(['group', 'ls']);
    assert.equal(groupRun.status, 0);
    assert.match(groupRun.stdout, /group\/coding-intent/);

    const maskRun = runCli(['mask', 'test', 'contact', 'ops@corp.io']);
    assert.equal(maskRun.status, 0);
    assert.match(maskRun.stdout, /\{\{EMAIL_/);
    assert.doesNotMatch(maskRun.stdout, /ops@corp\.io/);

    const unknownRun = runCli(['definitely-not-a-command']);
    assert.equal(unknownRun.status, 1, 'Unknown CLI commands must exit non-zero');

    const badCliToken = runCli(['token', 'create', 'bad', '--tenant=tenant-does-not-exist']);
    assert.equal(badCliToken.status, 1, 'CLI must refuse tokens for unknown tenants');
    assert.equal(pica.store.getConfig().scopedTokens.length, tokenCountBeforeInvalid);

    // 15. Centralized 400 Invalid JSON error boundary & Sliding-Window RPM Rate Limiter (HTTP 429)
    const badJsonRes = await fetch(`${pica.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400, 'Malformed JSON on /api/* must return clean 400');

    await fetch(`${pica.baseUrl}/api/remote`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rateLimitRpm: 2 }),
    });
    const rlTokRes = await fetch(`${pica.baseUrl}/api/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rate Limit Check Token',
        tenantId: 'tenant-atelier',
        role: 'developer',
        scopes: ['gateway:invoke'],
        dailyBudgetUsd: 10,
      }),
    });
    const rlTok = (await rlTokRes.json()) as { plainToken: string };
    const r1 = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${rlTok.plainToken}` },
    });
    const r2 = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${rlTok.plainToken}` },
    });
    const r3 = await fetch(`${pica.baseUrl}/v1/models`, {
      headers: { Authorization: `Bearer ${rlTok.plainToken}` },
    });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429, '3rd request above 2 RPM must return HTTP 429');
    assert.ok(Number(r3.headers.get('retry-after')) >= 1, '429 must include Retry-After header');

    console.log(
      '✓ All Pica v2 local gateway integration tests passed (v1 proxy/failover/unmasking/disk + v2 RBAC/tokens/multi-tenant/CIDR/budget/HITL/probe/rate-limit/error-boundary).'
    );
  } finally {
    await pica.close();
    await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runIntegrationTests().catch((err) => {
  console.error('Integration test failed:', err);
  process.exitCode = 1;
});
