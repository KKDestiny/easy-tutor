import React, { useId } from 'react';

/**
 * 笔尖生花标志图形：一支笔尖，花从两片笔缝之间开出来。
 * 「易生花」取自「妙笔生花」——笔尖落纸，话就开成花。
 *
 * 这是唯一的"画"组件：所有场景组件都从这里取路径，避免多处手抄。
 * 笔缝与（单色版的）花瓣用 mask 挖空，因此同一份图形可以落在任意底色上。
 *
 * tone:
 *  - tile  应用图标：深松底 + 暖瓷/米黄笔尖 + 琥珀花
 *  - light 浅底版：透明底 + 夜松/中松笔尖 + 深琥珀花
 *  - dark  深底版：透明底 + 暖瓷/米黄笔尖 + 琥珀花
 *  - mono  单色版：透明底，全部夜松；花瓣与笔缝一起挖空成剪影
 */
const TONES = {
  tile:  { tile: '#0E2626', left: '#F4EAD6', right: '#E0CB9F', flower: '#EDB24C', sparkle: '#EDB24C', mono: false },
  light: { tile: null,      left: '#0E2626', right: '#2C5A50', flower: '#A96F12', sparkle: '#A96F12', mono: false },
  dark:  { tile: null,      left: '#F4EAD6', right: '#E0CB9F', flower: '#EDB24C', sparkle: '#EDB24C', mono: false },
  mono:  { tile: null,      left: '#0E2626', right: '#0E2626', flower: null,      sparkle: '#0E2626', mono: true },
};

// 笔尖左右两片：平顶、微鼓的肩，收成尖。
const NIB_LEFT = 'M32 18.4L24.2 18.4Q21.9 18.4 21.7 20.7C21.4 24.4 21.9 28.4 23.1 32C24.9 37.6 28.3 44 32 50.2Z';
const NIB_RIGHT = 'M32 18.4L39.8 18.4Q42.1 18.4 42.3 20.7C42.6 24.4 42.1 28.4 40.9 32C39.1 37.6 35.7 44 32 50.2Z';
// 笔缝：从花心下面一直开到笔尖。
const SLIT = 'M32 33.2V45.2';
// 单瓣花形，绕花心旋转五次成一朵。
const PETAL = 'M32 27.824C30.58 26.264 30.353 24.314 31.205 23.417C31.716 22.832 32.284 22.832 32.795 23.417C33.647 24.314 33.42 26.264 32 27.824Z';
const PETAL_ANGLES = [-72, 0, 72, 144, 216];
const SPARKLE = 'M51.4 5.75c.4 2.7 1.45 3.75 4.15 4.15-2.7.4-3.75 1.45-4.15 4.15-.4-2.7-1.45-3.75-4.15-4.15 2.7-.4 3.75-1.45 4.15-4.15Z';
// 笔尖与花整体放大一点，避免在圆角底座里显得空。
const SCALE = 'translate(32 32) scale(1.2) translate(-32 -32)';

export function BloomNibMark({ tone = 'tile', size = 64, className = '', title }) {
  const c = TONES[tone] || TONES.tile;
  // mask id 必须全页唯一：同一页会同时出现图标、字标与页脚多份标志。
  const maskId = `bloom-${useId().replace(/:/g, '')}`;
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
      <g transform={SCALE}>
        <mask id={maskId}>
          {/* 遮罩范围留足余量：外层的放大不能把笔尖裁掉。 */}
          <rect x="-64" y="-64" width="192" height="192" fill="#fff" />
          <path d={SLIT} stroke="#000" strokeWidth="1.7" strokeLinecap="round" fill="none" />
          {c.mono
            ? PETAL_ANGLES.map((a) => (
              <path key={a} d={PETAL} fill="#000" transform={`rotate(${a} 32 27.2)`} />
            ))
            : null}
        </mask>
        <g mask={`url(#${maskId})`}>
          <path d={NIB_LEFT} fill={c.left} />
          <path d={NIB_RIGHT} fill={c.right} />
        </g>
        {c.flower ? (
          <g fill={c.flower}>
            {PETAL_ANGLES.map((a) => (
              <path key={a} d={PETAL} transform={`rotate(${a} 32 27.2)`} />
            ))}
          </g>
        ) : null}
      </g>
      <path d={SPARKLE} fill={c.sparkle} />
    </svg>
  );
}

export default BloomNibMark;
