import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPrivacyMasking } from '../src/engine/masking';
import type {
  AgentProfile,
  MaskAction,
  PicaState,
  ProviderHealth,
  ProviderItem,
  ReasoningEffort,
  RoutingStrategy,
  WireProtocol,
} from '../src/types/pica';
import {
  applyAgentModelOnDisk,
  getRealAgentDiff,
  restoreAgentConfigOnDisk,
  scanInstalledAgents,
} from './agentConfig';
import { syncLibraryToDisk } from './librarySync';
import { handleGatewayProxy } from './proxy';
import { GatewayRouter } from './router';
import { PicaLocalStore } from './storage';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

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

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, x-api-key, anthropic-version, x-goog-api-key, x-pica-agent',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(payload, null, 2));
}

function hydrateWithRuntimeHealth(store: PicaLocalStore, router: GatewayRouter, userHome?: string): PicaState {
  const base = store.getHydratedState();
  const scannedAgents = scanInstalledAgents(base.agents, userHome);
  return {
    ...base,
    agents: scannedAgents,
    providers: base.providers.map((p) => {
      const eff = router.getEffectiveHealth(p);
      return {
        ...p,
        health: eff.health,
        retryAfterSec: eff.retryAfterSec,
      };
    }),
  };
}

export interface PicaServerOptions {
  port?: number;
  host?: string;
  picaHome?: string;
  userHome?: string;
  distDir?: string;
}

export interface PicaServerHandle {
  server: http.Server;
  store: PicaLocalStore;
  router: GatewayRouter;
  port: number;
  host: string;
  baseUrl: string;
  close: () => Promise<void>;
}

