import React from 'react';
import { ChevronRight, ShieldCheck, X } from 'lucide-react';
import type { PicaState } from '../types/pica';
import { PicaLogo } from './PicaLogo';

interface MenuBarPopoverProps {
  state: PicaState;
  onClose: () => void;
  onPickAgentModel: (agentId: string) => void;
  onApplyProfile: (profileId: string) => void;
  onToggleMasking: () => void;
}

export const MenuBarPopover: React.FC<MenuBarPopoverProps> = ({
  state,
  onClose,
  onPickAgentModel,
  onApplyProfile,
  onToggleMasking,
}) => {
  return (
    <div className="menubar-popover" role="dialog" aria-label="灵鹊菜单栏面板">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 14px',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <PicaLogo size={22} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.2 }}>
              灵鹊菜单栏
            </div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              127.0.0.1:{state.gatewayPort} · 在线
            </div>
          </div>
        </div>
        <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="关闭菜单栏">
          <X size={14} />
        </button>
      </div>

      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--border-subtle)' }}>
        <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginBottom: 6 }}>
          一键切换方案
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {state.profiles.map((p) => (
            <button
              key={p.id}
              className={`btn btn-sm ${state.activeProfileId === p.id ? 'btn-primary' : ''}`}
              onClick={() => onApplyProfile(p.id)}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <div style={{ padding: '8px 8px' }}>
        <div
          style={{
            fontSize: 11,
            color: 'var(--ink-muted)',
            padding: '4px 8px 6px',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <span>已安装的 Agent ({state.agents.length})</span>
          <span>点击切换模型</span>
        </div>

        {state.agents.slice(0, 7).map((agent) => {
          const isGroup = agent.currentModel.startsWith('group/');
          return (
            <button
              key={agent.id}
              onClick={() => onPickAgentModel(agent.id)}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 9px',
                borderRadius: 'var(--radius-sm)',
                transition: 'background 140ms',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-surface-subtle)')}
              onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
            >
              <span style={{ fontSize: 13, fontWeight: 500 }}>{agent.name}</span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11.5,
                  color: isGroup ? 'var(--accent)' : 'var(--ink-secondary)',
                }}
              >
                <span>{agent.currentModel}</span>
                <ChevronRight size={13} />
              </span>
            </button>
          );
        })}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '11px 14px',
          borderTop: '1px solid var(--border-subtle)',
          background: 'var(--bg-surface-subtle)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
          <ShieldCheck size={14} color="var(--accent)" />
          <span>本地隐私脱敏保护</span>
        </div>
        <button
          className={`switch ${state.maskingEnabled ? 'on' : ''}`}
          onClick={onToggleMasking}
          aria-label="切换本地隐私脱敏"
        >
          <span className="switch-knob" />
        </button>
      </div>
    </div>
  );
};
