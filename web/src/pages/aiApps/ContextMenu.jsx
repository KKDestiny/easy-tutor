import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * 通用右键菜单：支持分组标题、分隔线、禁用项、危险项与二级菜单。
 * 定位在点击坐标附近，并自动收敛到视口内。
 */
export default function ContextMenu({ menu, onClose }) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState({ left: menu?.x || 0, top: menu?.y || 0 });
  const [sub, setSub] = useState(null);
  const [subLeft, setSubLeft] = useState(false);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = Number(menu?.x) || 0;
    let top = Number(menu?.y) || 0;
    if (left + rect.width > vw - 8) left = Math.max(8, vw - rect.width - 8);
    if (top + rect.height > vh - 8) top = Math.max(8, vh - rect.height - 8);
    setPos({ left, top });
    setSubLeft(left + rect.width + 240 > vw);
  }, [menu]);

  useEffect(() => {
    const onDown = (e) => {
      const inMenu = menuRef.current?.contains(e.target);
      const inSub = e.target?.closest?.('.apps-menu-sub');
      if (!inMenu && !inSub) onClose?.();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  if (!menu) return null;

  const run = (item) => {
    if (item.disabled) return;
    onClose?.();
    item.run?.();
  };

  const openSub = (item, el) => {
    if (item.disabled) return;
    const r = el.getBoundingClientRect();
    const width = 200;
    const left = subLeft ? Math.max(8, r.left - width - 4) : Math.min(window.innerWidth - width - 8, r.right + 4);
    const top = Math.max(8, Math.min(r.top - 5, window.innerHeight - 260));
    setSub({ key: item.key, items: item.submenu, left, top });
  };

  const renderItem = (item, index) => {
    if (item.separator) return <span className="apps-menu-sep" key={`sep-${index}`} />;
    if (item.group) return <div className="apps-menu-group" key={`g-${index}`}>{item.group}</div>;
    if (Array.isArray(item.submenu)) {
      const active = sub?.key === item.key;
      return (
        <div className={`apps-menu-subwrap${active ? ' is-open' : ''}`} key={item.key}>
          <button
            type="button"
            className={`apps-menu-item${item.danger ? ' danger' : ''}`}
            disabled={item.disabled}
            onMouseEnter={(e) => openSub(item, e.currentTarget)}
            onClick={(e) => {
              e.stopPropagation();
              if (active) setSub(null);
              else openSub(item, e.currentTarget);
            }}
          >
            {item.icon ? <span className="apps-menu-icon">{item.icon}</span> : null}
            <span className="apps-menu-label">{item.label}</span>
            <span className="apps-menu-arrow">›</span>
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        key={item.key || index}
        className={`apps-menu-item${item.danger ? ' danger' : ''}`}
        disabled={item.disabled}
        onMouseEnter={() => setSub(null)}
        onClick={() => run(item)}
      >
        {item.icon ? <span className="apps-menu-icon">{item.icon}</span> : null}
        <span className="apps-menu-label">{item.label}</span>
        {item.right ? <span className="apps-menu-right">{item.right}</span> : null}
      </button>
    );
  };

  return (
    <>
      {createPortal(
        <div
          ref={menuRef}
          className="apps-menu"
          role="menu"
          style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menu.items.map(renderItem)}
        </div>,
        document.body,
      )}
      {sub ? createPortal(
        <div
          className="apps-menu-sub"
          role="menu"
          style={{ left: `${sub.left}px`, top: `${sub.top}px` }}
        >
          {sub.items.map(renderItem)}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
