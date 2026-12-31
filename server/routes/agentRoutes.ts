import fs from 'node:fs';
import type {
  AgentProfile,
  ProviderHealth,
  ProviderItem,
  ReasoningEffort,
  RoutingStrategy,
} from '../../src/types/pica';
import {
  applyAgentModelOnDisk,
  getRealAgentDiff,
  restoreAgentConfigOnDisk,
  scanInstalledAgents,
} from '../agentConfig';
import type { MicroRouter } from '../httpRouter';
import { syncLibraryToDisk } from '../librarySync';
import type { RouteDeps } from './gatewayRoutes';

export function registerAgentRoutes(app: MicroRouter, deps: RouteDeps): void {
  const { store, gatewayRouter, userHome, hydrate } = deps;

  app.post(
    '/api/agents/scan',
    (ctx) => {
      const state = store.getHydratedState(ctx.sec!.tenantId);
      const scanned = scanInstalledAgents(state.agents, userHome);
      store.updateConfig((cfg) => {
        cfg.agents = scanned;
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );

  app.get('/api/agents/:id/diff', (ctx) => {
    const cfg = store.getConfig();
    const agent = cfg.agents.find((a) => a.id === ctx.params.id);
    if (!agent) return ctx.send(404, { error: `Unknown agent: ${ctx.params.id}` });
    ctx.send(200, getRealAgentDiff(agent, cfg.gatewayPort, userHome));
  });

  app.post(
    '/api/agents/:id/model',
    async (ctx) => {
      const agentId = ctx.params.id;
      const cfg = store.getConfig();
      const agent = cfg.agents.find((a) => a.id === agentId);
      if (!agent) return ctx.send(404, { error: `Unknown agent: ${agentId}` });
      const body = await ctx.jsonBody();
      const model = String(body.model || '').trim();
      if (!model) return ctx.send(400, { error: 'Missing model' });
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
      ctx.send(200, {
        ok: true,
        filePath: diskRes.filePath,
        state: hydrate(ctx.sec!.tenantId),
      });
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );

  app.post(
    '/api/agents/:id/restore',
    (ctx) => {
      const agentId = ctx.params.id;
      const agent = store.getConfig().agents.find((a) => a.id === agentId);
      if (!agent) return ctx.send(404, { error: `Unknown agent: ${agentId}` });
      const diskRes = restoreAgentConfigOnDisk(agent, store.backupsDir, userHome);
      store.updateConfig((c) => {
        c.agents = c.agents.map((a) =>
          a.id === agentId ? { ...a, currentModel: a.nativeModel } : a
        );
      });
      ctx.send(200, {
        ok: true,
        ...diskRes,
        state: hydrate(ctx.sec!.tenantId),
      });
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );

  app.post(
    '/api/agents/:id/effort',
    async (ctx) => {
      const agentId = ctx.params.id;
      const cfg = store.getConfig();
      const agent = cfg.agents.find((a) => a.id === agentId);
      if (!agent) return ctx.send(404, { error: `Unknown agent: ${agentId}` });
      const body = await ctx.jsonBody();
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
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage', requiredScope: 'runtimes:manage' }
  );

  app.post(
    '/api/profiles',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const cfg = store.getConfig();
      const assignments: Record<string, string> = {};
      for (const a of cfg.agents) assignments[a.id] = a.currentModel;
      const newProfile: AgentProfile = {
        id: `custom-${Date.now().toString(36)}`,
        name: String(body.name || '自定义方案').trim(),
        tag: '自定义',
        description: String(body.description || '从当前 Agent 模型组合保存').trim(),
        assignments,
      };
      store.updateConfig((c) => {
        c.activeProfileId = newProfile.id;
        c.profiles = [...c.profiles, newProfile];
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage' }
  );

  app.post(
    '/api/profiles/:id/apply',
    (ctx) => {
      const profileId = ctx.params.id;
      const profile = store.getConfig().profiles.find((p) => p.id === profileId);
      if (!profile) return ctx.send(404, { error: `Unknown profile: ${profileId}` });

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
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage' }
  );

  app.post(
    '/api/providers',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const provider = body.provider as ProviderItem | undefined;
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey : undefined;
      if (!provider || !provider.id) {
        return ctx.send(400, { error: 'Missing provider payload' });
      }
      store.upsertProvider(provider, apiKey, ctx.sec!.tenantId);
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'providers:manage' }
  );

  app.post(
    '/api/providers/:id/test',
    async (ctx) => {
      const providerId = ctx.params.id;
      const prov = store.getConfig().providers.find((p) => p.id === providerId);
      if (!prov) return ctx.send(404, { error: `Unknown provider: ${providerId}` });

      const apiKey = store.pickProviderKey(prov.id, ctx.sec!.tenantId);
      if (prov.kind !== 'local' && !apiKey) {
        return ctx.send(200, {
          ok: false,
          latencyMs: 0,
          message: `未检测到租户 ${ctx.sec!.tenantId} 下 ${prov.name} 的 API Key，请先填写密钥后再测试连通性。`,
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
          gatewayRouter.markProviderHealthy(prov.id);
          return ctx.send(200, {
            ok: true,
            status: resp.status,
            latencyMs,
            message: `${prov.name} 连通正常（HTTP ${resp.status} · ${latencyMs}ms）`,
          });
        }
        return ctx.send(200, {
          ok: false,
          status: resp.status,
          latencyMs,
          message: `上游返回 HTTP ${resp.status}（${latencyMs}ms），请核对密钥或 Base URL`,
        });
      } catch (err) {
        clearTimeout(timer);
        return ctx.send(200, {
          ok: false,
          latencyMs: Date.now() - started,
          message: `连接失败：${String(err)}`,
        });
      }
    },
    { requiredPermission: 'providers:manage' }
  );

  app.patch(
    '/api/providers/:id',
    async (ctx) => {
      const providerId = ctx.params.id;
      const body = await ctx.jsonBody();
      if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
        return ctx.send(400, { error: 'enabled must be a boolean' });
      }
      if (typeof body.health === 'string') {
        gatewayRouter.setManualProviderHealth(providerId, body.health as ProviderHealth);
      }
      store.updateProvider(
        providerId,
        body as Partial<ProviderItem> & { apiKey?: string },
        ctx.sec!.tenantId
      );
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'providers:manage' }
  );

  app.patch(
    '/api/groups/:id',
    async (ctx) => {
      const groupId = ctx.params.id;
      const body = await ctx.jsonBody();
      store.updateConfig((cfg) => {
        cfg.groups = cfg.groups.map((g) => {
          if (g.id !== groupId) return g;
          const next = { ...g };
          if (typeof body.strategy === 'string') {
            next.strategy = body.strategy as RoutingStrategy;
          }
          if (body.intentRuleUpdate && typeof body.intentRuleUpdate === 'object') {
            const upd = body.intentRuleUpdate as { ruleId: string; targetModel: string };
            next.intentRules = next.intentRules.map((r) =>
              r.id === upd.ruleId ? { ...r, targetModel: upd.targetModel } : r
            );
          }
          return next;
        });
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage' }
  );

  app.patch(
    '/api/middlewares/:id',
    async (ctx) => {
      const mwId = ctx.params.id;
      const body = await ctx.jsonBody();
      store.updateConfig((cfg) => {
        cfg.middlewares = cfg.middlewares.map((m) =>
          m.id !== mwId
            ? m
            : {
                ...m,
                ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
                ...(typeof body.configJson === 'string'
                  ? { configJson: body.configJson }
                  : {}),
              }
        );
      });
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage' }
  );

  app.patch(
    '/api/library',
    async (ctx) => {
      const body = await ctx.jsonBody();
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
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'runtimes:manage' }
  );

  app.post(
    '/api/library/sync',
    (ctx) => {
      const report = syncLibraryToDisk(hydrate(ctx.sec!.tenantId), userHome);
      ctx.send(200, { ok: true, ...report });
    },
    { requiredPermission: 'runtimes:manage' }
  );
}
