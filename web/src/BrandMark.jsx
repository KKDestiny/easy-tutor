import React from 'react';
import { BrandIcon } from './brand/BrandLogo.jsx';

/**
 * 兼容旧调用：页面里所有 <BrandMark /> 现在都渲染笔尖生花应用图标。
 * 新代码请直接用 <BrandLogo variant="app" /> 或 <BrandLockup />。
 */
export default function BrandMark({ className = '' }) {
  return (
    <span className={`brandmark${className ? ` ${className}` : ''}`} aria-hidden="true">
      <BrandIcon size={34} title={null} />
    </span>
  );
}
