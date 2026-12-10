import React, { useEffect, useRef, useState } from 'react';
import { Terminal, X } from 'lucide-react';
import { executePicaCli } from '../engine/cli';
import type { PicaState } from '../types/pica';

interface CliDrawerProps {
  state: PicaState;
  onClose: () => void;
  onSetAgentModel: (agentId: string, model: string) => void;
  onApplyProfile: (profileId: string) => void;
  onSetTheme: (theme: 'light' | 'dark') => void;
}

const QUICK_CMDS = [
  'pica ls',
  'pica quota',
  'pica codex deepseek/deepseek-v4-pro',
  'pica use budget',
  'pica mask test "KEY=sk-proj-99887766554433221100 ops@company.io"',
];

export const CliDrawer: React.FC<CliDrawerProps> = ({
  state,
  onClose,
  onSetAgentModel,
  onApplyProfile,
  onSetTheme,
}) => {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([
    '灵鹊 Pica Terminal v1.0.0 — 输入 "pica help" 查看全部指令，所有命令与界面状态实时同步。',
    '',
  ]);
  const outputRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [history]);

  const runCmd = (raw: string) => {
    if (!raw.trim()) return;
    const res = executePicaCli(raw, state);
    if (res.action?.type === 'clear') {
      setHistory([]);
      setInput('');
      return;
    }
    if (res.action?.type === 'set-agent-model') {
      onSetAgentModel(res.action.agentId, res.action.model);
    } else if (res.action?.type === 'apply-profile') {
      onApplyProfile(res.action.profileId);
    } else if (res.action?.type === 'toggle-theme') {
      onSetTheme(res.action.theme);
    }
    setHistory((h) => [...h, `$ ${raw}`, ...res.lines, '']);
    setInput('');
  };

  return (
    <section className="cli-drawer" aria-label="灵鹊 CLI 终端">
      <div className="cli-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#f3efe6', fontWeight: 600 }}>
            <Terminal size={13} />
            pica-cli
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {QUICK_CMDS.map((q) => (
              <button
                key={q}
                onClick={() => runCmd(q)}
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  padding: '2px 7px',
                  borderRadius: 5,
                  background: 'rgba(255,255,255,0.08)',
                  color: '#d8d3c8',
                }}
              >
                {q}
              </button>
            ))}
          </div>
        </div>
        <button onClick={onClose} style={{ color: '#a9a499' }} aria-label="关闭终端">
          <X size={15} />
        </button>
      </div>

      <div className="cli-output" ref={outputRef}>
        {history.map((line, i) => (
          <div
            key={i}
            style={{
              whiteSpace: 'pre-wrap',
              color: line.startsWith('$ ')
                ? '#5fd4d0'
                : line.startsWith('✓')
                  ? '#8ee3bb'
                  : '#e5e0d6',
            }}
          >
            {line || '\u00A0'}
          </div>
        ))}
      </div>

      <form
        className="cli-input-row"
        onSubmit={(e) => {
          e.preventDefault();
          runCmd(input);
        }}
      >
        <span style={{ color: '#5fd4d0' }}>$</span>
        <input
          className="cli-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入 pica ls / pica quota / pica claude kimi/kimi-k3 …"
          autoFocus
        />
      </form>
    </section>
  );
};
