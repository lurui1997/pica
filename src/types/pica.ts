export type WireProtocol =
  | 'anthropic-messages'
  | 'openai-responses'
  | 'openai-chat'
  | 'google-gemini';

export type ReasoningEffort = 'off' | 'low' | 'medium' | 'high';

export type ConfigFormat = 'json' | 'toml' | 'yaml';

export type NavSection =
  | 'agents'
  | 'providers'
  | 'routing'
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

export interface PicaState {
  theme: 'light' | 'dark';
  currency: 'CNY' | 'USD';
  gatewayPort: number;
  lanShareEnabled: boolean;
  keepAwake: boolean;
  activeProfileId: string;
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
}
