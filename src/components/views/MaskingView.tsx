import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  ArrowRight,
  Cpu,
  EyeOff,
  Lock,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { restoreMaskedText, runPrivacyMasking } from '../../engine/masking';
import type { MaskAction, MaskAuditEntry, PicaState } from '../../types/pica';

interface MaskingViewProps {
  state: PicaState;
  onToggleEnabled: () => void;
  onToggleLocalNer: () => void;
  onUpdateRule: (ruleId: string, patch: { enabled?: boolean; action?: MaskAction }) => void;
  onAddCustomWord: (word: string) => void;
  onRemoveCustomWord: (word: string) => void;
  onAddNeverMask: (word: string) => void;
  onRemoveNeverMask: (word: string) => void;
  onPushAudit: (entry: MaskAuditEntry) => void;
  onNotify: (msg: string) => void;
}

const SAMPLE_ENV_PROMPT = `# 排查生产数据库连接与支付回调失败
OPENAI_API_KEY=sk-proj-9k2mN7xPqR4vL8wZ1cF5bT3yH6jD0sA
ANTHROPIC_API_KEY=sk-ant-api03-Zx8Qv2Mn9Kp4Rt7Lw1Yb5Nc0Df
DATABASE_URL=postgres://admin_prod:S3cretP@ssw0rd!@db.internal:5432/orders
AUTH_HEADER="Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzkwMSIsInJvbGUiOiJhZG1pbiJ9.8kLmNoPqRsTuVwXyZ123"
OWNER_EMAIL=lin.chen@acme-corp.io
DEMO_EMAIL=alice@example.com
TEST_PHONE=13800138902
CODENAME=InternalProjectAtlas
PUBLIC_NODE=203.0.113.42`;

