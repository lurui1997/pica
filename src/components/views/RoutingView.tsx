import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  Play,
  RefreshCw,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  classifyUpstreamError,
  clientStatusForError,
  shouldFailover,
} from '../../../server/errorClass';
import { simulateRoute, splitModelSlug, type RoutingSimulationResult } from '../../engine/routing';
import type { PicaState, ProviderHealth, RoutingStrategy } from '../../types/pica';

interface RoutingViewProps {
  state: PicaState;
  interactiveDrill: boolean;
  onUpdateStrategy: (groupId: string, strategy: RoutingStrategy) => void;
  onUpdateIntentTarget: (groupId: string, ruleId: string, targetModel: string) => void;
  onSetProviderHealth: (providerId: string, health: ProviderHealth) => void;
}

const STRATEGIES: { id: RoutingStrategy; label: string; summary: string }[] = [
  {
    id: 'intent',
    label: '按意图',
    summary: '每轮先问一次极速分类模型，命中规则后派发并锁定后续所有工具调用轮次。',
  },
  {
    id: 'smart',
    label: '智能重置感知',
    summary: '最先重置窗口的订阅优先消耗，额度宽裕时固定路由保持提示词缓存温热。',
  },
  {
    id: 'order',
    label: '按顺序故障转移',
    summary: '严格按优先级链路请求，429 限流或 5xx 在首字节前无感切到下一节点。',
  },
  {
    id: 'round-robin',
    label: '轮流均衡',
    summary: '在多个订阅与多把 API Key 之间轮询分发，平滑并发峰值。',
  },
  {
    id: 'least-used',
    label: '最少用量优先',
    summary: '实时选取当前额度占用率最低的上游，避免单一账号提前见底。',
  },
];

const SAMPLE_PROMPTS = [
  { label: '简单提问', text: '解释一下 HTTP/3 为什么能解决 TCP 队头阻塞问题？' },
  { label: '编写/修复测试', text: '修复 src/engine/masking.test.ts 里的 Vitest 断言报错，并补齐 Luhn 边界用例' },
  { label: '审阅 PR Diff', text: '帮我 Review 这个 PR diff，重点排查网关并发锁和流式边界漏洞' },
  { label: '复杂架构重构', text: '重构本地多协议网关的架构，支持双向 SSE 工具调用与优雅退避' },
];

