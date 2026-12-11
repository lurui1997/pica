import type { DiffLine } from '../engine/configDiff';
import type {
  MaskAction,
  PicaState,
  ProviderItem,
  ReasoningEffort,
  RoutingStrategy,
} from '../types/pica';

async function requestJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text || res.statusText}`);
  }
  return (await res.json()) as T;
}

export const picaApi = {
  health: (baseUrl: string) =>
    requestJson<{ ok: boolean; mode: string; picaHome: string; configuredProviders: string[] }>(
      baseUrl,
      '/api/health'
    ),

  getState: (baseUrl: string) => requestJson<PicaState>(baseUrl, '/api/state'),

  scanAgents: (baseUrl: string) =>
    requestJson<PicaState>(baseUrl, '/api/agents/scan', { method: 'POST' }),

  setAgentModel: (baseUrl: string, agentId: string, model: string) =>
    requestJson<{ ok: boolean; filePath: string; state: PicaState }>(
      baseUrl,
      `/api/agents/${agentId}/model`,
      { method: 'POST', body: JSON.stringify({ model }) }
    ),

  restoreAgent: (baseUrl: string, agentId: string) =>
    requestJson<{ ok: boolean; filePath: string; state: PicaState }>(
      baseUrl,
      `/api/agents/${agentId}/restore`,
      { method: 'POST' }
    ),

  setAgentEffort: (baseUrl: string, agentId: string, reasoningEffort: ReasoningEffort) =>
    requestJson<PicaState>(baseUrl, `/api/agents/${agentId}/effort`, {
      method: 'POST',
      body: JSON.stringify({ reasoningEffort }),
    }),

  getAgentDiff: (baseUrl: string, agentId: string) =>
    requestJson<{ onDisk: boolean; lines: DiffLine[] }>(
      baseUrl,
      `/api/agents/${agentId}/diff`
    ),

  applyProfile: (baseUrl: string, profileId: string) =>
    requestJson<PicaState>(baseUrl, `/api/profiles/${profileId}/apply`, {
      method: 'POST',
    }),

  saveProfile: (baseUrl: string, name: string, description: string) =>
    requestJson<PicaState>(baseUrl, '/api/profiles', {
      method: 'POST',
      body: JSON.stringify({ name, description }),
    }),

  upsertProvider: (baseUrl: string, provider: ProviderItem, apiKey?: string) =>
    requestJson<PicaState>(baseUrl, '/api/providers', {
      method: 'POST',
      body: JSON.stringify({ provider, apiKey }),
    }),

  patchProvider: (
    baseUrl: string,
    providerId: string,
    patch: Partial<ProviderItem> & { apiKey?: string }
  ) =>
    requestJson<PicaState>(baseUrl, `/api/providers/${providerId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  testProvider: (baseUrl: string, providerId: string) =>
    requestJson<{ ok: boolean; status?: number; latencyMs: number; message: string }>(
      baseUrl,
      `/api/providers/${providerId}/test`,
      { method: 'POST' }
    ),

  patchGroup: (
    baseUrl: string,
    groupId: string,
    patch: {
      strategy?: RoutingStrategy;
      intentRuleUpdate?: { ruleId: string; targetModel: string };
    }
  ) =>
    requestJson<PicaState>(baseUrl, `/api/groups/${groupId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  patchMasking: (
    baseUrl: string,
    patch: {
      maskingEnabled?: boolean;
      localNerEnabled?: boolean;
      customMaskWords?: string[];
      neverMaskList?: string[];
      rulePatch?: { ruleId: string; enabled?: boolean; action?: MaskAction };
    }
  ) =>
    requestJson<PicaState>(baseUrl, '/api/masking', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  patchMiddleware: (
    baseUrl: string,
    id: string,
    patch: { enabled?: boolean; configJson?: string }
  ) =>
    requestJson<PicaState>(baseUrl, `/api/middlewares/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  patchLibrary: (
    baseUrl: string,
    patch: {
      kind: 'instructions' | 'mcpServers' | 'skills';
      itemId: string;
      agentId?: string;
      toggleEnabled?: boolean;
    }
  ) =>
    requestJson<PicaState>(baseUrl, '/api/library', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  syncLibrary: (baseUrl: string) =>
    requestJson<{ ok: boolean; updatedFiles: string[] }>(
      baseUrl,
      '/api/library/sync',
      { method: 'POST' }
    ),

  patchSettings: (
    baseUrl: string,
    patch: { theme?: 'light' | 'dark'; currency?: 'CNY' | 'USD'; lanShareEnabled?: boolean }
  ) =>
    requestJson<PicaState>(baseUrl, '/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  resetAll: (baseUrl: string) =>
    requestJson<PicaState>(baseUrl, '/api/reset', { method: 'POST' }),
};
