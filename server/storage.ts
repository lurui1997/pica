import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { INITIAL_STATE } from '../src/data/seed';
import type {
  AgentItem,
  AgentProfile,
  ApprovalRequest,
  CollabTask,
  LibraryInstruction,
  LibraryMcpServer,
  LibrarySkill,
  MaskAuditEntry,
  MaskRuleConfig,
  MiddlewarePlugin,
  PicaState,
  ProjectItem,
  ProviderItem,
  RemoteAccessConfig,
  RoutingGroup,
  RuntimeNode,
  ScopedAccessToken,
  SecurityAuditEvent,
  SessionRecord,
  TenantItem,
  TenantRole,
  UsageDay,
} from '../src/types/pica';

export interface PersistedConfig {
  theme: 'light' | 'dark';
  currency: 'CNY' | 'USD';
  gatewayPort: number;
  lanShareEnabled: boolean;
  keepAwake: boolean;
  activeProfileId: string;
  activeTenantId: string;
  activeRole: TenantRole;
  activeProjectId: string;
  agents: AgentItem[];
  providers: ProviderItem[];
  groups: RoutingGroup[];
  profiles: AgentProfile[];
  maskingEnabled: boolean;
  localNerEnabled: boolean;
  maskRules: MaskRuleConfig[];
  customMaskWords: string[];
  neverMaskList: string[];
  middlewares: MiddlewarePlugin[];
  instructions: LibraryInstruction[];
  mcpServers: LibraryMcpServer[];
  skills: LibrarySkill[];
  tenants: TenantItem[];
  projects: ProjectItem[];
  tasks: CollabTask[];
  approvals: ApprovalRequest[];
  runtimes: RuntimeNode[];
  remoteAccess: RemoteAccessConfig;
  scopedTokens: ScopedAccessToken[];
}

export interface PersistedTelemetry {
  usageHistory: UsageDay[];
  sessions: SessionRecord[];
  maskAudit: MaskAuditEntry[];
  securityAudit: SecurityAuditEvent[];
  agentCounters: Record<
    string,
    { requestsToday: number; tokensToday: number; spendTodayUsd: number }
  >;
}

export type SecretVault = Record<string, string[]>;

