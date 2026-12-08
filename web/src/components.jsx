import React, {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import './selectGroups.css';
import './learnerGender.css';
import { IconCheck, IconChevronDown, IconClose, IconMoon, IconSun } from './icons.jsx';

/* ---------- 主题 ---------- */
export function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('et-theme', theme);
}

/**
 * 跟随 <html data-theme> 的当前主题。
 * ThemeToggle 自己持有状态，画布类组件（登录场景背景）拿不到它，
 * 所以这里直接观察 html 上的属性变化，切换主题时能同步重绘。
 */
export function useDocTheme() {
  const [theme, setTheme] = useState(
    () => document.documentElement.getAttribute('data-theme') || localStorage.getItem('et-theme') || 'light',
  );
  useEffect(() => {
    const read = () => setTheme(document.documentElement.getAttribute('data-theme') || 'light');
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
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

/* ---------- 学习者头像 ---------- */
export function LearnerAvatar({ learner, className = '', title }) {
  const cls = `avatar${className ? ` ${className}` : ''}`;
  if (!learner) return <span className={cls} aria-hidden="true" />;
  return (
    <span className={cls} title={title ?? learner.name}>
      {learner.avatar
        ? <img src={learner.avatar} alt="" />
        : learner.initial}
    </span>
  );
}

/** 所有性别选择框统一选项：值与存储保持一致，标签带 ♂/♀。 */
export const GENDER_OPTIONS = [
  { value: '', label: '未填写' },
  { value: '男', label: '男 ♂' },
  { value: '女', label: '女 ♀' },
];

/** 孩子性别符号：男 ♂ 蓝、女 ♀ 粉；未填写时不渲染。 */
export function LearnerGenderMark({ gender, className = '' }) {
  const mark = gender === '男' ? '♂' : gender === '女' ? '♀' : '';
  if (!mark) return null;
  return (
    <span
      className={`learner-gender ${gender === '男' ? 'male' : 'female'}${className ? ` ${className}` : ''}`}
      title={gender}
      aria-label={gender}
    >
      {mark}
    </span>
  );
}

/* ---------- 复选框（避免浏览器原生控件） ---------- */
export function Checkbox({
  checked = false, onChange, disabled = false, children, ariaLabel, className = '',
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      className={`checkbox${checked ? ' on' : ''}${className ? ` ${className}` : ''}`}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
    >
      <span className="checkbox-box" aria-hidden="true">{checked ? <IconCheck size={12} strokeWidth={2.6} /> : null}</span>
      {children ? <span className="checkbox-text">{children}</span> : null}
    </button>
  );
}

/* ---------- 弹窗 ---------- */
export function Modal({
  title, onClose, children, footer, wide = false, headerExtra = null,
  sheetClassName = '', bodyClassName = '', sheetStyle, bodyStyle,
}) {
  return (
    <div className="sheet-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`sheet${sheetClassName ? ` ${sheetClassName}` : ''}`}
        style={{ height: 'auto', maxHeight: '86vh', width: wide ? 'min(860px, 96vw)' : 'min(520px, 94vw)', ...sheetStyle }}>
        <div className="sh">
          <b>{title}</b>
          <div className="spacer" />
          {headerExtra}
          <button className="iconbtn" onClick={onClose} aria-label="关闭弹窗"><IconClose size={18} /></button>
        </div>
        <div className={bodyClassName} style={{ padding: 16, overflowY: 'auto', ...bodyStyle }}>{children}</div>
        {footer ? <div style={{ padding: 12, borderTop: '1px solid var(--rule)' }}>{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title = '请确认', message, children, confirmText = '确认', cancelText = '取消',
  danger = false, busy = false, onConfirm, onCancel,
}) {
  return (
    <Modal
      title={title}
      onClose={() => { if (!busy) onCancel?.(); }}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onCancel} disabled={busy}>{cancelText}</button>
          <button
            type="button"
            className={`btn ${danger ? 'danger' : 'pri'} mini`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? '处理中…' : confirmText}
          </button>
        </div>
      )}
    >
      <p className="confirm-message">{message}</p>
      {children}
    </Modal>
  );
}

const ConfirmCtx = createContext(null);

/**
 * 应用内确认弹窗。用 `const confirm = useConfirm();` 后：
 *   if (!(await confirm('要删除吗？'))) return;
 * 不再使用浏览器原生 window.confirm。
 */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const resolverRef = useRef(null);

  const settle = useCallback((value) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    if (resolve) resolve(value);
  }, []);

  const confirm = useCallback((options) => new Promise((resolve) => {
    // 上一个确认还没关就被新请求覆盖时，按取消处理。
    resolverRef.current?.(false);
    resolverRef.current = resolve;
    setRequest(typeof options === 'string' ? { message: options } : { ...options });
  }), []);

  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {request ? (
        <ConfirmDialog
          title={request.title || '请确认'}
          message={request.message}
          confirmText={request.confirmText || '确认'}
          cancelText={request.cancelText || '取消'}
          danger={Boolean(request.danger)}
          onCancel={() => settle(false)}
          onConfirm={() => settle(true)}
        >
          {request.children}
        </ConfirmDialog>
      ) : null}
    </ConfirmCtx.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmCtx);
  if (!context) throw new Error('useConfirm 必须在 ConfirmProvider 内使用');
  return context;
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


