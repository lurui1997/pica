import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Copy, Sparkles, TrendingDown } from 'lucide-react';
import { buildFidelityLedger } from '../../../server/fidelity';
import {
  computePrefixHash,
  rawPrefixHash,
} from '../../../server/prefix';
import { parseIncomingRequest } from '../../../server/translator';
import type { RequestTrace } from '../../../server/trace';
import {
  computeCacheSavingsUsd,
  computeRequestCostUsd,
} from '../../../server/usageTap';
import { picaApi } from '../../services/api';
import type { PicaState } from '../../types/pica';

interface InsightsViewProps {
  state: PicaState;
  interactiveDrill: boolean;
  localGatewayLive: boolean;
  gatewayBaseUrl: string;
  onCopyText: (text: string, label: string) => void;
}

const DEMO_TOOLS_A = [
  {
    name: 'read_file',
    description: 'read',
    parameters: { type: 'object', properties: { path: { type: 'string' }, encoding: { type: 'string' } } },
  },
];
const DEMO_TOOLS_B = [
  {
    description: 'read',
    name: 'read_file',
    parameters: { properties: { encoding: { type: 'string' }, path: { type: 'string' } }, type: 'object' },
  },
];

function buildDemoTraces(): RequestTrace[] {
  const req = parseIncomingRequest('anthropic-messages', {
    model: 'deepseek/deepseek-v4-pro',
    system: [{ type: 'text', text: 'sys', cache_control: { type: 'ephemeral' } }],
    thinking: { type: 'enabled', budget_tokens: 8000 },
    messages: [
      {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'plan', signature: 'sig_demo' }],
      },
      { role: 'user', content: '继续' },
    ],
  });
  const cost = computeRequestCostUsd({
    protocol: 'openai-chat',
    inputTokens: 1_200_000,
    outputTokens: 180_000,
    cacheReadTokens: 800_000,
    cacheWriteTokens: 0,
    inputPricePerM: 0.27,
    outputPricePerM: 1.1,
    cacheReadPricePerM: 0.07,
  });
  const savings = computeCacheSavingsUsd({
    protocol: 'openai-chat',
    cacheReadTokens: 800_000,
    inputPricePerM: 0.27,
    cacheReadPricePerM: 0.07,
  });
  return [
    {
      id: 'tr_demo_hit',
      timestamp: new Date().toISOString(),
      sourceProtocol: 'anthropic-messages',
      targetProtocol: 'openai-chat',
      model: 'deepseek/deepseek-v4-pro',
      providerId: 'deepseek',
      routingDecision: 'intent · 工具调用续轮锁定',
      failoverChain: [
        { providerId: 'deepseek', modelSlug: 'deepseek/deepseek-v4-pro', status: 200, summary: '上游成功', outcome: 'success' },
      ],
      fidelity: buildFidelityLedger('anthropic-messages', 'openai-chat', req),
      cacheAffinity: {
        prefixHash: computePrefixHash({ system: 'sys', tools: DEMO_TOOLS_A, messages: [{ role: 'user', text: '继续' }] }),
        status: 'hit',
        pinReason: '工具续轮锁定原模型',
        changeCause: 'none',
      },
      usage: {
        inputTokens: 1_200_000,
        outputTokens: 180_000,
        cacheReadTokens: 800_000,
        cacheWriteTokens: 0,
        usageSource: 'measured',
        costUsd: cost,
        cacheSavingsUsd: savings,
      },
      maskedCount: 1,
    },
    {
      id: 'tr_demo_429',
      timestamp: new Date().toISOString(),
      sourceProtocol: 'openai-chat',
      targetProtocol: 'anthropic-messages',
      model: 'kimi/kimi-k3',
      providerId: 'kimi',
      routingDecision: 'order',
      failoverChain: [
        {
          providerId: 'deepseek',
          modelSlug: 'deepseek/deepseek-v4-pro',
          errorClass: 'rate_limit',
          status: 429,
          cooldownSec: 45,
          summary: 'rate limit hit',
          outcome: 'failover',
        },
        { providerId: 'kimi', modelSlug: 'kimi/kimi-k3', status: 200, summary: '转移到 kimi ✓', outcome: 'success' },
      ],
      fidelity: buildFidelityLedger('openai-chat', 'anthropic-messages', parseIncomingRequest('openai-chat', { model: 'kimi', messages: [{ role: 'user', content: 'hi' }] })),
      cacheAffinity: { prefixHash: '9af1c0d2e3b4a596', status: 'miss', changeCause: 'model_switched' },
      usage: {
        inputTokens: 640,
        outputTokens: 90,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        usageSource: 'estimated',
        costUsd: 0.0004,
        cacheSavingsUsd: 0,
      },
      maskedCount: 0,
    },
    {
      id: 'tr_demo_ctx',
      timestamp: new Date().toISOString(),
      sourceProtocol: 'openai-responses',
      targetProtocol: 'openai-responses',
      model: 'codex/gpt-5.4',
      providerId: 'codex',
      routingDecision: 'direct',
      failoverChain: [
        {
          providerId: 'codex',
          modelSlug: 'codex/gpt-5.4',
          errorClass: 'context_overflow',
          status: 502,
          summary: 'maximum context length exceeded',
          outcome: 'returned_error',
        },
      ],
      fidelity: buildFidelityLedger('openai-responses', 'openai-responses', parseIncomingRequest('openai-responses', { model: 'gpt', input: [] })),
      cacheAffinity: { prefixHash: 'aa11bb22cc33dd44', status: 'miss', changeCause: 'history_changed' },
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        usageSource: 'estimated',
        costUsd: 0,
        cacheSavingsUsd: 0,
      },
      maskedCount: 0,
    },
  ];
}

