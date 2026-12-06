import React, { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import ServiceRestartButton from '../components/ServiceRestart.jsx';
import { useUiState } from '../uiState.js';
import {
  ConfirmDialog, ErrBox, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import {
  IconChevronDown, IconChevronLeft, IconChevronRight, IconCloudDownload, IconExternal, IconFolder, IconFolderPlus, IconKey,
  IconFolderTree, IconGrid, IconLibrary, IconLink, IconList, IconDetails, IconMusic, IconPencil, IconPlay, IconRefresh, IconTrash, IconUpload, IconAlert,
  IconVideo,
} from '../icons.jsx';
import { READING_BANDS, STAGE_FILTERS } from '../readingBands.js';

const KIND_META = {
  music: { label: '音乐', noun: '音频', icon: IconMusic, accept: 'audio/*,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,.wma' },
  video: { label: '视频', noun: '视频', icon: IconVideo, accept: 'video/*,.mp4,.webm,.mkv,.mov,.m4v,.avi,.flv,.ts' },
};

const SOURCE_LABEL = { upload: '本地上传', link: '外部链接', download: '智能导入' };

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('zh-CN') : '');

/** 平铺分组 → 树；孤儿节点挂到根，避免数据异常时内容消失。 */
function buildTree(groups) {
  const byParent = new Map();
  for (const g of groups) {
    const key = g.parentId || '';
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(g);
  }
  const known = new Set(groups.map((g) => g.id));
  for (const g of groups) {
    if (g.parentId && !known.has(g.parentId)) {
      if (!byParent.has('')) byParent.set('', []);
      byParent.get('').push(g);
    }
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name));
  return byParent;
}

function descendantIds(groups, id) {
  const out = new Set();
  if (!id) return out;
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const g of groups) {
      if (g.parentId === cur && !out.has(g.id)) { out.add(g.id); stack.push(g.id); }
    }
  }
  return out;
}

/** 文件夹学段：兼容旧的单值 stage；空数组表示通用。 */
function groupStages(g) {
  const list = Array.isArray(g?.stages) ? g.stages.filter(Boolean) : [];
  return list.length ? list : (g?.stage ? [g.stage] : []);
}

function groupStageText(g) {
  const list = groupStages(g);
  return list.length ? list.join(' / ') : '通用';
}

function toggleStage(list, stage) {
  return list.includes(stage) ? list.filter((item) => item !== stage) : [...list, stage];
}

const PAGE_SIZE = 30;
const SORT_OPTIONS = [
  { value: 'name', label: '名称' },
  { value: 'created', label: '导入时间' },
  { value: 'size', label: '文件大小' },
  { value: 'duration', label: '时长' },
];

