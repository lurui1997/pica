import React from 'react';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import { PicaLogo } from '../PicaLogo';

interface WelcomeViewProps {
  theme: 'light' | 'dark';
  showLocalShortcut: boolean;
  onToggleTheme: () => void;
  onOpenQuickstart: () => void;
  onOpenDemo: () => void;
  onOpenConsole: () => void;
}

export const WelcomeView: React.FC<WelcomeViewProps> = ({
  theme,
  showLocalShortcut,
  onToggleTheme,
  onOpenQuickstart,
  onOpenDemo,
  onOpenConsole,
}) => {
  return (
    <div className="landing" id="landing-root">
      <header className="landing-top">
        <div className="landing-wrap landing-top-inner">
          <div className="landing-brand">
            <PicaLogo size={32} />
            <div>
              <div className="landing-brand-name">
                灵鹊 <span>Pica</span>
              </div>
              <div className="landing-brand-sub">本机网关 · 安全控制面板</div>
            </div>
          </div>
          <div className="landing-top-actions">
            <button
              id="landing-theme-toggle"
              className="btn btn-sm"
              onClick={onToggleTheme}
              title="切换宣纸浅色 / 夜羽深色"
            >
              {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
              <span>{theme === 'light' ? '夜羽' : '宣纸'}</span>
            </button>
            {showLocalShortcut && (
              <button className="btn btn-sm" onClick={onOpenConsole}>
                打开控制台
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="landing-wrap">
        <section className="landing-hero">
          <p className="landing-kicker">跑在你自己的电脑上</p>
          <h1 className="landing-title">你的 Coding Agent，先经过你自己的电脑。</h1>
          <p className="landing-lede">
            Pica 是运行在你本机的 AI Agent 协议网关与安全控制面板。当前这个网页提供交互演练和安装引导；真实的代理转发和隐私脱敏，需要在本地运行才生效。
          </p>
          <div className="landing-cta">
            <button id="btn-open-quickstart" className="btn btn-primary btn-lg" onClick={onOpenQuickstart}>
              本地安装（30 秒跑起来）
              <ArrowRight size={15} />
            </button>
            <button id="btn-open-demo" className="btn btn-lg" onClick={onOpenDemo}>
              打开交互演示
            </button>
          </div>
        </section>

        <figure className="landing-flow" aria-label="请求经过本地网关再到达模型供应商">
          <figcaption className="landing-flow-caption">一次请求的路径</figcaption>
          <div className="landing-flow-row">
            <article className="landing-node">
              <p className="landing-node-kicker">从这里出发</p>
              <h2>你的 Coding Agent</h2>
              <p>Claude Code、Codex、Cursor，以及任何兼容 OpenAI 或 Anthropic 的客户端。</p>
            </article>

            <div className="landing-arrow" aria-hidden="true">
              <svg viewBox="0 0 64 16" width="64" height="16">
                <line x1="0" y1="8" x2="52" y2="8" stroke="currentColor" strokeWidth="1.25" />
                <path d="M46 2 L60 8 L46 14" fill="none" stroke="currentColor" strokeWidth="1.25" />
              </svg>
            </div>

            <article className="landing-node landing-node-focus">
              <p className="landing-node-kicker">留在你的电脑</p>
              <h2>本地 Pica 网关</h2>
              <p className="landing-addr mono">127.0.0.1:3425</p>
              <ul className="landing-chips">
                <li>协议互转</li>
                <li>隐私脱敏</li>
                <li>429 自动切换</li>
                <li>审批门</li>
              </ul>
            </article>

            <div className="landing-arrow" aria-hidden="true">
              <svg viewBox="0 0 64 16" width="64" height="16">
                <line x1="0" y1="8" x2="52" y2="8" stroke="currentColor" strokeWidth="1.25" />
                <path d="M46 2 L60 8 L46 14" fill="none" stroke="currentColor" strokeWidth="1.25" />
              </svg>
            </div>

            <article className="landing-node">
              <p className="landing-node-kicker">再交给模型</p>
              <h2>多个模型供应商</h2>
              <p>Anthropic、OpenAI、Gemini、Ollama，以及你自己添加的上游。</p>
            </article>
          </div>
        </figure>

        <section className="landing-cards" aria-label="它解决的三件事">
          <article className="landing-card">
            <p className="landing-card-index">01</p>
            <h3>协议各说各话</h3>
            <p>Claude Code 说 Anthropic，Codex 说 OpenAI。网关在本机把它们译成供应商听得懂的格式，工具调用和流式输出都保留。</p>
          </article>
          <article className="landing-card">
            <p className="landing-card-index">02</p>
            <h3>额度突然被限流</h3>
            <p>某个供应商返回 429 时，在第一个字回来之前换到下一个还能用的模型。你不用停下来改配置。</p>
          </article>
          <article className="landing-card">
            <p className="landing-card-index">03</p>
            <h3>密钥不该出门</h3>
            <p>手机号、密钥和内网地址在离开这台电脑之前换成占位符，模型的回答回来后再还原。</p>
          </article>
        </section>
      </main>
    </div>
  );
};
