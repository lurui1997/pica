import crypto from 'node:crypto';
import type http from 'node:http';
import {
  hasPermission,
  isIpAllowed,
  isLoopbackIp,
  normalizeIp,
  tokenHasScope,
} from '../src/engine/rbac';
import type {
  RbacPermission,
  RemoteAccessConfig,
  ScopedAccessToken,
  SecurityAuditEvent,
  TenantRole,
  TokenScope,
} from '../src/types/pica';
import type { PicaLocalStore } from './storage';

export interface RequestSecurityContext {
  tenantId: string;
  projectId?: string;
  role: TenantRole;
  actor: string;
  actorRole: TenantRole | 'token';
  sourceIp: string;
  isLoopback: boolean;
  token?: ScopedAccessToken;
}

export type AuthCheckResult =
  | { ok: true; ctx: RequestSecurityContext }
  | {
      ok: false;
      status: 401 | 403 | 429;
      errorType: string;
      message: string;
      retryAfterSec?: number;
    };

const rateBuckets = new Map<string, number[]>();

export function checkSlidingWindowRateLimit(
  bucketKey: string,
  limitRpm: number,
  nowMs = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  if (!Number.isFinite(limitRpm) || limitRpm <= 0) {
    return { allowed: true, retryAfterSec: 0 };
  }
  const windowStart = nowMs - 60_000;
  const recent = (rateBuckets.get(bucketKey) ?? []).filter((ts) => ts > windowStart);
  if (recent.length >= limitRpm) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - nowMs) / 1000));
    rateBuckets.set(bucketKey, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(nowMs);
  rateBuckets.set(bucketKey, recent);
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimiter(): void {
  rateBuckets.clear();
}

export function recordAudit(
  store: PicaLocalStore,
  params: {
    tenantId: string;
    actor: string;
    actorRole: TenantRole | 'token';
    action: string;
    target: string;
    sourceIp: string;
    outcome: 'allow' | 'deny';
    detail: string;
  }
): void {
  const ev: SecurityAuditEvent = {
    id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    ...params,
  };
  store.recordSecurityAudit(ev);
}

export function hashScopedToken(plainToken: string): string {
  return crypto.createHash('sha256').update(plainToken.trim(), 'utf8').digest('hex');
}

export function verifyTokenHash(plainToken: string, expectedHash: string): boolean {
  const actual = hashScopedToken(plainToken);
  if (actual.length !== expectedHash.length) return false;
  try {
    return crypto.timingSafeEqual(
      Buffer.from(actual, 'hex'),
      Buffer.from(expectedHash, 'hex')
    );
  } catch {
    return false;
  }
}

export function issueScopedTokenMaterial(): {
  plainToken: string;
  prefix: string;
  tokenHash: string;
} {
  const secretHex = crypto.randomBytes(24).toString('hex');
  const plainToken = `pica_tok_${secretHex}`;
  const prefix = `${plainToken.slice(0, 15)}…`;
  return {
    plainToken,
    prefix,
    tokenHash: hashScopedToken(plainToken),
  };
}

export function extractClientIp(
  req: http.IncomingMessage,
  remoteAccess: RemoteAccessConfig
): string {
  const socketIp = normalizeIp(req.socket?.remoteAddress);
  const socketIsLoopback = isLoopbackIp(socketIp);

  // Only trust X-Forwarded-For when tlsTerminatedByProxy is enabled AND the physical hop is loopback
  if (remoteAccess.tlsTerminatedByProxy && socketIsLoopback) {
    const xff = req.headers['x-forwarded-for'];
    const rawFirst = Array.isArray(xff) ? xff[0] : xff?.split(',')[0];
    if (rawFirst && rawFirst.trim()) {
      return normalizeIp(rawFirst);
    }
  }
  return socketIp;
}

function extractPresentedScopedToken(req: http.IncomingMessage): string | null {
  const direct = req.headers['x-pica-token'];
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const auth = req.headers['authorization'];
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const candidate = auth.slice(7).trim();
    if (candidate.startsWith('pica_tok_')) return candidate;
  }
  const apiKeyHeader = req.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().startsWith('pica_tok_')) {
    return apiKeyHeader.trim();
  }
  return null;
}

const VALID_ROLES: TenantRole[] = [
  'owner',
  'admin',
  'maintainer',
  'developer',
  'viewer',
];

function parseRoleHeader(raw: unknown): TenantRole | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase() as TenantRole;
  return VALID_ROLES.includes(clean) ? clean : null;
}

