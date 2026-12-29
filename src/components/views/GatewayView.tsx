import React, { useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Copy, Globe, Layers, Play, Terminal } from 'lucide-react';
import { buildFidelityLedger } from '../../../server/fidelity';
import {
  createSseTranslator,
  encodeOutgoingRequest,
  parseIncomingRequest,
} from '../../../server/translator';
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
  interactiveDrill: boolean;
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

const SCENARIOS: Array<{
  id: string;
  label: string;
  source: WireProtocol;
  target: WireProtocol;
  body: Record<string, unknown>;
  stream?: { upstream: WireProtocol; ingress: WireProtocol; sse: string };
}> = [
  {
    id: 'claude-deepseek-thinking',
    label: 'Claude Code → DeepSeek（含 Thinking 签名）',
    source: 'anthropic-messages',
    target: 'openai-chat',
    body: {
      model: 'deepseek/deepseek-v4-pro',
      max_tokens: 4096,
      stream: true,
      thinking: { type: 'enabled', budget_tokens: 8000 },
      system: [{ type: 'text', text: 'You are a coding agent.', cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: '继续修 SSE 工具调用截断' },
        {
          role: 'assistant',
          content: [
            {
              type: 'thinking',
              thinking: '先核对 thinking.signature 再转发',
              signature: 'sig_claude_demo_keep',
            },
            { type: 'text', text: '准备读取文件' },
          ],
        },
      ],
      tools: [
        {
          name: 'read_file',
          description: 'Read file',
          input_schema: { type: 'object', properties: { path: { type: 'string' } } },
        },
      ],
    },
  },
  {
    id: 'openai-stream-tools',
    label: 'OpenAI 流式工具调用 → Anthropic',
    source: 'openai-chat',
    target: 'anthropic-messages',
    body: {
      model: 'claude/claude-opus-4-6',
      stream: true,
      reasoning_effort: 'high',
      messages: [{ role: 'user', content: '读取 src/a.ts' }],
      tools: [
        {
          type: 'function',
          function: {
            name: 'read_file',
            parameters: { type: 'object', properties: { path: { type: 'string' } } },
          },
        },
      ],
    },
    stream: {
      upstream: 'openai-chat',
      ingress: 'anthropic-messages',
      sse:
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_read","function":{"name":"read_file","arguments":""}}]},"finish_reason":null}]}\n\n' +
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"path\\":\\"src/a.ts\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n' +
        'data: [DONE]\n\n',
    },
  },
  {
    id: 'gemini-function-call',
    label: 'Gemini functionCall 互转',
    source: 'google-gemini',
    target: 'openai-chat',
    body: {
      contents: [
        {
          role: 'model',
          parts: [
            { text: 'need file', thought: true, thoughtSignature: 'thought_sig_demo' },
            { functionCall: { name: 'read_file', args: { path: 'src/a.ts' } } },
          ],
        },
      ],
      tools: [{ functionDeclarations: [{ name: 'read_file', parameters: { type: 'object' } }] }],
    },
  },
  {
    id: 'xhigh',
    label: 'reasoning_effort=xhigh 透传',
    source: 'openai-chat',
    target: 'openai-responses',
    body: {
      model: 'gpt-5.4',
      stream: false,
      reasoning_effort: 'xhigh',
      messages: [{ role: 'user', content: '证明这个不变量' }],
    },
  },
];