function fmtDuration(seconds) {
  const n = Number(seconds) || 0;
  if (!n) return '';
  const m = Math.floor(n / 60);
  const sec = Math.round(n % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export default function MediaLibrary({ kind, mode = 'family' }) {
  const meta = KIND_META[kind] || KIND_META.music;
  const isSchool = mode === 'school';
  const grantLabel = isSchool ? '授权给孩子/班级' : '授权给孩子';
  const KindIcon = meta.icon;
  const toast = useToast();

  const uiKey = (name) => `media:${mode}:${kind}:${name}`;
  const [groups, setGroups] = useState([]);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [selectedGroup, setSelectedGroup] = useUiState(uiKey('group'), '');
  const [stage, setStage] = useUiState(uiKey('stage'), '', {
    validate: (value) => value === '' || STAGE_FILTERS.includes(value),
  });
  const [viewMode, setViewMode] = useUiState(uiKey('view'), 'folders', {
    validate: (value) => ['folders', 'all'].includes(value),
  }); // folders | all
  const [layout, setLayout] = useState(() => {
    const saved = localStorage.getItem('et_media_layout') || '';
    return ['grid', 'list', 'details'].includes(saved) ? saved : 'details';
  }); // grid | list | details
  const [page, setPage] = useUiState(uiKey('page'), 1, {
    validate: (value) => Number.isInteger(value) && value >= 1,
  });
  const [sort, setSort] = useUiState(uiKey('sort'), 'name', {
    validate: (value) => SORT_OPTIONS.some((item) => item.value === value),
  });
  const [order, setOrder] = useUiState(uiKey('order'), 'asc', {
    validate: (value) => ['asc', 'desc'].includes(value),
  });
  const [itemsTick, setItemsTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState('');
  const [downloadsAvailable, setDownloadsAvailable] = useState(false);

  const [contextMenu, setContextMenu] = useState(null); // { x, y, kind, folderId, folder, item }
  const [addTarget, setAddTarget] = useState('');
  const [groupModal, setGroupModal] = useState(null); // { mode:'create'|'edit', id?, name, parentId }
  const [deleteGroup, setDeleteGroup] = useState(null);
  const [deleteMode, setDeleteMode] = useState('keep');
  const [addModal, setAddModal] = useState(''); // upload | link | download
  const [editItem, setEditItem] = useState(null);
  const [deleteItem, setDeleteItem] = useState(null);
  const [player, setPlayer] = useState(null);
  const [job, setJob] = useState(null);
  const [jobCollapsed, setJobCollapsed] = useState(false);
  const [grantSource, setGrantSource] = useState(null);
  const lastEntriesRef = useRef([]);
  const [folderDetail, setFolderDetail] = useState(null);
  const [folderDetailData, setFolderDetailData] = useState(null);
  const [grantCounts, setGrantCounts] = useState({ items: {}, groups: {} });
  const [busy, setBusy] = useState(false);
  const [dragGroupId, setDragGroupId] = useState('');
  const [dragItemId, setDragItemId] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const [moveCheck, setMoveCheck] = useState(null); // { sourceType, sourceId, sourceName, targetGroupId, targetName, losing }
  const [moveModal, setMoveModal] = useState(null); // { type: 'item'|'group', id, name, groupId }
  const [sel, setSel] = useState(() => ({ folders: new Set(), items: new Set() })); // 框选/多选
  const [marquee, setMarquee] = useState(null); // { x1, y1, x2, y2 } 视口坐标
  const [batchModal, setBatchModal] = useState(null); // { type: 'move'|'grant'|'delete' }
  const [batchBusy, setBatchBusy] = useState(false);

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const tree = useMemo(() => buildTree(groups), [groups]);
  const selected = selectedGroup ? groupMap.get(selectedGroup) : null;
  const childGroups = useMemo(
    () => groups.filter((g) => (g.parentId || '') === selectedGroup)
      .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name)),
    [groups, selectedGroup],
  );

  // 根目录按学段过滤；进入文件夹后不再过滤（内容继承文件夹学段）。
  const visibleChildGroups = useMemo(() => {
    if (selectedGroup || !stage) return childGroups;
    return childGroups.filter((g) => {
      const stages = groupStages(g);
      return stage === '通用' ? stages.length === 0 : stages.includes(stage);
    });
  }, [childGroups, selectedGroup, stage]);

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

  const folderCounts = useMemo(() => {    const children = new Map();
    for (const g of groups) {
      const parentId = g.parentId || '';
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(g);
    }
    const counts = new Map();
    const visiting = new Set();
    const visit = (id) => {
      if (counts.has(id)) return counts.get(id);
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let n = Number(groupMap.get(id)?.itemCount) || 0;
      for (const child of children.get(id) || []) n += visit(child.id);
      visiting.delete(id);
      counts.set(id, n);
      return n;
    };
    for (const g of groups) {
      if (!g.parentId || !groupMap.has(g.parentId)) visit(g.id);
    }
    return counts;
  }, [groups, groupMap]);

  const deleteStats = useMemo(() => {
    if (!deleteGroup) return { subfolders: 0, files: 0, parent: null };
    const ids = descendantIds(groups, deleteGroup.id);
    let files = Number(groupMap.get(deleteGroup.id)?.itemCount) || 0;
    for (const id of ids) files += Number(groupMap.get(id)?.itemCount) || 0;
    return {
      subfolders: ids.size,
      files,
      parent: deleteGroup.parentId ? groupMap.get(deleteGroup.parentId) || null : null,
    };
  }, [deleteGroup, groups, groupMap]);

  useEffect(() => {
    if (deleteGroup) setDeleteMode('keep');
  }, [deleteGroup]);

  const loadMeta = useCallback(async () => {
    const [g, summary] = await Promise.all([
      api.mediaGroups(kind),
      api.mediaGrantSummary(kind).catch(() => null),
    ]);
    const list = g.groups || [];
    setGroups(list);
    setDownloadsAvailable(Boolean(g.downloadsAvailable));
    setGrantCounts({ items: summary?.items || {}, groups: summary?.groups || {} });
    setSelectedGroup((cur) => (cur && !list.some((x) => x.id === cur) ? '' : cur));
  }, [kind]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    loadMeta()
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [loadMeta]);

  useEffect(() => {
    try { localStorage.setItem('et_media_layout', layout); } catch { /* ignore */ }
  }, [layout]);

  const loadActiveJob = useCallback(async () => {
    try {
      const out = await api.mediaJobs();
      const active = (out.jobs || []).filter((j) => j.kind === kind);
      setJob((cur) => cur || active[0] || null);
    } catch { /* 保持当前状态 */ }
  }, [kind]);

  useEffect(() => { loadActiveJob(); }, [loadActiveJob]);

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

  useEffect(() => {
    let alive = true;
    setItemsLoading(true);
    const params = {
      kind,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      sort,
      order,
    };
    if (viewMode === 'folders') params.groupId = selectedGroup;
    else if (stage) params.stage = stage;
    api.mediaItems(params)
      .then((out) => {
        if (!alive) return;
        setItems(out.items || []);
        setTotal(Number(out.total) || 0);
      })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setItemsLoading(false); });
    return () => { alive = false; };
  }, [kind, viewMode, selectedGroup, stage, page, sort, order, itemsTick]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  /* ---------- 框选/多选 ---------- */
  const selCount = sel.folders.size + sel.items.size;
  const clearSel = useCallback(() => setSel({ folders: new Set(), items: new Set() }), []);
  // 换文件夹/换视图/换类型时清空选择
  useEffect(() => { clearSel(); }, [selectedGroup, viewMode, kind, clearSel]);
  // Esc 取消选择
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') clearSel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clearSel]);

  const toggleSel = (mkind, id) => setSel((cur) => {
    const key = mkind === 'folder' ? 'folders' : 'items';
    const next = new Set(cur[key]);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return { folders: new Set(cur.folders), items: new Set(cur.items), [key]: next };
  });

  // 橡皮筋框选：在列表空白处左键按下拖动
  function onBrowserBodyMouseDown(e) {
    if (e.button !== 0 || marquee) return;
    if (e.target.closest('.media-tile, .finder-folder, .finder-file, button, a, input, textarea, select')) return;
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    document.body.style.userSelect = 'none';
    const hitTest = (x1, y1, x2, y2) => {
      const L = Math.min(x1, x2);
      const R = Math.max(x1, x2);
      const T = Math.min(y1, y2);
      const B = Math.max(y1, y2);
      const folders = new Set();
      const items = new Set();
      document.querySelectorAll('.media-browser-body [data-mid]').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.right < L || b.left > R || b.bottom < T || b.top > B) return;
        if (el.dataset.mkind === 'folder') folders.add(el.dataset.mid);
        else items.add(el.dataset.mid);
      });
      setSel({ folders, items });
    };
    const onMove = (ev) => {
      setMarquee({ x1: sx, y1: sy, x2: ev.clientX, y2: ev.clientY });
      hitTest(sx, sy, ev.clientX, ev.clientY);
    };
    const onUp = (ev) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = '';
      setMarquee(null);
      // 原地单击空白：清空选择
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) clearSel();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    setMarquee({ x1: sx, y1: sy, x2: sx, y2: sy });
  }

  // 空白/页面级右键：有选择时给批量菜单，否则给当前文件夹菜单
  function onPageContextMenu(e) {
    if (selCount > 0) { openBatchMenu(e); return; }
    openContextMenu(e);
  }

  // 右键：命中已选成员且多选时打开批量菜单；命中未选成员时收拢为单选
  function tileContextMenu(e, mkind, payload) {
    const id = mkind === 'folder' ? payload.folder.id : payload.item.id;
    const inSel = mkind === 'folder' ? sel.folders.has(id) : sel.items.has(id);
    if (!inSel && selCount > 0) {
      setSel(mkind === 'folder'
        ? { folders: new Set([id]), items: new Set() }
        : { folders: new Set(), items: new Set([id]) });
      // 收拢为单选后打开单项菜单
      openContextMenu(e, mkind === 'folder' ? { kind: 'folder', folder: payload.folder } : { kind: 'item', item: payload.item });
      return;
    }
    if (inSel && selCount > 1) { openBatchMenu(e); return; }
    openContextMenu(e, mkind === 'folder' ? { kind: 'folder', folder: payload.folder } : { kind: 'item', item: payload.item });
  }

  function openBatchMenu(e) {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 232)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 240)),
      kind: 'batch',
    });
  }

  /* ---------- 批量执行 ---------- */
  function batchEntries() {
    return [
      ...[...sel.folders].map((id) => ({ sourceType: 'group', sourceId: id })),
      ...[...sel.items].map((id) => ({ sourceType: 'item', sourceId: id })),
    ];
  }

  async function applyBatchMove(targetGroupId, keepAccess, losing) {
    setBatchBusy(true);
    try {
      const losingIds = (losing || []).map((l) => l.id);
      let ok = 0;
      for (const en of batchEntries()) {
        try {
          if (en.sourceType === 'group') await api.patchMediaGroup(en.sourceId, { parentId: targetGroupId || '' });
          else await api.patchMediaItem(en.sourceId, { groupId: targetGroupId || '' });
          if (keepAccess && losingIds.length) {
            const cur = await api.mediaGrants(en.sourceType, en.sourceId).catch(() => ({ learnerIds: [], classIds: [] }));
            const learnerIds = Array.from(new Set([...(cur.learnerIds || []), ...losingIds]));
            await api.saveMediaGrants({ sourceType: en.sourceType, sourceId: en.sourceId, learnerIds, classIds: cur.classIds || [] });
          }
          ok += 1;
        } catch { /* 单项失败继续处理其余项 */ }
      }
      toast(keepAccess && losingIds.length
        ? `已移动 ${ok} 项，并保留了相关孩子的访问权限`
        : `已移动 ${ok} 项`);
      setBatchModal(null);
      clearSel();
      refresh();
    } finally { setBatchBusy(false); }
  }

  async function applyBatchGrants({ learnerIds, classIds, mode }) {
    setBatchBusy(true);
    try {
      let ok = 0;
      for (const en of batchEntries()) {
        try {
          let lids = learnerIds;
          let cids = classIds;
          if (mode === 'append') {
            const cur = await api.mediaGrants(en.sourceType, en.sourceId).catch(() => ({ learnerIds: [], classIds: [] }));
            lids = Array.from(new Set([...(cur.learnerIds || []), ...learnerIds]));
            cids = Array.from(new Set([...(cur.classIds || []), ...classIds]));
          }
          await api.saveMediaGrants({ sourceType: en.sourceType, sourceId: en.sourceId, learnerIds: lids, classIds: cids });
          ok += 1;
        } catch { /* 单项失败继续 */ }
      }
      toast(`已更新 ${ok} 项的授权`);
      setBatchModal(null);
      clearSel();
      refresh();
    } finally { setBatchBusy(false); }
  }

  async function applyBatchDelete(folderMode) {
    setBatchBusy(true);
    try {
      let ok = 0;
      for (const id of sel.items) {
        try { await api.deleteMediaItem(id); ok += 1; } catch { /* 继续 */ }
      }
      for (const id of sel.folders) {
        try { await api.deleteMediaGroup(id, folderMode); ok += 1; } catch { /* 继续 */ }
      }
      toast(`已删除 ${ok} 项`);
      setBatchModal(null);
      clearSel();
      refresh();
    } finally { setBatchBusy(false); }
  }

  // 智能导入任务轮询
  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.status)) return undefined;
    let alive = true;
    const timer = setInterval(async () => {
      try {
        const next = await api.mediaJob(job.id);
        if (!alive) return;
        setJob(next);
        if (next.status === 'done') {
          const collection = next.playlistAll || (next.playlistIndices || []).length > 0;
          toast(collection
            ? (next.message || `剧集已导入：${next.title || ''}`)
            : `已下载并保存：${next.title || '媒体文件'}`);
          setJob(null);
          refresh();
          loadActiveJob();
        } else if (next.status === 'failed') {
          toast(next.message || '下载失败');
          setJob(null);
          loadActiveJob();
        }
      } catch { /* 下一次轮询继续 */ }
    }, 1500);
    return () => { alive = false; clearInterval(timer); };
  }, [job, loadActiveJob, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refresh() {
    await loadMeta().catch((e) => setError(e.message));
    setItemsTick((x) => x + 1);
  }

  function openFolder(id) {
    setViewMode('folders');
    setSelectedGroup(id || '');
    setPage(1);
  }

  function showAllFiles() {
    setViewMode('all');
    setPage(1);
  }

  function showFolders() {
    setViewMode('folders');
    setPage(1);
  }

  function pickStage(next) {
    setStage(next);
    setSelectedGroup('');
    setViewMode('folders');
    setPage(1);
  }

  /** 新文件夹默认学段：子文件夹继承父级，根目录跟随当前筛选（可多选）。 */
  function defaultStages(parentId) {
    if (parentId) return groupStages(groupMap.get(parentId));
    return stage && stage !== '通用' ? [stage] : [];
  }

  function goBack() {
    if (viewMode === 'all') { showFolders(); return; }
    if (selectedGroup) openFolder(selected?.parentId || '');
  }

  // 移动前检查授权范围冲突：目标文件夹没授权给的孩子会失去访问，先弹窗确认。
  async function moveGroup(id, parentId) {
    if (!id || id === parentId) return;
    if (parentId) {
      const bad = descendantIds(groups, id);
      if (bad.has(parentId)) { toast('不能移动到自身或其子文件夹'); return; }
    }
    const g = groupMap.get(id);
    try {
      const check = await api.mediaMoveCheck({ sourceType: 'group', sourceId: id, targetGroupId: parentId || '' });
      if (check.losing?.length) {
        setMoveCheck({ sourceType: 'group', sourceId: id, sourceName: g?.name || '该文件夹', targetGroupId: parentId || '', targetName: check.targetName, losing: check.losing });
        return;
      }
    } catch { /* 检查失败不阻塞移动 */ }
    try {
      await api.patchMediaGroup(id, { parentId: parentId || '' });
      toast('文件夹已移动');
      refresh();
    } catch (e) { toast(e.message); }
  }

  async function moveItem(id, groupId) {
    const it = items.find((x) => x.id === id);
    try {
      const check = await api.mediaMoveCheck({ sourceType: 'item', sourceId: id, targetGroupId: groupId || '' });
      if (check.losing?.length) {
        setMoveCheck({ sourceType: 'item', sourceId: id, sourceName: it?.title || '该内容', targetGroupId: groupId || '', targetName: check.targetName, losing: check.losing });
        return;
      }
    } catch { /* 检查失败不阻塞移动 */ }
    try {
      await api.patchMediaItem(id, { groupId: groupId || '' });
      toast('文件已移动');
      refresh();
    } catch (e) { toast(e.message); }
  }

  async function applyMove(info, keepAccess) {
    setBusy(true);
    try {
      if (info.sourceType === 'group') await api.patchMediaGroup(info.sourceId, { parentId: info.targetGroupId || '' });
      else await api.patchMediaItem(info.sourceId, { groupId: info.targetGroupId || '' });
      if (keepAccess) {
        // 在移动后的内容上补授权：孩子不受影响，也不会扩大目标文件夹里其他内容的可见范围。
        const cur = await api.mediaGrants(info.sourceType, info.sourceId).catch(() => ({ learnerIds: [], classIds: [] }));
        const learnerIds = Array.from(new Set([...(cur.learnerIds || []), ...info.losing.map((l) => l.id)]));
        await api.saveMediaGrants({ sourceType: info.sourceType, sourceId: info.sourceId, learnerIds, classIds: cur.classIds || [] });
        toast('已移动，并保留了这些孩子的访问权限');
      } else {
        toast(info.sourceType === 'group' ? '文件夹已移动' : '文件已移动');
      }
      setMoveCheck(null);
      setMoveModal(null);
      refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  function handleMoveConfirm(targetGroupId, keepAccess, losing) {
    if (!moveModal) return;
    applyMove({ sourceType: moveModal.type, sourceId: moveModal.id, targetGroupId, losing: losing || [] }, keepAccess);
  }

  function onDropTo(e, targetId) {
    e.preventDefault();
    e.stopPropagation();
    const gid = e.dataTransfer.getData('application/x-et-media-group') || dragGroupId;
    const iid = e.dataTransfer.getData('application/x-et-media-item') || dragItemId;
    setDragGroupId(''); setDragItemId(''); setDropTarget('');
    if (gid) moveGroup(gid, targetId);
    else if (iid) moveItem(iid, targetId);
  }

  function onDragOverTarget(e, targetId) {
    if (!dragGroupId && !dragItemId) return;
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(targetId);
  }

  async function saveGroup() {
    if (!groupModal) return;
    if (!groupModal.name.trim()) { toast('请填写文件夹名称'); return; }
    setBusy(true);
    try {
      if (groupModal.mode === 'create') {
        const parentId = groupModal.parentId || '';
        await api.createMediaGroup({
          kind, name: groupModal.name.trim(), parentId, stages: groupModal.stages || [],
        });
        toast('文件夹已创建');
        setViewMode('folders');
        setSelectedGroup(parentId);
        setPage(1);
      } else {
        await api.patchMediaGroup(groupModal.id, {
          name: groupModal.name.trim(), stages: groupModal.stages || [],
        });
        toast('文件夹已更新');
      }
      setGroupModal(null);
      refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeGroup() {
    if (!deleteGroup) return;
    setBusy(true);
    try {
      const group = deleteGroup;
      const mode = deleteMode;
      const doomed = descendantIds(groups, group.id);
      const out = await api.deleteMediaGroup(group.id, mode);
      if (selectedGroup === group.id || doomed.has(selectedGroup)) {
        setSelectedGroup(group.parentId || '');
      }
      toast(mode === 'purge'
        ? `文件夹已删除，同时删除 ${Number(out.deletedItems) || 0} 个文件`
        : '文件夹已删除，内容已移到上一级');
      setDeleteGroup(null);
      refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeItem() {
    if (!deleteItem) return;
    setBusy(true);
    try {
      await api.deleteMediaItem(deleteItem.id);
      toast('已删除');
      setDeleteItem(null);
      refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  function openAddModal(type, folderId) {
    const target = folderId === undefined
      ? (viewMode === 'folders' ? selectedGroup : '')
      : folderId;
    setAddTarget(target || '');
    setAddModal(type);
    setContextMenu(null);
  }

  function openContextMenu(e, target = null) {
    e.preventDefault();
    e.stopPropagation();
    const kind = target?.kind === 'folder' ? 'folder' : (target?.kind === 'item' ? 'item' : 'blank');
    const menuHeight = kind === 'folder' ? 470 : (kind === 'item' ? 300 : 285);
    const folderId = kind === 'folder'
      ? target.folder.id
      : (viewMode === 'folders' ? selectedGroup : '');
    setContextMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 232)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight)),
      kind,
      folderId,
      folder: kind === 'folder' ? target.folder : null,
      item: kind === 'item' ? target.item : null,
    });
  }

  function openItem(item) {
    if (item.source === 'link' || !item.hasFile) {
      if (item.url) window.open(item.url, '_blank', 'noopener');
      else toast('这条内容没有可播放的文件');
      return;
    }
    setPlayer(item);
  }

  const groupOptions = (() => {
    const opts = [{ value: '', label: `全部${meta.label}` }];
    const walk = (parentId, depth) => {
      for (const g of tree.get(parentId) || []) {
        opts.push({ value: g.id, label: `${'　'.repeat(depth)}${g.name}` });
        walk(g.id, depth + 1);
      }
    };
    walk('', 0);
    return opts;
  })();

  if (loading) return <Loading text={`正在读取${meta.label}库…`} />;

  const dragging = Boolean(dragGroupId || dragItemId);
  const hasContent = visibleChildGroups.length > 0 || items.length > 0;
  const contextFolderName = contextMenu?.kind === 'folder'
    ? contextMenu.folder?.name || '文件夹'
    : contextMenu?.kind === 'item'
      ? contextMenu.item?.title || '文件'
      : (contextMenu?.folderId
        ? (groupMap.get(contextMenu.folderId)?.name || '当前文件夹')
        : `全部${meta.label}`);

  const folderTile = (g) => (
    <div key={g.id}
      data-mid={g.id} data-mkind="folder"
      className={`media-tile folder${dropTarget === g.id ? ' drop' : ''}${sel.folders.has(g.id) ? ' sel' : ''}`}
      role="button" tabIndex={0} draggable
      onDragStart={(e) => {
        setDragGroupId(g.id);
        e.dataTransfer.setData('application/x-et-media-group', g.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { setDragGroupId(''); setDropTarget(''); }}
      onDragOver={(e) => onDragOverTarget(e, g.id)}
      onDragLeave={() => setDropTarget((cur) => (cur === g.id ? '' : cur))}
      onDrop={(e) => onDropTo(e, g.id)}
      onContextMenu={(e) => tileContextMenu(e, 'folder', { folder: g })}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); toggleSel('folder', g.id); return; }
        openFolder(g.id);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFolder(g.id); } }}>
      <span className="media-tile-thumb folder"><IconFolderTree size={40} /></span>
      <span className="media-tile-copy">
        <b title={g.name}>{g.name}</b>
        <small>{folderCounts.get(g.id) || 0} 项内容 · {groupStageText(g)}</small>
      </span>
      {grantCounts.groups[g.id] ? (
        <span className="media-grant-badge media-tile-badge"><IconKey size={10} />{grantCounts.groups[g.id]}</span>
      ) : null}
      <span className="media-tile-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="media-act" title={grantLabel}
          onClick={() => setGrantSource({ type: 'group', id: g.id, name: g.name })}><IconKey size={13} /></button>
        <button type="button" className="media-act" title="新建子文件夹"
          onClick={() => setGroupModal({ mode: 'create', name: '', parentId: g.id, stages: groupStages(g) })}><IconFolderPlus size={13} /></button>
        <button type="button" className="media-act" title="重命名"
          onClick={() => setGroupModal({ mode: 'edit', id: g.id, name: g.name, parentId: g.parentId, stages: groupStages(g) })}><IconPencil size={13} /></button>
        <button type="button" className="media-act danger" title="删除文件夹"
          onClick={() => setDeleteGroup({ ...g, count: folderCounts.get(g.id) || 0 })}><IconTrash size={13} /></button>
      </span>
    </div>
  );

  const fileTile = (item) => (
    <div key={item.id} data-mid={item.id} data-mkind="item"
      className={`media-tile file${sel.items.has(item.id) ? ' sel' : ''}`}
      role="button" tabIndex={0} draggable
      onDragStart={(e) => {
        setDragItemId(item.id);
        e.dataTransfer.setData('application/x-et-media-item', item.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => { setDragItemId(''); setDropTarget(''); }}
      onContextMenu={(e) => tileContextMenu(e, 'item', { item })}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); toggleSel('item', item.id); return; }
        openItem(item);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(item); } }}>
      <span className={`media-tile-thumb ${item.kind}`}>
        {item.hasCover
          ? <img src={api.mediaCoverUrl(item.id)} alt="" loading="lazy" />
          : (item.source === 'link' ? <IconExternal size={26} /> : <KindIcon size={26} />)}
      </span>
      <span className="media-tile-copy">
        <b title={item.title}>{item.title}</b>
        <small>
          {SOURCE_LABEL[item.source] || item.source}
          {viewMode === 'all' ? ` · ${groupMap.get(item.groupId)?.name || '未分组'}` : ''}
          {item.fileSize ? ` · ${fmtSize(item.fileSize)}` : ''}
        </small>
      </span>
      {grantCounts.items[item.id] ? (
        <span className="media-grant-badge media-tile-badge"><IconKey size={10} />{grantCounts.items[item.id]}</span>
      ) : item.group_id && grantCounts.groups[item.group_id] ? (
        <span className="media-grant-badge media-tile-badge cc-inherited" title={`继承自文件夹「${groupMap.get(item.group_id)?.name || ''}」的授权`}><IconKey size={10} /></span>
      ) : null}
      <span className="media-tile-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="media-act" title={item.source === 'link' ? '打开链接' : '播放'}
          onClick={() => openItem(item)}>
          {item.source === 'link' ? <IconExternal size={13} /> : <IconPlay size={13} />}
        </button>
        <button type="button" className="media-act" title="授权"
          onClick={() => setGrantSource({ type: 'item', id: item.id, name: item.title })}><IconKey size={13} /></button>
        <button type="button" className="media-act" title="编辑"
          onClick={() => setEditItem(item)}><IconPencil size={13} /></button>
        <button type="button" className="media-act danger" title="删除"
          onClick={() => setDeleteItem(item)}><IconTrash size={13} /></button>
      </span>
    </div>
  );

  return (
    <>
      {marquee ? (
        <div className="media-marquee" aria-hidden="true" style={{
          left: Math.min(marquee.x1, marquee.x2),
          top: Math.min(marquee.y1, marquee.y2),
          width: Math.abs(marquee.x2 - marquee.x1),
          height: Math.abs(marquee.y2 - marquee.y1),
        }} />
      ) : null}
      <div className="media-page" onContextMenu={onPageContextMenu}>
      <PageHead icon={KindIcon} title={`${meta.label}库`}
        desc={`像文件管理器一样浏览：文件夹在前、文件在后，单击文件夹进入；所有文件可排序并分页。`}
      >
        <button type="button" className="iconbtn" title="刷新" aria-label="刷新" onClick={refresh}>
          <IconRefresh size={15} />
        </button>
        {viewMode === 'folders' ? (
          <button type="button" className="btn ghost mini"
            onClick={() => setGroupModal({ mode: 'create', name: '', parentId: selectedGroup, stages: defaultStages(selectedGroup) })}>
            <IconFolderPlus size={14} />新建文件夹
          </button>
        ) : null}
        <button type="button" className="btn ghost mini" onClick={() => openAddModal('upload')}><IconUpload size={14} />上传文件</button>
        <button type="button" className="btn ghost mini" onClick={() => openAddModal('link')}><IconLink size={14} />添加链接</button>
        <button type="button" className="btn pri mini" onClick={() => openAddModal('download')}><IconCloudDownload size={14} />智能导入</button>
      </PageHead>

      <div className="media-stagebar">
        <span className="media-stage-label">学段</span>
        <div className="chips">
          <button type="button" className={stage === '' ? 'on' : ''} onClick={() => pickStage('')}>全部</button>
          {STAGE_FILTERS.map((item) => (
            <button type="button" key={item} className={stage === item ? 'on' : ''}
              onClick={() => pickStage(item)}>
              {item}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className="muted" style={{ fontSize: '.66rem' }}>
          学段只作用于顶层文件夹，进入文件夹后内容继承学段
        </span>
      </div>

      {error ? <ErrBox error={error} onRetry={refresh} /> : null}

      {job ? (() => {
        function deriveEntries(job) {
          if (Array.isArray(job.entries) && job.entries.length) {
            lastEntriesRef.current = job.entries;
            return job.entries;
          }
          // 缓存上一次的 entries，防止 message 格式在下载阶段间切换时列表消失
          if (lastEntriesRef.current.length) return lastEntriesRef.current;
          // 首次从 message 推导
          const m = (job.message || '').match(/第 (\d+)\/(\d+) 集/);
          if (!m) return [];
          const total = Number(m[2]);
          if (!total || total < 2) return [];
          const current = Number(m[1]);
          const derived = Array.from({ length: total }, (_, i) => ({
            index: i + 1,
            title: job.title ? `${job.title} · 第 ${i + 1} 集` : `第 ${i + 1} 集`,
            status: i + 1 < current ? 'done' : i + 1 === current ? 'downloading' : 'pending',
          }));
          lastEntriesRef.current = derived;
          return derived;
        }

        const percent = Math.round(job.progress || 0);
        const entries = deriveEntries(job);
        return (
          <aside className={`media-progress${jobCollapsed ? ' collapsed' : ''}`}
            aria-label="智能导入进度" aria-live="polite">
            <div className="media-progress-head">
              <span className="media-progress-icon"><IconCloudDownload size={17} /></span>
              <div className="media-progress-copy">
                <b title={job.title || job.url}>{job.title || job.url}</b>
                <span>智能导入 · {job.message || '正在处理…'}</span>
              </div>
              <span className="media-progress-pct">{percent}<small>%</small></span>
              <button type="button" className="media-progress-toggle"
                aria-expanded={!jobCollapsed}
                aria-label={jobCollapsed ? '展开导入进度' : '收起导入进度'}
                title={jobCollapsed ? '展开导入进度' : '收起导入进度'}
                onClick={() => setJobCollapsed((value) => !value)}>
                <IconChevronDown size={16} />
              </button>
            </div>
            <div className="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"
              aria-valuenow={percent}>
              <i style={{ width: `${Math.max(2, percent)}%` }} />
            </div>
            {!jobCollapsed && entries.length ? (
              <div className="media-progress-entries">
                {entries.map((entry) => (
                  <div className={`media-progress-entry ${entry.status}`} key={entry.index}>
                    <span className="media-progress-entry-ic">
                      {entry.status === 'done' ? '✓' : entry.status === 'failed' ? '✗' : '⋯'}
                    </span>
                    <span className="media-progress-entry-title">
                      {entry.index}. {entry.title}
                      {entry.error ? <span className="muted"> — {entry.error}</span> : null}
                    </span>
                    <span className={`pill ${entry.status === 'done' ? 'ok' : entry.status === 'failed' ? 'warn' : ''}`}>
                      {entry.status === 'done' ? '完成' : entry.status === 'failed' ? '失败' : entry.status === 'downloading' ? '导入中' : '排队中'}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </aside>
        );
      })() : null}

      <section className={`card media-browser${dragging ? ' dragging' : ''}`}>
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
              <IconFolderTree size={14} />全部{meta.label}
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
            {itemsLoading ? '正在读取…' : (viewMode === 'all' ? `${total} 个文件` : `${visibleChildGroups.length} 个文件夹 · ${total} 个文件`)}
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

        <div className="media-browser-body" onMouseDown={onBrowserBodyMouseDown}>
        {layout === 'grid' && hasContent ? (
          <div className="media-tile-wrap">
            <div className="media-tile-grid">
              {viewMode === 'folders' ? visibleChildGroups.map((g) => folderTile(g)) : null}
              {items.map((item) => fileTile(item))}
            </div>
            {itemsLoading ? <span className="media-tile-loading">正在读取…</span> : null}
          </div>
        ) : null}

        {layout === 'details' && hasContent ? (
          <div className="finder-file-head" aria-hidden="true">
            <span /><span>名称</span><span>大小</span><span>时长</span><span>导入日期</span><span>操作</span>
          </div>
        ) : null}

        {layout !== 'grid' && viewMode === 'folders' && visibleChildGroups.length ? (
          <>
            {visibleChildGroups.map((g) => (
              <div key={g.id}
                data-mid={g.id} data-mkind="folder"
                className={`finder-folder${dropTarget === g.id ? ' drop' : ''}${sel.folders.has(g.id) ? ' sel' : ''}`}
                role="button" tabIndex={0}
                draggable
                onDragStart={(e) => {
                  setDragGroupId(g.id);
                  e.dataTransfer.setData('application/x-et-media-group', g.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => { setDragGroupId(''); setDropTarget(''); }}
                onDragOver={(e) => onDragOverTarget(e, g.id)}
                onDragLeave={() => setDropTarget((cur) => (cur === g.id ? '' : cur))}
                onDrop={(e) => onDropTo(e, g.id)}
                onContextMenu={(e) => tileContextMenu(e, 'folder', { folder: g })}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); toggleSel('folder', g.id); return; }
                  openFolder(g.id);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFolder(g.id); } }}>
                <span className="finder-folder-icon"><IconFolderTree size={21} /></span>
                <span className="finder-folder-copy">
                  <b>{g.name}</b>
                  <small>{folderCounts.get(g.id) || 0} 项内容 · {groupStageText(g)}{g.createdAt ? ` · ${fmtDate(g.createdAt)} 创建` : ''}</small>
                </span>
                {grantCounts.groups[g.id] ? <span className="media-grant-badge"><IconKey size={10} />{grantCounts.groups[g.id]}</span> : null}
                <span className="finder-actions" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="media-act" title={grantLabel}
                    onClick={() => setGrantSource({ type: 'group', id: g.id, name: g.name })}><IconKey size={14} /></button>
                  <button type="button" className="media-act" title="新建子文件夹"
                    onClick={() => setGroupModal({ mode: 'create', name: '', parentId: g.id, stages: groupStages(g) })}><IconFolderPlus size={14} /></button>
                  <button type="button" className="media-act" title="重命名"
                    onClick={() => setGroupModal({ mode: 'edit', id: g.id, name: g.name, parentId: g.parentId, stages: groupStages(g) })}><IconPencil size={14} /></button>
                  <button type="button" className="media-act danger" title="删除文件夹"
                    onClick={() => setDeleteGroup({ ...g, count: folderCounts.get(g.id) || 0 })}><IconTrash size={14} /></button>
                </span>
                <IconChevronRight size={15} className="finder-folder-go" />
              </div>
            ))}
          </>
        ) : null}

        {layout !== 'grid' && items.length ? (
          <>
            {items.map((item) => (
              <div key={item.id} data-mid={item.id} data-mkind="item"
                className={`finder-file${layout === 'list' ? ' compact' : ''}${sel.items.has(item.id) ? ' sel' : ''}`}
                role="button" tabIndex={0}
                draggable
                onDragStart={(e) => {
                  setDragItemId(item.id);
                  e.dataTransfer.setData('application/x-et-media-item', item.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => { setDragItemId(''); setDropTarget(''); }}
                onContextMenu={(e) => tileContextMenu(e, 'item', { item })}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); toggleSel('item', item.id); return; }
                  openItem(item);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(item); } }}>
                <span className={`media-cover finder-cover ${item.kind}`}>
                  {item.hasCover ? <img src={api.mediaCoverUrl(item.id)} alt="" loading="lazy" /> : (item.source === 'link' ? <IconExternal size={17} /> : <KindIcon size={17} />)}
                </span>
                <span className="finder-file-copy">
                  <b title={item.title}>{item.title}</b>
                  <small>
                    {SOURCE_LABEL[item.source] || item.source}
                    {viewMode === 'all' ? ` · ${groupMap.get(item.groupId)?.name || '未分组'}` : ''}
                    {item.description ? ` · ${item.description}` : ''}
                  </small>
                  {grantCounts.items[item.id] ? <span className="media-grant-badge"><IconKey size={10} />{grantCounts.items[item.id]}</span> : null}
                </span>
                <span className="finder-cell">{item.fileSize ? fmtSize(item.fileSize) : '—'}</span>
                <span className="finder-cell">{fmtDuration(item.duration) || '—'}</span>
                <span className="finder-cell">{fmtDate(item.createdAt) || '—'}</span>
                <span className="finder-actions" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="media-act" title={item.source === 'link' ? '打开链接' : '播放'}
                    onClick={() => openItem(item)}>
                    {item.source === 'link' ? <IconExternal size={14} /> : <IconPlay size={14} />}
                  </button>
                  <button type="button" className="media-act" title="授权"
                    onClick={() => setGrantSource({ type: 'item', id: item.id, name: item.title })}><IconKey size={14} /></button>
                  <button type="button" className="media-act" title="编辑"
                    onClick={() => setEditItem(item)}><IconPencil size={14} /></button>
                  <button type="button" className="media-act danger" title="删除"
                    onClick={() => setDeleteItem(item)}><IconTrash size={14} /></button>
                </span>
              </div>
            ))}
          </>
        ) : null}

        {!hasContent && !itemsLoading ? (
          <div className="media-empty">
            <span className="empty-icon"><KindIcon size={22} /></span>
            <b>{viewMode === 'all' ? `还没有${meta.label}文件` : (selected ? '这个文件夹是空的' : `还没有${meta.label}或文件夹`)}</b>
            <p className="muted">可以新建文件夹，或上传{meta.noun}文件、添加外部链接、从网页地址智能导入。</p>
            <div className="action-row" style={{ justifyContent: 'center', marginTop: 12 }}>
              {viewMode === 'folders' ? (
                <button type="button" className="btn ghost mini"
                  onClick={() => setGroupModal({ mode: 'create', name: '', parentId: selectedGroup, stages: defaultStages(selectedGroup) })}>
                  <IconFolderPlus size={14} />新建文件夹
                </button>
              ) : null}
              <button type="button" className="btn ghost mini" onClick={() => openAddModal('upload')}><IconUpload size={14} />上传文件</button>
              <button type="button" className="btn ghost mini" onClick={() => openAddModal('link')}><IconLink size={14} />添加链接</button>
              <button type="button" className="btn pri mini" onClick={() => openAddModal('download')}><IconCloudDownload size={14} />智能导入</button>
            </div>
          </div>
        ) : null}
        </div>

        <div className="media-pager">
          <span className="muted">共 {total} 个文件</span>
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
          aria-label={contextMenu.kind === 'folder' ? '文件夹操作' : (contextMenu.kind === 'item' ? '文件操作' : '当前文件夹操作')}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          <div className="media-context-head">
            {contextMenu.kind === 'folder'
              ? <IconFolderTree size={13} />
              : contextMenu.kind === 'item'
                ? (contextMenu.item?.source === 'link' ? <IconExternal size={13} /> : <IconPlay size={13} />)
                : <IconFolderTree size={13} />}
            <span title={contextFolderName}>{contextFolderName}</span>
          </div>

          {contextMenu.kind === 'batch' ? (
            <>
              <div className="media-context-label">已选 {sel.folders.size} 个文件夹、{sel.items.size} 个文件</div>
              <button type="button" role="menuitem"
                onClick={() => { setBatchModal({ type: 'move' }); setContextMenu(null); }}>
                <IconFolderTree size={15} />批量移动
              </button>
              <button type="button" role="menuitem"
                onClick={() => { setBatchModal({ type: 'grant' }); setContextMenu(null); }}>
                <IconKey size={15} />批量授权
              </button>
              <button type="button" role="menuitem" className="danger"
                onClick={() => { setBatchModal({ type: 'delete' }); setContextMenu(null); }}>
                <IconTrash size={15} />批量删除
              </button>
              <button type="button" role="menuitem"
                onClick={() => { clearSel(); setContextMenu(null); }}>
                取消选择
              </button>
            </>
          ) : contextMenu.kind === 'folder' ? (
            <>
              <div className="media-context-label">浏览</div>
              <button type="button" role="menuitem" onClick={() => {
                const fd = contextMenu.folder; setContextMenu(null);
                api.mediaFolderDetail(fd.id).then((d) => setFolderDetailData(d)).catch(() => {});
                setFolderDetail(fd);
              }}>
                <IconLibrary size={15} />查看详情
              </button>
              <button type="button" role="menuitem" onClick={() => { const id = contextMenu.folder.id; setContextMenu(null); openFolder(id); }}>
                <IconFolderTree size={15} />打开文件夹
              </button>
              <button type="button" role="menuitem"
                onClick={() => { const id = contextMenu.folder.id; setGroupModal({ mode: 'create', name: '', parentId: id, stages: groupStages(groupMap.get(id)) }); setContextMenu(null); }}>
                <IconFolderPlus size={15} />新建子文件夹
              </button>

              <div className="media-context-label">添加内容</div>
              <button type="button" role="menuitem" onClick={() => openAddModal('upload', contextMenu.folder.id)}>
                <IconUpload size={15} />上传到此文件夹
              </button>
              <button type="button" role="menuitem" onClick={() => openAddModal('link', contextMenu.folder.id)}>
                <IconLink size={15} />添加链接到此文件夹
              </button>
              {downloadsAvailable ? (
                <button type="button" role="menuitem" onClick={() => openAddModal('download', contextMenu.folder.id)}>
                  <IconCloudDownload size={15} />智能导入到此文件夹
                </button>
              ) : null}

              <div className="media-context-label">访问权限</div>
              <button type="button" role="menuitem"
                onClick={() => { setGrantSource({ type: 'group', id: contextMenu.folder.id, name: contextMenu.folder.name }); setContextMenu(null); }}>
                <IconKey size={15} />{grantLabel}
              </button>

              <div className="media-context-label">管理</div>
              <button type="button" role="menuitem"
                onClick={() => { setMoveModal({ type: 'group', id: contextMenu.folder.id, name: contextMenu.folder.name, groupId: contextMenu.folder.parentId || '' }); setContextMenu(null); }}>
                <IconFolderTree size={15} />移动到其他文件夹
              </button>
              <button type="button" role="menuitem"
                onClick={() => { setGroupModal({ mode: 'edit', id: contextMenu.folder.id, name: contextMenu.folder.name, parentId: contextMenu.folder.parentId, stages: groupStages(contextMenu.folder) }); setContextMenu(null); }}>
                <IconPencil size={15} />重命名文件夹
              </button>
              <button type="button" role="menuitem" className="danger"
                onClick={() => { setDeleteGroup({ ...contextMenu.folder, count: folderCounts.get(contextMenu.folder.id) || 0 }); setContextMenu(null); }}>
                <IconTrash size={15} />删除文件夹
              </button>
            </>
          ) : contextMenu.kind === 'item' ? (
            <>
              <div className="media-context-label">浏览</div>
              <button type="button" role="menuitem"
                onClick={() => { const item = contextMenu.item; setContextMenu(null); openItem(item); }}>
                {contextMenu.item.source === 'link' ? <IconExternal size={15} /> : <IconPlay size={15} />}
                {contextMenu.item.source === 'link' ? '打开链接' : '播放文件'}
              </button>

              <div className="media-context-label">访问权限</div>
              <button type="button" role="menuitem"
                onClick={() => { setGrantSource({ type: 'item', id: contextMenu.item.id, name: contextMenu.item.title }); setContextMenu(null); }}>
                <IconKey size={15} />{grantLabel}
              </button>

              <div className="media-context-label">管理</div>
              <button type="button" role="menuitem"
                onClick={() => { setMoveModal({ type: 'item', id: contextMenu.item.id, name: contextMenu.item.title, groupId: contextMenu.item.groupId || '' }); setContextMenu(null); }}>
                <IconFolderTree size={15} />移动到其他文件夹
              </button>
              <button type="button" role="menuitem"
                onClick={() => { setEditItem(contextMenu.item); setContextMenu(null); }}>
                <IconPencil size={15} />编辑信息
              </button>
              <button type="button" role="menuitem" className="danger"
                onClick={() => { setDeleteItem(contextMenu.item); setContextMenu(null); }}>
                <IconTrash size={15} />删除文件
              </button>
            </>
          ) : (
            <>
              <div className="media-context-label">新建</div>
              <button type="button" role="menuitem"
                onClick={() => { setGroupModal({ mode: 'create', name: '', parentId: contextMenu.folderId, stages: defaultStages(contextMenu.folderId) }); setContextMenu(null); }}>
                <IconFolderPlus size={15} />新建文件夹
              </button>

              <div className="media-context-label">添加内容</div>
              <button type="button" role="menuitem" onClick={() => openAddModal('upload', contextMenu.folderId)}>
                <IconUpload size={15} />上传文件
              </button>
              <button type="button" role="menuitem" onClick={() => openAddModal('link', contextMenu.folderId)}>
                <IconLink size={15} />添加链接
              </button>
              {downloadsAvailable ? (
                <button type="button" role="menuitem" onClick={() => openAddModal('download', contextMenu.folderId)}>
                  <IconCloudDownload size={15} />智能导入
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {groupModal ? (
        <Modal title={groupModal.mode === 'create' ? '新建文件夹' : '重命名文件夹'} onClose={() => setGroupModal(null)}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini" onClick={() => setGroupModal(null)}>取消</button>
            <button type="button" className="btn pri mini" onClick={saveGroup} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
          </div>}>
          <label className="f"><span>文件夹名称</span>
            <input className="i" value={groupModal.name} maxLength={60} autoFocus
              onChange={(e) => setGroupModal({ ...groupModal, name: e.target.value })}
              placeholder={groupModal.mode === 'create' ? '例如：儿歌、历史纪录片' : ''} />
          </label>
          <div className="f">
            <span>学段（可多选）</span>
            <div className="chips td-stage-picker" role="group" aria-label="文件夹学段">
              <button type="button" className={!groupModal.stages?.length ? 'on' : ''}
                onClick={() => setGroupModal({ ...groupModal, stages: [] })}>
                通用
              </button>
              {READING_BANDS.map((band) => (
                <button type="button" key={band}
                  className={(groupModal.stages || []).includes(band) ? 'on' : ''}
                  onClick={() => setGroupModal({
                    ...groupModal,
                    stages: toggleStage(groupModal.stages || [], band),
                  })}>
                  {band}
                </button>
              ))}
            </div>
          </div>
          {groupModal.mode === 'create' ? (
            <p className="hint">
              将创建在：{groupModal.parentId ? (groupMap.get(groupModal.parentId)?.name || '当前文件夹') : `全部${meta.label}`} 下。
              文件夹可以无限嵌套，也可以把文件夹或文件直接拖进另一个文件夹。学段可多选，「通用」表示所有学段可见；子文件夹默认继承父级学段。
            </p>
          ) : <p className="hint">重命名或调整学段不会影响其中的文件夹和文件。</p>}
        </Modal>
      ) : null}

      {deleteGroup ? (
        <Modal title="删除文件夹"
          onClose={() => { if (!busy) setDeleteGroup(null); }}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini" disabled={busy}
              onClick={() => setDeleteGroup(null)}>取消</button>
            <button type="button" className={`btn ${deleteMode === 'purge' ? 'danger' : 'pri'} mini`}
              disabled={busy} onClick={removeGroup}>
              {busy ? '处理中…' : (deleteMode === 'purge' ? '删除全部内容' : '仅删除文件夹')}
            </button>
          </div>}>
          <p className="media-delete-lead">
            「<b>{deleteGroup.name}</b>」中有 <b>{deleteStats.subfolders}</b> 个子文件夹、<b>{deleteStats.files}</b> 个文件。请选择处理方式：
          </p>
          <div className="media-delete-options" role="radiogroup" aria-label="文件夹删除方式">
            <label className={`media-delete-option${deleteMode === 'keep' ? ' on' : ''}`}>
              <input type="radio" name="media-delete-mode" value="keep"
                checked={deleteMode === 'keep'} onChange={() => setDeleteMode('keep')} />
              <span className="media-delete-option-icon"><IconFolder size={16} /></span>
              <span className="media-delete-option-copy">
                <b>保留里面的内容</b>
                <span>{deleteStats.parent
                  ? `子文件夹和文件会移到上一级「${deleteStats.parent.name}」，不会删除任何内容。`
                  : '子文件夹和文件会留在根目录，不会删除任何内容。'}</span>
              </span>
            </label>
            <label className={`media-delete-option danger${deleteMode === 'purge' ? ' on' : ''}`}>
              <input type="radio" name="media-delete-mode" value="purge"
                checked={deleteMode === 'purge'} onChange={() => setDeleteMode('purge')} />
              <span className="media-delete-option-icon"><IconTrash size={16} /></span>
              <span className="media-delete-option-copy">
                <b>删除文件夹及全部内容</b>
                <span>{deleteStats.files || deleteStats.subfolders
                  ? `连同 ${deleteStats.subfolders} 个子文件夹和 ${deleteStats.files} 个文件一起永久删除，无法恢复。`
                  : '这个文件夹目前是空的，删除后无法恢复。'}</span>
              </span>
            </label>
          </div>
          {deleteMode === 'purge' && (deleteStats.files || deleteStats.subfolders) ? (
            <p className="media-delete-warning">
              <IconAlert size={14} />会先删除所有子文件夹和文件，再删除当前文件夹，请确认不再需要这些内容。
            </p>
          ) : null}
        </Modal>
      ) : null}

      {addModal === 'upload' ? (
        <UploadModal kind={kind} meta={meta} groupOptions={groupOptions} defaultGroup={addTarget}
          onClose={() => setAddModal('')} onDone={() => { setAddModal(''); refresh(); }} />
      ) : null}

      {addModal === 'link' ? (
        <LinkModal kind={kind} meta={meta} groupOptions={groupOptions} defaultGroup={addTarget}
          onClose={() => setAddModal('')} onDone={() => { setAddModal(''); refresh(); }} />
      ) : null}

      {addModal === 'download' ? (
        <DownloadModal kind={kind} meta={meta} groupOptions={groupOptions} defaultGroup={addTarget}
          available={downloadsAvailable}
          onToolsChanged={loadMeta}
          onClose={() => setAddModal('')}
          onDone={(created) => { setAddModal(''); setJobCollapsed(false); setJob(created); refresh(); }} />
      ) : null}

      {folderDetail && folderDetailData ? (() => {
        const fmtSize = (bytes) => {
          if (!bytes || bytes < 1) return '0 B';
          const units = ['B', 'KB', 'MB', 'GB'];
          let v = bytes, u = 0;
          while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
          return `${v.toFixed(u ? 1 : 0)} ${units[u]}`;
        };
        const d = folderDetailData;
        return (
          <Modal title={`文件夹详情 · ${d.name}`} onClose={() => { setFolderDetail(null); setFolderDetailData(null); }}>
            <div style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 14px', fontSize: '.82rem' }}>
                <span className="muted">名称</span><b>{d.name}</b>
                {d.parentName ? <><span className="muted">上级文件夹</span><span>{d.parentName}</span></> : null}
                <span className="muted">类型</span><span>{d.kind === 'reading' ? '课外书' : d.kind === 'music' ? '音乐' : d.kind === 'video' ? '视频' : d.kind}</span>
                {d.stages && d.stages.length ? <><span className="muted">学段</span><span>{d.stages.join('、')}</span></> : null}
                <span className="muted">创建时间</span><span>{d.createdAt ? new Date(d.createdAt).toLocaleString('zh-CN', { hour12: false }) : ''}</span>
              </div>
              <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 10 }}>
                <b style={{ fontSize: '.8rem' }}>内容统计</b>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6, fontSize: '.8rem' }}>
                  <span>子文件夹 {d.directFolders} 个</span>
                  <span>文件 {d.directItems} 个</span>
                  {d.musicCount ? <span>音乐 {d.musicCount} 首</span> : null}
                  {d.videoCount ? <span>视频 {d.videoCount} 个</span> : null}
                  {d.readingCount ? <span>课外书 {d.readingCount} 本</span> : null}
                  <span>总容量 {fmtSize(d.totalSize)}</span>
                </div>
                <p className="muted" style={{ margin: '4px 0 0', fontSize: '.72rem' }}>统计含全部子文件夹。</p>
              </div>
              <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 10 }}>
                <b style={{ fontSize: '.8rem' }}>授权对象</b>
                {d.grants.learnerNames.length || d.grants.classNames.length ? (
                  <div style={{ marginTop: 6, fontSize: '.8rem' }}>
                    {d.grants.learnerNames.length ? (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                        {d.grants.learnerNames.map((l) => (
                          <span key={l.id} style={{
                            display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px 3px 4px',
                            border: '1px solid var(--rule)', borderRadius: 999, background: 'var(--paper-2)', fontSize: '.76rem',
                          }}>
                            <span style={{
                              width: 20, height: 20, borderRadius: '50%', background: 'var(--pen)', color: 'var(--on-pen, #fff)',
                              display: 'grid', placeItems: 'center', fontSize: '.58rem', flex: 'none', overflow: 'hidden',
                            }}>
                              {l.avatar ? <img src={l.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : l.initial}
                            </span>
                            {l.name}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {d.grants.classNames.length ? <p style={{ margin: '4px 0 0' }}>班级：{d.grants.classNames.map((c) => c.name).join('、')}</p> : null}
                  </div>
                ) : <p className="muted" style={{ margin: '6px 0 0', fontSize: '.78rem' }}>尚未授权给任何孩子或班级。</p>}
              </div>
            </div>
          </Modal>
        );
      })() : null}

      {grantSource ? (
        <GrantModal source={grantSource} mode={mode}
          onClose={() => setGrantSource(null)}
          onDone={() => { setGrantSource(null); refresh(); }} />
      ) : null}

      {editItem ? (
        <EditItemModal item={editItem} groupOptions={groupOptions}
          onClose={() => setEditItem(null)} onDone={() => { setEditItem(null); refresh(); }} />
      ) : null}

      {deleteItem ? (
        <ConfirmDialog title="删除内容"
          message={`删除「${deleteItem.title}」？${deleteItem.hasFile ? '服务器上的媒体文件也会一并删除。' : ''}此操作不可恢复。`}
          confirmText="删除" danger busy={busy}
          onCancel={() => setDeleteItem(null)} onConfirm={removeItem} />
      ) : null}

      {moveCheck ? (
        <MoveCheckModal info={moveCheck} busy={busy}
          onCancel={() => setMoveCheck(null)} onConfirm={(keep) => applyMove(moveCheck, keep)} />
      ) : null}

      {moveModal ? (
        <MoveItemModal info={moveModal} groups={groups} busy={busy}
          excludeIds={moveModal.type === 'group'
            ? (() => { const s = descendantIds(groups, moveModal.id); s.add(moveModal.id); return s; })()
            : null}
          rootLabel={`全部${meta.label}（根目录）`}
          onCancel={() => setMoveModal(null)} onConfirm={handleMoveConfirm} />
      ) : null}

      {batchModal?.type === 'move' ? (
        <BatchMoveModal count={selCount} entries={batchEntries()} groups={groups} busy={batchBusy}
          excludeIds={(() => {
            const s = new Set();
            sel.folders.forEach((id) => { descendantIds(groups, id).forEach((x) => s.add(x)); s.add(id); });
            return s;
          })()}
          rootLabel={`全部${meta.label}（根目录）`}
          onCancel={() => setBatchModal(null)}
          onConfirm={(target, keep, losing) => applyBatchMove(target, keep, losing)} />
      ) : null}

      {batchModal?.type === 'grant' ? (
        <BatchGrantModal count={selCount} isSchool={isSchool} busy={batchBusy}
          onCancel={() => setBatchModal(null)}
          onConfirm={(payload) => applyBatchGrants(payload)} />
      ) : null}

      {batchModal?.type === 'delete' ? (
        <BatchDeleteModal folders={sel.folders.size} items={sel.items.size} busy={batchBusy}
          onCancel={() => setBatchModal(null)}
          onConfirm={(folderMode) => applyBatchDelete(folderMode)} />
      ) : null}

      {player ? (
        <Modal wide title={player.title} onClose={() => setPlayer(null)}>
          <div className="media-player">
            {player.kind === 'video' ? (
              <video controls autoPlay playsInline src={api.mediaFileUrl(player.id)} />
            ) : (
              <div className="media-audio-player">
                <span className="media-audio-icon"><IconMusic size={28} /></span>
                <audio controls autoPlay src={api.mediaFileUrl(player.id)} />
              </div>
            )}
            <p className="muted">{player.description || `${SOURCE_LABEL[player.source] || player.source}${player.fileSize ? ` · ${fmtSize(player.fileSize)}` : ''}`}</p>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function UploadModal({ kind, meta, groupOptions, defaultGroup, onClose, onDone }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [groupId, setGroupId] = useState(defaultGroup || '');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!file) { toast(`请选择${meta.noun}文件`); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('kind', kind);
      form.append('title', title.trim());
      form.append('groupId', groupId);
      form.append('description', description.trim());
      form.append('file', file);
      await api.uploadMedia(form);
      toast('已上传');
      onDone();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`上传${meta.noun}`} onClose={onClose}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>{busy ? '上传中…' : '上传'}</button>
      </div>}>
      <label className="f"><span>{meta.noun}文件</span>
        <input className="i" type="file" accept={meta.accept}
          onChange={(e) => {
            const f = e.target.files?.[0] || null;
            setFile(f);
            if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ''));
          }} />
      </label>
      <label className="f"><span>标题</span>
        <input className="i" value={title} maxLength={160} placeholder="留空则用文件名"
          onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="f"><span>分组</span>
        <Select value={groupId} onChange={setGroupId} ariaLabel="分组" options={groupOptions} />
      </label>
      <label className="f"><span>说明</span>
        <textarea className="i" value={description} maxLength={1000} placeholder="选填"
          onChange={(e) => setDescription(e.target.value)} />
      </label>
      <p className="hint">单个文件最大 2GB。文件保存在本机媒体目录，删除条目时一并删除。</p>
    </Modal>
  );
}

function LinkModal({ kind, meta, groupOptions, defaultGroup, onClose, onDone }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [groupId, setGroupId] = useState(defaultGroup || '');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!title.trim()) { toast('请填写标题'); return; }
    if (!/^https?:\/\//i.test(url.trim())) { toast('请填写 http 或 https 链接'); return; }
    setBusy(true);
    try {
      await api.createMediaLink({ kind, title: title.trim(), url: url.trim(), groupId, description: description.trim() });
      toast('已添加');
      onDone();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`添加${meta.noun}链接`} onClose={onClose}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>{busy ? '保存中…' : '添加'}</button>
      </div>}>
      <label className="f"><span>标题</span>
        <input className="i" value={title} maxLength={160} placeholder="例如：央视纪录片《航拍中国》"
          onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="f"><span>链接</span>
        <input className="i" value={url} maxLength={2000} placeholder="https://..."
          onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label className="f"><span>分组</span>
        <Select value={groupId} onChange={setGroupId} ariaLabel="分组" options={groupOptions} />
      </label>
      <label className="f"><span>说明</span>
        <textarea className="i" value={description} maxLength={1000} placeholder="选填"
          onChange={(e) => setDescription(e.target.value)} />
      </label>
      <p className="hint">外链条目只保存地址，点击后直接打开原网站，不会下载文件。</p>
    </Modal>
  );
}