function logDenyAudit(
  store: PicaLocalStore,
  params: {
    tenantId: string;
    actor: string;
    actorRole: TenantRole | 'token';
    action: string;
    target: string;
    sourceIp: string;
    detail: string;
  }
): void {
  const ev: SecurityAuditEvent = {
    id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    tenantId: params.tenantId,
    actor: params.actor,
    actorRole: params.actorRole,
    action: params.action,
    target: params.target,
    sourceIp: params.sourceIp,
    outcome: 'deny',
    detail: params.detail,
  };
  store.recordSecurityAudit(ev);
}

const CONTROL_PLANE_WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function singleHeader(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

/** Host must be a loopback name. Blocks DNS rebinding onto 127.0.0.1. */
export function isLoopbackHostHeader(hostHeader: string | string[] | undefined): boolean {
  const raw = singleHeader(hostHeader)?.trim().toLowerCase();
  if (!raw || /[\s/\\@]/.test(raw)) return false;
  let url: URL;
  try {
    url = new URL(`http://${raw}`);
  } catch {
    return false;
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return false;
  const hostname = url.hostname;
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

export function isJsonContentType(value: string | string[] | undefined): boolean {
  const raw = singleHeader(value);
  if (!raw) return false;
  const media = raw.split(';')[0]?.trim().toLowerCase();
  return media === 'application/json';
}

/**
 * Browser control-plane calls may come from the gateway origin or the Vite dev
 * origin (localhost / 127.0.0.1, any port). CLI and curl omit Origin.
 * A non-loopback same-origin console (Tailscale / tunnel) is allowed only when
 * the page origin host matches the request Host — DNS rebinding stays blocked
 * because loopback sockets must already present a loopback Host.
 */
export function isAllowedControlPlaneOrigin(
  origin: string | undefined,
  hostHeader: string | string[] | undefined,
  loopbackSocket: boolean
): boolean {
  if (!origin) return true;
  if (origin === 'null') return false;
  let originHost = '';
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    originHost = url.hostname;
  } catch {
    return false;
  }
  if (originHost === 'localhost' || originHost === '127.0.0.1' || originHost === '::1') {
    return true;
  }
  if (loopbackSocket) return false;
  const rawHost = singleHeader(hostHeader)?.trim();
  if (!rawHost) return false;
  try {
    return new URL(`http://${rawHost}`).hostname === originHost;
  } catch {
    return false;
  }
}

export interface ControlPlaneDenial {
  status: 403 | 415;
  errorType: string;
  message: string;
}

export function denyControlPlaneRequest(req: http.IncomingMessage): ControlPlaneDenial | null {
  const socketIp = normalizeIp(req.socket?.remoteAddress);
  const loopback = isLoopbackIp(socketIp);
  if (loopback && !isLoopbackHostHeader(req.headers.host)) {
    return {
      status: 403,
      errorType: 'pica_host_rejected',
      message: '控制面仅接受 127.0.0.1 / localhost 的 Host，已拒绝疑似 DNS 重绑定请求。',
    };
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  if (!isAllowedControlPlaneOrigin(origin, req.headers.host, loopback)) {
    return {
      status: 403,
      errorType: 'pica_origin_rejected',
      message: '控制面拒绝跨站 Origin。请从本机控制台或 CLI 访问。',
    };
  }
  const method = (req.method || 'GET').toUpperCase();
  if (CONTROL_PLANE_WRITE_METHODS.has(method) && !isJsonContentType(req.headers['content-type'])) {
    return {
      status: 415,
      errorType: 'pica_content_type_rejected',
      message: '控制面写操作仅接受 Content-Type: application/json。',
    };
  }
  return null;
}

export function authenticateAndAuthorize(
  req: http.IncomingMessage,
  store: PicaLocalStore,
  opts: {
    requiredPermission?: RbacPermission;
    requiredScope?: TokenScope;
    targetLabel?: string;
  } = {}
): AuthCheckResult {
  const cfg = store.getConfig();
  const sourceIp = extractClientIp(req, cfg.remoteAccess);
  const loopback = isLoopbackIp(sourceIp);
  const requestedTenantHeader =
    typeof req.headers['x-pica-tenant'] === 'string' && req.headers['x-pica-tenant'].trim()
      ? req.headers['x-pica-tenant'].trim()
      : undefined;
  const requestedProjectHeader =
    typeof req.headers['x-pica-project'] === 'string' &&
    req.headers['x-pica-project'].trim()
      ? req.headers['x-pica-project'].trim()
      : undefined;
  const target = opts.targetLabel || req.url || '/';

  // 1. Resolve token if presented (Bearer pica_tok_... / x-pica-token)
  const presentedToken = extractPresentedScopedToken(req);
  if (presentedToken) {
    const matched = store.findScopedTokenByPlain(presentedToken);
    if (!matched) {
      logDenyAudit(store, {
        tenantId: requestedTenantHeader || cfg.activeTenantId,
        actor: 'invalid-token',
        actorRole: 'token',
        action: 'token:invalid',
        target,
        sourceIp,
        detail: '提供的 pica_tok 作用域令牌无效或未找到签名记录。',
      });
      return {
        ok: false,
        status: 401,
        errorType: 'pica_invalid_token',
        message: '无效的 Scoped Access Token，请重新签发或核对令牌。',
      };
    }

    if (matched.revoked) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'token:revoked_use',
        target,
        sourceIp,
        detail: `已吊销令牌 ${matched.name} (${matched.prefix}) 尝试访问。`,
      });
      return {
        ok: false,
        status: 401,
        errorType: 'pica_token_revoked',
        message: `令牌「${matched.name}」已被吊销，禁止继续使用。`,
      };
    }

    const expMs = Date.parse(matched.expiresAt);
    if (Number.isFinite(expMs) && expMs < Date.now() - 86_400_000) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'token:expired',
        target,
        sourceIp,
        detail: `已过期令牌 ${matched.name} (${matched.expiresAt}) 尝试访问。`,
      });
      return {
        ok: false,
        status: 401,
        errorType: 'pica_token_expired',
        message: `令牌「${matched.name}」已于 ${matched.expiresAt} 过期。`,
      };
    }

    if (requestedTenantHeader && requestedTenantHeader !== matched.tenantId) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'tenant:mismatch',
        target,
        sourceIp,
        detail: `令牌仅归属租户 ${matched.tenantId}，禁止越权访问租户 ${requestedTenantHeader}。`,
      });
      return {
        ok: false,
        status: 403,
        errorType: 'pica_tenant_mismatch',
        message: `跨租户越权拒绝：该令牌绑定至 ${matched.tenantId}，无权访问 ${requestedTenantHeader}。`,
      };
    }

    if (
      matched.projectId &&
      requestedProjectHeader &&
      requestedProjectHeader !== matched.projectId
    ) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'project:mismatch',
        target,
        sourceIp,
        detail: `令牌绑定至项目 ${matched.projectId}，拒绝越权访问 ${requestedProjectHeader}。`,
      });
      return {
        ok: false,
        status: 403,
        errorType: 'pica_project_mismatch',
        message: `该令牌仅限项目 ${matched.projectId} 使用。`,
      };
    }

    const tenant = cfg.tenants.find((t) => t.id === matched.tenantId);
    if (!loopback) {
      if (!isIpAllowed(sourceIp, cfg.remoteAccess.allowedCidrs)) {
        logDenyAudit(store, {
          tenantId: matched.tenantId,
          actor: matched.id,
          actorRole: 'token',
          action: 'cidr:blocked',
          target,
          sourceIp,
          detail: `源 IP ${sourceIp} 不在全局远程访问 CIDR 白名单内。`,
        });
        return {
          ok: false,
          status: 403,
          errorType: 'pica_cidr_denied',
          message: `来源 IP (${sourceIp}) 未在全局远程访问 CIDR 白名单中放行。`,
        };
      }
      if (
        tenant?.securityPolicy.allowedCidrs?.length &&
        !isIpAllowed(sourceIp, tenant.securityPolicy.allowedCidrs)
      ) {
        logDenyAudit(store, {
          tenantId: matched.tenantId,
          actor: matched.id,
          actorRole: 'token',
          action: 'tenant_cidr:blocked',
          target,
          sourceIp,
          detail: `源 IP ${sourceIp} 不在租户「${tenant.name}」允许的 CIDR 网段内。`,
        });
        return {
          ok: false,
          status: 403,
          errorType: 'pica_tenant_cidr_denied',
          message: `来源 IP (${sourceIp}) 不在租户安全策略 CIDR 允许范围内。`,
        };
      }
    }

    if (opts.requiredScope && !tokenHasScope(matched.scopes, opts.requiredScope)) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'scope:denied',
        target,
        sourceIp,
        detail: `令牌缺少必需作用域 ${opts.requiredScope}（当前仅持有 ${matched.scopes.join(', ')}）。`,
      });
      return {
        ok: false,
        status: 403,
        errorType: 'pica_scope_denied',
        message: `作用域不足：当前令牌缺少「${opts.requiredScope}」权限。`,
      };
    }

    if (opts.requiredPermission && !hasPermission(matched.role, opts.requiredPermission)) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'rbac:denied',
        target,
        sourceIp,
        detail: `令牌角色 (${matched.role}) 缺少 RBAC 权限 ${opts.requiredPermission}。`,
      });
      return {
        ok: false,
        status: 403,
        errorType: 'pica_rbac_denied',
        message: `RBAC 拒绝：角色 ${matched.role} 无权执行 ${opts.requiredPermission}。`,
      };
    }

    const rl = checkSlidingWindowRateLimit(
      `tok:${matched.id}`,
      cfg.remoteAccess.rateLimitRpm
    );
    if (!rl.allowed) {
      logDenyAudit(store, {
        tenantId: matched.tenantId,
        actor: matched.id,
        actorRole: 'token',
        action: 'rate_limit:blocked',
        target,
        sourceIp,
        detail: `令牌「${matched.name}」触发每分钟请求限速 (${cfg.remoteAccess.rateLimitRpm} RPM)。`,
      });
      return {
        ok: false,
        status: 429,
        errorType: 'pica_rate_limited',
        message: `请求过于频繁，超过 ${cfg.remoteAccess.rateLimitRpm} RPM 限速，请在 ${rl.retryAfterSec}s 后重试。`,
        retryAfterSec: rl.retryAfterSec,
      };
    }

    return {
      ok: true,
      ctx: {
        tenantId: matched.tenantId,
        projectId: matched.projectId || requestedProjectHeader,
        role: matched.role,
        actor: matched.name,
        actorRole: 'token',
        sourceIp,
        isLoopback: loopback,
        token: matched,
      },
    };
  }

  // 2. Non-token requests from non-loopback IP
  const resolvedTenantId = requestedTenantHeader || cfg.activeTenantId;
  const tenant = cfg.tenants.find((t) => t.id === resolvedTenantId);

  if (!loopback) {
    if (!isIpAllowed(sourceIp, cfg.remoteAccess.allowedCidrs)) {
      logDenyAudit(store, {
        tenantId: resolvedTenantId,
        actor: 'remote-anonymous',
        actorRole: 'viewer',
        action: 'cidr:blocked',
        target,
        sourceIp,
        detail: `远程 IP ${sourceIp} 不在 CIDR 白名单内，已被拒绝。`,
      });
      return {
        ok: false,
        status: 403,
        errorType: 'pica_cidr_denied',
        message: `远程来源 IP (${sourceIp}) 不在允许的 CIDR 白名单内。`,
      };
    }

    if (
      tenant?.securityPolicy.allowedCidrs?.length &&
      !isIpAllowed(sourceIp, tenant.securityPolicy.allowedCidrs)
    ) {
      logDenyAudit(store, {
        tenantId: resolvedTenantId,
        actor: 'remote-anonymous',
        actorRole: 'viewer',
        action: 'tenant_cidr:blocked',
        target,
        sourceIp,
        detail: `远程 IP ${sourceIp} 不在租户 CIDR 允许范围内。`,
      });
      return {
        ok: false,
        status: 403,
        errorType: 'pica_tenant_cidr_denied',
        message: `远程来源 IP (${sourceIp}) 不符合租户网段策略。`,
      };
    }

    if (cfg.remoteAccess.requireBearerForRemote) {
      logDenyAudit(store, {
        tenantId: resolvedTenantId,
        actor: 'remote-unauthenticated',
        actorRole: 'viewer',
        action: 'remote_auth:missing',
        target,
        sourceIp,
        detail: '非环回远程请求未携带有效 pica_tok_ Bearer 凭证。',
      });
      return {
        ok: false,
        status: 401,
        errorType: 'pica_remote_auth_required',
        message:
          '远程访问要求在 Authorization: Bearer pica_tok_... 请求头中携带有效的作用域令牌。',
      };
    }
  }

  // 3. Trusted loopback / local operator request
  const role = parseRoleHeader(req.headers['x-pica-role']) || cfg.activeRole || 'owner';
  if (opts.requiredPermission && !hasPermission(role, opts.requiredPermission)) {
    logDenyAudit(store, {
      tenantId: resolvedTenantId,
      actor: `local-${role}`,
      actorRole: role,
      action: 'rbac:denied',
      target,
      sourceIp,
      detail: `当前角色「${role}」缺少权限 ${opts.requiredPermission}，操作已拒绝。`,
    });
    return {
      ok: false,
      status: 403,
      errorType: 'pica_rbac_denied',
      message: `权限不足：当前角色「${role}」无权执行 ${opts.requiredPermission}。`,
    };
  }

  return {
    ok: true,
    ctx: {
      tenantId: resolvedTenantId,
      projectId: requestedProjectHeader || cfg.activeProjectId,
      role,
      actor: role === 'owner' ? 'Lin Chen' : `Local Operator (${role})`,
      actorRole: role,
      sourceIp,
      isLoopback: loopback,
    },
  };
}
