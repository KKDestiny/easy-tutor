import React from 'react';
import { BloomNibMark } from './BloomNibMark.jsx';
import './brand.css';

/**
 * 品牌标志的场景组件。
 *
 * <BrandIcon />            应用图标（深松圆角底）
 * <BrandLockup />          横向锁定：图标 + 易生花 + 可选 EasyTutor / 副标题
 * <BrandLight />           浅底版图形：去掉圆角底，夜松 + 深琥珀
 * <BrandLogo variant="…" /> 场景入口：app / lockup / light
 *
 * tone: paper（纸面，深松图标 + 当前文字色）
 *       ink  （墨底，暖瓷图形 + 暖瓷字）
 *       light（浅底，夜松/中松图形 + 当前文字色）
 */
const MARK_TONE = { paper: 'tile', ink: 'dark', light: 'light' };

export function BrandIcon({ size = 34, className = '', title = '易生花' }) {
  return <BloomNibMark tone="tile" size={size} className={className} title={title} />;
}

export function BrandLight({ size = 64, className = '', title = '易生花' }) {
  return <BloomNibMark tone="light" size={size} className={className} title={title} />;
}

export function BrandLockup({
  tone = 'paper',
  size = 28,
  sub = '',
  showEnglish = false,
  wordmark = '易生花',
  english = 'EasyTutor',
  className = '',
  ...rest
}) {
  const markTone = MARK_TONE[tone] || MARK_TONE.paper;
  return (
    <span
      className={`brand-lockup brand-lockup--${tone}${className ? ` ${className}` : ''}`}
      style={{ '--brand-size': `${size}px` }}
      {...rest}
    >
      <BloomNibMark tone={markTone} size={size} className="brand-lockup__mark" />
      <span className="brand-lockup__text">
        <span className="brand-lockup__line">
          <span className="brand-lockup__cn">{wordmark}</span>
          {showEnglish ? <span className="brand-lockup__en">{english}</span> : null}
        </span>
        {sub ? <span className="brand-lockup__sub">{sub}</span> : null}
      </span>
    </span>
  );
}

export default function BrandLogo({ variant = 'app', ...props }) {
  if (variant === 'lockup') return <BrandLockup {...props} />;
  if (variant === 'light') return <BrandLockup tone="light" {...props} />;
  if (variant === 'lightmark') return <BrandLight {...props} />;
  return <BrandIcon {...props} />;
}
