import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api, auth } from '../api.js';
import { readUiState, writeUiState } from '../uiState.js';
import { Select } from '../components.jsx';
import ChapterPager from '../ChapterPager.jsx';
import ChapterFeed from '../ChapterFeed.jsx';
import RichEbookStream from '../RichEbookStream.jsx';
import MobileReaderMenu from '../MobileReaderMenu.jsx';
import ReaderStatusBar, { chapterProgress } from '../ReaderStatusBar.jsx';
import { IconChevronLeft, IconPalette, IconToc, IconUsage } from '../icons.jsx';
import ReaderControls from '../ReaderControls.jsx';
import {
  clampFont, readerTextStyle, themeOf, useReaderPrefs,
} from '../readerPrefs.js';
import { EBOOK_TYPES, flattenToc, initEbookParser } from '../ebookReader.js';
import {
  useActiveUsage, useLearnerUsage, usePageVisible, useReadingActivity, usageBlocked,
} from '../screenTime.js';

const TEXT_TYPES = ['txt', 'md', 'markdown', 'text', 'log', 'csv', 'html', 'htm', 'xhtml', 'fb2'];

function closeTab() {
  window.close();
  window.setTimeout(() => {
    if (!window.closed) window.location.assign(auth.role === 'learner' ? '/kid' : '/parent');
  }, 250);
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

export default function BookReaderPage() {
  const { id } = useParams();
  const authed = Boolean(auth.token && (auth.role === 'parent' || auth.role === 'learner'));
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);

  const [parser, setParser] = useState(null);
  const parserRef = useRef(null);
  const [spine, setSpine] = useState([]);
  const [labels, setLabels] = useState(new Map());
  const [bookChapter, setBookChapter] = useState(null);
  const [bookChapterIndex, setBookChapterIndex] = useState(0);
  const [bookChapterLoading, setBookChapterLoading] = useState(false);
  const [bookChapterError, setBookChapterError] = useState('');
  const [requestingMore, setRequestingMore] = useState(false);
  const [requestMsg, setRequestMsg] = useState('');
  const [tocOpen, setTocOpen] = useState(false);
  const [chromeOpen, setChromeOpen] = useState(false);
  const [hintDone, setHintDone] = useState(false);
  const [mobilePanel, setMobilePanel] = useState(null);
  const [feedStartIndex, setFeedStartIndex] = useState(0);
  const [feedActiveIndex, setFeedActiveIndex] = useState(0);
  const [feedSession, setFeedSession] = useState(0);
  const [chapterSelectionReady, setChapterSelectionReady] = useState(false);
  const [richStartIndex, setRichStartIndex] = useState(0);
  const [richActiveIndex, setRichActiveIndex] = useState(0);
  const [richSession, setRichSession] = useState(0);
  const [richInitialized, setRichInitialized] = useState(false);
  const [prefs, updatePrefs] = useReaderPrefs();
  const textRef = useRef(null);
  const tocListRef = useRef(null);

  const learnerId = auth.role === 'learner' ? auth.learner?.id || '' : '';
  const pageVisible = usePageVisible();
  const { usage, report: reportUsage } = useLearnerUsage(learnerId, { pollMs: 60000 });
  const readingBlocked = Boolean(learnerId && usageBlocked(usage, 'reading'));
  const readingEnabled = Boolean(
    learnerId && pageVisible && !readingBlocked && !loading && !error && info,
  );
  const readingActive = useReadingActivity(readingEnabled);
  useActiveUsage({ learnerId, category: 'reading', active: readingActive, report: reportUsage });

  const fileUrl = info?.hasFile ? api.readingFileUrl(id) : '';
  const type = String(
    info?.fileType || info?.fileName?.match(/\.([a-z0-9]+)$/i)?.[1] || '',
  ).toLowerCase();
  const isText = TEXT_TYPES.includes(type);
  const isEbook = EBOOK_TYPES.has(type);
  const isPdf = type === 'pdf';
  const chapterCount = Number(info?.chapterCount) || 0;
  const chapterTitles = Array.isArray(info?.chapterTitles) ? info.chapterTitles : [];
  // 左右翻页时 EPUB/MOBI 也使用服务端抽取的章节文本；滚动模式仍优先原版排版。
  const textChapterMode = Boolean(info) && type !== 'pdf' && chapterCount > 0
    && (!(isEbook && info.hasFile) || prefs.pageMode === 'paged');
  const rawTextMode = isText && chapterCount === 0;
  const readerTheme = themeOf(prefs.theme);
  const textStyle = readerTextStyle(prefs);
  const textChapterOptions = useMemo(() => chapterTitles.map((title, index) => ({
    value: String(index),
    label: title || `第 ${index + 1} 章`,
  })), [chapterTitles]);

  const handleFeedActive = useCallback((index) => {
    const safe = Math.max(0, Math.min(Math.max(0, chapterCount - 1), Number(index) || 0));
    setFeedActiveIndex(safe);
    setFeedStartIndex(safe);
    setBookChapterIndex(safe);
    writeUiState(`bookreader:${auth.mode}:${id}:chap`, safe);
  }, [auth.mode, id, chapterCount]);

  const handleReadingTap = useCallback((event) => {
    if (typeof window !== 'undefined' && window.getSelection?.()?.toString?.()) return;
    if (event?.target?.closest?.('a,button,input,textarea,select,[role="button"]')) return;
    setChromeOpen((cur) => !cur);
    setMobilePanel(null);
    setHintDone(true);
  }, []);

  useEffect(() => {
    if (!authed) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    api.readingInfo(id)
      .then((d) => { if (alive) setInfo(d); })
      .catch((e) => { if (alive) setError(e.message || '读取课外书失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [authed, id]);

  // TXT / Markdown 等纯文本：服务端按原编码解码后返回 UTF-8
  useEffect(() => {
    if (!authed || !info || !rawTextMode) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    api.readingText(id)
      .then((t) => { if (alive) setText(t); })
      .catch((e) => { if (alive) setError(e.message || '读取原文件失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [authed, id, info, rawTextMode]);

  // 已解析章节的书籍：按章节读取正文
  useEffect(() => {
    if (!authed || !info || !textChapterMode) return undefined;
    let alive = true;
    setLoading(false);
    const saved = readUiState(`bookreader:${auth.mode}:${id}:chap`, 0);
    const idx = Number.isInteger(saved) ? Math.max(0, Math.min(chapterCount - 1, saved)) : 0;
    setBookChapterIndex(idx);
    setFeedStartIndex(idx);
    setFeedActiveIndex(idx);
    setFeedSession((cur) => cur + 1);
    setChapterSelectionReady(true);
    return () => { alive = false; };
  }, [authed, id, info, textChapterMode, chapterCount, auth.mode]);

  useEffect(() => {
    if (!textChapterMode || prefs.pageMode !== 'scroll') return;
    if (textRef.current) textRef.current.scrollTop = 0;
  }, [feedSession, textChapterMode, prefs.pageMode]);

  useEffect(() => {
    if (!textChapterMode || prefs.pageMode !== 'paged') return undefined;
    let alive = true;
    setBookChapterLoading(true);
    setBookChapterError('');
    api.readingChapter(id, bookChapterIndex)
      .then((out) => {
        if (!alive) return;
        setBookChapter(out);
        writeUiState(`bookreader:${auth.mode}:${id}:chap`, bookChapterIndex);
        if (isEbook) writeUiState(`bookreader:${auth.mode}:${id}:chapter`, bookChapterIndex);
      })
      .catch((e) => { if (alive) setBookChapterError(e.message || '读取章节失败'); })
      .finally(() => { if (alive) setBookChapterLoading(false); });
    if (textRef.current) textRef.current.scrollTop = 0;
    return () => { alive = false; };
  }, [textChapterMode, prefs.pageMode, id, bookChapterIndex, auth.mode, isEbook]);

  // EPUB / MOBI / AZW3 原书解析（左右翻页模式改用章节文本，不再加载原版解析器）
  useEffect(() => {
    if (!authed || !fileUrl || !EBOOK_TYPES.has(type) || textChapterMode) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    setParser(null);
    setSpine([]);
    setRichInitialized(false);

    (async () => {
      const res = await fetch(fileUrl);
      if (!res.ok) throw new Error(`读取电子书失败 HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const file = new File([buf], info.fileName || `book.${type}`, { type: res.headers.get('content-type') || 'application/octet-stream' });
      const p = await initEbookParser(file, type);
      if (!alive) { try { p.destroy?.(); } catch { /* ignore */ } return; }
      parserRef.current = p;
      const sp = p.getSpine() || [];
      const map = new Map();
      try {
        for (const item of flattenToc(p.getToc?.() || [])) {
          const r = p.resolveHref?.(item.href);
          if (r?.id) map.set(r.id, item.label);
        }
      } catch { /* ignore */ }
      setParser(p);
      setSpine(sp);
      setLabels(map);
      if (sp.length) {
        const saved = readUiState(`bookreader:${auth.mode}:${id}:chapter`, 0);
        const idx = Number.isInteger(saved) && saved >= 0 && saved < sp.length ? saved : 0;
        if (alive) {
          setRichStartIndex(idx);
          setRichActiveIndex(idx);
          setRichSession((cur) => cur + 1);
          setRichInitialized(true);
        }
      }
      setLoading(false);
    })().catch((e) => {
      if (alive) {
        setError(e.message || '电子书解析失败');
        setLoading(false);
      }
    });

    return () => {
      alive = false;
      try { parserRef.current?.destroy?.(); } catch { /* ignore */ }
      parserRef.current = null;
    };
  }, [authed, fileUrl, type, id, info, textChapterMode]);

  const syncTextIndex = useCallback((index) => {
    if (!chapterCount) return;
    const safe = Math.max(0, Math.min(chapterCount - 1, Number(index) || 0));
    setBookChapterIndex(safe);
    setFeedActiveIndex(safe);
    setFeedStartIndex(safe);
    writeUiState(`bookreader:${auth.mode}:${id}:chap`, safe);
  }, [auth.mode, id, chapterCount]);

  const handleRichActive = useCallback((index) => {
    const safe = Math.max(0, Math.min(Math.max(0, spine.length - 1), Number(index) || 0));
    setRichActiveIndex(safe);
    setRichStartIndex(safe);
    writeUiState(`bookreader:${auth.mode}:${id}:chapter`, safe);
    syncTextIndex(safe);
  }, [auth.mode, id, spine.length, syncTextIndex]);

  const jumpToSpine = useCallback((index) => {
    const safe = Math.max(0, Math.min(Math.max(0, spine.length - 1), Number(index) || 0));
    setRichStartIndex(safe);
    setRichActiveIndex(safe);
    setRichSession((cur) => cur + 1);
    writeUiState(`bookreader:${auth.mode}:${id}:chapter`, safe);
    syncTextIndex(safe);
  }, [auth.mode, id, spine.length, syncTextIndex]);

  const onReaderKey = useCallback((event) => {
    if (!event || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      updatePrefs({ fontSize: clampFont(prefs.fontSize + 1) });
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      updatePrefs({ fontSize: clampFont(prefs.fontSize - 1) });
      return;
    }
    // 左右翻页由 ChapterPager 自己处理键盘和触摸手势。
    if (prefs.pageMode === 'paged' && (textChapterMode || rawTextMode)) return;
    // 连续滚动由 ChapterFeed / RichEbookStream 处理，方向键交给浏览器滚动。
  }, [textChapterMode, rawTextMode, prefs.fontSize, prefs.pageMode, updatePrefs]);

  useEffect(() => {
    window.addEventListener('keydown', onReaderKey);
    return () => window.removeEventListener('keydown', onReaderKey);
  }, [onReaderKey]);

  const chapterOptions = useMemo(() => spine.map((s, i) => ({
    id: s.id,
    label: labels.get(s.id) || `第 ${i + 1} 章`,
  })), [spine, labels]);

  const tocItems = useMemo(() => {
    if (textChapterMode) {
      return chapterTitles.map((title, index) => ({
        key: `c${index}`, index, label: title || `第 ${index + 1} 章`,
      }));
    }
    if (isEbook && !textChapterMode) {
      return spine.map((item, index) => ({
        key: item.id, index, label: labels.get(item.id) || `第 ${index + 1} 章`,
      }));
    }
    return [];
  }, [textChapterMode, chapterTitles, isEbook, spine, labels]);
  const textDisplayIndex = prefs.pageMode === 'paged' ? bookChapterIndex : feedActiveIndex;
  const activeTocKey = textChapterMode
    ? `c${textDisplayIndex}`
    : (isEbook ? (spine[richActiveIndex]?.id || '') : '');
  const currentChapterLabel = textChapterMode
    ? (chapterTitles[textDisplayIndex] || bookChapter?.title || `第 ${textDisplayIndex + 1} 章`)
    : (isEbook
      ? (labels.get(spine[richActiveIndex]?.id) || `第 ${richActiveIndex + 1} 章`)
      : (info?.title || '正在打开…'));
  const chapterStatus = textChapterMode
    ? chapterProgress(textDisplayIndex, chapterCount)
    : (isEbook ? chapterProgress(richActiveIndex, spine.length) : { label: '', percent: '' });
  const showReaderStatus = Boolean(info && !isPdf && (textChapterMode || isEbook || rawTextMode));
  const chromeChapterLabel = chapterStatus.percent
    ? `${currentChapterLabel} · ${chapterStatus.percent}`
    : currentChapterLabel;

  useEffect(() => {
    if (!tocOpen) return;
    const box = tocListRef.current;
    const active = box?.querySelector('.on');
    if (!box || !active) return;
    box.scrollTop = Math.max(0, active.offsetTop - box.clientHeight / 2 + active.clientHeight / 2);
  }, [tocOpen, activeTocKey]);

  function jumpToChapter(index) {
    const safe = Math.max(0, Math.min(chapterCount - 1, Number(index) || 0));
    setBookChapterIndex(safe);
    setFeedActiveIndex(safe);
    setFeedStartIndex(safe);
    setFeedSession((cur) => cur + 1);
    writeUiState(`bookreader:${auth.mode}:${id}:chap`, safe);
  }

  function pickToc(item) {
    setTocOpen(false);
    setChromeOpen(false);
    setMobilePanel(null);
    if (textChapterMode) {
      jumpToChapter(item.index);
    } else if (isEbook) {
      jumpToSpine(item.index);
    }
  }

  async function requestReadingMore() {
    if (!learnerId || requestingMore) return;
    setRequestingMore(true);
    setRequestMsg('');
    try {
      const out = await api.requestMoreTime(learnerId, 'reading');
      setRequestMsg(`已发送：本次 ${out.requestedMinutes} 分钟，今天累计申请 ${out.cumulativeRequestedMinutes} 分钟`);
    } catch (e) {
      setRequestMsg(e.message);
    } finally {
      setRequestingMore(false);
    }
  }

  if (!authed) return <Navigate to="/parent/login" replace />;

  return (
    <div className={`br-mask${readingBlocked ? ' reading-limit' : ''}${isPdf ? ' br-pdf-mode' : ''}${chromeOpen ? ' chrome-open' : ''}`}>
      {readingBlocked ? (
        <div className="br-limit-overlay">
          <b>今天的课外阅读时间已经用完</b>
          <p>可以向家长申请更多时间，或明天再继续。</p>
          <div className="modal-actions" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn ghost" onClick={closeTab}>关闭阅读</button>
            <button type="button" className="btn pri" disabled={requestingMore} onClick={requestReadingMore}>
              {requestingMore ? '发送中…' : '申请更多时间'}
            </button>
          </div>
          {requestMsg ? <p className="muted">{requestMsg}</p> : null}
        </div>
      ) : null}
      <header className="br-head">
        <div className="br-title">
          <b>{info?.title || '正在打开…'}</b>
          <span>{info ? [info.author, info.band, info.fileType?.toUpperCase()].filter(Boolean).join(' · ') : ''}</span>
        </div>
        <span className="grow" />
        {tocItems.length ? (
          <button type="button" className="btn ghost mini br-toc-toggle" onClick={() => setTocOpen(true)}>
            目录
          </button>
        ) : null}
        {!isPdf ? (
          <ReaderControls prefs={prefs} onChange={updatePrefs} showPageMode={!(isEbook && chapterCount === 0)} />
        ) : null}
        {info?.hasFile ? (
          <a className="btn ghost mini br-download" href={fileUrl} target="_blank" rel="noopener noreferrer">
            下载原文件
          </a>
        ) : null}
        <button type="button" className="btn ghost mini" onClick={closeTab}>关闭</button>
      </header>

      {showReaderStatus ? (
        <ReaderStatusBar
          className="br-statusbar"
          title={info?.title || ''}
          progress={chapterStatus.label}
          prefs={prefs}
          scrollRef={rawTextMode ? textRef : null}
        />
      ) : null}

      {!isPdf ? (
        <>
          <div className={`br-chrome-top${chromeOpen ? ' open' : ''}`} aria-hidden={!chromeOpen}>
            <button type="button" className="br-chrome-back" aria-label="关闭阅读" onClick={closeTab}>
              <IconChevronLeft size={21} />
            </button>
            <div className="br-chrome-heading">
              <b title={info?.title || ''}>{info?.title || '正在打开…'}</b>
              <span>{chromeChapterLabel}</span>
            </div>
          </div>
          <div className={`br-chrome-bottom${chromeOpen ? ' open' : ''}`}
            aria-hidden={!chromeOpen}
            style={{ gridTemplateColumns: `repeat(${(tocItems.length ? 1 : 0) + ((textChapterMode || isEbook) ? 1 : 0) + 2}, minmax(0, 1fr))` }}>
            {tocItems.length ? (
              <button type="button" className="br-chrome-action" onClick={() => setTocOpen(true)}>
                <IconToc size={19} />
                <span>目录</span>
              </button>
            ) : null}
            {(textChapterMode || isEbook) ? (
              <button type="button" className="br-chrome-action"
                onClick={() => setMobilePanel('progress')}>
                <IconUsage size={19} />
                <span>进度</span>
              </button>
            ) : null}
            <button type="button" className="br-chrome-action"
              onClick={() => setMobilePanel('theme')}>
              <IconPalette size={19} />
              <span>阅读背景</span>
            </button>
            <button type="button" className="br-chrome-action"
              onClick={() => setMobilePanel('font')}>
              <span className="br-font-aa">Aa</span>
              <span>字体</span>
            </button>
          </div>
        </>
      ) : null}

      {!isPdf && chromeOpen ? (
        <MobileReaderMenu
          panel={mobilePanel}
          onClose={() => setMobilePanel(null)}
          prefs={prefs}
          onChange={updatePrefs}
          chapterIndex={textChapterMode ? textDisplayIndex : richActiveIndex}
          chapterTotal={textChapterMode ? chapterCount : spine.length}
          labelFor={(index) => (textChapterMode
            ? (chapterTitles[index] || `第 ${index + 1} 章`)
            : (labels.get(spine[index]?.id) || `第 ${index + 1} 章`))}
          onJump={(index) => {
            if (textChapterMode) jumpToChapter(index);
            else if (isEbook) jumpToSpine(index);
            setChromeOpen(false);
            setMobilePanel(null);
          }}
        />
      ) : null}

      {tocItems.length ? (
        <>
          {tocOpen ? (
            <button type="button" className="br-toc-shade" aria-label="关闭目录"
              onClick={() => setTocOpen(false)} />
          ) : null}
          <aside className={`br-toc-panel${tocOpen ? ' open' : ''}`} aria-label="书籍目录">
            <div className="br-toc-panel-head">
              <b>目录</b>
              <span>{tocItems.length} 章</span>
              <button type="button" className="br-toc-close" aria-label="关闭目录"
                onClick={() => setTocOpen(false)}>×</button>
            </div>
            <div className="br-toc-panel-list" ref={tocListRef}>
              {tocItems.map((item) => (
                <button type="button" key={item.key}
                  className={item.key === activeTocKey ? 'on' : ''}
                  onClick={() => pickToc(item)}>
                  <span>{item.label}</span>
                  <em>{item.index + 1}</em>
                </button>
              ))}
            </div>
          </aside>
        </>
      ) : null}

      {loading ? <div className="br-center muted">正在打开原文…</div> : null}
      {error ? <div className="br-center"><p className="ug-error">{error}</p></div> : null}

      {!loading && !error && info && !info.hasFile && chapterCount === 0 ? (
        <div className="br-center">
          <div className="tr-no-pdf">这本书是旧版导入，没有保存原文件。请在「课外书」中重新上传电子书。</div>
        </div>
      ) : null}

      {!loading && !error && fileUrl && type === 'pdf' ? (
        <iframe className="br-pdf" title={info.title} src={fileUrl} />
      ) : null}

      {!loading && !error && textChapterMode ? (
        <>
          <div className="br-toolbar">
            <Select
              className="tr-jump"
              ariaLabel="选择章节"
              value={textDisplayIndex}
              onChange={(v) => jumpToChapter(Number(v))}
              options={textChapterOptions}
              menuWidth={320}
            />
            <span className="tr-counter">{textDisplayIndex + 1} / {Math.max(1, chapterCount)}</span>
            <span className="grow" />
            <span className="muted br-keyhint">
              {prefs.pageMode === 'paged' ? '← → 翻页 · 支持左右滑动' : '连续滚动 · 自动续章'}
            </span>
          </div>
          {prefs.pageMode === 'paged' ? (
            <>
              {bookChapterError ? <div className="br-center"><p className="ug-error">{bookChapterError}</p></div> : null}
              {!bookChapterError && bookChapter ? (
                <ChapterPager
                  className="br-chapter-pager"
                  text={bookChapter.text || ''}
                  prefs={prefs}
                  hasPrevChapter={bookChapterIndex > 0}
                  hasNextChapter={bookChapterIndex < chapterCount - 1}
                  onPrevChapter={() => jumpToChapter(bookChapterIndex - 1)}
                  onNextChapter={() => jumpToChapter(bookChapterIndex + 1)}
                  onTap={handleReadingTap}
                  onSwipe={() => setChromeOpen(false)}
                />
              ) : null}
              {!bookChapterError && !bookChapter && bookChapterLoading ? (
                <div className="br-center muted">正在读取章节…</div>
              ) : null}
            </>
          ) : (
            <div className="br-text-wrap" ref={textRef} style={{ background: readerTheme.bg }}
              onClick={handleReadingTap}>
              <div className="br-text" style={textStyle}>
                {chapterSelectionReady ? (
                  <ChapterFeed
                    key={`feed-${feedSession}`}
                    bookId={id}
                    startIndex={feedStartIndex}
                    total={chapterCount}
                    scrollRef={textRef}
                    onActiveChange={handleFeedActive}
                    onPositionChange={() => setChromeOpen(false)}
                  />
                ) : <div className="br-center muted">正在读取章节…</div>}
              </div>
            </div>
          )}
        </>
      ) : null}

      {!loading && !error && rawTextMode ? (
        <>
          <div className="br-toolbar">
            <span className="rd-reader-title">{info?.title || '原文阅读'}</span>
            <span className="grow" />
            <span className="muted br-keyhint">
              {prefs.pageMode === 'paged' ? '← → 翻页 · 支持左右滑动' : '全文滚动阅读'}
            </span>
          </div>
          {prefs.pageMode === 'paged' ? (
            <ChapterPager className="br-chapter-pager" text={text} prefs={prefs} onTap={handleReadingTap}
              onSwipe={() => setChromeOpen(false)} />
          ) : (
            <div className="br-text-wrap" ref={textRef} style={{ background: readerTheme.bg }}
              onClick={handleReadingTap} onScroll={() => setChromeOpen(false)}>
              <pre className="br-text" style={textStyle}>{text}</pre>
            </div>
          )}
        </>
      ) : null}

      {!loading && !error && fileUrl && isEbook && !textChapterMode ? (
        <>
          <div className="br-toolbar">
            <Select
              className="tr-jump"
              ariaLabel="选择章节"
              value={richActiveIndex}
              onChange={(v) => jumpToSpine(Number(v))}
              options={chapterOptions.map((c, i) => ({ value: String(i), label: c.label }))}
              menuWidth={300}
            />
            <span className="tr-counter">{richActiveIndex + 1} / {Math.max(1, spine.length)}</span>
            <span className="grow" />
            <span className="muted br-keyhint">连续滚动 · 自动续章 · +/- 字号</span>
          </div>
          {richInitialized && parser && spine.length ? (
            <RichEbookStream
              key={`rich-${richSession}`}
              parser={parser}
              spine={spine}
              startIndex={richStartIndex}
              prefs={prefs}
              onActiveChange={handleRichActive}
              onTap={handleReadingTap}
              onReaderKey={onReaderKey}
              onUserScroll={() => setChromeOpen(false)}
            />
          ) : <div className="br-center muted">正在解析章节…</div>}
        </>
      ) : null}

      {!loading && !error && fileUrl && type !== 'pdf' && !isEbook && !textChapterMode && !isText ? (
        <div className="br-center">
          <div>
            <p>这个格式暂不支持网页内原文排版阅读，已保留原文件，可下载后阅读。</p>
            <a className="btn pri" href={fileUrl} target="_blank" rel="noopener noreferrer">下载原文件</a>
          </div>
        </div>
      ) : null}

      {!isPdf && !chromeOpen && !hintDone ? (
        <div className="br-tap-hint">轻触屏幕显示菜单</div>
      ) : null}
    </div>
  );
}