function highlightPlaceholders(text: string): React.ReactNode[] {
  const parts = text.split(/(\{\{[A-Z0-9_]+_[a-z0-9]{6}\}\})/g);
  return parts.map((part, idx) =>
    /^\{\{[A-Z0-9_]+_[a-z0-9]{6}\}\}$/.test(part) ? (
      <span key={idx} className="mask-token">
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

export const MaskingView: React.FC<MaskingViewProps> = ({
  state,
  onToggleEnabled,
  onToggleLocalNer,
  onUpdateRule,
  onAddCustomWord,
  onRemoveCustomWord,
  onAddNeverMask,
  onRemoveNeverMask,
  onPushAudit,
  onNotify,
}) => {
  const [sampleInput, setSampleInput] = useState(SAMPLE_ENV_PROMPT);
  const [newCustomWord, setNewCustomWord] = useState('');
  const [newNeverMask, setNewNeverMask] = useState('');

  const result = useMemo(
    () =>
      runPrivacyMasking(
        sampleInput,
        state.maskRules,
        state.customMaskWords,
        state.neverMaskList,
        state.maskingEnabled
      ),
    [
      sampleInput,
      state.maskRules,
      state.customMaskWords,
      state.neverMaskList,
      state.maskingEnabled,
    ]
  );

  // Simulate what the LLM replies (using the masked placeholders) and how Pica restores real values locally!
  const firstApiPlaceholder =
    result.findings.find((f) => f.kind === 'API_KEY')?.placeholder ?? '{{API_KEY_demo01}}';
  const firstDbPlaceholder =
    result.findings.find((f) => f.kind === 'DB_CRED')?.placeholder ?? '{{DB_CRED_demo02}}';

  const simulatedVendorReply = result.blocked
    ? '请求已在本地拦截（HTTP 503），上游模型未收到任何字节。'
    : `已定位连接超时原因。请在终端运行以下验证命令：\n\ncurl -H "Authorization: Bearer ${firstApiPlaceholder}" \\\n  https://api.openai.com/v1/models\n\npsql "postgres://${firstDbPlaceholder}@db.internal:5432/orders" -c "SELECT 1;"`;

  const restoredReply = useMemo(
    () => restoreMaskedText(simulatedVendorReply, result.placeholderToReal),
    [simulatedVendorReply, result.placeholderToReal]
  );

  const handleRecordAudit = () => {
    if (result.findings.length === 0) {
      onNotify('当前文本未命中任何脱敏规则');
      return;
    }
    onPushAudit({
      id: `ma-${Date.now()}`,
      timestamp: '刚刚 · 试一试演练',
      agentName: 'Claude Code (演练)',
      providerName: 'DeepSeek',
      count: result.findings.reduce((acc, f) => acc + f.occurrences, 0),
      kinds: Array.from(new Set(result.findings.map((f) => f.kind))),
      action: result.blocked ? 'block' : 'mask',
      snippetBefore: result.findings
        .slice(0, 2)
        .map((f) => `${f.kind}=${f.originalPreview}`)
        .join('  '),
      snippetAfter: result.findings
        .slice(0, 2)
        .map((f) => `${f.kind}=${f.placeholder}`)
        .join('  '),
    });
    onNotify('已记入脱敏观测日志（原值仅存内存，永不落盘）');
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">你的密钥，厂商一个也看不到。</h1>
          <p className="page-hero-desc">
            请求离开电脑前，灵鹊在本地把 API Key、私钥、数据库密码与个人信息换成确定性占位符，
            回复与工具调用参数里再流式换回原值；同一值占位符恒定，提示词缓存与思考签名零破坏。
          </p>
        </div>
        <div className="page-hero-actions" style={{ flexWrap: 'wrap' }}>
          {state.tenants.find((t) => t.id === state.activeTenantId)?.securityPolicy
            .enforcePrivacyMasking && (
            <span className="policy-lock-pill">
              <Lock size={12} />
              <span>合规租户已强制锁定开启</span>
            </span>
          )}
          <div className="surface-card" style={{ padding: '7px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldCheck size={15} color={state.maskingEnabled ? 'var(--jade)' : 'var(--ink-muted)'} />
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              {state.maskingEnabled ? '全局脱敏已开启' : '全局脱敏已关闭'}
            </span>
            <button
              id="btn-masking-master"
              className={`switch ${state.maskingEnabled ? 'on' : ''}`}
              onClick={onToggleEnabled}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>
      </div>

      {/* Live 3-Column Try-It-Live Workbench */}
      <section className="surface-card" style={{ marginBottom: 22 }}>
        <div className="surface-card-header" style={{ flexWrap: 'wrap' }}>
          <div>
            <h2 className="surface-card-title">实时「试一试」三栏对照台</h2>
            <div className="surface-card-sub">
              直接编辑左侧原始提示词，观察厂商真实收到的载荷与本地还原后的可执行命令
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className={`tag ${result.blocked ? 'tag-cinnabar' : 'tag-jade'} tabular`}>
              {result.blocked
                ? '已触发拦截'
                : `已本地保护 ${result.findings.reduce((a, b) => a + b.occurrences, 0)} 处敏感值`}
            </span>
            <button className="btn btn-sm" onClick={handleRecordAudit}>
              记录到观测日志
            </button>
          </div>
        </div>

        <div className="surface-card-body">
          {result.blocked && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--cinnabar-soft)',
                color: 'var(--cinnabar)',
                fontSize: 13,
                fontWeight: 500,
                marginBottom: 14,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <AlertOctagon size={15} />
              <span>{result.blockReason}</span>
            </div>
          )}

          <div className="grid-3">
            {/* Col 1: Agent original */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 7 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>1. Agent 本地原始提示词</span>
                <span className="tag">仅本机可见</span>
              </div>
              <textarea
                id="mask-try-input"
                className="textarea mono"
                rows={12}
                style={{ fontSize: 11.5 }}
                value={sampleInput}
                onChange={(e) => setSampleInput(e.target.value)}
              />
            </div>

            {/* Col 2: Vendor sees */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 7 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>2. 脱敏后发往模型厂商</span>
                <span className="tag tag-cinnabar">
                  <EyeOff size={11} /> 零真值出境
                </span>
              </div>
              <div
                className="mono"
                style={{
                  minHeight: 234,
                  maxHeight: 290,
                  overflowY: 'auto',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-surface-subtle)',
                  fontSize: 11.5,
                  lineHeight: 1.65,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                }}
              >
                {highlightPlaceholders(result.maskedText)}
              </div>
            </div>

            {/* Col 3: Restored locally */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 7 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>3. 回复与工具参数自动还原</span>
                <span className="tag tag-jade">
                  <Lock size={11} /> 本地无感换回
                </span>
              </div>
              <div
                className="mono"
                style={{
                  minHeight: 234,
                  maxHeight: 290,
                  overflowY: 'auto',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-code)',
                  color: '#e8e4db',
                  fontSize: 11.5,
                  lineHeight: 1.65,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                }}
              >
                {restoredReply}
              </div>
            </div>
          </div>

          {result.findings.length > 0 && (
            <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {result.findings.map((f) => (
                <span key={f.id} className="tag tag-mono">
                  <span style={{ color: 'var(--cinnabar)' }}>{f.placeholder}</span>
                  <ArrowRight size={10} />
                  <span>{f.originalPreview}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Rules + Custom Words / Never Mask */}
      <div className="grid-2" style={{ marginBottom: 22 }}>
        <section className="surface-card">
          <div className="surface-card-header">
            <div>
              <h3 className="surface-card-title">规则引擎与处理策略</h3>
              <div className="surface-card-sub">每类检测器可独立设为「脱敏」「仅提醒」或「直接拦截」</div>
            </div>
          </div>
          <div style={{ padding: '8px 14px' }}>
            {state.maskRules.map((rule) => (
              <div
                key={rule.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 4px',
                  borderBottom: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{rule.label}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{rule.description}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <select
                    className="select"
                    style={{ width: 88, padding: '4px 6px', fontSize: 12 }}
                    value={rule.action}
                    disabled={!rule.enabled}
                    onChange={(e) => onUpdateRule(rule.id, { action: e.target.value as MaskAction })}
                  >
                    <option value="mask">脱敏</option>
                    <option value="warn">提醒</option>
                    <option value="block">拦截</option>
                  </select>
                  <button
                    className={`switch ${rule.enabled ? 'on' : ''}`}
                    onClick={() => onUpdateRule(rule.id, { enabled: !rule.enabled })}
                    aria-label={`开关 ${rule.label}`}
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
              </div>
            ))}

            {/* Local NER optional CPU model */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 4px 6px' }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Cpu size={14} color="var(--accent)" />
                  <span>本机小模型语义识别 (Local NER)</span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  识别正则难以覆盖的人名、家庭住址与口语密码（本地 CPU 运行，约 1.6 GB）
                </div>
              </div>
              <button
                className={`switch ${state.localNerEnabled ? 'on' : ''}`}
                onClick={onToggleLocalNer}
                aria-label="切换本机 NER 模型"
              >
                <span className="switch-knob" />
              </button>
            </div>
          </div>
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Custom Words */}
          <section className="surface-card" style={{ padding: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>自定义敏感词典</div>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 10 }}>
              内部项目代号、客户名、私有集群名自动替换为确定性占位符
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onAddCustomWord(newCustomWord);
                setNewCustomWord('');
              }}
              style={{ display: 'flex', gap: 8, marginBottom: 10 }}
            >
              <input
                className="input"
                placeholder="输入内部代号（如 ProjectPhoenix）…"
                value={newCustomWord}
                onChange={(e) => setNewCustomWord(e.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                <Plus size={14} /> 添加
              </button>
            </form>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {state.customMaskWords.map((w) => (
                <span key={w} className="tag tag-cinnabar tag-mono">
                  {w}
                  <button onClick={() => onRemoveCustomWord(w)} aria-label={`移除 ${w}`}>
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          </section>

          {/* Never Mask Allowlist */}
          <section className="surface-card" style={{ padding: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13.5, marginBottom: 4 }}>从不脱敏白名单 (Never Mask)</div>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 10 }}>
              需要模型直接分析某个测试值本身时，把它加入白名单（example.com 已默认放行）
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onAddNeverMask(newNeverMask);
                setNewNeverMask('');
              }}
              style={{ display: 'flex', gap: 8, marginBottom: 10 }}
            >
              <input
                className="input mono"
                placeholder="输入放行值（如 test@demo.local）…"
                value={newNeverMask}
                onChange={(e) => setNewNeverMask(e.target.value)}
              />
              <button type="submit" className="btn">
                <Plus size={14} /> 加入白名单
              </button>
            </form>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {state.neverMaskList.map((w) => (
                <span key={w} className="tag tag-jade tag-mono">
                  {w}
                  <button onClick={() => onRemoveNeverMask(w)} aria-label={`移除 ${w}`}>
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          </section>

          {/* Zero-Disk Audit Log */}
          <section className="surface-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} color="var(--accent)" />
                <span>脱敏观测日志（原值从不落盘）</span>
              </div>
              <span className="tag">仅记类型 · 长度 · 前缀</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {state.maskAudit.slice(0, 4).map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    padding: '10px 11px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-surface-subtle)',
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <strong>
                      {entry.agentName} → {entry.providerName}
                    </strong>
                    <span style={{ color: 'var(--ink-muted)' }}>{entry.timestamp}</span>
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                    {entry.snippetAfter}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
