import React, { useEffect, useMemo, useState } from 'react';
import { api, auth } from '../api.js';
import { readUiState, writeUiState } from '../uiState.js';
import { Select } from '../components.jsx';
import ReaderFontPicker from '../ReaderFontPicker.jsx';
import { fontFamilyOf } from '../readerFonts.js';
import { useReaderPrefs } from '../readerPrefs.js';

function pageNum(p) {
  const m = String(p || '').match(/\d+/);
  return m ? Number(m[0]) : 0;
}

function lessonRange(l) {
  const a = pageNum(l?.p);
  const m = String(l?.p || '').match(/-\s*P?(\d+)/i);
  return { from: a, to: m ? Number(m[1]) : a };
}

export default function TextbookReader({ book, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [idx, setIdx] = useState(0);
  const [tocOpen, setTocOpen] = useState(false);
  const [mode, setMode] = useState(() => {
    const saved = readUiState(`textbook:${auth.mode}:${book.id}:mode`, 'pdf');
    return ['pdf', 'text'].includes(saved) ? saved : 'pdf';
  }); // pdf | text
  const [prefs, updatePrefs] = useReaderPrefs();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api.textbookPages(book.id)
      .then((out) => {
        if (!alive) return;
        setData(out);
        const saved = readUiState(`textbook:${auth.mode}:${book.id}:page`, null);
        if (Number.isInteger(saved) && saved >= 0 && saved < out.pages.length) {
          setIdx(saved);
        } else {
          const first = out.toc?.[0]?.ls?.[0];
          const start = first ? lessonRange(first).from : 0;
          const at = out.pages.findIndex((p) => pageNum(p.page) >= start);
          setIdx(at >= 0 ? at : 0);
        }
      })
      .catch((e) => { if (alive) setError(e.message || '读取教材失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [book.id]);

  useEffect(() => {
    if (data) writeUiState(`textbook:${auth.mode}:${book.id}:page`, idx);
  }, [book.id, data, idx]);

  useEffect(() => {
    writeUiState(`textbook:${auth.mode}:${book.id}:mode`, mode);
  }, [book.id, mode]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  const pages = data?.pages || [];
  const page = pages[idx];
  const hasPdf = Boolean(data?.hasPdf);
  const pdfSrc = hasPdf && page
    ? `/api/textbooks/${book.id}/pdf?token=${encodeURIComponent(auth.token)}#page=${pageNum(page.page) || 1}&zoom=page-fit`
    : '';
  const currentLesson = useMemo(() => {
    if (!page || !data) return null;
    const n = pageNum(page.page);
    for (const u of data.toc || []) {
      for (const l of u.ls || []) {
        const r = lessonRange(l);
        if (n >= r.from && n <= r.to) return { unit: u.u, lesson: l };
      }
    }
    return null;
  }, [page, data]);

  function go(delta) {
    setIdx((i) => Math.max(0, Math.min(pages.length - 1, i + delta)));
  }

  function jumpLesson(l) {
    const start = lessonRange(l).from;
    const at = pages.findIndex((p) => pageNum(p.page) >= start);
    if (at >= 0) setIdx(at);
    setTocOpen(false);
  }

  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pages.length, onClose]);

  return (
    <div className="tr-mask" role="dialog" aria-modal="true" aria-label="阅读教材">
      <header className="tr-head">
        <button type="button" className="btn ghost mini tr-toc-btn" onClick={() => setTocOpen((v) => !v)}>目录</button>
        <div className="tr-title">
          <b>{data?.title || book.title}</b>
          <span>{data ? `${data.grade}${data.term}册 · ${data.subject} · ${data.edition}` : `${book.grade}${book.term}册 · ${book.subject}`}</span>
        </div>
        <span className="grow" />
        <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
      </header>

      <div className="tr-body">
        <aside className={`tr-toc${tocOpen ? ' open' : ''}`}>
          <div className="tr-toc-head">
            <b>目录</b>
            <button type="button" className="btn ghost mini tr-toc-close" onClick={() => setTocOpen(false)}>收起</button>
          </div>
          {(data?.toc || book.toc || []).map((u) => (
            <div key={u.u} className="tr-unit">
              <div className="tr-unit-name">{u.u}</div>
              {(u.ls || []).map((l) => {
                const r = lessonRange(l);
                const active = currentLesson?.lesson === l;
                return (
                  <button
                    key={`${l.no}-${l.t}`}
                    type="button"
                    className={`tr-les${active ? ' on' : ''}`}
                    onClick={() => jumpLesson(l)}
                  >
                    <span>{l.no} {l.t}</span>
                    <em>P{r.from}{r.to !== r.from ? `-${r.to}` : ''}</em>
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        <main className="tr-main">
          {loading ? <div className="tr-center muted">正在读取教材…</div> : null}
          {error ? <div className="tr-center"><p className="ug-error">{error}</p><button className="btn ghost mini" onClick={onClose}>关闭</button></div> : null}
          {!loading && !error ? (
            <>
              <div className="tr-toolbar">
                <button type="button" className="btn ghost mini" onClick={() => go(-1)} disabled={idx <= 0}>← 上一页</button>
                <span className="tr-counter">第 {idx + 1} / {Math.max(1, pages.length)} 页</span>
                <button type="button" className="btn ghost mini" onClick={() => go(1)} disabled={idx >= pages.length - 1}>下一页 →</button>
                <span className="grow" />
                {hasPdf ? (
                  <button type="button" className="btn ghost mini" onClick={() => setMode((m) => (m === 'pdf' ? 'text' : 'pdf'))}>
                    {mode === 'pdf' ? '文字版' : '原始 PDF'}
                  </button>
                ) : null}
                {pages.length ? (
                  <Select
                    className="tr-jump"
                    ariaLabel="跳到页面"
                    value={idx}
                    onChange={(v) => setIdx(Number(v))}
                    options={pages.map((p, i) => ({ value: String(i), label: p.page }))}
                    menuWidth={180}
                  />
                ) : null}
                {currentLesson ? <span className="tr-current">{currentLesson.unit} · {currentLesson.lesson.no} {currentLesson.lesson.t}</span> : null}
                {mode === 'text' ? (
                  <ReaderFontPicker compact value={prefs.fontFamily}
                    onChange={(fontFamily) => updatePrefs({ fontFamily })} />
                ) : null}
              </div>

              {mode === 'pdf' && hasPdf ? (
                <div className="tr-pdf-wrap">
                  <iframe
                    key={`${idx}-${page?.page || ''}`}
                    className="tr-pdf"
                    title={`${data?.title || book.title} · ${page?.page || ''}`}
                    src={pdfSrc}
                  />
                </div>
              ) : (
                <div className="tr-paper-wrap">
                  {!hasPdf ? (
                    <div className="tr-no-pdf">
                      这本教材是旧版导入，没有保存原始 PDF，当前显示提取文本。
                      重新导入这本教材后，就能看到原版 PDF。
                    </div>
                  ) : null}
                  <article className="tr-paper">
                    <div className="tr-page-mark">{page?.page || '1'}</div>
                    <div className="tr-page-text" style={{ fontFamily: fontFamilyOf(prefs.fontFamily) }}>
                      {page?.text?.trim()
                        ? page.text
                        : '此页没有可提取的文字（可能是封面、插图或扫描页）。'}
                    </div>
                  </article>
                </div>
              )}
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}
