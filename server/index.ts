import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PICA_VERSION } from './version';
import {
  addTaskCommentInState,
  createProjectInState,
  createTaskInState,
  decideApprovalInState,
  moveTaskStatusInState,
} from '../src/engine/collaboration';
import { isLoopbackIp, normalizeIp } from '../src/engine/rbac';
import { runPrivacyMasking } from '../src/engine/masking';
import type {
  AgentProfile,
  ApprovalActionType,
  MaskAction,
  PicaState,
  ProjectItem,
  ProviderHealth,
  ProviderItem,
  ReasoningEffort,
  RemoteAccessConfig,
  RoutingStrategy,
  RuntimeKind,
  RuntimeNode,
  RuntimeStatus,
  ScopedAccessToken,
  TaskRiskLevel,
  TaskStatus,
  TenantItem,
  TenantRole,
  TenantSecurityPolicy,
  TokenScope,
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
import {
  authenticateAndAuthorize,
  denyControlPlaneRequest,
  isAllowedControlPlaneOrigin,
  issueScopedTokenMaterial,
} from './security';
import { PicaLocalStore } from './storage';

const TENANT_ROLES: readonly TenantRole[] = ['owner', 'admin', 'maintainer', 'developer', 'viewer'];
const TOKEN_SCOPES: readonly TokenScope[] = [
  'gateway:invoke',
  'projects:read',
  'projects:write',
  'approvals:decide',
  'runtimes:manage',
  'admin',
];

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

const CORS_HEADERS =
  'Content-Type, Authorization, x-api-key, anthropic-version, x-goog-api-key, x-pica-agent, x-pica-tenant, x-pica-project, x-pica-role, x-pica-token';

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

const CORS_METHODS = 'GET, POST, PATCH, PUT, DELETE, OPTIONS';

function applyCors(
  req: http.IncomingMessage,
  headers: Record<string, string>,
  surface: 'control' | 'proxy'
): void {
  if (surface === 'proxy') {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Access-Control-Allow-Headers'] = CORS_HEADERS;
    headers['Access-Control-Allow-Methods'] = CORS_METHODS;
    return;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const socketIp = normalizeIp(req.socket?.remoteAddress);
  if (
    origin &&
    isAllowedControlPlaneOrigin(origin, req.headers.host, isLoopbackIp(socketIp))
  ) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Headers'] = CORS_HEADERS;
    headers['Access-Control-Allow-Methods'] = CORS_METHODS;
  }
}

function hydrateWithRuntimeHealth(
  store: PicaLocalStore,
  router: GatewayRouter,
  userHome?: string,
  tenantIdOverride?: string
): PicaState {
  const base = store.getHydratedState(tenantIdOverride);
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
  const distDir =
    options.distDir ??
    (fs.existsSync(path.join(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, '../dist'));

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = reqUrl.pathname;
    const controlPlane = pathname === '/api' || pathname.startsWith('/api/');

    const sendJson = (_res: http.ServerResponse, status: number, payload: unknown): void => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      applyCors(req, headers, controlPlane ? 'control' : 'proxy');
      _res.writeHead(status, headers);
      _res.end(JSON.stringify(payload, null, 2));
    };

    if (req.method === 'OPTIONS') {
      if (controlPlane) {
        const denied = denyControlPlaneRequest(req);
        if (denied) {
          sendJson(res, denied.status, { error: denied.message, type: denied.errorType });
          return;
        }
      }
      const headers: Record<string, string> = {};
      applyCors(req, headers, controlPlane ? 'control' : 'proxy');
      res.writeHead(204, headers);
      res.end();
      return;
    }

    if (controlPlane) {
      const denied = denyControlPlaneRequest(req);
      if (denied) {
        sendJson(res, denied.status, { error: denied.message, type: denied.errorType });
        return;
      }
    }

    // ------------------------------------------------------------------
    // 1. Real Gateway Proxy Endpoints (Gated by Security Middleware)
    // ------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/v1/models') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'gateway:invoke',
        requiredScope: 'gateway:invoke',
        targetLabel: '/v1/models',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, {
          error: { type: auth.errorType, message: auth.message },
        });
      }
      const state = hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId);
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
        const auth = authenticateAndAuthorize(req, store, {
          requiredPermission: 'gateway:invoke',
          requiredScope: 'gateway:invoke',
          targetLabel: pathname,
        });
        if (!auth.ok) {
          return sendJson(res, auth.status, {
            error: { type: auth.errorType, message: auth.message },
          });
        }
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
            urlModel,
            auth.ctx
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
        version: PICA_VERSION,
        picaHome: store.picaHome,
        activeTenantId: state.activeTenantId,
        activeRole: state.activeRole,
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
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'workspace:read',
        targetLabel: '/api/state',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'GET' && pathname === '/api/audit') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'workspace:read',
        targetLabel: '/api/audit',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const state = hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId);
      const filtered = state.securityAudit.filter(
        (ev) => !reqUrl.searchParams.get('tenant') || ev.tenantId === reqUrl.searchParams.get('tenant')
      );
      return sendJson(res, 200, { events: filtered });
    }

    // ------------------------------------------------------------------
    // Tenants & RBAC Management
    // ------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/tenants/switch') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'workspace:read',
        targetLabel: '/api/tenants/switch',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      if (auth.ctx.token) {
        return sendJson(res, 403, {
          error: 'Scoped tokens cannot switch global active tenant or role.',
        });
      }
      const body = await readJsonBody(req);
      const nextTenantId =
        typeof body.tenantId === 'string' ? body.tenantId.trim() : undefined;
      const nextRole = typeof body.role === 'string' ? (body.role.trim() as TenantRole) : undefined;
      const nextProjectId =
        typeof body.projectId === 'string' ? body.projectId.trim() : undefined;

      store.updateConfig((cfg) => {
        if (nextTenantId && cfg.tenants.some((t) => t.id === nextTenantId)) {
          cfg.activeTenantId = nextTenantId;
          const tObj = cfg.tenants.find((t) => t.id === nextTenantId);
          if (tObj?.securityPolicy.enforcePrivacyMasking) {
            cfg.maskingEnabled = true;
          }
          const matchingProj = cfg.projects.find((p) => p.tenantId === nextTenantId);
          if (matchingProj) cfg.activeProjectId = matchingProj.id;
        }
        if (
          nextProjectId &&
          cfg.projects.some(
            (p) => p.id === nextProjectId && p.tenantId === cfg.activeTenantId
          )
        ) {
          cfg.activeProjectId = nextProjectId;
        }
        if (
          nextRole &&
          ['owner', 'admin', 'maintainer', 'developer', 'viewer'].includes(nextRole)
        ) {
          cfg.activeRole = nextRole;
        }
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/tenants') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'security:manage',
        requiredScope: 'admin',
        targetLabel: '/api/tenants',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const name = String(body.name || '新组织租户').trim();
      const slug =
        String(body.slug || name)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '') || `tenant-${Date.now().toString(36)}`;
      const tier = body.tier === 'regulated' ? 'regulated' : 'standard';
      const id = `tenant-${slug}-${Date.now().toString(36).slice(-4)}`;
      const monthlyBudgetUsd = Number(body.monthlyBudgetUsd) || 500;
      const policyRaw = (body.securityPolicy || {}) as Partial<TenantSecurityPolicy>;

      const newTenant: TenantItem = {
        id,
        name,
        slug,
        description: String(body.description || '隔离的多租户工作空间'),
        tier,
        monthlyBudgetUsd,
        spendMonthUsd: 0,
        securityPolicy: {
          enforcePrivacyMasking: policyRaw.enforcePrivacyMasking ?? tier === 'regulated',
          blockUnmaskedSecrets: policyRaw.blockUnmaskedSecrets ?? true,
          isolateProviderSecrets: policyRaw.isolateProviderSecrets ?? tier === 'regulated',
          requireApprovalForHighRisk: policyRaw.requireApprovalForHighRisk ?? true,
          maxMonthlyBudgetUsd: policyRaw.maxMonthlyBudgetUsd ?? Math.max(monthlyBudgetUsd, 800),
          allowedCidrs: policyRaw.allowedCidrs ?? ['127.0.0.1/32', '100.64.0.0/10'],
          sessionTimeoutMin: policyRaw.sessionTimeoutMin ?? 240,
        },
        members: [
          {
            id: `mem-${Date.now().toString(36)}`,
            name: auth.ctx.actor,
            email: `${slug}@pica.dev`,
            role: 'owner',
            title: 'Tenant Creator',
            lastActive: '刚刚',
          },
        ],
      };

      store.updateConfig((cfg) => {
        cfg.tenants = [...cfg.tenants, newTenant];
        cfg.activeTenantId = newTenant.id;
        if (newTenant.securityPolicy.enforcePrivacyMasking) {
          cfg.maskingEnabled = true;
        }
      });
      store.recordSecurityAudit({
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: newTenant.id,
        actor: auth.ctx.actor,
        actorRole: auth.ctx.actorRole,
        action: 'tenant:created',
        target: newTenant.name,
        sourceIp: auth.ctx.sourceIp,
        outcome: 'allow',
        detail: `创建租户（级别 ${newTenant.tier}，独立密钥隔离=${newTenant.securityPolicy.isolateProviderSecrets}）`,
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    const tenantPatchMatch = pathname.match(/^\/api\/tenants\/([^/]+)$/);
    if (tenantPatchMatch && req.method === 'PATCH') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'security:manage',
        requiredScope: 'admin',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const tenantId = tenantPatchMatch[1];
      const body = await readJsonBody(req);
      let found = false;
      store.updateConfig((cfg) => {
        cfg.tenants = cfg.tenants.map((t) => {
          if (t.id !== tenantId) return t;
          found = true;
          const nextPolicy = {
            ...t.securityPolicy,
            ...((body.securityPolicy as Partial<TenantSecurityPolicy>) || {}),
          };
          if (nextPolicy.enforcePrivacyMasking && cfg.activeTenantId === tenantId) {
            cfg.maskingEnabled = true;
          }
          return {
            ...t,
            ...(typeof body.monthlyBudgetUsd === 'number'
              ? { monthlyBudgetUsd: body.monthlyBudgetUsd }
              : {}),
            ...(typeof body.description === 'string'
              ? { description: body.description }
              : {}),
            securityPolicy: nextPolicy,
          };
        });
      });
      if (!found) return sendJson(res, 404, { error: `Unknown tenant: ${tenantId}` });
      store.recordSecurityAudit({
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId,
        actor: auth.ctx.actor,
        actorRole: auth.ctx.actorRole,
        action: 'tenant_policy:updated',
        target: tenantId,
        sourceIp: auth.ctx.sourceIp,
        outcome: 'allow',
        detail: '更新租户安全基线策略或月度预算限额。',
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    // ------------------------------------------------------------------
    // Remote Access & Scoped Tokens
    // ------------------------------------------------------------------
    if (req.method === 'PATCH' && pathname === '/api/remote') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'remote:manage',
        requiredScope: 'admin',
        targetLabel: '/api/remote',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req) as Partial<RemoteAccessConfig>;
      store.updateConfig((cfg) => {
        cfg.remoteAccess = {
          ...cfg.remoteAccess,
          ...body,
          ...(Array.isArray(body.allowedCidrs)
            ? { allowedCidrs: body.allowedCidrs.map(String).filter(Boolean) }
            : {}),
        };
        cfg.lanShareEnabled = cfg.remoteAccess.mode !== 'local-only';
      });
      store.recordSecurityAudit({
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: auth.ctx.tenantId,
        actor: auth.ctx.actor,
        actorRole: auth.ctx.actorRole,
        action: 'remote_access:updated',
        target: store.getConfig().remoteAccess.mode,
        sourceIp: auth.ctx.sourceIp,
        outcome: 'allow',
        detail: `远程暴露模式调整为 ${store.getConfig().remoteAccess.mode}，CIDR 白名单 ${store.getConfig().remoteAccess.allowedCidrs.length} 条。`,
      });
      return sendJson(res, 200, hydrateWithRuntimeHealth(store, router, userHome));
    }

    if (req.method === 'POST' && pathname === '/api/tokens') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'remote:manage',
        requiredScope: 'admin',
        targetLabel: '/api/tokens',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const { plainToken, prefix, tokenHash } = issueScopedTokenMaterial();
      const id = `tok-${Date.now().toString(36)}`;
      const targetTenantId =
        typeof body.tenantId === 'string' && body.tenantId.trim()
          ? body.tenantId.trim()
          : auth.ctx.tenantId;
      const roleRaw = typeof body.role === 'string' ? (body.role as TenantRole) : 'developer';
      const scopes = Array.isArray(body.scopes) && body.scopes.length > 0
        ? (body.scopes as TokenScope[])
        : (['gateway:invoke', 'projects:read'] as TokenScope[]);
      const daysValid = Math.max(1, Number(body.daysValid) || 30);
      const expDate = new Date(Date.now() + daysValid * 86_400_000).toISOString().slice(0, 10);

      const tokenCfg = store.getConfig();
      if (!tokenCfg.tenants.some((t) => t.id === targetTenantId)) {
        return sendJson(res, 400, {
          error: `Unknown tenant: ${targetTenantId}`,
          type: 'pica_invalid_token_request',
        });
      }
      if (!TENANT_ROLES.includes(roleRaw)) {
        return sendJson(res, 400, {
          error: `Unknown role: ${roleRaw}. Expected one of ${TENANT_ROLES.join(', ')}`,
          type: 'pica_invalid_token_request',
        });
      }
      const unknownScopes = scopes.filter((scope) => !TOKEN_SCOPES.includes(scope));
      if (unknownScopes.length > 0) {
        return sendJson(res, 400, {
          error: `Unknown scope: ${unknownScopes.join(', ')}. Expected one of ${TOKEN_SCOPES.join(', ')}`,
          type: 'pica_invalid_token_request',
        });
      }
      const requestedProjectId =
        typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim() : undefined;
      if (requestedProjectId) {
        const project = tokenCfg.projects.find((p) => p.id === requestedProjectId);
        if (!project || project.tenantId !== targetTenantId) {
          return sendJson(res, 400, {
            error: `Unknown project for tenant ${targetTenantId}: ${requestedProjectId}`,
            type: 'pica_invalid_token_request',
          });
        }
      }

      const newToken: ScopedAccessToken = {
        id,
        name: String(body.name || 'Scoped Gateway Token').trim(),
        prefix,
        tenantId: targetTenantId,
        projectId:
          typeof body.projectId === 'string' && body.projectId.trim()
            ? body.projectId.trim()
            : undefined,
        role: roleRaw,
        scopes,
        createdBy: auth.ctx.actor,
        createdAt: new Date().toISOString().slice(0, 10),
        expiresAt: expDate,
        dailyBudgetUsd: Number(body.dailyBudgetUsd) || 15,
        spendTodayUsd: 0,
        revoked: false,
      };

      store.saveScopedTokenHash(newToken.id, tokenHash);
      store.updateConfig((cfg) => {
        cfg.scopedTokens = [newToken, ...cfg.scopedTokens];
      });
      store.recordSecurityAudit({
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: targetTenantId,
        actor: auth.ctx.actor,
        actorRole: auth.ctx.actorRole,
        action: 'token:issued',
        target: `${newToken.name} (${newToken.prefix})`,
        sourceIp: auth.ctx.sourceIp,
        outcome: 'allow',
        detail: `签发令牌，角色=${newToken.role}，作用域=${newToken.scopes.join(',')}`,
      });

      return sendJson(res, 200, {
        ok: true,
        token: newToken,
        plainToken,
        state: hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId),
      });
    }

    const tokenDeleteMatch = pathname.match(/^\/api\/tokens\/([^/]+)$/);
    if (tokenDeleteMatch && req.method === 'DELETE') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'remote:manage',
        requiredScope: 'admin',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const tokenId = tokenDeleteMatch[1];
      let targetTok: ScopedAccessToken | undefined;
      store.updateConfig((cfg) => {
        cfg.scopedTokens = cfg.scopedTokens.map((t) => {
          if (t.id !== tokenId) return t;
          targetTok = { ...t, revoked: true };
          return targetTok;
        });
      });
      if (!targetTok) return sendJson(res, 404, { error: `Unknown token: ${tokenId}` });
      store.recordSecurityAudit({
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: targetTok.tenantId,
        actor: auth.ctx.actor,
        actorRole: auth.ctx.actorRole,
        action: 'token:revoked',
        target: `${targetTok.name} (${targetTok.prefix})`,
        sourceIp: auth.ctx.sourceIp,
        outcome: 'allow',
        detail: '立即吊销作用域令牌，后续请求将被返回 HTTP 401。',
      });
      return sendJson(res, 200, {
        ok: true,
        state: hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId),
      });
    }

    // ------------------------------------------------------------------
    // Projects, Human-AI Collaboration Tasks & HITL Approvals
    // ------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/projects') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'projects:write',
        requiredScope: 'projects:write',
        targetLabel: '/api/projects',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const current = store.getHydratedState(auth.ctx.tenantId);
      const { nextState, project } = createProjectInState(
        { ...current, activeTenantId: auth.ctx.tenantId },
        {
          name: String(body.name || '新协作项目'),
          key: String(body.key || 'NEW'),
          description: String(body.description || ''),
          repoUrl: String(body.repoUrl || ''),
          defaultBranch: String(body.defaultBranch || 'main'),
          workdir: String(body.workdir || ''),
          routingGroupId: String(body.routingGroupId || current.groups[0]?.id || 'coding-intent'),
          dailyBudgetUsd: Number(body.dailyBudgetUsd) || 20,
          monthlyBudgetUsd: Number(body.monthlyBudgetUsd) || 250,
          leadHuman: String(body.leadHuman || auth.ctx.actor),
        }
      );
      store.updateConfig((cfg) => {
        cfg.projects = nextState.projects;
        cfg.activeProjectId = nextState.activeProjectId;
      });
      store.recordSecurityAudit({
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        tenantId: auth.ctx.tenantId,
        actor: auth.ctx.actor,
        actorRole: auth.ctx.actorRole,
        action: 'project:created',
        target: `${project.name} (${project.key})`,
        sourceIp: auth.ctx.sourceIp,
        outcome: 'allow',
        detail: `创建项目工作区，日预算=$${project.dailyBudgetUsd}，月预算=$${project.monthlyBudgetUsd}。`,
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const projectPatchMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (projectPatchMatch && req.method === 'PATCH') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'projects:write',
        requiredScope: 'projects:write',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const projectId = projectPatchMatch[1];
      const body = await readJsonBody(req) as Partial<ProjectItem>;
      let updated = false;
      store.updateConfig((cfg) => {
        const tenant = cfg.tenants.find((t) => t.id === auth.ctx.tenantId);
        cfg.projects = cfg.projects.map((p) => {
          if (p.id !== projectId) return p;
          updated = true;
          const nextMonthly =
            typeof body.monthlyBudgetUsd === 'number'
              ? Math.min(
                  Math.max(1, body.monthlyBudgetUsd),
                  tenant?.securityPolicy.maxMonthlyBudgetUsd ?? body.monthlyBudgetUsd
                )
              : p.monthlyBudgetUsd;
          return {
            ...p,
            ...body,
            monthlyBudgetUsd: nextMonthly,
          };
        });
      });
      if (!updated) return sendJson(res, 404, { error: `Unknown project: ${projectId}` });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'POST' && pathname === '/api/tasks') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'tasks:write',
        requiredScope: 'projects:write',
        targetLabel: '/api/tasks',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const current = store.getHydratedState(auth.ctx.tenantId);
      const { nextState, task, createdApproval } = createTaskInState(
        { ...current, activeTenantId: auth.ctx.tenantId },
        {
          projectId: String(body.projectId || current.activeProjectId),
          title: String(body.title || ''),
          description: String(body.description || ''),
          riskLevel: (body.riskLevel as TaskRiskLevel) || 'medium',
          humanOwner: String(body.humanOwner || auth.ctx.actor),
          runtimeId: String(body.runtimeId || 'rt-claude-local'),
          branchName: typeof body.branchName === 'string' ? body.branchName : undefined,
          actionType: (body.actionType as ApprovalActionType) || 'shell_exec',
        }
      );
      store.updateConfig((cfg) => {
        cfg.tasks = nextState.tasks;
        cfg.approvals = nextState.approvals;
      });
      if (createdApproval) {
        store.recordSecurityAudit({
          id: `aud-${Date.now().toString(36)}`,
          timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          tenantId: task.tenantId,
          actor: auth.ctx.actor,
          actorRole: auth.ctx.actorRole,
          action: 'approval:requested',
          target: createdApproval.title,
          sourceIp: auth.ctx.sourceIp,
          outcome: 'allow',
          detail: '高风险任务已自动挂起并生成 HITL 人工审批请求。',
        });
      }
      return sendJson(res, 200, {
        ok: true,
        task,
        createdApproval,
        state: hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId),
      });
    }

    const taskCommentMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/comments$/);
    if (taskCommentMatch && req.method === 'POST') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'tasks:write',
        requiredScope: 'projects:write',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const taskId = taskCommentMatch[1];
      const body = await readJsonBody(req);
      const current = store.getHydratedState(auth.ctx.tenantId);
      const nextState = addTaskCommentInState(current, taskId, {
        author: String(body.author || auth.ctx.actor),
        authorKind: body.authorKind === 'ai' ? 'ai' : body.authorKind === 'system' ? 'system' : 'human',
        roleLabel: String(body.roleLabel || auth.ctx.role),
        content: String(body.content || ''),
      });
      store.updateConfig((cfg) => {
        cfg.tasks = nextState.tasks;
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const taskPatchMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
    if (taskPatchMatch && req.method === 'PATCH') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'tasks:write',
        requiredScope: 'projects:write',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const taskId = taskPatchMatch[1];
      const body = await readJsonBody(req);
      const current = store.getHydratedState(auth.ctx.tenantId);
      let nextTasks = current.tasks;
      if (typeof body.status === 'string') {
        nextTasks = moveTaskStatusInState(
          current,
          taskId,
          body.status as TaskStatus,
          auth.ctx.actor
        ).tasks;
      }
      if (typeof body.runtimeId === 'string' || typeof body.humanOwner === 'string') {
        nextTasks = nextTasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                ...(typeof body.runtimeId === 'string' ? { runtimeId: body.runtimeId } : {}),
                ...(typeof body.humanOwner === 'string'
                  ? { humanOwner: body.humanOwner }
                  : {}),
              }
            : t
        );
      }
      store.updateConfig((cfg) => {
        cfg.tasks = nextTasks;
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const approvalDecideMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/decide$/);
    if (approvalDecideMatch && req.method === 'POST') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'approvals:decide',
        requiredScope: 'approvals:decide',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const approvalId = approvalDecideMatch[1];
      const body = await readJsonBody(req);
      const decision = body.decision as 'approve' | 'reject' | 'takeover';
      if (!['approve', 'reject', 'takeover'].includes(decision)) {
        return sendJson(res, 400, { error: 'Invalid decision (approve|reject|takeover)' });
      }
      const current = store.getHydratedState(auth.ctx.tenantId);
      const existing = current.approvals.find((a) => a.id === approvalId);
      if (!existing) {
        return sendJson(res, 404, { error: `Unknown approval: ${approvalId}` });
      }
      const { nextState, auditEvent } = decideApprovalInState(
        current,
        approvalId,
        decision,
        auth.ctx.actor,
        typeof body.note === 'string' ? body.note : undefined,
        auth.ctx.sourceIp
      );
      store.updateConfig((cfg) => {
        cfg.approvals = nextState.approvals;
        cfg.tasks = nextState.tasks;
      });
      if (auditEvent) {
        store.recordSecurityAudit({
          ...auditEvent,
          actorRole: auth.ctx.actorRole,
        });
      }
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    // ------------------------------------------------------------------
    // Multi-Runtime Mesh CRUD & Real Probe
    // ------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/runtimes') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        requiredScope: 'runtimes:manage',
        targetLabel: '/api/runtimes',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const newRuntime: RuntimeNode = {
        id: `rt-${Date.now().toString(36)}`,
        tenantId: auth.ctx.tenantId,
        name: String(body.name || 'Custom Runtime Node').trim(),
        kind: (body.kind as RuntimeKind) || 'acp',
        endpoint: String(body.endpoint || 'http://127.0.0.1:7340/acp').trim(),
        protocol: (body.protocol as RuntimeNode['protocol']) || 'acp',
        defaultModel: String(body.defaultModel || 'group/coding-intent'),
        status: 'online',
        latencyMs: 18,
        activeSlots: 0,
        maxSlots: Math.max(1, Number(body.maxSlots) || 4),
        workdir: typeof body.workdir === 'string' ? body.workdir : undefined,
        capabilities: Array.isArray(body.capabilities)
          ? body.capabilities.map(String)
          : ['ACP v1', 'Remote Tasks'],
        lastHeartbeat: '刚刚',
        isolation:
          body.kind === 'docker-sandbox'
            ? 'container'
            : body.kind === 'remote-node'
              ? 'remote-vm'
              : body.kind === 'local-cli'
                ? 'worktree'
                : 'host',
      };
      store.updateConfig((cfg) => {
        cfg.runtimes = [newRuntime, ...cfg.runtimes];
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const rtProbeMatch = pathname.match(/^\/api\/runtimes\/([^/]+)\/probe$/);
    if (rtProbeMatch && req.method === 'POST') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        requiredScope: 'runtimes:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const runtimeId = rtProbeMatch[1];
      const cfg = store.getConfig();
      const rt = cfg.runtimes.find((r) => r.id === runtimeId);
      if (!rt) return sendJson(res, 404, { error: `Unknown runtime: ${runtimeId}` });

      let nextStatus: RuntimeStatus = 'online';
      let latencyMs = rt.latencyMs;
      let message = `${rt.name} 本地运行时在线`;
      const started = Date.now();

      if (rt.endpoint.startsWith('http://') || rt.endpoint.startsWith('https://')) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);
        try {
          const livePort =
            (server.address() as { port?: number } | null)?.port ?? port;
          const probeTarget =
            rt.endpoint.includes('127.0.0.1:3425')
              ? `http://127.0.0.1:${livePort}/api/health`
              : rt.endpoint;
          const resp = await fetch(probeTarget, { method: 'GET', signal: ctrl.signal });
          clearTimeout(timer);
          latencyMs = Math.max(1, Date.now() - started);
          if (resp.ok || resp.status < 500) {
            nextStatus = 'online';
            message = `${rt.name} 探活成功（HTTP ${resp.status} · ${latencyMs}ms）`;
          } else {
            nextStatus = 'degraded';
            message = `${rt.name} 返回 HTTP ${resp.status}（${latencyMs}ms）`;
          }
        } catch {
          clearTimeout(timer);
          latencyMs = Date.now() - started;
          nextStatus = 'degraded';
          message = `${rt.name} 端点暂未响应 (${rt.endpoint})`;
        }
      } else {
        latencyMs = 8;
        nextStatus = rt.status === 'offline' ? 'online' : rt.status;
        message = `${rt.name} 控制面心跳已刷新 (${rt.protocol})`;
      }

      store.updateConfig((c) => {
        c.runtimes = c.runtimes.map((r) =>
          r.id === runtimeId
            ? { ...r, status: nextStatus, latencyMs, lastHeartbeat: '刚刚' }
            : r
        );
      });
      return sendJson(res, 200, {
        ok: nextStatus === 'online' || nextStatus === 'busy',
        status: nextStatus,
        latencyMs,
        message,
        state: hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId),
      });
    }

    const rtPatchMatch = pathname.match(/^\/api\/runtimes\/([^/]+)$/);
    if (rtPatchMatch && req.method === 'PATCH') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        requiredScope: 'runtimes:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const runtimeId = rtPatchMatch[1];
      const body = await readJsonBody(req) as Partial<RuntimeNode>;
      store.updateConfig((cfg) => {
        cfg.runtimes = cfg.runtimes.map((r) =>
          r.id === runtimeId ? { ...r, ...body } : r
        );
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    // ------------------------------------------------------------------
    // Existing Control Plane Endpoints (Now RBAC & Policy Enforced)
    // ------------------------------------------------------------------
    if (req.method === 'POST' && pathname === '/api/agents/scan') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        requiredScope: 'runtimes:manage',
        targetLabel: '/api/agents/scan',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const state = store.getHydratedState(auth.ctx.tenantId);
      const scanned = scanInstalledAgents(state.agents, userHome);
      store.updateConfig((cfg) => {
        cfg.agents = scanned;
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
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

      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        requiredScope: 'runtimes:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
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
          state: hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId),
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
          state: hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId),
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
        return sendJson(
          res,
          200,
          hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
        );
      }
    }

    if (req.method === 'POST' && pathname === '/api/profiles') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        targetLabel: '/api/profiles',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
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
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const profApplyMatch = pathname.match(/^\/api\/profiles\/([^/]+)\/apply$/);
    if (profApplyMatch && req.method === 'POST') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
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
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'POST' && pathname === '/api/providers') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'providers:manage',
        targetLabel: '/api/providers',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const provider = body.provider as ProviderItem | undefined;
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey : undefined;
      if (!provider || !provider.id) {
        return sendJson(res, 400, { error: 'Missing provider payload' });
      }
      store.upsertProvider(provider, apiKey, auth.ctx.tenantId);
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const provTestMatch = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
    if (provTestMatch && req.method === 'POST') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'providers:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const providerId = provTestMatch[1];
      const cfg = store.getConfig();
      const prov = cfg.providers.find((p) => p.id === providerId);
      if (!prov) return sendJson(res, 404, { error: `Unknown provider: ${providerId}` });

      const apiKey = store.pickProviderKey(prov.id, auth.ctx.tenantId);
      if (prov.kind !== 'local' && !apiKey) {
        return sendJson(res, 200, {
          ok: false,
          latencyMs: 0,
          message: `未检测到租户 ${auth.ctx.tenantId} 下 ${prov.name} 的 API Key，请先填写密钥后再测试连通性。`,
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
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'providers:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const providerId = provPatchMatch[1];
      const body = await readJsonBody(req);
      if (typeof body.health === 'string') {
        router.setManualProviderHealth(providerId, body.health as ProviderHealth);
      }
      store.updateProvider(
        providerId,
        body as Partial<ProviderItem> & { apiKey?: string },
        auth.ctx.tenantId
      );
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    const groupPatchMatch = pathname.match(/^\/api\/groups\/([^/]+)$/);
    if (groupPatchMatch && req.method === 'PATCH') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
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
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'PATCH' && pathname === '/api/masking') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'security:manage',
        targetLabel: '/api/masking',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      const cfgNow = store.getConfig();
      const targetTenant = cfgNow.tenants.find((t) => t.id === auth.ctx.tenantId);

      if (
        body.maskingEnabled === false &&
        targetTenant?.securityPolicy.enforcePrivacyMasking
      ) {
        store.recordSecurityAudit({
          id: `aud-${Date.now().toString(36)}`,
          timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
          tenantId: auth.ctx.tenantId,
          actor: auth.ctx.actor,
          actorRole: auth.ctx.actorRole,
          action: 'masking_lock:blocked',
          target: targetTenant.name,
          sourceIp: auth.ctx.sourceIp,
          outcome: 'deny',
          detail: '合规租户强制启用隐私脱敏基线，拒绝关闭全局脱敏引擎。',
        });
        return sendJson(res, 403, {
          error: 'pica_tenant_policy_locked',
          message: `租户「${targetTenant.name}」已开启强制隐私脱敏锁定，禁止关闭脱敏开关。`,
        });
      }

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
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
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
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        targetLabel: pathname,
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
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
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'PATCH' && pathname === '/api/library') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        targetLabel: '/api/library',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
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
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'POST' && pathname === '/api/library/sync') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'runtimes:manage',
        targetLabel: '/api/library/sync',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const state = hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId);
      const report = syncLibraryToDisk(state, userHome);
      return sendJson(res, 200, { ok: true, ...report });
    }

    if (req.method === 'PATCH' && pathname === '/api/settings') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'workspace:read',
        targetLabel: '/api/settings',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
      const body = await readJsonBody(req);
      store.updateConfig((cfg) => {
        if (body.theme === 'light' || body.theme === 'dark') cfg.theme = body.theme;
        if (body.currency === 'CNY' || body.currency === 'USD')
          cfg.currency = body.currency;
        if (typeof body.lanShareEnabled === 'boolean') {
          cfg.lanShareEnabled = body.lanShareEnabled;
          cfg.remoteAccess = {
            ...cfg.remoteAccess,
            mode: body.lanShareEnabled
              ? cfg.remoteAccess.mode === 'local-only'
                ? 'lan-cidr'
                : cfg.remoteAccess.mode
              : 'local-only',
          };
        }
        if (
          typeof body.activeProjectId === 'string' &&
          cfg.projects.some((p) => p.id === body.activeProjectId)
        ) {
          cfg.activeProjectId = body.activeProjectId;
        }
      });
      return sendJson(
        res,
        200,
        hydrateWithRuntimeHealth(store, router, userHome, auth.ctx.tenantId)
      );
    }

    if (req.method === 'POST' && pathname === '/api/reset') {
      const auth = authenticateAndAuthorize(req, store, {
        requiredPermission: 'security:manage',
        targetLabel: '/api/reset',
      });
      if (!auth.ok) {
        return sendJson(res, auth.status, { error: auth.message, type: auth.errorType });
      }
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