/* ---------- 自定义下拉选择 ---------- */
export function Select({
  value, onChange, options = [], ariaLabel, placeholder = '请选择',
  disabled = false, className = '', menuWidth, emptyText = '暂无可选项',
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState(null);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const optionRefs = useRef([]);
  const rawId = useId();
  const listId = `${rawId.replace(/:/g, '')}-list`;

  const selectedIndex = options.findIndex((o) => String(o.value) === String(value));
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  const close = useCallback((focusButton = false) => {
    setOpen(false);
    setActive(-1);
    setPos(null);
    if (focusButton) requestAnimationFrame(() => buttonRef.current?.focus());
  }, []);

  function placeMenu() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(Math.max(menuWidth || rect.width, 180), window.innerWidth - 16, 480);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    const roomBelow = window.innerHeight - rect.bottom - 12;
    const roomAbove = rect.top - 12;
    const up = roomBelow < 200 && roomAbove > roomBelow;
    setPos(up
      ? { left, width, bottom: window.innerHeight - rect.top + 6, maxHeight: Math.min(300, roomAbove) }
      : { left, width, top: rect.bottom + 6, maxHeight: Math.min(300, roomBelow) });
  }

  const openMenu = useCallback(() => {
    if (disabled) return;
    placeMenu();
    const chosen = options.findIndex((o, i) => i === selectedIndex && !o.disabled);
    const first = options.findIndex((o) => !o.disabled);
    setActive(chosen >= 0 ? chosen : first);
    setOpen(true);
  }, [disabled, menuWidth, options, selectedIndex]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (rootRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      close();
    };
    const onResize = () => close();
    const onScroll = () => placeMenu();
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [open, close]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const focusMenu = () => menuRef.current?.focus({ preventScroll: true });
    focusMenu();
    const raf = requestAnimationFrame(focusMenu);
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open || active < 0) return;
    optionRefs.current[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  function enabledIndexes() {
    return options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  }

  function moveActive(delta) {
    const usable = enabledIndexes();
    if (!usable.length) return;
    const at = usable.indexOf(active);
    const next = at < 0
      ? usable[delta > 0 ? 0 : usable.length - 1]
      : usable[(at + delta + usable.length) % usable.length];
    setActive(next);
  }

  function choose(index) {
    const option = options[index];
    if (!option || option.disabled) return;
    onChange?.(option.value, option);
    close(true);
  }

  function onTriggerKeyDown(e) {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    } else if (e.key === 'Tab') {
      close();
    }
  }

  function onMenuKeyDown(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
    else if (e.key === 'Home') { e.preventDefault(); const usable = enabledIndexes(); if (usable.length) setActive(usable[0]); }
    else if (e.key === 'End') { e.preventDefault(); const usable = enabledIndexes(); if (usable.length) setActive(usable[usable.length - 1]); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') { close(); }
  }

  function onTriggerClick(e) {
    const rect = buttonRef.current?.getBoundingClientRect();
    const pointerInside = rect
      && e.clientX >= rect.left && e.clientX <= rect.right
      && e.clientY >= rect.top && e.clientY <= rect.bottom;
    // 外层 <label> 被点击时浏览器会把 click 转发到 label 内的 button，坐标仍在 label 上；
    // 只响应落在 trigger 内的指针点击，以及键盘/辅助技术发出的无坐标 click。
    const keyboard = e.detail === 0 && e.clientX === 0 && e.clientY === 0;
    if (!pointerInside && !keyboard) return;
    open ? close() : openMenu();
  }

  return (
    <div className={`select ${className}`.trim()} ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="select-trigger"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={onTriggerClick}
        onKeyDown={onTriggerKeyDown}
      >
        <span className={`select-value${selected ? '' : ' placeholder'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <IconChevronDown size={15} className="select-caret" />
      </button>

      {open && pos ? createPortal(
        <div
          ref={menuRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={ariaLabel}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          className="select-menu"
          style={pos}
          onKeyDown={onMenuKeyDown}
        >
          {options.length === 0 ? <div className="select-empty">{emptyText}</div> : options.map((opt, i) => {
            const isSelected = i === selectedIndex;
            const groupChanged = Boolean(opt.group) && options[i - 1]?.group !== opt.group;
            return (
              <React.Fragment key={`${String(opt.value)}-${i}`}>
                {groupChanged ? (
                  <div className="select-group-label" role="presentation">{opt.group}</div>
                ) : null}
                <div
                  ref={(el) => { optionRefs.current[i] = el; }}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={opt.disabled || undefined}
                  className={[
                    'select-option',
                    i === active ? 'active' : '',
                    isSelected ? 'selected' : '',
                    opt.disabled ? 'disabled' : '',
                  ].filter(Boolean).join(' ')}
                  onMouseEnter={() => { if (!opt.disabled) setActive(i); }}
                  onClick={() => choose(i)}
                >
                  <span>{opt.label}</span>
                  {isSelected ? <IconCheck size={14} /> : null}
                </div>
              </React.Fragment>
            );
          })}
        </div>,
        document.body,
      ) : null}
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
