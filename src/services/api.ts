import type { DiffLine } from '../engine/configDiff';
import type { CreateProjectInput, CreateTaskInput } from '../engine/collaboration';
import type {
  MaskAction,
  PicaState,
  ProjectItem,
  ProviderItem,
  ReasoningEffort,
  RemoteAccessConfig,
  RoutingStrategy,
  RuntimeKind,
  RuntimeNode,
  ScopedAccessToken,
  TenantRole,
  TenantSecurityPolicy,
  TokenScope,
} from '../types/pica';

export interface ApiContextHeaders {
  tenantId?: string;
  projectId?: string;
  role?: TenantRole;
}

function buildContextHeaders(ctx?: ApiContextHeaders): Record<string, string> {
  if (!ctx) return {};
  const headers: Record<string, string> = {};
  if (ctx.tenantId) headers['x-pica-tenant'] = ctx.tenantId;
  if (ctx.projectId) headers['x-pica-project'] = ctx.projectId;
  if (ctx.role) headers['x-pica-role'] = ctx.role;
  return headers;
}

async function requestJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
  ctx?: ApiContextHeaders
): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const isWrite = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(isWrite ? { 'Content-Type': 'application/json' } : {}),
      ...buildContextHeaders(ctx),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    let msg = text || res.statusText;
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: string };
      if (parsed.message) msg = parsed.message;
      else if (parsed.error) msg = parsed.error;
    } catch {
      // keep raw text
    }
    throw new Error(`HTTP ${res.status}: ${msg}`);
  }
  return (await res.json()) as T;
}

