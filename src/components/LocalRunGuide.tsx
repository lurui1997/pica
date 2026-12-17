import React, { useState } from 'react';
import { Copy, X } from 'lucide-react';

const INSTALL_CMD =
  'curl -fsSL https://raw.githubusercontent.com/lurui1997/pica/main/install.sh | sh';
const START_CMD = 'git clone https://github.com/lurui1997/pica.git && cd pica && npm install && npm run build && npm start';

interface LocalRunGuideProps {
  port: number;
  onClose: () => void;
  onCopy: (text: string, label: string) => void;
}

export const LocalRunGuide: React.FC<LocalRunGuideProps> = ({ port, onClose, onCopy }) => {
  const [copied, setCopied] = useState<'install' | 'start' | null>(null);

  const copy = (kind: 'install' | 'start', text: string, label: string) => {
    onCopy(text, label);
    setCopied(kind);
  };

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-panel local-guide"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-labelledby="local-guide-title"
      >
        <div className="surface-card-header">
          <div>
            <h2 id="local-guide-title" className="surface-card-title">
              本地运行指南
            </h2>
            <div className="surface-card-sub">在这台电脑上启动网关后，再打开本机控制台</div>
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>
        <div className="surface-card-body local-guide-body">
          <p>
            现在这个页面跑在浏览器里。直接请求 <span className="mono">127.0.0.1:{port}</span>{' '}
            会去连你自己的电脑；网关没启动时，浏览器只会报连接失败。
          </p>
          <p>
            在本机终端执行下面任一命令，然后打开{' '}
            <span className="mono">http://127.0.0.1:{port}</span>
            。若你已经在本机用开发服务器打开此页，地址栏加上 <span className="mono">?local=1</span>{' '}
            即可重新检测。
          </p>

          <div className="local-guide-block">
            <div className="local-guide-label">一键安装</div>
            <pre className="diff-block local-guide-code">{INSTALL_CMD}</pre>
            <button
              className="btn btn-sm"
              onClick={() => copy('install', INSTALL_CMD, '已复制安装命令')}
            >
              <Copy size={13} />
              <span>{copied === 'install' ? '已复制' : '复制 install.sh'}</span>
            </button>
          </div>

          <div className="local-guide-block">
            <div className="local-guide-label">从源码启动</div>
            <pre className="diff-block local-guide-code">{START_CMD}</pre>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => copy('start', START_CMD, '已复制启动命令')}
            >
              <Copy size={13} />
              <span>{copied === 'start' ? '已复制' : '复制启动命令'}</span>
            </button>
            <p className="local-guide-note">
              若已经在仓库目录中，直接执行 <code className="mono">npm start</code>。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
