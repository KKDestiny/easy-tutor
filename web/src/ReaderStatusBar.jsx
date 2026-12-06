import React, { useEffect, useState } from 'react';
import { themeOf } from './readerPrefs.js';

/** 章节阅读进度：第 x/y 章 + 全书百分比。 */
export function chapterProgress(index, total) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (!count) return { label: '', percent: '' };
  const at = Math.max(0, Math.min(count - 1, Math.floor(Number(index) || 0)));
  const value = ((at + 1) / count) * 100;
  const percent = value < 0.1
    ? `${value.toFixed(2)}%`
    : value < 10
      ? `${value.toFixed(1)}%`
      : `${Math.round(value)}%`;
  return { label: `第 ${at + 1}/${count} 章 · ${percent}`, percent };
}

/**
 * 全屏阅读时贴在顶部的一行状态条：书名 + 阅读进度。
 * 不带按钮，不承担工具栏职责；背景与正文区分，底边有分隔线。
 */
export default function ReaderStatusBar({
  title = '',
  progress = '',
  prefs,
  scrollRef = null,
  className = '',
}) {
  const theme = themeOf(prefs?.theme);
  const [scrollPercent, setScrollPercent] = useState(null);

  // 没有章节的纯文本用滚动百分比兜底
  useEffect(() => {
    if (progress) {
      setScrollPercent(null);
      return undefined;
    }
    const el = scrollRef?.current;
    if (!el) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = el.scrollHeight - el.clientHeight;
      const value = max > 0 ? (el.scrollTop / max) * 100 : 0;
      setScrollPercent(Math.max(0, Math.min(100, value)));
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(update);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [scrollRef, progress]);

  const fallback = scrollPercent == null
    ? ''
    : `已读 ${scrollPercent < 1 ? scrollPercent.toFixed(1) : Math.round(scrollPercent)}%`;
  const progressText = progress || fallback;
  if (!title && !progressText) return null;

  return (
    <div
      className={`reader-statusbar ${className}`.trim()}
      style={{
        background: `color-mix(in srgb, ${theme.bg} 86%, ${theme.ink} 14%)`,
        borderBottom: `1px solid color-mix(in srgb, ${theme.rule} 62%, ${theme.ink} 38%)`,
        color: theme.ink,
      }}
    >
      <span className="reader-statusbar-title" title={title}>{title}</span>
      {progressText ? (
        <span className="reader-statusbar-progress" style={{ color: theme.muted }}>{progressText}</span>
      ) : null}
    </div>
  );
}
