import React, { useId } from 'react';

/**
 * 易启学品牌图标：深青绿底 + 展开的书页 + 启明火花。
 * 家庭模式与学校模式共用同一枚图标，不再随模式换图形。
 */
export default function BrandMark({ className = '' }) {
  const uid = useId().replace(/[:]/g, '');
  const bg = `bm-bg-${uid}`;
  const page = `bm-page-${uid}`;
  return (
    <span className={`brandmark${className ? ` ${className}` : ''}`}>
      <svg viewBox="0 0 48 48" role="img" aria-label="易启学">
        <defs>
          <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0B3B3E" />
            <stop offset="0.58" stopColor="#136057" />
            <stop offset="1" stopColor="#23957A" />
          </linearGradient>
          <linearGradient id={page} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" />
            <stop offset="1" stopColor="#E4F5EE" />
          </linearGradient>
        </defs>
        <rect width="48" height="48" rx="13" fill={`url(#${bg})`} />
        <rect x="0.9" y="0.9" width="46.2" height="46.2" rx="12.2" fill="none"
          stroke="#FFFFFF" strokeOpacity="0.16" strokeWidth="1.4" />
        <path
          d="M23.15 19c-3.7-1.7-7.7-2.1-11.8-.9-.7.2-1.1.6-1.1 1.3v14.9c0 .8.4 1.2 1.2 1.1 3.8-.8 7.8-.4 11.7 1.1V19Z"
          fill={`url(#${page})`}
        />
        <path
          d="M24.85 19c3.7-1.7 7.7-2.1 11.8-.9.7.2 1.1.6 1.1 1.3v14.9c0 .8-.4 1.2-1.2 1.1-3.8-.8-7.8-.4-11.7 1.1V19Z"
          fill="#F7FCF9" opacity="0.9"
        />
        <path d="M24 19.4v16.1" stroke="#0A3437" strokeOpacity="0.25" strokeWidth="1.1" />
        <path
          d="M35.8 7.8c.5 3.7 1.7 4.9 5.4 5.4-3.7.5-4.9 1.7-5.4 5.4-.5-3.7-1.7-4.9-5.4-5.4 3.7-.5 4.9-1.7 5.4-5.4Z"
          fill="#F4B942"
        />
        <circle cx="11.6" cy="13.2" r="1.35" fill="#F4B942" opacity="0.9" />
      </svg>
    </span>
  );
}
