import React from 'react';

/**
 * 折页灯（灯下）标志图形。
 * 这是唯一的"画"组件：所有场景组件都从这里取路径，避免六处手抄。
 *
 * tone:
 *  - tile  应用图标：深松底 + 暖瓷/米黄 + 灯火
 *  - light 浅底版：透明底 + 夜松/中松 + 深琥珀
 *  - dark  深底版：透明底 + 暖瓷/米黄 + 灯火
 *  - mono  单色版：透明底，全部夜松
 */
const TONES = {
  tile:  { tile: '#0E2626', lamp: '#F4EAD6', lamp2: '#E8D6B4', glow: '#EDB24C', stem: 0.78 },
  light: { tile: null,      lamp: '#0E2626', lamp2: '#2C5A50', glow: '#A96F12', stem: 0.78 },
  dark:  { tile: null,      lamp: '#F4EAD6', lamp2: '#E8D6B4', glow: '#EDB24C', stem: 0.78 },
  mono:  { tile: null,      lamp: '#0E2626', lamp2: '#0E2626', glow: '#0E2626', stem: 0.6 },
};

export function FoldLampMark({ tone = 'tile', size = 64, className = '', title }) {
  const c = TONES[tone] || TONES.tile;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {c.tile ? <rect width="64" height="64" rx="14.5" fill={c.tile} /> : null}
      <path d="M32 28.5V46" stroke={c.lamp} strokeOpacity={c.stem} strokeWidth="2.8" strokeLinecap="round" />
      <path d="M23 47.2H41" stroke={c.lamp} strokeWidth="2.8" strokeLinecap="round" />
      <path d="M26 49.8H38" stroke={c.glow} strokeWidth="1.8" strokeLinecap="round" opacity=".9" />
      <path
        d="M26.5 15.5C24.2 18.6 20.7 24.1 19.5 28.5H31.4V15.5Z"
        fill={c.lamp}
        stroke={c.lamp}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M32.6 15.5H37.5C39.8 18.6 43.3 24.1 44.5 28.5H32.6Z"
        fill={c.lamp2}
        stroke={c.lamp2}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path d="M20.4 25.7H43.6L44.5 28.5H19.5Z" fill={c.glow} />
      <path
        d="M46.5 9.8c.4 2.7 1.45 3.75 4.15 4.15-2.7.4-3.75 1.45-4.15 4.15-.4-2.7-1.45-3.75-4.15-4.15 2.7-.4 3.75-1.45 4.15-4.15Z"
        fill={c.glow}
      />
    </svg>
  );
}

export default FoldLampMark;
