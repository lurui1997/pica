import React, { useMemo, useState } from 'react';
import { Check, GitBranch, RotateCcw, Search, Sparkles, X } from 'lucide-react';
import type { AgentItem, PicaState } from '../types/pica';

interface ModelPickerModalProps {
  agent: AgentItem;
  state: PicaState;
  onSelect: (modelSlug: string) => void;
  onRestoreNative: () => void;
  onClose: () => void;
}

export const ModelPickerModal: React.FC<ModelPickerModalProps> = ({
  agent,
  state,
  onSelect,
  onRestoreNative,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | 'group' | 'subscription' | 'api' | 'local'>('all');

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const groups = state.groups.map((g) => ({
      slug: `group/${g.id}`,
      title: g.name,
      subtitle: `${g.strategy} · ${g.members.length} 个上游模型`,
      kind: 'group' as const,
      badge: '路由组',
      meta: g.resetAware ? '重置感知' : '故障转移',
    }));

    const models = state.providers
      .filter((p) => p.enabled)
      .flatMap((p) =>
        p.models.map((m) => ({
          slug: `${p.id}/${m.id}`,
          title: m.name,
          subtitle: `${p.name} · ${m.contextK}K 上下文`,
          kind: p.kind,
          badge:
            p.kind === 'subscription' ? '订阅套餐' : p.kind === 'local' ? '本机' : 'API',
          meta:
            m.inputPricePerM === 0
              ? '套餐内 / 免费'
              : `$${m.inputPricePerM} / $${m.outputPricePerM} per 1M`,
        }))
      );

    return [...groups, ...models].filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (!q) return true;
      return (
        item.slug.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q)
      );
    });
  }, [query, filterKind, state.groups, state.providers]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="选择模型">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '15px 18px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>
              为 {agent.name} 选择模型
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              {agent.configPath} · 当前 {agent.currentModel}
            </div>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="关闭弹窗">
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div style={{ position: 'relative', marginBottom: 10 }}>
            <Search
              size={15}
              style={{
                position: 'absolute',
                left: 11,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
              }}
            />
            <input
              autoFocus
              className="input"
              style={{ paddingLeft: 34 }}
              placeholder="搜索模型名、供应商或路由组（如 deepseek / kimi / opus / group）…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div className="segmented">
              {(
                [
                  ['all', '全部'],
                  ['group', '路由组'],
                  ['subscription', '订阅套餐'],
                  ['api', 'API 供应商'],
                  ['local', '本机'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  className={`segmented-btn ${filterKind === k ? 'active' : ''}`}
                  onClick={() => setFilterKind(k)}
                >
                  {label}
                </button>
              ))}
            </div>

            {agent.currentModel !== agent.nativeModel && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  onRestoreNative();
                  onClose();
                }}
              >
                <RotateCcw size={12} />
                <span>恢复原生 ({agent.nativeModel.split('/').pop()})</span>
              </button>
            )}
          </div>
        </div>

        <div style={{ overflowY: 'auto', padding: '10px 12px', flex: 1 }}>
          {options.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--ink-muted)' }}>
              没有匹配的模型，试试换一个关键词。
            </div>
          ) : (
            options.map((opt) => {
              const active = agent.currentModel === opt.slug;
              return (
                <button
                  key={opt.slug}
                  onClick={() => {
                    onSelect(opt.slug);
                    onClose();
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-sm)',
                    border: active
                      ? '1px solid var(--accent-border)'
                      : '1px solid transparent',
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    marginBottom: 4,
                    textAlign: 'left',
                  }}
                  onMouseEnter={(e) => {
                    if (!active) e.currentTarget.style.background = 'var(--bg-surface-subtle)';
                  }}
                  onMouseLeave={(e) => {
                    if (!active) e.currentTarget.style.background = 'transparent';
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      {opt.kind === 'group' ? (
                        <GitBranch size={13} color="var(--accent)" />
                      ) : (
                        <Sparkles size={13} color="var(--ink-muted)" />
                      )}
                      <span className="mono" style={{ fontSize: 13, fontWeight: 600 }}>
                        {opt.slug}
                      </span>
                      <span
                        className={`tag ${
                          opt.kind === 'group'
                            ? 'tag-accent'
                            : opt.kind === 'subscription'
                              ? 'tag-jade'
                              : ''
                        }`}
                      >
                        {opt.badge}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {opt.title} · {opt.subtitle}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                    <span className="mono tabular" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                      {opt.meta}
                    </span>
                    {active && <Check size={16} color="var(--accent)" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
