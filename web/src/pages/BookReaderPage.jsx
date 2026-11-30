import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api, auth } from '../api.js';
import { readUiState, writeUiState } from '../uiState.js';
import { Select } from '../components.jsx';
import {
  useActiveUsage, useLearnerUsage, usePageVisible, useReadingActivity, usageBlocked,
} from '../screenTime.js';

const EBOOK_TYPES = new Set(['epub', 'mobi', 'azw', 'azw3']);

function closeTab() {
  window.close();
  window.setTimeout(() => {
    if (!window.closed) window.location.assign(auth.role === 'learner' ? '/kid' : '/parent');
  }, 250);
}

function flattenToc(items, out = []) {
  for (const it of items || []) {
    if (it?.label) out.push(it);
    if (it?.children?.length) flattenToc(it.children, out);
  }
  return out;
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
  const [chapterIdx, setChapterIdx] = useState(0);
  const [chapter, setChapter] = useState(null);
  const [requestingMore, setRequestingMore] = useState(false);
  const [requestMsg, setRequestMsg] = useState('');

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
  const type = String(info?.fileType || '').toLowerCase();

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

  // TXT / Markdown 原文
  useEffect(() => {
    if (!authed || !fileUrl || !['txt', 'md'].includes(type)) return undefined;
    let alive = true;
    setLoading(true);
    fetch(fileUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`读取原文件失败 HTTP ${r.status}`);
        return r.text();
      })
      .then((t) => { if (alive) setText(t); })
      .catch((e) => { if (alive) setError(e.message || '读取原文件失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [authed, fileUrl, type]);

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
      let p;
      if (type === 'epub') {
        const { initEpubFile } = await import('@lingo-reader/epub-parser');
        p = await initEpubFile(file);
      } else if (type === 'azw3') {
        const { initKf8File } = await import('@lingo-reader/mobi-parser');
        p = await initKf8File(file);
      } else {
        const { initMobiFile } = await import('@lingo-reader/mobi-parser');
        p = await initMobiFile(file);
      }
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
  }, [authed, fileUrl, type, id]);

  async function loadChapter(i) {
    if (!parser || !spine[i]) return;
    const ch = await parser.loadChapter(spine[i].id);
    setChapterIdx(i);
    writeUiState(`bookreader:${auth.mode}:${id}:chapter`, i);
    setChapter(ch || null);
  }

  const chapterOptions = useMemo(() => spine.map((s, i) => ({
    id: s.id,
    label: labels.get(s.id) || `第 ${i + 1} 章`,
  })), [spine, labels]);

  const doc = useMemo(() => {
    if (!chapter) return '';
    const css = (chapter.css || []).map((c) => `<link rel="stylesheet" href="${c.href}">`).join('');
    return `<!doctype html><html><head><meta charset="utf-8">${css}
      <style>
        html,body{margin:0;padding:0;background:#fff;color:#1f2a37;}
        body{padding:22px 26px;font-family:Georgia,"Songti SC",serif;line-height:1.9;font-size:17px;}
        img,svg,video{max-width:100%;height:auto;}
        a{color:#2b5ca8;}
        pre,code{white-space:pre-wrap;word-break:break-word;}
      </style></head><body>${chapter.html || ''}</body></html>`;
  }, [chapter]);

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

      {!loading && !error && info && !info.hasFile ? (
        <div className="br-center">
          <div className="tr-no-pdf">这本书是旧版导入，没有保存原文件。请在「课外书管理」中重新上传电子书。</div>
        </div>
      ) : null}

      {!loading && !error && fileUrl && type === 'pdf' ? (
        <iframe className="br-pdf" title={info.title} src={fileUrl} />
      ) : null}

      {!loading && !error && fileUrl && ['txt', 'md'].includes(type) ? (
        <div className="br-text-wrap">
          <pre className="br-text">{text}</pre>
        </div>
      ) : null}

      {!loading && !error && fileUrl && EBOOK_TYPES.has(type) ? (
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
            <span className="muted" style={{ fontSize: '.72rem' }}>{type === 'epub' ? 'EPUB' : type.toUpperCase()} 原文解析</span>
          </div>
          {doc ? (
            <iframe className="br-ebook" title="电子书原文" sandbox="allow-same-origin" srcDoc={doc} />
          ) : <div className="br-center muted">正在解析章节…</div>}
        </>
      ) : null}

      {!loading && !error && fileUrl && !['pdf', 'txt', 'md'].includes(type) && !EBOOK_TYPES.has(type) ? (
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
