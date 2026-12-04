import React from 'react';
import PixelLampBackground from './PixelLampBackground.jsx';
import { IconChevronLeft } from '../icons.jsx';
import { useDocTheme } from '../components.jsx';
import './auth-scene.css';

/**
 * 所有角色登录 / 配对页共用的全屏场景：
 * 像素灯场背景 + 居中卡片内容；深松底 / 浅纸底跟随当前主题。
 */
export default function AuthScene({ children }) {
  const theme = useDocTheme();
  return (
    <div className="auth-scene" data-theme-name={theme}>
      <PixelLampBackground theme={theme} />
      <a className="auth-home" href="/">
        <IconChevronLeft size={15} />
        <span>返回首页</span>
      </a>
      {children}
    </div>
  );
}
