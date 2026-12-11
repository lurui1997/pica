import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Copy, Globe, Layers, Play, Terminal } from 'lucide-react';
import {
  applyMiddlewaresToPayload,
  buildProtocolPayload,
  protocolEndpoint,
  protocolLabel,
  SAMPLE_CANONICAL_REQUEST,
} from '../../engine/protocol';
import type { PicaState, WireProtocol } from '../../types/pica';

interface GatewayViewProps {
  state: PicaState;
  onToggleMiddleware: (id: string) => void;
  onUpdateMiddlewareConfig: (id: string, configJson: string) => void;
  onToggleLanShare: () => void;
  onCopyText: (text: string, label: string) => void;
}

const PROTOCOLS: WireProtocol[] = [
  'anthropic-messages',
  'openai-responses',
  'openai-chat',
  'google-gemini',
];

export const GatewayView: React.FC<GatewayViewProps> = ({
  state,
  onToggleMiddleware,
  onUpdateMiddlewareConfig,
  onToggleLanShare,
  onCopyText,
}) => {
  const [sourceProto, setSourceProto] = useState<WireProtocol>('anthropic-messages');
  const [targetProto, setTargetProto] = useState<WireProtocol>('openai-responses');
  const [modelName, setModelName] = useState('fast');
  const [selectedMwId, setSelectedMwId] = useState(state.middlewares[0]?.id ?? 'model-map');

  const req = useMemo(
    () => ({ ...SAMPLE_CANONICAL_REQUEST, model: modelName }),
    [modelName]
  );

  const sourcePayload = useMemo(
    () => buildProtocolPayload(sourceProto, req),
    [sourceProto, req]
  );

  const rawTargetPayload = useMemo(
    () => buildProtocolPayload(targetProto, req),
    [targetProto, req]
  );

  const mwResult = useMemo(
    () => applyMiddlewaresToPayload(rawTargetPayload, state.middlewares),
    [rawTargetPayload, state.middlewares]
  );

  const selectedMw =
    state.middlewares.find((m) => m.id === selectedMwId) ?? state.middlewares[0];

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">一个网关，通吃所有 API。</h1>
          <p className="page-hero-desc">
            Codex 只认 OpenAI Responses，Claude Code 只认 Anthropic Messages。灵鹊在{' '}
            <code className="mono">127.0.0.1:{state.gatewayPort}</code> 双向无损互转四大协议
            （流式输出、工具调用、思维链与缓存标记全部保留），并支持可插拔 JavaScript 中间件。
          </p>
        </div>
        <div className="page-hero-actions">
          <div className="surface-card" style={{ padding: '7px 12px', display: 'flex', alignItems: 'center', gap: 9 }}>
            <Globe size={14} color={state.lanShareEnabled ? 'var(--jade)' : 'var(--ink-muted)'} />
            <span style={{ fontSize: 12.5, fontWeight: 500 }}>
              局域网共享 {state.lanShareEnabled ? '0.0.0.0' : '仅本机'}
            </span>
            <button
              className={`switch ${state.lanShareEnabled ? 'on' : ''}`}
              onClick={onToggleLanShare}
              aria-label="切换局域网共享"
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>
      </div>

      {/* Bidirectional Protocol Translator Playground */}
      <section className="surface-card" style={{ marginBottom: 22 }}>
        <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="surface-card-title">实时双向协议翻译器</h2>
            <div className="surface-card-sub">
              选择左侧 Agent 发出格式与右侧上游供应商格式，实时查看字段映射与中间件改写结果
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>请求模型名：</span>
            <input
              className="input mono"
              style={{ width: 210, height: 30, fontSize: 12 }}
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
            />
          </div>
        </div>

        <div className="surface-card-body">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              marginBottom: 16,
              flexWrap: 'wrap',
            }}
          >
            <div className="segmented">
              {PROTOCOLS.map((p) => (
                <button
                  key={p}
                  className={`segmented-btn ${sourceProto === p ? 'active' : ''}`}
                  onClick={() => setSourceProto(p)}
                >
                  {protocolLabel(p)}
                </button>
              ))}
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>
              <ArrowRight size={14} /> 经 127.0.0.1:{state.gatewayPort} 互转 <ArrowRight size={14} />
            </span>
            <div className="segmented">
              {PROTOCOLS.map((p) => (
                <button
                  key={p}
                  className={`segmented-btn ${targetProto === p ? 'active' : ''}`}
                  onClick={() => setTargetProto(p)}
                >
                  {protocolLabel(p)}
                </button>
              ))}
            </div>
          </div>

          <div className="grid-2">
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Agent 发出的原始请求</span>
                <span className="tag tag-cerulean tag-mono">
                  {protocolEndpoint(sourceProto, modelName)}
                </span>
              </div>
              <pre className="diff-block" style={{ maxHeight: 330 }}>
                {JSON.stringify(sourcePayload, null, 2)}
              </pre>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  翻译并经中间件处理后的上游载荷
                </span>
                <span className={`tag tag-mono ${mwResult.blocked ? 'tag-cinnabar' : 'tag-jade'}`}>
                  {mwResult.blocked ? '已拦截' : protocolEndpoint(targetProto, String(mwResult.outputBody.model ?? modelName))}
                </span>
              </div>
              <pre className="diff-block" style={{ maxHeight: 330 }}>
                {JSON.stringify(mwResult.outputBody, null, 2)}
              </pre>
            </div>
          </div>

          {mwResult.logs.length > 0 && (
            <div
              style={{
                marginTop: 14,
                padding: '10px 13px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-surface-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ink-muted)' }}>
                中间件执行流水线追踪：
              </div>
              {mwResult.logs.map((line, i) => (
                <div key={i} className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                  <CheckCircle2 size={11} color="var(--jade)" style={{ marginRight: 6, verticalAlign: -1 }} />
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Middleware Pipeline Editor */}
      <div className="split-layout" style={{ marginBottom: 22 }}>
        <section className="surface-card">
          <div className="surface-card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Layers size={15} color="var(--accent)" />
              <h3 className="surface-card-title">网关中间件 (Plugins)</h3>
            </div>
          </div>
          <div style={{ padding: 10 }}>
            {state.middlewares.map((mw) => {
              const active = mw.id === selectedMw.id;
              return (
                <div
                  key={mw.id}
                  onClick={() => setSelectedMwId(mw.id)}
                  style={{
                    padding: '10px 11px',
                    borderRadius: 'var(--radius-sm)',
                    border: active ? '1px solid var(--accent-border)' : '1px solid transparent',
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    cursor: 'pointer',
                    marginBottom: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{mw.name}</span>
                    <button
                      className={`switch ${mw.enabled ? 'on' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleMiddleware(mw.id);
                      }}
                      aria-label={`开关中间件 ${mw.name}`}
                    >
                      <span className="switch-knob" />
                    </button>
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 3 }}>
                    {mw.phase} · {mw.pkg}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {selectedMw && (
          <section className="surface-card">
            <div className="surface-card-header">
              <div>
                <h3 className="surface-card-title">{selectedMw.name}</h3>
                <div className="surface-card-sub">{selectedMw.description}</div>
              </div>
              <span className="tag tag-mono">{selectedMw.phase}</span>
            </div>
            <div className="surface-card-body">
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>中间件 JSON 配置（实时作用于上方翻译器）</span>
                  <span className="tag tag-jade">
                    <Play size={10} /> 实时生效
                  </span>
                </div>
                <textarea
                  className="textarea mono"
                  rows={5}
                  style={{ fontSize: 12 }}
                  value={selectedMw.configJson}
                  onChange={(e) => onUpdateMiddlewareConfig(selectedMw.id, e.target.value)}
                />
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>钩子实现参考 (JavaScript)</div>
                <pre className="diff-block">{selectedMw.code}</pre>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Local Gateway Quickstart */}
      <section className="surface-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Terminal size={16} color="var(--accent)" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>在本地启动完整生产网关 + 控制台</div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                运行 <code className="mono">npm start</code> 启动 127.0.0.1:{state.gatewayPort}，并通过{' '}
                <code className="mono">npm run pica -- provider add deepseek sk-...</code> 与{' '}
                <code className="mono">npm run pica -- claude deepseek/deepseek-v4-pro</code> 接管本机 Agent
              </div>
            </div>
          </div>
          <button
            className="btn btn-sm"
            onClick={() =>
              onCopyText(
                'git clone https://github.com/lurui1997/pica.git && cd pica && npm install && npm run build && npm start',
                '已复制本地完整启动命令'
              )
            }
          >
            <Copy size={13} />
            <span>复制启动命令</span>
          </button>
        </div>
      </section>
    </div>
  );
};