export const GatewayView: React.FC<GatewayViewProps> = ({
  state,
  interactiveDrill,
  onToggleMiddleware,
  onUpdateMiddlewareConfig,
  onToggleLanShare,
  onCopyText,
}) => {
  const [sourceProto, setSourceProto] = useState<WireProtocol>('anthropic-messages');
  const [targetProto, setTargetProto] = useState<WireProtocol>('openai-responses');
  const [modelName, setModelName] = useState('fast');
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const [selectedMwId, setSelectedMwId] = useState(state.middlewares[0]?.id ?? 'model-map');

  const scenario = SCENARIOS.find((s) => s.id === scenarioId) ?? null;

  const sourcePayload = useMemo(() => {
    if (scenario) return scenario.body;
    return buildProtocolPayload(sourceProto, { ...SAMPLE_CANONICAL_REQUEST, model: modelName });
  }, [scenario, sourceProto, modelName]);

  const ir = useMemo(
    () => parseIncomingRequest(scenario?.source ?? sourceProto, sourcePayload, modelName),
    [scenario, sourceProto, sourcePayload, modelName]
  );

  const rawTargetPayload = useMemo(
    () => encodeOutgoingRequest(scenario?.target ?? targetProto, ir, modelName),
    [scenario, targetProto, ir, modelName]
  );

  const ledger = useMemo(
    () => buildFidelityLedger(scenario?.source ?? sourceProto, scenario?.target ?? targetProto, ir),
    [scenario, sourceProto, targetProto, ir]
  );

  const streamPreview = useMemo(() => {
    if (!scenario?.stream) return '';
    const translator = createSseTranslator(
      scenario.stream.upstream,
      scenario.stream.ingress,
      modelName
    );
    return translator.pushUpstreamChunk(scenario.stream.sse) + translator.finish();
  }, [scenario, modelName]);

  const mwResult = useMemo(
    () => applyMiddlewaresToPayload(rawTargetPayload, state.middlewares),
    [rawTargetPayload, state.middlewares]
  );

  const selectedMw =
    state.middlewares.find((m) => m.id === selectedMwId) ?? state.middlewares[0];

  const applyScenario = (id: string) => {
    const next = SCENARIOS.find((s) => s.id === id);
    if (!next) return;
    setScenarioId(id);
    setSourceProto(next.source);
    setTargetProto(next.target);
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">四协议在本地无损互转。</h1>
          <p className="page-hero-desc">
            零信任协议网关让 Codex 的 Responses 与 Claude Code 的 Messages 在{' '}
            <code className="mono">127.0.0.1:{state.gatewayPort}</code> 相遇。翻译走真实{' '}
            <code className="mono">server/translator.ts</code>，丢失字段会写进协议保真账本。
          </p>
        </div>
        <div className="page-hero-actions">
          {interactiveDrill && <span className="tag tag-ochre">交互演练 · 未连接本机网关</span>}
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

      <section className="surface-card" style={{ marginBottom: 22 }}>
        <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="surface-card-title">实时双向协议翻译器</h2>
            <div className="surface-card-sub">
              使用与本地网关相同的 parse / encode / SSE 状态机，对照普通网关会静默丢掉的字段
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
          <div className="scenario-row">
            {SCENARIOS.map((s) => (
              <button
                key={s.id}
                className={`btn btn-sm ${scenarioId === s.id ? 'btn-accent' : ''}`}
                onClick={() => applyScenario(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="protocol-lab-bar">
            <div className="segmented">
              {PROTOCOLS.map((p) => (
                <button
                  key={p}
                  className={`segmented-btn ${sourceProto === p ? 'active' : ''}`}
                  onClick={() => {
                    setScenarioId(null);
                    setSourceProto(p);
                  }}
                >
                  {protocolLabel(p)}
                </button>
              ))}
            </div>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>
              <ArrowRight size={14} /> 经真实 translator 互转 <ArrowRight size={14} />
            </span>
            <div className="segmented">
              {PROTOCOLS.map((p) => (
                <button
                  key={p}
                  className={`segmented-btn ${targetProto === p ? 'active' : ''}`}
                  onClick={() => {
                    setScenarioId(null);
                    setTargetProto(p);
                  }}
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
                  {protocolEndpoint(scenario?.source ?? sourceProto, modelName)}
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
                  {mwResult.blocked ? '已拦截' : protocolEndpoint(scenario?.target ?? targetProto, String(mwResult.outputBody.model ?? modelName))}
                </span>
              </div>
              <pre className="diff-block" style={{ maxHeight: 330 }}>
                {JSON.stringify(mwResult.outputBody, null, 2)}
              </pre>
            </div>
          </div>

          <div className="fidelity-ledger">
            <div className="fidelity-ledger-head">
              <strong>协议保真账本</strong>
              <span className="tag tag-mono">dropped={ledger.droppedCount}</span>
            </div>
            <div className="fidelity-badges">
              {ledger.entries.map((entry) => (
                <div key={`${entry.field}-${entry.status}`} className={`fidelity-badge fidelity-${entry.status}`}>
                  <span className="mono">{entry.field}</span>
                  <span>{entry.status}</span>
                  <em>{entry.reason}</em>
                </div>
              ))}
            </div>
          </div>

          {streamPreview && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>增量流式工具调用块</div>
              <pre className="diff-block" style={{ maxHeight: 240 }}>{streamPreview}</pre>
            </div>
          )}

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
