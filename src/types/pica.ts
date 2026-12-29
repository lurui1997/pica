export type WireProtocol =
  | 'anthropic-messages'
  | 'openai-responses'
  | 'openai-chat'
  | 'google-gemini';

export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high';

export type ConfigFormat = 'json' | 'toml' | 'yaml';

export type NavSection =
  | 'quickstart'
  | 'workspace'
  | 'agents'
  | 'providers'
  | 'routing'
  | 'remote'
  | 'tenants'
  | 'masking'
  | 'gateway'
  | 'insights'
  | 'library';

export interface AgentItem {
  id: string;
  name: string;
  vendor: string;
  version: string;
  latestVersion: string;
  installed: boolean;
  protocol: WireProtocol;
  configPath: string;
  configFormat: ConfigFormat;
  nativeModel: string;
  currentModel: string; // e.g., "claude/claude-opus-4-6", "deepseek/deepseek-v4-pro", "group/my-plans"
  reasoningEffort: ReasoningEffort;
  shortlist: string[];
  slots?: {
    opus?: string;
    sonnet?: string;
    haiku?: string;
  };
  requestsToday: number;
  tokensToday: number;
  spendTodayUsd: number;
}

export type ProviderKind = 'subscription' | 'api' | 'local';
export type ProviderHealth = 'healthy' | 'rate_limited' | 'out_of_credit' | 'cooldown';

export interface ModelSpec {
  id: string; // e.g., "claude-opus-4-6"
  name: string;
  contextK: number;
  inputPricePerM: number;
  outputPricePerM: number;
  cacheReadPricePerM?: number | null;
  cacheWritePricePerM?: number | null;
  supportsReasoning: boolean;
  supportsVision: boolean;
  speedTag: 'ultra' | 'fast' | 'balanced' | 'deep';
}

export interface ProviderItem {
  id: string; // e.g., "claude", "codex", "deepseek"
  name: string;
  kind: ProviderKind;
  protocol: WireProtocol;
  baseUrl: string;
  enabled: boolean;
  health: ProviderHealth;
  retryAfterSec?: number;
  keyPreview?: string;
  keyCount: number;
  accountLabel?: string; // e.g., "Max 20x · 个人订阅"
  proxyUrl?: string;
  quotaUsedPct?: number; // 0..100 for subscriptions / credit pools
  quotaResetInMinutes?: number; // minutes until quota window resets
  balanceUsd?: number; // for API pay-as-you-go
  models: ModelSpec[];
}

export type RoutingStrategy =
  | 'intent'
  | 'smart'
  | 'order'
  | 'round-robin'
  | 'least-used';

export interface IntentRule {
  id: string;
  label: string;
  description: string;
  keywords: string[];
  targetModel: string;
  color: 'accent' | 'jade' | 'ochre' | 'cerulean' | 'cinnabar';
}

export interface RoutingGroup {
  id: string; // e.g., "my-plans" -> addressed as "group/my-plans"
  name: string;
  description: string;
  strategy: RoutingStrategy;
  classifierModel: string;
  defaultModel: string;
  members: string[]; // ordered provider/model slugs
  intentRules: IntentRule[];
  resetAware: boolean;
  failoverEnabled: boolean;
}

export interface AgentProfile {
  id: string;
  name: string;
  tag: string;
  description: string;
  assignments: Record<string, string>; // agentId -> modelSlug
}

export type MaskAction = 'mask' | 'warn' | 'block';

export interface MaskRuleConfig {
  id: string;
  category: 'secret' | 'pii' | 'network' | 'custom';
  label: string;
  description: string;
  enabled: boolean;
  action: MaskAction;
  samplePlaceholder: string;
}

export interface MaskAuditEntry {
  id: string;
  timestamp: string;
  agentName: string;
  providerName: string;
  count: number;
  kinds: string[];
  action: MaskAction;
  snippetBefore: string;
  snippetAfter: string;
}

export interface MiddlewarePlugin {
  id: string;
  pkg: string;
  name: string;
  description: string;
  enabled: boolean;
  phase: 'onRequest' | 'onEvent' | 'onResponse';
  configJson: string;
  code: string;
}

export interface UsageDay {
  date: string;
  inputM: number;
  outputM: number;
  cacheReadM: number;
  reasoningM: number;
  costUsd: number;
}

export interface SessionRecord {
  id: string;
  title: string;
  agentId: string;
  agentName: string;
  model: string;
  updatedAt: string;
  costUsd: number;
  turns: number;
  contextUsedPct: number;
  contextBreakdown: {
    systemPct: number;
    mcpPct: number;
    cachedPct: number;
    historyPct: number;
  };
  resumeCmd: string;
}

export interface LibraryInstruction {
  id: string;
  name: string;
  description: string;
  content: string;
  targets: string[]; // agent ids
  enabled: boolean;
}

export interface LibraryMcpServer {
  id: string;
  name: string;
  command: string;
  args: string[];
  description: string;
  builtin?: boolean;
  disableTelemetry: boolean;
  targets: string[];
  enabled: boolean;
}

export interface LibrarySkill {
  id: string;
  name: string;
  trigger: string;
  description: string;
  targets: string[];
  enabled: boolean;
}

