import React, { useState } from 'react';
import { buildQuickstartSnippets } from '../../content/quickstartSnippets';
import { CopyBlock } from '../CopyBlock';

type InstallTab = 'script' | 'source';
type AgentTab = 'claude' | 'codex' | 'openai';

interface QuickstartViewProps {
  port: number;
  canProbe: boolean;
  onCopy: (text: string, label: string) => void;
}

export const QuickstartView: React.FC<QuickstartViewProps> = ({ port, canProbe, onCopy }) => {
  const snippets = buildQuickstartSnippets(port);
  const [installTab, setInstallTab] = useState<InstallTab>('script');
  const [agentTab, setAgentTab] = useState<AgentTab>('claude');
  const [probe, setProbe] = useState<'idle' | 'loading' | 'ok' | 'fail'>('idle');
  const [probeDetail, setProbeDetail] = useState('');

  const runProbe = async () => {
    setProbe('loading');
    setProbeDetail('');
    try {
      const res = await fetch(`${snippets.origin}/api/health`, { cache: 'no-store' });
      const data = (await res.json()) as { ok?: boolean; mode?: string; version?: string };
      if (res.ok && data.ok && data.mode === 'local-gateway') {
        setProbe('ok');
        setProbeDetail(
          data.version ? `已连通 · local-gateway · v${data.version}` : '已连通 · local-gateway'
        );
      } else {
        setProbe('fail');
        setProbeDetail('网关有响应，但健康检查没有通过。');
      }
    } catch {
      setProbe('fail');
      setProbeDetail('没有连上。请确认本机已经执行 pica start 或 npm start。');
    }
  };

  return (
    <div id="quickstart-root">
      <header className="page-hero">
        <div>
          <h1 className="page-hero-title">三步，接到你的电脑上。</h1>
          <p className="page-hero-desc">
            下面的命令和配置对应仓库里真实的端口、路径和协议。复制后即可使用。启动完成后，本机控制台就是{' '}
            <span className="mono">{snippets.origin}</span>。
          </p>
        </div>
      </header>

      <ol className="setup-steps">
        <li className="setup-step" id="qs-step-1">
          <div className="setup-step-index">1</div>
          <div className="setup-step-body">
            <h2>在本地启动 Pica 网关</h2>
            <p>
              任选一种方式。启动后网关监听 <span className="mono">{snippets.origin}</span>
              ，同一个地址就是控制台。需要 Node.js 18+ 和 git。
            </p>
            <div className="segmented setup-tabs" role="tablist" aria-label="安装方式">
              <button
                id="tab-install-script"
                className={`segmented-btn ${installTab === 'script' ? 'active' : ''}`}
                role="tab"
                aria-selected={installTab === 'script'}
                onClick={() => setInstallTab('script')}
              >
                一键安装
              </button>
              <button
                id="tab-install-source"
                className={`segmented-btn ${installTab === 'source' ? 'active' : ''}`}
                role="tab"
                aria-selected={installTab === 'source'}
                onClick={() => setInstallTab('source')}
              >
                从源码启动
              </button>
            </div>
            {installTab === 'script' ? (
              <CopyBlock
                copyId="btn-copy-install"
                text={snippets.install}
                label="已复制安装命令"
                onCopied={onCopy}
              />
            ) : (
              <CopyBlock
                copyId="btn-copy-source"
                text={snippets.source}
                label="已复制源码启动命令"
                onCopied={onCopy}
              />
            )}
            <p className="setup-note">
              安装脚本会把 <span className="mono">pica</span> 放到 <span className="mono">~/.local/bin</span>
              。如果终端找不到这条命令，先把该目录加进 PATH，再执行 <span className="mono">pica start</span>。
              已经在仓库目录里的话，直接 <span className="mono">npm start</span> 即可。
            </p>
          </div>
        </li>

        <li className="setup-step" id="qs-step-2">
          <div className="setup-step-index">2</div>
          <div className="setup-step-body">
            <h2>把 Coding Agent 接到本地网关</h2>
            <p>
              占位密钥 <span className="mono">pica</span> 只为了让客户端带上一个非空 Key。来自本机的请求不会校验它。远程访问才需要{' '}
              <span className="mono">pica token create</span> 签发的 <span className="mono">pica_tok_</span>。
            </p>
            <div className="segmented setup-tabs" role="tablist" aria-label="选择要接入的 Agent">
              <button
                id="tab-claude"
                className={`segmented-btn ${agentTab === 'claude' ? 'active' : ''}`}
                role="tab"
                aria-selected={agentTab === 'claude'}
                onClick={() => setAgentTab('claude')}
              >
                Claude Code
              </button>
              <button
                id="tab-codex"
                className={`segmented-btn ${agentTab === 'codex' ? 'active' : ''}`}
                role="tab"
                aria-selected={agentTab === 'codex'}
                onClick={() => setAgentTab('codex')}
              >
                Codex
              </button>
              <button
                id="tab-openai"
                className={`segmented-btn ${agentTab === 'openai' ? 'active' : ''}`}
                role="tab"
                aria-selected={agentTab === 'openai'}
                onClick={() => setAgentTab('openai')}
              >
                Cursor / OpenAI 兼容
              </button>
            </div>

            {agentTab === 'claude' && (
              <div className="setup-pane" role="tabpanel">
                <p className="setup-note">
                  写入 <span className="mono">~/.claude/settings.json</span> 的 env 段，字段与{' '}
                  <span className="mono">pica claude &lt;model&gt;</span> 写回磁盘的一致。Claude Code 会请求{' '}
                  <span className="mono">POST /v1/messages</span>，所以基址不带 <span className="mono">/v1</span>。
                </p>
                <CopyBlock
                  copyId="btn-copy-claude-json"
                  text={snippets.claudeJson}
                  label="已复制 Claude Code 配置"
                  onCopied={onCopy}
                />
                <p className="setup-note">也可以只在当前终端导出：</p>
                <CopyBlock
                  copyId="btn-copy-claude-shell"
                  text={snippets.claudeShell}
                  label="已复制 Claude Code 环境变量"
                  onCopied={onCopy}
                />
              </div>
            )}

            {agentTab === 'codex' && (
              <div className="setup-pane" role="tabpanel">
                <p className="setup-note">
                  追加到 <span className="mono">~/.codex/config.toml</span>。Codex 走{' '}
                  <span className="mono">POST /v1/responses</span>，<span className="mono">wire_api</span> 固定为{' '}
                  <span className="mono">responses</span>。
                </p>
                <CopyBlock
                  copyId="btn-copy-codex-toml"
                  text={snippets.codexToml}
                  label="已复制 Codex 配置"
                  onCopied={onCopy}
                />
                <p className="setup-note">
                  <span className="mono">env_key</span> 是环境变量名，不是密钥本身：
                </p>
                <CopyBlock
                  copyId="btn-copy-codex-shell"
                  text={snippets.codexShell}
                  label="已复制 Codex 环境变量"
                  onCopied={onCopy}
                />
              </div>
            )}

            {agentTab === 'openai' && (
              <div className="setup-pane" role="tabpanel">
                <p className="setup-note">
                  Cursor CLI 读 <span className="mono">~/.cursor/cli-config.json</span>，协议是 OpenAI Chat，基址要带{' '}
                  <span className="mono">/v1</span>，请求打到 <span className="mono">POST /v1/chat/completions</span>。
                </p>
                <CopyBlock
                  copyId="btn-copy-cursor-json"
                  text={snippets.cursorJson}
                  label="已复制 Cursor 配置"
                  onCopied={onCopy}
                />
                <p className="setup-note">其他 OpenAI 兼容客户端可以直接导出：</p>
                <CopyBlock
                  copyId="btn-copy-openai-shell"
                  text={snippets.openaiShell}
                  label="已复制 OpenAI 兼容环境变量"
                  onCopied={onCopy}
                />
              </div>
            )}
          </div>
        </li>

        <li className="setup-step" id="qs-step-3">
          <div className="setup-step-index">3</div>
          <div className="setup-step-body">
            <h2>验证流量已经走通</h2>
            <p>
              健康检查返回 <span className="mono">"ok": true</span> 和{' '}
              <span className="mono">"mode": "local-gateway"</span> 即表示网关在听。然后在本机打开{' '}
              <span className="mono">{snippets.origin}</span>，侧边栏显示「本地网关已直连」，接入就完成了。
            </p>
            <CopyBlock
              copyId="btn-copy-health"
              text={snippets.healthCurl}
              label="已复制健康检查命令"
              onCopied={onCopy}
            />
            <p className="setup-note">想确认模型列表，可以再探测一次：</p>
            <CopyBlock
              copyId="btn-copy-models"
              text={snippets.modelsCurl}
              label="已复制模型列表命令"
              onCopied={onCopy}
            />
            {canProbe && (
              <div className="setup-probe">
                <button
                  id="btn-probe-gateway"
                  className="btn btn-primary"
                  onClick={() => {
                    void runProbe();
                  }}
                  disabled={probe === 'loading'}
                >
                  {probe === 'loading' ? '正在探测…' : '探测本机网关'}
                </button>
                {probe !== 'idle' && probe !== 'loading' && (
                  <p id="probe-result" className={probe === 'ok' ? 'setup-probe-ok' : 'setup-probe-fail'}>
                    {probeDetail}
                  </p>
                )}
              </div>
            )}
          </div>
        </li>
      </ol>
    </div>
  );
};
