import React, { useCallback, useEffect, useRef, useState } from 'react';
import ChapterPager from '../ChapterPager.jsx';
import ChapterFeed from '../ChapterFeed.jsx';
import MobileReaderMenu from '../MobileReaderMenu.jsx';
import ReaderStatusBar, { chapterProgress } from '../ReaderStatusBar.jsx';
import { readerTextStyle, themeOf, useReaderPrefs } from '../readerPrefs.js';
import {
  IconChevronLeft, IconNotebook, IconPalette, IconToc, IconUsage,
} from '../icons.jsx';

/**
 * 孩子端课外书阅读台。
 * 正文默认全屏；轻触屏幕呼出顶部返回/书名/章名和底部「目录 / 进度 / 阅读背景 / 字体 / 学习卡」。
 * Pad 横屏保留目录 + 正文 + 学习卡三栏；窄屏目录/学习卡用抽屉。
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
  onActiveChapterChange,
  blocked = false,
  requesting = false,
  onRequestMore,
  learningPanel = null,
}) {
  const [prefs, updatePrefs] = useReaderPrefs();
  const [tocOpen, setTocOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const [chromeOpen, setChromeOpen] = useState(false);
  const [hintDone, setHintDone] = useState(false);
  const [panel, setPanel] = useState(null);
  const [activeIndex, setActiveIndex] = useState(chapterIndex || 0);
  const [feedStart, setFeedStart] = useState(chapterIndex || 0);
  const [feedSession, setFeedSession] = useState(0);
  const tocRef = useRef(null);
  const scrollRef = useRef(null);
  const theme = themeOf(prefs.theme);
  const total = chapterTitles.length || Number(book?.total) || 0;
  const isPdf = String(book?.fileType || '').toLowerCase() === 'pdf';
  const hasChapters = Boolean(book?.hasChapters && total) && !isPdf;
  const displayIndex = prefs.pageMode === 'paged' ? chapterIndex : activeIndex;
  const chapterTitle = chapterTitles[displayIndex] || chapter?.title || `第 ${displayIndex + 1} 章`;
  const chapterText = chapter?.text || '';
  const chapterStatus = hasChapters ? chapterProgress(displayIndex, total) : { label: '', percent: '' };

  const toggleChrome = useCallback((event) => {
    if (typeof window !== 'undefined' && window.getSelection?.()?.toString?.()) return;
    if (event?.target?.closest?.('a,button,input,textarea,select,[role="button"]')) return;
    setChromeOpen((cur) => !cur);
    setPanel(null);
    setHintDone(true);
  }, []);

  // 打开新书或切换阅读方式时，从当前章节重新开始连续阅读
  useEffect(() => {
    setActiveIndex(chapterIndex || 0);
    setFeedStart(chapterIndex || 0);
    setFeedSession((cur) => cur + 1);
    setChromeOpen(false);
    setPanel(null);
    setTocOpen(false);
    setSideOpen(false);
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!hasChapters || prefs.pageMode !== 'scroll') return;
    setFeedStart(chapterIndex || 0);
    setFeedSession((cur) => cur + 1);
    setActiveIndex(chapterIndex || 0);
  }, [prefs.pageMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const box = tocRef.current;
    const active = box?.querySelector('.on');
    if (!box || !active) return;
    const target = active.offsetTop - box.clientHeight / 2 + active.clientHeight / 2;
    box.scrollTop = Math.max(0, target);
  }, [displayIndex, total, tocOpen]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (panel) { setPanel(null); return; }
      if (tocOpen) { setTocOpen(false); return; }
      if (sideOpen) { setSideOpen(false); return; }
      if (chromeOpen) { setChromeOpen(false); return; }
      onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, tocOpen, sideOpen, chromeOpen, onClose]);

  function handleActiveChange(index) {
    setActiveIndex(index);
    onActiveChapterChange?.(index);
  }

  function jumpTo(index) {
    const safe = Math.max(0, Math.min(Math.max(0, total - 1), Number(index) || 0));
    setActiveIndex(safe);
    setFeedStart(safe);
    setFeedSession((cur) => cur + 1);
    onSelectChapter?.(safe);
    setTocOpen(false);
    setChromeOpen(false);
    setPanel(null);
  }

  const actionCount = (hasChapters ? 2 : 0) + 2 + (learningPanel ? 1 : 0);

  return (
    <div className={`kid-read-mask${chromeOpen ? ' chrome-open' : ''}`}>
      {chromeOpen ? (
        <>
          <header className="kid-chrome-top">
            <button type="button" className="kid-chrome-back" aria-label="返回书架" onClick={onClose}>
              <IconChevronLeft size={22} />
            </button>
            <div className="kid-chrome-heading">
              <b title={book?.title || ''}>{book?.title || '正在打开…'}</b>
              <span>{hasChapters
                ? `${chapterTitle}${chapterStatus.percent ? ` · ${chapterStatus.percent}` : ''}`
                : (book?.mode || '')}</span>
            </div>
            {book?.hasFile ? (
              <button type="button" className="kid-chrome-orig"
                onClick={() => window.location.assign(`/read-book/${book.id}`)}>原版</button>
            ) : null}
          </header>

          <div className="kid-chrome-bottom" style={{ gridTemplateColumns: `repeat(${Math.max(1, actionCount)}, minmax(0, 1fr))` }}>
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={() => setTocOpen(true)}>
                <IconToc size={19} />
                <span>目录</span>
              </button>
            ) : null}
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={() => setPanel('progress')}>
                <IconUsage size={19} />
                <span>进度</span>
              </button>
            ) : null}
            <button type="button" className="kid-chrome-action" onClick={() => setPanel('theme')}>
              <IconPalette size={19} />
              <span>阅读背景</span>
            </button>
            <button type="button" className="kid-chrome-action" onClick={() => setPanel('font')}>
              <span className="kid-font-aa">Aa</span>
              <span>字体</span>
            </button>
            {learningPanel ? (
              <button type="button" className="kid-chrome-action" onClick={() => setSideOpen(true)}>
                <IconNotebook size={19} />
                <span>学习卡</span>
              </button>
            ) : null}
          </div>
        </>
      ) : null}

      {hasChapters && !blocked ? (
        <ReaderStatusBar
          className="kid-statusbar"
          title={book?.title || ''}
          progress={chapterStatus.label}
          prefs={prefs}
        />
      ) : null}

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
                  className={index === displayIndex ? 'on' : ''}
                  onClick={() => jumpTo(index)}>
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
            prefs.pageMode === 'paged' ? (
              chapter ? (
                <ChapterPager
                  className="kid-read-pager"
                  text={chapterText}
                  prefs={prefs}
                  hasPrevChapter={chapterIndex > 0}
                  hasNextChapter={chapterIndex < total - 1}
                  onPrevChapter={onPrevChapter}
                  onNextChapter={onNextChapter}
                  onTap={toggleChrome}
                />
              ) : <div className="kid-read-state">正在打开这一章…</div>
            ) : (
              <div className="kid-read-scroll" ref={scrollRef} onClick={toggleChrome}>
                <div className="kid-read-text" style={readerTextStyle(prefs)}>
                  <ChapterFeed
                    key={`kid-feed-${feedSession}`}
                    bookId={book.id}
                    startIndex={feedStart}
                    total={total}
                    scrollRef={scrollRef}
                    onActiveChange={handleActiveChange}
                  />
                </div>
              </div>
            )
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

      <MobileReaderMenu
        force
        panel={panel}
        onClose={() => setPanel(null)}
        prefs={prefs}
        onChange={updatePrefs}
        chapterIndex={displayIndex}
        chapterTotal={hasChapters ? total : 0}
        labelFor={(index) => chapterTitles[index] || `第 ${index + 1} 章`}
        onJump={(index) => jumpTo(index)}
      />

      {!chromeOpen && !hintDone ? <div className="kid-tap-hint">轻触屏幕显示菜单</div> : null}
    </div>
  );
}
