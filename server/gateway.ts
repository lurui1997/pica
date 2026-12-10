import http from 'node:http';
import { INITIAL_STATE } from '../src/data/seed';
import { restoreMaskedText, runPrivacyMasking } from '../src/engine/masking';
import { simulateRoute } from '../src/engine/routing';

const PORT = Number(process.env.PICA_PORT || 3425);
const HOST = process.env.PICA_LAN === '1' ? '0.0.0.0' : '127.0.0.1';

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);

  if (url.pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'pica-gateway',
      version: '1.0.0',
      protocols: ['openai-chat', 'openai-responses', 'anthropic-messages', 'google-gemini'],
      maskingEnabled: INITIAL_STATE.maskingEnabled,
      groups: INITIAL_STATE.groups.map((g) => `group/${g.id}`),
    });
  }

  if (
    req.method === 'POST' &&
    (url.pathname === '/v1/chat/completions' ||
      url.pathname === '/v1/responses' ||
      url.pathname === '/v1/messages' ||
      url.pathname.startsWith('/v1beta/models/'))
  ) {
    try {
      const body = await readJsonBody(req);
      const rawText = JSON.stringify(body);
      const masked = runPrivacyMasking(
        rawText,
        INITIAL_STATE.maskRules,
        INITIAL_STATE.customMaskWords,
        INITIAL_STATE.neverMaskList,
        INITIAL_STATE.maskingEnabled
      );

      if (masked.blocked) {
        return sendJson(res, 503, {
          error: {
            type: 'pica_privacy_blocked',
            message: masked.blockReason || 'Request blocked by local privacy masking policy',
          },
        });
      }

      const group = INITIAL_STATE.groups[0];
      const route = simulateRoute(
        group,
        rawText,
        INITIAL_STATE.providers,
        1,
        false
      );

      const syntheticReply = `Pica local gateway routed request to ${route.selectedModel} (${masked.findings.length} secrets masked locally).`;
      const restored = restoreMaskedText(syntheticReply, masked.placeholderToReal);

      return sendJson(res, 200, {
        id: `pica_${Date.now().toString(36)}`,
        object: 'pica.gateway.response',
        routed_to: route.selectedModel,
        masked_findings: masked.findings.length,
        content: restored,
      });
    } catch (err) {
      return sendJson(res, 400, { error: String(err) });
    }
  }

  return sendJson(res, 404, { error: 'Not Found', endpoint: url.pathname });
});

server.listen(PORT, HOST, () => {
  console.log(`\n  灵鹊 Pica Local Gateway listening at http://${HOST}:${PORT}`);
  console.log('  Protocols: OpenAI Chat · OpenAI Responses · Anthropic Messages · Google Gemini');
  console.log('  Health:    http://127.0.0.1:' + PORT + '/api/health\n');
});
