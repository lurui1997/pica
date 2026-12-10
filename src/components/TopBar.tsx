import React from 'react';
import { Command, Menu, PanelTop, Terminal } from 'lucide-react';
import type { NavSection, PicaState } from '../types/pica';

const SECTION_META: Record<NavSection, { title: string; subtitle: string }> = {
  agents: {
    title: 'Agent 控制中心',
    subtitle: '每个 Agent 各用各的模型 · 原子改写配置，保留注释与格式',
  },
  providers: {
    title: '套餐与供应商池',
    subtitle: 'Claude Max · ChatGPT Pro · Copilot · Coding Plan 与本机模型统一入池',
  },
  routing: {
    title: '智能路由实验室',
    subtitle: '按意图分类、重置窗口感知与首字节前无感故障转移',
  },
  masking: {
    title: '隐私脱敏引擎',
    subtitle: '出境前本地替换为确定性占位符，流式回复与工具参数原样还原',
  },
  gateway: {
    title: '协议网关与中间件',
    subtitle: 'Anthropic Messages · OpenAI Responses · Chat · Gemini 双向无损互转',
  },
  insights: {
    title: '用量与额度洞察',
    subtitle: 'Token、缓存命中率、费用核算与上下文窗口占用透视',
  },
  library: {
    title: '统一资料库同步',
    subtitle: '指令、MCP 服务器与技能只写一次，按原生格式同步至各 Agent',
  },
};

interface TopBarProps {
  active: NavSection;
  state: PicaState;
  menuBarOpen: boolean;
  cliOpen: boolean;
  onToggleMenuBar: () => void;
  onToggleCli: () => void;
  onOpenCommandPalette: () => void;
  onOpenMobileSidebar: () => void;
  onApplyProfile: (profileId: string) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  active,
  state,
  menuBarOpen,
  cliOpen,
  onToggleMenuBar,
  onToggleCli,
  onOpenCommandPalette,
  onOpenMobileSidebar,
  onApplyProfile,
}) => {
  const meta = SECTION_META[active];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="btn btn-icon mobile-menu-btn"
          onClick={onOpenMobileSidebar}
          aria-label="打开导航菜单"
        >
          <Menu size={16} />
        </button>
        <div className="topbar-breadcrumb">
          <span className="topbar-title">{meta.title}</span>
          <span className="topbar-subtitle" style={{ display: 'inline-block' }}>
            {meta.subtitle}
          </span>
        </div>
      </div>

      <div className="topbar-right">
        <div className="segmented" role="group" aria-label="快捷方案切换">
          {state.profiles.slice(0, 4).map((p) => (
            <button
              key={p.id}
              id={`topbar-profile-${p.id}`}
              className={`segmented-btn ${state.activeProfileId === p.id ? 'active' : ''}`}
              onClick={() => onApplyProfile(p.id)}
              title={p.description}
            >
              {p.name}
            </button>
          ))}
        </div>

        <button
          id="btn-menubar-popover"
          className={`btn btn-sm ${menuBarOpen ? 'btn-accent' : ''}`}
          onClick={onToggleMenuBar}
          title="预览 macOS 菜单栏快速切换面板"
        >
          <PanelTop size={14} />
          <span>菜单栏</span>
        </button>

        <button
          id="btn-cli-drawer"
          className={`btn btn-sm ${cliOpen ? 'btn-primary' : ''}`}
          onClick={onToggleCli}
          title="打开内置 pica CLI 终端"
        >
          <Terminal size={14} />
          <span>CLI</span>
        </button>

        <button
          id="btn-cmd-palette"
          className="btn btn-sm"
          onClick={onOpenCommandPalette}
          title="打开命令面板 (⌘K)"
        >
          <Command size={13} />
          <span className="kbd">⌘K</span>
        </button>
      </div>
    </header>
  );
};