export function maskKeyPreview(rawKey: string): string {
  const clean = rawKey.trim();
  if (!clean) return '';
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 6)}••••••••${clean.slice(-4)}`;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function atomicWriteJson(filePath: string, data: unknown, mode?: number): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.pica.tmp.${process.pid}.${Date.now()}`;
  const content = `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: mode ?? 0o644 });
  if (mode !== undefined) {
    try {
      fs.chmodSync(tmpPath, mode);
    } catch {
      // ignore on platforms without POSIX chmod
    }
  }
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function buildDefaultConfig(): PersistedConfig {
  const cloned = structuredClone(INITIAL_STATE);
  return {
    theme: cloned.theme,
    currency: cloned.currency,
    gatewayPort: cloned.gatewayPort,
    lanShareEnabled: cloned.lanShareEnabled,
    keepAwake: cloned.keepAwake,
    activeProfileId: cloned.activeProfileId,
    activeTenantId: cloned.activeTenantId,
    activeRole: cloned.activeRole,
    activeProjectId: cloned.activeProjectId,
    agents: cloned.agents,
    providers: cloned.providers.map((p) => ({
      ...p,
      keyPreview: undefined,
      keyCount: 0,
    })),
    groups: cloned.groups,
    profiles: cloned.profiles,
    maskingEnabled: cloned.maskingEnabled,
    localNerEnabled: cloned.localNerEnabled,
    maskRules: cloned.maskRules,
    customMaskWords: cloned.customMaskWords,
    neverMaskList: cloned.neverMaskList,
    middlewares: cloned.middlewares,
    instructions: cloned.instructions,
    mcpServers: cloned.mcpServers,
    skills: cloned.skills,
    tenants: cloned.tenants,
    projects: cloned.projects,
    tasks: cloned.tasks,
    approvals: cloned.approvals,
    runtimes: cloned.runtimes,
    remoteAccess: cloned.remoteAccess,
    scopedTokens: cloned.scopedTokens,
  };
}

function buildDefaultTelemetry(): PersistedTelemetry {
  const cloned = structuredClone(INITIAL_STATE);
  const agentCounters: PersistedTelemetry['agentCounters'] = {};
  for (const a of cloned.agents) {
    agentCounters[a.id] = {
      requestsToday: 0,
      tokensToday: 0,
      spendTodayUsd: 0,
    };
  }
  return {
    usageHistory: cloned.usageHistory.map((u, idx) =>
      idx === cloned.usageHistory.length - 1
        ? { date: '今天', inputM: 0, outputM: 0, cacheReadM: 0, reasoningM: 0, costUsd: 0 }
        : u
    ),
    sessions: [],
    maskAudit: [],
    securityAudit: cloned.securityAudit,
    agentCounters,
  };
}

export class PicaLocalStore {
  public readonly picaHome: string;
  public readonly configPath: string;
  public readonly secretsPath: string;
  public readonly telemetryPath: string;
  public readonly backupsDir: string;

  private config: PersistedConfig;
  private secrets: SecretVault;
  private telemetry: PersistedTelemetry;
  private roundRobinIndex = new Map<string, number>();

  constructor(picaHome?: string) {
    this.picaHome =
      picaHome || process.env.PICA_HOME || path.join(os.homedir(), '.pica');
    this.configPath = path.join(this.picaHome, 'config.json');
    this.secretsPath = path.join(this.picaHome, 'secrets.json');
    this.telemetryPath = path.join(this.picaHome, 'telemetry.json');
    this.backupsDir = path.join(this.picaHome, 'backups');

    fs.mkdirSync(this.picaHome, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });

    const loadedConfig = readJsonSafe<Partial<PersistedConfig>>(this.configPath);
    const defaults = buildDefaultConfig();
    this.config = loadedConfig
      ? {
          ...defaults,
          ...loadedConfig,
          tenants: loadedConfig.tenants ?? defaults.tenants,
          projects: loadedConfig.projects ?? defaults.projects,
          tasks: loadedConfig.tasks ?? defaults.tasks,
          approvals: loadedConfig.approvals ?? defaults.approvals,
          runtimes: loadedConfig.runtimes ?? defaults.runtimes,
          remoteAccess: loadedConfig.remoteAccess
            ? { ...defaults.remoteAccess, ...loadedConfig.remoteAccess }
            : defaults.remoteAccess,
          scopedTokens: loadedConfig.scopedTokens ?? defaults.scopedTokens,
        }
      : defaults;

    const loadedSecrets = readJsonSafe<SecretVault>(this.secretsPath);
    this.secrets = loadedSecrets ?? {};

    const loadedTelemetry = readJsonSafe<Partial<PersistedTelemetry>>(this.telemetryPath);
    const defaultTelemetry = buildDefaultTelemetry();
    this.telemetry = loadedTelemetry
      ? {
          usageHistory: loadedTelemetry.usageHistory ?? defaultTelemetry.usageHistory,
          sessions: loadedTelemetry.sessions ?? [],
          maskAudit: loadedTelemetry.maskAudit ?? [],
          securityAudit: loadedTelemetry.securityAudit ?? defaultTelemetry.securityAudit,
          agentCounters: loadedTelemetry.agentCounters ?? defaultTelemetry.agentCounters,
        }
      : defaultTelemetry;

    if (!fs.existsSync(this.configPath)) {
      this.saveConfig();
    }
    if (!fs.existsSync(this.secretsPath)) {
      this.saveSecrets();
    }
    if (!fs.existsSync(this.telemetryPath)) {
      this.saveTelemetry();
    }
  }

  public saveConfig(): void {
    atomicWriteJson(this.configPath, this.config, 0o644);
  }

  public saveSecrets(): void {
    atomicWriteJson(this.secretsPath, this.secrets, 0o600);
  }

  public saveTelemetry(): void {
    atomicWriteJson(this.telemetryPath, this.telemetry, 0o644);
  }

  public getConfig(): PersistedConfig {
    return this.config;
  }

  private resolveSecretSlot(providerId: string, tenantId?: string): string {
    const effectiveTenantId = tenantId || this.config.activeTenantId;
    const tenant = this.config.tenants.find((t) => t.id === effectiveTenantId);
    if (tenant?.securityPolicy.isolateProviderSecrets) {
      return `${effectiveTenantId}:${providerId}`;
    }
    const scopedKey = `${effectiveTenantId}:${providerId}`;
    if (this.secrets[scopedKey]?.length) return scopedKey;
    return providerId;
  }

  private getProviderKeysForTenant(providerId: string, tenantId?: string): string[] {
    const effectiveTenantId = tenantId || this.config.activeTenantId;
    const tenant = this.config.tenants.find((t) => t.id === effectiveTenantId);
    const scopedSlot = `${effectiveTenantId}:${providerId}`;
    const scopedKeys = this.secrets[scopedSlot];
    if (scopedKeys && scopedKeys.length > 0) return scopedKeys;
    if (tenant?.securityPolicy.isolateProviderSecrets) {
      return [];
    }
    return this.secrets[providerId] ?? [];
  }

  public getHydratedState(tenantIdOverride?: string): PicaState {
    const viewTenantId = tenantIdOverride || this.config.activeTenantId;
    const providers = this.config.providers.map((p) => {
      const keys = this.getProviderKeysForTenant(p.id, viewTenantId);
      return {
        ...p,
        keyCount: keys.length,
        keyPreview: keys.length > 0 ? maskKeyPreview(keys[0]) : undefined,
      };
    });

    const agents = this.config.agents.map((a) => {
      const c = this.telemetry.agentCounters[a.id];
      return {
        ...a,
        requestsToday: c?.requestsToday ?? a.requestsToday,
        tokensToday: c?.tokensToday ?? a.tokensToday,
        spendTodayUsd: c?.spendTodayUsd ?? a.spendTodayUsd,
      };
    });

    return {
      ...this.config,
      agents,
      providers,
      usageHistory: this.telemetry.usageHistory,
      sessions:
        this.telemetry.sessions.length > 0
          ? this.telemetry.sessions
          : INITIAL_STATE.sessions,
      maskAudit: this.telemetry.maskAudit,
      securityAudit: this.telemetry.securityAudit,
    };
  }

  public setProviderKeys(providerId: string, keys: string[], tenantId?: string): void {
    const cleaned = keys.map((k) => k.trim()).filter(Boolean);
    const tenant = tenantId ? this.config.tenants.find((t) => t.id === tenantId) : undefined;
    const slot =
      tenantId && (tenant?.securityPolicy.isolateProviderSecrets || tenantId !== 'tenant-atelier')
        ? `${tenantId}:${providerId}`
        : tenantId
          ? this.resolveSecretSlot(providerId, tenantId)
          : providerId;

    if (cleaned.length === 0) {
      delete this.secrets[slot];
    } else {
      this.secrets[slot] = cleaned;
    }
    this.saveSecrets();
  }

  public addProviderKey(providerId: string, apiKey: string, tenantId?: string): void {
    const clean = apiKey.trim();
    if (!clean) return;
    const slot = tenantId ? `${tenantId}:${providerId}` : providerId;
    const existing = this.secrets[slot] ?? [];
    if (!existing.includes(clean)) {
      this.secrets[slot] = [clean, ...existing];
    }
    this.saveSecrets();
  }

  public listProviderKeys(providerId: string, tenantId?: string): string[] {
    return this.getProviderKeysForTenant(providerId, tenantId);
  }

  public pickProviderKey(providerId: string, tenantId?: string): string | undefined {
    const keys = tenantId
      ? this.getProviderKeysForTenant(providerId, tenantId)
      : this.getProviderKeysForTenant(providerId, this.config.activeTenantId);
    if (!keys || keys.length === 0) return undefined;
    const rrKey = `${tenantId || this.config.activeTenantId}:${providerId}`;
    const idx = this.roundRobinIndex.get(rrKey) ?? 0;
    const chosen = keys[idx % keys.length];
    this.roundRobinIndex.set(rrKey, idx + 1);
    return chosen;
  }

  public hasProviderKey(providerId: string, tenantId?: string): boolean {
    const keys = this.getProviderKeysForTenant(providerId, tenantId);
    return Boolean(keys && keys.length > 0);
  }

  public saveScopedTokenHash(tokenId: string, tokenHash: string): void {
    this.secrets[`__token_hash__:${tokenId}`] = [tokenHash];
    this.saveSecrets();
  }

  public findScopedTokenByPlain(plainToken: string): ScopedAccessToken | null {
    const candidateHash = sha256Hex(plainToken.trim());
    for (const tok of this.config.scopedTokens) {
      const storedHash = this.secrets[`__token_hash__:${tok.id}`]?.[0];
      if (storedHash && safeEqualHex(candidateHash, storedHash)) {
        return tok;
      }
    }
    return null;
  }

  public upsertProvider(provider: ProviderItem, apiKey?: string, tenantId?: string): void {
    const cleanProv: ProviderItem = {
      ...provider,
      keyPreview: undefined,
      keyCount: 0,
    };
    const exists = this.config.providers.some((p) => p.id === cleanProv.id);
    this.config.providers = exists
      ? this.config.providers.map((p) => (p.id === cleanProv.id ? cleanProv : p))
      : [...this.config.providers, cleanProv];
    if (apiKey && apiKey.trim()) {
      this.addProviderKey(cleanProv.id, apiKey, tenantId);
    }
    this.saveConfig();
  }

  public updateProvider(
    providerId: string,
    patch: Partial<ProviderItem> & { apiKey?: string },
    tenantId?: string
  ): ProviderItem | null {
    const target = this.config.providers.find((p) => p.id === providerId);
    if (!target) return null;
    const { apiKey, id: _id, keyPreview: _preview, keyCount: _count, ...rest } = patch;
    const updated: ProviderItem = {
      ...target,
      ...rest,
      keyPreview: undefined,
      keyCount: 0,
    };
    this.config.providers = this.config.providers.map((p) =>
      p.id === providerId ? updated : p
    );
    if (typeof apiKey === 'string') {
      if (apiKey.trim()) {
        this.setProviderKeys(providerId, [apiKey.trim()], tenantId);
      }
    }
    this.saveConfig();
    return updated;
  }

  public updateConfig(mutator: (cfg: PersistedConfig) => void): void {
    mutator(this.config);
    this.saveConfig();
  }

  public recordMaskAudit(entry: MaskAuditEntry): void {
    this.telemetry.maskAudit = [entry, ...this.telemetry.maskAudit].slice(0, 40);
    this.saveTelemetry();
  }

  public recordSecurityAudit(event: SecurityAuditEvent): void {
    this.telemetry.securityAudit = [event, ...this.telemetry.securityAudit].slice(0, 120);
    this.saveTelemetry();
  }

  public recordScopedSpend(params: {
    tenantId: string;
    projectId?: string;
    tokenId?: string;
    costUsd: number;
  }): void {
    let dirty = false;
    if (params.costUsd > 0) {
      this.config.tenants = this.config.tenants.map((t) =>
        t.id === params.tenantId
          ? { ...t, spendMonthUsd: Number((t.spendMonthUsd + params.costUsd).toFixed(4)) }
          : t
      );
      if (params.projectId) {
        this.config.projects = this.config.projects.map((p) =>
          p.id === params.projectId
            ? {
                ...p,
                spendTodayUsd: Number((p.spendTodayUsd + params.costUsd).toFixed(4)),
                spendMonthUsd: Number((p.spendMonthUsd + params.costUsd).toFixed(4)),
              }
            : p
        );
      }
      dirty = true;
    }
    if (params.tokenId) {
      this.config.scopedTokens = this.config.scopedTokens.map((tok) =>
        tok.id === params.tokenId
          ? {
              ...tok,
              lastUsedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
              spendTodayUsd: Number((tok.spendTodayUsd + params.costUsd).toFixed(4)),
            }
          : tok
      );
      dirty = true;
    }
    if (dirty) {
      this.saveConfig();
    }
  }

  public recordRequestTelemetry(params: {
    agentId: string;
    agentName: string;
    modelSlug: string;
    promptTitle: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    reasoningTokens: number;
    costUsd: number;
  }): void {
    const totalTokens = params.inputTokens + params.outputTokens;
    const existingCounter = this.telemetry.agentCounters[params.agentId] ?? {
      requestsToday: 0,
      tokensToday: 0,
      spendTodayUsd: 0,
    };
    this.telemetry.agentCounters[params.agentId] = {
      requestsToday: existingCounter.requestsToday + 1,
      tokensToday: existingCounter.tokensToday + totalTokens,
      spendTodayUsd: Number((existingCounter.spendTodayUsd + params.costUsd).toFixed(6)),
    };

    const todayIdx = this.telemetry.usageHistory.length - 1;
    if (todayIdx >= 0) {
      const today = this.telemetry.usageHistory[todayIdx];
      this.telemetry.usageHistory[todayIdx] = {
        ...today,
        inputM: Number((today.inputM + params.inputTokens / 1_000_000).toFixed(4)),
        outputM: Number((today.outputM + params.outputTokens / 1_000_000).toFixed(4)),
        cacheReadM: Number(
          (today.cacheReadM + params.cacheReadTokens / 1_000_000).toFixed(4)
        ),
        reasoningM: Number(
          (today.reasoningM + params.reasoningTokens / 1_000_000).toFixed(4)
        ),
        costUsd: Number((today.costUsd + params.costUsd).toFixed(4)),
      };
    }

    const sessionId = `sess-${Date.now().toString(36)}`;
    const ctxPct = Math.min(98, Math.max(4, Math.round((params.inputTokens / 128000) * 100)));
    const newSession: SessionRecord = {
      id: sessionId,
      title: params.promptTitle.slice(0, 80) || '网关实时转发会话',
      agentId: params.agentId,
      agentName: params.agentName,
      model: params.modelSlug,
      updatedAt: '刚刚',
      costUsd: Number(params.costUsd.toFixed(4)),
      turns: 1,
      contextUsedPct: ctxPct,
      contextBreakdown: {
        systemPct: Math.max(2, Math.round(ctxPct * 0.15)),
        mcpPct: Math.max(1, Math.round(ctxPct * 0.1)),
        cachedPct: Math.max(
          0,
          Math.round((params.cacheReadTokens / Math.max(1, params.inputTokens)) * ctxPct)
        ),
        historyPct: Math.max(2, Math.round(ctxPct * 0.5)),
      },
      resumeCmd: `pica ${params.agentId} ${params.modelSlug}`,
    };

    this.telemetry.sessions = [newSession, ...this.telemetry.sessions].slice(0, 20);
    this.saveTelemetry();
  }

  public resetAll(): void {
    this.config = buildDefaultConfig();
    this.telemetry = buildDefaultTelemetry();
    this.saveConfig();
    this.saveTelemetry();
  }
}
