import React, { useEffect, useRef, useState } from 'react';
import { buildReaderCss, themeOf } from './readerPrefs.js';
import { READER_FONT_STYLESHEET } from './readerFonts.js';

const STREAM_CSS = `
  #et-stream .et-chapter-block + .et-chapter-block {
    margin-top: 2.4em;
    padding-top: 2em;
    border-top: 1px dashed rgba(128, 128, 128, .32);
  }
`;

function stripBody(html) {
  return String(html || '');
}

/**
 * EPUB/MOBI 原版排版连续滚动：当前章加载后，接近底部时把下一章追加到同一文档，
 * 不换页、不重置滚动位置；滚动时同步当前章节给外层顶栏和阅读进度。
 */
export default function RichEbookStream({
  parser,
  spine,
  startIndex = 0,
  prefs,
  onActiveChange,
  onTap,
  onReaderKey,
  onUserScroll,
}) {
  const frameRef = useRef(null);
  const [doc, setDoc] = useState('');
  const [error, setError] = useState('');
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const startRef = useRef(startIndex);
  const stateRef = useRef({ next: startIndex, active: startIndex, loading: false, ended: false });
  const onActiveRef = useRef(onActiveChange);
  onActiveRef.current = onActiveChange;
  const onUserScrollRef = useRef(onUserScroll);
  onUserScrollRef.current = onUserScroll;
  const theme = themeOf(prefs.theme);

  // 用首次挂载时的 startIndex 初始化；父组件通过 key 重新挂载来跳章
  useEffect(() => {
    let alive = true;
    setDoc('');
    setError('');
    stateRef.current = {
      next: startRef.current, active: startRef.current, loading: false, ended: false,
    };
    (async () => {
      const chapter = await parser.loadChapter(spine[startRef.current]?.id);
      if (!alive) return;
      const css = (chapter?.css || []).map((item) => `<link rel="stylesheet" href="${item.href}">`).join('');
      setDoc(`<!doctype html><html><head><meta charset="utf-8">${css}
        <link rel="stylesheet" href="${READER_FONT_STYLESHEET}">
        <style id="et-reader-style">${buildReaderCss(prefsRef.current)}</style>
        <style>${STREAM_CSS}</style>
        </head><body><div id="et-stream"><section class="et-chapter-block" data-spine-index="${startRef.current}">${stripBody(chapter?.html || '')}</section></div>
        <div id="et-stream-sentinel"></div></body></html>`);
    })().catch((e) => {
      if (alive) setError(e.message || '电子书解析失败');
    });
    return () => { alive = false; };
  }, [parser, spine]);

  useEffect(() => {
    const style = frameRef.current?.contentDocument?.getElementById('et-reader-style');
    if (style) style.textContent = buildReaderCss(prefs);
  }, [prefs, doc]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !doc) return undefined;
    let boundDoc = null;
    let cleanup = null;
    let fillTimer = 0;

    const bind = () => {
      const nextDoc = frame.contentDocument;
      if (!nextDoc || nextDoc === boundDoc) return;
      boundDoc = nextDoc;
      const scroller = () => nextDoc.scrollingElement || nextDoc.documentElement;

      const appendNext = async () => {
        const state = stateRef.current;
        if (state.loading || state.ended) return;
        const next = state.next + 1;
        if (next >= spine.length) {
          state.ended = true;
          return;
        }
        state.loading = true;
        try {
          const chapter = await parser.loadChapter(spine[next]?.id);
          const liveDoc = frameRef.current?.contentDocument;
          const stream = liveDoc?.getElementById('et-stream');
          if (!liveDoc || !stream) return;
          // 重复滚动或 StrictMode 重绑定时，同一章只保留一份。
          if (liveDoc.querySelector(`[data-spine-index="${next}"]`)) {
            state.next = Math.max(state.next, next);
            return;
          }
          for (const css of chapter?.css || []) {
            if (!liveDoc.head.querySelector(`link[href="${css.href}"]`)) {
              const link = liveDoc.createElement('link');
              link.rel = 'stylesheet';
              link.href = css.href;
              liveDoc.head.appendChild(link);
            }
          }
          const section = liveDoc.createElement('section');
          section.className = 'et-chapter-block';
          section.dataset.spineIndex = String(next);
          section.innerHTML = stripBody(chapter?.html || '');
          stream.appendChild(section);
          state.next = Math.max(state.next, next);
        } catch {
          /* 保留当前章，下次滚动重试 */
        } finally {
          state.loading = false;
        }
      };

      const onScroll = (event) => {
        const scrollEl = scroller();
        if (!scrollEl) return;
        if (scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 900) appendNext();
        const sections = nextDoc.querySelectorAll('[data-spine-index]');
        if (!sections.length) return;
        let active = Number(sections[0].dataset.spineIndex) || startRef.current;
        for (const section of sections) {
          if (section.getBoundingClientRect().top <= 120) active = Number(section.dataset.spineIndex);
        }
        if (event) onUserScrollRef.current?.();
        if (active !== stateRef.current.active) {
          stateRef.current.active = active;
          onActiveRef.current?.(active);
        }
      };

      const onClick = (event) => {
        if (nextDoc.getSelection?.()?.toString()) return;
        if (event.target?.closest?.('a,button,input,textarea,select,[role="button"]')) return;
        onTap?.();
      };

      nextDoc.addEventListener('scroll', onScroll, { passive: true });
      nextDoc.addEventListener('click', onClick);
      if (onReaderKey) nextDoc.addEventListener('keydown', onReaderKey);
      cleanup = () => {
        nextDoc.removeEventListener('scroll', onScroll);
        nextDoc.removeEventListener('click', onClick);
        if (onReaderKey) nextDoc.removeEventListener('keydown', onReaderKey);
      };
      onScroll();

      let fillAttempts = 0;
      const fill = () => {
        if (fillAttempts >= 3) return;
        const scrollEl = scroller();
        if (!scrollEl) return;
        if (!stateRef.current.ended
          && scrollEl.scrollHeight - scrollEl.clientHeight < 700
          && !stateRef.current.loading) {
          fillAttempts += 1;
          appendNext().then(() => { fillTimer = window.setTimeout(fill, 180); });
        }
      };
      fillTimer = window.setTimeout(fill, 120);
    };

    bind();
    frame.addEventListener('load', bind);
    return () => {
      frame.removeEventListener('load', bind);
      window.clearTimeout(fillTimer);
      cleanup?.();
    };
  }, [doc, parser, spine, onReaderKey, onTap]);

  if (error) return <div className="br-center"><p className="ug-error">{error}</p></div>;
  if (!doc) return <div className="br-center muted">正在解析章节…</div>;
  return (
    <iframe
      className="br-ebook"
      title="电子书原文"
      sandbox="allow-same-origin"
      srcDoc={doc}
      ref={frameRef}
      style={{ background: theme.bg }}
    />
  );
}
