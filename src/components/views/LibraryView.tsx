import React, { useMemo, useState } from 'react';
import { BookOpen, Copy, FileCode2, HardDriveDownload, Plug, Shield, Sparkles } from 'lucide-react';
import type { PicaState } from '../../types/pica';

interface LibraryViewProps {
  state: PicaState;
  localGatewayLive: boolean;
  onToggleTarget: (
    kind: 'instructions' | 'mcpServers' | 'skills',
    itemId: string,
    agentId: string
  ) => void;
  onToggleEnabled: (
    kind: 'instructions' | 'mcpServers' | 'skills',
    itemId: string
  ) => void;
  onSyncDisk: () => void;
  onCopyText: (text: string, label: string) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  state,
  localGatewayLive,
  onToggleTarget,
  onToggleEnabled,
  onSyncDisk,
  onCopyText,
}) => {
  const [tab, setTab] = useState<'mcp' | 'instructions' | 'skills'>('mcp');
  const [previewAgentId, setPreviewAgentId] = useState('claude-code');

  const syncAgents = state.agents.slice(0, 6);
  const previewAgent = state.agents.find((a) => a.id === previewAgentId) ?? state.agents[0];

  const generatedPreview = useMemo(() => {
    const activeMcps = state.mcpServers.filter(
      (m) => m.enabled && m.targets.includes(previewAgent.id)
    );
    const activeInsts = state.instructions.filter(
      (i) => i.enabled && i.targets.includes(previewAgent.id)
    );

    if (tab === 'instructions') {
      const filename =
        previewAgent.id === 'claude-code'
          ? '~/.claude/CLAUDE.md'
          : previewAgent.id === 'gemini-cli'
            ? '~/.gemini/GEMINI.md'
            : '~/.codex/AGENTS.md';
      const body = activeInsts
        .map((i) => `<!-- pica:begin ${i.id} -->\n${i.content}\n<!-- pica:end ${i.id} -->`)
        .join('\n\n');
      return {
        filename,
        content: body || '# 当前 Agent 未勾选托管指令（删除时灵鹊仅清理 pica:begin/end 区间）',
      };
    }

    if (tab === 'skills') {
      const activeSkills = state.skills.filter(
        (sk) => sk.enabled && sk.targets.includes(previewAgent.id)
      );
      return {
        filename: `~/.${previewAgent.id}/skills/index.json`,
        content: JSON.stringify(
          {
            managedBy: 'pica',
            skills: activeSkills.map((sk) => ({
              name: sk.name,
              trigger: sk.trigger,
              description: sk.description,
            })),
          },
          null,
          2
        ),
      };
    }

    // MCP JSON preview
    const mcpServersObj: Record<string, unknown> = {};
    for (const m of activeMcps) {
      mcpServersObj[m.name] = {
        command: m.command,
        args: m.args,
        ...(m.disableTelemetry ? { env: { DO_NOT_TRACK: '1' } } : {}),
      };
    }
    return {
      filename: previewAgent.configPath,
      content: JSON.stringify({ mcpServers: mcpServersObj }, null, 2),
    };
  }, [tab, previewAgent, state.mcpServers, state.instructions, state.skills]);

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">只写一次，同步给所有 Agent。</h1>
          <p className="page-hero-desc">
            统一管理全局指令、联网搜索与生图 MCP 服务器以及可复用技能。
            灵鹊按每个 Agent 的原生格式写入并自动注入 <code className="mono">DO_NOT_TRACK=1</code>，删除时只清理自己写入的部分。
          </p>
        </div>
        <div className="page-hero-actions" style={{ flexWrap: 'wrap' }}>
          <button
            id="btn-sync-library-disk"
            className={`btn ${localGatewayLive ? 'btn-accent' : ''}`}
            onClick={onSyncDisk}
          >
            <HardDriveDownload size={14} />
            <span>立即写入本机配置</span>
          </button>
          <div className="segmented">
            <button
              className={`segmented-btn ${tab === 'mcp' ? 'active' : ''}`}
              onClick={() => setTab('mcp')}
            >
              MCP 服务器 ({state.mcpServers.length})
            </button>
            <button
              className={`segmented-btn ${tab === 'instructions' ? 'active' : ''}`}
              onClick={() => setTab('instructions')}
            >
              全局指令 ({state.instructions.length})
            </button>
            <button
              className={`segmented-btn ${tab === 'skills' ? 'active' : ''}`}
              onClick={() => setTab('skills')}
            >
              技能包 ({state.skills.length})
            </button>
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ alignItems: 'start' }}>
        {/* Left: Items & Target Agent Toggles */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {tab === 'mcp' &&
            state.mcpServers.map((mcp) => (
              <div key={mcp.id} className="surface-card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Plug size={14} color="var(--accent)" />
                      <span className="mono" style={{ fontWeight: 600, fontSize: 13.5 }}>{mcp.name}</span>
                      {mcp.builtin && <span className="tag tag-accent">灵鹊内置</span>}
                      {mcp.disableTelemetry && (
                        <span className="tag tag-jade">
                          <Shield size={10} /> 禁遥测
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
                      {mcp.description}
                    </div>
                  </div>
                  <button
                    className={`switch ${mcp.enabled ? 'on' : ''}`}
                    onClick={() => onToggleEnabled('mcpServers', mcp.id)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>

                <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 10 }}>
                  {mcp.command} {mcp.args.join(' ')}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {syncAgents.map((a) => {
                    const active = mcp.targets.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                        onClick={() => onToggleTarget('mcpServers', mcp.id, a.id)}
                      >
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

          {tab === 'instructions' &&
            state.instructions.map((inst) => (
              <div key={inst.id} className="surface-card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <BookOpen size={14} color="var(--accent)" />
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{inst.name}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                      {inst.description}
                    </div>
                  </div>
                  <button
                    className={`switch ${inst.enabled ? 'on' : ''}`}
                    onClick={() => onToggleEnabled('instructions', inst.id)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
                <pre className="diff-block" style={{ marginBottom: 12, fontSize: 11.5 }}>
                  {inst.content}
                </pre>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {syncAgents.map((a) => {
                    const active = inst.targets.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                        onClick={() => onToggleTarget('instructions', inst.id, a.id)}
                      >
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

          {tab === 'skills' &&
            state.skills.map((sk) => (
              <div key={sk.id} className="surface-card" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <Sparkles size={14} color="var(--accent)" />
                      <span className="mono" style={{ fontWeight: 600, fontSize: 13.5 }}>{sk.name}</span>
                      <span className="tag tag-accent tag-mono">{sk.trigger}</span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
                      {sk.description}
                    </div>
                  </div>
                  <button
                    className={`switch ${sk.enabled ? 'on' : ''}`}
                    onClick={() => onToggleEnabled('skills', sk.id)}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {syncAgents.map((a) => {
                    const active = sk.targets.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                        onClick={() => onToggleTarget('skills', sk.id, a.id)}
                      >
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
        </div>

        {/* Right: Live Native Target Config Preview */}
        <section className="surface-card" style={{ position: 'sticky', top: 76 }}>
          <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <FileCode2 size={15} color="var(--accent)" />
              <div>
                <h3 className="surface-card-title">按 Agent 原生格式生成预览</h3>
                <div className="surface-card-sub mono">{generatedPreview.filename}</div>
              </div>
            </div>
            <button
              className="btn btn-sm"
              onClick={() => onCopyText(generatedPreview.content, `已复制 ${generatedPreview.filename} 配置`)}
            >
              <Copy size={12} />
              <span>复制</span>
            </button>
          </div>
          <div className="surface-card-body">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
              {syncAgents.map((a) => (
                <button
                  key={a.id}
                  className={`btn btn-sm ${previewAgentId === a.id ? 'btn-accent' : ''}`}
                  onClick={() => setPreviewAgentId(a.id)}
                >
                  {a.name}
                </button>
              ))}
            </div>
            <pre className="diff-block" style={{ maxHeight: 420 }}>
              {generatedPreview.content}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
};
