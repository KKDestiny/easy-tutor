import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderReaderParagraphs } from './readerParagraphs.jsx';
import { themeOf, widthOf } from './readerPrefs.js';
import { paginateTextByLines } from './textPager.js';

function isTypingTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

/**
 * 左右翻页阅读器：按可用高度与字号动态分页，支持键盘、触摸左右滑动和页脚按钮。
 * 翻到本章最后一页再点下一页会进入下一章；第一页再往前会回到上一章。
 */
export default function ChapterPager({
  text = '',
  prefs,
  hasPrevChapter = false,
  hasNextChapter = false,
  onPrevChapter,
  onNextChapter,
  footExtra = null,
  className = '',
  emptyText = '这一章还没有内容。',
  onTap,
  onSwipe,
  initialPage = 0,
  annotations = [],
  onPageChange,
  onAnnotationClick,
}) {
  const viewportRef = useRef(null);
  const touchRef = useRef(null);
  const swipedRef = useRef(false);
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [pageIndex, setPageIndex] = useState(() => Math.max(0, Number(initialPage) || 0));
  const [direction, setDirection] = useState(1);
  const theme = themeOf(prefs.theme);
  const width = widthOf(prefs.width);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const width = el.clientWidth
        - (parseFloat(style.paddingLeft) || 0)
        - (parseFloat(style.paddingRight) || 0);
      const height = el.clientHeight
        - (parseFloat(style.paddingTop) || 0)
        - (parseFloat(style.paddingBottom) || 0);
      setBox({ width: Math.max(0, width), height: Math.max(0, height) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pageSize = useMemo(() => {
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const pagePadding = Math.min(58, Math.max(18, viewportWidth * 0.05));
    const contentWidth = Math.min(
      Math.max(220, box.width),
      width.em * prefs.fontSize,
    ) - pagePadding * 2;
    const contentHeight = Math.max(240, box.height - 24);
    return {
      charsPerLine: Math.max(10, Math.floor(contentWidth / (prefs.fontSize * 1.06))),
      linesPerPage: Math.max(4, Math.floor(contentHeight / (prefs.fontSize * prefs.lineHeight)) - 1),
    };
  }, [box.width, box.height, prefs.fontSize, prefs.lineHeight, width.em]);

  const pages = useMemo(
    () => paginateTextByLines(text || emptyText, pageSize.charsPerLine, pageSize.linesPerPage, {
      paragraphGap: prefs.paragraphSpacing,
      lineHeight: prefs.lineHeight,
    }),
    [text, emptyText, pageSize.charsPerLine, pageSize.linesPerPage, prefs.paragraphSpacing, prefs.lineHeight],
  );
  const lastPage = pages.length - 1;
  const pageStarts = useMemo(() => {
    let cursor = 0;
    return pages.map((page) => {
      const start = cursor;
      cursor += page.length;
      return start;
    });
  }, [pages]);

  useEffect(() => {
    const target = Math.max(0, Math.min(Math.max(0, pages.length - 1), Number(initialPage) || 0));
    setPageIndex(target);
    setDirection(1);
  }, [text, initialPage]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setPageIndex((cur) => Math.min(cur, Math.max(0, pages.length - 1)));
  }, [pages.length]);

  useEffect(() => {
    onPageChangeRef.current?.({
      pageIndex,
      pageCount: pages.length,
      pageStart: pageStarts[pageIndex] || 0,
    });
  }, [pageIndex, pages.length, pageStarts]);

  const turn = useCallback((delta) => {
    const next = pageIndex + delta;
    if (next < 0) {
      if (hasPrevChapter) onPrevChapter?.();
      return;
    }
    if (next > lastPage) {
      if (hasNextChapter) onNextChapter?.();
      return;
    }
    setDirection(delta);
    setPageIndex(next);
  }, [pageIndex, lastPage, hasPrevChapter, hasNextChapter, onPrevChapter, onNextChapter]);

  useEffect(() => {
    const onKey = (event) => {
      if (!event || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        turn(-1);
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        turn(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [turn]);

  function onTouchStart(event) {
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    touchRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function onTouchEnd(event) {
    const start = touchRef.current;
    touchRef.current = null;
    if (!start) return;
    const touch = event.changedTouches?.[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.15) return;
    swipedRef.current = true;
    window.setTimeout(() => { swipedRef.current = false; }, 400);
    onSwipe?.();
    turn(dx < 0 ? 1 : -1);
  }

  const atStart = pageIndex <= 0;
  const atEnd = pageIndex >= lastPage;

  return (
    <div className={`chapter-pager${className ? ` ${className}` : ''}`}
      style={{ background: theme.bg, color: theme.ink, '--pager-rule': theme.rule, '--pager-muted': theme.muted }}>
      <div className="chapter-pager-viewport" ref={viewportRef}
        onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onTouchCancel={() => { touchRef.current = null; }}
        onClick={(event) => {
          if (swipedRef.current) { swipedRef.current = false; return; }
          if (typeof window !== 'undefined' && window.getSelection?.()?.toString?.()) return;
          if (event.target?.closest?.('a,button,input,textarea,select,[role="button"]')) return;
          onTap?.();
        }}>
        <div
          key={pageIndex}
          className={`chapter-pager-page ${direction > 0 ? 'turn-next' : 'turn-prev'}`}
          style={{
            fontSize: `${prefs.fontSize}px`,
            lineHeight: String(prefs.lineHeight),
            '--reader-paragraph-gap': `${prefs.paragraphSpacing}em`,
            maxWidth: `${width.em}em`,
          }}
        >
          {renderReaderParagraphs(pages[pageIndex] || '', annotations, {
            offset: pageStarts[pageIndex] || 0,
            onAnnotationClick,
          })}
        </div>
      </div>
      <div className="chapter-pager-foot">
        <button type="button" className="chapter-pager-btn"
          disabled={atStart && !hasPrevChapter}
          onClick={() => turn(-1)}>
          {atStart && hasPrevChapter ? '← 上一章' : '← 上一页'}
        </button>
        <span className="chapter-pager-count" aria-live="polite">
          {pageIndex + 1} / {Math.max(1, pages.length)}
        </span>
        <button type="button" className="chapter-pager-btn"
          disabled={atEnd && !hasNextChapter}
          onClick={() => turn(1)}>
          {atEnd && hasNextChapter ? '下一章 →' : '下一页 →'}
        </button>
        {footExtra ? <span className="chapter-pager-extra">{footExtra}</span> : null}
      </div>
    </div>
  );
}