export async function createPicaServer(
  options: PicaServerOptions = {}
): Promise<PicaServerHandle> {
  const port = options.port ?? Number(process.env.PICA_PORT || 3425);
  const host =
    options.host ?? (process.env.PICA_LAN === '1' ? '0.0.0.0' : '127.0.0.1');
  const store = new PicaLocalStore(options.picaHome);
  const router = new GatewayRouter();
  const userHome = options.userHome;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const distDir = options.distDir ?? path.resolve(__dirname, '../dist');

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, x-api-key, anthropic-version, x-goog-api-key, x-pica-agent',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = reqUrl.pathname;

    // ------------------------------------------------------------------
    // 1. Real Gateway Proxy Endpoints
    // ------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/v1/models') {
      const state = hydrateWithRuntimeHealth(store, router, userHome);
      const data = [
        ...state.groups.map((g) => ({
          id: `group/${g.id}`,
          object: 'model',
          owned_by: 'pica-group',
        })),
        ...state.providers
          .filter((p) => p.enabled)
          .flatMap((p) =>
            p.models.map((m) => ({
              id: `${p.id}/${m.id}`,
              object: 'model',
              owned_by: p.id,
            }))
          ),
      ];
      return sendJson(res, 200, { object: 'list', data });
    }

    if (req.method === 'POST') {
      let ingressProto: WireProtocol | null = null;
      let urlModel: string | undefined;

      if (pathname === '/v1/chat/completions') {
        ingressProto = 'openai-chat';
      } else if (pathname === '/v1/messages') {
        ingressProto = 'anthropic-messages';
      } else if (pathname === '/v1/responses') {
        ingressProto = 'openai-responses';
      } else if (pathname.startsWith('/v1beta/models/')) {
        ingressProto = 'google-gemini';
        const match = pathname.match(/^\/v1beta\/models\/([^:]+):/);
        if (match?.[1]) urlModel = match[1];
      }

      if (ingressProto) {
        try {
          const body = await readJsonBody(req);
          if (reqUrl.searchParams.get('alt') === 'sse') {
            body.stream = true;
          }
          await handleGatewayProxy(
            req,
            res,
            ingressProto,
            body,
            store,
            router,
            urlModel
          );
        } catch (err) {
          sendJson(res, 400, { error: { message: `Invalid JSON body: ${String(err)}` } });
        }
        return;
      }
    }

    // ------------------------------------------------------------------
    // 2. Control Plane REST API
    // ------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/api/health') {
      const state = hydrateWithRuntimeHealth(store, router, userHome);
      return sendJson(res, 200, {
        ok: true,
        mode: 'local-gateway',
        version: '1.0.0',
        picaHome: store.picaHome,
        protocols: [
          'openai-chat',
          'openai-responses',
          'anthropic-messages',
          'google-gemini',
        ],
        maskingEnabled: state.maskingEnabled,
        configuredProviders: state.providers
          .filter((p) => p.kind === 'local' || p.keyCount > 0)
          .map((p) => p.id),
      });
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/agents/scan') {
      const state = store.getHydratedState();
      const scanned = scanInstalledAgents(state.agents, userHome);
      store.updateConfig((cfg) => {
        cfg.agents = scanned;
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    const agentMatch = pathname.match(/^\/api\/agents\/([^/]+)\/(model|restore|effort|diff)$/);
    if (agentMatch) {
      const [, agentId, action] = agentMatch;
      const cfg = store.getConfig();
      const agent = cfg.agents.find((a) => a.id === agentId);
      if (!agent) return sendJson(res, 404, { error: `Unknown agent: ${agentId}` });

      if (action === 'diff' && req.method === 'GET') {
        const diff = getRealAgentDiff(agent, cfg.gatewayPort, userHome);
        return sendJson(res, 200, diff);
      }

      if (action === 'model' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const model = String(body.model || '').trim();
        if (!model) return sendJson(res, 400, { error: 'Missing model' });
        const diskRes = applyAgentModelOnDisk(
          agent,
          model,
          agent.reasoningEffort,
          cfg.gatewayPort,
          store.backupsDir,
          userHome
        );
        store.updateConfig((c) => {
          c.agents = c.agents.map((a) =>
            a.id === agentId ? { ...a, currentModel: model, installed: true } : a
          );
        });
        return sendJson(res, 200, {
          ok: true,
          filePath: diskRes.filePath,
          state: hydrateWithRuntimeHealth(store, router, userHome),
        });
      }

      if (action === 'restore' && req.method === 'POST') {
        const diskRes = restoreAgentConfigOnDisk(agent, store.backupsDir, userHome);
        store.updateConfig((c) => {
          c.agents = c.agents.map((a) =>
            a.id === agentId ? { ...a, currentModel: a.nativeModel } : a
          );
        });
        return sendJson(res, 200, {
          ok: true,
          ...diskRes,
          state: hydrateWithRuntimeHealth(store, router, userHome),
        });
      }

      if (action === 'effort' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const effort = String(body.reasoningEffort || 'medium') as ReasoningEffort;
        applyAgentModelOnDisk(
          agent,
          agent.currentModel,
          effort,
          cfg.gatewayPort,
          store.backupsDir,
          userHome
        );
        store.updateConfig((c) => {
          c.agents = c.agents.map((a) =>
            a.id === agentId ? { ...a, reasoningEffort: effort } : a
          );
        });
        return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
      }
    }

    if (req.method === 'POST' && pathname === '/api/profiles') {
      const body = await readJsonBody(req);
      const name = String(body.name || '自定义方案').trim();
      const description = String(body.description || '从当前 Agent 模型组合保存').trim();
      const cfg = store.getConfig();
      const assignments: Record<string, string> = {};
      for (const a of cfg.agents) assignments[a.id] = a.currentModel;
      const newProfile: AgentProfile = {
        id: `custom-${Date.now().toString(36)}`,
        name,
        tag: '自定义',
        description,
        assignments,
      };
      store.updateConfig((c) => {
        c.activeProfileId = newProfile.id;
        c.profiles = [...c.profiles, newProfile];
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    const profApplyMatch = pathname.match(/^\/api\/profiles\/([^/]+)\/apply$/);
    if (profApplyMatch && req.method === 'POST') {
      const profileId = profApplyMatch[1];
      const cfg = store.getConfig();
      const profile = cfg.profiles.find((p) => p.id === profileId);
      if (!profile) return sendJson(res, 404, { error: `Unknown profile: ${profileId}` });

      store.updateConfig((c) => {
        c.activeProfileId = profileId;
        c.agents = c.agents.map((a) => {
          const nextModel = profile.assignments[a.id] ?? a.currentModel;
          if (a.installed || fs.existsSync(a.configPath.replace('~', userHome || ''))) {
            try {
              applyAgentModelOnDisk(
                a,
                nextModel,
                a.reasoningEffort,
                c.gatewayPort,
                store.backupsDir,
                userHome
              );
            } catch {
              // ignore individual write error
            }
          }
          return { ...a, currentModel: nextModel };
        });
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/providers') {
      const body = await readJsonBody(req);
      const provider = body.provider as ProviderItem | undefined;
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey : undefined;
      if (!provider || !provider.id) {
        return sendJson(res, 400, { error: 'Missing provider payload' });
      }
      store.upsertProvider(provider, apiKey);
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    const provTestMatch = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
    if (provTestMatch && req.method === 'POST') {
      const providerId = provTestMatch[1];
      const cfg = store.getConfig();
      const prov = cfg.providers.find((p) => p.id === providerId);
      if (!prov) return sendJson(res, 404, { error: `Unknown provider: ${providerId}` });

      const apiKey = store.pickProviderKey(prov.id);
      if (prov.kind !== 'local' && !apiKey) {
        return sendJson(res, 200, {
          ok: false,
          latencyMs: 0,
          message: `未检测到 ${prov.name} 的 API Key，请先填写密钥后再测试连通性。`,
        });
      }

      const base = prov.baseUrl.replace(/\/+$/, '');
      const testUrl =
        prov.protocol === 'anthropic-messages'
          ? base.endsWith('/v1')
            ? `${base}/models`
            : `${base}/v1/models`
          : prov.protocol === 'google-gemini'
            ? `${base}/v1beta/models`
            : `${base}/models`;
      const headers: Record<string, string> = {};
      if (prov.protocol === 'anthropic-messages' && apiKey) {
        headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else if (prov.protocol === 'google-gemini' && apiKey) {
        headers['x-goog-api-key'] = apiKey;
      } else if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const resp = await fetch(testUrl, { method: 'GET', headers, signal: ctrl.signal });
        clearTimeout(timer);
        const latencyMs = Date.now() - started;
        if (resp.ok) {
          router.markProviderHealthy(prov.id);
          return sendJson(res, 200, {
            ok: true,
            status: resp.status,
            latencyMs,
            message: `${prov.name} 连通正常（HTTP ${resp.status} · ${latencyMs}ms）`,
          });
        }
        return sendJson(res, 200, {
          ok: false,
          status: resp.status,
          latencyMs,
          message: `上游返回 HTTP ${resp.status}（${latencyMs}ms），请核对密钥或 Base URL`,
        });
      } catch (err) {
        clearTimeout(timer);
        return sendJson(res, 200, {
          ok: false,
          latencyMs: Date.now() - started,
          message: `连接失败：${String(err)}`,
        });
      }
    }

    const provPatchMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
    if (provPatchMatch && req.method === 'PATCH') {
      const providerId = provPatchMatch[1];
      const body = await readJsonBody(req);
      if (typeof body.health === 'string') {
        router.setManualProviderHealth(providerId, body.health as ProviderHealth);
      }
      store.updateProvider(
        providerId,
        body as Partial<ProviderItem> & { apiKey?: string }
      );
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    const groupPatchMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
    if (groupPatchMatch && req.method === 'PATCH') {
      const groupId = groupPatchMatch[1];
      const body = await readJsonBody(req);
      store.updateConfig((cfg) => {
        cfg.groups = cfg.groups.map((g) => {
          if (g.id !== groupId) return g;
          const next = { ...g };
          if (typeof body.strategy === 'string') {
            next.strategy = body.strategy as RoutingStrategy;
          }
          if (
            body.intentRuleUpdate &&
            typeof body.intentRuleUpdate === 'object'
          ) {
            const upd = body.intentRuleUpdate as {
              ruleId: string;
              targetModel: string;
            };
            next.intentRules = next.intentRules.map((r) =>
              r.id === upd.ruleId ? { ...r, targetModel: upd.targetModel } : r
            );
          }
          return next;
        });
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'PATCH' && pathname === '/api/masking') {
      const body = await readJsonBody(req);
      store.updateConfig((cfg) => {
        if (typeof body.maskingEnabled === 'boolean') {
          cfg.maskingEnabled = body.maskingEnabled;
        }
        if (typeof body.localNerEnabled === 'boolean') {
          cfg.localNerEnabled = body.localNerEnabled;
        }
        if (Array.isArray(body.customMaskWords)) {
          cfg.customMaskWords = body.customMaskWords.map(String);
        }
        if (Array.isArray(body.neverMaskList)) {
          cfg.neverMaskList = body.neverMaskList.map(String);
        }
        if (
          body.rulePatch &&
          typeof body.rulePatch === 'object'
        ) {
          const rp = body.rulePatch as {
            ruleId: string;
            enabled?: boolean;
            action?: MaskAction;
          };
          cfg.maskRules = cfg.maskRules.map((r) =>
            r.id === rp.ruleId
              ? {
                  ...r,
                  ...(rp.enabled !== undefined ? { enabled: rp.enabled } : {}),
                  ...(rp.action !== undefined ? { action: rp.action } : {}),
                }
              : r
          );
        }
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/masking/test') {
      const body = await readJsonBody(req);
      const text = String(body.text || '');
      const cfg = store.getConfig();
      const resMask = runPrivacyMasking(
        text,
        cfg.maskRules,
        cfg.customMaskWords,
        cfg.neverMaskList,
        cfg.maskingEnabled
      );
      return sendJson(res, 200, resMask);
    }

    const mwPatchMatch = pathname.match(/^\/api\/middlewares\/([^/]+)$/);
    if (mwPatchMatch && req.method === 'PATCH') {
      const mwId = mwPatchMatch[1];
      const body = await readJsonBody(req);
      store.updateConfig((cfg) => {
        cfg.middlewares = cfg.middlewares.map((m) => {
          if (m.id !== mwId) return m;
          return {
            ...m,
            ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
            ...(typeof body.configJson === 'string'
              ? { configJson: body.configJson }
              : {}),
          };
        });
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'PATCH' && pathname === '/api/library') {
      const body = await readJsonBody(req);
      const kind = body.kind as 'instructions' | 'mcpServers' | 'skills';
      const itemId = String(body.itemId || '');
      const agentId = typeof body.agentId === 'string' ? body.agentId : undefined;
      const toggleEnabled = Boolean(body.toggleEnabled);

      const patchList = <T extends { id: string; enabled: boolean; targets: string[] }>(
        list: T[]
      ): T[] =>
        list.map((item) => {
          if (item.id !== itemId) return item;
          const next = { ...item };
          if (toggleEnabled) next.enabled = !next.enabled;
          if (agentId) {
            next.targets = next.targets.includes(agentId)
              ? next.targets.filter((t) => t !== agentId)
              : [...next.targets, agentId];
          }
          return next;
        });

      store.updateConfig((cfg) => {
        if (kind === 'instructions') cfg.instructions = patchList(cfg.instructions);
        else if (kind === 'mcpServers') cfg.mcpServers = patchList(cfg.mcpServers);
        else if (kind === 'skills') cfg.skills = patchList(cfg.skills);
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/library/sync') {
      const state = hydrateWithRuntimeHealth(store, router, userHome);
      const report = syncLibraryToDisk(state, userHome);
      return sendJson(res, 200, { ok: true, ...report });
    }

    if (req.method === 'PATCH' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      store.updateConfig((cfg) => {
        if (body.theme === 'light' || body.theme === 'dark') cfg.theme = body.theme;
        if (body.currency === 'CNY' || body.currency === 'USD')
          cfg.currency = body.currency;
        if (typeof body.lanShareEnabled === 'boolean')
          cfg.lanShareEnabled = body.lanShareEnabled;
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/reset') {
      store.resetAll();
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    // ------------------------------------------------------------------
    // 3. Static Frontend Bundle (dist/) so `npm start` serves UI + API
    // ------------------------------------------------------------------
    if (req.method === 'GET' && fs.existsSync(distDir)) {
      let rel = pathname;
      if (rel.startsWith('/pica/')) rel = rel.slice('/pica'.length);
      if (rel === '/' || rel === '') rel = '/index.html';
      const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
      let candidate = path.join(distDir, safeRel);
      if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
        candidate = path.join(distDir, 'index.html');
      }
      if (fs.existsSync(candidate)) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
    }

    return sendJson(res, 404, { error: 'Not Found', endpoint: pathname });
  });

  await new Promise<void>((resolve) => {
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;

  return {
    server,
    store,
    router,
    port: actualPort,
    host,
    baseUrl: `http://${displayHost}:${actualPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

// Run server automatically when executed directly
const entryScript = process.argv[1] ? path.resolve(process.argv[1]) : '';
const thisFile = fileURLToPath(import.meta.url);
if (entryScript === thisFile) {
  createPicaServer().then((handle) => {
    console.log('');
    console.log(`  灵鹊 Pica 生产网关 & 控制台已启动：${handle.baseUrl}`);
    console.log(`  配置目录：${handle.store.picaHome}`);
    console.log('  支持协议：OpenAI Chat · OpenAI Responses · Anthropic Messages · Google Gemini');
    console.log('  健康检查：' + handle.baseUrl + '/api/health');
    console.log('');
  });
}
