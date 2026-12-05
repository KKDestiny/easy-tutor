import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api, auth } from '../api.js';
import { readUiState, writeUiState } from '../uiState.js';
import { Select } from '../components.jsx';
import ReaderControls from '../ReaderControls.jsx';
import {
  buildReaderCss, clampFont, readerTextStyle, themeOf, useReaderPrefs,
} from '../readerPrefs.js';
import { EBOOK_TYPES, flattenToc, initEbookParser } from '../ebookReader.js';
import {
  useActiveUsage, useLearnerUsage, usePageVisible, useReadingActivity, usageBlocked,
} from '../screenTime.js';

const TEXT_TYPES = ['txt', 'md', 'markdown', 'text', 'log', 'csv', 'html', 'htm', 'xhtml', 'fb2'];
const TEXT_PAGE_SIZE = 1400;

function closeTab() {
  window.close();
  window.setTimeout(() => {
    if (!window.closed) window.location.assign(auth.role === 'learner' ? '/kid' : '/parent');
  }, 250);
}

/** 把长文本按段落切成可以左右翻页的篇幅。 */
function paginateText(input, size = TEXT_PAGE_SIZE) {
  const lines = String(input || '').replace(/\r\n?/g, '\n').split('\n');
  const pages = [];
  let buf = '';
  const push = () => {
    if (buf.trim()) pages.push(buf.trim());
    buf = '';
  };
  for (const line of lines) {
    const text = line.trimEnd();
    if (!text.trim()) continue;
    if (text.length > size) {
      push();
      for (let i = 0; i < text.length; i += size) pages.push(text.slice(i, i + size));
      continue;
    }
    if (buf && (buf.length + text.length + 1) > size) push();
    buf = buf ? `${buf}\n${text}` : text;
  }
  push();
  return pages.length ? pages : [''];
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
  const [pageIndex, setPageIndex] = useState(0);
  const [loading, setLoading] = useState(true);

  const [parser, setParser] = useState(null);
  const parserRef = useRef(null);
  const [spine, setSpine] = useState([]);
  const [labels, setLabels] = useState(new Map());
  const [chapterIdx, setChapterIdx] = useState(0);
  const [chapter, setChapter] = useState(null);
  const [bookChapter, setBookChapter] = useState(null);
  const [bookChapterIndex, setBookChapterIndex] = useState(0);
  const [bookChapterLoading, setBookChapterLoading] = useState(false);
  const [bookChapterError, setBookChapterError] = useState('');
  const [requestingMore, setRequestingMore] = useState(false);
  const [requestMsg, setRequestMsg] = useState('');
  const [prefs, updatePrefs] = useReaderPrefs();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const textRef = useRef(null);
  const ebookFrameRef = useRef(null);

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
  const chapterCount = Number(info?.chapterCount) || 0;
  // EPUB/MOBI 有原文件时优先原版排版；PDF 用浏览器阅读器；其余有章节文本的书按章节翻页。
  const chapterMode = Boolean(info) && type !== 'pdf' && chapterCount > 0 && !(isEbook && info.hasFile);
  const rawTextMode = isText && !chapterMode;
  const pages = useMemo(() => (rawTextMode ? paginateText(text) : ['']), [rawTextMode, text]);
  const textPage = pages[Math.min(pageIndex, pages.length - 1)] || '';
  const readerTheme = themeOf(prefs.theme);
  const textStyle = readerTextStyle(prefs);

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
      .then((t) => {
        if (!alive) return;
        setText(t);
        const saved = readUiState(`bookreader:${auth.mode}:${id}:page`, 0);
        setPageIndex(Number.isInteger(saved) && saved >= 0 ? saved : 0);
      })
      .catch((e) => { if (alive) setError(e.message || '读取原文件失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [authed, id, info, rawTextMode]);

  // 已解析章节的书籍：按章节读取正文
  useEffect(() => {
    if (!authed || !info || !chapterMode) return undefined;
    let alive = true;
    const saved = readUiState(`bookreader:${auth.mode}:${id}:chap`, 0);
    const idx = Number.isInteger(saved) ? Math.max(0, Math.min(chapterCount - 1, saved)) : 0;
    setBookChapterIndex(idx);
    return () => { alive = false; };
  }, [authed, id, info, chapterMode, chapterCount, auth.mode]);

  useEffect(() => {
    if (!chapterMode) return undefined;
    let alive = true;
    setBookChapterLoading(true);
    setBookChapterError('');
    api.readingChapter(id, bookChapterIndex)
      .then((out) => {
        if (!alive) return;
        setBookChapter(out);
        writeUiState(`bookreader:${auth.mode}:${id}:chap`, bookChapterIndex);
      })
      .catch((e) => { if (alive) setBookChapterError(e.message || '读取章节失败'); })
      .finally(() => { if (alive) setBookChapterLoading(false); });
    if (textRef.current) textRef.current.scrollTop = 0;
    return () => { alive = false; };
  }, [chapterMode, id, bookChapterIndex, auth.mode]);

  useEffect(() => {
    if (!rawTextMode || !pages.length) return;
    const next = Math.min(pageIndex, pages.length - 1);
    if (next !== pageIndex) setPageIndex(next);
  }, [rawTextMode, pageIndex, pages.length]);

  useEffect(() => {
    if (!rawTextMode || !pages.length) return;
    writeUiState(`bookreader:${auth.mode}:${id}:page`, pageIndex);
    if (textRef.current) textRef.current.scrollTop = 0;
  }, [auth.mode, id, rawTextMode, pageIndex, pages.length]);

  // EPUB / MOBI / AZW3 原书解析
  useEffect(() => {
    if (!authed || !fileUrl || !EBOOK_TYPES.has(type)) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    setParser(null);
    setChapter(null);
    setSpine([]);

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
        const ch = await p.loadChapter(sp[idx].id);
        if (alive) { setChapterIdx(idx); setChapter(ch || null); }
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
  }, [authed, fileUrl, type, id, info]);

  const loadChapter = useCallback(async (i) => {
    if (!parser || !spine[i]) return;
    const ch = await parser.loadChapter(spine[i].id);
    setChapterIdx(i);
    writeUiState(`bookreader:${auth.mode}:${id}:chapter`, i);
    setChapter(ch || null);
  }, [parser, spine, auth.mode, id]);

  const goPage = useCallback((delta) => {
    setPageIndex((cur) => Math.max(0, Math.min(pages.length - 1, cur + delta)));
  }, [pages.length]);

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
    if (chapterMode) {
      if (event.key === 'ArrowLeft' && bookChapterIndex > 0) {
        event.preventDefault();
        setBookChapterIndex((cur) => Math.max(0, cur - 1));
      } else if (event.key === 'ArrowRight' && bookChapterIndex < chapterCount - 1) {
        event.preventDefault();
        setBookChapterIndex((cur) => Math.min(chapterCount - 1, cur + 1));
      }
      return;
    }
    if (rawTextMode) {
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        goPage(-1);
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        goPage(1);
      }
      return;
    }
    if (!isEbook || !spine.length) return;
    if (event.key === 'ArrowLeft' && chapterIdx > 0) {
      event.preventDefault();
      loadChapter(chapterIdx - 1);
    } else if (event.key === 'ArrowRight' && chapterIdx < spine.length - 1) {
      event.preventDefault();
      loadChapter(chapterIdx + 1);
    }
  }, [chapterMode, chapterCount, bookChapterIndex, rawTextMode, isEbook, spine.length, chapterIdx, loadChapter, goPage, prefs.fontSize, updatePrefs]);

  useEffect(() => {
    window.addEventListener('keydown', onReaderKey);
    return () => window.removeEventListener('keydown', onReaderKey);
  }, [onReaderKey]);

  const chapterOptions = useMemo(() => spine.map((s, i) => ({
    id: s.id,
    label: labels.get(s.id) || `第 ${i + 1} 章`,
  })), [spine, labels]);

  const doc = useMemo(() => {
    if (!chapter) return '';
    const css = (chapter.css || []).map((c) => `<link rel="stylesheet" href="${c.href}">`).join('');
    return `<!doctype html><html><head><meta charset="utf-8">${css}
      <style id="et-reader-style">${buildReaderCss(prefsRef.current)}</style>
      </head><body>${chapter.html || ''}</body></html>`;
  }, [chapter]);

  // 调整字号/版心/主题时原地更新 iframe 样式，不重载章节、不丢滚动位置。
  useEffect(() => {
    const style = ebookFrameRef.current?.contentDocument?.getElementById('et-reader-style');
    if (style) style.textContent = buildReaderCss(prefs);
  }, [prefs, doc]);

  // iframe 内的按键不会冒泡到父页面，章节文档加载后直接挂到同源文档上。
  useEffect(() => {
    const frame = ebookFrameRef.current;
    if (!frame || !isEbook) return undefined;
    let boundDoc = null;
    const bind = () => {
      const next = frame.contentDocument;
      if (!next || next === boundDoc) return;
      try { boundDoc?.removeEventListener('keydown', onReaderKey); } catch { /* ignore */ }
      boundDoc = next;
      boundDoc.addEventListener('keydown', onReaderKey);
    };
    bind();
    frame.addEventListener('load', bind);
    return () => {
      frame.removeEventListener('load', bind);
      try { boundDoc?.removeEventListener('keydown', onReaderKey); } catch { /* ignore */ }
    };
  }, [doc, isEbook, onReaderKey]);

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
    <div className={`br-mask${readingBlocked ? ' reading-limit' : ''}`}>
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
        {info?.hasFile ? <a className="btn ghost mini" href={fileUrl} target="_blank" rel="noopener noreferrer">下载原文件</a> : null}
        <button type="button" className="btn ghost mini" onClick={closeTab}>关闭</button>
      </header>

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

      {!loading && !error && chapterMode ? (
        <>
          <div className="br-toolbar">
            <button type="button" className="btn ghost mini"
              disabled={bookChapterIndex <= 0 || bookChapterLoading}
              onClick={() => setBookChapterIndex((cur) => Math.max(0, cur - 1))}>
              ← 上一章
            </button>
            <span className="rd-reader-title">
              {bookChapter?.title || `第 ${bookChapterIndex + 1} 章`}
            </span>
            <span className="tr-counter">{bookChapterIndex + 1} / {Math.max(1, chapterCount)}</span>
            <button type="button" className="btn ghost mini"
              disabled={bookChapterIndex >= chapterCount - 1 || bookChapterLoading}
              onClick={() => setBookChapterIndex((cur) => Math.min(chapterCount - 1, cur + 1))}>
              下一章 →
            </button>
            <span className="grow" />
            <ReaderControls prefs={prefs} onChange={updatePrefs} />
            <span className="muted br-keyhint">← → 切换章节 · +/- 字号</span>
          </div>
          <div className="br-text-wrap" ref={textRef} style={{ background: readerTheme.bg }}>
            {bookChapterLoading && !bookChapter ? <div className="br-center muted">正在读取章节…</div> : null}
            {bookChapterError ? <div className="br-center"><p className="ug-error">{bookChapterError}</p></div> : null}
            {!bookChapterError && bookChapter ? (
              <div className="br-text" style={textStyle}>
                <h2 className="br-chapter-title">{bookChapter.title || `第 ${bookChapterIndex + 1} 章`}</h2>
                <div className="br-chapter-text">{bookChapter.text || '这一章还没有内容。'}</div>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {!loading && !error && rawTextMode ? (
        <>
          <div className="br-toolbar">
            <button type="button" className="btn ghost mini" disabled={pageIndex <= 0}
              onClick={() => goPage(-1)}>← 上一页</button>
            <span className="tr-counter">{pageIndex + 1} / {Math.max(1, pages.length)}</span>
            <button type="button" className="btn ghost mini" disabled={pageIndex >= pages.length - 1}
              onClick={() => goPage(1)}>下一页 →</button>
            <span className="grow" />
            <ReaderControls prefs={prefs} onChange={updatePrefs} />
            <span className="muted br-keyhint">← → 翻页 · +/- 字号</span>
          </div>
          <div className="br-text-wrap" ref={textRef} style={{ background: readerTheme.bg }}>
            <pre className="br-text" style={textStyle}>{textPage}</pre>
          </div>
        </>
      ) : null}

      {!loading && !error && fileUrl && isEbook ? (
        <>
          <div className="br-toolbar">
            <button className="btn ghost mini" disabled={chapterIdx <= 0} onClick={() => loadChapter(chapterIdx - 1)}>← 上一章</button>
            <Select
              className="tr-jump"
              ariaLabel="选择章节"
              value={chapterIdx}
              onChange={(v) => loadChapter(Number(v))}
              options={chapterOptions.map((c, i) => ({ value: String(i), label: c.label }))}
              menuWidth={300}
            />
            <span className="tr-counter">{chapterIdx + 1} / {Math.max(1, spine.length)}</span>
            <button className="btn ghost mini" disabled={chapterIdx >= spine.length - 1} onClick={() => loadChapter(chapterIdx + 1)}>下一章 →</button>
            <span className="grow" />
            <ReaderControls prefs={prefs} onChange={updatePrefs} />
            <span className="muted br-keyhint">← → 切换章节 · +/- 字号</span>
          </div>
          {doc ? (
            <iframe
              className="br-ebook"
              title="电子书原文"
              sandbox="allow-same-origin"
              srcDoc={doc}
              ref={ebookFrameRef}
              style={{ background: readerTheme.bg }}
            />
          ) : <div className="br-center muted">正在解析章节…</div>}
        </>
      ) : null}

      {!loading && !error && fileUrl && type !== 'pdf' && !isEbook && !chapterMode && !isText ? (
        <div className="br-center">
          <div>
            <p>这个格式暂不支持网页内原文排版阅读，已保留原文件，可下载后阅读。</p>
            <a className="btn pri" href={fileUrl} target="_blank" rel="noopener noreferrer">下载原文件</a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
