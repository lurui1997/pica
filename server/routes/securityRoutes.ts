import { runPrivacyMasking } from '../../src/engine/masking';
import type {
  MaskAction,
  RemoteAccessConfig,
  ScopedAccessToken,
  TenantItem,
  TenantRole,
  TenantSecurityPolicy,
  TokenScope,
} from '../../src/types/pica';
import type { MicroRouter } from '../httpRouter';
import { issueScopedTokenMaterial, recordAudit } from '../security';
import { parseDaysValid, parseOptionalBudget } from '../budgets';
import { PICA_VERSION } from '../version';
import type { RouteDeps } from './gatewayRoutes';

const VALID_ROLES: readonly TenantRole[] = [
  'owner',
  'admin',
  'maintainer',
  'developer',
  'viewer',
];

const VALID_TOKEN_SCOPES: readonly TokenScope[] = [
  'gateway:invoke',
  'projects:read',
  'projects:write',
  'approvals:decide',
  'runtimes:manage',
  'admin',
];

export function registerSecurityRoutes(app: MicroRouter, deps: RouteDeps): void {
  const { store, hydrate } = deps;

  app.get('/api/health', (ctx) => {
    const state = hydrate();
    ctx.send(200, {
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
  });

  app.get(
    '/api/state',
    (ctx) => {
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'workspace:read' }
  );

  app.get(
    '/api/audit',
    (ctx) => {
      const state = hydrate(ctx.sec!.tenantId);
      const filterTenant = ctx.url.searchParams.get('tenant');
      const events = state.securityAudit.filter(
        (ev) => !filterTenant || ev.tenantId === filterTenant
      );
      ctx.send(200, { events });
    },
    { requiredPermission: 'workspace:read' }
  );

  app.post(
    '/api/tenants/switch',
    async (ctx) => {
      if (ctx.sec!.token) {
        ctx.send(403, {
          error: 'Scoped tokens cannot switch global active tenant or role.',
        });
        return;
      }
      const body = await ctx.jsonBody();
      const nextTenantId =
        typeof body.tenantId === 'string' ? body.tenantId.trim() : undefined;
      const nextRole =
        typeof body.role === 'string' ? (body.role.trim() as TenantRole) : undefined;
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
        if (nextRole && VALID_ROLES.includes(nextRole)) {
          cfg.activeRole = nextRole;
        }
      });
      ctx.send(200, hydrate());
    },
    { requiredPermission: 'workspace:read' }
  );

  app.post(
    '/api/tenants',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const name = String(body.name || '新组织租户').trim();
      const slug =
        String(body.slug || name)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '') || `tenant-${Date.now().toString(36)}`;
      const tier = body.tier === 'regulated' ? 'regulated' : 'standard';
      const id = `tenant-${slug}-${Date.now().toString(36).slice(-4)}`;
      const monthlyBudgetUsd = parseOptionalBudget(body.monthlyBudgetUsd, 500);
      if (monthlyBudgetUsd === null) {
        return ctx.send(400, {
          error: 'monthlyBudgetUsd must be a finite non-negative number',
          type: 'pica_invalid_tenant_request',
        });
      }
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
            name: ctx.sec!.actor,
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
      recordAudit(store, {
        tenantId: newTenant.id,
        actor: ctx.sec!.actor,
        actorRole: ctx.sec!.actorRole,
        action: 'tenant:created',
        target: newTenant.name,
        sourceIp: ctx.sec!.sourceIp,
        outcome: 'allow',
        detail: `创建租户（级别 ${newTenant.tier}，独立密钥隔离=${newTenant.securityPolicy.isolateProviderSecrets}）`,
      });
      ctx.send(200, hydrate());
    },
    { requiredPermission: 'security:manage', requiredScope: 'admin' }
  );

  app.patch(
    '/api/tenants/:id',
    async (ctx) => {
      const tenantId = ctx.params.id;
      const body = await ctx.jsonBody();
      let monthlyBudgetUsd = 0;
      if (body.monthlyBudgetUsd !== undefined && body.monthlyBudgetUsd !== null) {
        const parsedBudget = parseOptionalBudget(body.monthlyBudgetUsd, 0);
        if (parsedBudget === null) {
          return ctx.send(400, {
            error: 'monthlyBudgetUsd must be a finite non-negative number',
            type: 'pica_invalid_tenant_request',
          });
        }
        monthlyBudgetUsd = parsedBudget;
      }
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
            ...(body.monthlyBudgetUsd !== undefined && body.monthlyBudgetUsd !== null ? { monthlyBudgetUsd } : {}),
            ...(typeof body.description === 'string'
              ? { description: body.description }
              : {}),
            securityPolicy: nextPolicy,
          };
        });
      });
      if (!found) return ctx.send(404, { error: `Unknown tenant: ${tenantId}` });
      recordAudit(store, {
        tenantId,
        actor: ctx.sec!.actor,
        actorRole: ctx.sec!.actorRole,
        action: 'tenant_policy:updated',
        target: tenantId,
        sourceIp: ctx.sec!.sourceIp,
        outcome: 'allow',
        detail: '更新租户安全基线策略或月度预算限额。',
      });
      ctx.send(200, hydrate());
    },
    { requiredPermission: 'security:manage', requiredScope: 'admin' }
  );

  app.patch(
    '/api/remote',
    async (ctx) => {
      const body = (await ctx.jsonBody()) as Partial<RemoteAccessConfig>;
      const modes = ['local-only', 'lan-cidr', 'tailscale', 'cloudflare-tunnel', 'ssh-reverse'];
      if (body.mode !== undefined && !modes.includes(body.mode)) {
        return ctx.send(400, { error: 'mode must be a supported remote exposure mode' });
      }
      for (const field of ['requireBearerForRemote', 'tlsTerminatedByProxy'] as const) {
        if (body[field] !== undefined && typeof body[field] !== 'boolean') {
          return ctx.send(400, { error: `${field} must be a boolean` });
        }
      }
      if (
        body.rateLimitRpm !== undefined &&
        (typeof body.rateLimitRpm !== 'number' || !Number.isFinite(body.rateLimitRpm) || body.rateLimitRpm < 0)
      ) {
        return ctx.send(400, { error: 'rateLimitRpm must be a finite non-negative number' });
      }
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
      const ra = store.getConfig().remoteAccess;
      recordAudit(store, {
        tenantId: ctx.sec!.tenantId,
        actor: ctx.sec!.actor,
        actorRole: ctx.sec!.actorRole,
        action: 'remote_access:updated',
        target: ra.mode,
        sourceIp: ctx.sec!.sourceIp,
        outcome: 'allow',
        detail: `远程暴露模式调整为 ${ra.mode}，CIDR 白名单 ${ra.allowedCidrs.length} 条。`,
      });
      ctx.send(200, hydrate());
    },
    { requiredPermission: 'remote:manage', requiredScope: 'admin' }
  );

  app.post(
    '/api/tokens',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const { plainToken, prefix, tokenHash } = issueScopedTokenMaterial();
      const id = `tok-${Date.now().toString(36)}`;
      const targetTenantId =
        typeof body.tenantId === 'string' && body.tenantId.trim()
          ? body.tenantId.trim()
          : ctx.sec!.tenantId;
      const roleRaw =
        typeof body.role === 'string' ? (body.role as TenantRole) : 'developer';
      const scopes =
        Array.isArray(body.scopes) && body.scopes.length > 0
          ? (body.scopes as TokenScope[])
          : (['gateway:invoke', 'projects:read'] as TokenScope[]);
      const daysValid = parseDaysValid(body.daysValid);
      if (daysValid === null) {
        return ctx.send(400, {
          error: 'daysValid must be a whole number of days between 1 and 3650',
          type: 'pica_invalid_token_request',
        });
      }
      const dailyBudgetUsd = parseOptionalBudget(body.dailyBudgetUsd, 15);
      if (dailyBudgetUsd === null) {
        return ctx.send(400, {
          error: 'dailyBudgetUsd must be a finite non-negative number',
          type: 'pica_invalid_token_request',
        });
      }
      const expDate = new Date(Date.now() + daysValid * 86_400_000)
        .toISOString()
        .slice(0, 10);

      const tokenCfg = store.getConfig();
      if (!tokenCfg.tenants.some((t) => t.id === targetTenantId)) {
        return ctx.send(400, {
          error: `Unknown tenant: ${targetTenantId}`,
          type: 'pica_invalid_token_request',
        });
      }
      if (!VALID_ROLES.includes(roleRaw)) {
        return ctx.send(400, {
          error: `Unknown role: ${roleRaw}. Expected one of ${VALID_ROLES.join(', ')}`,
          type: 'pica_invalid_token_request',
        });
      }
      const unknownScopes = scopes.filter((scope) => !VALID_TOKEN_SCOPES.includes(scope));
      if (unknownScopes.length > 0) {
        return ctx.send(400, {
          error: `Unknown scope: ${unknownScopes.join(', ')}. Expected one of ${VALID_TOKEN_SCOPES.join(', ')}`,
          type: 'pica_invalid_token_request',
        });
      }
      const requestedProjectId =
        typeof body.projectId === 'string' && body.projectId.trim()
          ? body.projectId.trim()
          : undefined;
      if (requestedProjectId) {
        const project = tokenCfg.projects.find((p) => p.id === requestedProjectId);
        if (!project || project.tenantId !== targetTenantId) {
          return ctx.send(400, {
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
        projectId: requestedProjectId,
        role: roleRaw,
        scopes,
        createdBy: ctx.sec!.actor,
        createdAt: new Date().toISOString().slice(0, 10),
        expiresAt: expDate,
        dailyBudgetUsd,
        spendTodayUsd: 0,
        revoked: false,
      };

      store.saveScopedTokenHash(newToken.id, tokenHash);
      store.updateConfig((cfg) => {
        cfg.scopedTokens = [newToken, ...cfg.scopedTokens];
      });
      recordAudit(store, {
        tenantId: targetTenantId,
        actor: ctx.sec!.actor,
        actorRole: ctx.sec!.actorRole,
        action: 'token:issued',
        target: `${newToken.name} (${newToken.prefix})`,
        sourceIp: ctx.sec!.sourceIp,
        outcome: 'allow',
        detail: `签发令牌，角色=${newToken.role}，作用域=${newToken.scopes.join(',')}`,
      });

      ctx.send(200, {
        ok: true,
        token: newToken,
        plainToken,
        state: hydrate(ctx.sec!.tenantId),
      });
    },
    { requiredPermission: 'remote:manage', requiredScope: 'admin' }
  );

  app.delete(
    '/api/tokens/:id',
    (ctx) => {
      const tokenId = ctx.params.id;
      let targetTok: ScopedAccessToken | undefined;
      store.updateConfig((cfg) => {
        cfg.scopedTokens = cfg.scopedTokens.map((t) => {
          if (t.id !== tokenId) return t;
          targetTok = { ...t, revoked: true };
          return targetTok;
        });
      });
      if (!targetTok) return ctx.send(404, { error: `Unknown token: ${tokenId}` });
      recordAudit(store, {
        tenantId: targetTok.tenantId,
        actor: ctx.sec!.actor,
        actorRole: ctx.sec!.actorRole,
        action: 'token:revoked',
        target: `${targetTok.name} (${targetTok.prefix})`,
        sourceIp: ctx.sec!.sourceIp,
        outcome: 'allow',
        detail: '立即吊销作用域令牌，后续请求将被返回 HTTP 401。',
      });
      ctx.send(200, {
        ok: true,
        state: hydrate(ctx.sec!.tenantId),
      });
    },
    { requiredPermission: 'remote:manage', requiredScope: 'admin' }
  );

  app.patch(
    '/api/masking',
    async (ctx) => {
      const body = await ctx.jsonBody();
      const targetTenant = store
        .getConfig()
        .tenants.find((t) => t.id === ctx.sec!.tenantId);

      if (
        body.maskingEnabled === false &&
        targetTenant?.securityPolicy.enforcePrivacyMasking
      ) {
        recordAudit(store, {
          tenantId: ctx.sec!.tenantId,
          actor: ctx.sec!.actor,
          actorRole: ctx.sec!.actorRole,
          action: 'masking_lock:blocked',
          target: targetTenant.name,
          sourceIp: ctx.sec!.sourceIp,
          outcome: 'deny',
          detail: '合规租户强制启用隐私脱敏基线，拒绝关闭全局脱敏引擎。',
        });
        ctx.send(403, {
          error: 'pica_tenant_policy_locked',
          message: `租户「${targetTenant.name}」已开启强制隐私脱敏锁定，禁止关闭脱敏开关。`,
        });
        return;
      }

      for (const field of ['maskingEnabled', 'localNerEnabled']) {
        if (body[field] !== undefined && typeof body[field] !== 'boolean') {
          return ctx.send(400, { error: `${field} must be a boolean` });
        }
      }
      for (const field of ['customMaskWords', 'neverMaskList']) {
        const value = body[field];
        if (value !== undefined && (!Array.isArray(value) || !value.every((item: unknown) => typeof item === 'string'))) {
          return ctx.send(400, { error: `${field} must be an array of strings` });
        }
      }
      if (body.rulePatch !== undefined && body.rulePatch !== null) {
        const rp = body.rulePatch as { enabled?: unknown; action?: unknown };
        if (typeof rp !== 'object' || Array.isArray(rp)) {
          return ctx.send(400, { error: 'rulePatch must be an object' });
        }
        if (rp.enabled !== undefined && typeof rp.enabled !== 'boolean') {
          return ctx.send(400, { error: 'rulePatch.enabled must be a boolean' });
        }
        if (rp.action !== undefined && !['mask', 'warn', 'block'].includes(rp.action as string)) {
          return ctx.send(400, { error: 'rulePatch.action must be mask, warn, or block' });
        }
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
        if (body.rulePatch && typeof body.rulePatch === 'object') {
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
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'security:manage' }
  );

  app.post('/api/masking/test', async (ctx) => {
    const body = await ctx.jsonBody();
    const text = String(body.text || '');
    const cfg = store.getConfig();
    ctx.send(
      200,
      runPrivacyMasking(
        text,
        cfg.maskRules,
        cfg.customMaskWords,
        cfg.neverMaskList,
        cfg.maskingEnabled
      )
    );
  });

  app.patch(
    '/api/settings',
    async (ctx) => {
      const body = await ctx.jsonBody();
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
      ctx.send(200, hydrate(ctx.sec!.tenantId));
    },
    { requiredPermission: 'workspace:read' }
  );

  app.post(
    '/api/reset',
    (ctx) => {
      store.resetAll();
      ctx.send(200, hydrate());
    },
    { requiredPermission: 'security:manage' }
  );
}
