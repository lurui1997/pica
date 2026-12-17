import React, { useMemo, useState } from 'react';
import { ArrowRight, Search, X } from 'lucide-react';
import type { NavSection, PicaState } from '../types/pica';

interface CommandPaletteProps {
  state: PicaState;
  onNavigate: (section: NavSection) => void;
  onApplyProfile: (profileId: string) => void;
  onToggleTheme: () => void;
  onToggleCli: () => void;
  onPickAgent: (agentId: string) => void;
  onOpenWelcome: () => void;
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  state,
  onNavigate,
  onApplyProfile,
  onToggleTheme,
  onToggleCli,
  onPickAgent,
  onOpenWelcome,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const base = [
      { id: 'nav-welcome', group: '导航', label: '前往 · 产品入口', run: onOpenWelcome },
      { id: 'nav-quickstart', group: '导航', label: '前往 · 快速上手 / 本地接入指南', run: () => onNavigate('quickstart') },
      { id: 'nav-gateway', group: '导航', label: '前往 · 协议翻译与网关（协议互转 / 中间件）', run: () => onNavigate('gateway') },
      { id: 'nav-routing', group: '导航', label: '前往 · 模型路由与故障转移（智能调度）', run: () => onNavigate('routing') },
      { id: 'nav-masking', group: '导航', label: '前往 · 隐私脱敏', run: () => onNavigate('masking') },
      { id: 'nav-providers', group: '导航', label: '前往 · 供应商与模型', run: () => onNavigate('providers') },
      { id: 'nav-agents', group: '导航', label: '前往 · Agent 接入（多运行时）', run: () => onNavigate('agents') },
      { id: 'nav-workspace', group: '导航', label: '前往 · 人机协作看板（HITL / 项目管理）', run: () => onNavigate('workspace') },
      { id: 'nav-tenants', group: '导航', label: '前往 · 多租户与 RBAC', run: () => onNavigate('tenants') },
      { id: 'nav-remote', group: '导航', label: '前往 · 零信任远程访问与隧道', run: () => onNavigate('remote') },
      { id: 'nav-insights', group: '导航', label: '前往 · 洞察与审计（用量）', run: () => onNavigate('insights') },
      { id: 'nav-library', group: '导航', label: '前往 · 资料库', run: () => onNavigate('library') },
      ...state.profiles.map((p) => ({
        id: `prof-${p.id}`,
        group: '切换方案',
        label: `应用全局方案「${p.name}」— ${p.description}`,
        run: () => onApplyProfile(p.id),
      })),
      ...state.agents.map((a) => ({
        id: `agent-${a.id}`,
        group: '切换 Agent 模型',
        label: `为 ${a.name} 更换模型（当前 ${a.currentModel}）`,
        run: () => onPickAgent(a.id),
      })),
      {
        id: 'act-theme',
        group: '快捷操作',
        label: `切换外观主题（当前：${state.theme === 'light' ? '宣纸浅色' : '夜羽深色'}）`,
        run: onToggleTheme,
      },
      {
        id: 'act-cli',
        group: '快捷操作',
        label: '打开 / 折叠内置 pica CLI 终端',
        run: onToggleCli,
      },
    ];
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (it) =>
        it.label.toLowerCase().includes(q) ||
        it.group.includes(q) ||
        it.id.toLowerCase().includes(q)
    );
  }, [query, state, onNavigate, onApplyProfile, onPickAgent, onOpenWelcome, onToggleTheme, onToggleCli]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="命令面板">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '13px 16px',
            borderBottom: '1px solid var(--border-subtle)',
          }}
        >
          <Search size={16} color="var(--ink-muted)" />
          <input
            autoFocus
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 14 }}
            placeholder="输入命令、页面、方案或 Agent 名称…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && items[0]) {
                items[0].run();
                onClose();
              }
              if (e.key === 'Escape') onClose();
            }}
          />
          <button className="btn btn-icon btn-ghost" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div style={{ overflowY: 'auto', padding: '8px 10px', maxHeight: 420 }}>
          {items.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                item.run();
                onClose();
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '9px 11px',
                borderRadius: 'var(--radius-sm)',
                textAlign: 'left',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-surface-subtle)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <span className="tag">{item.group}</span>
                <span
                  style={{
                    fontSize: 13,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.label}
                </span>
              </div>
              <ArrowRight size={13} color="var(--ink-muted)" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