export type TenantRole = 'owner' | 'admin' | 'maintainer' | 'developer' | 'viewer';

export type RbacPermission =
  | 'workspace:read'
  | 'projects:write'
  | 'tasks:write'
  | 'approvals:decide'
  | 'runtimes:manage'
  | 'providers:manage'
  | 'remote:manage'
  | 'security:manage'
  | 'gateway:invoke';

export interface TenantSecurityPolicy {
  enforcePrivacyMasking: boolean;
  blockUnmaskedSecrets: boolean;
  isolateProviderSecrets: boolean;
  requireApprovalForHighRisk: boolean;
  maxMonthlyBudgetUsd: number;
  allowedCidrs: string[];
  sessionTimeoutMin: number;
}

export interface TenantMember {
  id: string;
  name: string;
  email: string;
  role: TenantRole;
  title: string;
  lastActive: string;
}

export interface TenantItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  tier: 'standard' | 'regulated';
  monthlyBudgetUsd: number;
  spendMonthUsd: number;
  securityPolicy: TenantSecurityPolicy;
  members: TenantMember[];
}

export type RuntimeKind =
  | 'local-cli'
  | 'acp'
  | 'docker-sandbox'
  | 'local-llm'
  | 'remote-node'
  | 'mcp-host';

export type RuntimeStatus = 'online' | 'busy' | 'degraded' | 'offline';

export interface RuntimeNode {
  id: string;
  tenantId: string;
  name: string;
  kind: RuntimeKind;
  endpoint: string;
  protocol: WireProtocol | 'acp' | 'mcp' | 'ssh-tunnel';
  defaultModel: string;
  status: RuntimeStatus;
  latencyMs: number;
  activeSlots: number;
  maxSlots: number;
  workdir?: string;
  capabilities: string[];
  lastHeartbeat: string;
  isolation: 'host' | 'worktree' | 'container' | 'remote-vm';
}

export interface ProjectItem {
  id: string;
  tenantId: string;
  name: string;
  key: string;
  description: string;
  repoUrl: string;
  defaultBranch: string;
  workdir: string;
  routingGroupId: string;
  boundRuntimeIds: string[];
  boundInstructionIds: string[];
  boundMcpIds: string[];
  dailyBudgetUsd: number;
  spendTodayUsd: number;
  monthlyBudgetUsd: number;
  spendMonthUsd: number;
  status: 'active' | 'paused';
  leadHuman: string;
}

export type TaskStatus =
  | 'backlog'
  | 'in_progress'
  | 'awaiting_approval'
  | 'changes_requested'
  | 'completed';

export type TaskRiskLevel = 'low' | 'medium' | 'high';

export interface TaskComment {
  id: string;
  author: string;
  authorKind: 'human' | 'ai' | 'system';
  roleLabel: string;
  content: string;
  timestamp: string;
}

export interface CollabTask {
  id: string;
  tenantId: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  riskLevel: TaskRiskLevel;
  humanOwner: string;
  runtimeId: string;
  branchName: string;
  worktreePath: string;
  estimatedCostUsd: number;
  updatedAt: string;
  comments: TaskComment[];
}

export type ApprovalActionType =
  | 'git_push'
  | 'prod_migration'
  | 'shell_exec'
  | 'secret_access'
  | 'budget_override';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'taken_over';

export interface ApprovalRequest {
  id: string;
  tenantId: string;
  projectId: string;
  taskId: string;
  title: string;
  runtimeId: string;
  runtimeName: string;
  actionType: ApprovalActionType;
  riskLevel: TaskRiskLevel;
  summary: string;
  diffPreview: string;
  status: ApprovalStatus;
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export type RemoteExposureMode =
  | 'local-only'
  | 'lan-cidr'
  | 'tailscale'
  | 'cloudflare-tunnel'
  | 'ssh-reverse';

export type TokenScope =
  | 'gateway:invoke'
  | 'projects:read'
  | 'projects:write'
  | 'approvals:decide'
  | 'runtimes:manage'
  | 'admin';

export interface RemoteAccessConfig {
  mode: RemoteExposureMode;
  bindHost: string;
  publicEndpoint: string;
  requireBearerForRemote: boolean;
  tlsTerminatedByProxy: boolean;
  allowedCidrs: string[];
  tailscaleHostname: string;
  cloudflareTunnelName: string;
  sshBastionHost: string;
  rateLimitRpm: number;
}

export interface ScopedAccessToken {
  id: string;
  name: string;
  prefix: string;
  tenantId: string;
  projectId?: string;
  role: TenantRole;
  scopes: TokenScope[];
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt?: string;
  dailyBudgetUsd: number;
  spendTodayUsd: number;
  revoked: boolean;
}

export interface SecurityAuditEvent {
  id: string;
  timestamp: string;
  tenantId: string;
  actor: string;
  actorRole: TenantRole | 'token';
  action: string;
  target: string;
  sourceIp: string;
  outcome: 'allow' | 'deny';
  detail: string;
}

export interface PicaState {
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
  maskAudit: MaskAuditEntry[];
  middlewares: MiddlewarePlugin[];
  usageHistory: UsageDay[];
  sessions: SessionRecord[];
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
  securityAudit: SecurityAuditEvent[];
}
