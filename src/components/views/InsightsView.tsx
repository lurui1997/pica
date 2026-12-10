import React from 'react';
import { Clock, Copy, Sparkles, TrendingDown } from 'lucide-react';
import type { PicaState } from '../../types/pica';

interface InsightsViewProps {
  state: PicaState;
  onCopyText: (text: string, label: string) => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({ state, onCopyText }) => {
  const rate = state.currency === 'CNY' ? 7.22 : 1;
  const symbol = state.currency === 'CNY' ? '¥' : '$';
  const fmtMoney = (usd: number) => `${symbol}${(usd * rate).toFixed(2)}`;

  const totalCost7d = state.usageHistory.reduce((a, d) => a + d.costUsd, 0);
  const totalInput7d = state.usageHistory.reduce((a, d) => a + d.inputM, 0);
  const totalCache7d = state.usageHistory.reduce((a, d) => a + d.cacheReadM, 0);
  const totalReasoning7d = state.usageHistory.reduce((a, d) => a + d.reasoningM, 0);
  const cacheHitRate = Math.round((totalCache7d / Math.max(1, totalInput7d)) * 100);
  const maxInput = Math.max(...state.usageHistory.map((d) => d.inputM + d.outputM), 1);

  const soonestResetProvider = state.providers
    .filter((p) => p.kind === 'subscription' && p.quotaResetInMinutes != null)
    .sort((a, b) => (a.quotaResetInMinutes ?? 999) - (b.quotaResetInMinutes ?? 999))[0];

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">每一枚 Token，清清楚楚。</h1>
          <p className="page-hero-desc">
            按 Agent、上游套餐与会话核算 Input、Cache 命中、推理 Token 与折算花费；
            订阅额度即将重置且余额充裕时提前提醒，不浪费每一分订阅费。
          </p>
        </div>
        <div className="page-hero-actions">
          <span className="tag tag-jade">OTLP 可观测导出就绪</span>
        </div>
      </div>

      {/* Quota Reset Smart Reminder Banner */}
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
              额度剩余。智能路由已自动优先调度该套餐。
            </span>
          </div>
          <span className="tag tag-accent">Reset-Aware 激活中</span>
        </div>
      )}

      {/* 4 Key Metrics */}
      <section className="metrics-strip">
        <div className="metric-cell">
          <div className="metric-label">
            <span>近 7 天折算花费</span>
            <span className="tag tag-jade">
              <TrendingDown size={11} /> 节省 64%
            </span>
          </div>
          <div className="metric-value tabular">{fmtMoney(totalCost7d)}</div>
          <div className="metric-note">订阅池 + 意图路由显著摊薄 API 开销</div>
        </div>

        <div className="metric-cell">
          <div className="metric-label">
            <span>提示词缓存命中率</span>
            <span className="tag tag-accent">保活生效</span>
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
            <span>高价值会话记录</span>
            <span className="tag">一键续聊</span>
          </div>
          <div className="metric-value tabular">{state.sessions.length}</div>
          <div className="metric-note">支持终端一键 resume 与上下文成分分析</div>
        </div>
      </section>

      {/* Editorial 7-day SVG Bar Chart + Per-Agent Spend */}
      <div className="grid-2" style={{ marginBottom: 22 }}>
        <section className="surface-card">
          <div className="surface-card-header">
            <div>
              <h2 className="surface-card-title">近 7 日 Token 与缓存读写趋势</h2>
              <div className="surface-card-sub">深青色为缓存命中读取，炭墨色为新增输入与输出</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <span className="tag tag-accent">缓存读取</span>
              <span className="tag">新增 Token</span>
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

      {/* Sessions & Context Window Occupancy */}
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

              {/* Context window stacked bar */}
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
