import assert from 'node:assert/strict';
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
    await fetch(`${pica.baseUrl}/api/agents/claude-code/restore`, { method: 'POST' });
    const restoredClaude = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8')) as {
      model: string;
      env?: unknown;
    };
    assert.equal(restoredClaude.model, 'claude/claude-opus-4-6');
    assert.equal(restoredClaude.env, undefined);

    // 6. Real library sync writes <!-- pica:begin --> into CLAUDE.md and mcpServers with DO_NOT_TRACK
    const syncRes = await fetch(`${pica.baseUrl}/api/library/sync`, { method: 'POST' });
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

    console.log(
      '✓ All Pica local gateway integration tests passed (cross-protocol, split SSE unmasking, 429 failover, 503 block, atomic disk configs, 0600 secrets, telemetry).'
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
