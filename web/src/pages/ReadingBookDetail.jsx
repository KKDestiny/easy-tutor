import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Select, useToast } from '../components.jsx';
import ChapterPager from '../ChapterPager.jsx';
import ReaderControls from '../ReaderControls.jsx';
import {
  buildReaderCss, clampFont, readerTextStyle, themeOf, useReaderPrefs,
} from '../readerPrefs.js';
import { READER_FONT_STYLESHEET } from '../readerFonts.js';
import {
  IconArrowUpRight, IconChevronLeft, IconChevronRight, IconPencil, IconRefresh, IconTrash, IconUpload,
} from '../icons.jsx';
import { EBOOK_TYPES, flattenToc, initEbookParser } from '../ebookReader.js';
import { normalizeParagraphText } from '../textPager.js';
import { bindChapterGestures, useChapterGestures } from '../chapterGestures.js';
import { READING_BANDS } from '../readingBands.js';

const MODES = ['讲述模式', '复述模式', '讨论模式', '主题模式', '思辨模式'];
const MODE_OPTIONS = MODES.map((mode) => ({ value: mode, label: mode }));
const BAND_OPTIONS = READING_BANDS.map((band) => ({ value: band, label: band }));
const TEXT_TYPES = new Set(['txt', 'md', 'markdown', 'text', 'log', 'csv', 'html', 'htm', 'xhtml', 'fb2']);
const SOURCE_LABELS = {
  recommended: '推荐书单',
  upload: '上传',
  url: '链接',
  migrated: '旧书架迁移',
};

function isTypingTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

function formatFileSize(value) {
  const bytes = Number(value) || 0;
  if (!bytes) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  const rounded = index === 0 ? Math.round(size) : Number(size.toFixed(size >= 100 ? 0 : 1));
  return `${rounded} ${units[index]}`;
}