export const InsightsView: React.FC<InsightsViewProps> = ({
  state,
  interactiveDrill,
  localGatewayLive,
  gatewayBaseUrl,
  onCopyText,
}) => {
  const rate = state.currency === 'CNY' ? 7.22 : 1;
  const symbol = state.currency === 'CNY' ? '¥' : '$';
  const fmtMoney = (usd: number) => {
    const n = usd * rate;
    const digits = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
    return `${symbol}${n.toFixed(digits)}`;
  };

  const totalCost7d = state.usageHistory.reduce((a, d) => a + d.costUsd, 0);
  const totalInput7d = state.usageHistory.reduce((a, d) => a + d.inputM, 0);
  const totalCache7d = state.usageHistory.reduce((a, d) => a + d.cacheReadM, 0);
  const totalReasoning7d = state.usageHistory.reduce((a, d) => a + d.reasoningM, 0);
  const cacheHitRate = Math.round((totalCache7d / Math.max(1, totalInput7d)) * 100);
  const maxInput = Math.max(...state.usageHistory.map((d) => d.inputM + d.outputM), 1);

  const soonestResetProvider = state.providers
    .filter((p) => p.kind === 'subscription' && p.quotaResetInMinutes != null)
    .sort((a, b) => (a.quotaResetInMinutes ?? 999) - (b.quotaResetInMinutes ?? 999))[0];

  const [shuffleKeys, setShuffleKeys] = useState(false);
  const [traces, setTraces] = useState<RequestTrace[]>(() => buildDemoTraces());
  const [openTraceId, setOpenTraceId] = useState<string | null>(null);
  const [causeHint, setCauseHint] = useState<string | null>(null);

  useEffect(() => {
    if (!localGatewayLive) {
      setTraces(buildDemoTraces());
      return;
    }
    void picaApi
      .getTraces(gatewayBaseUrl, {
        tenantId: state.activeTenantId,
        projectId: state.activeProjectId,
        role: state.activeRole,
      })
      .then((res) => {
        const live = (res.traces ?? []) as RequestTrace[];
        setTraces(live.length > 0 ? live : buildDemoTraces());
      })
      .catch(() => setTraces(buildDemoTraces()));
  }, [localGatewayLive, gatewayBaseUrl, state.activeTenantId, state.activeProjectId, state.activeRole]);

  const tools = shuffleKeys ? DEMO_TOOLS_B : DEMO_TOOLS_A;
  const rawHash = rawPrefixHash({ system: 'sys', tools, messages: [{ role: 'user', text: '继续' }] });
  const stableHash = computePrefixHash({
    system: 'sys',
    tools,
    messages: [{ role: 'user', text: '继续' }],
    normalizeTools: true,
  });
  const baselineStable = computePrefixHash({
    system: 'sys',
    tools: DEMO_TOOLS_A,
    messages: [{ role: 'user', text: '继续' }],
    normalizeTools: true,
  });

  const cacheSavings = traces.reduce((sum, t) => sum + (t.usage.cacheSavingsUsd || 0), 0);
  const measuredCount = traces.filter((t) => t.usage.usageSource === 'measured').length;

  const timeline = useMemo(
    () =>
      traces.slice(0, 12).map((t) => ({
        id: t.id,
        status: t.cacheAffinity.status,
        cause: t.cacheAffinity.changeCause,
      })),
    [traces]
  );

  const exportTraces = () => {
    const blob = new Blob([JSON.stringify({ traces }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pica-traces.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">用量、额度与预算，一眼可核。</h1>
          <p className="page-hero-desc">
            按项目、运行时与上游套餐核算 Token 与花费。实测用量与估算用量分开标记，缓存节省按供应商账单语义计算。
          </p>
        </div>
        <div className="page-hero-actions">
          {interactiveDrill && <span className="tag tag-ochre">交互演练 · 未连接本机网关</span>}
          <button className="btn btn-sm" onClick={exportTraces}>
            导出 JSON Traces
          </button>
        </div>
      </div>

      {soonestResetProvider && (
        <div
          className="surface-card"
          style={{
            padding: '13px 17px',
            marginBottom: 20,
            background: 'var(--accent-soft)',
            borderColor: 'var(--accent-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Clock size={16} color="var(--accent)" />
            <span style={{ fontSize: 13 }}>
              <strong>重置提醒：</strong>
              {soonestResetProvider.name} 距离窗口重置仅剩{' '}
              <strong className="tabular">{soonestResetProvider.quotaResetInMinutes} 分钟</strong>，
              当前仍有 <strong className="tabular">{100 - (soonestResetProvider.quotaUsedPct ?? 0)}%</strong>{' '}
              额度剩余。调度策略已优先消耗即将重置的额度。
            </span>
          </div>
          <span className="tag tag-accent">Reset-Aware 激活中</span>
        </div>
      )}

      <section className="metrics-strip">
        <div className="metric-cell">
          <div className="metric-label">
            <span>近 7 天折算花费</span>
            <span className="tag tag-jade">
              <TrendingDown size={11} /> 节省 64%
            </span>
          </div>
          <div className="metric-value tabular">{fmtMoney(totalCost7d)}</div>
          <div className="metric-note">缓存为你省下 {fmtMoney(cacheSavings)}</div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>提示词缓存命中率</span>
            <span className={`tag ${measuredCount > 0 ? 'tag-jade' : 'tag-ochre'}`}>
              {measuredCount > 0 ? '实测' : '估算'}
            </span>
          </div>
          <div className="metric-value tabular">{cacheHitRate}%</div>
          <div className="metric-note tabular">
            {totalCache7d.toFixed(1)}M / {totalInput7d.toFixed(1)}M 输入 Token 命中缓存
          </div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>深度推理 Token</span>
            <span className="tag">7 天累计</span>
          </div>
          <div className="metric-value tabular">{totalReasoning7d.toFixed(1)}M</div>
          <div className="metric-note">自动保留 thinking 签名与多轮推理状态</div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>请求轨迹</span>
            <span className="tag tag-mono">{traces.length}</span>
          </div>
          <div className="metric-value tabular">{traces.length}</div>
          <div className="metric-note">最近请求的路由、保真与成本账本</div>
        </div>
      </section>

      <section className="surface-card" style={{ marginBottom: 22 }}>
        <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="surface-card-title">缓存亲和时序条</h2>
            <div className="surface-card-sub">青绿为命中，琥珀/朱红为未命中；点击可查看原因</div>
          </div>
          <button
            className={`btn btn-sm ${shuffleKeys ? 'btn-accent' : ''}`}
            onClick={() => setShuffleKeys((v) => !v)}
          >
            打乱工具定义键序测试
          </button>
        </div>
        <div className="surface-card-body">
          <div className="cache-timeline">
            {timeline.map((cell) => (
              <button
                key={cell.id}
                className={`cache-cell cache-${cell.status}`}
                title={cell.cause}
                onClick={() => setCauseHint(`${cell.status} · ${cell.cause}`)}
              />
            ))}
          </div>
          {causeHint && <div className="metric-note" style={{ marginTop: 8 }}>{causeHint}</div>}
          <div className="grid-2" style={{ marginTop: 14 }}>
            <div>
              <div className="metric-note">普通网关 raw prefix hash</div>
              <div className="mono">{rawHash}</div>
              <div className="metric-note">
                {shuffleKeys ? '键序被打乱 → 普通网关会 cache miss' : '尚未打乱键序'}
              </div>
            </div>
            <div>
              <div className="metric-note">Pica stableJSON normalized prefix hash</div>
              <div className="mono">{stableHash}</div>
              <div className="metric-note">
                {stableHash === baselineStable ? '归一化后仍命中同一前缀' : '前缀已变化'}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="surface-card" style={{ marginBottom: 22 }}>
        <div className="surface-card-header">
          <div>
            <h2 className="surface-card-title">请求轨迹（Request Traces）</h2>
            <div className="surface-card-sub">点击一行展开路由转移、保真账本、缓存前缀与实测/估算成本</div>
          </div>
        </div>
        <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {traces.map((trace) => {
            const open = openTraceId === trace.id;
            const lastFail = trace.failoverChain.find((a) => a.outcome !== 'success');
            return (
              <div key={trace.id} className="trace-row">
                <button className="trace-row-head" onClick={() => setOpenTraceId(open ? null : trace.id)}>
                  <span className="mono">{trace.model}</span>
                  <span className="tag">{trace.sourceProtocol} → {trace.targetProtocol}</span>
                  <span className={`tag ${trace.usage.usageSource === 'measured' ? 'tag-jade' : 'tag-ochre'}`}>
                    {trace.usage.usageSource === 'measured' ? '实测' : '估算'}
                  </span>
                  <span className="mono tabular">{fmtMoney(trace.usage.costUsd)}</span>
                </button>
                {open && (
                  <div className="trace-row-body">
                    <div>
                      路由：{trace.routingDecision}
                      {lastFail
                        ? ` · ${lastFail.providerId} ${lastFail.status ?? ''} → ${lastFail.cooldownSec ? `冷却 ${lastFail.cooldownSec}s → ` : ''}${lastFail.summary}`
                        : ' · 首跳成功'}
                    </div>
                    <div>
                      {trace.failoverChain.some((a) => a.errorClass === 'context_overflow')
                        ? '上下文超长（上游包裹为 502）→ 直接返回 400，未盲目转移'
                        : trace.failoverChain.map((a) => `${a.providerId} ${a.outcome}`).join(' → ')}
                    </div>
                    <div>
                      缓存前缀 {trace.cacheAffinity.prefixHash} · {trace.cacheAffinity.status} · {trace.cacheAffinity.changeCause}
                    </div>
                    <div>
                      保真 dropped={trace.fidelity.droppedCount} · 缓存节省 {fmtMoney(trace.usage.cacheSavingsUsd)}
                    </div>
                    <div className="fidelity-badges">
                      {trace.fidelity.entries.map((e) => (
                        <div key={e.field} className={`fidelity-badge fidelity-${e.status}`}>
                          <span className="mono">{e.field}</span>
                          <span>{e.status}</span>
                          <em>{e.reason}</em>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid-2" style={{ marginBottom: 22 }}>
        <section className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title">近 7 日 Token 与缓存读写趋势</h2>
              <div className="surface-card-sub">深青色为缓存命中读取，浅灰底柱为总输入与输出规模</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <span className="tag tag-accent">缓存读取</span>
              <span className="tag">总输入/输出</span>
            </div>
          </div>
          <div className="surface-card-body">
            <svg viewBox="0 0 520 210" width="100%" style={{ display: 'block' }}>
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 175 - ratio * 150;
                return (
                  <g key={ratio}>
                    <line
                      x1="36"
                      y1={y}
                      x2="506"
                      y2={y}
                      stroke="var(--border-subtle)"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                    />
                    <text
                      x="28"
                      y={y + 4}
                      fontSize="10"
                      textAnchor="end"
                      fontFamily="var(--font-mono)"
                      fill="var(--ink-muted)"
                    >
                      {Math.round(maxInput * ratio)}M
                    </text>
                  </g>
                );
              })}

              {state.usageHistory.map((d, i) => {
                const total = d.inputM + d.outputM;
                const x = 56 + i * 64;
                const totalH = (total / maxInput) * 145;
                const cacheH = (d.cacheReadM / maxInput) * 145;
                return (
                  <g key={d.date}>
                    <rect
                      x={x}
                      y={175 - totalH}
                      width="34"
                      height={Math.max(4, totalH)}
                      rx="6"
                      fill="var(--bg-surface-subtle)"
                      stroke="var(--border-default)"
                    />
                    <rect
                      x={x}
                      y={175 - cacheH}
                      width="34"
                      height={Math.max(4, cacheH)}
                      rx="6"
                      fill="var(--accent)"
                    />
                    <text
                      x={x + 17}
                      y={175 - totalH - 6}
                      fontSize="10"
                      textAnchor="middle"
                      fontFamily="var(--font-mono)"
                      fill="var(--ink-secondary)"
                    >
                      {fmtMoney(d.costUsd)}
                    </text>
                    <text
                      x={x + 17}
                      y="194"
                      fontSize="11"
                      textAnchor="middle"
                      fill="var(--ink-muted)"
                    >
                      {d.date}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </section>

        <section className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title">按 Agent 今日消耗排行</h2>
              <div className="surface-card-sub">订阅池内调用按 ¥0.00 计入实付账单</div>
            </div>
          </div>
          <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {state.agents
              .slice()
              .sort((a, b) => b.tokensToday - a.tokensToday)
              .slice(0, 6)
              .map((a) => {
                const pct = Math.min(100, Math.round((a.tokensToday / 5_000_000) * 100));
                return (
                  <div key={a.id}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
                      <span>
                        <strong>{a.name}</strong>{' '}
                        <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          {a.currentModel}
                        </span>
                      </span>
                      <span className="mono tabular" style={{ fontSize: 12 }}>
                        {(a.tokensToday / 1_000_000).toFixed(2)}M · {fmtMoney(a.spendTodayUsd)}
                      </span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
          </div>
        </section>
      </div>

      <section className="surface-card">
        <div className="surface-card-header">
          <div>
            <h2 className="surface-card-title">近期 Agent 会话与上下文窗口透视</h2>
            <div className="surface-card-sub">
              查看每次对话上下文被系统提示词、MCP 工具定义、缓存前缀与历史消息各自占用了多少
            </div>
          </div>
          <span className="tag">
            <Sparkles size={11} /> 点击一键复制终端续聊命令
          </span>
        </div>

        <div className="surface-card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {state.sessions.map((s) => (
            <div
              key={s.id}
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface-hover)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 3 }}>{s.title}</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="tag">{s.agentName}</span>
                    <span className="tag tag-mono">{s.model}</span>
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      {s.turns} 轮 · {s.updatedAt} · 实付 {fmtMoney(s.costUsd)}
                    </span>
                  </div>
                </div>
                <button
                  className="btn btn-sm"
                  onClick={() => onCopyText(s.resumeCmd, `已复制续聊命令：${s.resumeCmd}`)}
                >
                  <Copy size={12} />
                  <span className="mono">{s.resumeCmd}</span>
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    flex: 1,
                    height: 9,
                    borderRadius: 99,
                    background: 'var(--bg-surface-subtle)',
                    overflow: 'hidden',
                    display: 'flex',
                  }}
                >
                  <div style={{ width: `${s.contextBreakdown.systemPct}%`, background: 'var(--cerulean)' }} title="系统提示词" />
                  <div style={{ width: `${s.contextBreakdown.mcpPct}%`, background: 'var(--ochre)' }} title="MCP 工具定义" />
                  <div style={{ width: `${s.contextBreakdown.cachedPct}%`, background: 'var(--accent)' }} title="已缓存前缀" />
                  <div style={{ width: `${s.contextBreakdown.historyPct}%`, background: 'var(--ink-secondary)' }} title="对话历史" />
                </div>
                <span className="mono tabular" style={{ fontSize: 11.5, color: 'var(--ink-secondary)', minWidth: 96, textAlign: 'right' }}>
                  窗口已用 {s.contextUsedPct}%
                </span>
              </div>
              <div style={{ display: 'flex', gap: 14, marginTop: 6, fontSize: 11, color: 'var(--ink-muted)', flexWrap: 'wrap' }}>
                <span>系统 {s.contextBreakdown.systemPct}%</span>
                <span>MCP 工具 {s.contextBreakdown.mcpPct}%</span>
                <span style={{ color: 'var(--accent)' }}>缓存命中 {s.contextBreakdown.cachedPct}%</span>
                <span>对话历史 {s.contextBreakdown.historyPct}%</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
