import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { ConfirmDialog, Modal, PageHead, Select, useToast } from '../components.jsx';
import {
  IconAlert, IconArrowUpRight, IconBookOpen, IconChevronLeft, IconChevronRight, IconDetails,
  IconDownload, IconFolder, IconFolderPlus, IconFolderTree, IconGrid, IconLibrary, IconList,
  IconKey, IconPencil, IconRefresh, IconSparkles, IconTrash, IconUpload,
} from '../icons.jsx';
import { ExportPackageModal, ImportPackageModal } from './ContentPackageUI.jsx';
import ReadingBookDetail from './ReadingBookDetail.jsx';
import ReadingAccessModal from '../ReadingAccessModal.jsx';
import { readingAccessApi } from '../readingAccessApi.js';
import { READING_BANDS } from '../readingBands.js';

const BANDS = READING_BANDS;
const DEFAULT_BAND = '1-2 年级';
const MODES = ['讲述模式', '复述模式', '讨论模式', '主题模式', '思辨模式'];
const MODE_OPTIONS = MODES.map((m) => ({ value: m, label: m }));
const PAGE_SIZE = 30;
const SORT_OPTIONS = [
  { value: 'name', label: '名称' },
  { value: 'created', label: '导入时间' },
  { value: 'chapters', label: '章节数' },
  { value: 'status', label: '状态' },
];

const SOURCE_LABELS = {
  recommended: '推荐书单',
  upload: '上传',
  url: '链接',
  migrated: '旧书架迁移',
};

function modeForBand(band = '') {
  if (band.startsWith('1-2')) return '讲述模式';
  if (band.startsWith('3-4')) return '复述模式';
  if (band.startsWith('5-6')) return '讨论模式';
  if (band === '初中') return '主题模式';
  return '思辨模式';
}

function sortGroups(rows) {
  return [...rows].sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
}

function descendantIds(groups, id) {
  const children = new Map();
  for (const g of groups) {
    const parentId = g.parentId || '';
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(g);
  }
  const out = new Set();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const child of children.get(cur) || []) {
      if (out.has(child.id)) continue;
      out.add(child.id);
      stack.push(child.id);
    }
  }
  return out;
}