export const picaApi = {
  health: (baseUrl: string) =>
    requestJson<{ ok: boolean; mode: string; picaHome: string; configuredProviders: string[] }>(
      baseUrl,
      '/api/health'
    ),

  getState: (baseUrl: string, ctx?: ApiContextHeaders) =>
    requestJson<PicaState>(baseUrl, '/api/state', undefined, ctx),

  getTraces: (baseUrl: string, ctx?: ApiContextHeaders) =>
    requestJson<{ traces: unknown[] }>(baseUrl, '/api/traces', undefined, ctx),

  scanAgents: (baseUrl: string, ctx?: ApiContextHeaders) =>
    requestJson<PicaState>(baseUrl, '/api/agents/scan', { method: 'POST' }, ctx),

  setAgentModel: (baseUrl: string, agentId: string, model: string, ctx?: ApiContextHeaders) =>
    requestJson<{ ok: boolean; filePath: string; state: PicaState }>(
      baseUrl,
      `/api/agents/${agentId}/model`,
      { method: 'POST', body: JSON.stringify({ model }) },
      ctx
    ),

  restoreAgent: (baseUrl: string, agentId: string, ctx?: ApiContextHeaders) =>
    requestJson<{ ok: boolean; filePath: string; state: PicaState }>(
      baseUrl,
      `/api/agents/${agentId}/restore`,
      { method: 'POST' },
      ctx
    ),

  setAgentEffort: (
    baseUrl: string,
    agentId: string,
    reasoningEffort: ReasoningEffort,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/agents/${agentId}/effort`,
      { method: 'POST', body: JSON.stringify({ reasoningEffort }) },
      ctx
    ),

  getAgentDiff: (baseUrl: string, agentId: string) =>
    requestJson<{ onDisk: boolean; lines: DiffLine[] }>(
      baseUrl,
      `/api/agents/${agentId}/diff`
    ),

  applyProfile: (baseUrl: string, profileId: string, ctx?: ApiContextHeaders) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/profiles/${profileId}/apply`,
      { method: 'POST' },
      ctx
    ),

  saveProfile: (
    baseUrl: string,
    name: string,
    description: string,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/profiles',
      { method: 'POST', body: JSON.stringify({ name, description }) },
      ctx
    ),

  upsertProvider: (
    baseUrl: string,
    provider: ProviderItem,
    apiKey?: string,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/providers',
      { method: 'POST', body: JSON.stringify({ provider, apiKey }) },
      ctx
    ),

  patchProvider: (
    baseUrl: string,
    providerId: string,
    patch: Partial<ProviderItem> & { apiKey?: string },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/providers/${providerId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  testProvider: (baseUrl: string, providerId: string, ctx?: ApiContextHeaders) =>
    requestJson<{ ok: boolean; status?: number; latencyMs: number; message: string }>(
      baseUrl,
      `/api/providers/${providerId}/test`,
      { method: 'POST' },
      ctx
    ),

  patchGroup: (
    baseUrl: string,
    groupId: string,
    patch: {
      strategy?: RoutingStrategy;
      intentRuleUpdate?: { ruleId: string; targetModel: string };
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/groups/${groupId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  patchMasking: (
    baseUrl: string,
    patch: {
      maskingEnabled?: boolean;
      localNerEnabled?: boolean;
      customMaskWords?: string[];
      neverMaskList?: string[];
      rulePatch?: { ruleId: string; enabled?: boolean; action?: MaskAction };
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/masking',
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  patchMiddleware: (
    baseUrl: string,
    id: string,
    patch: { enabled?: boolean; configJson?: string },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/middlewares/${id}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  patchLibrary: (
    baseUrl: string,
    patch: {
      kind: 'instructions' | 'mcpServers' | 'skills';
      itemId: string;
      agentId?: string;
      toggleEnabled?: boolean;
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/library',
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  syncLibrary: (baseUrl: string, ctx?: ApiContextHeaders) =>
    requestJson<{ ok: boolean; updatedFiles: string[] }>(
      baseUrl,
      '/api/library/sync',
      { method: 'POST' },
      ctx
    ),

  patchSettings: (
    baseUrl: string,
    patch: {
      theme?: 'light' | 'dark';
      currency?: 'CNY' | 'USD';
      lanShareEnabled?: boolean;
      activeProjectId?: string;
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/settings',
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  // ------------------------------------------------------------------
  // Pica v2: Tenants, Remote Access, Scoped Tokens, Projects, Collab, Runtimes
  // ------------------------------------------------------------------
  switchTenant: (
    baseUrl: string,
    payload: { tenantId?: string; role?: TenantRole; projectId?: string }
  ) =>
    requestJson<PicaState>(baseUrl, '/api/tenants/switch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createTenant: (
    baseUrl: string,
    payload: {
      name: string;
      slug?: string;
      description?: string;
      tier: 'standard' | 'regulated';
      monthlyBudgetUsd: number;
      securityPolicy?: Partial<TenantSecurityPolicy>;
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/tenants',
      { method: 'POST', body: JSON.stringify(payload) },
      ctx
    ),

  patchTenant: (
    baseUrl: string,
    tenantId: string,
    patch: {
      description?: string;
      monthlyBudgetUsd?: number;
      securityPolicy?: Partial<TenantSecurityPolicy>;
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/tenants/${tenantId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  patchRemoteAccess: (
    baseUrl: string,
    patch: Partial<RemoteAccessConfig>,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/remote',
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  createToken: (
    baseUrl: string,
    payload: {
      name: string;
      tenantId: string;
      projectId?: string;
      role: TenantRole;
      scopes: TokenScope[];
      dailyBudgetUsd: number;
      daysValid?: number;
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<{ ok: boolean; token: ScopedAccessToken; plainToken: string; state: PicaState }>(
      baseUrl,
      '/api/tokens',
      { method: 'POST', body: JSON.stringify(payload) },
      ctx
    ),

  revokeToken: (baseUrl: string, tokenId: string, ctx?: ApiContextHeaders) =>
    requestJson<{ ok: boolean; state: PicaState }>(
      baseUrl,
      `/api/tokens/${tokenId}`,
      { method: 'DELETE' },
      ctx
    ),

  createProject: (
    baseUrl: string,
    payload: CreateProjectInput,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/projects',
      { method: 'POST', body: JSON.stringify(payload) },
      ctx
    ),

  patchProject: (
    baseUrl: string,
    projectId: string,
    patch: Partial<ProjectItem>,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/projects/${projectId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  createTask: (baseUrl: string, payload: CreateTaskInput, ctx?: ApiContextHeaders) =>
    requestJson<{ ok: boolean; state: PicaState }>(
      baseUrl,
      '/api/tasks',
      { method: 'POST', body: JSON.stringify(payload) },
      ctx
    ),

  patchTask: (
    baseUrl: string,
    taskId: string,
    patch: { status?: string; runtimeId?: string; humanOwner?: string },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/tasks/${taskId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  addTaskComment: (
    baseUrl: string,
    taskId: string,
    payload: {
      author: string;
      authorKind: 'human' | 'ai' | 'system';
      roleLabel: string;
      content: string;
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/tasks/${taskId}/comments`,
      { method: 'POST', body: JSON.stringify(payload) },
      ctx
    ),

  decideApproval: (
    baseUrl: string,
    approvalId: string,
    decision: 'approve' | 'reject' | 'takeover',
    note?: string,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/approvals/${approvalId}/decide`,
      { method: 'POST', body: JSON.stringify({ decision, note }) },
      ctx
    ),

  createRuntime: (
    baseUrl: string,
    payload: {
      name: string;
      kind: RuntimeKind;
      endpoint: string;
      protocol: RuntimeNode['protocol'];
      defaultModel: string;
      maxSlots: number;
      workdir?: string;
      capabilities?: string[];
    },
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      '/api/runtimes',
      { method: 'POST', body: JSON.stringify(payload) },
      ctx
    ),

  patchRuntime: (
    baseUrl: string,
    runtimeId: string,
    patch: Partial<RuntimeNode>,
    ctx?: ApiContextHeaders
  ) =>
    requestJson<PicaState>(
      baseUrl,
      `/api/runtimes/${runtimeId}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      ctx
    ),

  probeRuntime: (baseUrl: string, runtimeId: string, ctx?: ApiContextHeaders) =>
    requestJson<{
      ok: boolean;
      status: string;
      latencyMs: number;
      message: string;
      state: PicaState;
    }>(baseUrl, `/api/runtimes/${runtimeId}/probe`, { method: 'POST' }, ctx),

  resetAll: (baseUrl: string, ctx?: ApiContextHeaders) =>
    requestJson<PicaState>(baseUrl, '/api/reset', { method: 'POST' }, ctx),
};
