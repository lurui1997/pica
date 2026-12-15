import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  Code2,
  Copy,
  FileDiff,
  GitBranch,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Sparkles,
} from 'lucide-react';
import { generateSurgicalConfigDiff, type DiffLine } from '../../engine/configDiff';
import { protocolLabel } from '../../engine/protocol';
import type {
  PicaState,
  ReasoningEffort,
  RuntimeKind,
  RuntimeNode,
} from '../../types/pica';

interface AgentsViewProps {
  state: PicaState;
  localGatewayLive: boolean;
  onOpenPicker: (agentId: string) => void;
  onRestoreNative: (agentId: string) => void;
  onSetEffort: (agentId: string, effort: ReasoningEffort) => void;
  onApplyProfile: (profileId: string) => void;
  onSaveProfile: (name: string, desc: string) => void;
  onScanAgents: () => void;
  onFetchRealDiff: (agentId: string) => Promise<{ onDisk: boolean; lines: DiffLine[] } | null>;
  onCopyText: (text: string, label: string) => void;
  onAddRuntime?: (payload: {
    name: string;
    kind: RuntimeKind;
    endpoint: string;
    protocol: RuntimeNode['protocol'];
    defaultModel: string;
    maxSlots: number;
    workdir?: string;
    capabilities?: string[];
  }) => void;
  onProbeRuntime?: (runtimeId: string) => void;
}

const EFFORTS: ReasoningEffort[] = ['off', 'low', 'medium', 'high'];

const RUNTIME_KIND_META: Record<RuntimeKind, { label: string; tagCls: string }> = {
  'local-cli': { label: '本机 CLI', tagCls: 'tag tag-accent' },
  acp: { label: 'ACP 标准协议', tagCls: 'tag tag-cerulean' },
  'docker-sandbox': { label: 'Docker Worktree 沙盒', tagCls: 'tag tag-jade' },
  'local-llm': { label: '本机零外发推理', tagCls: 'tag tag-jade' },
  'remote-node': { label: '远程 SSH / Tunnel 节点', tagCls: 'tag tag-ochre' },
  'mcp-host': { label: 'MCP 工具宿主机', tagCls: 'tag' },
};