function UploadBookModal({ seed, onClose, onDone }) {
  const toast = useToast();
  const existing = Boolean(seed.existingId);
  const [title, setTitle] = useState(seed.title || '');
  const [author, setAuthor] = useState(seed.author || '');
  const [mode, setMode] = useState(seed.mode || modeForBand(seed.band));
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);

  async function doPreview() {
    if (!file && !url.trim()) { toast('请选择文件，或填写可访问的文件链接'); return; }
    setPreviewing(true);
    setPreview(null);
    try {
      let out;
      if (file) {
        const fd = new FormData();
        fd.append('kind', 'reading');
        fd.append('file', file);
        out = await api.previewFile(fd);
      } else {
        out = await api.previewUrl({ kind: 'reading', url: url.trim() });
      }
      setPreview(out);
      if (!title.trim()) {
        setTitle(out.filename?.replace(/\.[^.]+$/, '') || '');
      }
      const count = out.chapters?.length || 0;
      const encoding = out.encoding && !['utf-8', 'utf-8-bom'].includes(out.encoding)
        ? `，已识别 ${String(out.encoding).toUpperCase()}`
        : '';
      if (!count && String(out.format || '').toLowerCase() === 'pdf') {
        toast('没有提取到文字，保存后按原版 PDF 阅读');
      } else {
        toast(out.ebook
          ? `已识别为 ${String(out.format || '').toUpperCase()} 电子书，解析出 ${count} 章${encoding}`
          : `解析完成：${count} 章${encoding}`);
      }
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally {
      setPreviewing(false);
    }
  }

  async function commit() {
    if (!title.trim()) { toast('请填写书名'); return; }
    if (!preview) { toast('请先解析预览'); return; }
    setCommitting(true);
    try {
      const out = await api.commitImport({
        jobId: preview.jobId,
        title: title.trim(),
        author: author.trim(),
        band: seed.band,
        mode,
        groupId: seed.groupId || '',
      });
      const target = seed.groupName ? `「${seed.band} / ${seed.groupName}」` : `「${seed.band}」`;
      toast(preview.ebook
        ? `已保存到${target}：${out.title}（原版阅读 + ${out.chapters} 章文本）`
        : (out.chapters
          ? `已保存到${target}：${out.title}（${out.chapters} 章）`
          : `已保存到${target}：${out.title}（原版文件阅读）`));
      onDone(out);
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally {
      setCommitting(false);
    }
  }

  const busy = previewing || committing;

  return (
    <Modal
      title={existing ? '上传正文' : (seed.title ? `上传 ${seed.title}` : '上传课外书')}
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
          <button type="button" className="btn pri mini" onClick={doPreview} disabled={busy}>
            {previewing ? '解析中…' : '解析预览'}
          </button>
          {preview ? (
            <button type="button" className="btn ok mini" onClick={commit} disabled={busy}>
              {committing ? '保存中…' : (existing ? '保存正文' : '上传并加入书库')}
            </button>
          ) : null}
        </div>
      )}
    >
      <div className="upload-context">
        <span className="pill pen">{seed.band}</span>
        <span className="pill">{seed.groupName || '根目录'}</span>
        {existing ? <span className="pill warn">补充或替换正文</span> : null}
      </div>
      {existing ? (
        <p className="hint">这本书已在书库中。上传后会替换正文与原文件，阅读进度不会自动重置。</p>
      ) : seed.title ? (
        <p className="hint">推荐书单只包含书目信息，不包含正文。请选择你合法拥有的电子书文件，完成上传后才对孩子可读。</p>
      ) : (
        <p className="hint">选择本地电子书文件，或填写一个可访问的文件链接。解析成功并保存后才会进入当前文件夹。</p>
      )}

      <label className="f">
        <span>书名</span>
        <input
          className="i"
          value={title}
          readOnly={existing}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="留空会使用文件名"
        />
      </label>
      <label className="f">
        <span>作者</span>
        <input className="i" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="选填" />
      </label>
      <label className="f">
        <span>讲法</span>
        <Select value={mode} onChange={setMode} options={MODE_OPTIONS} ariaLabel="讲法" />
      </label>
      <label className="f">
        <span>电子书文件</span>
        <input
          className="i"
          type="file"
          accept=".pdf,.txt,.md,.markdown,.text,.log,.csv,.epub,.mobi,.azw,.azw3,.docx,.doc,.html,.htm,.xhtml,.fb2"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null);
            if (e.target.files?.[0]) setUrl('');
            setPreview(null);
          }}
        />
      </label>
      <label className="f">
        <span>或文件链接</span>
        <input
          className="i"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (e.target.value) setFile(null);
            setPreview(null);
          }}
          placeholder="https://…/book.epub"
        />
      </label>
      <p className="hint">
        支持 PDF、TXT/Markdown、EPUB、MOBI、AZW/AZW3、HTML、FB2 原文件阅读；DOCX 按章节文本导入。
        TXT 会自动识别 UTF-8 / GBK / GB18030 / UTF-16 编码。旧版 DOC 请先用 Word 另存为 DOCX。
      </p>

      {preview ? (
        <div className="upload-preview">
          <div className="upload-preview-head">
            <b>{preview.ebook
              ? `${String(preview.format || '').toUpperCase()} 原文件 · ${preview.chapters.length} 章`
              : `${preview.chapters.length} 章`}</b>
            <span className="pill ok">已解析</span>
            {preview.encoding && !['utf-8', 'utf-8-bom'].includes(preview.encoding) ? (
              <span className="pill">{String(preview.encoding).toUpperCase()} → UTF-8</span>
            ) : null}
          </div>
          <div className="muted">
            {preview.ebook
              ? '保存后可在新标签页按原版排版阅读；章节文本同时用于目录与学习卡。'
              : (preview.chapters.length
                ? `${preview.totalPages || 0} 页 · ${preview.method}`
                : '没有提取到文字，保存后按原版文件阅读')}
          </div>
          {preview.chapters.length ? (
            <div className="upload-chapters">
              {preview.chapters.slice(0, 8).map((c, i) => (
                <div className="goal" key={i}>
                  <span className="k">{i + 1}</span>
                  <span className="grow">{c.title}</span>
                  <span className="muted">{c.chars} 字</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

/** 课外书按学段公共管理；孩子在哪个学段，就自动看到该学段书库。 */
export default function ReadingLib() {
  const toast = useToast();
  const [band, setBand] = useUiState('readinglib:band', '', {
    validate: (value) => value === '' || BANDS.includes(value),
  });
  const activeBand = band || DEFAULT_BAND;
  const [selectedGroup, setSelectedGroup] = useUiState('readinglib:group', '');
  const [groups, setGroups] = useState([]);
  const [books, setBooks] = useState([]);
  const [recs, setRecs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [upload, setUpload] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [groupModal, setGroupModal] = useState(null);
  const [deleteFolder, setDeleteFolder] = useState(null);
  const [deleteMode, setDeleteMode] = useState('keep');
  const [folderBusy, setFolderBusy] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);
  const [moveBook, setMoveBook] = useState(null);
  const [moveTarget, setMoveTarget] = useState('');
  const [dragGroupId, setDragGroupId] = useState('');
  const [dragBookId, setDragBookId] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const [viewMode, setViewMode] = useUiState('readinglib:view', 'folders', {
    validate: (value) => ['folders', 'all'].includes(value),
  });
  const [layout, setLayout] = useUiState('readinglib:layout', 'details', {
    validate: (value) => ['grid', 'list', 'details'].includes(value),
  });
  const [sort, setSort] = useUiState('readinglib:sort', 'name', {
    validate: (value) => SORT_OPTIONS.some((item) => item.value === value),
  });
  const [order, setOrder] = useUiState('readinglib:order', 'asc', {
    validate: (value) => ['asc', 'desc'].includes(value),
  });
  const [page, setPage] = useUiState('readinglib:page', 1, {
    validate: (value) => Number.isInteger(value) && value >= 1,
  });
  const [recOpen, setRecOpen] = useState(false);
  const [detailBook, setDetailBook] = useState(null);
  const [accessSource, setAccessSource] = useState(null);
  const [accessSummary, setAccessSummary] = useState({ books: {}, groups: {} });

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      const [groupOut, bookOut, accessOut] = await Promise.all([
        api.readingGroups(),
        api.readingLibrary(),
        readingAccessApi.summary().catch(() => ({ books: {}, groups: {} })),
      ]);
      setGroups(groupOut?.groups || []);
      setBooks(bookOut || []);
      setAccessSummary({ books: accessOut?.books || {}, groups: accessOut?.groups || {} });
    } catch (e) {
      toast(e.message);
      setGroups([]);
      setBooks([]);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadLibrary(); }, [loadLibrary]);
  useEffect(() => {
    api.recommended(activeBand).then(setRecs).catch(() => setRecs([]));
  }, [activeBand]);

  const bandGroups = useMemo(() => (band ? groups.filter((g) => g.stage === band) : groups), [groups, band]);
  const groupMap = useMemo(() => new Map(bandGroups.map((g) => [g.id, g])), [bandGroups]);
  const bandBooks = useMemo(() => (band ? books.filter((b) => b.band === band) : books), [books, band]);
  const selected = selectedGroup ? groupMap.get(selectedGroup) : null;

  useEffect(() => {
    if (selectedGroup && !groupMap.has(selectedGroup)) setSelectedGroup('');
  }, [selectedGroup, groupMap, setSelectedGroup]);

  const childGroups = useMemo(
    () => sortGroups(bandGroups.filter((g) => (g.parentId || '') === selectedGroup)),
    [bandGroups, selectedGroup],
  );

  const pathGroups = useMemo(() => {
    const chain = [];
    let cur = selected;
    let guard = 0;
    while (cur && guard < 50) {
      chain.unshift(cur);
      cur = cur.parentId ? groupMap.get(cur.parentId) : null;
      guard += 1;
    }
    return chain;
  }, [selected, groupMap]);

  const folderCounts = useMemo(() => {
    const children = new Map();
    for (const g of bandGroups) {
      const parentId = g.parentId || '';
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(g);
    }
    const direct = new Map();
    for (const b of bandBooks) {
      const gid = b.groupId || '';
      if (gid) direct.set(gid, (direct.get(gid) || 0) + 1);
    }
    const counts = new Map();
    const visiting = new Set();
    const visit = (id) => {
      if (counts.has(id)) return counts.get(id);
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let n = direct.get(id) || 0;
      for (const child of children.get(id) || []) n += visit(child.id);
      visiting.delete(id);
      counts.set(id, n);
      return n;
    };
    for (const g of bandGroups) visit(g.id);
    return counts;
  }, [bandGroups, bandBooks]);

  const folderBooks = useMemo(
    () => bandBooks.filter((b) => (b.groupId || '') === selectedGroup),
    [bandBooks, selectedGroup],
  );

  const visibleChildGroups = viewMode === 'all' ? [] : childGroups;
  const sourceBooks = viewMode === 'all' ? bandBooks : folderBooks;
  const sortedBooks = useMemo(() => {
    const rank = (b) => {
      if (sort === 'created') return String(b.createdAt || '');
      if (sort === 'chapters') return Number(b.chapterCount ?? b.total ?? 0);
      if (sort === 'status') return String(b.status || '');
      return String(b.title || '');
    };
    const rows = [...sourceBooks].sort((a, b) => {
      const left = rank(a);
      const right = rank(b);
      const cmp = typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), 'zh-CN');
      return order === 'desc' ? -cmp : cmp;
    });
    return rows;
  }, [sourceBooks, sort, order]);
  const pageCount = Math.max(1, Math.ceil(sortedBooks.length / PAGE_SIZE));
  const pagedBooks = useMemo(
    () => sortedBooks.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [sortedBooks, page],
  );

  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount, setPage]);

  useEffect(() => {
    setPage(1);
  }, [band, selectedGroup, viewMode, sort, order, setPage]);

  const folderOptions = useMemo(() => {
    const opts = [{ value: '', label: '根目录' }];
    const childrenOf = (parentId) => sortGroups(bandGroups.filter((g) => (g.parentId || '') === parentId));
    const walk = (parentId, depth) => {
      for (const g of childrenOf(parentId)) {
        opts.push({ value: g.id, label: `${'　'.repeat(depth)}${g.name}` });
        walk(g.id, depth + 1);
      }
    };
    walk('', 0);
    return opts;
  }, [bandGroups]);

  const counts = Object.fromEntries(BANDS.map((b) => [b, books.filter((x) => x.band === b).length]));

  useEffect(() => {
    if (!contextMenu) return undefined;
    const close = () => setContextMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  function pickBand(next) {
    setBand(next);
    setSelectedGroup('');
    setViewMode('folders');
  }

  function openFolder(id) {
    setViewMode('folders');
    setSelectedGroup(id || '');
  }

  function showAllFiles() {
    setViewMode('all');
    setSelectedGroup('');
  }

  function showFolders() {
    setViewMode('folders');
  }

  function goBack() {
    if (viewMode === 'all') { showFolders(); return; }
    if (selected) setSelectedGroup(selected.parentId || '');
  }

  function openUpload(seed = {}) {
    const groupId = seed.groupId !== undefined ? seed.groupId : selectedGroup;
    const groupName = seed.groupName !== undefined
      ? seed.groupName
      : (groupMap.get(groupId)?.name || '');
    setUpload({ ...seed, band: seed.band || band || DEFAULT_BAND, groupId, groupName });
  }

  async function removeBook() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteReading(deleteTarget.id);
      setDeleteTarget(null);
      toast('已从书库删除');
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    } finally {
      setDeleting(false);
    }
  }

  async function saveGroup() {
    if (!groupModal) return;
    if (!groupModal.name.trim()) { toast('请填写文件夹名称'); return; }
    setFolderBusy(true);
    try {
      if (groupModal.mode === 'create') {
        await api.createReadingGroup({
          name: groupModal.name.trim(),
          band: band || DEFAULT_BAND,
          parentId: groupModal.parentId || '',
        });
        toast('文件夹已创建');
      } else {
        await api.patchReadingGroup(groupModal.id, { name: groupModal.name.trim() });
        toast('文件夹已重命名');
      }
      setGroupModal(null);
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    } finally {
      setFolderBusy(false);
    }
  }

  function openDeleteFolder(folder) {
    const ids = descendantIds(bandGroups, folder.id);
    ids.add(folder.id);
    const books = bandBooks.filter((b) => ids.has(b.groupId || '')).length;
    setDeleteMode('keep');
    setDeleteFolder({ ...folder, subfolders: ids.size - 1, books });
  }

  async function removeFolder() {
    if (!deleteFolder) return;
    const target = deleteFolder;
    const ids = descendantIds(bandGroups, target.id);
    ids.add(target.id);
    setFolderBusy(true);
    try {
      await api.deleteReadingGroup(target.id, deleteMode);
      if (ids.has(selectedGroup)) setSelectedGroup(target.parentId || '');
      toast(deleteMode === 'purge'
        ? `文件夹已删除，同时删除 ${target.books} 本书`
        : '文件夹已删除，内容已移到上一级');
      setDeleteFolder(null);
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    } finally {
      setFolderBusy(false);
    }
  }

  async function moveGroup(id, parentId) {
    if (!id || id === parentId) return;
    if (parentId && descendantIds(bandGroups, id).has(parentId)) {
      toast('不能移动到自身或其子文件夹');
      return;
    }
    try {
      await api.patchReadingGroup(id, { parentId: parentId || '' });
      toast('文件夹已移动');
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    }
  }

  async function moveBookTo(id, groupId) {
    try {
      await api.moveReadingBook(id, groupId || '');
      toast('书籍已移动');
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    }
  }

  function onDropTo(e, targetId) {
    e.preventDefault();
    e.stopPropagation();
    const gid = e.dataTransfer.getData('application/x-et-reading-group') || dragGroupId;
    const bid = e.dataTransfer.getData('application/x-et-reading-book') || dragBookId;
    setDragGroupId('');
    setDragBookId('');
    setDropTarget('');
    if (gid) moveGroup(gid, targetId);
    else if (bid) moveBookTo(bid, targetId);
  }

  function onDragOverTarget(e, targetId) {
    if (!dragGroupId && !dragBookId) return;
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(targetId);
  }

  function openContextMenu(e, target) {
    e.preventDefault();
    e.stopPropagation();
    const kind = target?.kind === 'folder' ? 'folder' : (target?.kind === 'book' ? 'book' : 'blank');
    const menuHeight = kind === 'blank' ? 130 : 230;
    setContextMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 240)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight)),
      kind,
      folder: target?.folder || null,
      book: target?.book || null,
    });
  }

  function openMove(book) {
    setMoveBook(book);
    setMoveTarget(book.groupId || '');
    setContextMenu(null);
  }

  async function confirmMove() {
    if (!moveBook) return;
    setFolderBusy(true);
    try {
      await api.moveReadingBook(moveBook.id, moveTarget);
      setMoveBook(null);
      toast('书籍已移动');
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    } finally {
      setFolderBusy(false);
    }
  }

  const folderTile = (g) => (
    <div key={g.id}
      className={`media-tile folder${dropTarget === g.id ? ' drop' : ''}`}
      role="button" tabIndex={0} draggable
      onDragStart={(e) => {
        setDragGroupId(g.id);
        e.dataTransfer.setData('application/x-et-reading-group', g.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { setDragGroupId(''); setDropTarget(''); }}
      onDragOver={(e) => onDragOverTarget(e, g.id)}
      onDragLeave={() => setDropTarget((cur) => (cur === g.id ? '' : cur))}
      onDrop={(e) => onDropTo(e, g.id)}
      onContextMenu={(e) => openContextMenu(e, { kind: 'folder', folder: g })}
      onClick={() => openFolder(g.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFolder(g.id); } }}>
      <span className="media-tile-thumb folder"><IconFolderTree size={40} /></span>
      <span className="media-tile-copy">
        <b title={g.name}>{g.name}</b>
        <small>{folderCounts.get(g.id) || 0} 本书</small>
      </span>
      {accessBadge(groupAccess(g), 'media-tile-badge')}
      <span className="media-tile-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="media-act" title="新建子文件夹"
          onClick={() => setGroupModal({ mode: 'create', name: '', parentId: g.id })}><IconFolderPlus size={13} /></button>
        <button type="button" className="media-act" title={accessTitle(groupAccess(g)) || '授权'}
          onClick={() => setAccessSource({ type: 'group', id: g.id, name: g.name })}><IconKey size={13} /></button>
        <button type="button" className="media-act" title="重命名"
          onClick={() => setGroupModal({ mode: 'edit', id: g.id, name: g.name, parentId: g.parentId })}><IconPencil size={13} /></button>
        <button type="button" className="media-act danger" title="删除文件夹"
          onClick={() => openDeleteFolder(g)}><IconTrash size={13} /></button>
      </span>
    </div>
  );

  const bookSeed = (b) => ({
    title: b.title,
    author: b.author,
    mode: b.mode,
    existingId: b.id,
    band: b.band,
    groupId: b.groupId || '',
    groupName: groupMap.get(b.groupId)?.name || '',
  });

  function openBook(b) {
    setDetailBook(b);
  }

  const bookAccess = (book) => accessSummary.books?.[book.id] || null;
  const groupAccess = (group) => accessSummary.groups?.[group.id] || null;
  const accessTitle = (info) => {
    if (!info) return '';
    if (info.restricted) {
      return `${info.inherited ? `继承自「${info.sourceName || '上级'}」：` : ''}仅 ${info.count} 个孩子/班级可见`;
    }
    if (info.explicit && info.defaultOpen) return '单独设置为按学段默认可见';
    return '未限制：按学段默认可见';
  };
  const accessBadge = (info, className = '') => (info?.restricted ? (
    <span className={`media-grant-badge ${className}`.trim()} title={accessTitle(info)}>
      <IconKey size={10} />{info.count}
    </span>
  ) : null);

  const bookActions = (b) => (
    <>
      {b.hasFile ? (
        <button type="button" className="media-act" title="阅读原文"
          onClick={(e) => { e.stopPropagation(); window.open(`/read-book/${b.id}`, '_blank', 'noopener'); }}>
          <IconArrowUpRight size={14} />
        </button>
      ) : null}
      <button type="button" className="media-act" title={b.status === 'ready' ? '替换文件' : '上传正文'}
        onClick={(e) => { e.stopPropagation(); openUpload(bookSeed(b)); }}>
        <IconUpload size={14} />
      </button>
      <button type="button" className="media-act" title={accessTitle(bookAccess(b)) || '授权'}
        onClick={(e) => { e.stopPropagation(); setAccessSource({ type: 'book', id: b.id, name: b.title }); }}>
        <IconKey size={14} />
      </button>
      <button type="button" className="media-act" title="移动到文件夹"
        onClick={(e) => { e.stopPropagation(); openMove(b); }}>
        <IconFolderTree size={14} />
      </button>
      <button type="button" className="media-act danger" title="删除"
        onClick={(e) => { e.stopPropagation(); setDeleteTarget(b); }}>
        <IconTrash size={14} />
      </button>
    </>
  );

  const bookTile = (b) => (
    <div key={b.id} className="media-tile" role="button" tabIndex={0} draggable
      onDragStart={(e) => {
        setDragBookId(b.id);
        e.dataTransfer.setData('application/x-et-reading-book', b.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { setDragBookId(''); setDropTarget(''); }}
      onContextMenu={(e) => openContextMenu(e, { kind: 'book', book: b })}
      onClick={() => openBook(b)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBook(b); } }}>
      <span className="media-tile-thumb"><IconBookOpen size={38} /></span>
      <span className="media-tile-copy">
        <b title={b.title}>{b.title}</b>
        <small>{b.author || '未署作者'} · {(b.fileType || '文本').toUpperCase()} · {b.chapterCount ? `${b.chapterCount} 章` : (b.hasFile ? '原文' : '待上传')}</small>
      </span>
      {accessBadge(bookAccess(b), 'media-tile-badge')}
      <span className={`media-tile-badge pill ${b.status === 'ready' ? 'ok' : 'warn'}`}>{b.status === 'ready' ? '可读' : '待上传'}</span>
      <span className="media-tile-actions" onClick={(e) => e.stopPropagation()}>{bookActions(b)}</span>
    </div>
  );

  const bookRow = (b) => (
    <div key={b.id} className={`finder-file${layout === 'list' ? ' compact' : ''}`}
      role="button" tabIndex={0} draggable
      onDragStart={(e) => {
        setDragBookId(b.id);
        e.dataTransfer.setData('application/x-et-reading-book', b.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { setDragBookId(''); setDropTarget(''); }}
      onContextMenu={(e) => openContextMenu(e, { kind: 'book', book: b })}
      onClick={() => openBook(b)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBook(b); } }}>
      <span className="media-cover finder-cover"><IconBookOpen size={17} /></span>
      <span className="finder-file-copy">
        <b title={b.title}>{b.title}</b>
        <small>{b.author || '未署作者'} · {b.band} · {b.status === 'ready' ? '可读' : '待上传'}</small>
        {accessBadge(bookAccess(b))}
      </span>
      <span className="finder-cell">{(b.fileType || '文本').toUpperCase()}</span>
      <span className="finder-cell">{b.mode}</span>
      <span className="finder-cell">{b.chapterCount ? `${b.chapterCount} 章` : (b.hasFile ? '原文' : '待上传')}</span>
      <span className="finder-actions" onClick={(e) => e.stopPropagation()}>{bookActions(b)}</span>
    </div>
  );

  const folderRow = (g) => (
    <div key={g.id} className={`finder-folder${dropTarget === g.id ? ' drop' : ''}`}
      role="button" tabIndex={0} draggable
      onDragStart={(e) => {
        setDragGroupId(g.id);
        e.dataTransfer.setData('application/x-et-reading-group', g.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { setDragGroupId(''); setDropTarget(''); }}
      onDragOver={(e) => onDragOverTarget(e, g.id)}
      onDragLeave={() => setDropTarget((cur) => (cur === g.id ? '' : cur))}
      onDrop={(e) => onDropTo(e, g.id)}
      onContextMenu={(e) => openContextMenu(e, { kind: 'folder', folder: g })}
      onClick={() => openFolder(g.id)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFolder(g.id); } }}>
      <span className="finder-folder-icon"><IconFolderTree size={21} /></span>
      <span className="finder-folder-copy"><b>{g.name}</b><small>{folderCounts.get(g.id) || 0} 本书 · {g.stage || '通用'}</small>{accessBadge(groupAccess(g))}</span>
      <span className="finder-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="media-act" title="新建子文件夹"
          onClick={() => setGroupModal({ mode: 'create', name: '', parentId: g.id })}><IconFolderPlus size={14} /></button>
        <button type="button" className="media-act" title={accessTitle(groupAccess(g)) || '授权'}
          onClick={() => setAccessSource({ type: 'group', id: g.id, name: g.name })}><IconKey size={14} /></button>
        <button type="button" className="media-act" title="重命名"
          onClick={() => setGroupModal({ mode: 'edit', id: g.id, name: g.name, parentId: g.parentId })}><IconPencil size={14} /></button>
        <button type="button" className="media-act danger" title="删除文件夹"
          onClick={() => openDeleteFolder(g)}><IconTrash size={14} /></button>
      </span>
      <IconChevronRight size={15} className="finder-folder-go" />
    </div>
  );

  return (
    <>
      <div className="media-page" onContextMenu={(e) => openContextMenu(e, null)}>
      <PageHead icon={IconLibrary} title="课外书库"
        desc="像文件管理器一样浏览：文件夹在前、文件在后，单击文件夹进入；所有文件可排序并分页。"
      >
        <button type="button" className="iconbtn" title="刷新" aria-label="刷新" onClick={loadLibrary} disabled={loading}>
          <IconRefresh size={15} />
        </button>
        <button type="button" className="btn ghost mini" onClick={() => setRecOpen(true)}>
          <IconSparkles size={14} />推荐书单
        </button>
        <button type="button" className="btn ghost mini"
          onClick={() => setGroupModal({ mode: 'create', name: '', parentId: selectedGroup })}>
          <IconFolderPlus size={14} />新建文件夹
        </button>
        <button type="button" className="btn ghost mini" onClick={() => openUpload({})}>
          <IconUpload size={14} />上传文件
        </button>
        <button type="button" className="btn ghost mini" onClick={() => setExportOpen(true)}>
          <IconDownload size={14} />导出
        </button>
        <button type="button" className="btn ghost mini" onClick={() => setImportOpen(true)}>
          <IconUpload size={14} />批量导入
        </button>
      </PageHead>

      <div className="media-stagebar">
        <span className="media-stage-label">学段</span>
        <div className="chips">
          <button className={!band ? 'on' : ''} onClick={() => pickBand('')}>全部</button>
          {BANDS.map((b) => (
            <button key={b} className={band === b ? 'on' : ''} onClick={() => pickBand(b)}>
              {b} <span className="muted">({counts[b] || 0})</span>
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className="muted" style={{ fontSize: '.66rem' }}>自动匹配：{band || '全部学段'}</span>
      </div>

      <section className="card media-browser">
        <div className="media-toolbar">
          <button type="button" className="iconbtn media-back" title="返回" aria-label="返回"
            onClick={goBack} disabled={viewMode === 'folders' && !selectedGroup}>
            <IconChevronLeft size={16} />
          </button>
          <nav className="media-crumbs" aria-label="当前位置">
            <button type="button"
              className={`media-crumb${!selectedGroup && viewMode === 'folders' ? ' current' : ''}${dropTarget === '__root' ? ' drop' : ''}`}
              onClick={() => openFolder('')}
              onDragOver={(e) => onDragOverTarget(e, '__root')}
              onDragLeave={() => setDropTarget((cur) => (cur === '__root' ? '' : cur))}
              onDrop={(e) => onDropTo(e, '')}>
              <IconFolderTree size={14} />{band || '全部学段'} 全部
            </button>
            {viewMode === 'all' ? (
              <>
                <IconChevronRight size={12} className="media-crumb-sep" />
                <span className="media-crumb current">所有文件</span>
              </>
            ) : pathGroups.map((g) => (
              <React.Fragment key={g.id}>
                <IconChevronRight size={12} className="media-crumb-sep" />
                <button type="button"
                  className={`media-crumb${selectedGroup === g.id ? ' current' : ''}${dropTarget === g.id ? ' drop' : ''}`}
                  onClick={() => openFolder(g.id)}
                  onDragOver={(e) => onDragOverTarget(e, g.id)}
                  onDragLeave={() => setDropTarget((cur) => (cur === g.id ? '' : cur))}
                  onDrop={(e) => onDropTo(e, g.id)}>
                  {g.name}
                </button>
              </React.Fragment>
            ))}
          </nav>
          <span className="pill media-count-pill">
            {loading ? '正在读取…' : (viewMode === 'all'
              ? `${sortedBooks.length} 本书`
              : `${visibleChildGroups.length} 个文件夹 · ${sortedBooks.length} 本书`)}
          </span>
          <span className="spacer" />
          <span className="media-toolbar-break" />
          <div className="media-seg" role="group" aria-label="视图">
            <button type="button" className={viewMode === 'folders' ? 'on' : ''} onClick={showFolders}>文件夹</button>
            <button type="button" className={viewMode === 'all' ? 'on' : ''} onClick={showAllFiles}>所有文件</button>
          </div>
          <div className="media-sort">
            <Select value={sort} onChange={(v) => { setSort(v); setPage(1); }}
              options={SORT_OPTIONS} ariaLabel="排序方式" menuWidth={150} />
            <button type="button" className="btn ghost mini media-order"
              title={order === 'asc' ? '当前升序，点击切换降序' : '当前降序，点击切换升序'}
              onClick={() => { setOrder((v) => (v === 'asc' ? 'desc' : 'asc')); setPage(1); }}>
              {order === 'asc' ? '升序 ↑' : '降序 ↓'}
            </button>
          </div>
          <div className="media-view-switch" role="group" aria-label="显示方式">
            <button type="button" className={layout === 'grid' ? 'on' : ''} title="图标"
              aria-label="图标视图" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>
              <IconGrid size={14} /><span>图标</span>
            </button>
            <button type="button" className={layout === 'list' ? 'on' : ''} title="列表"
              aria-label="列表视图" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>
              <IconList size={14} /><span>列表</span>
            </button>
            <button type="button" className={layout === 'details' ? 'on' : ''} title="详细信息"
              aria-label="详细信息视图" aria-pressed={layout === 'details'} onClick={() => setLayout('details')}>
              <IconDetails size={14} /><span>详情</span>
            </button>
          </div>
        </div>

        <div className="media-browser-body">
          {layout === 'grid' && (visibleChildGroups.length || pagedBooks.length) ? (
            <div className="media-tile-wrap">
              <div className="media-tile-grid">
                {visibleChildGroups.map((g) => folderTile(g))}
                {pagedBooks.map((b) => bookTile(b))}
              </div>
              {loading ? <span className="media-tile-loading">正在读取…</span> : null}
            </div>
          ) : null}

          {layout === 'details' && (visibleChildGroups.length || pagedBooks.length) ? (
            <div className="finder-file-head" aria-hidden="true">
              <span /><span>书名</span><span>格式</span><span>讲法</span><span>章节</span><span>操作</span>
            </div>
          ) : null}

          {layout !== 'grid' && visibleChildGroups.length ? visibleChildGroups.map((g) => folderRow(g)) : null}
          {layout !== 'grid' && pagedBooks.length ? pagedBooks.map((b) => bookRow(b)) : null}

          {!visibleChildGroups.length && !pagedBooks.length && !loading ? (
            <div className="media-empty">
              <span className="empty-icon"><IconBookOpen size={22} /></span>
              <b>{viewMode === 'all' ? '这个学段还没有书' : (selectedGroup ? '这个文件夹是空的' : '还没有课外书或文件夹')}</b>
              <p className="muted">可以新建文件夹、上传电子书，或从推荐书单上传你已拥有的书。</p>
              <div className="action-row" style={{ justifyContent: 'center', marginTop: 12 }}>
                <button type="button" className="btn ghost mini" onClick={() => setRecOpen(true)}>
                  <IconSparkles size={14} />推荐书单
                </button>
                {viewMode === 'folders' ? (
                  <button type="button" className="btn ghost mini"
                    onClick={() => setGroupModal({ mode: 'create', name: '', parentId: selectedGroup })}>
                    <IconFolderPlus size={14} />新建文件夹
                  </button>
                ) : null}
                <button type="button" className="btn pri mini" onClick={() => openUpload({})}>
                  <IconUpload size={14} />上传文件
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="media-pager">
          <span className="muted">共 {sortedBooks.length} 本书</span>
          {pageCount > 1 ? (
            <>
              <span className="spacer" />
              <button type="button" className="btn ghost mini" disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <IconChevronLeft size={13} />上一页
              </button>
              <span className="media-page-num">第 {page} / {pageCount} 页</span>
              <button type="button" className="btn ghost mini" disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}>
                下一页<IconChevronRight size={13} />
              </button>
            </>
          ) : null}
        </div>
      </section>
      </div>

      {contextMenu ? (
        <div className="media-context-menu" role="menu"
          aria-label={contextMenu.kind === 'folder' ? '文件夹操作' : (contextMenu.kind === 'book' ? '书籍操作' : '当前文件夹操作')}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          <div className="media-context-head">
            <IconFolder size={13} />
            <span>{contextMenu.kind === 'folder'
              ? contextMenu.folder?.name
              : (contextMenu.kind === 'book' ? contextMenu.book?.title : (groupMap.get(selectedGroup)?.name || `${band || '全部学段'} 全部`))}</span>
          </div>
          {contextMenu.kind === 'folder' ? (
            <>
              <button type="button" role="menuitem" onClick={() => { const id = contextMenu.folder.id; setContextMenu(null); openFolder(id); }}>
                打开文件夹
              </button>
              <button type="button" role="menuitem"
                onClick={() => { const id = contextMenu.folder.id; setGroupModal({ mode: 'create', name: '', parentId: id }); setContextMenu(null); }}>
                <IconFolderPlus size={15} />新建子文件夹
              </button>
              <button type="button" role="menuitem"
                onClick={() => { setGroupModal({ mode: 'edit', id: contextMenu.folder.id, name: contextMenu.folder.name, parentId: contextMenu.folder.parentId }); setContextMenu(null); }}>
                <IconPencil size={15} />重命名
              </button>
              <button type="button" role="menuitem" className="danger"
                onClick={() => { const folder = contextMenu.folder; setContextMenu(null); openDeleteFolder(folder); }}>
                <IconTrash size={15} />删除文件夹
              </button>
            </>
          ) : contextMenu.kind === 'book' ? (
            <>
              <button type="button" role="menuitem"
                onClick={() => { const b = contextMenu.book; setContextMenu(null); setDetailBook(b); }}>
                <IconDetails size={15} />查看详情
              </button>
              {contextMenu.book?.hasFile ? (
                <button type="button" role="menuitem"
                  onClick={() => { window.open(`/read-book/${contextMenu.book.id}`, '_blank', 'noopener'); setContextMenu(null); }}>
                  <IconArrowUpRight size={15} />阅读原文
                </button>
              ) : null}
              <button type="button" role="menuitem"
                onClick={() => {
                  const b = contextMenu.book;
                  setContextMenu(null);
                  openUpload({
                    title: b.title, author: b.author, mode: b.mode, existingId: b.id,
                    groupId: b.groupId || '', groupName: groupMap.get(b.groupId)?.name || '',
                  });
                }}>
                <IconUpload size={15} />{contextMenu.book?.status === 'ready' ? '替换文件' : '上传正文'}
              </button>
              <button type="button" role="menuitem" onClick={() => openMove(contextMenu.book)}>
                <IconFolderTree size={15} />移动到文件夹
              </button>
              <button type="button" role="menuitem" className="danger"
                onClick={() => { const b = contextMenu.book; setContextMenu(null); setDeleteTarget(b); }}>
                <IconTrash size={15} />删除书籍
              </button>
            </>
          ) : (
            <>
              <button type="button" role="menuitem"
                onClick={() => { setGroupModal({ mode: 'create', name: '', parentId: selectedGroup }); setContextMenu(null); }}>
                <IconFolderPlus size={15} />新建文件夹
              </button>
              <button type="button" role="menuitem"
                onClick={() => { setContextMenu(null); openUpload({}); }}>
                <IconUpload size={15} />上传课外书
              </button>
            </>
          )}
        </div>
      ) : null}

      {groupModal ? (
        <Modal title={groupModal.mode === 'create' ? '新建文件夹' : '重命名文件夹'}
          onClose={() => { if (!folderBusy) setGroupModal(null); }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={folderBusy} onClick={() => setGroupModal(null)}>取消</button>
              <button type="button" className="btn pri mini" disabled={folderBusy} onClick={saveGroup}>
                {folderBusy ? '保存中…' : '保存'}
              </button>
            </div>
          )}>
          <label className="f"><span>文件夹名称</span>
            <input className="i" value={groupModal.name} maxLength={60} autoFocus
              onChange={(e) => setGroupModal({ ...groupModal, name: e.target.value })}
              placeholder={groupModal.mode === 'create' ? '例如：童话、科普、绘本' : ''} />
          </label>
          {groupModal.mode === 'create' ? (
            <p className="hint">
              将创建在：{groupModal.parentId ? (groupMap.get(groupModal.parentId)?.name || '当前文件夹') : `${band || '全部学段'} 全部`} 下。
              文件夹可以无限嵌套，也可以把文件夹或书籍直接拖进另一个文件夹。
            </p>
          ) : <p className="hint">重命名不会影响其中的文件夹和书籍。</p>}
        </Modal>
      ) : null}

      {deleteFolder ? (
        <Modal title="删除文件夹"
          onClose={() => { if (!folderBusy) setDeleteFolder(null); }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={folderBusy}
                onClick={() => setDeleteFolder(null)}>取消</button>
              <button type="button" className={`btn ${deleteMode === 'purge' ? 'danger' : 'pri'} mini`}
                disabled={folderBusy} onClick={removeFolder}>
                {folderBusy ? '处理中…' : (deleteMode === 'purge' ? '删除全部内容' : '仅删除文件夹')}
              </button>
            </div>
          )}>
          <p className="media-delete-lead">
            「<b>{deleteFolder.name}</b>」中有 <b>{deleteFolder.subfolders}</b> 个子文件夹、<b>{deleteFolder.books}</b> 本书。请选择处理方式：
          </p>
          <div className="media-delete-options" role="radiogroup" aria-label="文件夹删除方式">
            <label className={`media-delete-option${deleteMode === 'keep' ? ' on' : ''}`}>
              <input type="radio" name="reading-delete-mode" value="keep"
                checked={deleteMode === 'keep'} onChange={() => setDeleteMode('keep')} />
              <span className="media-delete-option-icon"><IconFolder size={16} /></span>
              <span className="media-delete-option-copy">
                <b>保留里面的内容</b>
                <span>{deleteFolder.parentId
                  ? `子文件夹和书会移到上一级「${groupMap.get(deleteFolder.parentId)?.name || '上一级'}」，不会删除任何内容。`
                  : '子文件夹和书会留在根目录，不会删除任何内容。'}</span>
              </span>
            </label>
            <label className={`media-delete-option danger${deleteMode === 'purge' ? ' on' : ''}`}>
              <input type="radio" name="reading-delete-mode" value="purge"
                checked={deleteMode === 'purge'} onChange={() => setDeleteMode('purge')} />
              <span className="media-delete-option-icon"><IconTrash size={16} /></span>
              <span className="media-delete-option-copy">
                <b>删除文件夹及全部内容</b>
                <span>{deleteFolder.books || deleteFolder.subfolders
                  ? `连同 ${deleteFolder.subfolders} 个子文件夹和 ${deleteFolder.books} 本书一起永久删除，孩子的阅读进度也会删除。`
                  : '这个文件夹目前是空的，删除后无法恢复。'}</span>
              </span>
            </label>
          </div>
          {deleteMode === 'purge' && (deleteFolder.books || deleteFolder.subfolders) ? (
            <p className="media-delete-warning">
              <IconAlert size={14} />会先删除所有子文件夹和书籍，再删除当前文件夹，请确认不再需要这些内容。
            </p>
          ) : null}
        </Modal>
      ) : null}

      {moveBook ? (
        <Modal title="移动到文件夹"
          onClose={() => { if (!folderBusy) setMoveBook(null); }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={folderBusy} onClick={() => setMoveBook(null)}>取消</button>
              <button type="button" className="btn pri mini" disabled={folderBusy} onClick={confirmMove}>
                {folderBusy ? '移动中…' : '移动'}
              </button>
            </div>
          )}>
          <p className="hint" style={{ marginTop: 0 }}>
            把「<b>{moveBook.title}</b>」移到：
          </p>
          <Select value={moveTarget} onChange={setMoveTarget} options={folderOptions} ariaLabel="目标文件夹" />
        </Modal>
      ) : null}

      {recOpen ? (
        <Modal title={`${activeBand} 推荐书单`} wide onClose={() => setRecOpen(false)}
          footer={<div className="modal-actions"><button type="button" className="btn ghost mini" onClick={() => setRecOpen(false)}>关闭</button></div>}>
          <p className="hint" style={{ marginTop: 0 }}>
            书单只有书目与阅读建议，不包含正文。选择「上传并加入」，上传你合法拥有的电子书文件后才可阅读。
          </p>
          <div className="rec-list">
            {recs.map((r) => {
              const existing = books.find((b) => b.title === r.title && b.band === r.band);
              const ready = existing?.status === 'ready';
              return (
                <div className="rec-row" key={r.id}>
                  <div className="rec-main">
                    <div className="rec-title">
                      <b>{r.title}</b>
                      <span className="rec-author">{r.author}</span>
                      <span className="pill">{r.category}</span>
                    </div>
                    <p className="rec-note">{r.note}</p>
                  </div>
                  <button
                    className={`btn ${ready ? 'ghost' : 'pri'} mini`}
                    disabled={ready}
                    onClick={() => {
                      setRecOpen(false);
                      openUpload({
                        title: r.title,
                        author: r.author,
                        mode: existing?.mode || modeForBand(r.band),
                        existingId: existing?.id,
                        band: r.band,
                        groupId: existing?.groupId || '',
                        groupName: existing?.groupId ? (groupMap.get(existing.groupId)?.name || '') : '',
                      });
                    }}
                  >
                    {ready
                      ? '已可读'
                      : (existing ? '上传正文' : <><IconUpload size={13} />上传并加入</>)}
                  </button>
                </div>
              );
            })}
            {!recs.length && <div className="muted" style={{ padding: '12px 2px' }}>这个学段暂无推荐。</div>}
          </div>
        </Modal>
      ) : null}

      {exportOpen ? (
        <ExportPackageModal
          title="导出课外书包"
          description="导出内容包含书目、作者、讲法、章节文本和已保存的电子书原文件，可在另一套 EasyTutor 中通过「批量导入」直接使用。文件夹结构与孩子阅读进度不包含在内容包中，导入后书籍会落在对应学段的根目录。"
          options={[
            { value: 'current', label: '当前学段', desc: `导出「${band || '全部学段'}」书库中的 ${bandBooks.length} 本书。` },
            { value: 'all', label: '全部学段', desc: `导出全部学段的 ${books.length} 本书，适合完整迁移。` },
          ]}
          onExport={(scope) => api.exportReadingPackage(scope === 'current' ? (band || 'all') : 'all')}
          onClose={() => setExportOpen(false)}
        />
      ) : null}

      {importOpen ? (
        <ImportPackageModal
          title="批量导入课外书"
          description="支持另一套 EasyTutor 导出的 .zip 课外书包。导入前会先列出与当前书库的差异，不会直接写入。"
          unit="本"
          inspectFile={api.inspectReadingPackage}
          commitPackage={api.commitReadingPackage}
          formatMeta={(b) => [b.band, b.author || '未署作者', b.fileType ? b.fileType.toUpperCase() : '无原文件', b.chapterCount ? `${b.chapterCount} 章` : ''].filter(Boolean).join(' · ')}
          overwriteNote="覆盖会替换课外书正文与原文件；同一本书的阅读进度会保留。删除会同时移除对应阅读进度，且无法恢复。"
          onClose={() => setImportOpen(false)}
          onDone={loadLibrary}
        />
      ) : null}

      {upload ? (
        <UploadBookModal
          seed={upload}
          onClose={() => setUpload(null)}
          onDone={() => { setUpload(null); loadLibrary(); }}
        />
      ) : null}

      {detailBook ? (
        <Modal
          title="课外书详情"
          onClose={() => setDetailBook(null)}
          sheetClassName="reading-detail-sheet"
          bodyClassName="reading-detail-modal-body"
          bodyStyle={{ padding: 0, overflow: 'hidden' }}
          headerExtra={(
            <a className="btn ghost mini" style={{ textDecoration: 'none' }}
              href={`/read-book/${detailBook.id}`} target="_blank" rel="noopener noreferrer"
              title="在新标签页打开阅读器">
              <span className="td-newtab-label">新标签页阅读</span> <IconArrowUpRight size={13} />
            </a>
          )}
        >
          <ReadingBookDetail
            book={detailBook}
            groups={groups}
            onClose={() => setDetailBook(null)}
            onChanged={loadLibrary}
            onReplace={(book) => { setDetailBook(null); openUpload(bookSeed(book)); }}
            onDelete={(book) => { setDetailBook(null); setDeleteTarget(book); }}
          />
        </Modal>
      ) : null}

      {accessSource ? (
        <ReadingAccessModal
          source={accessSource}
          onClose={() => setAccessSource(null)}
          onDone={loadLibrary}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="删除课外书"
          message={`从「${deleteTarget.band}」书库删除「${deleteTarget.title}」？所有孩子在这本书上的阅读进度也会删除，且无法恢复。`}
          confirmText="删除"
          danger
          busy={deleting}
          onCancel={() => { if (!deleting) setDeleteTarget(null); }}
          onConfirm={removeBook}
        />
      ) : null}
    </>
  );
}
