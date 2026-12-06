import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { api } from '../api.js';
import { Modal, useToast } from '../components.jsx';
import { textbookNotesApi } from '../textbookNotesApi.js';
import ReaderFontPicker from '../ReaderFontPicker.jsx';
import { fontFamilyOf } from '../readerFonts.js';
import { useReaderPrefs } from '../readerPrefs.js';
import {
  IconBookOpen, IconChevronLeft, IconChevronRight, IconExternal, IconList, IconMaximize, IconMinimize, IconNotebook,
} from '../icons.jsx';
import { ReadAloudButton, stopReading } from '../readAloud.jsx';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function pageNumber(value) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : 0;
}

function pageLabel(lesson) {
  const from = pageNumber(lesson?.pageFrom);
  const to = pageNumber(lesson?.pageTo);
  if (!from) return '';
  return to && to !== from ? `P${from}–${to}` : `P${from}`;
}

/**
 * 教材内嵌预览：后台备课页和孩子端课本页共用。
 * 孩子端使用 pdf.js 画到 canvas 上，整页/适宽都能真正生效，不再受浏览器 PDF 插件限制。
 * 传入 learnerId 时走孩子端教材接口，否则走后台教材接口。
 */
export default function TextbookPanel({ lesson, learnerId = '', openInNewTab = true, reader = false }) {
  const toast = useToast();
  const [prefs, updatePrefs] = useReaderPrefs();
  const textbookId = lesson?.textbookId || '';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [idx, setIdx] = useState(0);
  const [zoom, setZoom] = useState('page-fit');
  const [fullscreen, setFullscreen] = useState(false);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfRendering, setPdfRendering] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [notes, setNotes] = useState({});
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteBusy, setNoteBusy] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const cardRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const renderTaskRef = useRef(null);
  const canFullscreen = typeof document !== 'undefined' && Boolean(document.documentElement?.requestFullscreen);

  useEffect(() => {
    if (!learnerId || !textbookId) {
      setNotes({});
      return undefined;
    }
    let alive = true;
    textbookNotesApi.list(learnerId, textbookId)
      .then((out) => {
        if (!alive) return;
        const next = {};
        for (const item of out.items || []) {
          if (item?.page && item.note) next[item.page] = item.note;
        }
        setNotes(next);
      })
      .catch(() => { if (alive) setNotes({}); });
    return () => { alive = false; };
  }, [learnerId, textbookId]);

  useEffect(() => {
    if (!textbookId) {
      setData(null);
      setLoading(false);
      setError('');
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError('');
    setData(null);
    const load = learnerId
      ? api.learnerTextbookPages(learnerId, textbookId)
      : api.textbookPages(textbookId);
    load
      .then((out) => { if (alive) setData(out); })
      .catch((e) => { if (alive) setError(e.message || '教材读取失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [textbookId, learnerId]);

  useEffect(() => {
    if (!data?.pages?.length || !lesson) return;
    const start = pageNumber(lesson.pageFrom);
    const at = data.pages.findIndex((page) => pageNumber(page.page) >= start);
    setIdx(at >= 0 ? at : 0);
  }, [data, lesson?.id, lesson?.pageFrom]);

  const pages = data?.pages || [];
  const page = pages[idx];
  const pageKey = String(page?.page || '');
  const pageNote = pageKey ? notes[pageKey] || '' : '';
  const hasPdf = Boolean(data?.hasPdf);
  const pdfBase = hasPdf
    ? (learnerId ? api.learnerTextbookPdfUrl(learnerId, textbookId) : api.textbookPdfUrl(textbookId))
    : '';
  const pdfOpenSrc = pdfBase ? `${pdfBase}#page=${pageNumber(page?.page) || idx + 1}&zoom=page-fit` : '';
  const empty = useMemo(() => !loading && !error && !page, [loading, error, page]);
  const lessonSpeech = useMemo(() => {
    const from = pageNumber(lesson?.pageFrom);
    const to = pageNumber(lesson?.pageTo);
    return pages
      .filter((item) => {
        const n = pageNumber(item.page);
        return (!from || n >= from) && (!to || n <= to);
      })
      .map((item) => item.text)
      .filter(Boolean)
      .join('\n');
  }, [pages, lesson?.pageFrom, lesson?.pageTo]);

  useEffect(() => {
    stopReading();
  }, [textbookId, idx]);
  useEffect(() => {
    setNoteOpen(false);
    setToolsOpen(false);
  }, [idx, textbookId]);

  useEffect(() => () => stopReading(), []);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === cardRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const update = () => {
      const style = window.getComputedStyle(el);
      const width = el.clientWidth
        - (parseFloat(style.paddingLeft) || 0)
        - (parseFloat(style.paddingRight) || 0);
      const height = el.clientHeight
        - (parseFloat(style.paddingTop) || 0)
        - (parseFloat(style.paddingBottom) || 0);
      setStageSize({
        width: Math.max(1, Math.floor(width)),
        height: Math.max(1, Math.floor(height)),
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  // 加载 PDF 文档；同一本教材只下载/解析一次。
  useEffect(() => {
    if (!pdfBase) {
      setPdfDoc(null);
      setPdfLoading(false);
      setPdfError('');
      return undefined;
    }
    let alive = true;
    const task = pdfjsLib.getDocument({ url: pdfBase });
    setPdfDoc(null);
    setPdfLoading(true);
    setPdfError('');
    task.promise
      .then((doc) => {
        if (!alive) { doc.destroy(); return; }
        setPdfDoc(doc);
      })
      .catch((e) => {
        if (alive) setPdfError(e?.message || 'PDF 读取失败');
      })
      .finally(() => { if (alive) setPdfLoading(false); });
    return () => {
      alive = false;
      try { task.destroy(); } catch { /* ignore */ }
    };
  }, [pdfBase]);

  // 渲染当前页；适宽时纵向滚动，整页时完整放进舞台。
  useEffect(() => {
    const doc = pdfDoc;
    const canvas = canvasRef.current;
    if (!doc || !canvas || !page || stageSize.width < 20 || stageSize.height < 20) return undefined;
    let cancelled = false;
    const target = Math.min(doc.numPages, Math.max(1, pageNumber(page.page) || idx + 1));
    setPdfRendering(true);
    setPdfError('');
    (async () => {
      try {
        const pdfPage = await doc.getPage(target);
        if (cancelled) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const fit = zoom === 'page-fit'
          ? Math.min(stageSize.width / base.width, (stageSize.height - 20) / base.height)
          : stageSize.width / base.width;
        const scale = Math.max(0.1, fit);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale });
        const renderViewport = pdfPage.getViewport({ scale: scale * dpr });
        canvas.width = Math.max(1, Math.floor(renderViewport.width));
        canvas.height = Math.max(1, Math.floor(renderViewport.height));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const context = canvas.getContext('2d', { alpha: false });
        const task = pdfPage.render({ canvasContext: context, viewport: renderViewport });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;
      } catch (e) {
        if (!cancelled && e?.name !== 'RenderingCancelledException') {
          setPdfError(e?.message || '教材页面渲染失败');
        }
      } finally {
        if (!cancelled) setPdfRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      try { renderTaskRef.current?.cancel(); } catch { /* ignore */ }
      renderTaskRef.current = null;
    };
  }, [pdfDoc, page?.page, idx, zoom, stageSize.width, stageSize.height]);

  async function toggleFullscreen() {
    const card = cardRef.current;
    if (!card) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await card.requestFullscreen();
    } catch { /* 浏览器不支持或用户拒绝时保持原样 */ }
  }

  function openPageNote() {
    setNoteDraft(pageNote);
    setNoteOpen(true);
  }

  async function savePageNote(note = noteDraft) {
    if (!learnerId || !textbookId || !pageKey || noteBusy) return;
    setNoteBusy(true);
    try {
      await textbookNotesApi.save(learnerId, textbookId, pageKey, note);
      setNotes((current) => {
        const next = { ...current };
        if (note.trim()) next[pageKey] = note.trim();
        else delete next[pageKey];
        return next;
      });
      setNoteOpen(false);
      toast(note.trim() ? '本页笔记已保存' : '本页笔记已删除');
    } catch (e) {
      toast(e.message || '保存本页笔记失败');
    } finally {
      setNoteBusy(false);
    }
  }

  function go(delta) {
    stopReading();
    setIdx((current) => Math.max(0, Math.min(pages.length - 1, current + delta)));
  }

  // 电脑端教材阅读：左右方向键翻上一页/下一页。输入框、笔记弹窗和工具菜单打开时不拦截。
  useEffect(() => {
    if (!pages.length) return undefined;
    const onKey = (event) => {
      if (noteOpen || toolsOpen) return;
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const tag = String(target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      stopReading();
      setIdx((current) => {
        const next = current + (event.key === 'ArrowRight' ? 1 : -1);
        return Math.max(0, Math.min(pages.length - 1, next));
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pages.length, noteOpen, toolsOpen]);

  return (
    <section ref={cardRef} className={`card textbook-panel${reader ? ' textbook-panel-reader' : ''}`}
      aria-label="教材预览" aria-keyshortcuts="ArrowLeft ArrowRight">
      {!reader ? (
        <div className="textbook-panel-head">
          <span className="textbook-panel-icon"><IconBookOpen size={18} /></span>
          <div className="textbook-panel-copy">
            <b>{data?.title || lesson?.book || '教材'}</b>
            <span>{lesson?.unit} · {lesson?.no} {lesson?.title}</span>
          </div>
          {pageLabel(lesson) ? <span className="pill">{pageLabel(lesson)}</span> : null}
          {openInNewTab && hasPdf && pdfOpenSrc ? (
            <a className="btn ghost mini textbook-panel-open" href={pdfOpenSrc} target="_blank" rel="noreferrer">
              <IconExternal size={13} />新标签打开
            </a>
          ) : null}
        </div>
      ) : null}

      {reader && fullscreen ? (
        <div className="textbook-panel-status">
          <span className="textbook-panel-status-title" title={data?.title || lesson?.book || '教材'}>
            {data?.title || lesson?.book || '教材'}
          </span>
          {pages.length ? (
            <span className="textbook-panel-status-progress">
              第 {pageNumber(page?.page) || idx + 1} 页 · {idx + 1}/{pages.length}
            </span>
          ) : null}
        </div>
      ) : null}

      <div ref={stageRef} className="textbook-panel-stage">
        {loading || (hasPdf && pdfLoading && !pdfDoc) ? (
          <div className="textbook-panel-empty">正在打开教材…</div>
        ) : null}
        {!loading && error ? <div className="textbook-panel-empty">{error}</div> : null}
        {!loading && !error && hasPdf && !pdfError ? (
          <>
            <canvas ref={canvasRef} className="textbook-panel-canvas" aria-label={`教材 ${page?.page || ''}`} />
            {pdfRendering ? <span className="textbook-panel-rendering">正在翻到第 {pageNumber(page?.page) || idx + 1} 页…</span> : null}
          </>
        ) : null}
        {!loading && !error && hasPdf && pdfError ? (
          <iframe
            className="textbook-panel-pdf"
            title={`${data?.title || lesson?.book || '教材'} · ${page?.page || ''}`}
            src={`${pdfBase}#page=${pageNumber(page?.page) || 1}&zoom=page-fit&toolbar=0&navpanes=0`}
          />
        ) : null}
        {!loading && !error && !hasPdf && page ? (
          <article className="textbook-panel-paper">
            <div className="textbook-panel-page-mark">{page.page}</div>
            <div className="textbook-panel-page-text" style={{ fontFamily: fontFamilyOf(prefs.fontFamily) }}>
              {page.text?.trim() || '此页没有可提取的文字（可能是封面、插图或扫描页）。'}
            </div>
          </article>
        ) : null}
        {empty ? <div className="textbook-panel-empty">这本教材还没有可显示的页面。</div> : null}
      </div>

      {!loading && !error && pages.length ? (
        <div className="textbook-panel-foot">
          <div className="textbook-panel-nav">
            <button type="button" className="btn ghost mini" onClick={() => go(-1)} disabled={idx <= 0}>
              <IconChevronLeft size={14} />上一页
            </button>
            <span className="textbook-panel-counter">第 {pageNumber(page?.page) || idx + 1} 页 · {idx + 1}/{pages.length}</span>
            <button type="button" className="btn ghost mini" onClick={() => go(1)} disabled={idx >= pages.length - 1}>
              下一页<IconChevronRight size={14} />
            </button>
          </div>
          <div className="textbook-panel-tools">
            {learnerId && pageKey ? (
              <button type="button" className={`btn ghost mini textbook-note-btn${pageNote ? ' has-note' : ''}`}
                onClick={openPageNote} title="写本页笔记">
                <IconNotebook size={14} />笔记
                {pageNote ? <span className="textbook-note-dot" aria-label="本页已有笔记" /> : null}
              </button>
            ) : null}
            <ReadAloudButton
              id={`textbook-page:${textbookId}:${page?.page || idx}`}
              text={page?.text}
              label="讲本页"
              ttsMode="textbook"
              ttsScope="page"
              lessonId={lesson?.id || ''}
              page={page?.page || ''}
              grade={data?.grade || ''}
              subject={data?.subject || lesson?.subject || ''}
              disabled={!page?.text?.trim()}
              title="听老师讲解这一页（这一页没有可讲解文字时不可用）"
            />
            {!hasPdf ? (
              <ReaderFontPicker compact value={prefs.fontFamily}
                onChange={(fontFamily) => updatePrefs({ fontFamily })} />
            ) : null}
            <button type="button" className={`btn ghost mini textbook-more-btn${toolsOpen ? ' on' : ''}`}
              onClick={() => setToolsOpen((cur) => !cur)} aria-haspopup="menu" aria-expanded={toolsOpen}>
              <IconList size={14} />更多
            </button>
          </div>
          {toolsOpen ? (
            <>
              <button type="button" className="textbook-tools-shade" aria-label="关闭更多工具"
                onClick={() => setToolsOpen(false)} />
              <div className="textbook-tools-pop" role="menu" aria-label="更多教材工具">
                <ReadAloudButton
                  id={`textbook-lesson:${textbookId}:${lesson?.id || ''}`}
                  text={lessonSpeech}
                  label="老师讲本课"
                  ttsMode="textbook"
                  ttsScope="lesson"
                  lessonId={lesson?.id || ''}
                  grade={data?.grade || ''}
                  subject={data?.subject || lesson?.subject || ''}
                  disabled={!lessonSpeech.trim()}
                  title="听老师讲解本课"
                />
                {hasPdf ? (
                  <button type="button" className="btn ghost mini"
                    onClick={() => { setToolsOpen(false); setZoom((current) => (current === 'page-width' ? 'page-fit' : 'page-width')); }}
                    title={zoom === 'page-width' ? '缩小到整页可见' : '放大到适合页面宽度'}>
                    {zoom === 'page-width' ? '整页' : '适宽'}
                  </button>
                ) : null}
                {canFullscreen ? (
                  <button type="button" className="btn ghost mini"
                    onClick={() => { setToolsOpen(false); toggleFullscreen(); }}
                    title={fullscreen ? '退出全屏阅读' : '全屏阅读'}>
                    {fullscreen ? <IconMinimize size={14} /> : <IconMaximize size={14} />}
                    {fullscreen ? '退出全屏' : '全屏'}
                  </button>
                ) : null}
                {reader && openInNewTab ? (
                  <a className="btn ghost mini" style={{ textDecoration: 'none' }}
                    href={hasPdf && pdfOpenSrc ? pdfOpenSrc : `/read/${textbookId}`}
                    target="_blank" rel="noreferrer" title="在新标签页打开原版教材">
                    <IconExternal size={13} />原版新标签
                  </a>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      {noteOpen ? (
        <Modal
          title={`本页笔记 · ${pageKey || `第 ${idx + 1} 页`}`}
          onClose={() => { if (!noteBusy) setNoteOpen(false); }}
          footer={(
            <div className="modal-actions">
              {pageNote ? (
                <button type="button" className="btn ghost mini danger-text" disabled={noteBusy}
                  onClick={() => savePageNote('')}>删除笔记</button>
              ) : null}
              <span className="grow" />
              <button type="button" className="btn ghost mini" disabled={noteBusy}
                onClick={() => setNoteOpen(false)}>取消</button>
              <button type="button" className="btn pri mini" disabled={noteBusy}
                onClick={() => savePageNote()}>{noteBusy ? '保存中…' : '保存'}</button>
            </div>
          )}
        >
          <div className="textbook-note-page">
            {data?.title || lesson?.book || '教材'} · {pageKey || `第 ${idx + 1} 页`}
          </div>
          <textarea
            className="textbook-note-input"
            value={noteDraft}
            maxLength={8000}
            rows={7}
            placeholder="这一页的重点、疑问或自己的想法…"
            onChange={(event) => setNoteDraft(event.target.value)}
          />
        </Modal>
      ) : null}
    </section>
  );
}
