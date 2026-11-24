import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { IconClose, IconMoon, IconSun } from './icons.jsx';

/* ---------- 主题 ---------- */
export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('et-theme', theme);
}

export function ThemeToggle() {
  const [theme, setTheme] = useState(localStorage.getItem('et-theme') || 'light');
  useEffect(() => { applyTheme(theme); }, [theme]);
  const dark = theme === 'dark';
  return (
    <button
      className="themebtn"
      title={dark ? '切换到浅色' : '切换到深色'}
      aria-label={dark ? '切换到浅色' : '切换到深色'}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
    >
      {dark ? <IconSun size={17} /> : <IconMoon size={17} />}
    </button>
  );
}

/* ---------- 轻提示 ---------- */
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text) => {
    const id = Math.random().toString(36).slice(2);
    setItems((xs) => [...xs, { id, text }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 3000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast">{items.map((x) => <div key={x.id}>{x.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ---------- 弹窗 ---------- */
export function Modal({ title, onClose, children, footer, wide = false }) {
  return (
    <div className="sheet-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="sheet" style={{ height: 'auto', maxHeight: '86vh', width: wide ? 'min(860px, 96vw)' : 'min(520px, 94vw)' }}>
        <div className="sh">
          <b>{title}</b>
          <div className="spacer" />
          <button className="iconbtn" onClick={onClose} aria-label="关闭弹窗"><IconClose size={18} /></button>
        </div>
        <div style={{ padding: 16, overflowY: 'auto' }}>{children}</div>
        {footer ? <div style={{ padding: 12, borderTop: '1px solid var(--rule)' }}>{footer}</div> : null}
      </div>
    </div>
  );
}

export function Loading({ text = '加载中…' }) {
  return <div className="card muted">{text}</div>;
}

/** 各管理模块共用的页头：图标、标题、说明与右侧操作。 */
export function PageHead({ icon: Icon, title, desc, children }) {
  return (
    <div className="pagehead">
      {Icon ? <span className="pagehead-icon"><Icon size={20} /></span> : null}
      <div className="pagehead-copy">
        <h2>{title}</h2>
        {desc ? <p>{desc}</p> : null}
      </div>
      {children ? <div className="pagehead-actions">{children}</div> : null}
    </div>
  );
}

export function ErrBox({ error, onRetry }) {
  return (
    <div className="card">
      <b style={{ color: 'var(--mark)' }}>出错了</b>
      <p className="muted" style={{ margin: '4px 0 10px' }}>{String(error?.message || error)}</p>
      {onRetry ? <button className="btn ghost mini" onClick={onRetry}>重试</button> : null}
    </div>
  );
}

export function Meter({ value, tone = '' }) {
  return <div className="meter"><i className={tone} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} /></div>;
}
