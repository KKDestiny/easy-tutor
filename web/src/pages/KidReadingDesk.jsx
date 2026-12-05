import React, { useEffect, useRef, useState } from 'react';
import ChapterPager from '../ChapterPager.jsx';
import ReaderControls from '../ReaderControls.jsx';
import { readerTextStyle, themeOf, useReaderPrefs } from '../readerPrefs.js';
import { normalizeParagraphText } from '../textPager.js';
import { useChapterGestures } from '../chapterGestures.js';

/**
 * 孩子端课外书阅读台。
 * Pad/桌面：目录 + 正文 + 学习卡三栏；手机：正文全屏，目录/学习卡为抽屉。
 */
export default function KidReadingDesk({
  book,
  chapter,
  chapterIndex,
  chapterTitles = [],
  onSelectChapter,
  onPrevChapter,
  onNextChapter,
  onClose,
  onChapterDone,
  blocked = false,
  requesting = false,
  onRequestMore,
  learningPanel = null,
}) {
  const [prefs, updatePrefs] = useReaderPrefs();
  const [tocOpen, setTocOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const tocRef = useRef(null);
  const scrollRef = useRef(null);
  const theme = themeOf(prefs.theme);
  const total = chapterTitles.length || Number(book?.total) || 0;
  const isPdf = String(book?.fileType || '').toLowerCase() === 'pdf';
  const hasChapters = Boolean(book?.hasChapters && total) && !isPdf;
  const chapterTitle = chapter?.title || chapterTitles[chapterIndex] || `第 ${chapterIndex + 1} 章`;
  const chapterText = normalizeParagraphText(chapter?.text || '');

  useChapterGestures(scrollRef, {
    canNext: hasChapters && chapterIndex < total - 1,
    canPrev: hasChapters && chapterIndex > 0,
    onNext: onNextChapter,
    onPrev: onPrevChapter,
  }, !blocked && hasChapters && prefs.pageMode === 'scroll' && Boolean(chapter));

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [chapterIndex, chapter?.text]);

  useEffect(() => {
    const box = tocRef.current;
    const active = box?.querySelector('.on');
    if (!box || !active) return;
    const target = active.offsetTop - box.clientHeight / 2 + active.clientHeight / 2;
    box.scrollTop = Math.max(0, target);
  }, [chapterIndex, total, tocOpen]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') {
        if (tocOpen) { setTocOpen(false); return; }
        if (sideOpen) { setSideOpen(false); return; }
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tocOpen, sideOpen, onClose]);

  return (
    <div className="kid-read-mask">
      <header className="kid-read-top">
        <button type="button" className="kid-read-back" onClick={onClose}>← 书架</button>
        <div className="kid-read-heading">
          <b title={book?.title || ''}>{book?.title || '正在打开…'}</b>
          <span>{hasChapters ? `${chapterTitle} · 第 ${chapterIndex + 1} / ${Math.max(1, total)} 章` : (book?.mode || '')}</span>
        </div>
        <div className="kid-read-actions">
          {hasChapters ? (
            <button type="button" className="kid-read-tool toc" onClick={() => setTocOpen((cur) => !cur)}>
              目录
            </button>
          ) : null}
          <ReaderControls prefs={prefs} onChange={updatePrefs} />
          <button type="button" className="kid-read-tool side" onClick={() => setSideOpen((cur) => !cur)}>
            学习卡
          </button>
          {book?.hasFile ? (
            <button type="button" className="kid-read-orig"
              onClick={() => window.location.assign(`/read-book/${book.id}`)}>
              原版<span>阅读</span>
            </button>
          ) : null}
        </div>
      </header>

      <div className="kid-read-body">
        {hasChapters ? (
          <aside className={`kid-read-toc${tocOpen ? ' open' : ''}`}>
            <div className="kid-read-toc-head">
              <b>目录</b>
              <span>{total} 章</span>
              <button type="button" className="kid-read-drawer-close toc-close"
                aria-label="关闭目录" onClick={() => setTocOpen(false)}>×</button>
            </div>
            <div className="kid-read-toc-list" ref={tocRef}>
              {chapterTitles.map((title, index) => (
                <button type="button" key={index}
                  className={index === chapterIndex ? 'on' : ''}
                  onClick={() => { onSelectChapter?.(index); setTocOpen(false); }}>
                  <span>{title || `第 ${index + 1} 章`}</span>
                  <em>{index + 1}</em>
                </button>
              ))}
            </div>
          </aside>
        ) : null}

        <main className="kid-read-main" style={{ background: theme.bg }}>
          {blocked ? (
            <div className="kid-read-blocked">
              <b>今天的课外阅读时间已经用完</b>
              <span>可以请家长重置阅读时长，或发送一次加时申请。</span>
              <button type="button" className="btn ghost mini" disabled={requesting} onClick={onRequestMore}>
                {requesting ? '发送中…' : '申请更多时间'}
              </button>
            </div>
          ) : null}

          {!blocked && hasChapters ? (
            chapter ? (
              prefs.pageMode === 'paged' ? (
                <ChapterPager
                  className="kid-read-pager"
                  text={chapterText}
                  prefs={prefs}
                  hasPrevChapter={chapterIndex > 0}
                  hasNextChapter={chapterIndex < total - 1}
                  onPrevChapter={onPrevChapter}
                  onNextChapter={onNextChapter}
                  footExtra={(
                    <button type="button" className="kid-read-done"
                      onClick={onChapterDone}>
                      本章读完
                    </button>
                  )}
                />
              ) : (
                <div className="kid-read-scroll" ref={scrollRef}>
                  <article className="kid-read-text" style={readerTextStyle(prefs)}>
                    <h2>{chapterTitle}</h2>
                    <div className="kid-read-prose">{chapterText || '这一章还没有内容。'}</div>
                    <div className="chapter-end">
                      {chapterIndex < total - 1
                        ? '继续滚动或上滑进入下一章 ↓'
                        : '已经是最后一章'}
                    </div>
                  </article>
                </div>
              )
            ) : <div className="kid-read-state">正在打开这一章…</div>
          ) : null}

          {!blocked && !hasChapters ? (
            <div className="kid-read-state">
              <b>{book?.hasFile ? '这本书以原文件保存' : '这本书还没有正文'}</b>
              <p>{book?.hasFile
                ? '可以打开原版阅读，或请家长上传可解析的电子书。'
                : '请让家长上传电子书后再来阅读。'}</p>
              {book?.hasFile ? (
                <button type="button" className="btn pri mini"
                  onClick={() => window.location.assign(`/read-book/${book.id}`)}>
                  打开原版阅读
                </button>
              ) : null}
            </div>
          ) : null}

          {!blocked && hasChapters && prefs.pageMode !== 'paged' && chapter ? (
            <footer className="kid-read-foot">
              <button type="button" className="kid-read-nav" disabled={chapterIndex <= 0}
                onClick={onPrevChapter}>← 上一章</button>
              <span className="kid-read-progress">{chapterIndex + 1} / {Math.max(1, total)}</span>
              <button type="button" className="kid-read-nav" disabled={chapterIndex >= total - 1}
                onClick={onNextChapter}>下一章 →</button>
              <span className="grow" />
              <button type="button" className="kid-read-done" onClick={onChapterDone}>本章读完</button>
            </footer>
          ) : null}
        </main>

        {learningPanel ? (
          <aside className={`kid-read-side${sideOpen ? ' open' : ''}`}>
            <div className="kid-read-side-head">
              <b>本章学习卡</b>
              <button type="button" className="kid-read-drawer-close side-close"
                aria-label="关闭学习卡" onClick={() => setSideOpen(false)}>×</button>
            </div>
            <div className="kid-read-side-scroll">{learningPanel}</div>
          </aside>
        ) : null}

        {(tocOpen || sideOpen) ? (
          <button type="button" className={`kid-read-shade${tocOpen ? ' toc' : ''}${sideOpen ? ' side' : ''}`}
            aria-label="关闭侧栏"
            onClick={() => { setTocOpen(false); setSideOpen(false); }} />
        ) : null}
      </div>
    </div>
  );
}
