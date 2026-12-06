import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import {
  LearnerAvatar, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import AvatarCrop from '../components/AvatarCrop.jsx';
import ChapterFeed from '../ChapterFeed.jsx';
import { AnnotationEditor, SelectionToolbar } from '../KidReadingExtras.jsx';
import {
  coReadingApi, profileInitial, readActiveParentProfileId, writeActiveParentProfileId,
} from '../coReadingApi.js';
import { readerTextStyle, useReaderPrefs } from '../readerPrefs.js';
import { readUiState, writeUiState } from '../uiState.js';
import {
  IconBookOpen, IconChevronLeft, IconPencil, IconPlus, IconRefresh, IconTrash, IconUsers,
} from '../icons.jsx';
import '../coReading.css';

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function snippet(value, max = 120) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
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

export default function CoReading({ learners = [] }) {
  const toast = useToast();
  const [prefs] = useReaderPrefs();
  const [profiles, setProfiles] = useState([]);
  const [activeProfileId, setActiveProfileId] = useState(readActiveParentProfileId);
  const [rooms, setRooms] = useState([]);
  const [roomData, setRoomData] = useState(null);
  const [roomLoading, setRoomLoading] = useState(false);
  const [selectedLearner, setSelectedLearner] = useState('');
  const [books, setBooks] = useState([]);
  const [selectedBook, setSelectedBook] = useState('');
  const [creating, setCreating] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [selection, setSelection] = useState(null);
  const [noteEditor, setNoteEditor] = useState(null);
  const [noteBusy, setNoteBusy] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [focusNoteId, setFocusNoteId] = useState('');
  const [feedStart, setFeedStart] = useState(0);
  const [feedStartRatio, setFeedStartRatio] = useState(0);
  const [feedSession, setFeedSession] = useState(0);
  const [activeChapter, setActiveChapter] = useState(0);
  const scrollRef = useRef(null);
  const selectionTimerRef = useRef(0);

  const activeProfile = profileOf(profiles, activeProfileId)
    || (profiles.length ? profiles[0] : null);
  const total = Number(roomData?.book?.total) || 0;
  const chapterTitles = roomData?.book?.chapterTitles || [];
  const learnerOptions = learners.filter((item) => !item.disabled).map((item) => ({
    value: item.id,
    label: `${item.name}${item.grade ? ` · ${item.grade}` : ''}`,
  }));

  const loadProfiles = useCallback(async () => {
    try {
      const out = await coReadingApi.profiles();
      const items = Array.isArray(out.items) ? out.items : [];
      setProfiles(items);
      const saved = readActiveParentProfileId();
      const next = items.some((item) => item.id === saved) ? saved : (items[0]?.id || '');
      setActiveProfileId(next);
      writeActiveParentProfileId(next);
    } catch (e) {
      toast(e.message || '读取共读家长身份失败');
    }
  }, [toast]);

  const loadRooms = useCallback(async () => {
    try {
      const out = await coReadingApi.rooms();
      setRooms(Array.isArray(out.items) ? out.items : []);
    } catch (e) {
      toast(e.message || '读取共读房间失败');
    }
  }, [toast]);

  useEffect(() => {
    loadProfiles();
    loadRooms();
  }, [loadProfiles, loadRooms]);

  useEffect(() => {
    if (selectedLearner && learners.some((item) => item.id === selectedLearner && !item.disabled)) return;
    const first = learners.find((item) => !item.disabled);
    setSelectedLearner(first?.id || '');
  }, [learners, selectedLearner]);

  useEffect(() => {
    if (!selectedLearner) {
      setBooks([]);
      setSelectedBook('');
      return undefined;
    }
    let alive = true;
    api.reading(selectedLearner)
      .then((out) => {
        if (!alive) return;
        const items = (Array.isArray(out) ? out : []).filter(
          (book) => book.status === 'ready' && book.hasChapters && String(book.fileType || '').toLowerCase() !== 'pdf',
        );
        setBooks(items);
        setSelectedBook((cur) => (items.some((book) => book.id === cur) ? cur : (items[0]?.id || '')));
      })
      .catch(() => {
        if (alive) {
          setBooks([]);
          setSelectedBook('');
        }
      });
    return () => { alive = false; };
  }, [selectedLearner]);

  useEffect(() => {
    if (activeProfileId && profiles.some((item) => item.id === activeProfileId)) return;
    const next = profiles[0]?.id || '';
    setActiveProfileId(next);
    writeActiveProfileId(next);
  }, [profiles, activeProfileId]);

  function writeActiveProfileId(id) {
    writeActiveParentProfileId(id);
  }

  function switchProfile(id) {
    setActiveProfileId(id);
    writeActiveProfileId(id);
    toast(`已切换为 ${profileOf(profiles, id)?.name || '家长'}`);
  }

  async function createRoom() {
    if (!activeProfile) {
      toast('请先创建并选择一个共读家长身份');
      setProfilesOpen(true);
      return;
    }
    if (!selectedLearner || !selectedBook) {
      toast('请选择孩子和一本有章节的课外书');
      return;
    }
    setCreating(true);
    try {
      const out = await coReadingApi.createRoom({
        learnerId: selectedLearner,
        bookId: selectedBook,
        parentProfileId: activeProfile.id,
      });
      await loadRooms();
      openRoom(out);
      toast(out.reused ? '已进入共读房间' : '共读房间已创建');
    } catch (e) {
      toast(e.message || '创建共读房间失败');
    } finally {
      setCreating(false);
    }
  }

  function openRoom(out) {
    const saved = readUiState(`coread:${out.room.id}:pos`, null);
    const idx = Number.isInteger(saved?.chapterIndex)
      ? saved.chapterIndex
      : (out.notes?.[0]?.chapterIndex || 0);
    setRoomData({ ...out, notes: Array.isArray(out.notes) ? out.notes : [] });
    setActiveChapter(idx);
    setFeedStart(idx);
    setFeedStartRatio(Number(saved?.scrollRatio) || 0);
    setFeedSession((cur) => cur + 1);
    setSelection(null);
    setNoteEditor(null);
    setNotesOpen(false);
    setFocusNoteId('');
  }

  async function openRoomById(id) {
    setRoomLoading(true);
    try {
      const out = await coReadingApi.room(id);
      openRoom(out);
    } catch (e) {
      toast(e.message || '打开共读房间失败');
    } finally {
      setRoomLoading(false);
    }
  }

  async function refreshRoom() {
    if (!roomData?.room?.id) return;
    try {
      const out = await coReadingApi.room(roomData.room.id);
      setRoomData((prev) => ({ ...out, notes: Array.isArray(out.notes) ? out.notes : (prev?.notes || []) }));
      toast('共读笔记已刷新');
    } catch (e) {
      toast(e.message || '刷新共读笔记失败');
    }
  }

  async function archiveRoom() {
    if (!roomData?.room || !window.confirm('结束这次共读？孩子端将不再显示这个共读房间，已有笔记会保留。')) return;
    try {
      await coReadingApi.archiveRoom(roomData.room.id);
      setRoomData(null);
      await loadRooms();
      toast('这次共读已结束');
    } catch (e) {
      toast(e.message || '结束共读失败');
    }
  }

  function openProfileCreate() {
    setProfilesOpen(false);
    setProfileDraft({ id: '', name: '', avatar: '' });
  }

  function openProfileEdit(profile) {
    setProfilesOpen(false);
    setProfileDraft({ id: profile.id, name: profile.name, avatar: profile.avatar || '' });
  }

  async function saveProfile() {
    if (!profileDraft) return;
    const name = String(profileDraft.name || '').trim();
    if (!name) { toast('请填写家长名字'); return; }
    setProfileBusy(true);
    try {
      let out;
      if (profileDraft.id) {
        out = await coReadingApi.updateProfile(profileDraft.id, { name, avatar: profileDraft.avatar });
        toast('共读身份已更新');
      } else {
        out = await coReadingApi.createProfile({ name, avatar: profileDraft.avatar });
        toast('共读身份已创建');
      }
      setProfileDraft(null);
      await loadProfiles();
      if (out?.profile?.id) {
        setActiveProfileId(out.profile.id);
        writeActiveProfileId(out.profile.id);
      }
      setProfilesOpen(true);
    } catch (e) {
      toast(e.message || '保存共读身份失败');
    } finally {
      setProfileBusy(false);
    }
  }

  async function removeProfile(profile) {
    if (!profile || !window.confirm(`删除“${profile.name}”这个共读身份？已有笔记会保留作者名字。`)) return;
    try {
      await coReadingApi.deleteProfile(profile.id);
      if (activeProfileId === profile.id) {
        setActiveProfileId('');
        writeActiveProfileId('');
      }
      await loadProfiles();
      await loadRooms();
      toast('共读身份已删除');
    } catch (e) {
      toast(e.message || '删除共读身份失败');
    }
  }

  function authorForNote(note) {
    if (note.authorKind === 'learner') {
      const learner = roomData?.learner;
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
  }, [roomData?.room?.id, noteEditor, chapterTitles]);

  function clearSelection() {
    setSelection(null);
    try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
  }

  function noteAuthorDraft() {
    return {
      authorName: activeProfile?.name || '家长',
      authorAvatar: activeProfile?.avatar || '',
      authorInitial: profileInitial(activeProfile),
    };
  }

  function addNoteFromDraft(draft, values = {}) {
    if (!roomData?.room) throw new Error('共读房间不存在');
    if (!activeProfile) throw new Error('请先选择共读家长身份');
    return coReadingApi.addNote(roomData.room.id, {
      ...draft,
      ...values,
      parentProfileId: activeProfile.id,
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
    if (!activeProfile) {
      toast('请先选择共读家长身份');
      setProfilesOpen(true);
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
    if (!activeProfile) {
      toast('请先选择共读家长身份');
      setProfilesOpen(true);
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
          parentProfileId: activeProfile?.id || '',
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
    if (!note?.id || noteBusy || !activeProfile) return;
    if (note.parentProfileId !== activeProfile.id) {
      toast('只能删除当前共读身份写的笔记');
      return;
    }
    if (!window.confirm('删除这条共读笔记？')) return;
    setNoteBusy(true);
    try {
      await coReadingApi.deleteNote(roomData.room.id, note.id, activeProfile.id);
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
    if (!note || note.parentProfileId !== activeProfile?.id) return;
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
  const activeProfileLabel = activeProfile?.name || '选择共读家长';

  if (!roomData) {
    return (
      <div className="cr-page">
        <PageHead
          icon={IconBookOpen}
          title="家庭共读"
          desc="家长和孩子读同一本书，在同一个房间里共享划线、笔记和阅读心得。管理员可以维护多个共读家长身份，每条笔记都会标注是谁写的。"
        >
          <button type="button" className="btn ghost mini" onClick={() => setProfilesOpen(true)}>
            <IconUsers size={15} />共读家长身份
          </button>
          <button type="button" className="btn ghost mini" onClick={loadRooms}>
            <IconRefresh size={15} />刷新
          </button>
        </PageHead>

        <section className="card cr-identity">
          <div className="cr-identity-main">
            <LearnerAvatar
              learner={{ name: activeProfile?.name || '家长', avatar: activeProfile?.avatar || '', initial: profileInitial(activeProfile) }}
              className="lg"
            />
            <div>
              <b>{activeProfileLabel}</b>
              <span>{activeProfile ? '当前共读身份，笔记会显示这个名字和头像' : '还没有共读家长身份，先创建一个'}</span>
            </div>
          </div>
          <div className="cr-identity-actions">
            {profiles.length ? (
              <Select
                value={activeProfileId}
                onChange={switchProfile}
                options={profiles.map((profile) => ({
                  value: profile.id,
                  label: `${profile.name}${profile.id === activeProfileId ? '（当前）' : ''}`,
                }))}
                ariaLabel="选择共读家长身份"
                menuWidth={220}
              />
            ) : null}
            <button type="button" className="btn pri mini" onClick={() => setProfilesOpen(true)}>
              <IconUsers size={15} />管理身份
            </button>
          </div>
        </section>

        <section className="card cr-create">
          <div className="cr-create-copy">
            <b>开一个共读房间</b>
            <span>选择一个孩子和一本有章节的课外书；同一本可以多次进入，笔记会保存在同一个房间。</span>
          </div>
          <div className="cr-create-row">
            <Select
              value={selectedLearner}
              onChange={setSelectedLearner}
              options={learnerOptions}
              ariaLabel="选择孩子"
              placeholder="选择孩子"
              disabled={!learnerOptions.length}
            />
            <Select
              value={selectedBook}
              onChange={setSelectedBook}
              options={books.map((book) => ({ value: book.id, label: book.title }))}
              ariaLabel="选择共读书籍"
              placeholder="选择书籍"
              disabled={!books.length}
              menuWidth={300}
            />
            <button type="button" className="btn pri" onClick={createRoom}
              disabled={creating || !selectedLearner || !selectedBook || !activeProfile}>
              <IconPlus size={16} />{creating ? '创建中…' : '开始共读'}
            </button>
          </div>
          {!books.length && selectedLearner ? (
            <p className="cr-empty-line">这个孩子还没有可共读的章节书；请先在「课外阅读」上传可解析的电子书。</p>
          ) : null}
        </section>

        <section className="cr-rooms">
          <div className="cr-section-head">
            <div>
              <h3>正在共读</h3>
              <p>家长和孩子共享的阅读房间</p>
            </div>
            <span className="pill pen">{rooms.length} 个房间</span>
          </div>
          {rooms.length ? (
            <div className="cr-room-grid">
              {rooms.map((room) => (
                <button type="button" className="card cr-room-card" key={room.id}
                  onClick={() => openRoomById(room.id)} disabled={roomLoading}>
                  <span className="cr-room-cover" aria-hidden="true"><IconBookOpen size={24} /></span>
                  <span className="cr-room-copy">
                    <b>{room.bookTitle}</b>
                    <span className="cr-room-child">
                      <LearnerAvatar
                        learner={{ name: room.learnerName, avatar: room.learnerAvatar, initial: room.learnerInitial }}
                        className="xs"
                      />
                      {room.learnerName}
                    </span>
                    <span className="cr-room-meta">
                      {room.noteCount} 条共享笔记
                      {room.lastNoteAt ? ` · ${when(room.lastNoteAt)}` : ''}
                    </span>
                  </span>
                  <span className="cr-room-go"><IconChevronLeft size={16} /></span>
                </button>
              ))}
            </div>
          ) : (
            <div className="card cr-empty">
              <IconUsers size={24} />
              <b>还没有共读房间</b>
              <p>选好孩子和书后，点「开始共读」。孩子端会在阅读时看到共读入口。</p>
            </div>
          )}
        </section>

        <ProfilesModal
          open={profilesOpen}
          profiles={profiles}
          activeProfileId={activeProfileId}
          onClose={() => setProfilesOpen(false)}
          onSwitch={switchProfile}
          onCreate={openProfileCreate}
          onEdit={openProfileEdit}
          onDelete={removeProfile}
        />

        {profileDraft ? (
          <ProfileForm
            draft={profileDraft}
            busy={profileBusy}
            onChange={setProfileDraft}
            onClose={() => { setProfileDraft(null); setProfilesOpen(true); }}
            onPickAvatar={() => setCropOpen(true)}
            onSave={saveProfile}
          />
        ) : null}
        {cropOpen && profileDraft ? (
          <AvatarCrop
            onClose={() => setCropOpen(false)}
            onCropped={(avatar) => {
              setProfileDraft((cur) => ({ ...cur, avatar }));
              setCropOpen(false);
            }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="cr-room-page">
      <header className="cr-room-head">
        <button type="button" className="cr-back" onClick={() => setRoomData(null)}>
          <IconChevronLeft size={17} />共读列表
        </button>
        <div className="cr-room-heading">
          <b>{roomData.book.title}</b>
          <span>
            {roomData.learner.name} · {chapterTitles[activeChapter] || `第 ${activeChapter + 1} 章`}
            {' · '}孩子进度 {roomData.childProgress?.percent || 0}%
          </span>
        </div>
        <div className="cr-room-identity">
          <LearnerAvatar
            learner={{ name: activeProfile?.name || '家长', avatar: activeProfile?.avatar || '', initial: profileInitial(activeProfile) }}
            className="sm"
          />
          {profiles.length > 1 ? (
            <Select
              value={activeProfileId}
              onChange={switchProfile}
              options={profiles.map((profile) => ({
                value: profile.id,
                label: `${profile.name}${profile.id === activeProfileId ? '（当前）' : ''}`,
              }))}
              ariaLabel="切换共读家长身份"
              menuWidth={220}
            />
          ) : <span>{activeProfile?.name || '家长'}</span>}
          <button type="button" className="btn ghost mini" onClick={() => setProfilesOpen(true)}>
            身份
          </button>
        </div>
        <button type="button" className="btn ghost mini" onClick={() => setNotesOpen((cur) => !cur)}>
          <IconUsers size={15} />共读笔记 {notesCount}
        </button>
        <button type="button" className="btn ghost mini danger-text" onClick={archiveRoom}>结束共读</button>
      </header>

      <div className="cr-room-body">
        <section className="cr-reader" aria-label="共读正文">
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
                  writeUiState(`coread:${roomData.room.id}:pos`, { chapterIndex: index });
                }}
                onPositionChange={(index, ratio) => {
                  writeUiState(`coread:${roomData.room.id}:pos`, { chapterIndex: index, scrollRatio: ratio });
                }}
                onAnnotationClick={(id) => {
                  setNotesOpen(true);
                  setFocusNoteId(id);
                }}
              />
            </div>
          </div>
        </section>

        <aside className={`cr-notes${notesOpen ? ' open' : ''}`}>
          <div className="cr-notes-head">
            <div>
              <b>共读笔记</b>
              <span>{notesCount} 条 · 家长和孩子都能看到</span>
            </div>
            <div className="cr-notes-head-actions">
              <button type="button" className="cr-notes-refresh" onClick={refreshRoom} title="刷新共读笔记">
                <IconRefresh size={14} />
              </button>
              <button type="button" className="cr-notes-close" aria-label="关闭共读笔记"
                onClick={() => setNotesOpen(false)}>×</button>
            </div>
          </div>
          <div className="cr-notes-body">
            <button type="button" className="btn pri mini cr-note-add" onClick={addNoteAtChapter}>
              <IconPlus size={14} />写一条共读笔记
            </button>
            {roomData.notes.length ? roomData.notes.map((note) => {
              const author = authorForNote(note);
              const own = note.parentProfileId === activeProfile?.id && note.authorKind === 'parent';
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
                  {note.quote ? <blockquote>“{snippet(note.quote, 180)}”</blockquote> : null}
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
          </div>
        </aside>
      </div>

      <SelectionToolbar
        selection={selection}
        onHighlight={highlightSelection}
        onNote={shareNoteSelection}
        onCancel={clearSelection}
        highlightLabel="共读划线"
        noteLabel="写共读笔记"
      />

      <AnnotationEditor
        draft={noteEditor}
        onClose={() => setNoteEditor(null)}
        onSave={saveNote}
        onDelete={removeNote}
        busy={noteBusy}
      />

      <ProfilesModal
        open={profilesOpen}
        profiles={profiles}
        activeProfileId={activeProfileId}
        onClose={() => setProfilesOpen(false)}
        onSwitch={switchProfile}
        onCreate={openProfileCreate}
        onEdit={openProfileEdit}
        onDelete={removeProfile}
      />
      {profileDraft ? (
        <ProfileForm
          draft={profileDraft}
          busy={profileBusy}
          onChange={setProfileDraft}
          onClose={() => { setProfileDraft(null); setProfilesOpen(true); }}
          onPickAvatar={() => setCropOpen(true)}
          onSave={saveProfile}
        />
      ) : null}
      {cropOpen && profileDraft ? (
        <AvatarCrop
          onClose={() => setCropOpen(false)}
          onCropped={(avatar) => {
            setProfileDraft((cur) => ({ ...cur, avatar }));
            setCropOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function ProfilesModal({
  open, profiles, activeProfileId, onClose, onSwitch, onCreate, onEdit, onDelete,
}) {
  if (!open) return null;
  return (
    <Modal
      title="共读家长身份"
      onClose={onClose}
      sheetClassName="cr-profiles-sheet"
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn pri mini" onClick={onCreate}>
            <IconPlus size={14} />新增共读身份
          </button>
        </div>
      )}
    >
      <p className="cr-modal-hint">管理员账号只有一个，但可以用不同名字和头像代表不同家长。每条共读笔记会记录当时使用的身份。</p>
      <div className="cr-profile-list">
        {profiles.map((profile) => (
          <div className={`cr-profile-row${profile.id === activeProfileId ? ' on' : ''}`} key={profile.id}>
            <LearnerAvatar
              learner={{ name: profile.name, avatar: profile.avatar || '', initial: profileInitial(profile) }}
              className="lg"
            />
            <div className="cr-profile-copy">
              <b>{profile.name}</b>
              <span>{profile.id === activeProfileId ? '当前共读身份' : '点击使用这个身份'}</span>
            </div>
            <div className="cr-profile-actions">
              {profile.id !== activeProfileId ? (
                <button type="button" className="btn ghost mini" onClick={() => onSwitch(profile.id)}>使用</button>
              ) : null}
              <button type="button" className="btn ghost mini" onClick={() => onEdit(profile)}>
                <IconPencil size={13} />
              </button>
              <button type="button" className="btn ghost mini danger-text" onClick={() => onDelete(profile)}>
                <IconTrash size={13} />
              </button>
            </div>
          </div>
        ))}
        {!profiles.length ? <p className="cr-notes-empty">还没有共读身份，先新增一个家长名字和头像。</p> : null}
      </div>
    </Modal>
  );
}

function ProfileForm({ draft, busy, onChange, onClose, onPickAvatar, onSave }) {
  return (
    <Modal
      title={draft.id ? '编辑共读身份' : '新增共读身份'}
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" onClick={onSave} disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <div className="cr-profile-form">
        <LearnerAvatar
          learner={{ name: draft.name || '家长', avatar: draft.avatar || '', initial: profileInitial(draft) }}
          className="xl"
        />
        <div className="cr-profile-form-avatar">
          <button type="button" className="btn ghost mini" onClick={onPickAvatar}>
            {draft.avatar ? '更换头像' : '上传头像'}
          </button>
          {draft.avatar ? (
            <button type="button" className="btn ghost mini danger-text"
              onClick={() => onChange({ ...draft, avatar: '' })}>移除头像</button>
          ) : null}
        </div>
      </div>
      <label className="cr-field">
        <span>家长名字</span>
        <input
          className="i"
          value={draft.name}
          maxLength={30}
          placeholder="例如：妈妈、爸爸、外婆"
          onChange={(event) => onChange({ ...draft, name: event.target.value })}
        />
      </label>
      <p className="cr-modal-hint">这个名字和头像会显示在孩子端/家长端的每条共读笔记上。</p>
    </Modal>
  );
}
