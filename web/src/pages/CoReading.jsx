import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import {
  LearnerAvatar, Modal, PageHead, Select, useConfirm, useToast,
} from '../components.jsx';
import ChapterFeed from '../ChapterFeed.jsx';
import ChapterPager from '../ChapterPager.jsx';
import MobileReaderMenu from '../MobileReaderMenu.jsx';
import { AnnotationEditor, SelectionToolbar } from '../KidReadingExtras.jsx';
import {
  coReadingApi, profileInitial, readActiveParentProfileId, readSelectedParentIds,
  writeActiveParentProfileId, writeSelectedParentIds,
} from '../coReadingApi.js';
import { readerTextStyle, themeOf, useReaderPrefs } from '../readerPrefs.js';
import { readingAccessApi } from '../readingAccessApi.js';
import { readUiState, writeUiState } from '../uiState.js';
import {
  IconBookOpen, IconCheck, IconCheckCircle, IconChevronLeft, IconChevronRight, IconClock, IconFolderTree,
  IconPencil, IconPlus, IconRefresh, IconTrash, IconUsers,
} from '../icons.jsx';
import '../coReading.css';

const HISTORY_PAGE_SIZE = 10;

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function todayInput() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function shiftDateInput(dateKey, days) {
  const d = new Date(`${dateKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dateKey;
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function coReadDateText(room) {
  if (!room) return '';
  const range = [room.startDate, room.endDate].filter(Boolean).join(' 至 ');
  const prefix = range ? `${range} · ` : '';
  if (room.dateStatus === 'upcoming') return `${prefix}${room.daysUntilStart || 0} 天后开始`;
  if (room.dateStatus === 'active') {
    if (room.daysLeft == null) return `${prefix}进行中`;
    return `${prefix}${room.daysLeft === 0 ? '今天结束' : `还剩 ${room.daysLeft} 天`}`;
  }
  return `${prefix}已结束`;
}

function coReadShortStatus(room) {
  if (!room) return '';
  if (room.dateStatus === 'upcoming') return `${room.daysUntilStart || 0} 天后开始`;
  if (room.dateStatus === 'active') {
    return room.daysLeft == null ? '进行中' : (room.daysLeft === 0 ? '今天结束' : `还剩 ${room.daysLeft} 天`);
  }
  return '已结束';
}

function elementOf(node) {
  if (!node) return null;
  return node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
}

function offsetWithin(container, node, offset) {
  if (!container || !node) return 0;
  try {
    const range = document.createRange();
    range.selectNodeContents(container);
    range.setEnd(node, offset);
    return range.toString().length;
  } catch {
    return 0;
  }
}

function profileOf(profiles, id) {
  return (profiles || []).find((item) => item.id === id) || null;
}

function BookPicker({ books = [], groups = [], value = [], onClose, onSelect, unauthorizedNamesFor }) {
  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const folderOf = useCallback((book) => (
    groupById.has(book?.groupId || '') ? (book.groupId || '') : ''
  ), [groupById]);

  // 只保留能到达“可共读章节书”的文件夹，以及它们的祖宗文件夹。
  const visibleGroups = useMemo(() => {
    const needed = new Set();
    for (const book of books) {
      let id = folderOf(book);
      const guard = new Set();
      while (id && groupById.has(id) && !guard.has(id)) {
        guard.add(id);
        needed.add(id);
        id = groupById.get(id)?.parentId || '';
      }
    }
    return groups.filter((group) => needed.has(group.id));
  }, [books, groups, groupById, folderOf]);

  const childrenByParent = useMemo(() => {
    const map = new Map();
    for (const group of visibleGroups) {
      const parentId = group.parentId || '';
      if (!map.has(parentId)) map.set(parentId, []);
      map.get(parentId).push(group);
    }
    return map;
  }, [visibleGroups]);

  const booksByFolder = useMemo(() => {
    const map = new Map();
    for (const book of books) {
      const parentId = folderOf(book);
      if (!map.has(parentId)) map.set(parentId, []);
      map.get(parentId).push(book);
    }
    return map;
  }, [books, folderOf]);

  const counts = useMemo(() => {
    const memo = new Map();
    const visiting = new Set();
    const count = (id) => {
      if (memo.has(id)) return memo.get(id);
      if (visiting.has(id)) return 0;
      visiting.add(id);
      let total = (booksByFolder.get(id) || []).length;
      for (const child of childrenByParent.get(id) || []) total += count(child.id);
      visiting.delete(id);
      memo.set(id, total);
      return total;
    };
    for (const group of visibleGroups) count(group.id);
    return memo;
  }, [visibleGroups, childrenByParent, booksByFolder]);

  // 默认从根目录进入：先看到文件夹，再逐级进入选书。
  const [folderId, setFolderId] = useState('');
  const [draftIds, setDraftIds] = useState(() => (
    Array.isArray(value) ? value : (value ? [value] : [])
  ));

  const chain = useMemo(() => {
    const list = [];
    let current = folderId ? groupById.get(folderId) : null;
    const guard = new Set();
    while (current && !guard.has(current.id)) {
      guard.add(current.id);
      list.unshift(current);
      current = current.parentId ? groupById.get(current.parentId) : null;
    }
    return list;
  }, [folderId, groupById]);

  const childFolders = childrenByParent.get(folderId) || [];
  const folderBooks = booksByFolder.get(folderId) || [];
  const currentGroup = folderId ? groupById.get(folderId) : null;

  function toggleBook(bookId) {
    setDraftIds((current) => (
      current.includes(bookId) ? current.filter((id) => id !== bookId) : [...current, bookId]
    ));
  }

  return (
    <Modal
      title="选择共读书籍"
      onClose={onClose}
      wide
      sheetStyle={{ width: 'min(680px, 94vw)' }}
      bodyStyle={{ padding: 0, overflow: 'hidden' }}
      footer={(
        <div className="cr-picker-foot">
          <span>{draftIds.length ? `已选 ${draftIds.length} 本` : '还没有选择书籍'}</span>
          <div className="modal-actions">
            <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
            <button type="button" className="btn pri mini" disabled={!draftIds.length}
              onClick={() => onSelect(draftIds)}>选择 {draftIds.length || ''} 本书</button>
          </div>
        </div>
      )}
    >
      <div className="cr-picker">
        <div className="cr-picker-bar">
          <button type="button" className="iconbtn" aria-label="返回上一级"
            disabled={!folderId} onClick={() => setFolderId(currentGroup?.parentId || '')}>
            <IconChevronLeft size={15} />
          </button>
          <nav className="cr-picker-crumbs" aria-label="书籍文件夹">
            <button type="button" className={`cr-picker-crumb${!folderId ? ' on' : ''}`}
              onClick={() => setFolderId('')}>全部书籍</button>
            {chain.map((group) => (
              <React.Fragment key={group.id}>
                <IconChevronRight size={12} className="cr-picker-crumb-sep" />
                <button type="button" className={`cr-picker-crumb${group.id === folderId ? ' on' : ''}`}
                  onClick={() => setFolderId(group.id)}>{group.name}</button>
              </React.Fragment>
            ))}
          </nav>
          <span className="cr-picker-count">{folderBooks.length} 本</span>
        </div>
        <div className="cr-picker-list">
          {childFolders.map((group) => (
            <button type="button" className="finder-folder" key={group.id} onClick={() => setFolderId(group.id)}>
              <span className="finder-folder-icon"><IconFolderTree size={19} /></span>
              <span className="finder-folder-copy">
                <b>{group.name}</b>
                <small>{counts.get(group.id) || 0} 本书</small>
              </span>
              <IconChevronRight size={15} className="finder-folder-go" />
            </button>
          ))}
          {folderBooks.map((book) => {
            const selected = draftIds.includes(book.id);
            const missing = unauthorizedNamesFor?.(book.id) || [];
            return (
              <button type="button" key={book.id}
                className={`finder-file compact${selected ? ' on' : ''}`}
                onClick={() => toggleBook(book.id)}>
                <span className="media-cover finder-cover"><IconBookOpen size={17} /></span>
                <span className="finder-file-copy">
                  <b>{book.title}</b>
                  <small>{book.author || '未署作者'} · {book.total} 章</small>
                  {missing.length ? (
                    <small className="cr-picker-warn">未授权：{missing.join('、')}</small>
                  ) : null}
                </span>
                {selected ? <span className="cr-picker-check"><IconCheck size={16} /></span> : null}
              </button>
            );
          })}
          {!childFolders.length && !folderBooks.length ? (
            <p className="cr-picker-empty">这个文件夹里没有可选的章节书。</p>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

export default function CoReading({ learners = [], currentAdminId = '', onOpenSettings = null }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [prefs, updatePrefs] = useReaderPrefs();
  const [readerPanel, setReaderPanel] = useState(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [profiles, setProfiles] = useState([]);
  const [selectedParentIds, setSelectedParentIds] = useState(readSelectedParentIds);
  const [activeAuthorId, setActiveAuthorId] = useState(readActiveParentProfileId);
  const [rooms, setRooms] = useState([]);
  const [roomData, setRoomData] = useState(null);
  const [roomLoading, setRoomLoading] = useState(false);
  const [selectedLearnerIds, setSelectedLearnerIds] = useState([]);
  const [books, setBooks] = useState([]);
  const [groups, setGroups] = useState([]);
  const [selectedBookIds, setSelectedBookIds] = useState([]);
  const [unauthorizedByBook, setUnauthorizedByBook] = useState({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState(null);
  const [channelTitle, setChannelTitle] = useState('');
  const [channelStart, setChannelStart] = useState(todayInput);
  const [channelEnd, setChannelEnd] = useState(() => shiftDateInput(todayInput(), 30));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [roomDeleting, setRoomDeleting] = useState(false);
  const [roomMenu, setRoomMenu] = useState(null);
  const [selection, setSelection] = useState(null);
  const [noteEditor, setNoteEditor] = useState(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [sidebarTab, setSidebarTab] = useState('notes');
  const [focusNoteId, setFocusNoteId] = useState('');
  const [feedStart, setFeedStart] = useState(0);
  const [feedStartRatio, setFeedStartRatio] = useState(0);
  const [feedSession, setFeedSession] = useState(0);
  const [activeChapter, setActiveChapter] = useState(0);
  const [chapterText, setChapterText] = useState('');
  const [chapterLoading, setChapterLoading] = useState(false);
  const [pagerPageStart, setPagerPageStart] = useState(0);
  const [pagerInitialPage, setPagerInitialPage] = useState(0);
  const parentPosRef = useRef({ chapterIndex: 0, pageIndex: 0, scrollRatio: 0 });
  const scrollRef = useRef(null);
  const selectionTimerRef = useRef(0);

  useEffect(() => {
    if (!roomMenu) return undefined;
    const close = () => setRoomMenu(null);
    const onKey = (event) => { if (event.key === 'Escape') close(); };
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
  }, [roomMenu]);

  const selectedParents = profiles.filter((profile) => selectedParentIds.includes(profile.id));
  const activeRooms = rooms.filter((room) => room.status !== 'archived' && room.dateStatus !== 'ended');
  const archivedRooms = rooms.filter((room) => room.status === 'archived' || room.dateStatus === 'ended');
  const historyPageCount = Math.max(1, Math.ceil(archivedRooms.length / HISTORY_PAGE_SIZE));
  const historyPageSafe = Math.min(historyPage, historyPageCount);
  const pagedArchivedRooms = archivedRooms.slice(
    (historyPageSafe - 1) * HISTORY_PAGE_SIZE,
    historyPageSafe * HISTORY_PAGE_SIZE,
  );
  const roomParents = roomData?.parents || [];
  const activeAuthor = roomParents.find((profile) => profile.id === activeAuthorId)
    || roomParents[0]
    || null;
  const roomArchived = roomData?.room?.status === 'archived';
  const roomUpcoming = roomData?.room?.dateStatus === 'upcoming';
  const readerTheme = themeOf(prefs.theme);
  const total = Number(roomData?.book?.total) || 0;
  const progressSentRef = useRef({ key: '', at: 0 });
  const initialPosRef = useRef({ key: '', chapter: -1 });

  /** 家长端上报阅读进度：换章立即上报，滚动位置同一章内最多 4 秒一次。 */
  function reportProgress(chapterIndex, override = null) {
    const roomId = override?.roomId || roomData?.room?.id || '';
    const bookId = override?.bookId || roomData?.book?.id || '';
    if (!roomId || !bookId) return;
    if (activeAuthor?.kind === 'learner') return;
    const idx = Math.max(0, Math.min(Number(chapterIndex) || 0, Math.max(0, total - 1)));
    const pos = override?.position || parentPosRef.current || {};
    const initial = initialPosRef.current;
    // 打开房间后的第一个事件只是恢复位置，跳过；之后滚动/翻页都会更新停留点。
    if (!override && !initial.done && initial.key === `${roomId}:${bookId}` && initial.chapter === idx) {
      initial.done = true;
      return;
    }
    const key = `${roomId}:${bookId}:${idx}:${Number(pos.pageIndex) || 0}`;
    const now = Date.now();
    const last = progressSentRef.current;
    if (last.key === key && now - last.at < 4000) return;
    const profileId = override?.profileId || activeAuthor?.id || '';
    progressSentRef.current = { key, at: now };
    coReadingApi.reportProgress(roomId, {
      bookId,
      chapterIndex: idx,
      pageIndex: Number(pos.pageIndex) || 0,
      scrollRatio: Number(pos.scrollRatio) || 0,
      parentProfileId: profileId,
    }).then((out) => {
      setRoomData((cur) => (cur ? {
        ...cur,
        parents: (cur.parents || []).map((p) => (
          p.id === (profileId || p.id) ? { ...p, progress: out } : p
        )),
      } : cur));
    }).catch(() => { /* 进度上报失败不打断阅读 */ });
  }


  const chapterTitles = roomData?.book?.chapterTitles || [];
  const roomLearners = roomData?.learners?.length
    ? roomData.learners
    : (roomData?.learner ? [roomData.learner] : []);
  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const selectedBooks = useMemo(
    () => selectedBookIds.map((id) => books.find((book) => book.id === id)).filter(Boolean),
    [books, selectedBookIds],
  );
  const bookPath = useCallback((book) => {
    if (!book) return '';
    const chain = [];
    let id = book.groupId || '';
    const guard = new Set();
    while (id && groupById.has(id) && !guard.has(id)) {
      guard.add(id);
      const group = groupById.get(id);
      chain.unshift(group.name);
      id = group.parentId || '';
    }
    return chain.length ? chain.join(' / ') : '根目录';
  }, [groupById]);
  const unauthorizedNamesFor = useCallback((bookId) => (
    (unauthorizedByBook[bookId] || [])
      .map((id) => learners.find((learner) => learner.id === id)?.name || '')
      .filter(Boolean)
  ), [unauthorizedByBook, learners]);

  const loadProfiles = useCallback(async () => {
    try {
      const out = await coReadingApi.profiles();
      const items = Array.isArray(out.items) ? out.items : [];
      setProfiles(items);
      const saved = readSelectedParentIds().filter((id) => items.some((item) => item.id === id));
      const self = items.find((item) => item.adminUserId === currentAdminId);
      const fallback = readActiveParentProfileId();
      let next = saved;
      if (self && !next.includes(self.id)) next = [self.id];
      if (!next.length && fallback && items.some((item) => item.id === fallback)) next = [fallback];
      if (!next.length && items.length) next = [items[0].id];
      setSelectedParentIds(next);
      writeSelectedParentIds(next);
    } catch (e) {
      toast(e.message || '读取家长管理员失败');
    }
  }, [currentAdminId, toast]);

  const loadRooms = useCallback(async () => {
    try {
      const out = await coReadingApi.rooms();
      setRooms(Array.isArray(out.items) ? out.items : []);
    } catch (e) {
      toast(e.message || '读取共读频道失败');
    }
  }, [toast]);

  useEffect(() => {
    loadProfiles();
    loadRooms();
  }, [loadProfiles, loadRooms]);

  useEffect(() => {
    let alive = true;
    api.readingGroups()
      .then((out) => { if (alive) setGroups(Array.isArray(out?.groups) ? out.groups : []); })
      .catch(() => { if (alive) setGroups([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    setSelectedLearnerIds((current) => {
      const valid = current.filter((id) => learners.some((item) => item.id === id && !item.disabled));
      if (valid.length && valid.length === current.length && valid.every((id, index) => id === current[index])) {
        return current;
      }
      if (valid.length) return valid;
      const first = learners.find((item) => !item.disabled);
      return first ? [first.id] : [];
    });
  }, [learners]);

  useEffect(() => {
    let alive = true;
    api.readingLibrary()
      .then((out) => {
        if (!alive) return;
        const items = (Array.isArray(out) ? out : [])
          .filter((book) => (
            book.status === 'ready'
            && (Number(book.chapterCount) || (book.chapterTitles || []).length) > 0
            && String(book.fileType || '').toLowerCase() !== 'pdf'
          ))
          .map((book) => ({
            id: book.id,
            title: book.title,
            author: book.author || '',
            band: book.band || '',
            groupId: book.groupId || '',
            total: Number(book.total) || Number(book.chapterCount) || (book.chapterTitles || []).length,
            chapterTitles: book.chapterTitles || [],
          }));
        setBooks(items);
        setSelectedBookIds((cur) => cur.filter((id) => items.some((book) => book.id === id)));
      })
      .catch(() => { if (alive) setBooks([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!selectedLearnerIds.length || !books.length) {
      setUnauthorizedByBook({});
      return undefined;
    }
    let alive = true;
    readingAccessApi.unauthorized(selectedLearnerIds, books.map((book) => book.id))
      .then((out) => { if (alive) setUnauthorizedByBook(out.unauthorized || {}); })
      .catch(() => { if (alive) setUnauthorizedByBook({}); });
    return () => { alive = false; };
  }, [selectedLearnerIds, books]);

  function toggleParent(id) {
    setSelectedParentIds((current) => {
      const next = current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id];
      writeSelectedParentIds(next);
      return next;
    });
  }

  function switchAuthor(id) {
    setActiveAuthorId(id);
    writeActiveParentProfileId(id);
    toast(`当前记录人：${profileOf(roomParents, id)?.name || '家长'}`);
  }

  function openCreateChannel() {
    setEditingRoom(null);
    setChannelTitle('');
    setChannelStart(todayInput());
    setChannelEnd(shiftDateInput(todayInput(), 30));
    setSelectedBookIds([]);
    setCreateOpen(true);
  }

  function applyChannelEditor(bundle) {
    if (!bundle?.room) return;
    const room = bundle.room;
    setEditingRoom(room);
    setChannelTitle(room.title || '');
    setChannelStart(room.startDate || todayInput());
    setChannelEnd(room.endDate || shiftDateInput(todayInput(), 30));
    setSelectedParentIds((bundle.parents || []).map((profile) => profile.id));
    setSelectedLearnerIds((bundle.learners || []).map((learner) => learner.id));
    setSelectedBookIds((bundle.books || []).map((book) => book.id));
    setCreateOpen(true);
  }

  function openEditChannel() {
    applyChannelEditor(roomData);
  }

  function openRoomMenu(event, room) {
    event.preventDefault();
    event.stopPropagation();
    setRoomMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 190)),
      room,
    });
  }

  async function editRoomFromCard(room) {
    setRoomMenu(null);
    if (!room?.id) return;
    try {
      const bundle = await coReadingApi.room(room.id);
      applyChannelEditor(bundle);
    } catch (e) {
      toast(e.message || '读取共读频道失败');
    }
  }

  async function archiveRoomFromCard(room) {
    setRoomMenu(null);
    if (!room?.id) return;
    if (!(await confirm({
      title: '结束共读',
      message: '结束这次共读？会移入历史共读，家长和孩子仍可查看和修改笔记。',
      confirmText: '结束共读',
    }))) return;
    try {
      await coReadingApi.archiveRoom(room.id);
      if (roomData?.room?.id === room.id) setRoomData(null);
      await loadRooms();
      toast('已结束并移入历史共读');
    } catch (e) {
      toast(e.message || '结束共读失败');
    }
  }

  async function deleteRoomFromCard(room) {
    setRoomMenu(null);
    if (!room?.id) return;
    if (!(await confirm({
      title: '删除共读',
      message: '删除这次共读？家长端和孩子端都会看不到，笔记会从数据库永久删除，无法恢复。',
      confirmText: '删除共读',
      danger: true,
    }))) return;
    try {
      await coReadingApi.deleteRoom(room.id);
      if (roomData?.room?.id === room.id) setRoomData(null);
      await loadRooms();
      toast('共读已删除');
    } catch (e) {
      toast(e.message || '删除共读失败');
    }
  }

  async function saveChannel() {
    if (!selectedParents.length) {
      toast('请先选择至少一位共读家长');
      return;
    }
    if (!selectedLearnerIds.length || !selectedBookIds.length) {
      toast('请选择孩子和至少一本有章节的课外书');
      return;
    }
    if (!channelStart) {
      toast('请选择开始日期');
      return;
    }
    if (channelEnd && channelEnd < channelStart) {
      toast('结束日期不能早于开始日期');
      return;
    }
    const isEdit = Boolean(editingRoom);
    setCreating(true);
    try {
      const payload = {
        title: channelTitle.trim(),
        startDate: channelStart,
        endDate: channelEnd,
        learnerIds: selectedLearnerIds,
        bookIds: selectedBookIds,
        parentProfileIds: selectedParentIds,
      };
      const out = isEdit
        ? await coReadingApi.updateRoom(editingRoom.id, payload)
        : await coReadingApi.createRoom(payload);
      await loadRooms();
      setCreateOpen(false);
      setPickerOpen(false);
      setEditingRoom(null);
      openRoom(out);
      toast(isEdit ? '共读频道已保存' : (out.reused ? '已进入共读频道' : '共读频道已创建'));
    } catch (e) {
      toast(e.message || (isEdit ? '保存共读频道失败' : '创建共读频道失败'));
    } finally {
      setCreating(false);
    }
  }

  function openRoom(out) {
    const saved = readUiState(`coread:${out.room.id}:${out.book?.id || ''}:pos`, null);
    const parents = Array.isArray(out.parents) ? out.parents : [];
    const self = parents.find((profile) => profile.adminUserId === currentAdminId);
    const lastAuthor = readActiveParentProfileId();
    const nextAuthor = self?.id || (parents.some((profile) => profile.id === lastAuthor)
      ? lastAuthor
      : (parents[0]?.id || ''));
    // 位置：本机记录优先，其次服务端这位家长在该书上的进度（换设备/重开也能回到原处）。
    const serverProgress = parents.find((profile) => profile.id === nextAuthor)?.progress || null;
    const idx = Number.isInteger(saved?.chapterIndex)
      ? saved.chapterIndex
      : (serverProgress?.chapterIndex ?? (out.notes?.[0]?.chapterIndex || 0));
    const ratio = Number(saved?.scrollRatio) || Number(serverProgress?.scrollRatio) || 0;
    const pageIndex = Number(saved?.pageIndex) || Number(serverProgress?.pageIndex) || 0;
    parentPosRef.current = { chapterIndex: idx, pageIndex, scrollRatio: ratio };
    setPagerInitialPage(pageIndex);
    setActiveAuthorId(nextAuthor);
    writeActiveParentProfileId(nextAuthor);
    if (parents.length) {
      const ids = parents.map((profile) => profile.id);
      setSelectedParentIds(ids);
      writeSelectedParentIds(ids);
    }
    setRoomData({ ...out, notes: Array.isArray(out.notes) ? out.notes : [] });
    setReaderPanel(null);
    setPickerOpen(false);
    setActiveChapter(idx);
    setFeedStart(idx);
    setFeedStartRatio(ratio);
    setFeedSession((cur) => cur + 1);
    setSelection(null);
    setNoteEditor(null);
    setNotesOpen(false);
    setFocusNoteId('');
    initialPosRef.current = { key: `${out.room.id}:${out.book.id}`, chapter: idx, done: false };
    reportProgress(idx, { roomId: out.room.id, bookId: out.book.id, profileId: nextAuthor, position: { chapterIndex: idx, pageIndex, scrollRatio: ratio } });
  }

  async function openRoomById(id) {
    setRoomLoading(true);
    setCreateOpen(false);
    setHistoryOpen(false);
    setPickerOpen(false);
    try {
      let out = await coReadingApi.room(id);
      // 打开这位家长上次读的那一本，而不是频道默认书。
      const parents = Array.isArray(out.parents) ? out.parents : [];
      const me = parents.find((profile) => profile.adminUserId === currentAdminId)
        || parents.find((profile) => profile.id === readActiveParentProfileId())
        || parents[0];
      const lastBookId = me?.lastBookId || '';
      if (lastBookId && lastBookId !== out.book?.id
        && (out.books || []).some((book) => book.id === lastBookId)) {
        out = await coReadingApi.room(id, lastBookId);
      }
      openRoom(out);
    } catch (e) {
      toast(e.message || '打开共读频道失败');
    } finally {
      setRoomLoading(false);
    }
  }

  async function switchRoomBook(bookId) {
    if (!roomData?.room?.id || !bookId || bookId === roomData.book?.id) return;
    try {
      const out = await coReadingApi.room(roomData.room.id, bookId);
      const saved = readUiState(`coread:${out.room.id}:${bookId}:pos`, null);
      const serverProgress = (out.parents || []).find((profile) => profile.id === activeAuthorId)?.progress || null;
      const idx = Number.isInteger(saved?.chapterIndex)
        ? saved.chapterIndex
        : (serverProgress?.chapterIndex ?? (out.notes?.[0]?.chapterIndex || 0));
      const ratio = Number(saved?.scrollRatio) || Number(serverProgress?.scrollRatio) || 0;
      const pageIndex = Number(saved?.pageIndex) || Number(serverProgress?.pageIndex) || 0;
      parentPosRef.current = { chapterIndex: idx, pageIndex, scrollRatio: ratio };
      setPagerInitialPage(pageIndex);
      setRoomData({ ...out, notes: Array.isArray(out.notes) ? out.notes : [] });
      setActiveChapter(idx);
      setFeedStart(idx);
      setFeedStartRatio(Number(saved?.scrollRatio) || 0);
      setFeedSession((cur) => cur + 1);
      setChapterText('');
      setPagerPageStart(0);
      setSelection(null);
      setNoteEditor(null);
      setNotesOpen(false);
      setFocusNoteId('');
      initialPosRef.current = { key: `${out.room.id}:${bookId}`, chapter: idx, done: false };
      reportProgress(idx, { roomId: out.room.id, bookId, position: { chapterIndex: idx, pageIndex, scrollRatio: ratio } });
    } catch (e) {
      toast(e.message || '切换共读书籍失败');
    }
  }

  async function refreshRoom() {
    if (!roomData?.room?.id) return;
    try {
      const out = await coReadingApi.room(roomData.room.id);
      setRoomData((prev) => ({ ...out, notes: Array.isArray(out.notes) ? out.notes : (prev?.notes || []) }));
      toast('共读信息已刷新');
    } catch (e) {
      toast(e.message || '刷新共读笔记失败');
    }
  }

  async function archiveRoom() {
    if (!roomData?.room) return;
    if (!(await confirm({
      title: '结束共读',
      message: '结束这次共读？会移入历史共读，家长和孩子仍可查看和修改笔记。',
      confirmText: '结束共读',
    }))) return;
    try {
      await coReadingApi.archiveRoom(roomData.room.id);
      setRoomData(null);
      await loadRooms();
      toast('已结束并移入历史共读');
    } catch (e) {
      toast(e.message || '结束共读失败');
    }
  }

  async function deleteRoom() {
    if (!roomData?.room) return;
    if (!(await confirm({
      title: '删除共读',
      message: '删除这次共读？家长端和孩子端都会看不到，笔记会从数据库永久删除，无法恢复。',
      confirmText: '删除共读',
      danger: true,
    }))) return;
    setRoomDeleting(true);
    try {
      await coReadingApi.deleteRoom(roomData.room.id);
      setRoomData(null);
      await loadRooms();
      toast('共读已删除');
    } catch (e) {
      toast(e.message || '删除共读失败');
    } finally {
      setRoomDeleting(false);
    }
  }

  function authorForNote(note) {
    if (note.authorKind === 'learner') {
      const learner = roomLearners.find((item) => item.id === note.learnerId) || roomData?.learner;
      return {
        name: learner?.name || note.authorName || '孩子',
        avatar: learner?.avatar || note.authorAvatar || '',
        initial: learner?.initial || '学',
        role: '孩子',
      };
    }
    const profile = profileOf(roomData?.profiles, note.parentProfileId);
    return {
      name: profile?.name || note.authorName || '家长',
      avatar: profile?.avatar || note.authorAvatar || '',
      initial: profileInitial(profile || { name: note.authorName || '家长' }),
      role: '家长',
    };
  }

  function setNotes(updater) {
    setRoomData((prev) => (prev ? {
      ...prev,
      notes: typeof updater === 'function' ? updater(prev.notes || []) : updater,
    } : prev));
  }

  // 家长在共读正文里选中文字后，直接以当前共读家长身份写共享笔记。
  useEffect(() => {
    if (!roomData || noteEditor) return undefined;
    const onSelectionChange = () => {
      window.clearTimeout(selectionTimerRef.current);
      selectionTimerRef.current = window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) {
          setSelection(null);
          return;
        }
        const range = sel.getRangeAt(0);
        const startEl = elementOf(range.startContainer);
        const endEl = elementOf(range.endContainer);
        if (!startEl || !endEl) return;
        if (prefs.pageMode === 'paged') {
          const startPage = startEl.closest?.('.chapter-pager-page');
          const endPage = endEl.closest?.('.chapter-pager-page');
          if (!startPage || startPage !== endPage) return;
          const start = pagerPageStart + offsetWithin(startPage, range.startContainer, range.startOffset);
          const end = pagerPageStart + offsetWithin(endPage, range.endContainer, range.endOffset);
          const quote = sel.toString().replace(/\s+/g, ' ').trim();
          if (end <= start || !quote) return;
          setSelection({
            chapterIndex: activeChapter,
            chapterTitle: chapterTitles[activeChapter] || `第 ${activeChapter + 1} 章`,
            startOffset: start,
            endOffset: end,
            quote: quote.slice(0, 4000),
            pageIndex: 0,
            scrollRatio: 0,
          });
          return;
        }
        const startText = startEl.closest?.('.br-chapter-text');
        const endText = endEl.closest?.('.br-chapter-text');
        if (!startText || startText !== endText) return;
        const section = startText.closest?.('[data-feed-index]');
        const index = Number(section?.dataset.feedIndex);
        if (!Number.isInteger(index)) return;
        const start = offsetWithin(startText, range.startContainer, range.startOffset);
        const end = offsetWithin(startText, range.endContainer, range.endOffset);
        const quote = sel.toString().replace(/\s+/g, ' ').trim();
        if (end <= start || !quote) return;
        const length = startText.textContent?.length || 1;
        setSelection({
          chapterIndex: index,
          chapterTitle: chapterTitles[index] || `第 ${index + 1} 章`,
          startOffset: start,
          endOffset: end,
          quote: quote.slice(0, 4000),
          pageIndex: 0,
          scrollRatio: Math.min(1, start / Math.max(1, length)),
        });
      }, 220);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      window.clearTimeout(selectionTimerRef.current);
    };
  }, [roomData?.room?.id, noteEditor, chapterTitles, activeChapter, pagerPageStart, prefs.pageMode]);

  useEffect(() => {
    if (!roomData?.book?.id || prefs.pageMode !== 'paged') return undefined;
    let alive = true;
    setChapterLoading(true);
    setChapterText('');
    api.readingChapter(roomData.book.id, activeChapter)
      .then((out) => { if (alive) setChapterText(out?.text || ''); })
      .catch(() => { if (alive) setChapterText(''); })
      .finally(() => { if (alive) setChapterLoading(false); });
    return () => { alive = false; };
  }, [roomData?.book?.id, activeChapter, prefs.pageMode]);

  useEffect(() => {
    if (!roomData?.room?.id) return undefined;
    let alive = true;
    const sync = async () => {
      try {
        const out = await coReadingApi.room(roomData.room.id);
        if (alive) setRoomData((prev) => (prev ? { ...out, notes: Array.isArray(out.notes) ? out.notes : (prev.notes || []) } : prev));
      } catch { /* 保持当前内容；用户也可手动刷新 */ }
    };
    const timer = window.setInterval(sync, 6000);
    window.addEventListener('focus', sync);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [roomData?.room?.id]);

  function jumpToChapter(index) {
    const count = Number(roomData?.book?.total) || 0;
    if (!count) return;
    const next = Math.max(0, Math.min(count - 1, Number(index) || 0));
    setActiveChapter(next);
    setFeedStart(next);
    setFeedStartRatio(0);
    setFeedSession((cur) => cur + 1);
    setPagerPageStart(0);
    setNotesOpen(false);
    setFocusNoteId('');
  }

  function clearSelection() {
    setSelection(null);
    try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
  }

  function noteAuthorDraft() {
    return {
      authorName: activeAuthor?.name || '家长',
      authorAvatar: activeAuthor?.avatar || '',
      authorInitial: profileInitial(activeAuthor),
    };
  }

  function addNoteFromDraft(draft, values = {}) {
    if (!roomData?.room) throw new Error('共读频道不存在');
    if (roomData.room.dateStatus === 'upcoming') throw new Error('共读还没开始，暂时不能写笔记');
    if (!activeAuthor) throw new Error('请先选择本次共读的记录人');
    return coReadingApi.addNote(roomData.room.id, {
      ...draft,
      ...values,
      bookId: roomData.book.id,
      parentProfileId: activeAuthor.id,
    }).then((out) => {
      setNotes((cur) => [...cur, out.note]);
      loadRooms();
      return out.note;
    });
  }

  async function highlightSelection() {
    if (!selection || noteBusy) return;
    setNoteBusy(true);
    try {
      await addNoteFromDraft({ ...selection, ...noteAuthorDraft() }, { note: '', thought: '' });
      toast('已添加共读划线');
      clearSelection();
    } catch (e) {
      toast(e.message || '保存共读划线失败');
    } finally {
      setNoteBusy(false);
    }
  }

  function shareNoteSelection() {
    if (!selection) return;
    if (!activeAuthor) {
      toast('本次共读还没有选择记录人');
      return;
    }
    setNoteEditor({
      ...selection,
      ...noteAuthorDraft(),
      coread: true,
      mode: 'note',
    });
    clearSelection();
  }

  function addNoteAtChapter() {
    if (roomUpcoming) {
      toast('共读还没开始，暂时不能写笔记');
      return;
    }
    if (!activeAuthor) {
      toast('本次共读还没有选择记录人');
      return;
    }
    setNoteEditor({
      chapterIndex: activeChapter,
      chapterTitle: chapterTitles[activeChapter] || `第 ${activeChapter + 1} 章`,
      startOffset: 0,
      endOffset: 0,
      quote: '',
      pageIndex: 0,
      scrollRatio: 0,
      ...noteAuthorDraft(),
      coread: true,
      mode: 'note',
    });
    setNotesOpen(false);
  }

  async function saveNote(values) {
    if (!noteEditor || noteBusy) return;
    setNoteBusy(true);
    try {
      if (noteEditor.id) {
        const out = await coReadingApi.updateNote(roomData.room.id, noteEditor.id, {
          ...values,
          parentProfileId: activeAuthor?.id || '',
        });
        setNotes((cur) => cur.map((item) => (item.id === out.note.id ? out.note : item)));
        toast('共读笔记已更新');
      } else {
        await addNoteFromDraft(noteEditor, values);
        toast('共读笔记已保存');
      }
      setNoteEditor(null);
      clearSelection();
    } catch (e) {
      toast(e.message || '保存共读笔记失败');
    } finally {
      setNoteBusy(false);
    }
  }

  async function removeNote(note) {
    if (!note?.id || noteBusy || !activeAuthor) return;
    if (note.parentProfileId !== activeAuthor.id) {
      toast('只能删除当前记录人写的笔记');
      return;
    }
    if (!(await confirm({
      title: '删除笔记',
      message: '删除这条共读笔记？',
      confirmText: '删除',
      danger: true,
    }))) return;
    setNoteBusy(true);
    try {
      await coReadingApi.deleteNote(roomData.room.id, note.id, activeAuthor.id);
      setNotes((cur) => cur.filter((item) => item.id !== note.id));
      setNoteEditor(null);
      await loadRooms();
      toast('共读笔记已删除');
    } catch (e) {
      toast(e.message || '删除共读笔记失败');
    } finally {
      setNoteBusy(false);
    }
  }

  function editNote(note) {
    if (!note || note.parentProfileId !== activeAuthor?.id) return;
    setNoteEditor({
      ...note,
      ...noteAuthorDraft(),
      coread: true,
      mode: 'note',
    });
    setNotesOpen(false);
  }

  function jumpToNote(note) {
    setActiveChapter(note.chapterIndex);
    setFeedStart(note.chapterIndex);
    setFeedStartRatio(Number(note.scrollRatio) || 0);
    setFeedSession((cur) => cur + 1);
    setNotesOpen(false);
    setFocusNoteId('');
  }

  useEffect(() => {
    if (!focusNoteId) return;
    const el = document.querySelector(`[data-coread-note="${focusNoteId}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focusNoteId, notesOpen]);

  const sharedAnnotations = (roomData?.notes || [])
    .filter((note) => note.quote && Number(note.endOffset) > Number(note.startOffset))
    .map((note) => ({ ...note, shared: true }));

  const notesCount = roomData?.notes?.length || 0;

  function renderRoomCard(room) {
    const upcoming = room.dateStatus === 'upcoming';
    const bookLine = room.bookCount > 1
      ? `${room.bookTitle || room.bookTitles} 等 ${room.bookCount} 本`
      : (room.bookTitles || room.bookTitle);
    return (
      <button type="button" className={`card cr-room-card${upcoming ? ' upcoming' : ''}`} key={room.id}
        onClick={() => openRoomById(room.id)}
        onContextMenu={(event) => openRoomMenu(event, room)}
        disabled={roomLoading}>
        <span className="cr-room-card-head">
          <span className="cr-room-cover" aria-hidden="true"><IconBookOpen size={16} /></span>
          <span className={`cr-room-badge${upcoming ? ' upcoming' : ''}`}>
            {upcoming ? '未开始' : '共读中'}
          </span>
          <span className="cr-room-time">{coReadShortStatus(room)}</span>
        </span>
        <b className="cr-room-title">{room.title || room.bookTitles || room.bookTitle}</b>
        <span className="cr-room-books">{bookLine}</span>
        <span className="cr-room-learners">
          <LearnerAvatar
            learner={{ name: room.learnerName, avatar: room.learnerAvatar, initial: room.learnerInitial }}
            className="xs"
          />
          <span>{room.learnerNames || room.learnerName}</span>
        </span>
        <span className="cr-room-foot">
          <span className="cr-room-parents">
            {room.parentNames ? `家长：${room.parentNames}` : '未选择家长'}
          </span>
          <span className="cr-room-foot-right">
            <span>{room.noteCount} 条笔记</span>
            <span className="cr-room-go">
              {upcoming ? '查看' : '进入'}
              <IconChevronRight size={13} />
            </span>
          </span>
        </span>
      </button>
    );
  }

  function renderHistoryCard(room) {
    return (
      <button type="button" className="cr-history-card" key={room.id}
        onClick={() => { setHistoryOpen(false); openRoomById(room.id); }}
        onContextMenu={(event) => openRoomMenu(event, room)}
        disabled={roomLoading}>
        <span className="cr-history-icon" aria-hidden="true"><IconBookOpen size={16} /></span>
        <span className="cr-history-copy">
          <b>{room.title || room.bookTitles || room.bookTitle}</b>
          <small>{room.bookTitles || room.bookTitle}</small>
          <small>{room.learnerNames || room.learnerName} · {room.noteCount} 条笔记 · {coReadShortStatus(room)}</small>
        </span>
        <IconChevronRight size={14} />
      </button>
    );
  }


  function renderRoomMenu() {
    if (!roomMenu?.room) return null;
    const room = roomMenu.room;
    const ended = room.status === 'archived' || room.dateStatus === 'ended';
    return (
      <div className="media-context-menu" role="menu" aria-label="共读频道操作"
        style={{ left: roomMenu.x, top: roomMenu.y }}
        onMouseDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
        <div className="media-context-head">
          <IconBookOpen size={13} />
          <span title={room.title || room.bookTitles || room.bookTitle}>
            {room.title || room.bookTitles || room.bookTitle}
          </span>
        </div>
        <button type="button" role="menuitem" onClick={() => editRoomFromCard(room)}>
          <IconPencil size={15} />编辑
        </button>
        {!ended ? (
          <button type="button" role="menuitem" onClick={() => archiveRoomFromCard(room)}>
            <IconCheckCircle size={15} />结束共读
          </button>
        ) : null}
        <div className="cr-room-sep" role="separator" />
        <button type="button" role="menuitem" className="danger" onClick={() => deleteRoomFromCard(room)}>
          <IconTrash size={15} />删除共读
        </button>
      </div>
    );
  }

  function renderChannelEditor() {
    if (!createOpen) return null;
    return (
          <Modal
            title={editingRoom ? '编辑共读频道' : '新建共读频道'}
            onClose={() => { if (!creating) setCreateOpen(false); }}
            wide
            sheetStyle={{ width: 'min(760px, 96vw)' }}
            footer={(
              <div className="cr-create-actions">
                <button type="button" className="btn ghost mini"
                  onClick={() => setCreateOpen(false)} disabled={creating}>取消</button>
                <button type="button" className="btn pri" onClick={saveChannel}
                  disabled={creating || !selectedLearnerIds.length || !selectedBookIds.length || !selectedParents.length}>
                  <IconPlus size={16} />
                  {creating
                    ? (editingRoom ? '保存中…' : '创建中…')
                    : (editingRoom ? '保存修改' : '开始共读')}
                </button>
              </div>
            )}
          >
            <div className="cr-create-modal">
              <p className="cr-create-intro">设置频道标题和共读起止日期，选择参与的家长、孩子和一本或多本书；开始后才能写共读笔记。</p>

              <section className="cr-create-section">
                <div className="cr-create-label-row">
                  <b>频道标题</b>
                  <span>留空则使用书名</span>
                </div>
                <input className="i" value={channelTitle} maxLength={80}
                  onChange={(event) => setChannelTitle(event.target.value)}
                  placeholder="例如：周末一起读《诡秘之主》" />
                <div className="cr-channel-dates">
                  <label className="f">
                    <span>开始日期</span>
                    <input className="i" type="date" value={channelStart}
                      onChange={(event) => setChannelStart(event.target.value)} />
                  </label>
                  <label className="f">
                    <span>结束日期</span>
                    <input className="i" type="date" value={channelEnd} min={channelStart}
                      onChange={(event) => setChannelEnd(event.target.value)} />
                  </label>
                </div>
              </section>

              <section className="cr-create-section">
                <div className="cr-create-label-row">
                  <b>参与家长</b>
                  <span>{selectedParents.length ? `已选 ${selectedParents.length} 位` : '至少选择一位家长'}</span>
                </div>
                <div className="cr-parent-picker">
                  {profiles.map((profile) => {
                    const on = selectedParentIds.includes(profile.id);
                    return (
                      <button type="button" key={profile.id}
                        className={`cr-parent-chip${on ? ' on' : ''}`}
                        aria-pressed={on}
                        onClick={() => toggleParent(profile.id)}>
                        <LearnerAvatar
                          learner={{ name: profile.name, avatar: profile.avatar || '', initial: profileInitial(profile) }}
                          className="xs"
                        />
                        <span>{profile.name}</span>
                      </button>
                    );
                  })}
                  {!profiles.length ? (
                    <p className="cr-empty-line">
                      还没有家长管理员。
                      {onOpenSettings ? (
                        <button type="button" className="cr-linklike" onClick={onOpenSettings}>去系统设置添加</button>
                      ) : '请先在「系统设置 → 管理员」里添加家长。'}
                    </p>
                  ) : null}
                </div>
              </section>

              <section className="cr-create-section">
                <div className="cr-create-label-row">
                  <b>一起读的孩子</b>
                  <span>{selectedLearnerIds.length ? `已选 ${selectedLearnerIds.length} 位` : '至少选择一位孩子'}</span>
                </div>
                <div className="cr-parent-picker">
                  {learners.filter((item) => !item.disabled).map((item) => {
                    const on = selectedLearnerIds.includes(item.id);
                    return (
                      <button type="button" key={item.id}
                        className={`cr-parent-chip${on ? ' on' : ''}`}
                        aria-pressed={on}
                        onClick={() => setSelectedLearnerIds((cur) => (
                          cur.includes(item.id) ? cur.filter((id) => id !== item.id) : [...cur, item.id]
                        ))}>
                        <LearnerAvatar learner={item} className="xs" />
                        <span>{item.name}{item.grade ? ` · ${item.grade}` : ''}</span>
                      </button>
                    );
                  })}
                  {!learners.some((item) => !item.disabled) ? (
                    <p className="cr-empty-line">还没有可参与共读的孩子。</p>
                  ) : null}
                </div>
              </section>

              <section className="cr-create-section">
                <div className="cr-create-label-row">
                  <b>共读书籍</b>
                  <span>{selectedBooks.length ? `已选 ${selectedBooks.length} 本` : '可多选'}</span>
                </div>
                {selectedBooks.length ? (
                  <div className="cr-book-summary">
                    {selectedBooks.map((book) => {
                      const missing = unauthorizedNamesFor(book.id);
                      return (
                        <div className="cr-book-summary-row" key={book.id}>
                          <span className="cr-book-summary-icon"><IconBookOpen size={14} /></span>
                          <div className="cr-book-summary-copy">
                            <b>{book.title}</b>
                            <small>{bookPath(book)}</small>
                            <small className={missing.length ? 'warn' : 'ok'}>
                              {missing.length
                                ? `未授权：${missing.join('、')}`
                                : (selectedLearnerIds.length ? '所选孩子都已单独授权' : '请先选择孩子查看授权情况')}
                            </small>
                          </div>
                        </div>
                      );
                    })}
                    {selectedBooks.some((book) => unauthorizedNamesFor(book.id).length) ? (
                      <p className="cr-book-summary-note">未单独授权的孩子仍可通过本次共读阅读；未授权信息只用于提醒。</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="cr-empty-line">还没有选择书籍。</p>
                )}
                <button type="button" className="cr-add-book"
                  onClick={() => setPickerOpen(true)}
                  disabled={!books.length}>
                  <IconPlus size={14} />{selectedBooks.length ? '添加书籍' : '选择书籍'}
                </button>
                {!books.length ? (
                  <p className="cr-empty-line">书库里还没有可共读的章节书；请先在「课外阅读」上传可解析的电子书。</p>
                ) : null}
              </section>
            </div>
          </Modal>
    );
  }

  if (!roomData) {
    return (
      <div className="cr-page">
        <PageHead
          icon={IconBookOpen}
          title="家庭共读"
          desc="家长和孩子一起读一本或多本书，在同一个共读频道里共享划线、笔记和阅读心得。可以选择多个孩子、多本书和多位家长，每条笔记都会记录当前记录人。"
        >
          <button type="button" className="btn ghost mini" onClick={loadRooms}>
            <IconRefresh size={15} />刷新
          </button>
          <button type="button" className="btn pri mini" onClick={openCreateChannel}>
            <IconPlus size={14} />新建共读频道
          </button>
        </PageHead>

        <div className="cr-home">
          <section className="cr-home-main">
            <div className="cr-section-head">
              <div>
                <div className="cr-home-title-row">
                  <h3>正在共读</h3>
                  <span className="pill pen">{activeRooms.length} 个频道</span>
                </div>
                <p>家长和孩子正在一起读的书</p>
              </div>
            </div>
            {activeRooms.length ? (
              <div className="cr-room-grid">
                {activeRooms.map(renderRoomCard)}
              </div>
            ) : (
              <div className="card cr-empty">
                <IconUsers size={24} />
                <b>还没有正在进行的共读</b>
                <p>新建一个共读频道，选好孩子、家长和书籍，就能一起读。</p>
                <button type="button" className="btn pri mini" onClick={openCreateChannel}>
                  <IconPlus size={14} />新建共读频道
                </button>
              </div>
            )}
          </section>

          <aside className="cr-home-side">
            <div className="cr-section-head">
              <div>
                <div className="cr-home-title-row">
                  <h3>历史共读</h3>
                  <span className="pill">{archivedRooms.length}</span>
                </div>
                <p>已结束，仍可查看和修改笔记</p>
              </div>
            </div>
            {archivedRooms.length ? (
              <div className="cr-history-mini">
                {archivedRooms.slice(0, HISTORY_PAGE_SIZE).map(renderHistoryCard)}
              </div>
            ) : (
              <div className="cr-history-empty">
                <span className="cr-history-empty-icon" aria-hidden="true"><IconClock size={18} /></span>
                <b>还没有历史共读</b>
                <p>结束的共读会归档到这里，笔记仍可查看。</p>
              </div>
            )}
            {archivedRooms.length > HISTORY_PAGE_SIZE ? (
              <button type="button" className="cr-history-more"
                onClick={() => { setHistoryPage(1); setHistoryOpen(true); }}>
                查看全部 {archivedRooms.length} 个
                <IconChevronRight size={14} />
              </button>
            ) : null}
          </aside>
        </div>

        {renderChannelEditor()}
        {renderRoomMenu()}

        {historyOpen ? (
          <Modal
            title="历史共读"
            onClose={() => setHistoryOpen(false)}
            wide
            sheetStyle={{ width: 'min(720px, 96vw)' }}
            footer={(
              <div className="cr-history-pager">
                <span>第 {historyPageSafe} / {historyPageCount} 页 · 共 {archivedRooms.length} 个</span>
                <div className="modal-actions">
                  <button type="button" className="btn ghost mini"
                    disabled={historyPageSafe <= 1}
                    onClick={() => setHistoryPage((page) => Math.max(1, page - 1))}>上一页</button>
                  <button type="button" className="btn ghost mini"
                    disabled={historyPageSafe >= historyPageCount}
                    onClick={() => setHistoryPage((page) => Math.min(historyPageCount, page + 1))}>下一页</button>
                </div>
              </div>
            )}
          >
            <div className="cr-history-list">
              {pagedArchivedRooms.map(renderHistoryCard)}
              {!pagedArchivedRooms.length ? (
                <div className="cr-history-empty">
                  <span className="cr-history-empty-icon" aria-hidden="true"><IconClock size={18} /></span>
                  <b>还没有历史共读</b>
                  <p>结束的共读会归档到这里，笔记仍可查看。</p>
                </div>
              ) : null}
            </div>
          </Modal>
        ) : null}

        {pickerOpen ? (
          <BookPicker
            books={books}
            groups={groups}
            value={selectedBookIds}
            unauthorizedNamesFor={unauthorizedNamesFor}
            onClose={() => setPickerOpen(false)}
            onSelect={(bookIds) => {
              setSelectedBookIds(bookIds);
              setPickerOpen(false);
            }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="cr-room-page">
      <header className="cr-room-head">
        <button type="button" className="cr-back" onClick={() => { setRoomData(null); setReaderPanel(null); }}>
          <IconChevronLeft size={17} />共读列表
        </button>
        <div className="cr-room-heading">
          <b>{roomData.room.title || roomData.book.title}</b>
          <span>
            {roomData.book.title}
            {roomData.books?.length > 1 ? ` 等 ${roomData.books.length} 本` : ''}
            {' · '}{chapterTitles[activeChapter] || `第 ${activeChapter + 1} 章`}
            {' · '}{coReadDateText(roomData.room)}
          </span>
        </div>
        <div className="cr-room-identity">
          {activeAuthor ? (
            <>
              <span className="cr-room-author-label">记录人</span>
              <LearnerAvatar
                learner={{ name: activeAuthor.name, avatar: activeAuthor.avatar || '', initial: profileInitial(activeAuthor) }}
                className="sm"
              />
              {roomParents.length > 1 ? (
                <Select
                  value={activeAuthorId}
                  onChange={switchAuthor}
                  options={roomParents.map((profile) => ({ value: profile.id, label: profile.name }))}
                  ariaLabel="选择当前记录人"
                  menuWidth={180}
                />
              ) : <span>{activeAuthor.name}</span>}
              {roomParents.length > 1 ? <span className="cr-room-parent-count">共 {roomParents.length} 位家长</span> : null}
            </>
          ) : <span>本次共读未选择家长</span>}
        </div>
        {roomArchived ? <span className="pill">历史共读</span> : null}
        <button type="button" className="btn ghost mini cr-notes-toggle" onClick={() => setNotesOpen((cur) => !cur)}>
          <IconUsers size={15} />共读互动 {notesCount}
        </button>
        <button type="button" className="btn ghost mini" onClick={openEditChannel}>
          <IconPencil size={13} />编辑频道
        </button>
        {!roomArchived ? (
          <button type="button" className="btn ghost mini danger-text" onClick={archiveRoom}>结束共读</button>
        ) : null}
        <button type="button" className="btn ghost mini danger-text" onClick={deleteRoom} disabled={roomDeleting}>
          {roomDeleting ? '删除中…' : '删除共读'}
        </button>
      </header>

      {roomData.books?.length > 1 ? (
        <div className="cr-room-books" role="tablist" aria-label="共读书籍">
          {roomData.books.map((book) => (
            <button type="button" key={book.id} role="tab"
              aria-selected={book.id === roomData.book.id}
              className={book.id === roomData.book.id ? 'on' : ''}
              onClick={() => switchRoomBook(book.id)}>
              <IconBookOpen size={14} /><span>{book.title}</span>
            </button>
          ))}
        </div>
      ) : null}

      {roomUpcoming ? (
        <div className="cr-history-banner">
          共读将于 {roomData.room.startDate} 开始（{roomData.room.daysUntilStart} 天后）。开始前可以查看和编辑频道信息，暂时不能写共读笔记。
        </div>
      ) : null}

      {roomArchived ? (
        <div className="cr-history-banner">
          这次共读已结束，已纳入历史共读；家长和孩子仍可查看和修改笔记。
        </div>
      ) : null}

      <div className="cr-room-body">
        <section className="cr-reader" style={{ background: readerTheme.bg }} aria-label="共读正文">
          <div className="cr-reader-toolbar"
            style={{ background: readerTheme.bg, color: readerTheme.ink, borderColor: readerTheme.rule }}>
            <button type="button" className="cr-reader-tool" onClick={() => setTocOpen(true)}>目录</button>
            <button type="button" className="cr-reader-tool" onClick={() => setReaderPanel('progress')}>进度</button>
            <button type="button" className="cr-reader-tool" onClick={() => setReaderPanel('theme')}>阅读背景</button>
            <button type="button" className="cr-reader-tool" onClick={() => setReaderPanel('font')}>字体</button>
            <span className="cr-reader-mode">{prefs.pageMode === 'paged' ? '左右翻页' : '上下滚动'}</span>
          </div>
          {prefs.pageMode === 'paged' ? (
            chapterLoading ? (
              <div className="cr-reader-state">正在打开这一章…</div>
            ) : (
              <ChapterPager
                key={`coread-pager-${roomData.room.id}-${activeChapter}`}
                className="cr-reader-pager"
                text={chapterText}
                prefs={prefs}
                initialPage={pagerInitialPage}
                hasPrevChapter={activeChapter > 0}
                hasNextChapter={activeChapter < Math.max(0, total - 1)}
                onPrevChapter={() => jumpToChapter(activeChapter - 1)}
                onNextChapter={() => jumpToChapter(activeChapter + 1)}
                onPageChange={(info) => {
                  const start = Number(info?.pageStart) || 0;
                  setPagerPageStart(start);
                  const length = Math.max(1, String(chapterText || '').length);
                  parentPosRef.current = {
                    chapterIndex: activeChapter,
                    pageIndex: Number(info?.pageIndex) || 0,
                    scrollRatio: Math.min(1, start / length),
                  };
                  reportProgress(activeChapter);
                }}
                annotations={sharedAnnotations.filter((note) => Number(note.chapterIndex) === Number(activeChapter))}
                onAnnotationClick={(id) => {
                  setNotesOpen(true);
                  setFocusNoteId(id);
                }}
              />
            )
          ) : (
            <div className="cr-reader-scroll" ref={scrollRef}>
              <div className="cr-reader-text" style={readerTextStyle(prefs)}>
                <ChapterFeed
                  key={`coread-feed-${feedSession}`}
                  bookId={roomData.book.id}
                  startIndex={feedStart}
                  startRatio={feedStartRatio}
                  total={total}
                  annotations={sharedAnnotations}
                  scrollRef={scrollRef}
                  onActiveChange={(index) => {
                    setActiveChapter(index);
                    parentPosRef.current = { ...parentPosRef.current, chapterIndex: index };
                    reportProgress(index);
                    writeUiState(`coread:${roomData.room.id}:${roomData.book.id}:pos`, { chapterIndex: index });
                  }}
                  onPositionChange={(index, ratio) => {
                    parentPosRef.current = { chapterIndex: index, pageIndex: 0, scrollRatio: ratio };
                    reportProgress(index);
                    writeUiState(`coread:${roomData.room.id}:${roomData.book.id}:pos`, { chapterIndex: index, scrollRatio: ratio });
                  }}
                  onAnnotationClick={(id) => {
                    setNotesOpen(true);
                    setSidebarTab('notes');
                    setFocusNoteId(id);
                  }}
                />
              </div>
            </div>
          )}
        </section>

        <aside className={`cr-notes${notesOpen ? ' open' : ''}`}>
          <div className="cr-notes-head">
            <div className="cr-notes-tabs" role="tablist" aria-label="共读侧栏">
              <button type="button" role="tab" aria-selected={sidebarTab === 'notes'}
                className={sidebarTab === 'notes' ? 'on' : ''}
                onClick={() => setSidebarTab('notes')}>
                共读笔记<span>{notesCount}</span>
              </button>
              <button type="button" role="tab" aria-selected={sidebarTab === 'members'}
                className={sidebarTab === 'members' ? 'on' : ''}
                onClick={() => setSidebarTab('members')}>
                家庭成员<span>{roomParents.length + roomLearners.length}</span>
              </button>
            </div>
            <div className="cr-notes-head-actions">
              <button type="button" className="cr-notes-refresh" onClick={refreshRoom} title="刷新共读信息">
                <IconRefresh size={14} />
              </button>
              <button type="button" className="cr-notes-close" aria-label="关闭侧栏"
                onClick={() => setNotesOpen(false)}>×</button>
            </div>
          </div>
          <div className="cr-notes-body">
            {sidebarTab === 'notes' ? (
              <>
                {roomUpcoming ? (
                  <p className="cr-notes-empty">共读还没开始，暂时不能写笔记；开始后即可记录。</p>
                ) : (
                  <button type="button" className="btn pri mini cr-note-add" onClick={addNoteAtChapter}>
                    <IconPlus size={14} />写一条共读笔记
                  </button>
                )}
                {roomData.notes.length ? roomData.notes.map((note) => {
                  const author = authorForNote(note);
                  const own = !roomUpcoming && note.parentProfileId === activeAuthor?.id && note.authorKind === 'parent';
                  return (
                    <article className={`cr-note${focusNoteId === note.id ? ' focus' : ''}`}
                      data-coread-note={note.id} key={note.id}>
                      <div className="cr-note-head">
                        <LearnerAvatar learner={author} className="sm" />
                        <div className="cr-note-author">
                          <b>{author.name}</b>
                          <span>{author.role} · {note.chapterTitle || `第 ${note.chapterIndex + 1} 章`}</span>
                        </div>
                        <time>{when(note.updatedAt || note.createdAt)}</time>
                      </div>
                      {note.quote ? (
                        <blockquote className="cr-note-quote">
                          <span className="cr-note-quote-label">原文</span>
                          “{note.quote}”
                        </blockquote>
                      ) : null}
                      {note.note ? <p className="cr-note-text"><b>笔记</b>{note.note}</p> : null}
                      {note.thought ? <p className="cr-note-thought"><b>心得</b>{note.thought}</p> : null}
                      <div className="cr-note-actions">
                        {note.quote ? (
                          <button type="button" className="btn ghost mini" onClick={() => jumpToNote(note)}>
                            跳转到原文
                          </button>
                        ) : null}
                        {own ? (
                          <>
                            <button type="button" className="btn ghost mini" onClick={() => editNote(note)}>
                              <IconPencil size={13} />编辑
                            </button>
                            <button type="button" className="btn ghost mini danger-text" onClick={() => removeNote(note)}>
                              <IconTrash size={13} />删除
                            </button>
                          </>
                        ) : null}
                      </div>
                    </article>
                  );
                }) : (
                  <p className="cr-notes-empty">还没有共读笔记。选中正文里的句子，或点上面的按钮写一条。</p>
                )}
              </>
            ) : (
              <div className="cr-member-panel">
                <section>
                  <h4>家长 · {roomParents.length} 位</h4>
                  {roomParents.length ? roomParents.map((profile) => (
                    <div className="cr-member-row" key={profile.id}>
                      <LearnerAvatar
                        learner={{ name: profile.name, avatar: profile.avatar || '', initial: profileInitial(profile) }}
                        className="sm"
                      />
                      <div className="cr-member-row-copy">
                        <b>{profile.name}</b>
                        <small>
                          {(profile.id === activeAuthor?.id ? '家长 · 当前记录人' : '家长')}
                          {' · '}
                          {profile.progress ? `阅读进度 ${profile.progress.percent}%` : '尚未开始阅读'}
                        </small>
                      </div>
                      <span className="cr-member-bar" aria-hidden="true">
                        <i style={{ width: `${profile.progress?.percent || 0}%` }} />
                      </span>
                    </div>
                  )) : <p className="cr-notes-empty">还没有选择家长。</p>}
                </section>
                <section>
                  <h4>孩子 · {roomLearners.length} 位</h4>
                  {roomLearners.length ? roomLearners.map((learner) => {
                    const percent = learner.progress?.percent || 0;
                    return (
                      <div className="cr-member-row" key={learner.id}>
                        <LearnerAvatar learner={learner} className="sm" />
                        <div className="cr-member-row-copy">
                          <b>{learner.name}</b>
                          <small>孩子 · 阅读进度 {percent}%</small>
                        </div>
                        <span className="cr-member-bar" aria-hidden="true">
                          <i style={{ width: `${percent}%` }} />
                        </span>
                      </div>
                    );
                  }) : <p className="cr-notes-empty">还没有选择孩子。</p>}
                </section>
              </div>
            )}
          </div>
        </aside>
      </div>

      {!roomUpcoming ? (
        <SelectionToolbar
          selection={selection}
          onHighlight={highlightSelection}
          onNote={shareNoteSelection}
          onCancel={clearSelection}
          highlightLabel="共读划线"
          noteLabel="写共读笔记"
        />
      ) : null}

      <AnnotationEditor
        draft={noteEditor}
        onClose={() => setNoteEditor(null)}
        onSave={saveNote}
        onDelete={removeNote}
        busy={noteBusy}
      />

      {tocOpen ? (
        <div className="cr-toc-mask" onClick={() => setTocOpen(false)}>
          <aside className="cr-toc" onClick={(event) => event.stopPropagation()}>
            <div className="cr-toc-head">
              <b>目录</b>
              <span>{total} 章</span>
              <button type="button" aria-label="关闭目录" onClick={() => setTocOpen(false)}>×</button>
            </div>
            <div className="cr-toc-list">
              {chapterTitles.map((title, index) => (
                <button type="button" key={index}
                  className={index === activeChapter ? 'on' : ''}
                  onClick={() => { setTocOpen(false); jumpToChapter(index); }}>
                  <span>{title || `第 ${index + 1} 章`}</span>
                  <em>{index + 1}</em>
                </button>
              ))}
            </div>
          </aside>
        </div>
      ) : null}

      {renderChannelEditor()}
      {renderRoomMenu()}

      {pickerOpen ? (
        <BookPicker
          books={books}
          groups={groups}
          value={selectedBookIds}
          unauthorizedNamesFor={unauthorizedNamesFor}
          onClose={() => setPickerOpen(false)}
          onSelect={(bookIds) => {
            setSelectedBookIds(bookIds);
            setPickerOpen(false);
          }}
        />
      ) : null}

      <MobileReaderMenu
        panel={readerPanel}
        onClose={() => setReaderPanel(null)}
        prefs={prefs}
        onChange={updatePrefs}
        chapterIndex={activeChapter}
        chapterTotal={chapterTitles.length}
        labelFor={(index) => chapterTitles[index] || `第 ${index + 1} 章`}
        onJump={jumpToChapter}
      />

    </div>
  );
}