export const AgentsView: React.FC<AgentsViewProps> = ({
  state,
  localGatewayLive,
  onOpenPicker,
  onRestoreNative,
  onSetEffort,
  onApplyProfile,
  onSaveProfile,
  onScanAgents,
  onFetchRealDiff,
  onCopyText,
  onAddRuntime,
  onProbeRuntime,
}) => {
  const [activeTab, setActiveTab] = useState<'agents' | 'mesh'>('agents');
  const [kindFilter, setKindFilter] = useState<RuntimeKind | 'all'>('all');
  const [showAddRuntime, setShowAddRuntime] = useState(false);
  const [rtName, setRtName] = useState('');
  const [rtKind, setRtKind] = useState<RuntimeKind>('acp');
  const [rtEndpoint, setRtEndpoint] = useState('http://127.0.0.1:7340/acp');
  const [rtModel, setRtModel] = useState('group/coding-intent');
  const [rtSlots, setRtSlots] = useState(4);

  const [search, setSearch] = useState('');
  const [selectedDiffAgentId, setSelectedDiffAgentId] = useState<string>(state.agents[0]?.id ?? 'claude-code');
  const [savingProfile, setSavingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileDesc, setNewProfileDesc] = useState('');
  const [diskDiff, setDiskDiff] = useState<{ onDisk: boolean; lines: DiffLine[] } | null>(null);

  const tenantRuntimes = useMemo(
    () =>
      state.runtimes.filter(
        (r) =>
          r.tenantId === state.activeTenantId &&
          (kindFilter === 'all' || r.kind === kindFilter)
      ),
    [state.runtimes, state.activeTenantId, kindFilter]
  );

  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return state.agents;
    return state.agents.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.currentModel.toLowerCase().includes(q) ||
        a.vendor.toLowerCase().includes(q)
    );
  }, [state.agents, search]);

  const diffAgent =
    state.agents.find((a) => a.id === selectedDiffAgentId) ?? state.agents[0];

  useEffect(() => {
    let cancelled = false;
    if (!localGatewayLive || !diffAgent) {
      setDiskDiff(null);
      return;
    }
    onFetchRealDiff(diffAgent.id).then((res) => {
      if (!cancelled) setDiskDiff(res);
    });
    return () => {
      cancelled = true;
    };
  }, [localGatewayLive, diffAgent, onFetchRealDiff]);

  const diffLines = useMemo(
    () =>
      diskDiff?.lines ??
      (diffAgent ? generateSurgicalConfigDiff(diffAgent, state.gatewayPort) : []),
    [diskDiff, diffAgent, state.gatewayPort]
  );

  const totalModels = state.providers
    .filter((p) => p.enabled)
    .reduce((acc, p) => acc + p.models.length, 0);
  const routedCount = state.agents.filter((a) => a.currentModel !== a.nativeModel).length;
  const totalReqToday = state.agents.reduce((acc, a) => acc + a.requestsToday, 0);
  const totalSpendUsd = state.agents.reduce((acc, a) => acc + a.spendTodayUsd, 0);
  const spendDisplay =
    state.currency === 'CNY'
      ? `¥${(totalSpendUsd * 7.22).toFixed(2)}`
      : `$${totalSpendUsd.toFixed(2)}`;

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;
    onSaveProfile(newProfileName, newProfileDesc);
    setNewProfileName('');
    setNewProfileDesc('');
    setSavingProfile(false);
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">每个 Agent，各用各的模型。</h1>
          <p className="page-hero-desc">
            把买过的 Claude Max、ChatGPT Pro、Copilot、Coding Plan 与本机模型汇进同一网关，
            点一下即刻原子改写 Agent 配置文件，注释与缩进原样保留。
          </p>
        </div>
        <div className="page-hero-actions">
          {localGatewayLive && (
            <button id="btn-scan-agents" className="btn" onClick={onScanAgents}>
              <RefreshCw size={14} />
              <span>扫描本机 Agent</span>
            </button>
          )}
          <button
            className="btn"
            onClick={() =>
              onCopyText(
                `export OPENAI_BASE_URL=http://127.0.0.1:${state.gatewayPort}/v1 OPENAI_API_KEY=pica\nexport ANTHROPIC_BASE_URL=http://127.0.0.1:${state.gatewayPort} ANTHROPIC_API_KEY=pica`,
                '已复制通用网关环境变量'
              )
            }
          >
            <Copy size={14} />
            <span>复制网关环境变量</span>
          </button>
          <button
            id="btn-save-profile-open"
            className="btn btn-primary"
            onClick={() =>
              activeTab === 'mesh' ? setShowAddRuntime(true) : setSavingProfile((v) => !v)
            }
          >
            <Plus size={14} />
            <span>{activeTab === 'mesh' ? '注册新运行时' : '保存当前方案'}</span>
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18, flexWrap: 'wrap', gap: 10 }}>
        <div className="segmented" role="tablist" aria-label="运行时视图切换">
          <button
            id="tab-local-agents"
            className={`segmented-btn ${activeTab === 'agents' ? 'active' : ''}`}
            onClick={() => setActiveTab('agents')}
          >
            本机 Coding Agents ({state.agents.length})
          </button>
          <button
            id="tab-runtime-mesh"
            className={`segmented-btn ${activeTab === 'mesh' ? 'active' : ''}`}
            onClick={() => setActiveTab('mesh')}
          >
            多运行时网格 · Runtime Mesh ({state.runtimes.filter((r) => r.tenantId === state.activeTenantId).length})
          </button>
        </div>

        {activeTab === 'mesh' && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              className={`btn btn-sm ${kindFilter === 'all' ? 'btn-accent' : ''}`}
              onClick={() => setKindFilter('all')}
            >
              全部类型
            </button>
            {(Object.keys(RUNTIME_KIND_META) as RuntimeKind[]).map((k) => (
              <button
                key={k}
                className={`btn btn-sm ${kindFilter === k ? 'btn-accent' : ''}`}
                onClick={() => setKindFilter(k)}
              >
                {RUNTIME_KIND_META[k].label}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeTab === 'mesh' && (
        <div style={{ marginBottom: 24 }}>
          <div className="runtime-grid">
            {tenantRuntimes.map((rt) => {
              const kindMeta = RUNTIME_KIND_META[rt.kind];
              const statusCls =
                rt.status === 'online'
                  ? 'tag tag-jade'
                  : rt.status === 'busy'
                    ? 'tag tag-cerulean'
                    : rt.status === 'degraded'
                      ? 'tag tag-ochre'
                      : 'tag tag-cinnabar';
              return (
                <div key={rt.id} id={`runtime-card-${rt.id}`} className="runtime-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Server size={16} color="var(--accent)" />
                      <strong style={{ fontSize: 13.5 }}>{rt.name}</strong>
                    </div>
                    <span className={statusCls}>{rt.status}</span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    <span className={kindMeta.tagCls}>{kindMeta.label}</span>
                    <span className="tag tag-mono">隔离: {rt.isolation}</span>
                    <span className="tag tag-mono">协议: {rt.protocol}</span>
                  </div>

                  <div style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                    {rt.endpoint}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    <span>默认模型：{rt.defaultModel}</span>
                    <span className="tabular">
                      槽位 {rt.activeSlots}/{rt.maxSlots} · {rt.latencyMs}ms
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {rt.capabilities.map((cap) => (
                      <span key={cap} className="tag">
                        {cap}
                      </span>
                    ))}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      心跳：{rt.lastHeartbeat}
                    </span>
                    <button
                      id={`btn-probe-${rt.id}`}
                      className="btn btn-sm"
                      onClick={() => onProbeRuntime?.(rt.id)}
                    >
                      <Activity size={13} />
                      <span>Probe 探活</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {showAddRuntime && (
            <div className="modal-backdrop" onClick={() => setShowAddRuntime(false)}>
              <div
                className="modal-panel"
                style={{ maxWidth: 480, padding: 20 }}
                onClick={(e) => e.stopPropagation()}
              >
                <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>
                  注册新运行时节点 ({state.activeTenantId})
                </h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!rtName.trim()) return;
                    onAddRuntime?.({
                      name: rtName,
                      kind: rtKind,
                      endpoint: rtEndpoint,
                      protocol:
                        rtKind === 'acp'
                          ? 'acp'
                          : rtKind === 'mcp-host'
                            ? 'mcp'
                            : rtKind === 'remote-node'
                              ? 'ssh-tunnel'
                              : 'openai-chat',
                      defaultModel: rtModel,
                      maxSlots: rtSlots,
                    });
                    setRtName('');
                    setShowAddRuntime(false);
                  }}
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <input
                    className="input"
                    placeholder="运行时名称，如：Tokyo Docker Worktree Runner"
                    value={rtName}
                    onChange={(e) => setRtName(e.target.value)}
                    required
                  />
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <label style={{ fontSize: 12 }}>
                      运行时类型
                      <select
                        className="select"
                        value={rtKind}
                        onChange={(e) => setRtKind(e.target.value as RuntimeKind)}
                      >
                        {(Object.keys(RUNTIME_KIND_META) as RuntimeKind[]).map((k) => (
                          <option key={k} value={k}>
                            {RUNTIME_KIND_META[k].label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 12 }}>
                      并发槽位上限
                      <input
                        className="input"
                        type="number"
                        min={1}
                        value={rtSlots}
                        onChange={(e) => setRtSlots(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <input
                    className="input"
                    placeholder="Endpoint (http://... / acp://... / unix://...)"
                    value={rtEndpoint}
                    onChange={(e) => setRtEndpoint(e.target.value)}
                    required
                  />
                  <input
                    className="input"
                    placeholder="默认模型 Slug (如 group/coding-intent)"
                    value={rtModel}
                    onChange={(e) => setRtModel(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                    <button type="button" className="btn" onClick={() => setShowAddRuntime(false)}>
                      取消
                    </button>
                    <button type="submit" className="btn btn-primary">
                      注册节点
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'agents' && (
        <>

      {savingProfile && (
        <form
          onSubmit={handleSaveProfile}
          className="surface-card"
          style={{ padding: 16, marginBottom: 20, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <input
            className="input"
            style={{ maxWidth: 200 }}
            placeholder="方案名称（如：深夜冲刺）"
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
            required
          />
          <input
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            placeholder="简短说明这个组合的适用场景…"
            value={newProfileDesc}
            onChange={(e) => setNewProfileDesc(e.target.value)}
          />
          <button type="submit" className="btn btn-accent">
            保存方案
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setSavingProfile(false)}>
            取消
          </button>
        </form>
      )}

      {/* Calm editorial metrics strip */}
      <section className="metrics-strip" aria-label="今日运行概览">
        <div className="metric-cell">
          <div className="metric-label">
            <span>已托管 Agent</span>
            <span className="tag tag-jade">100% 在线</span>
          </div>
          <div className="metric-value tabular">
            {routedCount} <span style={{ fontSize: 14, fontWeight: 400, color: 'var(--ink-muted)' }}>/ {state.agents.length} 跨厂商</span>
          </div>
          <div className="metric-note">选回原生模型即自动还原原配置文件</div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>池内可用模型</span>
            <span className="tag tag-accent">{state.groups.length} 路由组</span>
          </div>
          <div className="metric-value tabular">{totalModels}</div>
          <div className="metric-note">
            覆盖 {state.providers.filter((p) => p.kind === 'subscription').length} 个订阅套餐 +{' '}
            {state.providers.filter((p) => p.kind !== 'subscription').length} 个 API / 本机源
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>今日网关请求与开销</span>
            <span className="tag">缓存 78%</span>
          </div>
          <div className="metric-value tabular">{spendDisplay}</div>
          <div className="metric-note tabular">今日已调度 {totalReqToday.toLocaleString()} 次对话轮次</div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>本地隐私脱敏</span>
            <span className={`tag ${state.maskingEnabled ? 'tag-jade' : 'tag-ochre'}`}>
              {state.maskingEnabled ? '防护中' : '已暂停'}
            </span>
          </div>
          <div className="metric-value tabular">
            {localGatewayLive
              ? state.maskAudit.reduce((sum, e) => sum + e.count, 0).toLocaleString()
              : '5,812'}
          </div>
          <div className="metric-note">
            {localGatewayLive
              ? '已在本机阻止的密钥与敏感值总计'
              : '近 7 天已阻止密钥与敏感信息外发'}
          </div>
        </div>
      </section>

      {/* Active Profiles strip */}
      <section style={{ marginBottom: 22 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>全局切换方案 (Profiles)</div>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            一次同步切换所有 Agent 与模型短名单
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          {state.profiles.map((p) => {
            const isActive = state.activeProfileId === p.id;
            return (
              <button
                key={p.id}
                onClick={() => onApplyProfile(p.id)}
                className="surface-card"
                style={{
                  padding: '13px 15px',
                  textAlign: 'left',
                  borderColor: isActive ? 'var(--accent)' : undefined,
                  background: isActive ? 'var(--accent-soft)' : undefined,
                  transition: 'all 150ms',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{p.name}</span>
                  <span className={`tag ${isActive ? 'tag-accent' : ''}`}>{p.tag}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
                  {p.description}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Agents Matrix */}
      <section className="surface-card" style={{ marginBottom: 20, overflow: 'hidden' }}>
        <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="surface-card-title">已检测到的 Coding Agents</h2>
            <div className="surface-card-sub">
              点击任意模型单元格可跨厂商切换；点击行末 Diff 可随时查看对原配置文件的精确改动
            </div>
          </div>
          <div style={{ position: 'relative', width: 250 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
              }}
            />
            <input
              className="input"
              style={{ paddingLeft: 32, height: 32 }}
              placeholder="筛选 Agent 或模型…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="agent-table">
            <thead>
              <tr>
                <th>Agent 与版本</th>
                <th>原生协议</th>
                <th>当前调度模型</th>
                <th>推理强度</th>
                <th>今日调用</th>
                <th style={{ textAlign: 'right' }}>配置操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredAgents.map((agent) => {
                const isGroup = agent.currentModel.startsWith('group/');
                const isNative = agent.currentModel === agent.nativeModel;
                const hasUpdate = agent.version !== agent.latestVersion;
                const initials = agent.name
                  .split(' ')
                  .map((w) => w[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase();

                return (
                  <tr
                    key={agent.id}
                    style={{
                      background:
                        selectedDiffAgentId === agent.id ? 'var(--bg-surface-hover)' : undefined,
                    }}
                  >
                    <td>
                      <div className="agent-name-cell">
                        <div className="agent-monogram">{initials}</div>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span>{agent.name}</span>
                            {localGatewayLive && (
                              <span className={`tag ${agent.installed ? 'tag-jade' : ''}`}>
                                {agent.installed ? '本机已就绪' : '未检测'}
                              </span>
                            )}
                            {hasUpdate && (
                              <span className="tag tag-ochre" title={`可更新至 ${agent.latestVersion}`}>
                                可升 {agent.latestVersion}
                              </span>
                            )}
                          </div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                            {agent.configPath} · v{agent.version}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td>
                      <span className="tag tag-cerulean tag-mono">
                        {protocolLabel(agent.protocol)}
                      </span>
                    </td>

                    <td>
                      <button
                        id={`agent-model-${agent.id}`}
                        className={`model-trigger ${isGroup ? 'model-trigger-group' : ''}`}
                        onClick={() => {
                          setSelectedDiffAgentId(agent.id);
                          onOpenPicker(agent.id);
                        }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          {isGroup ? (
                            <GitBranch size={13} color="var(--accent)" />
                          ) : (
                            <Sparkles size={13} color="var(--ink-muted)" />
                          )}
                          <span>{agent.currentModel}</span>
                        </span>
                        <ChevronDown size={13} color="var(--ink-muted)" />
                      </button>
                    </td>

                    <td>
                      <div className="segmented">
                        {EFFORTS.map((eff) => (
                          <button
                            key={eff}
                            className={`segmented-btn ${agent.reasoningEffort === eff ? 'active' : ''}`}
                            style={{ padding: '3px 7px', fontSize: 11 }}
                            onClick={() => {
                              setSelectedDiffAgentId(agent.id);
                              onSetEffort(agent.id, eff);
                            }}
                          >
                            {eff}
                          </button>
                        ))}
                      </div>
                    </td>

                    <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{agent.requestsToday} 轮</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {(agent.tokensToday / 1_000_000).toFixed(2)}M tok
                      </div>
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          className={`btn btn-sm ${selectedDiffAgentId === agent.id ? 'btn-primary' : ''}`}
                          onClick={() => setSelectedDiffAgentId(agent.id)}
                          title="查看精确配置 Diff"
                        >
                          <FileDiff size={13} />
                          <span>Diff</span>
                        </button>
                        {!isNative && (
                          <button
                            className="btn btn-sm btn-ghost"
                            onClick={() => {
                              setSelectedDiffAgentId(agent.id);
                              onRestoreNative(agent.id);
                            }}
                            title="恢复原生模型与配置"
                          >
                            <RotateCcw size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Surgical Config Diff Inspector */}
      {diffAgent && (
        <section className="surface-card">
          <div className="surface-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Code2 size={16} color="var(--accent)" />
              <div>
                <h3 className="surface-card-title">
                  外科手术式原子配置预览 · {diffAgent.name}
                </h3>
                <div className="surface-card-sub mono">
                  {diffAgent.configPath} ({diffAgent.configFormat.toUpperCase()}) · 仅改动受控键，保留原注释与键顺序
                </div>
              </div>
            </div>
            <button
              className="btn btn-sm"
              onClick={() =>
                onCopyText(
                  diffLines.map((l) => l.text).join('\n'),
                  `已复制 ${diffAgent.configPath} 变更预览`
                )
              }
            >
              <Copy size={13} />
              <span>复制 Diff</span>
            </button>
          </div>
          <div className="surface-card-body">
            <pre className="diff-block">
              {diffLines.map((line, idx) => (
                <span
                  key={idx}
                  className={`diff-line ${
                    line.type === 'add'
                      ? 'add'
                      : line.type === 'del'
                        ? 'del'
                        : line.type === 'comment'
                          ? 'comment'
                          : ''
                  }`}
                >
                  {line.text || ' '}
                </span>
              ))}
            </pre>
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
};
