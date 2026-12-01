import React from 'react';
import PixelLampBackground from './PixelLampBackground.jsx';
import { IconChevronLeft } from '../icons.jsx';
import './auth-scene.css';

/**
 * 所有角色登录 / 配对页共用的全屏场景：
 * 深松底 + 像素灯场背景 + 居中卡片内容。
 */
export default function AuthScene({ children }) {
  return (
    <div className="auth-scene">
      <PixelLampBackground />
      <a className="auth-home" href="/">
        <IconChevronLeft size={15} />
        <span>返回首页</span>
      </a>
      {children}
    </div>
  );
}