function InlineEdit({ label, value, required = false, maxLength = 120, placeholder = '', onSave }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value || '');
  }, [value, editing]);

  async function commit() {
    const next = draft.trim();
    if (required && !next) { toast(`${label}不能为空`); return; }
    if (next === (value || '')) { setEditing(false); return; }
    setSaving(true);
    try {
      await onSave(next);
      setEditing(false);
      toast(`${label}已更新`);
    } catch (e) {
      toast(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rd-meta-block">
      <span>{label}</span>
      {editing ? (
        <div className="rd-inline-edit">
          <input
            className="i"
            value={draft}
            autoFocus
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
          <div className="rd-inline-actions">
            <button type="button" className="btn pri mini" onClick={commit} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </button>
            <button type="button" className="btn ghost mini" disabled={saving}
              onClick={() => setEditing(false)}>取消</button>
          </div>
        </div>
      ) : (
        <div className="rd-inline-value">
          <b title={value}>{value || <em>未填写</em>}</b>
          <button type="button" className="btn ghost mini"
            onClick={() => { setDraft(value || ''); setEditing(true); }}>
            <IconPencil size={13} />修改
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * 课外书详情：左侧目录、中间阅读器、右侧书籍信息，底部操作。
 * 管理后台用 Modal 打开；信息修改即时保存。
 */
export default function ReadingBookDetail({
  book, groups = [], onClose, onChanged, onReplace, onDelete,
}) {
  const toast = useToast();
  const [detail, setDetail] = useState(book);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapterDoc, setChapterDoc] = useState(null);
  const [chapterLoading, setChapterLoading] = useState(false);
  const [chapterError, setChapterError] = useState('');
  const [chapterRefresh, setChapterRefresh] = useState(0);
  const [rawText, setRawText] = useState('');
  const [rawLoading, setRawLoading] = useState(false);
  const [rawError, setRawError] = useState('');
  const [ebookParser, setEbookParser] = useState(null);
  const [ebookSpine, setEbookSpine] = useState([]);
  const [ebookLabels, setEbookLabels] = useState(new Map());
  const [ebookIndex, setEbookIndex] = useState(0);
  const [ebookDoc, setEbookDoc] = useState(null);
  const [ebookLoading, setEbookLoading] = useState(false);
  const [ebookError, setEbookError] = useState('');
  const [savingField, setSavingField] = useState('');
  const [reparsing, setReparsing] = useState(false);
  const [prefs, updatePrefs] = useReaderPrefs();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const ebookParserRef = useRef(null);
  const ebookFrameRef = useRef(null);
  const chapterScrollRef = useRef(null);
  const autoReparseRef = useRef(false);

  useEffect(() => {
    setDetail(book);
    setChapterIndex(0);
    setChapterDoc(null);
    autoReparseRef.current = false;
  }, [book.id]);

  useEffect(() => {
    let alive = true;
    api.readingInfo(book.id)
      .then((out) => { if (alive) setDetail((cur) => ({ ...cur, ...out })); })
      .catch(() => { /* 列表数据已经够用，详情刷新失败不阻塞 */ });
    return () => { alive = false; };
  }, [book.id]);

  const readerKind = useMemo(() => {
    const type = String(
      detail.fileType || detail.fileName?.match(/\.([a-z0-9]+)$/i)?.[1] || '',
    ).toLowerCase();
    // PDF 始终用浏览器原生阅读器；扫描版 PDF 可能没有文字层，不能回退到空章节。
    if (type === 'pdf' && detail.hasFile) return 'pdf';
    // 原版电子书优先展示排版效果；选择左右翻页时改用章节文本。
    if (EBOOK_TYPES.has(type) && detail.hasFile && prefs.pageMode !== 'paged') return 'ebook';
    if (Number(detail.chapterCount) > 0) return 'chapters';
    if (!detail.hasFile) return 'empty';
    if (type === 'pdf') return 'pdf';
    if (TEXT_TYPES.has(type)) return 'text';
    return 'unsupported';
  }, [detail.chapterCount, detail.hasFile, detail.fileType, detail.fileName, prefs.pageMode]);

  const chapterTitles = useMemo(() => {
    if (Array.isArray(detail.chapterTitles) && detail.chapterTitles.length) return detail.chapterTitles;
    const total = Number(detail.chapterCount) || 0;
    return Array.from({ length: total }, (_, index) => `第 ${index + 1} 章`);
  }, [detail.chapterTitles, detail.chapterCount]);

  useChapterGestures(chapterScrollRef, {
    canNext: readerKind === 'chapters' && chapterIndex < chapterTitles.length - 1,
    canPrev: readerKind === 'chapters' && chapterIndex > 0,
    onNext: () => setChapterIndex((cur) => Math.min(chapterTitles.length - 1, cur + 1)),
    onPrev: () => setChapterIndex((cur) => Math.max(0, cur - 1)),
  }, readerKind === 'chapters' && prefs.pageMode === 'scroll' && Boolean(chapterDoc));

  useEffect(() => {
    if (readerKind !== 'chapters') return undefined;
    let alive = true;
    setChapterLoading(true);
    setChapterError('');
    setChapterDoc(null);
    api.readingChapter(detail.id, chapterIndex)
      .then((out) => { if (alive) setChapterDoc(out); })
      .catch((e) => { if (alive) setChapterError(e.message || '读取章节失败'); })
      .finally(() => { if (alive) setChapterLoading(false); });
    return () => { alive = false; };
  }, [readerKind, detail.id, chapterIndex, chapterRefresh]);

  useEffect(() => {
    if (readerKind !== 'text') return undefined;
    let alive = true;
    setRawLoading(true);
    setRawError('');
    api.readingText(detail.id)
      .then((text) => { if (alive) setRawText(text); })
      .catch((e) => { if (alive) setRawError(e.message || '读取原文件失败'); })
      .finally(() => { if (alive) setRawLoading(false); });
    return () => { alive = false; };
  }, [readerKind, detail.id]);

  useEffect(() => {
    if (readerKind !== 'ebook') return undefined;
    let alive = true;
    const type = String(
      detail.fileType || detail.fileName?.match(/\.([a-z0-9]+)$/i)?.[1] || '',
    ).toLowerCase();
    setEbookLoading(true);
    setEbookError('');
    setEbookDoc(null);
    setEbookSpine([]);
    setEbookLabels(new Map());
    setEbookIndex(0);

    (async () => {
      const res = await fetch(api.readingFileUrl(detail.id));
      if (!res.ok) throw new Error(`读取电子书失败 HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      const file = new File([buffer], detail.fileName || `book.${type}`, {
        type: res.headers.get('content-type') || 'application/octet-stream',
      });
      const parser = await initEbookParser(file, type);
      if (!alive) { try { parser.destroy?.(); } catch { /* ignore */ } return; }
      ebookParserRef.current = parser;
      setEbookParser(parser);

      const spine = parser.getSpine() || [];
      const labels = new Map();
      try {
        for (const item of flattenToc(parser.getToc?.() || [])) {
          const ref = parser.resolveHref?.(item.href);
          if (ref?.id) labels.set(ref.id, item.label);
        }
      } catch { /* 目录解析失败时退回章节序号 */ }
      setEbookSpine(spine);
      setEbookLabels(labels);

      if (spine.length) {
        const chapter = await parser.loadChapter(spine[0].id);
        if (alive) setEbookDoc(chapter || null);
      }
    })().catch((e) => {
      if (alive) setEbookError(e.message || '电子书解析失败');
    }).finally(() => {
      if (alive) setEbookLoading(false);
    });

    return () => {
      alive = false;
      try { ebookParserRef.current?.destroy?.(); } catch { /* ignore */ }
      ebookParserRef.current = null;
    };
  }, [readerKind, detail.id, detail.fileType]);

  const ebookHtml = useMemo(() => {
    if (!ebookDoc) return '';
    const css = (ebookDoc.css || []).map((item) => `<link rel="stylesheet" href="${item.href}">`).join('');
    const endHint = ebookIndex < ebookSpine.length - 1
      ? '<div class="et-chapter-end">继续滚动或上滑进入下一章 ↓</div>'
      : '<div class="et-chapter-end">已经是最后一章</div>';
    return `<!doctype html><html><head><meta charset="utf-8">${css}
      <link rel="stylesheet" href="${READER_FONT_STYLESHEET}">
      <style id="et-reader-style">${buildReaderCss(prefsRef.current)}</style>
      </head><body>${ebookDoc.html || ''}${endHint}</body></html>`;
  }, [ebookDoc, ebookIndex, ebookSpine.length]);

  // 字号/版心/主题变化时原地更新 iframe 样式，避免重新加载章节。
  useEffect(() => {
    const style = ebookFrameRef.current?.contentDocument?.getElementById('et-reader-style');
    if (style) style.textContent = buildReaderCss(prefs);
  }, [prefs, ebookHtml]);

  const readerTheme = themeOf(prefs.theme);
  const textStyle = readerTextStyle(prefs);

  const tocItems = useMemo(() => {
    if (readerKind === 'chapters') {
      return chapterTitles.map((title, index) => ({
        key: String(index),
        label: title || `第 ${index + 1} 章`,
      }));
    }
    if (readerKind === 'ebook') {
      return ebookSpine.map((item, index) => ({
        key: item.id,
        label: ebookLabels.get(item.id) || `第 ${index + 1} 章`,
      }));
    }
    if (readerKind === 'pdf') return [{ key: 'source', label: '原文 PDF' }];
    if (readerKind === 'text') return [{ key: 'source', label: '原文' }];
    if (readerKind === 'unsupported') return [{ key: 'source', label: '原文件' }];
    return [];
  }, [readerKind, chapterTitles, ebookSpine, ebookLabels]);

  const activeKey = readerKind === 'chapters'
    ? String(chapterIndex)
    : (readerKind === 'ebook' ? (ebookSpine[ebookIndex]?.id || '') : 'source');

  const folderOptions = useMemo(() => {
    const scoped = groups.filter((group) => group.stage === detail.band);
    const options = [{ value: '', label: '根目录' }];
    const childrenOf = (parentId) => scoped
      .filter((group) => (group.parentId || '') === parentId)
      .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, 'zh-CN'));
    const walk = (parentId, depth) => {
      for (const group of childrenOf(parentId)) {
        options.push({ value: group.id, label: `${'　'.repeat(depth)}${group.name}` });
        walk(group.id, depth + 1);
      }
    };
    walk('', 0);
    return options;
  }, [groups, detail.band]);

  async function openEbookChapter(index) {
    if (!ebookParser || !ebookSpine[index]) return;
    setEbookLoading(true);
    setEbookError('');
    try {
      const chapter = await ebookParser.loadChapter(ebookSpine[index].id);
      setEbookIndex(index);
      setEbookDoc(chapter || null);
    } catch (e) {
      setEbookError(e.message || '读取章节失败');
    } finally {
      setEbookLoading(false);
    }
  }

  function pickToc(item) {
    if (readerKind === 'chapters') {
      setChapterIndex(Number(item.key));
    } else if (readerKind === 'ebook') {
      const index = ebookSpine.findIndex((entry) => entry.id === item.key);
      if (index >= 0) openEbookChapter(index);
    }
  }

  // 键盘左右翻章；输入框内不拦截。
  function handleReaderKey(event) {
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
    // 左右翻页由 ChapterPager 自己处理键盘与触摸手势。
    if (readerKind === 'chapters' && prefs.pageMode === 'paged') return;
    if (readerKind === 'chapters') {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setChapterIndex((cur) => Math.max(0, cur - 1));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setChapterIndex((cur) => Math.min(chapterTitles.length - 1, cur + 1));
      }
      return;
    }
    if (readerKind === 'ebook' && ebookSpine.length) {
      if (event.key === 'ArrowLeft' && ebookIndex > 0) {
        event.preventDefault();
        openEbookChapter(ebookIndex - 1);
      } else if (event.key === 'ArrowRight' && ebookIndex < ebookSpine.length - 1) {
        event.preventDefault();
        openEbookChapter(ebookIndex + 1);
      }
    }
  }

  useEffect(() => {
    window.addEventListener('keydown', handleReaderKey);
    return () => window.removeEventListener('keydown', handleReaderKey);
  });

  // iframe 内的按键不会冒泡到父页面，章节文档加载后直接挂到同源文档上。
  useEffect(() => {
    const frame = ebookFrameRef.current;
    if (readerKind !== 'ebook') return undefined;
    let boundDoc = null;
    let cleanupGestures = null;
    const bind = () => {
      const next = frame?.contentDocument;
      if (!next || next === boundDoc) return;
      try { boundDoc?.removeEventListener('keydown', handleReaderKey); } catch { /* ignore */ }
      cleanupGestures?.();
      boundDoc = next;
      boundDoc.addEventListener('keydown', handleReaderKey);
      cleanupGestures = bindChapterGestures(next, {
        getScroller: () => next.scrollingElement || next.documentElement,
        canNext: () => ebookIndex < ebookSpine.length - 1,
        canPrev: () => ebookIndex > 0,
        onNext: () => openEbookChapter(ebookIndex + 1),
        onPrev: () => openEbookChapter(ebookIndex - 1),
      });
    };
    bind();
    frame?.addEventListener('load', bind);
    return () => {
      frame?.removeEventListener('load', bind);
      try { boundDoc?.removeEventListener('keydown', handleReaderKey); } catch { /* ignore */ }
      cleanupGestures?.();
    };
  }, [readerKind, ebookHtml, ebookIndex, ebookSpine.length, chapterTitles.length, prefs.fontSize]);

  useEffect(() => {
    if (chapterScrollRef.current) chapterScrollRef.current.scrollTop = 0;
  }, [chapterIndex, chapterDoc, ebookDoc]);

  async function reparseBook() {
    if (reparsing) return;
    setReparsing(true);
    try {
      const out = await api.reparseReadingBook(detail.id);
      const fresh = await api.readingInfo(detail.id);
      setDetail((cur) => ({ ...cur, ...fresh }));
      setChapterIndex(0);
      setChapterDoc(null);
      setChapterRefresh((cur) => cur + 1);
      setEbookIndex(0);
      toast(`已重新解析 ${out.chapters} 章${out.encoding ? `（${String(out.encoding).toUpperCase()} → UTF-8）` : ''}`);
      onChanged?.();
    } catch (e) {
      toast(e.message);
    } finally {
      setReparsing(false);
    }
  }

  // 检测到乱码时自动按原文件重解析一次；失败后仍保留手动按钮。
  useEffect(() => {
    if (!detail.needsReparse || !detail.hasFile || autoReparseRef.current) return;
    autoReparseRef.current = true;
    reparseBook();
  }, [detail.needsReparse, detail.hasFile]);

  async function saveBook(fields) {
    const out = await api.updateReadingBook(detail.id, fields);
    setDetail((cur) => ({ ...cur, ...out }));
    onChanged?.();
    return out;
  }

  async function saveSelect(field, value, label) {
    setSavingField(field);
    try {
      await saveBook(field === 'band' ? { band: value, groupId: '' } : { [field]: value });
      toast(`${label}已更新`);
    } catch (e) {
      toast(e.message);
    } finally {
      setSavingField('');
    }
  }

  const importedAt = detail.createdAt
    ? new Date(detail.createdAt).toLocaleString('zh-CN', { hour12: false })
    : '—';
  const typeLabel = (detail.fileType || '文本').toUpperCase();
  const isPdf = String(
    detail.fileType || detail.fileName?.match(/\.([a-z0-9]+)$/i)?.[1] || '',
  ).toLowerCase() === 'pdf';
  const hasBody = readerKind !== 'empty';

  return (
    <div className="reading-detail-shell">
      <div className="reading-detail-body">
        <aside className="rd-toc" aria-label="书籍目录">
          <div className="rd-toc-head">
            <b>目录</b>
            <span>{readerKind === 'pdf' ? '原版 PDF' : (tocItems.length ? `${tocItems.length} 章` : '暂无章节')}</span>
          </div>
          <div className="rd-toc-scroll">
            {tocItems.length ? tocItems.map((item, index) => (
              <button
                type="button"
                key={item.key}
                className={`rd-toc-item${activeKey === item.key ? ' on' : ''}`}
                onClick={() => pickToc(item)}
                title={item.label}
              >
                <span>{item.label}</span>
                <em>{index + 1}</em>
              </button>
            )) : <p className="rd-toc-empty">这本书还没有可阅读的章节。</p>}
          </div>
        </aside>

        <section className={`rd-reader${readerKind === 'ebook' ? ' ebook' : ''}`} aria-label="书籍内容">
          {detail.needsReparse ? (
            <div className="rd-reparse-tip">
              <span>{reparsing ? '检测到正文乱码，正在按原文件重新解析…' : '检测到章节正文可能是乱码，可基于原文件按正确编码重新解析。'}</span>
              <button type="button" className="btn pri mini" disabled={reparsing} onClick={reparseBook}>
                {reparsing ? '解析中…' : '重新解析正文'}
              </button>
            </div>
          ) : null}
          {readerKind === 'chapters' ? (
            <>
              <div className="rd-reader-bar">
                <button type="button" className="btn ghost mini"
                  disabled={chapterIndex <= 0 || chapterLoading}
                  onClick={() => setChapterIndex((cur) => Math.max(0, cur - 1))}>
                  <IconChevronLeft size={13} />上一章
                </button>
                <span className="rd-reader-title">
                  {chapterDoc?.title || chapterTitles[chapterIndex] || `第 ${chapterIndex + 1} 章`}
                </span>
                <span className="rd-reader-count">
                  {chapterIndex + 1} / {Math.max(1, chapterTitles.length)}
                </span>
                <button type="button" className="btn ghost mini"
                  disabled={chapterIndex >= chapterTitles.length - 1 || chapterLoading}
                  onClick={() => setChapterIndex((cur) => Math.min(chapterTitles.length - 1, cur + 1))}>
                  下一章<IconChevronRight size={13} />
                </button>
                <ReaderControls prefs={prefs} onChange={updatePrefs} />
              </div>
              {prefs.pageMode === 'paged' && !chapterError && chapterDoc ? (                <ChapterPager
                  className="rd-chapter-pager"
                  text={chapterDoc.text || ''}
                  prefs={prefs}
                  hasPrevChapter={chapterIndex > 0}
                  hasNextChapter={chapterIndex < chapterTitles.length - 1}
                  onPrevChapter={() => setChapterIndex((cur) => Math.max(0, cur - 1))}
                  onNextChapter={() => setChapterIndex((cur) => Math.min(chapterTitles.length - 1, cur + 1))}
                  footExtra={(
                    <span className="rd-pager-chapter">
                      第 {chapterIndex + 1} / {Math.max(1, chapterTitles.length)} 章
                    </span>
                  )}
                />
              ) : (
                <div className="rd-reader-scroll" ref={chapterScrollRef} style={{ background: readerTheme.bg }}>
                  {chapterLoading && !chapterDoc ? <div className="rd-reader-state">正在读取章节…</div> : null}
                  {chapterError ? <div className="rd-reader-state"><b>章节读取失败</b><p>{chapterError}</p></div> : null}
                  {!chapterError && chapterDoc ? (
                    <article className="rd-reader-text" style={textStyle}>
                      <h3>{chapterDoc.title || chapterTitles[chapterIndex]}</h3>
                      <div className="rd-reader-prose">{normalizeParagraphText(chapterDoc.text) || '这一章还没有内容。'}</div>
                      <div className="chapter-end">
                        {chapterIndex < chapterTitles.length - 1
                          ? '继续滚动或上滑进入下一章 ↓'
                          : '已经是最后一章'}
                      </div>
                    </article>
                  ) : null}
                </div>
              )}
            </>
          ) : null}

          {readerKind === 'pdf' ? (
            <iframe className="rd-reader-frame" title={`${detail.title} 原文`}
              src={api.readingFileUrl(detail.id)} />
          ) : null}

          {readerKind === 'text' ? (
            <div className="rd-reader-scroll" style={{ background: readerTheme.bg }}>
              {rawLoading ? <div className="rd-reader-state">正在读取原文…</div> : null}
              {rawError ? <div className="rd-reader-state"><b>原文读取失败</b><p>{rawError}</p></div> : null}
              {!rawLoading && !rawError ? <pre className="rd-reader-text" style={textStyle}>{rawText}</pre> : null}
            </div>
          ) : null}

          {readerKind === 'ebook' ? (
            <>
              <div className="rd-reader-bar">
                <button type="button" className="btn ghost mini"
                  disabled={ebookIndex <= 0 || ebookLoading}
                  onClick={() => openEbookChapter(ebookIndex - 1)}>
                  <IconChevronLeft size={13} />上一章
                </button>
                <span className="rd-reader-title">
                  {ebookSpine[ebookIndex] ? (ebookLabels.get(ebookSpine[ebookIndex].id) || `第 ${ebookIndex + 1} 章`) : '正在解析目录'}
                </span>
                <span className="rd-reader-count">
                  {ebookIndex + 1} / {Math.max(1, ebookSpine.length)}
                </span>
                <button type="button" className="btn ghost mini"
                  disabled={ebookIndex >= ebookSpine.length - 1 || ebookLoading}
                  onClick={() => openEbookChapter(ebookIndex + 1)}>
                  下一章<IconChevronRight size={13} />
                </button>
                <ReaderControls prefs={prefs} onChange={updatePrefs} showPageMode={Number(detail.chapterCount) > 0} />
              </div>
              {ebookLoading && !ebookHtml ? <div className="rd-reader-state">正在解析电子书…</div> : null}
              {ebookError ? <div className="rd-reader-state"><b>电子书解析失败</b><p>{ebookError}</p></div> : null}
              {!ebookError && ebookHtml ? (
                <iframe className="rd-reader-frame ebook" title="电子书原文"
                  sandbox="allow-same-origin" srcDoc={ebookHtml} ref={ebookFrameRef}
                  style={{ background: readerTheme.bg }} />
              ) : null}
            </>
          ) : null}

          {readerKind === 'empty' || readerKind === 'unsupported' ? (
            <div className="rd-reader-state">
              <b>{readerKind === 'empty' ? '这本书还没有正文' : '暂不支持内嵌阅读这种格式'}</b>
              <p>{readerKind === 'empty'
                ? '上传电子书文件后，孩子才能在书库中阅读。'
                : '已保留原文件，可以下载后阅读，或在新标签页打开阅读器。'}</p>
              <div className="action-row" style={{ justifyContent: 'center', marginTop: 8 }}>
                {detail.hasFile ? (
                  <a className="btn ghost mini" style={{ textDecoration: 'none' }}
                    href={api.readingFileUrl(detail.id)} target="_blank" rel="noopener noreferrer">
                    下载原文件
                  </a>
                ) : null}
                <button type="button" className="btn pri mini" onClick={() => onReplace?.(detail)}>
                  <IconUpload size={14} />{detail.hasFile ? '替换文件' : '上传正文'}
                </button>
              </div>
            </div>
          ) : null}
        </section>

        <aside className="rd-meta" aria-label="书籍信息">
          <div className="rd-meta-head">书籍信息</div>
          <div className="rd-meta-summary">
            {detail.band} · {typeLabel} · {isPdf && detail.hasFile ? '原版 PDF' : `${Number(detail.chapterCount) || 0} 章`}
          </div>

          <InlineEdit label="书名" value={detail.title} required maxLength={120}
            onSave={(title) => saveBook({ title })} />
          <InlineEdit label="作者" value={detail.author} maxLength={80} placeholder="选填"
            onSave={(author) => saveBook({ author })} />

          <label className="rd-meta-field">
            <span>讲法</span>
            <Select value={detail.mode} onChange={(value) => saveSelect('mode', value, '讲法')}
              options={MODE_OPTIONS} ariaLabel="讲法" disabled={savingField === 'mode'} />
          </label>
          <label className="rd-meta-field">
            <span>学段</span>
            <Select value={detail.band} onChange={(value) => saveSelect('band', value, '学段')}
              options={BAND_OPTIONS} ariaLabel="学段" disabled={savingField === 'band'} />
          </label>
          <label className="rd-meta-field">
            <span>文件夹</span>
            <Select value={detail.groupId || ''} onChange={(value) => saveSelect('groupId', value, '文件夹')}
              options={folderOptions} ariaLabel="文件夹" disabled={savingField === 'groupId'} />
          </label>

          <div className="rd-meta-row"><span>章节</span><b>{isPdf && detail.hasFile ? '原版 PDF' : `${Number(detail.chapterCount) || 0} 章`}</b></div>
          <div className="rd-meta-row"><span>格式</span><b>{typeLabel}</b></div>
          <div className="rd-meta-row"><span>文件大小</span><b>{formatFileSize(detail.fileSize)}</b></div>
          <div className="rd-meta-row"><span>状态</span><b>{detail.status === 'ready' ? '可读' : '待上传'}</b></div>
          <div className="rd-meta-row"><span>来源</span><b>{SOURCE_LABELS[detail.source] || detail.source || '上传'}</b></div>
          <div className="rd-meta-row"><span>导入时间</span><b>{importedAt}</b></div>
          {detail.hasFile ? (
            <div className="rd-meta-row column">
              <span>原文件</span>
              <a href={api.readingFileUrl(detail.id)} target="_blank" rel="noopener noreferrer"
                title={detail.fileName || detail.title}>
                {detail.fileName || `${typeLabel} 原文件`}
              </a>
            </div>
          ) : null}
        </aside>
      </div>

      <div className="reading-detail-foot">
        {hasBody ? (
          <a className="btn pri mini" style={{ textDecoration: 'none' }}
            href={`/read-book/${detail.id}`} target="_blank" rel="noopener noreferrer">
            在新标签页阅读 <IconArrowUpRight size={14} />
          </a>
        ) : null}
        <span className="spacer" />
        {detail.hasFile ? (
          <button type="button" className="btn ghost mini" disabled={reparsing} onClick={reparseBook}>
            <IconRefresh size={14} />{reparsing ? '解析中…' : '重新解析正文'}
          </button>
        ) : null}
        <button type="button" className="btn ghost mini" onClick={() => onReplace?.(detail)}>
          <IconUpload size={14} />{detail.hasFile ? '替换文件' : '上传正文'}
        </button>
        <button type="button" className="btn ghost mini danger" onClick={() => onDelete?.(detail)}>
          <IconTrash size={14} />删除
        </button>
        <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
      </div>
    </div>
  );
}
