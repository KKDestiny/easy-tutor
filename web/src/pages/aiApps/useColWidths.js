/**
 * AI 应用三栏列宽的拖拽调整与持久化。
 * 只持久化「应用列表」和「预览」两列；中间对话列吃剩余空间。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const KEY = 'et:ai-apps-cols';
const MIN = { list: 190, chat: 320, preview: 300 };
const RESIZER = 5;

const defaultPreview = () => Math.min(420, Math.max(300, Math.round(window.innerWidth * 0.3)));

function readStored() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && Number(v.list) > MIN.list && Number(v.preview) > MIN.preview) {
      return { list: Number(v.list), preview: Number(v.preview) };
    }
  } catch { /* 隐私模式 / 坏数据：走默认 */ }
  return null;
}

function persist(w) {
  try { localStorage.setItem(KEY, JSON.stringify(w)); } catch { /* 忽略 */ }
}

export function useColWidths(wrapRef) {
  const [widths, setWidths] = useState(() => readStored() || { list: 228, preview: defaultPreview() });
  const widthsRef = useRef(widths);
  widthsRef.current = widths;

  const containerWidth = () => wrapRef.current?.clientWidth || window.innerWidth - 60;

  const clampPair = useCallback((w) => {
    const avail = containerWidth() - RESIZER * 2;
    const list = Math.min(
      Math.max(Math.round(w.list), MIN.list),
      Math.max(MIN.list, avail - MIN.preview - MIN.chat),
    );
    const preview = Math.min(
      Math.max(Math.round(w.preview), MIN.preview),
      Math.max(MIN.preview, avail - list - MIN.chat),
    );
    return { list, preview };
  }, [wrapRef]);

  const startDrag = useCallback((side) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const base = widthsRef.current[side];
    const target = e.currentTarget;
    try { target?.setPointerCapture?.(e.pointerId); } catch { /* 忽略 */ }
    document.body.classList.add('apps-resizing');
    let latest = widthsRef.current;
    const onMove = (ev) => {
      const delta = ev.clientX - startX;
      latest = clampPair(side === 'list'
        ? { ...latest, list: base + delta }
        : { ...latest, preview: base - delta });
      setWidths(latest);
    };
    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('apps-resizing');
      try {
        if (ev?.pointerId !== undefined) target?.releasePointerCapture?.(ev.pointerId);
      } catch { /* 已释放过 */ }
      persist(latest);
    };
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, [clampPair]);

  const resetSide = useCallback((side) => () => {
    setWidths((w) => clampPair(side === 'list'
      ? { ...w, list: 228 }
      : { ...w, preview: defaultPreview() }));
  }, [clampPair]);

  /** 首次挂载就收敛一次：窗口不够宽时不能让预览列把对话列挤到 320 以下 */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const apply = () => {
      setWidths((w) => {
        const next = clampPair(w);
        if (next.list !== w.list || next.preview !== w.preview) persist(next);
        return next;
      });
    };
    const id = requestAnimationFrame(apply);
    /* 布局宽度可能在首帧之后才稳定（侧栏、字体、滚动条都会影响），
       用 ResizeObserver 再收敛一次，避免三栏总和超过容器。 */
    let ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(apply);
      ro.observe(el);
    }
    return () => {
      cancelAnimationFrame(id);
      ro?.disconnect();
    };
  }, [clampPair, wrapRef]);

  useEffect(() => {
    const onResize = () => {
      setWidths((w) => {
        const next = clampPair(w);
        if (next.list !== w.list || next.preview !== w.preview) persist(next);
        return next;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampPair]);

  return { widths, startDrag, resetSide };
}