export const RoutingView: React.FC<RoutingViewProps> = ({
  state,
  interactiveDrill,
  onUpdateStrategy,
  onUpdateIntentTarget,
  onSetProviderHealth,
}) => {
  const [selectedGroupId, setSelectedGroupId] = useState(state.groups[0]?.id ?? 'coding-intent');
  const [promptInput, setPromptInput] = useState(SAMPLE_PROMPTS[1].text);
  const [roundCounter, setRoundCounter] = useState(1);
  const [turnsCount, setTurnsCount] = useState(1);
  const [classifierCalls, setClassifierCalls] = useState(1);
  const [toolRoundsPinned, setToolRoundsPinned] = useState(0);
  const [lastPinnedModel, setLastPinnedModel] = useState<string | undefined>(undefined);
  const [lastResult, setLastResult] = useState<RoutingSimulationResult | null>(null);
  const [drillNote, setDrillNote] = useState<string | null>(null);

  const group = state.groups.find((g) => g.id === selectedGroupId) ?? state.groups[0];

  const allModelSlugs = useMemo(
    () =>
      state.providers.flatMap((p) =>
        p.models.map((m) => `${p.id}/${m.id}`)
      ),
    [state.providers]
  );

  const liveResult = useMemo(() => {
    if (lastResult && lastResult.groupId === group.id) return lastResult;
    return simulateRoute(group, promptInput, state.providers, roundCounter, false);
  }, [lastResult, group, promptInput, state.providers, roundCounter]);

  const runNewTurn = (overridePrompt?: string) => {
    const text = overridePrompt ?? promptInput;
    if (overridePrompt !== undefined) setPromptInput(overridePrompt);
    const nextRound = roundCounter + 1;
    setRoundCounter(nextRound);
    const res = simulateRoute(group, text, state.providers, nextRound, false);
    setLastResult(res);
    setLastPinnedModel(res.selectedModel);
    setTurnsCount((c) => c + 1);
    if (res.classifierUsed) setClassifierCalls((c) => c + 1);
  };

  const runToolFollowup = () => {
    const pinned = lastPinnedModel ?? liveResult.selectedModel;
    const res = simulateRoute(group, promptInput, state.providers, roundCounter, true, pinned);
    setLastResult(res);
    setToolRoundsPinned((c) => c + 1);
  };

  const activeStrategyInfo = STRATEGIES.find((s) => s.id === group.strategy) ?? STRATEGIES[0];
  const primaryProviderId = splitModelSlug(group.members[0] ?? 'claude/claude-opus-4-6').providerId;
  const primaryProvider = state.providers.find((p) => p.id === primaryProviderId);

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">按任务意图调度，额度不断供。</h1>
          <p className="page-hero-desc">
            调度策略跟着任务与运行时走。多个订阅与 API 编成虚拟模型名（如{' '}
            <code className="mono">group/{group.id}</code>），用来验证意图分类、工具轮次锁定与 429 无感转移。
          </p>
        </div>
        <div className="page-hero-actions">
          {interactiveDrill && <span className="tag tag-ochre">交互演练 · 未连接本机网关</span>}
          {primaryProvider && (
            <button
              id="btn-simulate-429"
              className={`btn ${primaryProvider.health !== 'healthy' ? 'btn-accent' : ''}`}
              onClick={() => {
                onSetProviderHealth(
                  primaryProvider.id,
                  primaryProvider.health === 'healthy' ? 'rate_limited' : 'healthy'
                );
                setLastResult(null);
              }}
            >
              <AlertTriangle size={14} />
              <span>
                {primaryProvider.health === 'healthy'
                  ? `模拟主节点 ${primaryProvider.name} 429 限流`
                  : `恢复 ${primaryProvider.name} 健康`}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Group Selector */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 18, flexWrap: 'wrap' }}>
        {state.groups.map((g) => {
          const active = g.id === group.id;
          return (
            <button
              key={g.id}
              onClick={() => {
                setSelectedGroupId(g.id);
                setLastResult(null);
              }}
              className="surface-card"
              style={{
                padding: '12px 16px',
                textAlign: 'left',
                minWidth: 220,
                flex: 1,
                borderColor: active ? 'var(--accent)' : undefined,
                background: active ? 'var(--accent-soft)' : undefined,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                <span className="mono" style={{ fontWeight: 600, fontSize: 13 }}>
                  group/{g.id}
                </span>
                <span className={`tag ${active ? 'tag-accent' : ''}`}>{g.strategy}</span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 500 }}>{g.name}</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                {g.members.length} 个候选模型 · 默认 {g.defaultModel.split('/').pop()}
              </div>
            </button>
          );
        })}
      </div>

      {/* Strategy Switcher + Live Simulator */}
      <section className="surface-card" style={{ marginBottom: 20 }}>
        <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="surface-card-title">实时路由与故障转移沙盒 · group/{group.id}</h2>
            <div className="surface-card-sub">{activeStrategyInfo.summary}</div>
          </div>
          <div className="segmented">
            {STRATEGIES.map((s) => (
              <button
                key={s.id}
                className={`segmented-btn ${group.strategy === s.id ? 'active' : ''}`}
                onClick={() => {
                  onUpdateStrategy(group.id, s.id);
                  setLastResult(null);
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="surface-card-body">
          {/* Prompt bar + quick presets */}
          <div className="scenario-row">
            <button
              className="btn btn-sm"
              onClick={() => {
                const classified = classifyUpstreamError({ status: 429, body: { error: { message: 'rate limit' } } });
                setDrillNote(
                  `${classified.class} → 冷却 45s → ${shouldFailover(classified.class) ? '转移到下一候选 ✓' : '停止'}`
                );
                if (primaryProvider) onSetProviderHealth(primaryProvider.id, 'rate_limited');
                setLastResult(null);
              }}
            >
              429 限流冷却转移
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                const classified = classifyUpstreamError({
                  status: 502,
                  body: { error: { message: 'maximum context length is 128000 tokens. context_length_exceeded' } },
                });
                setDrillNote(
                  `上下文超长（上游包裹为 502）→ 直接返回 ${clientStatusForError(classified.class, 502)}，未盲目转移`
                );
              }}
            >
              502 包裹上下文超长不盲目转移
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                const classified = classifyUpstreamError({ status: 401, body: { error: { message: 'invalid api key' } } });
                setDrillNote(`无效密钥快速跳过 · ${classified.class} · ${shouldFailover(classified.class) ? '尝试下一把密钥或下一供应商' : ''}`);
              }}
            >
              无效密钥快速跳过
            </button>
          </div>
          {drillNote && <div className="metric-note" style={{ marginBottom: 10 }}>{drillNote}</div>}

          <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
            {SAMPLE_PROMPTS.map((sp) => (
              <button
                key={sp.label}
                className="btn btn-sm"
                onClick={() => runNewTurn(sp.text)}
              >
                <Zap size={12} color="var(--accent)" />
                <span>{sp.label}</span>
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 10, marginBottom: 18, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: '1 1 220px', minWidth: 0, maxWidth: '100%' }}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder="输入任意开发指令，测试路由组会如何分配模型…"
            />
            <button id="btn-run-route" className="btn btn-primary" onClick={() => runNewTurn()}>
              <Play size={13} />
              <span>发送新轮次</span>
            </button>
            <button className="btn" onClick={runToolFollowup} title="模拟同轮工具调用返回，验证无需重新分类">
              <Wrench size={13} />
              <span>模拟工具续轮</span>
            </button>
          </div>

          {/* Animated Topology SVG */}
          <div className="topology-wrap" style={{ marginBottom: 18 }}>
            <svg className="topology-svg" viewBox="0 0 960 230" width="100%" role="img" aria-label="调度拓扑">
              {/* Left node: Agent */}
              <rect x="14" y="74" width="224" height="82" rx="12" fill="var(--bg-surface)" stroke="var(--border-default)" />
              <text x="30" y="103" fontSize="13" fontWeight="600" fill="var(--ink-primary)">Claude Code</text>
              <text x="30" y="123" fontSize="11" fontFamily="var(--font-mono)" fill="var(--ink-muted)">model: group/{group.id}</text>
              <text x="30" y="142" fontSize="11" fill="var(--accent)">Agent 只认单一组名</text>

              {/* Path Agent -> Gateway */}
              <path
                d="M238 115 L332 115"
                stroke="var(--accent)"
                strokeWidth="2.2"
                fill="none"
                className="flow-active"
              />

              {/* Middle node: Pica Gateway */}
              <rect x="332" y="54" width="234" height="122" rx="14" fill="var(--bg-surface)" stroke="var(--accent)" strokeWidth="1.5" />
              <text x="350" y="84" fontSize="13.5" fontWeight="700" fill="var(--ink-primary)">灵鹊网关 · 127.0.0.1:3425</text>
              <text x="350" y="105" fontSize="11.5" fontFamily="var(--font-mono)" fill="var(--accent)">
                策略：{activeStrategyInfo.label}
              </text>
              <text x="350" y="126" fontSize="11" fill="var(--ink-secondary)">
                {liveResult.classifierUsed
                  ? `分类器：${group.classifierModel.split('/').pop()}`
                  : liveResult.failoverCount > 0
                    ? `首字节前已完成 ${liveResult.failoverCount} 次转移`
                    : '提示词缓存保活 · 协议自动互转'}
              </text>
              <text x="350" y="152" fontSize="11" fontFamily="var(--font-mono)" fill="var(--ink-muted)">
                路由耗时 +{liveResult.totalOverheadMs}ms
              </text>

              {/* Right nodes: Candidate upstreams */}
              {group.members.slice(0, 4).map((slug, idx) => {
                const y = 14 + idx * 54;
                const cy = y + 22;
                const isSelected = liveResult.selectedModel === slug;
                const { providerId } = splitModelSlug(slug);
                const prov = state.providers.find((p) => p.id === providerId);
                const isUnhealthy = prov && (!prov.enabled || prov.health !== 'healthy');
                return (
                  <g key={slug}>
                    <path
                      d={`M566 115 C 624 115, 628 ${cy}, 684 ${cy}`}
                      stroke={
                        isSelected
                          ? 'var(--accent)'
                          : isUnhealthy
                            ? 'var(--cinnabar)'
                            : 'var(--border-default)'
                      }
                      strokeWidth={isSelected ? 2.4 : 1.3}
                      strokeDasharray={isUnhealthy ? '4 4' : undefined}
                      fill="none"
                      className={isSelected ? 'flow-active' : undefined}
                    />
                    <rect
                      x="684"
                      y={y}
                      width="262"
                      height="44"
                      rx="10"
                      fill={isSelected ? 'var(--accent-soft)' : 'var(--bg-surface)'}
                      stroke={
                        isSelected
                          ? 'var(--accent)'
                          : isUnhealthy
                            ? 'var(--cinnabar)'
                            : 'var(--border-default)'
                      }
                      strokeWidth={isSelected ? 1.6 : 1}
                    />
                    <text
                      x="700"
                      y={y + 19}
                      fontSize="12"
                      fontWeight={isSelected ? '700' : '500'}
                      fontFamily="var(--font-mono)"
                      fill="var(--ink-primary)"
                    >
                      {slug}
                    </text>
                    <text x="700" y={y + 35} fontSize="10.5" fill={isUnhealthy ? 'var(--cinnabar)' : 'var(--ink-muted)'}>
                      {isSelected
                        ? `✓ 本轮命中 · ${prov?.name ?? providerId}`
                        : isUnhealthy
                          ? `✕ 已跳过 (${prov?.health === 'rate_limited' ? '429 限流' : '不可用'})`
                          : `${prov?.name ?? providerId} · 待命`}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Counters + Step Trace */}
          <div className="grid-2">
            <div>
              <div style={{ display: 'flex', gap: 14, marginBottom: 14, flexWrap: 'wrap' }}>
                <div className="tag tag-mono tabular">{turnsCount} 轮对话</div>
                <div className="tag tag-accent tag-mono tabular">{classifierCalls} 次询问分类模型</div>
                <div className="tag tag-jade tag-mono tabular">{toolRoundsPinned} 个工具轮次锁定原模型</div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {liveResult.steps.map((st, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background:
                        st.status === 'selected'
                          ? 'var(--jade-soft)'
                          : st.status === 'warn'
                            ? 'var(--ochre-soft)'
                            : 'var(--bg-surface-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      {st.status === 'selected' ? (
                        <CheckCircle2 size={15} color="var(--jade)" style={{ marginTop: 2 }} />
                      ) : st.status === 'warn' ? (
                        <RefreshCw size={15} color="var(--ochre)" style={{ marginTop: 2 }} />
                      ) : (
                        <ArrowRight size={15} color="var(--ink-muted)" style={{ marginTop: 2 }} />
                      )}
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600 }}>{st.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{st.detail}</div>
                      </div>
                    </div>
                    <span className="mono tabular" style={{ fontSize: 11, color: 'var(--ink-muted)', flexShrink: 0 }}>
                      +{st.latencyMs}ms
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Intent Rules Editor */}
            <div className="surface-card" style={{ padding: 15, boxShadow: 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13.5 }}>
                  <GitBranch size={14} color="var(--accent)" />
                  <span>意图路由规则表</span>
                </div>
                <span className="tag tag-mono">分类器: {group.classifierModel.split('/').pop()}</span>
              </div>

              {group.intentRules.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', padding: '16px 4px' }}>
                  当前路由组采用「{activeStrategyInfo.label}」策略，无需编写意图规则。切换至{' '}
                  <strong className="mono">group/coding-intent</strong> 可编辑自然语言意图规则。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {group.intentRules.map((rule) => (
                    <div
                      key={rule.id}
                      style={{
                        padding: '10px 11px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-surface-subtle)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 12.5 }}>{rule.label}</span>
                        <select
                          className="select mono"
                          style={{ width: 205, padding: '4px 8px', fontSize: 11.5 }}
                          value={rule.targetModel}
                          onChange={(e) => {
                            onUpdateIntentTarget(group.id, rule.id, e.target.value);
                            setLastResult(null);
                          }}
                        >
                          {allModelSlugs.map((slug) => (
                            <option key={slug} value={slug}>
                              {slug}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        触发示例：{rule.keywords.slice(0, 5).join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
