import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, Modal, Select, useToast } from '../components.jsx';
import { IconBookOpen, IconExternal, IconPencil, IconRefresh, IconTrash } from '../icons.jsx';
import { READING_BANDS } from '../readingBands.js';
import './knowledgeMaterials.css';

const READING_BAND_OPTIONS = READING_BANDS.map((band) => ({ value: band, label: band }));
const READING_MODE_OPTIONS = ['讲述模式', '复述模式', '讨论模式', '主题模式', '思辨模式']
  .map((mode) => ({ value: mode, label: mode }));
const SPECIAL_BANDS = ['1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];
const SPECIAL_BAND_OPTIONS = SPECIAL_BANDS.map((band) => ({ value: band, label: band }));
const SPECIAL_LEVEL_OPTIONS = ['基础', '进阶', '挑战'].map((level) => ({ value: level, label: level }));

const KIND_LABEL = {
  textbook: '教材',
  standard: '课标',
  reading: '课外书',
  special: '专项',
};

function kindLabel(kind) {
  return KIND_LABEL[kind] || kind || '资料';
}

function locatorText(locator) {
  if (!locator || typeof locator !== 'object') return '';
  if (locator.page) return `第 ${locator.page} 页`;
  if (locator.chapter) return `第 ${locator.chapter} 章${locator.title ? ` · ${locator.title}` : ''}`;
  if (locator.module) return String(locator.title || locator.module);
  if (locator.ref) return String(locator.ref);
  if (locator.lessonTitle) return String(locator.lessonTitle);
  return '';
}

function when(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

function dateText(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('zh-CN');
}

const META_LABEL = {
  version: '版本',
  totalLessons: '课时数',
  author: '作者',
  band: '学段',
  category: '类别',
  level: '难度',
  count: '条数',
};

function metaText(meta) {
  if (!meta || typeof meta !== 'object') return '';
  return Object.entries(meta)
    .filter(([, value]) => value !== '' && value != null)
    .slice(0, 3)
    .map(([key, value]) => `${META_LABEL[key] || key}: ${value}`)
    .join(' · ');
}

function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fileOpenUrl(item) {
  if (item.kind === 'textbook') return api.textbookPdfUrl(item.refId);
  if (item.kind === 'reading') return api.readingFileUrl(item.refId);
  if (item.kind === 'document') return api.kbDocumentFileUrl(item.refId);
  return '';
}

const CHUNK_PREVIEW_LIMIT = 600;

/** 分块正文默认折叠，避免一章几万字把可滚动区域撑成无底洞；展开后整块随列表滚动。 */
function ChunkText({ text }) {
  const [expanded, setExpanded] = useState(false);
  const value = String(text || '');
  const long = value.length > CHUNK_PREVIEW_LIMIT;
  return (
    <div className="kb-raw-text-wrap">
      <pre className={`kb-raw-text${long && !expanded ? ' is-clamped' : ''}`}>{value}</pre>
      {long ? (
        <button type="button" className="kb-chunk-toggle" onClick={() => setExpanded((cur) => !cur)}>
          {expanded ? '收起' : `展开全文（${value.length} 字）`}
        </button>
      ) : null}
    </div>
  );
}

export default function KnowledgeMaterials({ open = false, onClose }) {
  const toast = useToast();
  const [sources, setSources] = useState([]);
  const [sourcesBusy, setSourcesBusy] = useState(false);
  const [files, setFiles] = useState([]);
  const [filesBusy, setFilesBusy] = useState(false);
  const [fileKind, setFileKind] = useState('');
  const [fileQuery, setFileQuery] = useState('');
  const [reindexingFile, setReindexingFile] = useState('');
  const [reindexingId, setReindexingId] = useState('');
  const [editor, setEditor] = useState(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [reparseTarget, setReparseTarget] = useState(null);
  const [reparseBusy, setReparseBusy] = useState(false);
  const [tab, setTab] = useState('files');
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailQuery, setDetailQuery] = useState('');
  const [rawSourceId, setRawSourceId] = useState('');
  const [rawKind, setRawKind] = useState('');
  const [rawQuery, setRawQuery] = useState('');
  const [rawParams, setRawParams] = useState({ sourceId: '', kind: '', q: '', offset: 0 });
  const [rawData, setRawData] = useState({ items: [], total: 0, offset: 0, limit: 30 });
  const [rawBusy, setRawBusy] = useState(false);

  const loadSources = useCallback(async () => {
    setSourcesBusy(true);
    try {
      const out = await api.kbSources({ limit: 500 });
      setSources(Array.isArray(out.items) ? out.items : []);
    } catch (e) {
      toast(e.message || '读取资料失败');
    } finally {
      setSourcesBusy(false);
    }
  }, [toast]);

  const loadFiles = useCallback(async () => {
    setFilesBusy(true);
    try {
      const out = await api.kbFiles();
      setFiles(Array.isArray(out.items) ? out.items : []);
    } catch (e) {
      toast(e.message || '读取原始文件失败');
    } finally {
      setFilesBusy(false);
    }
  }, [toast]);

  const refreshLibrary = useCallback(async () => {
    await Promise.all([loadSources(), loadFiles()]);
  }, [loadSources, loadFiles]);

  useEffect(() => {
    if (!open) { setDetail(null); return; }
    refreshLibrary();
  }, [open, refreshLibrary]);

  async function reindexSource(source) {
    setReindexingId(source.id);
    try {
      const out = await api.kbSourceReindex(source.id);
      toast(out.removed ? '原资料已不在资料库，已移出知识库' : `已更新索引：${out.chunks} 个块`);
      await refreshLibrary();
    } catch (e) {
      toast(e.message || '更新索引失败');
    } finally {
      setReindexingId('');
    }
  }

  async function reindexFile(item) {
    const key = `${item.kind}:${item.refId}`;
    setReindexingFile(key);
    try {
      const out = await api.kbFileReindex({ kind: item.kind, refId: item.refId });
      toast(out.removed ? '原文件已不在资料库，已移出知识库' : `已更新索引：${out.chunks} 个块`);
      await refreshLibrary();
    } catch (e) {
      toast(e.message || '更新索引失败');
    } finally {
      setReindexingFile('');
    }
  }

  async function openEditor(source) {
    if (source.kind === 'standard') {
      setEditor({ source, form: null });
      return;
    }
    if (source.kind === 'special') {
      setEditorLoading(true);
      try {
        const modules = await api.specials();
        const module = modules.find((item) => item.id === source.refId);
        if (!module) {
          toast('这份专项已经不存在，请刷新');
          await refreshLibrary();
          return;
        }
        setEditor({
          source,
          form: {
            title: module.title,
            category: module.category,
            band: module.band,
            level: module.level,
            summary: module.summary || '',
            goals: (module.goals || []).join('\n'),
            content: module.content || '',
            practice: module.practice || '',
          },
        });
      } catch (e) {
        toast(e.message || '读取专项失败');
      } finally {
        setEditorLoading(false);
      }
      return;
    }
    if (source.kind === 'reading') {
      setEditorLoading(true);
      try {
        const [books, groupsOut] = await Promise.all([
          api.readingLibrary(source.grade || ''),
          api.readingGroups(),
        ]);
        const book = books.find((item) => item.id === source.refId);
        if (!book) {
          toast('这本课外书已经不存在，请刷新');
          await refreshLibrary();
          return;
        }
        setEditor({
          source,
          groups: (groupsOut.groups || []).filter((group) => group.stage === book.band),
          form: {
            title: book.title,
            author: book.author || '',
            band: book.band,
            mode: book.mode || READING_MODE_OPTIONS[0].value,
            groupId: book.groupId || '',
          },
        });
      } catch (e) {
        toast(e.message || '读取课外书失败');
      } finally {
        setEditorLoading(false);
      }
      return;
    }
    setEditor({ source, form: { title: source.title } });
  }

  function patchForm(patch) {
    setEditor((cur) => (cur ? { ...cur, form: { ...cur.form, ...patch } } : cur));
  }

  async function saveEditor() {
    if (!editor) return;
    const { source, form } = editor;
    const title = String(form.title || '').trim();
    if (!title) { toast('名称不能为空'); return; }
    setEditorBusy(true);
    try {
      if (source.kind === 'textbook') {
        await api.renameTextbook(source.refId, title);
      } else if (source.kind === 'reading') {
        await api.updateReadingBook(source.refId, {
          title,
          author: String(form.author || '').trim(),
          band: form.band,
          mode: form.mode,
          groupId: form.groupId || '',
        });
      } else if (source.kind === 'special') {
        await api.patchSpecial(source.refId, {
          title,
          category: String(form.category || '').trim(),
          band: form.band,
          level: form.level,
          summary: String(form.summary || '').trim(),
          goals: String(form.goals || '').split('\n').map((item) => item.trim()).filter(Boolean),
          content: form.content || '',
          practice: form.practice || '',
        });
      }
    } catch (e) {
      toast(e.message || '保存失败');
      setEditorBusy(false);
      return;
    }
    let indexOk = true;
    try {
      await api.kbSourceReindex(source.id);
    } catch {
      indexOk = false;
    }
    setEditor(null);
    await refreshLibrary();
    setEditorBusy(false);
    toast(indexOk ? '已保存并更新索引' : '已保存，但索引更新失败，请点「更新索引」重试');
  }

  async function removeSource() {
    if (!deleteTarget) return;
    const source = deleteTarget;
    setDeleteBusy(true);
    try {
      if (source.kind === 'textbook') await api.deleteTextbook(source.refId);
      else if (source.kind === 'reading') await api.deleteReading(source.refId);
      else if (source.kind === 'special') await api.deleteSpecial(source.refId);
      else if (source.kind === 'document') await api.kbDeleteDocument(source.refId);
    } catch (e) {
      toast(e.message || '删除失败');
      setDeleteBusy(false);
      return;
    }
    // 资料库删除后会异步清理索引，这里再同步清一次，保证列表和检索立刻生效。
    let indexOk = true;
    const indexId = source.id || source.sourceId || '';
    try {
      if (indexId) await api.kbSourceRemove(indexId);
    } catch (e) {
      if (e.status !== 404) indexOk = false;
    }
    setDeleteTarget(null);
    await refreshLibrary();
    setDeleteBusy(false);
    if (!indexOk) {
      toast('资料已删除，但索引未清理，请点「重建索引」');
      return;
    }
    toast(source.kind === 'textbook' ? '已从教材库移除，并移出知识库' : '原文件已删除，并移出知识库');
  }

  async function reparseSource() {
    if (!reparseTarget) return;
    const source = reparseTarget;
    setReparseBusy(true);
    try {
      if (source.kind === 'textbook') {
        const out = await api.reparseTextbookToc(source.refId);
        toast(`目录已重新解析：${out.totalLessons} 课`);
      } else {
        const out = await api.reparseReadingBook(source.refId);
        toast(`正文已重新解析：${out.chapters} 章`);
      }
      setReparseTarget(null);
      setEditor(null);
      await refreshLibrary();
    } catch (e) {
      toast(e.message || '重新解析失败');
    } finally {
      setReparseBusy(false);
    }
  }

  function deleteCopy(source) {
    if (source.kind === 'textbook') {
      return {
        title: '从教材库移除',
        message: `「${source.title}」会从教材库和孩子端隐藏，课时与学习进度保留，可在「已移除教材」恢复；同时移出知识库。`,
        confirmText: '移出教材库',
        danger: false,
      };
    }
    if (source.kind === 'reading') {
      return {
        title: '永久删除课外书',
        message: `删除「${source.title}」会同时删除原文件和所有孩子的阅读进度，无法恢复，并移出知识库。`,
        confirmText: '永久删除',
        danger: true,
      };
    }
    if (source.kind === 'document') {
      return {
        title: '永久删除资料',
        message: `删除「${source.title}」会同时删除原文件并移出检索索引，无法恢复。`,
        confirmText: '永久删除',
        danger: true,
      };
    }
    return {
      title: '永久删除专项',
      message: `删除「${source.title}」会同时删除所有孩子的完成记录，无法恢复，并移出知识库。`,
      confirmText: '永久删除',
      danger: true,
    };
  }

  const kindOptions = useMemo(() => {
    const counts = new Map();
    for (const source of sources) counts.set(source.kind, (counts.get(source.kind) || 0) + 1);
    return [...counts.entries()].map(([value, count]) => ({
      value,
      count,
      label: kindLabel(value),
    }));
  }, [sources]);

  const filteredSources = useMemo(() => {
    const text = query.trim().toLowerCase();
    return sources.filter((source) => {
      if (kind && source.kind !== kind) return false;
      if (!text) return true;
      return `${source.title || ''} ${source.subject || ''} ${source.grade || ''} ${source.refId || ''}`
        .toLowerCase().includes(text);
    });
  }, [sources, kind, query]);

  const fileKindOptions = useMemo(() => {
    const counts = new Map();
    for (const file of files) counts.set(file.kind, (counts.get(file.kind) || 0) + 1);
    return [...counts.entries()].map(([value, count]) => ({
      value,
      count,
      label: kindLabel(value),
    }));
  }, [files]);

  const filteredFiles = useMemo(() => {
    const text = fileQuery.trim().toLowerCase();
    return files.filter((file) => {
      if (fileKind && file.kind !== fileKind) return false;
      if (!text) return true;
      return `${file.title || ''} ${file.fileName || ''} ${file.subject || ''} ${file.grade || ''} ${file.term || ''} ${file.edition || ''}`
        .toLowerCase().includes(text);
    });
  }, [files, fileKind, fileQuery]);

  const rawSourceChoices = useMemo(
    () => sources.filter((source) => !rawKind || source.kind === rawKind),
    [sources, rawKind],
  );

  const rawTypeOptions = useMemo(() => [
    { value: '', label: `全部类型（${sources.length}）` },
    ...kindOptions.map((item) => ({ value: item.value, label: `${item.label}（${item.count}）` })),
  ], [kindOptions, sources.length]);

  const rawSourceOptions = useMemo(() => [
    { value: '', label: `全部来源（${rawSourceChoices.length}）` },
    ...rawSourceChoices.map((source) => ({ value: source.id, label: source.title || source.refId })),
  ], [rawSourceChoices]);

  useEffect(() => {
    if (!open || tab !== 'raw') return undefined;
    let alive = true;
    setRawBusy(true);
    api.kbChunks({ ...rawParams, limit: 30 })
      .then((out) => { if (alive) setRawData(out); })
      .catch((e) => { if (alive) toast(e.message || '读取原始数据失败'); })
      .finally(() => { if (alive) setRawBusy(false); });
    return () => { alive = false; };
  }, [open, tab, rawParams, toast]);

  async function openSource(source, options = {}) {
    setDetailBusy(true);
    try {
      const out = await api.kbSource(source.id, {
        q: options.q || '',
        offset: 0,
        limit: 40,
      });
      setDetail({ ...out, q: options.q || '' });
      setDetailQuery(options.q || '');
    } catch (e) {
      toast(e.message || '读取资料原始数据失败');
    } finally {
      setDetailBusy(false);
    }
  }

  async function loadMoreDetail() {
    if (!detail || detail.chunks.length >= detail.total) return;
    setDetailBusy(true);
    try {
      const out = await api.kbSource(detail.source.id, {
        q: detail.q || '',
        offset: detail.chunks.length,
        limit: 40,
      });
      setDetail((cur) => ({ ...out, chunks: [...cur.chunks, ...out.chunks] }));
    } catch (e) {
      toast(e.message || '继续读取失败');
    } finally {
      setDetailBusy(false);
    }
  }

  async function searchDetail() {
    if (!detail) return;
    setDetailBusy(true);
    try {
      const q = detailQuery.trim();
      const out = await api.kbSource(detail.source.id, { q, offset: 0, limit: 40 });
      setDetail({ ...out, q });
    } catch (e) {
      toast(e.message || '搜索原始数据失败');
    } finally {
      setDetailBusy(false);
    }
  }

  function searchRaw() {
    setRawParams((cur) => ({ ...cur, q: rawQuery.trim(), offset: 0 }));
  }

  function chooseRawKind(value) {
    const selected = sources.find((source) => source.id === rawSourceId);
    const nextSourceId = selected && (!value || selected.kind === value) ? rawSourceId : '';
    setRawKind(value);
    setRawSourceId(nextSourceId);
    setRawParams((cur) => ({ ...cur, kind: value, sourceId: nextSourceId, offset: 0 }));
  }

  function chooseRawSource(value) {
    setRawSourceId(value);
    setRawParams((cur) => ({ ...cur, sourceId: value, offset: 0 }));
  }

  const rawPage = Math.floor(rawData.offset / (rawData.limit || 30)) + 1;
  const rawPages = Math.max(1, Math.ceil(rawData.total / (rawData.limit || 30)));
  const deleteMeta = deleteTarget ? deleteCopy(deleteTarget) : null;

  if (!open) return null;

  return (
    <>
      <Modal
        title="资料与原始数据"
        onClose={onClose}
        wide
        bodyClassName="kb-materials-body"
        sheetStyle={{ height: 'min(86vh, 820px)' }}
        bodyStyle={{
          display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden',
        }}
        footer={(
          <div className="modal-actions">
            <span className="muted" style={{ marginRight: 'auto' }}>
              {tab === 'files'
                ? `${files.length} 个原文件 · ${files.filter((item) => item.chunkCount > 0).length} 个可检索`
                : tab === 'sources'
                  ? `${sources.length} 个已索引来源`
                  : `${rawData.total} 个检索分块`}
            </span>
            <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
          </div>
        )}
      >
        <div className="kb-materials">
          <div className="kb-material-tabs">
            <button type="button" className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>原始文件</button>
            <button type="button" className={tab === 'sources' ? 'on' : ''} onClick={() => setTab('sources')}>资料索引</button>
            <button type="button" className={tab === 'raw' ? 'on' : ''} onClick={() => setTab('raw')}>检索分块</button>
          </div>

          {tab === 'files' ? (
            <>
              <div className="kb-filter-row">
                <button type="button" className={!fileKind ? 'on' : ''} onClick={() => setFileKind('')}>
                  全部<em>{files.length}</em>
                </button>
                {fileKindOptions.map((item) => (
                  <button type="button" key={item.value}
                    className={fileKind === item.value ? 'on' : ''}
                    onClick={() => setFileKind(item.value)}>
                    {item.label}<em>{item.count}</em>
                  </button>
                ))}
              </div>
              <div className="teacher-toolbar kb-material-toolbar">
                <input className="i" value={fileQuery} onChange={(event) => setFileQuery(event.target.value)}
                  placeholder="搜索文件名、标题、学科或年级" style={{ flex: 1, minWidth: 220 }} />
                <span className="muted">{filteredFiles.length} / {files.length} 个文件</span>
              </div>
              <p className="hint" style={{ margin: '0 0 8px' }}>
                这里只列出已保存的原文件。删除会同时移出检索索引，下次提问不会再引用。
              </p>
              {filesBusy ? <p className="muted">正在读取原始文件…</p> : null}
              <div className="table-wrap">
                <table className="ug-table">
                  <thead><tr><th>类型</th><th className="kb-col-title">文件 / 标题</th><th>学科 · 年级</th><th>适用年级</th><th className="num">索引块</th><th>导入时间</th><th>操作</th></tr></thead>
                  <tbody>
                    {filteredFiles.map((item) => {
                      const openUrl = fileOpenUrl(item);
                      const busy = reindexingFile === `${item.kind}:${item.refId}`;
                      return (
                        <tr key={`${item.kind}:${item.refId}`}>
                          <td><span className="pill">{kindLabel(item.kind)}</span></td>
                          <td className="kb-col-title">
                            <div className="kb-source-title" title={item.title}>{item.title}</div>
                            <div className="kb-file-name">
                              <span className="kb-file-name-text" title={item.fileName || item.title}>
                                {item.fileName || `${item.title}.${item.fileType || 'bin'}`}
                              </span>
                              <span className="kb-file-tag">
                                {`${String(item.fileType || '文件').toUpperCase()} · ${sizeText(item.fileSize)}`}
                              </span>
                            </div>
                          </td>
                          <td>{[item.subject, item.grade, item.term].filter(Boolean).join(' · ') || '—'}</td>
                          <td className="kb-muted-time">{item.audienceLabel || '全年级'}</td>
                          <td className="num">
                            {item.indexed ? item.chunkCount : <span className="muted">未索引</span>}
                          </td>
                          <td className="kb-muted-time">{dateText(item.importedAt)}</td>
                          <td>
                            <div className="kb-row-actions">
                              {openUrl ? (
                                <a className="media-act" href={openUrl} target="_blank" rel="noreferrer"
                                  title="打开原文件" aria-label="打开原文件">
                                  <IconExternal size={14} />
                                </a>
                              ) : null}
                              {item.sourceId ? (
                                <button type="button" className="media-act" title="查看检索分块" aria-label="查看检索分块"
                                  onClick={() => openSource({ id: item.sourceId, title: item.title, kind: item.kind })}>
                                  <IconBookOpen size={14} />
                                </button>
                              ) : null}
                              <button type="button" className="media-act" title={busy ? '更新中…' : '更新索引'}
                                aria-label="更新索引" disabled={busy} onClick={() => reindexFile(item)}>
                                <IconRefresh size={14} />
                              </button>
                              <button type="button" className="media-act danger" title="删除并移出知识库"
                                aria-label="删除并移出知识库"
                                onClick={() => setDeleteTarget(item)}>
                                <IconTrash size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {!filteredFiles.length && !filesBusy ? (
                      <tr><td className="ug-empty" colSpan={7}>还没有保存原文件。到「教材」或「课外阅读」导入 PDF / 电子书后会出现在这里。</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </>
          ) : tab === 'sources' ? (
            <>
              <div className="kb-filter-row">
                <button type="button" className={!kind ? 'on' : ''} onClick={() => setKind('')}>
                  全部<em>{sources.length}</em>
                </button>
                {kindOptions.map((item) => (
                  <button type="button" key={item.value}
                    className={kind === item.value ? 'on' : ''}
                    onClick={() => setKind(item.value)}>
                    {item.label}<em>{item.count}</em>
                  </button>
                ))}
              </div>
              <div className="teacher-toolbar kb-material-toolbar">
                <input className="i" value={query} onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索资料标题、学科或年级" style={{ flex: 1, minWidth: 220 }} />
                <span className="muted">{filteredSources.length} / {sources.length} 个来源</span>
              </div>
              <p className="hint" style={{ margin: '0 0 8px' }}>
                按检索来源列出教材、课标、课外书、专项和上传资料；要按原文件查看和删除，用「原始文件」。
              </p>
              {sourcesBusy ? <p className="muted">正在读取资料…</p> : null}
              <div className="table-wrap">
                <table className="ug-table">
                  <thead><tr><th>类型</th><th className="kb-col-title">标题</th><th>学科</th><th>年级/册次</th><th>适用年级</th><th className="num">块数</th><th>更新时间</th><th>操作</th></tr></thead>
                  <tbody>
                    {filteredSources.map((source) => (
                      <tr key={source.id}>
                        <td><span className="pill">{kindLabel(source.kind)}</span></td>
                        <td className="kb-col-title">
                          <div className="kb-source-title" title={source.title || source.refId}>
                            {source.title || source.refId}
                          </div>
                        </td>
                        <td>{source.subject || '—'}</td>
                        <td>{[source.grade, source.term, source.edition].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="kb-muted-time">{source.audienceLabel || '全年级'}</td>
                        <td className="num">{source.chunkCount}</td>
                        <td className="kb-muted-time">{when(source.updatedAt)}</td>
                        <td>
                          <div className="kb-row-actions">
                            <button type="button" className="media-act" title="查看原文" aria-label="查看原文"
                              onClick={() => openSource(source)}>
                              <IconBookOpen size={14} />
                            </button>
                            <button type="button" className="media-act" title={reindexingId === source.id ? '更新中…' : '更新索引'}
                              aria-label="更新索引" disabled={reindexingId === source.id}
                              onClick={() => reindexSource(source)}>
                              <IconRefresh size={14} />
                            </button>
                            {source.kind !== 'document' ? (
                              <button type="button" className="media-act" title="编辑" aria-label="编辑"
                                disabled={editorLoading} onClick={() => openEditor(source)}>
                                <IconPencil size={14} />
                              </button>
                            ) : null}
                            {source.kind !== 'standard' ? (
                              <button type="button" className="media-act danger" title="删除" aria-label="删除"
                                onClick={() => setDeleteTarget(source)}>
                                <IconTrash size={14} />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!filteredSources.length && !sourcesBusy ? (
                      <tr><td className="ug-empty" colSpan={8}>没有符合条件的资料。导入教材或课外书后点「重建索引」。</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div className="teacher-toolbar kb-material-toolbar kb-raw-toolbar">
                <input className="i" value={rawQuery} onChange={(event) => setRawQuery(event.target.value)}
                  placeholder="搜索分块原文" style={{ flex: 1, minWidth: 180 }}
                  onKeyDown={(event) => { if (event.key === 'Enter') searchRaw(); }} />
                <button type="button" className="btn pri mini" onClick={searchRaw}>查询</button>
                <Select value={rawKind} onChange={chooseRawKind} options={rawTypeOptions}
                  ariaLabel="资料类型" className="kb-type-select" />
                <Select value={rawSourceId} onChange={chooseRawSource} options={rawSourceOptions}
                  ariaLabel="资料来源" className="kb-source-select" />
                <span className="muted">共 {rawData.total} 块</span>
              </div>

              <div className="kb-raw-list">
                {rawData.items.map((chunk) => (
                  <article className="kb-raw-chunk" key={chunk.id}>
                    <div className="kb-raw-chunk-head">
                      <span className="pill">{kindLabel(chunk.sourceKind)}</span>
                      <b>{chunk.sourceTitle}</b>
                      <span className="muted">{locatorText(chunk.locator) || `块 ${chunk.seq}`}</span>
                      <button type="button" className="btn ghost mini"
                        onClick={() => openSource({ id: chunk.sourceId, kind: chunk.sourceKind, title: chunk.sourceTitle })}>
                        查看来源
                      </button>
                    </div>
                    <ChunkText text={chunk.text} />
                  </article>
                ))}
                {!rawData.items.length && !rawBusy ? <p className="muted">没有符合条件的检索分块。</p> : null}
                {rawBusy ? <p className="muted">正在读取检索分块…</p> : null}
              </div>

              <div className="kb-pager">
                <button type="button" className="btn ghost mini" disabled={rawBusy || rawPage <= 1}
                  onClick={() => setRawParams((cur) => ({ ...cur, offset: Math.max(0, cur.offset - 30) }))}>上一页</button>
                <span className="muted">第 {rawPage} / {rawPages} 页</span>
                <button type="button" className="btn ghost mini" disabled={rawBusy || rawPage >= rawPages}
                  onClick={() => setRawParams((cur) => ({ ...cur, offset: cur.offset + 30 }))}>下一页</button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {detail ? (
        <Modal
          title={`${detail.source.title || detail.source.refId} · 原始数据`}
          onClose={() => setDetail(null)}
          wide
          footer={(
            <div className="modal-actions">
              <span className="muted" style={{ marginRight: 'auto' }}>
                已加载 {detail.chunks.length} / {detail.total} 块
              </span>
              <button type="button" className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button>
            </div>
          )}
        >
          <div className="kb-source-meta">
            <span className="pill">{kindLabel(detail.source.kind)}</span>
            <span>{[detail.source.subject, detail.source.grade, detail.source.term, detail.source.edition].filter(Boolean).join(' · ') || '未标注学科年级'}</span>
            {metaText(detail.source.meta) ? <span className="muted">{metaText(detail.source.meta)}</span> : null}
            {detail.source.kind === 'textbook' ? (
              <a className="btn ghost mini" href={api.textbookPdfUrl(detail.source.refId)} target="_blank" rel="noreferrer">
                <IconExternal size={13} />打开原文件
              </a>
            ) : null}
            {detail.source.kind === 'reading' ? (
              <a className="btn ghost mini" href={api.readingFileUrl(detail.source.refId)} target="_blank" rel="noreferrer">
                <IconExternal size={13} />打开原文件
              </a>
            ) : null}
          </div>

          <div className="teacher-toolbar kb-material-toolbar">
            <input className="i" value={detailQuery} onChange={(event) => setDetailQuery(event.target.value)}
              placeholder="在这份资料里搜索原文" style={{ flex: 1, minWidth: 200 }}
              onKeyDown={(event) => { if (event.key === 'Enter') searchDetail(); }} />
            <button type="button" className="btn ghost mini" onClick={searchDetail} disabled={detailBusy}>
              <IconRefresh size={13} />搜索
            </button>
            <span className="muted">{detail.total} 块</span>
          </div>

          <div className="kb-raw-list">
            {detail.chunks.map((chunk) => (
              <article className="kb-raw-chunk" key={chunk.id}>
                <div className="kb-raw-chunk-head">
                  <span className="pill">块 {chunk.seq}</span>
                  <span className="muted">{locatorText(chunk.locator) || '未标注位置'}</span>
                </div>
                <ChunkText text={chunk.text} />
              </article>
            ))}
            {!detail.chunks.length && !detailBusy ? <p className="muted">没有匹配的原始数据。</p> : null}
            {detailBusy ? <p className="muted">正在读取…</p> : null}
          </div>
          {detail.chunks.length < detail.total ? (
            <div className="kb-pager">
              <button type="button" className="btn ghost mini" onClick={loadMoreDetail} disabled={detailBusy}>
                加载更多（剩余 {detail.total - detail.chunks.length} 块）
              </button>
            </div>
          ) : null}
        </Modal>
      ) : null}

      {editor ? (
        <Modal
          title={`${kindLabel(editor.source.kind)} · ${editor.source.kind === 'standard' ? '资料信息' : '编辑资料'}`}
          onClose={() => { if (!editorBusy) setEditor(null); }}
          wide={editor.source.kind === 'special'}
          footer={(
            <div className="modal-actions">
              {editor.source.kind === 'textbook' || editor.source.kind === 'reading' ? (
                <button type="button" className="btn ghost mini" style={{ marginRight: 'auto' }}
                  disabled={editorBusy}
                  onClick={() => setReparseTarget(editor.source)}>
                  {editor.source.kind === 'textbook' ? '重新解析目录' : '重新解析正文'}
                </button>
              ) : null}
              <button type="button" className="btn ghost mini" onClick={() => setEditor(null)} disabled={editorBusy}>
                {editor.source.kind === 'standard' ? '关闭' : '取消'}
              </button>
              {editor.source.kind !== 'standard' ? (
                <button type="button" className="btn pri mini" onClick={saveEditor} disabled={editorBusy}>
                  {editorBusy ? '保存中…' : '保存并更新索引'}
                </button>
              ) : null}
            </div>
          )}
        >
          {editor.source.kind === 'standard' ? (
            <p className="muted">「{editor.source.title}」是系统内置课标资料，不能在这里编辑或删除。</p>
          ) : editor.source.kind === 'textbook' ? (
            <>
              <label className="f"><span>教材名称</span>
                <input className="i" value={editor.form.title} maxLength={120}
                  onChange={(event) => patchForm({ title: event.target.value })} />
              </label>
              <p className="hint">正文以原 PDF 为准，这里只改名称；课时结构变了，可用「重新解析目录」按原 PDF 刷新。</p>
            </>
          ) : editor.source.kind === 'reading' ? (
            <>
              <div className="field-pair">
                <label className="f"><span>书名</span>
                  <input className="i" value={editor.form.title} maxLength={120}
                    onChange={(event) => patchForm({ title: event.target.value })} />
                </label>
                <label className="f"><span>作者</span>
                  <input className="i" value={editor.form.author} maxLength={80}
                    onChange={(event) => patchForm({ author: event.target.value })} />
                </label>
              </div>
              <div className="field-pair">
                <label className="f"><span>学段</span>
                  <Select value={editor.form.band} onChange={(value) => patchForm({ band: value, groupId: '' })}
                    options={READING_BAND_OPTIONS} ariaLabel="学段" />
                </label>
                <label className="f"><span>讲法</span>
                  <Select value={editor.form.mode} onChange={(value) => patchForm({ mode: value })}
                    options={READING_MODE_OPTIONS} ariaLabel="讲法" />
                </label>
              </div>
              <label className="f"><span>文件夹</span>
                <Select value={editor.form.groupId || ''} onChange={(value) => patchForm({ groupId: value })}
                  options={[{ value: '', label: '未分类' }, ...(editor.groups || []).map((group) => ({ value: group.id, label: group.name }))]}
                  ariaLabel="文件夹" />
              </label>
              <p className="hint">保存后立即重建这条资料的索引；换学段会退出原来的文件夹。正文变了，可用「重新解析正文」按原文件刷新。</p>
            </>
          ) : (
            <>
              <div className="field-pair">
                <label className="f"><span>专项名称</span>
                  <input className="i" value={editor.form.title} maxLength={80}
                    onChange={(event) => patchForm({ title: event.target.value })} />
                </label>
                <label className="f"><span>类别</span>
                  <input className="i" value={editor.form.category} maxLength={20}
                    onChange={(event) => patchForm({ category: event.target.value })} />
                </label>
              </div>
              <div className="field-pair">
                <label className="f"><span>适用学段</span>
                  <Select value={editor.form.band} onChange={(value) => patchForm({ band: value })}
                    options={SPECIAL_BAND_OPTIONS} ariaLabel="适用学段" />
                </label>
                <label className="f"><span>难度</span>
                  <Select value={editor.form.level} onChange={(value) => patchForm({ level: value })}
                    options={SPECIAL_LEVEL_OPTIONS} ariaLabel="难度" />
                </label>
              </div>
              <label className="f"><span>一句话简介</span>
                <input className="i" value={editor.form.summary} maxLength={300}
                  onChange={(event) => patchForm({ summary: event.target.value })} />
              </label>
              <label className="f"><span>学习目标（每行一条）</span>
                <textarea className="i" value={editor.form.goals}
                  onChange={(event) => patchForm({ goals: event.target.value })} />
              </label>
              <label className="f"><span>专项讲解</span>
                <textarea className="i special-content-input" value={editor.form.content}
                  onChange={(event) => patchForm({ content: event.target.value })} />
              </label>
              <label className="f"><span>练习任务</span>
                <textarea className="i" value={editor.form.practice}
                  onChange={(event) => patchForm({ practice: event.target.value })} />
              </label>
              <p className="hint">保存后立即重建这条专项的索引，孩子端也会看到新内容。</p>
            </>
          )}
        </Modal>
      ) : null}

      {deleteTarget && deleteMeta ? (
        <ConfirmDialog
          title={deleteMeta.title}
          message={deleteMeta.message}
          confirmText={deleteMeta.confirmText}
          danger={deleteMeta.danger}
          busy={deleteBusy}
          onCancel={() => { if (!deleteBusy) setDeleteTarget(null); }}
          onConfirm={removeSource}
        />
      ) : null}

      {reparseTarget ? (
        <ConfirmDialog
          title={reparseTarget.kind === 'textbook' ? '重新解析目录' : '重新解析正文'}
          message={reparseTarget.kind === 'textbook'
            ? `按原 PDF 重新识别「${reparseTarget.title}」的目录和课时划分。已有课时进度会按序号尽量保留，解析后索引会自动更新。`
            : `按保存的原文件重新解析「${reparseTarget.title}」的正文和分章。孩子的章节进度会收进新章节范围，解析后索引会自动更新。`}
          confirmText="开始重新解析"
          busy={reparseBusy}
          onCancel={() => { if (!reparseBusy) setReparseTarget(null); }}
          onConfirm={reparseSource}
        />
      ) : null}
    </>
  );
}