function DownloadModal({ kind, meta, groupOptions, defaultGroup, available, onToolsChanged, onClose, onDone }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState(kind === 'music' ? 'audio' : 'video');
  const [title, setTitle] = useState('');
  const [groupId, setGroupId] = useState(defaultGroup || '');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('input'); // input | single | playlist | select
  const [singleInfo, setSingleInfo] = useState(null);
  const [playlist, setPlaylist] = useState(null);
  const [selectedEpisodes, setSelectedEpisodes] = useState([]);
  const [tools, setTools] = useState(null);
  const [installing, setInstalling] = useState(false);
  const [installStarting, setInstallStarting] = useState(false);
  const [installLog, setInstallLog] = useState([]);

  useEffect(() => {
    let alive = true;
    api.mediaToolsStatus().then((out) => {
      if (!alive) return;
      setTools(out);
      setInstallLog(out.job?.log || []);
      if (out.job?.status === 'running') setInstalling(true);
    }).catch(() => { /* 依赖状态读取失败时仍保留直链导入 */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!installing) return undefined;
    let alive = true;
    let timer = null;
    const poll = async () => {
      try {
        const out = await api.mediaToolsStatus();
        if (!alive) return;
        setTools(out);
        setInstallLog(out.job?.log || []);
        if (!out.job) {
          setInstalling(false);
          toast('安装状态已丢失，请重新点击安装');
          return;
        }
        if (out.job?.status === 'done') {
          setInstalling(false);
          toast('智能导入依赖已安装完成');
          onToolsChanged?.();
          return;
        }
        if (out.job?.status === 'failed') {
          setInstalling(false);
          toast(out.job.error || '依赖安装失败，请查看安装日志');
          return;
        }
      } catch { /* 安装进程仍在跑时继续轮询 */ }
      if (alive) timer = setTimeout(poll, 1500);
    };
    poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [installing, toast, onToolsChanged]);

  async function installTools() {
    if (installing || installStarting) return;
    setInstallStarting(true);
    setInstallLog(['正在启动安装…']);
    try {
      const out = await api.installMediaTools();
      setInstallLog(out.job?.log || []);
      if (out.started) {
        setInstalling(true);
      } else {
        const next = await api.mediaToolsStatus().catch(() => null);
        if (next) setTools(next);
        toast(out.job?.error || '无法自动安装，请按页面提示在服务器手动安装');
      }
    } catch (e) {
      toast(e.message);
    } finally {
      setInstallStarting(false);
    }
  }

  function resetCheck() {
    setPhase('input');
    setSingleInfo(null);
    setPlaylist(null);
    setSelectedEpisodes([]);
  }

  function changeUrl(value) {
    setUrl(value);
    if (phase !== 'input') resetCheck();
  }

  async function inspectLink() {
    if (!/^https?:\/\//i.test(url.trim())) { toast('请填写 http 或 https 链接'); return; }
    setBusy(true);
    setPhase('checking');
    try {
      const out = await api.inspectMediaDownload({ kind, url: url.trim() });
      if (out.type === 'playlist') {
        setPlaylist(out);
        setSelectedEpisodes((out.episodes || []).map((episode) => episode.index));
        setPhase('playlist');
      } else {
        setSingleInfo(out);
        if (!title.trim() && out.title) setTitle(out.title);
        setPhase('single');
      }
    } catch (e) {
      toast(e.message);
      setPhase('input');
    } finally { setBusy(false); }
  }

  async function submit(choice = 'single', episodeIndexes = []) {
    if (!/^https?:\/\//i.test(url.trim())) { toast('请填写 http 或 https 链接'); return; }
    if (choice === 'selected' && !episodeIndexes.length) { toast('请至少选择一集'); return; }
    setBusy(true);
    try {
      const created = await api.mediaDownload({
        kind, url: url.trim(), mode, title: title.trim(), groupId,
        playlistChoice: choice,
        ...(choice === 'selected' ? { episodeIndexes } : {}),
      });
      onDone(created);
    } catch (e) {
      if (e.status === 409 && e.data?.error === 'playlist_detected' && e.data.playlist) {
        const next = e.data.playlist;
        setPlaylist(next);
        setSelectedEpisodes((next.episodes || []).map((episode) => episode.index));
        setPhase('playlist');
      } else {
        toast(e.message);
      }
    } finally { setBusy(false); }
  }

  const episodeIndexes = (playlist?.episodes || []).map((episode) => episode.index);
  const selectedSet = new Set(selectedEpisodes);
  const selectedCount = selectedSet.size;

  function toggleEpisode(index) {
    setSelectedEpisodes((current) => (
      current.includes(index) ? current.filter((value) => value !== index) : [...current, index].sort((a, b) => a - b)
    ));
  }

  function selectAllEpisodes() { setSelectedEpisodes(episodeIndexes); }
  function invertEpisodes() {
    setSelectedEpisodes(episodeIndexes.filter((index) => !selectedSet.has(index)));
  }

  const ytdlpMissing = tools ? !tools.ytdlp?.available : !available;
  const ffmpegMissing = Boolean(tools && !tools.ffmpeg?.available);
  const missingTools = [
    ytdlpMissing ? 'yt-dlp' : '',
    ffmpegMissing ? 'ffmpeg' : '',
  ].filter(Boolean);
  const missingLabel = missingTools.join(' 与 ');
  const toolWarningText = ytdlpMissing
    ? '直链文件仍可下载；B 站等网页地址需要 yt-dlp 解析，音频提取和视频合并还需要 ffmpeg。'
    : '网页视频仍可导入，但音频提取和最佳画质合并需要 ffmpeg。';

  let footer;
  if (phase === 'playlist') {
    footer = (
      <div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
        <button type="button" className="btn ghost mini" onClick={() => submit('single')} disabled={busy}>
          下载当前{meta.noun}
        </button>
        <button type="button" className="btn ghost mini" onClick={() => setPhase('select')} disabled={busy}>
          选择下载内容
        </button>
        <button type="button" className="btn pri mini" onClick={() => submit('all')} disabled={busy}>
          {busy ? '提交中…' : `下载全部 ${playlist.count} 集`}
        </button>
      </div>
    );
  } else if (phase === 'select') {
    footer = (
      <div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
        <button type="button" className="btn ghost mini" onClick={() => setPhase('playlist')} disabled={busy}>返回</button>
        <button type="button" className="btn pri mini" disabled={busy || !selectedCount}
          onClick={() => submit('selected', selectedEpisodes)}>
          {busy ? '提交中…' : `开始下载所选（${selectedCount} 集）`}
        </button>
      </div>
    );
  } else if (phase === 'single') {
    footer = (
      <div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
        <button type="button" className="btn ghost mini" onClick={inspectLink} disabled={busy}>重新检查</button>
        <button type="button" className="btn pri mini" onClick={() => submit('single')} disabled={busy}>
          {busy ? '提交中…' : `开始下载${meta.noun}`}
        </button>
      </div>
    );
  } else {
    footer = (
      <div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={inspectLink} disabled={busy}>
          {busy || phase === 'checking' ? '检查中…' : '检查链接'}
        </button>
      </div>
    );
  }

  return (
    <Modal wide title="智能导入" onClose={onClose} footer={footer}>
      {missingTools.length ? (
        <div className="import-tool-card">
          <span className="import-tool-card-icon"><IconAlert size={18} /></span>
          <div className="import-tool-card-body">
            <div className="import-tool-card-head">
              <b>{missingTools.length > 1 ? '智能导入依赖未安装' : `服务器未安装 ${missingLabel}`}</b>
              <span className="pill warn">{missingTools.length > 1 ? missingLabel : '需要安装'}</span>
            </div>
            <p>{toolWarningText}</p>
            <div className="import-tool-actions">
              <button type="button" className="btn pri mini" onClick={installTools}
                disabled={installing || installStarting || tools?.canInstall === false}>
                {installing || installStarting ? '安装中…' : tools?.canInstall === false ? '需手动安装' : '安装依赖'}
              </button>
              {tools?.installer ? (
                <span className="import-tool-meta">将使用 {tools.installer} 安装，可能需要几分钟</span>
              ) : null}
            </div>
            {installing || installStarting ? <p className="import-tool-status" role="status">正在服务器安装，请保持页面打开…</p> : null}
            {!installing && !installStarting && tools?.job?.status === 'failed' ? (
              <p className="import-tool-error">{tools.job.error}</p>
            ) : null}
            {(installing || installStarting || tools?.job?.status === 'failed') && installLog.length ? (
              <pre className="import-tool-log">{installLog.slice(-6).join('\n')}</pre>
            ) : null}
            {tools?.canInstall === false || tools?.job?.status === 'failed' ? (
              <div className="import-tool-manual">
                请在服务器执行：<code>{tools?.manualCommand || 'brew install yt-dlp ffmpeg'}</code>
                <div className="import-tool-manual-actions">
                  <ServiceRestartButton />
                  <span>安装完成后点击“重启服务”，让新依赖生效。</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {phase === 'single' && singleInfo ? (
        <div className="import-result">
          <span className="import-result-icon"><IconCloudDownload size={18} /></span>
          <div className="import-result-copy">
            <b>已识别为单个{meta.noun}</b>
            <span>{singleInfo.title || '将按当前链接导入'} {singleInfo.duration ? `· ${fmtDuration(singleInfo.duration)}` : ''}</span>
            {singleInfo.message ? <p>{singleInfo.message}</p> : null}
          </div>
          <span className="pill ok">单个</span>
        </div>
      ) : null}

      {phase === 'playlist' && playlist ? (
        <div className="import-result playlist">
          <span className="import-result-icon"><IconPlay size={18} /></span>
          <div className="import-result-copy">
            <b>发现剧集：{playlist.title}</b>
            <span>共 {playlist.count} 集。可以下载全部、只下载当前{meta.noun}，或自己选择要导入的集数。</span>
          </div>
          <span className="pill pen">{playlist.count} 集</span>
        </div>
      ) : null}

      {phase === 'select' && playlist ? (
        <section className="import-episodes">
          <div className="import-episodes-head">
            <div>
              <b>{playlist.title}</b>
              <span>已选 {selectedCount} / {playlist.count} 集</span>
            </div>
            <div className="import-episodes-actions">
              <button type="button" className="btn ghost mini" onClick={selectAllEpisodes}>全选</button>
              <button type="button" className="btn ghost mini" onClick={invertEpisodes}>反选</button>
            </div>
          </div>
          <div className="import-episode-list">
            {playlist.episodes.map((episode) => (
              <label className={`import-episode${selectedSet.has(episode.index) ? ' on' : ''}`} key={episode.index}>
                <input type="checkbox" checked={selectedSet.has(episode.index)}
                  onChange={() => toggleEpisode(episode.index)} />
                <span className="import-episode-no">{String(episode.index).padStart(2, '0')}</span>
                <span className="import-episode-title" title={episode.title}>{episode.title || `第 ${episode.index} 集`}</span>
                {episode.duration ? <span className="import-episode-duration">{fmtDuration(episode.duration)}</span> : null}
              </label>
            ))}
          </div>
        </section>
      ) : null}

      <label className="f"><span>地址</span>
        <input className="i" value={url} maxLength={2000} placeholder="网页地址或直接文件地址"
          onChange={(e) => changeUrl(e.target.value)} />
      </label>
      {kind === 'video' ? (
        <label className="f"><span>保存为</span>
          <Select value={mode} onChange={setMode} ariaLabel="保存形式"
            options={[
              { value: 'video', label: '视频（含画面）' },
              { value: 'audio', label: '仅音频（提取声音）' },
            ]} />
        </label>
      ) : (
        <p className="hint">音乐库只保存音频；提供视频地址时会自动提取声音。</p>
      )}
      <label className="f"><span>标题</span>
        <input className="i" value={title} maxLength={160} placeholder="留空则自动识别"
          onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="f"><span>分组</span>
        <Select value={groupId} onChange={setGroupId} ariaLabel="分组" options={groupOptions} />
      </label>
      <p className="hint">先检查链接。直链（.mp3/.mp4 等）直接导入；网页地址交给 yt-dlp 解析。剧集可选全部、当前或指定集数。请确保下载内容拥有合法使用权。</p>
    </Modal>
  );
}


function GrantModal({ source, mode, onClose, onDone }) {
  const toast = useToast();
  const isSchool = mode === 'school';
  const [learners, setLearners] = useState([]);
  const [classes, setClasses] = useState([]);
  const [learnerIds, setLearnerIds] = useState([]);
  const [classIds, setClassIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.learners().catch(() => []),
      isSchool ? api.learnerGroups().catch(() => ({ groups: [] })) : Promise.resolve({ groups: [] }),
      api.mediaGrants(source.type, source.id).catch(() => ({ learnerIds: [], classIds: [] })),
    ]).then(([list, groupData, grants]) => {
      if (!alive) return;
      setLearners(list || []);
      setClasses(groupData?.groups || []);
      setLearnerIds(grants.learnerIds || []);
      setClassIds(grants.classIds || []);
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [source.type, source.id, isSchool]);

  function toggle(list, setList, id) {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  async function save() {
    setBusy(true);
    try {
      await api.saveMediaGrants({
        sourceType: source.type, sourceId: source.id,
        learnerIds, classIds: isSchool ? classIds : [],
      });
      toast('授权已保存');
      onDone();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  const classOptions = new Map(classes.map((g) => [g.id, g]));
  return (
    <Modal title={`授权 · ${source.name}`} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={save} disabled={busy || loading}>{busy ? '保存中…' : '保存授权'}</button>
      </div>}>
      {loading ? <p className="muted">正在读取授权信息…</p> : (
        <>
          <p className="hint">
            授权后，选中的{isSchool ? '孩子或班级' : '孩子'}才能在孩子的「影音」里看到{source.type === 'group' ? '这个分组（含子分组）' : '这条内容'}。
            分组授权对之后新加入的内容同样生效；未授权的内容不会出现在孩子端。
          </p>
          <div className="f">
            <span>{isSchool ? '按学生授权' : '按孩子授权'}</span>
            <button type="button" className="btn ghost mini" style={{ marginLeft: 'auto' }}
              onClick={() => setLearnerIds(learnerIds.length === learners.length ? [] : learners.map((l) => l.id))}>
              {learnerIds.length === learners.length ? '取消全选' : '全选'}
            </button>
            <div className="check-list">
              {learners.map((l) => {
                const cls = l.groupId ? classOptions.get(l.groupId) : null;
                const on = learnerIds.includes(l.id);
                return (
                  <button key={l.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                    onClick={() => toggle(learnerIds, setLearnerIds, l.id)}>
                    {l.name}{isSchool && cls ? ` · ${cls.name}` : ''}
                  </button>
                );
              })}
              {!learners.length ? <span className="muted">还没有{isSchool ? '学生' : '孩子'}。</span> : null}
            </div>
          </div>
          {isSchool ? (
            <div className="f">
              <span>按班级授权</span>
              <div className="check-list">
                {classes.map((g) => {
                  const on = classIds.includes(g.id);
                  return (
                    <button key={g.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                      onClick={() => toggle(classIds, setClassIds, g.id)}>
                      {g.grade ? `${g.grade} · ` : ''}{g.name} · {g.learnerCount || 0} 人
                    </button>
                  );
                })}
                {!classes.length ? <span className="muted">还没有班级。</span> : null}
              </div>
            </div>
          ) : null}
        </>
      )}
    </Modal>
  );
}

/** 移动授权冲突确认：列出会失去访问的孩子，可选择在移动后的内容上保留授权。 */
function MoveCheckModal({ info, busy, onCancel, onConfirm }) {
  const [keep, setKeep] = useState(true);
  return (
    <Modal title="移动会影响孩子的访问范围" onClose={onCancel}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onCancel}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy}
          onClick={() => onConfirm(keep)}>{busy ? '移动中…' : '确认移动'}</button>
      </div>}>
      <p className="hint">
        「<b>{info.sourceName}</b>」移动到「{info.targetName}」后，目标文件夹没有授权给以下孩子，他们将看不到它：
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0 12px' }}>
        {info.losing.map((l) => (
          <span key={l.id} style={{
            display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px 3px 4px',
            border: '1px solid var(--rule)', borderRadius: 999, background: 'var(--paper-2)', fontSize: '.76rem',
          }}>
            <span style={{
              width: 20, height: 20, borderRadius: '50%', background: 'var(--pen)', color: 'var(--on-pen, #fff)',
              display: 'grid', placeItems: 'center', fontSize: '.58rem', flex: 'none', overflow: 'hidden',
            }}>
              {l.avatar ? <img src={l.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : l.initial}
            </span>
            {l.name}
          </span>
        ))}
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', fontSize: '.82rem' }}>
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} style={{ marginTop: 3 }} />
        <span>保留这些孩子的访问权限（移动后在「{info.sourceName}」上单独授权，不影响目标文件夹里的其他内容）</span>
      </label>
      {!keep ? (
        <p style={{ margin: '8px 0 0', fontSize: '.78rem', color: 'var(--danger, #c0392b)' }}>
          取消勾选后，这些孩子将立即失去对「{info.sourceName}」的访问。
        </p>
      ) : null}
    </Modal>
  );
}

/** 树形目标文件夹选择：子文件夹可展开/收起，用于移动弹窗。 */
function FolderTreeSelect({ groups, value, onChange, excludeIds, rootLabel, ariaLabel = '目标文件夹' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [expanded, setExpanded] = useState(() => new Set());
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  const childrenMap = useMemo(() => {
    const m = new Map();
    for (const g of groups) {
      if (excludeIds?.has(g.id)) continue;
      const pid = g.parentId || '';
      if (!m.has(pid)) m.set(pid, []);
      m.get(pid).push(g);
    }
    for (const list of m.values()) {
      list.sort((a, b) => (Number(a.sort) - Number(b.sort)) || a.name.localeCompare(b.name));
    }
    return m;
  }, [groups, excludeIds]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  function placeMenu() {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(Math.max(rect.width, 240), window.innerWidth - 16, 480);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
    const roomBelow = window.innerHeight - rect.bottom - 12;
    const roomAbove = rect.top - 12;
    const up = roomBelow < 200 && roomAbove > roomBelow;
    setPos(up
      ? { left, width, bottom: window.innerHeight - rect.top + 6, maxHeight: Math.min(300, roomAbove) }
      : { left, width, top: rect.bottom + 6, maxHeight: Math.min(300, Math.max(roomBelow, 160)) });
  }

  function openMenu() {
    if (open) { setOpen(false); return; }
    // 首次打开时展开当前值的祖先链，让选中项可见
    setExpanded((cur) => {
      const next = new Set(cur);
      const map = new Map(groups.map((g) => [g.id, g]));
      let cursor = value || '';
      let guard = 0;
      while (cursor && guard < 50) {
        const g = map.get(cursor);
        if (!g?.parentId) break;
        next.add(g.parentId);
        cursor = g.parentId;
        guard += 1;
      }
      return next;
    });
    placeMenu();
    setOpen(true);
  }

  const toggle = (id) => {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (g, depth) => {
    const kids = childrenMap.get(g.id) || [];
    const isOpen = expanded.has(g.id);
    const on = g.id === value;
    return (
      <div key={g.id}>
        <div className={`select-option tree-row${on ? ' selected' : ''}`} role="treeitem" aria-selected={on}
          aria-expanded={kids.length ? isOpen : undefined}
          style={{ paddingLeft: 9 + depth * 16 }}
          onClick={() => { onChange(g.id); setOpen(false); }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, minWidth: 0 }}>
            {kids.length ? (
              <button type="button" className={`tree-caret${isOpen ? ' open' : ''}`}
                aria-label={isOpen ? '收起子文件夹' : '展开子文件夹'}
                onClick={(e) => { e.stopPropagation(); toggle(g.id); }}>
                <IconChevronRight size={12} />
              </button>
            ) : <span className="tree-caret-space" />}
            <span>{g.name}</span>
          </span>
          {on ? <span className="tree-check" aria-hidden="true">✓</span> : null}
        </div>
        {isOpen && kids.length ? kids.map((k) => renderNode(k, depth + 1)) : null}
      </div>
    );
  };

  return (
    <>
      <button type="button" ref={btnRef} className="select-trigger" aria-haspopup="tree"
        aria-label={ariaLabel} aria-expanded={open} onClick={openMenu}>
        <span className="select-value">
          {value ? (groups.find((g) => g.id === value)?.name || '') : rootLabel}
        </span>
        <IconChevronDown size={15} className="select-caret" />
      </button>
      {open && pos ? createPortal(
        <div ref={menuRef} role="tree" aria-label={ariaLabel} className="select-menu tree-menu"
          style={pos} tabIndex={-1}>
          <div className={`select-option tree-row${value === '' ? ' selected' : ''}`} role="treeitem"
            aria-selected={value === ''}
            onClick={() => { onChange(''); setOpen(false); }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, minWidth: 0 }}>
              <span className="tree-caret-space" />
              <span>{rootLabel}</span>
            </span>
            {value === '' ? <span className="tree-check" aria-hidden="true">✓</span> : null}
          </div>
          {(childrenMap.get('') || []).map((g) => renderNode(g, 0))}
        </div>,
        document.body,
      ) : null}
    </>
  );
}

/** 右键菜单「移动到其他文件夹」：选目标 → 授权冲突检查 → 确认移动。 */
function MoveItemModal({ info, groups, excludeIds, rootLabel, busy, onCancel, onConfirm }) {
  const [target, setTarget] = useState('');
  const [conflict, setConflict] = useState(null); // { losing, targetName }
  const [keep, setKeep] = useState(true);
  const same = target === (info.groupId || '');

  async function go() {
    if (same || busy) return;
    if (!conflict) {
      const check = await api.mediaMoveCheck({ sourceType: info.type, sourceId: info.id, targetGroupId: target }).catch(() => null);
      if (check?.losing?.length) { setConflict(check); return; }
    }
    // 无冲突时不需要保留授权；有冲突才按勾选执行。
    onConfirm(target, conflict ? keep : false, conflict?.losing || []);
  }

  return (
    <Modal title={`移动到其他文件夹 · ${info.name}`} onClose={onCancel}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onCancel}>取消</button>
        <button type="button" className="btn pri mini" disabled={same || busy} onClick={go}>
          {busy ? '移动中…' : (conflict ? '确认移动' : '移动')}
        </button>
      </div>}>
      <label className="f"><span>目标文件夹</span>
        <FolderTreeSelect groups={groups} value={target} excludeIds={excludeIds} rootLabel={rootLabel}
          onChange={(v) => { setTarget(v); setConflict(null); }} />
      </label>
      {same ? <p className="hint">已选择当前位置，换个目标才能移动。</p> : null}
      {conflict ? (
        <div style={{
          border: '1px solid var(--rule)', borderRadius: 8, padding: '10px 12px',
          display: 'grid', gap: 8, fontSize: '.8rem', background: 'var(--paper-2)',
        }}>
          <b>移动会改变孩子的访问范围</b>
          <span>移动到「{conflict.targetName}」后，以下孩子将看不到「{info.name}」：</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {conflict.losing.map((l) => (
              <span key={l.id} style={{
                display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px 3px 4px',
                border: '1px solid var(--rule)', borderRadius: 999, background: 'var(--paper)', fontSize: '.76rem',
              }}>
                <span style={{
                  width: 20, height: 20, borderRadius: '50%', background: 'var(--pen)', color: 'var(--on-pen, #fff)',
                  display: 'grid', placeItems: 'center', fontSize: '.58rem', flex: 'none', overflow: 'hidden',
                }}>
                  {l.avatar ? <img src={l.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : l.initial}
                </span>
                {l.name}
              </span>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} style={{ marginTop: 3 }} />
            <span>保留这些孩子的访问权限（移动后在「{info.name}」上单独授权，不影响目标文件夹里的其他内容）</span>
          </label>
        </div>
      ) : null}
    </Modal>
  );
}

/** 批量移动：树形选目标 → 按项做授权冲突检查（并集）→ 确认执行。 */
function BatchMoveModal({ count, entries, groups, excludeIds, rootLabel, busy, onCancel, onConfirm }) {
  const [target, setTarget] = useState('');
  const [conflict, setConflict] = useState(null); // { losing, targetName }
  const [keep, setKeep] = useState(true);

  async function go() {
    if (busy) return;
    if (!conflict) {
      const losingMap = new Map();
      await Promise.all(entries.map(async (en) => {
        const check = await api.mediaMoveCheck({ sourceType: en.sourceType, sourceId: en.sourceId, targetGroupId: target }).catch(() => null);
        (check?.losing || []).forEach((l) => losingMap.set(l.id, l));
      }));
      if (losingMap.size) {
        const losing = [...losingMap.values()].sort((a, b) => a.name.localeCompare(b.name));
        setConflict({ losing, targetName: target ? (groups.find((g) => g.id === target)?.name || '目标文件夹') : rootLabel });
        return;
      }
    }
    onConfirm(target, conflict ? keep : false, conflict?.losing || []);
  }

  return (
    <Modal title={`批量移动 · ${count} 项`} onClose={onCancel}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onCancel}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={go}>
          {busy ? '移动中…' : (conflict ? '确认移动' : '移动')}
        </button>
      </div>}>
      <p className="hint">将把选中的 {count} 项移动到目标文件夹；之后新加入这些文件夹的内容同样按文件夹授权生效。</p>
      <label className="f"><span>目标文件夹</span>
        <FolderTreeSelect groups={groups} value={target} excludeIds={excludeIds} rootLabel={rootLabel}
          onChange={(v) => { setTarget(v); setConflict(null); }} />
      </label>
      {conflict ? (
        <div style={{
          border: '1px solid var(--rule)', borderRadius: 8, padding: '10px 12px',
          display: 'grid', gap: 8, fontSize: '.8rem', background: 'var(--paper-2)',
        }}>
          <b>移动会改变孩子的访问范围</b>
          <span>移动到「{conflict.targetName}」后，以下孩子将看不到部分选中的内容：</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {conflict.losing.map((l) => (
              <span key={l.id} style={{
                display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px 3px 4px',
                border: '1px solid var(--rule)', borderRadius: 999, background: 'var(--paper)', fontSize: '.76rem',
              }}>
                <span style={{
                  width: 20, height: 20, borderRadius: '50%', background: 'var(--pen)', color: 'var(--on-pen, #fff)',
                  display: 'grid', placeItems: 'center', fontSize: '.58rem', flex: 'none', overflow: 'hidden',
                }}>
                  {l.avatar ? <img src={l.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : l.initial}
                </span>
                {l.name}
              </span>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} style={{ marginTop: 3 }} />
            <span>保留这些孩子的访问权限（移动后在受影响的内容上单独授权）</span>
          </label>
        </div>
      ) : null}
    </Modal>
  );
}

/** 批量授权：统一追加或覆盖选中内容的授权对象。 */
function BatchGrantModal({ count, isSchool, busy, onCancel, onConfirm }) {
  const [learners, setLearners] = useState([]);
  const [classes, setClasses] = useState([]);
  const [learnerIds, setLearnerIds] = useState([]);
  const [classIds, setClassIds] = useState([]);
  const [applyMode, setApplyMode] = useState('append'); // append | replace
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.learners().catch(() => []),
      isSchool ? api.learnerGroups().catch(() => ({ groups: [] })) : Promise.resolve({ groups: [] }),
    ]).then(([list, groupData]) => {
      if (!alive) return;
      setLearners(list || []);
      setClasses(groupData?.groups || []);
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [isSchool]);

  const toggle = (list, setList, id) => setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const classOptions = new Map(classes.map((g) => [g.id, g]));

  return (
    <Modal title={`批量授权 · ${count} 项`} onClose={onCancel}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onCancel}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy || loading}
          onClick={() => onConfirm({ learnerIds, classIds: isSchool ? classIds : [], mode: applyMode })}>
          {busy ? '保存中…' : '保存授权'}
        </button>
      </div>}>
      <div className="f">
        <span>应用方式</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className={`btn mini ${applyMode === 'append' ? 'pri' : 'ghost'}`}
            onClick={() => setApplyMode('append')}>追加</button>
          <button type="button" className={`btn mini ${applyMode === 'replace' ? 'pri' : 'ghost'}`}
            onClick={() => setApplyMode('replace')}>覆盖</button>
        </div>
      </div>
      <p className="hint">追加＝在每个文件夹/文件的现有授权上加上本次选择；覆盖＝把每一项的授权统一替换为本次选择。</p>
      <div className="f">
        <span>{isSchool ? '按学生授权' : '按孩子授权'}</span>
        <button type="button" className="btn ghost mini" style={{ marginLeft: 'auto' }}
          onClick={() => setLearnerIds(learnerIds.length === learners.length ? [] : learners.map((l) => l.id))}>
          {learnerIds.length === learners.length ? '取消全选' : '全选'}
        </button>
        <div className="check-list">
          {learners.map((l) => {
            const cls = l.groupId ? classOptions.get(l.groupId) : null;
            const on = learnerIds.includes(l.id);
            return (
              <button key={l.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                onClick={() => toggle(learnerIds, setLearnerIds, l.id)}>
                {l.name}{isSchool && cls ? ` · ${cls.name}` : ''}
              </button>
            );
          })}
          {!learners.length ? <span className="muted">还没有{isSchool ? '学生' : '孩子'}。</span> : null}
        </div>
      </div>
      {isSchool ? (
        <div className="f">
          <span>按班级授权</span>
          <div className="check-list">
            {classes.map((g) => {
              const on = classIds.includes(g.id);
              return (
                <button key={g.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                  onClick={() => toggle(classIds, setClassIds, g.id)}>
                  {g.grade ? `${g.grade} · ` : ''}{g.name} · {g.learnerCount || 0} 人
                </button>
              );
            })}
            {!classes.length ? <span className="muted">还没有班级。</span> : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

/** 批量删除：文件永久删除；含文件夹时可选内容处理方式。 */
function BatchDeleteModal({ folders, items, busy, onCancel, onConfirm }) {
  const [folderMode, setFolderMode] = useState('keep'); // keep | purge
  return (
    <Modal title={`批量删除 · ${items + folders} 项`} onClose={onCancel}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onCancel}>取消</button>
        <button type="button" className="btn pri mini danger" disabled={busy}
          onClick={() => onConfirm(folderMode)}>{busy ? '删除中…' : '删除'}</button>
      </div>}>
      <p className="media-delete-lead">
        将删除 <b>{items}</b> 个文件{folders ? ` 和 ${folders} 个文件夹` : ''}，此操作不可恢复。
      </p>
      {folders ? (
        <div className="media-delete-options" role="radiogroup" aria-label="文件夹内容处理方式">
          <label className={`media-delete-option${folderMode === 'keep' ? ' on' : ''}`}>
            <input type="radio" name="media-batch-folder-mode" value="keep"
              checked={folderMode === 'keep'} onChange={() => setFolderMode('keep')} />
            <span className="media-delete-option-icon"><IconFolder size={16} /></span>
            <span className="media-delete-option-copy">
              <b>保留文件夹里的内容</b>
              <span>子文件夹和文件会移到上一级，不会删除。</span>
            </span>
          </label>
          <label className={`media-delete-option danger${folderMode === 'purge' ? ' on' : ''}`}>
            <input type="radio" name="media-batch-folder-mode" value="purge"
              checked={folderMode === 'purge'} onChange={() => setFolderMode('purge')} />
            <span className="media-delete-option-icon"><IconTrash size={16} /></span>
            <span className="media-delete-option-copy">
              <b>连同内容一起删除</b>
              <span>每个文件夹里的全部子文件夹和文件一并永久删除。</span>
            </span>
          </label>
        </div>
      ) : null}
    </Modal>
  );
}

function EditItemModal({ item, groupOptions, onClose, onDone }) {
  const toast = useToast();
  const [title, setTitle] = useState(item.title);
  const [groupId, setGroupId] = useState(item.groupId || '');
  const [description, setDescription] = useState(item.description || '');
  const [url, setUrl] = useState(item.url || '');
  const [busy, setBusy] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [conflict, setConflict] = useState(null); // { losing, targetName }
  const [keep, setKeep] = useState(true);

  async function submit() {
    if (!title.trim()) { toast('标题不能为空'); return; }
    setBusy(true);
    try {
      // 换了分组且目标授权范围更小时，先确认再移动，避免孩子突然看不到。
      if (!conflict && groupId !== (item.groupId || '')) {
        const check = await api.mediaMoveCheck({ sourceType: 'item', sourceId: item.id, targetGroupId: groupId || '' }).catch(() => null);
        if (check?.losing?.length) { setConflict(check); setBusy(false); return; }
      }
      await api.patchMediaItem(item.id, {
        title: title.trim(), groupId, description: description.trim(),
        ...(item.source === 'link' ? { url: url.trim() } : {}),
      });
      if (conflict && keep) {
        const cur = await api.mediaGrants('item', item.id).catch(() => ({ learnerIds: [], classIds: [] }));
        const learnerIds = Array.from(new Set([...(cur.learnerIds || []), ...conflict.losing.map((l) => l.id)]));
        await api.saveMediaGrants({ sourceType: 'item', sourceId: item.id, learnerIds, classIds: cur.classIds || [] });
        toast('已保存，并保留了这些孩子的访问权限');
      } else {
        toast('已保存');
      }
      onDone();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="编辑内容" onClose={onClose}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>
          {busy ? '保存中…' : (conflict ? '确认移动' : '保存')}
        </button>
      </div>}>
      <label className="f"><span>标题</span>
        <input className="i" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
      </label>
      {item.source === 'link' ? (
        <label className="f"><span>链接</span>
          <input className="i" value={url} maxLength={2000} onChange={(e) => setUrl(e.target.value)} />
        </label>
      ) : null}
      <label className="f"><span>分组</span>
        <Select value={groupId} ariaLabel="分组" options={groupOptions}
          onChange={(v) => { setGroupId(v); setConflict(null); }} />
      </label>
      {conflict ? (
        <div style={{
          border: '1px solid var(--rule)', borderRadius: 8, padding: '10px 12px',
          display: 'grid', gap: 8, fontSize: '.8rem', background: 'var(--paper-2)',
        }}>
          <b>移动会改变孩子的访问范围</b>
          <span>移动到「{conflict.targetName}」后，以下孩子将看不到这条内容：</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {conflict.losing.map((l) => (
              <span key={l.id} style={{
                display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px 3px 4px',
                border: '1px solid var(--rule)', borderRadius: 999, background: 'var(--paper)', fontSize: '.76rem',
              }}>
                <span style={{
                  width: 20, height: 20, borderRadius: '50%', background: 'var(--pen)', color: 'var(--on-pen, #fff)',
                  display: 'grid', placeItems: 'center', fontSize: '.58rem', flex: 'none', overflow: 'hidden',
                }}>
                  {l.avatar ? <img src={l.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : l.initial}
                </span>
                {l.name}
              </span>
            ))}
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} style={{ marginTop: 3 }} />
            <span>保留这些孩子的访问权限（保存后在这条内容上单独授权）</span>
          </label>
        </div>
      ) : null}
      <label className="f"><span>说明</span>
        <textarea className="i" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="form-actions">
        <button type="button" className="btn ghost mini" disabled={coverBusy}
          onClick={async () => {
            setCoverBusy(true);
            try {
              await api.regenerateMediaCover(item.id);
              toast('封面已更新');
              onDone();
            } catch (e) { toast(e.message); }
            finally { setCoverBusy(false); }
          }}>
          {coverBusy ? '生成中…' : '重新抓取封面'}
        </button>
      </div>
    </Modal>
  );
}
