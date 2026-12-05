import { useEffect, useRef } from 'react';

const WHEEL_TRIGGER = 100;
const SWIPE_TRIGGER = 64;
const LOCK_MS = 900;

/**
 * 给阅读区域绑定「滚到尽头继续滚 / 左右滑动」翻章手势。
 * target 可以是滚动容器，也可以是 iframe 的 document；getScroller 返回真正滚动的元素。
 */
export function bindChapterGestures(target, {
  getScroller,
  canNext,
  canPrev,
  onNext,
  onPrev,
} = {}) {
  if (!target) return () => {};

  let wheelAccum = 0;
  let wheelTimer = 0;
  let touch = null;
  let lockedUntil = 0;

  const scroller = () => {
    try { return getScroller?.() || target; } catch { return target; }
  };
  const atBottom = () => {
    const el = scroller();
    if (!el) return false;
    return el.scrollHeight - el.clientHeight - el.scrollTop <= 4;
  };
  const atTop = () => {
    const el = scroller();
    if (!el) return false;
    return el.scrollTop <= 4;
  };
  const trigger = (direction) => {
    const now = Date.now();
    if (now < lockedUntil) return false;
    if (direction > 0 ? !canNext?.() : !canPrev?.()) return false;
    lockedUntil = now + LOCK_MS;
    if (direction > 0) onNext?.(); else onPrev?.();
    return true;
  };

  const onWheel = (event) => {
    const direction = event.deltaY > 0 ? 1 : -1;
    if (direction > 0 ? !atBottom() : !atTop()) {
      wheelAccum = 0;
      return;
    }
    if (direction > 0 ? !canNext?.() : !canPrev?.()) return;
    event.preventDefault();
    wheelAccum += Math.abs(event.deltaY);
    window.clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(() => { wheelAccum = 0; }, 480);
    if (wheelAccum >= WHEEL_TRIGGER) {
      wheelAccum = 0;
      trigger(direction);
    }
  };

  const onTouchStart = (event) => {
    const point = event.changedTouches?.[0] || event.touches?.[0];
    if (!point) return;
    touch = { x: point.clientX, y: point.clientY };
  };

  const onTouchEnd = (event) => {
    if (!touch) return;
    const point = event.changedTouches?.[0];
    const start = touch;
    touch = null;
    if (!point) return;
    const dx = point.clientX - start.x;
    const dy = point.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_TRIGGER && Math.abs(dx) > Math.abs(dy) * 1.25) {
      trigger(dx < 0 ? 1 : -1);
      return;
    }
    if (dy <= -70 && atBottom()) trigger(1);
    else if (dy >= 70 && atTop()) trigger(-1);
  };

  const onTouchCancel = () => { touch = null; };

  target.addEventListener('wheel', onWheel, { passive: false });
  target.addEventListener('touchstart', onTouchStart, { passive: true });
  target.addEventListener('touchend', onTouchEnd, { passive: true });
  target.addEventListener('touchcancel', onTouchCancel, { passive: true });

  return () => {
    window.clearTimeout(wheelTimer);
    target.removeEventListener('wheel', onWheel);
    target.removeEventListener('touchstart', onTouchStart);
    target.removeEventListener('touchend', onTouchEnd);
    target.removeEventListener('touchcancel', onTouchCancel);
  };
}

/** React hook 版本：绑定到滚动容器 ref；enabled 为 false 时不生效。 */
export function useChapterGestures(ref, options, enabled = true) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    if (!enabled || !ref.current) return undefined;
    return bindChapterGestures(ref.current, {
      getScroller: () => ref.current,
      canNext: () => Boolean(optionsRef.current?.canNext),
      canPrev: () => Boolean(optionsRef.current?.canPrev),
      onNext: () => optionsRef.current?.onNext?.(),
      onPrev: () => optionsRef.current?.onPrev?.(),
    });
  }, [ref, enabled]);
}
