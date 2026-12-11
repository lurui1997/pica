import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Server,
  X,
} from 'lucide-react';
import { PROVIDER_PRESETS, type ProviderPreset } from '../../data/seed';
import { protocolLabel } from '../../engine/protocol';
import type { PicaState, ProviderHealth, ProviderItem } from '../../types/pica';

interface ProvidersViewProps {
  state: PicaState;
  localGatewayLive: boolean;
  onToggleProvider: (providerId: string) => void;
  onSetHealth: (providerId: string, health: ProviderHealth) => void;
  onAddProvider: (provider: ProviderItem, apiKey?: string) => void;
  onUpdateKey: (providerId: string, apiKey: string) => void;
  onTestConnection: (providerId: string) => void;
  onNotify: (msg: string) => void;
}

function formatResetCountdown(minutes?: number): string {
  if (minutes == null) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m 后重置` : `${m}m 后重置`;
}

export const ProvidersView: React.FC<ProvidersViewProps> = ({
  state,
  localGatewayLive,
  onToggleProvider,
  onSetHealth,
  onAddProvider,
  onUpdateKey,
  onTestConnection,
  onNotify,
}) => {
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<ProviderPreset>(PROVIDER_PRESETS[0]);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [editingKeyProviderId, setEditingKeyProviderId] = useState<string | null>(null);
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [deepLinkOpen, setDeepLinkOpen] = useState(false);
  const [deepLinkText, setDeepLinkText] = useState(
    'pica://provider/add?id=volcengine&name=火山方舟&base_url=https://ark.cn-beijing.volces.com/api/v3&model=doubao-seed-code-2.0'
  );

  const subscriptions = state.providers.filter((p) => p.kind === 'subscription');
  const apiAndLocal = state.providers.filter((p) => p.kind !== 'subscription');

  const handleAddPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const rawKey = apiKeyInput.trim();
    const masked =
      selectedPreset.kind === 'local'
        ? undefined
        : rawKey.length > 6
          ? `${rawKey.slice(0, 6)}••••••••${rawKey.slice(-4)}`
          : rawKey
            ? `${rawKey.slice(0, 2)}••••`
            : undefined;

    onAddProvider(
      {
        id: selectedPreset.id,
        name: selectedPreset.name,
        kind: selectedPreset.kind,
        protocol: selectedPreset.protocol,
        baseUrl: selectedPreset.baseUrl,
        enabled: true,
        health: 'healthy',
        keyPreview: masked,
        keyCount: selectedPreset.kind === 'local' ? 0 : rawKey ? 1 : 0,
        balanceUsd: selectedPreset.kind === 'local' ? undefined : 20.0,
        accountLabel: selectedPreset.kind === 'local' ? '本机零密钥推理节点' : undefined,
        models: [
          {
            ...selectedPreset.defaultModel,
            supportsReasoning: true,
            supportsVision: true,
            speedTag: 'fast',
          },
        ],
      },
      rawKey || undefined
    );
    setApiKeyInput('');
    setAddModalOpen(false);
  };

  const handleDeepLinkImport = () => {
    try {
      const url = new URL(deepLinkText.replace(/^pica:\/\//, 'https://pica.local/'));
      const id = url.searchParams.get('id') || 'custom-relay';
      const name = url.searchParams.get('name') || '导入的供应商';
      const baseUrl = url.searchParams.get('base_url') || 'https://api.example.com/v1';
      const modelId = url.searchParams.get('model') || 'default-coder';
      onAddProvider({
        id,
        name,
        kind: 'api',
        protocol: 'openai-chat',
        baseUrl,
        enabled: true,
        health: 'healthy',
        keyPreview: 'sk-link-••••••••7a1c',
        keyCount: 1,
        balanceUsd: 15.0,
        models: [
          {
            id: modelId,
            name: modelId,
            contextK: 128,
            inputPricePerM: 0.25,
            outputPricePerM: 1.0,
            supportsReasoning: true,
            supportsVision: false,
            speedTag: 'fast',
          },
        ],
      });
      setDeepLinkOpen(false);
    } catch {
      onNotify('导入链接格式无效，请检查 pica:// 参数');
    }
  };

  const renderHealthBadge = (p: ProviderItem) => {
    if (!p.enabled) return <span className="tag">已停用</span>;
    if (p.health === 'healthy') {
      return (
        <span className="tag tag-jade">
          <CheckCircle2 size={11} /> 健康在线
        </span>
      );
    }
    if (p.health === 'rate_limited') {
      return (
        <span className="tag tag-ochre">
          <AlertTriangle size={11} /> 429 限流 ({p.retryAfterSec ?? 45}s)
        </span>
      );
    }
    if (p.health === 'out_of_credit') {
      return <span className="tag tag-cinnabar">余额耗尽 · 休眠 30m</span>;
    }
    return <span className="tag tag-cinnabar">5xx 故障退避</span>;
  };

  return (
    <div>
      <div className="page-hero">
        <div>
          <h1 className="page-hero-title">所有套餐，一池通用。</h1>
          <p className="page-hero-desc">
            为一个 Agent 买的订阅，所有 Agent 都能用。密钥只保留在灵鹊本地内存中，
            任何 Agent 永远看不到你的真实 Key；支持模拟限流与余额耗尽来验证自动故障转移。
          </p>
        </div>
        <div className="page-hero-actions">
          <button className="btn" onClick={() => setDeepLinkOpen(true)}>
            <Link2 size={14} />
            <span>添加到灵鹊链接</span>
          </button>
          <button
            className="btn"
            onClick={() => onNotify('已从各厂商与 models.dev 刷新最新模型清单与推理档位')}
          >
            <RefreshCw size={14} />
            <span>刷新模型库</span>
          </button>
          <button id="btn-add-provider" className="btn btn-primary" onClick={() => setAddModalOpen(true)}>
            <Plus size={14} />
            <span>添加供应商</span>
          </button>
        </div>
      </div>

      {/* Section 1: Pooled Subscriptions */}
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
          已池化的订阅套餐 ({subscriptions.length})
        </h2>
        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
          自动发现本机 Claude Code / Codex / Copilot 登录态，无需复制粘贴密钥
        </span>
      </div>

      <div className="grid-2" style={{ marginBottom: 28 }}>
        {subscriptions.map((p) => {
          const pct = p.quotaUsedPct ?? 0;
          const barTone = pct >= 80 ? 'cinnabar' : pct >= 60 ? 'ochre' : 'jade';
          return (
            <div key={p.id} className="surface-card" style={{ padding: 18 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 15.5, fontWeight: 650 }}>{p.name}</span>
                    {renderHealthBadge(p)}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                    {p.accountLabel}
                  </div>
                </div>
                <button
                  className={`switch ${p.enabled ? 'on' : ''}`}
                  onClick={() => onToggleProvider(p.id)}
                  aria-label={`启用或停用 ${p.name}`}
                >
                  <span className="switch-knob" />
                </button>
              </div>

              <div style={{ marginBottom: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                    marginBottom: 6,
                  }}
                >
                  <span style={{ color: 'var(--ink-secondary)' }}>
                    当前窗口已用 <strong className="tabular">{pct}%</strong>
                  </span>
                  <span
                    className="tabular"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      color: (p.quotaResetInMinutes ?? 999) < 90 ? 'var(--accent)' : 'var(--ink-muted)',
                      fontWeight: (p.quotaResetInMinutes ?? 999) < 90 ? 600 : 400,
                    }}
                  >
                    <Clock size={12} />
                    {formatResetCountdown(p.quotaResetInMinutes)}
                  </span>
                </div>
                <div className="progress-track">
                  <div className={`progress-fill ${barTone}`} style={{ width: `${pct}%` }} />
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                {p.models.map((m) => (
                  <span key={m.id} className="tag tag-mono">
                    {p.id}/{m.id}
                  </span>
                ))}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: 12,
                  borderTop: '1px solid var(--border-subtle)',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span className="tag tag-cerulean tag-mono">{protocolLabel(p.protocol)}</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  {p.health === 'healthy' ? (
                    <button
                      className="btn btn-sm"
                      onClick={() => onSetHealth(p.id, 'rate_limited')}
                    >
                      模拟 429 限流
                    </button>
                  ) : (
                    <button
                      className="btn btn-sm btn-accent"
                      onClick={() => onSetHealth(p.id, 'healthy')}
                    >
                      恢复健康状态
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Section 2: API Providers & Local */}
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
          API 供应商、Coding Plan 与本机推理 ({apiAndLocal.length})
        </h2>
        <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
          支持同一厂商配置多个 Key 轮询，永不读取 Shell 环境变量
        </span>
      </div>

      <div className="grid-3">
        {apiAndLocal.map((p) => (
          <div key={p.id} className="surface-card" style={{ padding: 17, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {p.kind === 'local' ? (
                      <Cpu size={14} color="var(--accent)" />
                    ) : (
                      <Server size={14} color="var(--ink-muted)" />
                    )}
                    <span style={{ fontWeight: 600, fontSize: 14.5 }}>{p.name}</span>
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 3 }}>
                    {p.baseUrl}
                  </div>
                </div>
                <button
                  className={`switch ${p.enabled ? 'on' : ''}`}
                  onClick={() => onToggleProvider(p.id)}
                  aria-label={`切换 ${p.name}`}
                >
                  <span className="switch-knob" />
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                {renderHealthBadge(p)}
                {p.keyPreview && (
                  <span className="tag tag-mono">
                    <KeyRound size={10} /> {p.keyPreview}
                  </span>
                )}
                {p.balanceUsd != null && (
                  <span className="tag tag-mono tabular">
                    余额 {state.currency === 'CNY' ? `¥${(p.balanceUsd * 7.22).toFixed(1)}` : `$${p.balanceUsd.toFixed(2)}`}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 14 }}>
                {p.models.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12,
                      padding: '5px 8px',
                      borderRadius: 6,
                      background: 'var(--bg-surface-subtle)',
                    }}
                  >
                    <span className="mono">{p.id}/{m.id}</span>
                    <span className="mono tabular" style={{ color: 'var(--ink-muted)' }}>
                      {m.inputPricePerM === 0 ? 'FREE' : `$${m.inputPricePerM}/M`}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              {editingKeyProviderId === p.id && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (inlineKeyInput.trim()) {
                      onUpdateKey(p.id, inlineKeyInput);
                    }
                    setInlineKeyInput('');
                    setEditingKeyProviderId(null);
                  }}
                  style={{ display: 'flex', gap: 6, marginBottom: 10 }}
                >
                  <input
                    autoFocus
                    type="password"
                    className="input mono"
                    style={{ height: 30, fontSize: 12 }}
                    placeholder="粘贴 API Key…"
                    value={inlineKeyInput}
                    onChange={(e) => setInlineKeyInput(e.target.value)}
                  />
                  <button type="submit" className="btn btn-sm btn-primary">
                    保存
                  </button>
                </form>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--border-subtle)', gap: 6, flexWrap: 'wrap' }}>
                <span className="tag tag-mono">{protocolLabel(p.protocol)}</span>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                  {p.kind !== 'local' && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setEditingKeyProviderId(editingKeyProviderId === p.id ? null : p.id);
                        setInlineKeyInput('');
                      }}
                    >
                      <KeyRound size={11} />
                      <span>{p.keyPreview ? '更新 Key' : '配置 Key'}</span>
                    </button>
                  )}
                  {localGatewayLive && (
                    <button
                      className="btn btn-sm"
                      onClick={() => onTestConnection(p.id)}
                    >
                      测试连通性
                    </button>
                  )}
                  {p.health === 'healthy' ? (
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => onSetHealth(p.id, p.kind === 'local' ? 'cooldown' : 'out_of_credit')}
                    >
                      {p.kind === 'local' ? '模拟离线' : '模拟耗尽'}
                    </button>
                  ) : (
                    <button className="btn btn-sm btn-accent" onClick={() => onSetHealth(p.id, 'healthy')}>
                      恢复可用
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Add Provider Modal */}
      {addModalOpen && (
        <div className="modal-backdrop" onClick={() => setAddModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="surface-card-header">
              <div>
                <h3 className="surface-card-title">从预设添加供应商</h3>
                <div className="surface-card-sub">选好预设粘贴 Key 即可，模型列表自动同步</div>
              </div>
              <button className="btn btn-icon btn-ghost" onClick={() => setAddModalOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddPreset} style={{ padding: 18, overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginBottom: 16 }}>
                {PROVIDER_PRESETS.map((preset) => {
                  const chosen = selectedPreset.id === preset.id;
                  return (
                    <button
                      type="button"
                      key={preset.id}
                      onClick={() => setSelectedPreset(preset)}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: chosen ? '1px solid var(--accent)' : '1px solid var(--border-default)',
                        background: chosen ? 'var(--accent-soft)' : 'var(--bg-surface)',
                        textAlign: 'left',
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{preset.name}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                        {preset.region} · {preset.defaultModel.id}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                  {selectedPreset.kind === 'local' ? '本地服务地址（免密钥）' : 'API Key（仅保存在灵鹊本地）'}
                </label>
                {selectedPreset.kind === 'local' ? (
                  <input className="input mono" value={selectedPreset.baseUrl} readOnly />
                ) : (
                  <input
                    className="input mono"
                    type="password"
                    placeholder="粘贴 sk-... 或 Coding Plan Key（可留空体验示例）"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                  />
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setAddModalOpen(false)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  接入此供应商
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deep Link Modal */}
      {deepLinkOpen && (
        <div className="modal-backdrop" onClick={() => setDeepLinkOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="surface-card-header">
              <div>
                <h3 className="surface-card-title">「添加到灵鹊」导入链接 (Deep Link)</h3>
                <div className="surface-card-sub">
                  兼容厂商官网一键导入协议，无需手工填写 Base URL 与模型名
                </div>
              </div>
              <button className="btn btn-icon btn-ghost" onClick={() => setDeepLinkOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ padding: 18 }}>
              <textarea
                className="textarea mono"
                rows={3}
                value={deepLinkText}
                onChange={(e) => setDeepLinkText(e.target.value)}
                style={{ marginBottom: 14, fontSize: 12 }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button className="btn" onClick={() => setDeepLinkOpen(false)}>
                  取消
                </button>
                <button className="btn btn-accent" onClick={handleDeepLinkImport}>
                  解析并导入池中
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
