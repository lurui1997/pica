import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { NavSection } from '../types/pica';

const BANNER_KEY = 'pica.demoBanner.dismissed';
const TOUR_KEY = 'pica.quickstart.dismissed';
const TOUR_COLLAPSE_KEY = 'pica.quickstart.collapsed';

const STEPS: { n: string; title: string; detail: string; section: NavSection }[] = [
  {
    n: '①',
    title: '审批一个 HITL 任务',
    detail: '在协作看板里放行、打回或接管一次高风险变更',
    section: 'workspace',
  },
  {
    n: '②',
    title: '试一次本地隐私脱敏',
    detail: '看密钥如何在离开这台浏览器之前换成占位符',
    section: 'masking',
  },
  {
    n: '③',
    title: '看一次四协议互转',
    detail: '对照 Anthropic、Responses、Chat 与 Gemini',
    section: 'gateway',
  },
];

interface DemoModeNoticeProps {
  onNavigate: (section: NavSection) => void;
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean) {
  try {
    if (on) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    // ignore private mode
  }
}

export const DemoModeNotice: React.FC<DemoModeNoticeProps> = ({ onNavigate }) => {
  const [bannerOn, setBannerOn] = useState(false);
  const [tourOn, setTourOn] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setBannerOn(!readFlag(BANNER_KEY));
    setTourOn(!readFlag(TOUR_KEY));
    setCollapsed(readFlag(TOUR_COLLAPSE_KEY));
  }, []);

  if (!bannerOn && !tourOn) return null;

  return (
    <div className="demo-notice">
      {bannerOn && (
        <div className="demo-banner" role="status">
          <p>
            这是在线演练：操作只留在这个浏览器里，不会改本机配置，也不会发给真实模型。
          </p>
          <button
            id="btn-banner-quickstart"
            className="btn btn-sm"
            onClick={() => onNavigate('quickstart')}
          >
            本地安装
          </button>
          <button
            className="btn btn-sm btn-ghost demo-dismiss"
            onClick={() => {
              writeFlag(BANNER_KEY, true);
              setBannerOn(false);
            }}
            aria-label="关闭演练模式提示"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {tourOn && (
        <div className="quickstart">
          <div className="quickstart-head">
            <div>
              <div className="quickstart-kicker">三步看懂灵鹊</div>
              <div className="quickstart-title">从审批、脱敏到协议互转</div>
            </div>
            <div className="quickstart-actions">
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  const next = !collapsed;
                  setCollapsed(next);
                  writeFlag(TOUR_COLLAPSE_KEY, next);
                }}
                aria-expanded={!collapsed}
              >
                {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                <span>{collapsed ? '展开' : '收起'}</span>
              </button>
              <button
                className="btn btn-sm btn-ghost demo-dismiss"
                onClick={() => {
                  writeFlag(TOUR_KEY, true);
                  setTourOn(false);
                }}
                aria-label="关闭快速体验引导"
              >
                <X size={14} />
              </button>
            </div>
          </div>
          {!collapsed && (
            <div className="quickstart-steps">
              {STEPS.map((step) => (
                <button
                  key={step.section}
                  className="quickstart-step"
                  onClick={() => onNavigate(step.section)}
                >
                  <span className="quickstart-index">{step.n}</span>
                  <span>
                    <span className="quickstart-step-title">{step.title}</span>
                    <span className="quickstart-step-detail">{step.detail}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
