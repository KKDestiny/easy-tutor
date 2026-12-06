import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { normalizeParagraphText } from './textPager.js';

/**
 * 连续滚动阅读：按需把下一章追加到正文末尾，滚动到底部附近自动加载。
 * 不显示“下一章”按钮，也不重置滚动位置，读起来是一整篇连续正文。
 */
export default function ChapterFeed({
  bookId,
  startIndex = 0,
  total = 0,
  scrollRef,
  onActiveChange,
}) {
  const [chapters, setChapters] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ended, setEnded] = useState(false);
  const startRef = useRef(startIndex);
  const stateRef = useRef({ next: startIndex - 1, loading: false, ended: false, active: startIndex });
  // StrictMode 会重复执行挂载 effect；用 epoch 作废前一次请求，避免同一章被追加两次。
  const epochRef = useRef(0);
  const onActiveRef = useRef(onActiveChange);
  onActiveRef.current = onActiveChange;

  const loadNext = useCallback(async (epoch = epochRef.current) => {
    const state = stateRef.current;
    if (epoch !== epochRef.current || state.loading || state.ended) return;
    const next = state.next + 1;
    if (!total || next >= total) {
      state.ended = true;
      setEnded(true);
      return;
    }
    state.loading = true;
    setLoading(true);
    setError('');
    try {
      const chapter = await api.readingChapter(bookId, next);
      if (epoch !== epochRef.current) return;
      state.next = next;
      setChapters((current) => (
        current.some((item) => item.index === next) ? current : [...current, {
          index: next,
          title: chapter.title,
          text: chapter.text,
        }]
      ));
    } catch (e) {
      if (epoch === epochRef.current) setError(e.message || '加载下一章失败');
    } finally {
      if (epoch === epochRef.current) {
        state.loading = false;
        setLoading(false);
      }
    }
  }, [bookId, total]);

  // 只在挂载时使用起始章；滚动过程中父组件更新 startIndex 不能重置正文
  useEffect(() => {
    const epoch = epochRef.current + 1;
    epochRef.current = epoch;
    const start = startRef.current;
    stateRef.current = { next: start - 1, loading: false, ended: false, active: start };
    setChapters([]);
    setEnded(false);
    setError('');
    loadNext(epoch);
    return () => {
      if (epochRef.current === epoch) epochRef.current += 1;
    };
  }, [bookId, loadNext]);

  // 滚动监听：接近底部自动续章；同时计算当前读到第几章
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 800) loadNext();
        const sections = el.querySelectorAll('[data-feed-index]');
        if (!sections.length) return;
        const line = el.getBoundingClientRect().top + 90;
        let active = Number(sections[0].dataset.feedIndex);
        for (const section of sections) {
          if (section.getBoundingClientRect().top <= line) active = Number(section.dataset.feedIndex);
        }
        if (active !== stateRef.current.active) {
          stateRef.current.active = active;
          onActiveRef.current?.(active);
        }
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scrollRef, loadNext]);

  // 章节很短时自动补齐到一屏以上；否则滚动事件不会触发
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || loading || ended) return;
    if (el.scrollHeight - el.clientHeight < 600) {
      const timer = window.setTimeout(loadNext, 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [chapters.length, loading, ended, scrollRef, loadNext]);

  return (
    <>
      {chapters.map((chapter) => (
        <section key={chapter.index} data-feed-index={chapter.index} className="chapter-feed-section">
          <h2 className="br-chapter-title">{chapter.title || `第 ${chapter.index + 1} 章`}</h2>
          <div className="br-chapter-text">{normalizeParagraphText(chapter.text) || '这一章还没有内容。'}</div>
        </section>
      ))}
      {error ? (
        <div className="chapter-feed-loading">
          <span>{error}</span>
          <button type="button" className="btn ghost mini" onClick={() => loadNext()}>重试</button>
        </div>
      ) : null}
      {loading ? <div className="chapter-feed-loading">正在加载下一章…</div> : null}
      {ended ? <div className="chapter-end">已经是最后一章</div> : null}
    </>
  );
}
