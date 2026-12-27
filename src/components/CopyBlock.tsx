import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

interface CopyBlockProps {
  text: string;
  label: string;
  copyId?: string;
  onCopied?: (text: string, label: string) => void;
}

export const CopyBlock: React.FC<CopyBlockProps> = ({ text, label, copyId, onCopied }) => {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  const onCopy = async () => {
    const ok = await writeClipboard(text);
    setCopied(ok);
    setFailed(!ok);
    if (ok) onCopied?.(text, label);
    window.setTimeout(() => {
      setCopied(false);
      setFailed(false);
    }, 1600);
  };

  return (
    <div className="copy-block">
      <pre>
        <code>{text}</code>
      </pre>
      <button
        type="button"
        id={copyId}
        className={`btn btn-sm copy-block-btn ${copied ? 'btn-primary' : ''}`}
        onClick={() => {
          void onCopy();
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
        <span>{copied ? '已复制' : failed ? '复制失败' : '复制'}</span>
      </button>
    </div>
  );
};
