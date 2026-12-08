import React, { useCallback, useEffect, useRef, useState } from 'react';
import ChapterPager from '../ChapterPager.jsx';
import ChapterFeed from '../ChapterFeed.jsx';
import MobileReaderMenu from '../MobileReaderMenu.jsx';
import ReaderStatusBar, { chapterProgress } from '../ReaderStatusBar.jsx';
import { useConfirm, useToast } from '../components.jsx';
import { AnnotationEditor, KidReadingLibrary, SelectionToolbar } from '../KidReadingExtras.jsx';
import ReaderFontPicker from '../ReaderFontPicker.jsx';
import {
  FONT_MAX, FONT_MIN, READER_THEMES, clampFont, readerTextStyle, themeOf, useReaderPrefs,
} from '../readerPrefs.js';
import { useMediaQuery } from '../useMediaQuery.js';
import { writeUiState } from '../uiState.js';
import { readingSessionApi } from '../readingSessionApi.js';
import { coReadingApi } from '../coReadingApi.js';
import '../coReading.css';
import { normalizeParagraphText } from '../textPager.js';
import {
  IconBookMarked, IconBookOpen, IconChevronDown, IconChevronLeft, IconNotebook, IconPalette, IconPencil, IconToc, IconUsage, IconUsers,
} from '../icons.jsx';

function clampIndex(value, total) {
  return Math.max(0, Math.min(Math.max(0, Number(total) - 1), Number(value) || 0));
}

function textLengthOf(value) {
  return normalizeParagraphText(value || '').length;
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

/**
 * 孩子端课外书阅读台。
 * 正文默认全屏；轻触屏幕呼出顶部返回/书名/章名和底部工具。
 * 进度自动保存、书签、划线笔记是三套独立数据：
 * - reading_progress：系统自动记录最后位置；
 * - reading_bookmarks：用户手动保存的位置；
 * - reading_annotations：选中原文后的划线 + 笔记 + 心得。
 */
export default function KidReadingDesk({
  book,
  chapter,
  chapterIndex,
  chapterTitles = [],
  onSelectChapter,
  onPrevChapter,
  onNextChapter,
  onClose,
  onActiveChapterChange,
  blocked = false,
  requesting = false,
  onRequestMore,
  learningPanel = null,
  onSwitchBook = null,
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const desktop = useMediaQuery('(min-width: 1060px)');
  const [prefs, updatePrefs] = useReaderPrefs();
  const [sideTab, setSideTab] = useState('learning');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const [chromeOpen, setChromeOpen] = useState(false);
  const [hintDone, setHintDone] = useState(false);
  const [panel, setPanel] = useState(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryTab, setLibraryTab] = useState('bookmarks');
  const [bookmarks, setBookmarks] = useState([]);
  const [annotations, setAnnotations] = useState([]);
  const [selection, setSelection] = useState(null);
  const [editor, setEditor] = useState(null);
  const [busy, setBusy] = useState('');
  const [stateReady, setStateReady] = useState(false);
  const [coRead, setCoRead] = useState(null);
  const [coReadNotes, setCoReadNotes] = useState([]);
  const [bookSwitchOpen, setBookSwitchOpen] = useState(false);

  // 记住这个共读频道最后读的是哪本书：本地立即生效，同时上报服务端，跨设备重开也能回到这本。
  const lastBookSentRef = useRef('');
  useEffect(() => {
    const roomId = coRead?.room?.id;
    if (!roomId || !book?.id) return;
    writeUiState(`coread:kid:${roomId}:book`, book.id);
    const key = `${roomId}:${book.id}`;
    if (lastBookSentRef.current === key) return;
    lastBookSentRef.current = key;
    coReadingApi.lastBook(roomId, book.id).catch(() => { /* 记录失败不影响阅读 */ });
  }, [coRead?.room?.id, book?.id]);

  useEffect(() => {
    if (!settingsOpen) return undefined;
    const onDown = (event) => {
      if (event.target.closest('.kid-settings-pop') || event.target.closest('.kid-chrome-tool')) return;
      setSettingsOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setSettingsOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [settingsOpen]);

  // 首次进入阅读台：共读的书默认打开共读笔记，其他书默认书签。
  const sideTabInitRef = useRef(false);
  useEffect(() => {
    if (!desktop || sideTabInitRef.current) return;
    if (coRead?.room) { setSideTab('coread-notes'); sideTabInitRef.current = true; }
    else if (!learningPanel) { setSideTab('bookmarks'); sideTabInitRef.current = true; }
  }, [desktop, coRead?.room, learningPanel]);

  useEffect(() => {
    if (!desktop) return;
    const fallback = coRead?.room ? 'coread-notes' : 'bookmarks';
    if (sideTab === 'learning' && !learningPanel) setSideTab(fallback);
    if (sideTab === 'coread' && !coRead?.room) setSideTab('bookmarks');
    if ((sideTab === 'coread-notes' || sideTab === 'coread-members') && !coRead?.room) {
      setSideTab('bookmarks');
    }
  }, [desktop, learningPanel, coRead?.room, sideTab]);
  const [activeIndex, setActiveIndex] = useState(chapterIndex || 0);
  const [feedStart, setFeedStart] = useState(chapterIndex || 0);
  const [feedStartRatio, setFeedStartRatio] = useState(0);
  const [feedSession, setFeedSession] = useState(0);
  const [pagerInitialPage, setPagerInitialPage] = useState(0);
  const [pagerPage, setPagerPage] = useState(0);
  const [pagerPageStart, setPagerPageStart] = useState(0);
  const [pagerPageCount, setPagerPageCount] = useState(1);
  const [pagerSession, setPagerSession] = useState(0);
  const tocRef = useRef(null);
  const scrollRef = useRef(null);
  const saveTimerRef = useRef(0);
  const selectionTimerRef = useRef(0);
  const latestPositionRef = useRef({
    chapterIndex: chapterIndex || 0,
    pageIndex: 0,
    scrollRatio: 0,
  });
  const interactedRef = useRef(false);
  const theme = themeOf(prefs.theme);
  const total = chapterTitles.length || Number(book?.total) || 0;
  const isPdf = String(book?.fileType || '').toLowerCase() === 'pdf';
  const hasChapters = Boolean(book?.hasChapters && total) && !isPdf;
  const displayIndex = prefs.pageMode === 'paged' ? chapterIndex : activeIndex;
  const chapterTitle = chapterTitles[displayIndex] || chapter?.title || `第 ${displayIndex + 1} 章`;
  const chapterText = chapter?.text || '';
  const chapterStatus = hasChapters ? chapterProgress(displayIndex, total) : { label: '', percent: '' };
  const sharedNoteIds = new Set(coReadNotes.map((note) => note.id));
  const sharedDisplayNotes = coReadNotes
    .filter((note) => note.quote && Number(note.endOffset) > Number(note.startOffset))
    .map((note) => ({ ...note, shared: true }));
  // 同一段文字既有孩子私密划线又有共读划线的，优先显示共读（否则共读 mark 会被私密 mark 盖住）。
  const privateDisplayAnnotations = annotations.filter((note) => !sharedDisplayNotes.some((shared) => (
    Number(note.chapterIndex) === Number(shared.chapterIndex)
    && Number(note.startOffset) < Number(shared.endOffset)
    && Number(note.endOffset) > Number(shared.startOffset)
  )));
  const displayAnnotations = [...privateDisplayAnnotations, ...sharedDisplayNotes];

  const saveProgress = useCallback((position, { immediate = false } = {}) => {
    if (!book?.id || !hasChapters) return;
    latestPositionRef.current = {
      ...latestPositionRef.current,
      ...position,
    };
    window.clearTimeout(saveTimerRef.current);
    const run = () => {
      readingSessionApi.saveProgress(book.id, latestPositionRef.current).catch(() => {
        /* 阅读不因为进度保存失败而中断 */
      });
    };
    if (immediate) run();
    else saveTimerRef.current = window.setTimeout(run, 700);
  }, [book?.id, hasChapters]);

  const flushProgress = useCallback(() => {
    if (!book?.id || !hasChapters) return;
    window.clearTimeout(saveTimerRef.current);
    readingSessionApi.saveProgress(book.id, latestPositionRef.current).catch(() => {});
  }, [book?.id, hasChapters]);

  function closeAllPanels() {
    setTocOpen(false);
    setSideOpen(false);
    setChromeOpen(false);
    setPanel(null);
    setLibraryOpen(false);
    setSelection(null);
    setEditor(null);
  }

  const handleClose = useCallback(() => {
    flushProgress();
    onClose?.();
  }, [flushProgress, onClose]);

  // 打开新书时从服务端位置恢复；同一次会话里也重新取，避免书架缓存旧位置。
  useEffect(() => {
    const pos = book?.position;
    const posChapter = pos && Number.isInteger(Number(pos.chapter)) ? Number(pos.chapter) : null;
    const targetChapter = posChapter != null ? clampIndex(posChapter, total) : clampIndex(chapterIndex, total);
    const targetRatio = posChapter != null && posChapter === targetChapter ? Number(pos.scrollRatio) || 0 : 0;
    const targetPage = posChapter != null && posChapter === targetChapter ? Number(pos.pageIndex) || 0 : 0;
    interactedRef.current = false;
    setStateReady(false);
    latestPositionRef.current = {
      chapterIndex: targetChapter, pageIndex: targetPage, scrollRatio: targetRatio,
    };
    setActiveIndex(targetChapter);
    setFeedStart(targetChapter);
    setFeedStartRatio(targetRatio);
    setFeedSession((cur) => cur + 1);
    setPagerInitialPage(targetPage);
    setPagerPage(targetPage);
    setPagerSession((cur) => cur + 1);
    setChromeOpen(false);
    setPanel(null);
    setTocOpen(false);
    setSideOpen(false);
    setLibraryOpen(false);
    setSelection(null);
    setEditor(null);
  }, [book?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 一次性读取服务端最新进度、书签和笔记；页面刷新/重新打开都以服务端为准。
  useEffect(() => {
    if (!book?.id) {
      setStateReady(true);
      return undefined;
    }
    let alive = true;
    readingSessionApi.state(book.id)
      .then((out) => {
        if (!alive) return;
        setBookmarks(Array.isArray(out.bookmarks) ? out.bookmarks : []);
        setAnnotations(Array.isArray(out.annotations) ? out.annotations : []);
        const progress = out.progress;
        if (interactedRef.current || !progress || !Number.isInteger(Number(progress.chapterIndex))) return;
        const target = clampIndex(progress.chapterIndex, total);
        const ratio = Math.max(0, Math.min(1, Number(progress.scrollRatio) || 0));
        const page = Math.max(0, Number(progress.pageIndex) || 0);
        latestPositionRef.current = { chapterIndex: target, pageIndex: page, scrollRatio: ratio };
        if (target !== (chapterIndex || 0)) {
          setActiveIndex(target);
          setFeedStart(target);
          setFeedStartRatio(ratio);
          setFeedSession((cur) => cur + 1);
          setPagerInitialPage(page);
          setPagerPage(page);
          setPagerSession((cur) => cur + 1);
          onSelectChapter?.(target);
          return;
        }
        setFeedStartRatio(ratio);
        setPagerInitialPage(page);
        setPagerPage(page);
        if (prefs.pageMode === 'scroll' && ratio > 0.001) setFeedSession((cur) => cur + 1);
        if (prefs.pageMode === 'paged' && page > 0) setPagerSession((cur) => cur + 1);
      })
      .catch(() => {
        if (alive) {
          setBookmarks([]);
          setAnnotations([]);
        }
      })
      .finally(() => {
        if (alive) setStateReady(true);
      });
    return () => { alive = false; };
  }, [book?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!book?.id) return undefined;
    let alive = true;
    coReadingApi.roomByBook(book.id)
      .then((out) => {
        if (!alive) return;
        if (out?.room) {
          setCoRead(out);
          setCoReadNotes(Array.isArray(out.notes) ? out.notes : []);
        } else {
          setCoRead(null);
          setCoReadNotes([]);
        }
      })
      .catch(() => {
        if (alive) {
          setCoRead(null);
          setCoReadNotes([]);
        }
      });
    return () => { alive = false; };
  }, [book?.id]);

  async function refreshCoRead() {
    if (!coRead?.room?.id) return;
    try {
      const out = await coReadingApi.room(coRead.room.id, book?.id || '');
      setCoRead(out);
      setCoReadNotes(Array.isArray(out.notes) ? out.notes : []);
      toast('共读笔记已刷新');
    } catch (e) {
      toast(e.message || '刷新共读笔记失败');
    }
  }

  useEffect(() => {
    const roomId = coRead?.room?.id;
    if (!roomId) return undefined;
    let alive = true;
    const sync = async () => {
      try {
        const out = await coReadingApi.room(roomId, book?.id || '');
        if (!alive) return;
        setCoRead(out);
        setCoReadNotes(Array.isArray(out.notes) ? out.notes : []);
      } catch { /* 保持现有笔记；可手动刷新 */ }
    };
    const timer = window.setInterval(sync, 6000);
    window.addEventListener('focus', sync);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [coRead?.room?.id, book?.id]);

  async function openCoRead() {
    if (coRead?.room) {
      openLibrary('coread');
      refreshCoRead();
      return;
    }
    if (!book?.id) return;
    try {
      const out = await coReadingApi.roomByBook(book.id);
      if (out?.room) {
        setCoRead(out);
        setCoReadNotes(Array.isArray(out.notes) ? out.notes : []);
        openLibrary('coread');
        return;
      }
    } catch { /* 下面统一提示 */ }
    toast('家长还没有开启这本书的共读');
  }

  useEffect(() => {
    if (!hasChapters || prefs.pageMode !== 'scroll') return;
    setFeedStart(chapterIndex || 0);
    setFeedStartRatio(0);
    setFeedSession((cur) => cur + 1);
    setActiveIndex(chapterIndex || 0);
  }, [prefs.pageMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // 离开阅读台/切到后台时补一次保存，避免最后 700ms 的移动丢失。
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushProgress();
    };
    const onPageHide = () => flushProgress();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      window.clearTimeout(saveTimerRef.current);
      window.clearTimeout(selectionTimerRef.current);
      flushProgress();
    };
  }, [flushProgress]);

  useEffect(() => {
    const box = tocRef.current;
    const active = box?.querySelector('.on');
    if (!box || !active) return;
    const target = active.offsetTop - box.clientHeight / 2 + active.clientHeight / 2;
    box.scrollTop = Math.max(0, target);
  }, [displayIndex, total, tocOpen]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (editor) { setEditor(null); return; }
      if (libraryOpen) { setLibraryOpen(false); return; }
      if (panel) { setPanel(null); return; }
      if (tocOpen) { setTocOpen(false); return; }
      if (sideOpen) { setSideOpen(false); return; }
      if (chromeOpen) { setChromeOpen(false); return; }
      handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor, libraryOpen, panel, tocOpen, sideOpen, chromeOpen, handleClose]);

  const toggleChrome = useCallback((event) => {
    if (typeof window !== 'undefined' && window.getSelection?.()?.toString?.()) return;
    if (event?.target?.closest?.('a,button,input,textarea,select,[role="button"],mark')) return;
    setChromeOpen((cur) => !cur);
    setPanel(null);
    setHintDone(true);
  }, []);

  function handleActiveChange(index) {
    setActiveIndex(index);
    onActiveChapterChange?.(index);
  }

  function handlePositionChange(index, ratio) {
    interactedRef.current = true;
    setChromeOpen(false);
    saveProgress({
      chapterIndex: index,
      pageIndex: 0,
      scrollRatio: Math.max(0, Math.min(1, Number(ratio) || 0)),
    });
  }

  function handlePageChange({ pageIndex, pageCount, pageStart }) {
    interactedRef.current = true;
    setPagerPage(pageIndex);
    setPagerPageCount(Math.max(1, pageCount || 1));
    setPagerPageStart(pageStart || 0);
    const length = textLengthOf(chapterText);
    saveProgress({
      chapterIndex: chapterIndex || 0,
      pageIndex,
      scrollRatio: length ? Math.min(1, Math.max(0, (pageStart || 0) / length)) : 0,
    });
  }

  function jumpTo(index, target = {}) {
    const safe = clampIndex(index, total);
    const ratio = Math.max(0, Math.min(1, Number(target.scrollRatio) || 0));
    const page = Math.max(0, Number(target.pageIndex) || 0);
    setActiveIndex(safe);
    setFeedStart(safe);
    setFeedStartRatio(ratio);
    setFeedSession((cur) => cur + 1);
    setPagerInitialPage(page);
    setPagerPage(page);
    setPagerSession((cur) => cur + 1);
    saveProgress({ chapterIndex: safe, pageIndex: page, scrollRatio: ratio }, { immediate: true });
    onSelectChapter?.(safe);
    setTocOpen(false);
    setChromeOpen(false);
    setPanel(null);
    setLibraryOpen(false);
    setSelection(null);
    setEditor(null);
  }

  function openLibrary(tab) {
    setLibraryTab(tab);
    setLibraryOpen(true);
    setChromeOpen(false);
    setPanel(null);
    setSelection(null);
  }

  function currentPosition() {
    if (prefs.pageMode === 'paged') {
      const length = textLengthOf(chapterText);
      return {
        chapterIndex: chapterIndex || 0,
        pageIndex: pagerPage,
        scrollRatio: length ? Math.min(1, Math.max(0, pagerPageStart / length)) : 0,
      };
    }
    return {
      chapterIndex: latestPositionRef.current.chapterIndex ?? activeIndex,
      pageIndex: 0,
      scrollRatio: latestPositionRef.current.scrollRatio || 0,
    };
  }

  function currentExcerpt(position) {
    const text = normalizeParagraphText(chapterText).replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const at = Math.floor(text.length * (Number(position.scrollRatio) || 0));
    return text.slice(Math.max(0, at), Math.max(0, at) + 100).trim() || text.slice(0, 100);
  }

  async function addBookmark() {
    if (!hasChapters || busy) return;
    const pos = currentPosition();
    const idx = clampIndex(pos.chapterIndex, total);
    setBusy('bookmark');
    try {
      const out = await readingSessionApi.createBookmark(book.id, {
        ...pos,
        chapterTitle: chapterTitles[idx] || chapter?.title || `第 ${idx + 1} 章`,
        excerpt: currentExcerpt(pos),
      });
      setBookmarks((cur) => [out.bookmark, ...cur]);
      toast('已添加书签');
    } catch (e) {
      toast(e.message || '添加书签失败');
    } finally {
      setBusy('');
    }
  }

  async function removeBookmark(item) {
    if (!item?.id || busy) return;
    if (!(await confirm({
      title: '删除书签',
      message: '删除这个书签？',
      confirmText: '删除',
      danger: true,
    }))) return;
    setBusy('bookmark-delete');
    try {
      await readingSessionApi.deleteBookmark(book.id, item.id);
      setBookmarks((cur) => cur.filter((row) => row.id !== item.id));
      toast('书签已删除');
    } catch (e) {
      toast(e.message || '删除书签失败');
    } finally {
      setBusy('');
    }
  }

  function jumpToBookmark(item) {
    jumpTo(item.chapterIndex, { pageIndex: item.pageIndex, scrollRatio: item.scrollRatio });
  }

  function jumpToAnnotation(item) {
    jumpTo(item.chapterIndex, { pageIndex: item.pageIndex, scrollRatio: item.scrollRatio });
  }

  function clearSelection() {
    setSelection(null);
    try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
  }

  // 选中正文后给出“划线 / 写笔记”操作；只接受同一章/同一页内的选择。
  useEffect(() => {
    if (!hasChapters || blocked || libraryOpen || editor) return undefined;
    const onSelectionChange = () => {
      window.clearTimeout(selectionTimerRef.current);
      selectionTimerRef.current = window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) {
          setSelection(null);
          return;
        }
        const range = sel.getRangeAt(0);
        const quote = sel.toString().replace(/\s+/g, ' ').trim();
        if (!quote) { setSelection(null); return; }
        const startEl = elementOf(range.startContainer);
        const endEl = elementOf(range.endContainer);
        if (!startEl || !endEl) return;

        const startChapterText = startEl.closest?.('.br-chapter-text');
        const endChapterText = endEl.closest?.('.br-chapter-text');
        if (startChapterText && startChapterText === endChapterText) {
          const section = startChapterText.closest?.('[data-feed-index]');
          const index = Number(section?.dataset.feedIndex);
          if (!Number.isInteger(index)) return;
          const start = offsetWithin(startChapterText, range.startContainer, range.startOffset);
          const end = offsetWithin(startChapterText, range.endContainer, range.endOffset);
          if (end <= start) return;
          const length = startChapterText.textContent?.length || 1;
          setSelection({
            chapterIndex: index,
            chapterTitle: chapterTitles[index] || `第 ${index + 1} 章`,
            startOffset: start,
            endOffset: end,
            quote: quote.slice(0, 4000),
            pageIndex: 0,
            scrollRatio: Math.min(1, start / Math.max(1, length)),
          });
          return;
        }

        const startPage = startEl.closest?.('.chapter-pager-page');
        const endPage = endEl.closest?.('.chapter-pager-page');
        if (startPage && startPage === endPage) {
          const start = offsetWithin(startPage, range.startContainer, range.startOffset);
          const end = offsetWithin(startPage, range.endContainer, range.endOffset);
          if (end <= start) return;
          const absStart = pagerPageStart + start;
          const absEnd = pagerPageStart + end;
          const length = textLengthOf(chapterText) || 1;
          setSelection({
            chapterIndex: chapterIndex || 0,
            chapterTitle: chapterTitles[chapterIndex || 0] || `第 ${(chapterIndex || 0) + 1} 章`,
            startOffset: absStart,
            endOffset: absEnd,
            quote: quote.slice(0, 4000),
            pageIndex: pagerPage,
            scrollRatio: Math.min(1, absStart / Math.max(1, length)),
          });
        }
      }, 220);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      window.clearTimeout(selectionTimerRef.current);
    };
  }, [hasChapters, blocked, libraryOpen, editor, chapterIndex, chapterText, chapterTitles, pagerPage, pagerPageStart]);

  async function saveAnnotation(values) {
    if (!editor || busy) return;
    setBusy('annotation');
    try {
      if (editor.coread) {
        if (!coRead?.room) throw new Error('共读房间不存在');
        if (editor.id) {
          const out = await coReadingApi.updateNote(coRead.room.id, editor.id, values);
          setCoReadNotes((cur) => cur.map((row) => (row.id === out.note.id ? out.note : row)));
          toast('共读笔记已更新');
        } else {
          const out = await coReadingApi.addNote(coRead.room.id, {
            ...editor,
            bookId: coRead.book?.id || book?.id || '',
            note: values.note,
            thought: values.thought,
          });
          setCoReadNotes((cur) => [...cur, out.note]);
          toast('已保存共读笔记');
        }
      } else if (editor.id) {
        const out = await readingSessionApi.updateAnnotation(book.id, editor.id, values);
        setAnnotations((cur) => cur.map((row) => (row.id === out.annotation.id ? out.annotation : row)));
        toast('笔记已更新');
      } else {
        const out = await readingSessionApi.createAnnotation(book.id, {
          ...editor,
          note: values.note,
          thought: values.thought,
        });
        setAnnotations((cur) => [...cur, out.annotation]);
        toast('已划线并保存笔记');
      }
      setEditor(null);
      clearSelection();
    } catch (e) {
      toast(e.message || '保存笔记失败');
    } finally {
      setBusy('');
    }
  }

  async function removeAnnotation(item) {
    if (!item?.id || busy) return;
    if (!(await confirm({
      title: '删除划线笔记',
      message: '删除这条划线笔记？',
      confirmText: '删除',
      danger: true,
    }))) return;
    setBusy('annotation-delete');
    try {
      await readingSessionApi.deleteAnnotation(book.id, item.id);
      setAnnotations((cur) => cur.filter((row) => row.id !== item.id));
      setEditor(null);
      toast('划线笔记已删除');
    } catch (e) {
      toast(e.message || '删除笔记失败');
    } finally {
      setBusy('');
    }
  }

  async function highlightSelection() {
    if (!selection || busy) return;
    const draft = { ...selection };
    setBusy('annotation');
    try {
      const out = await readingSessionApi.createAnnotation(book.id, {
        ...draft, note: '', thought: '',
      });
      setAnnotations((cur) => [...cur, out.annotation]);
      toast('已划线');
      clearSelection();
    } catch (e) {
      toast(e.message || '划线失败');
    } finally {
      setBusy('');
    }
  }

  function noteSelection() {
    if (!selection) return;
    setEditor({ ...selection, mode: 'note' });
    setSelection(null);
    try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
  }

  function editAnnotation(item) {
    setLibraryOpen(false);
    setEditor({ ...item });
  }

  function handleAnnotationClick(id) {
    if (sharedNoteIds.has(id)) {
      setLibraryTab('coread');
      setLibraryOpen(true);
      setChromeOpen(false);
      return;
    }
    const item = annotations.find((row) => row.id === id);
    if (item) editAnnotation(item);
  }

  function coReadAuthorFields() {
    return {
      authorName: coRead?.learner?.name || '孩子',
      authorAvatar: coRead?.learner?.avatar || '',
      authorInitial: coRead?.learner?.initial || '学',
    };
  }

  function shareSelection() {
    if (!selection) return;
    if (!coRead?.room) {
      toast('家长还没有开启这本书的共读');
      return;
    }
    setEditor({
      ...selection,
      ...coReadAuthorFields(),
      mode: 'coread',
      coread: true,
    });
    setSelection(null);
    try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
  }

  function addCoReadNote() {
    if (!coRead?.room) {
      toast('家长还没有开启这本书的共读');
      return;
    }
    setLibraryOpen(false);
    setEditor({
      chapterIndex: displayIndex,
      chapterTitle: chapterTitles[displayIndex] || chapter?.title || `第 ${displayIndex + 1} 章`,
      startOffset: 0,
      endOffset: 0,
      quote: '',
      pageIndex: prefs.pageMode === 'paged' ? pagerPage : 0,
      scrollRatio: prefs.pageMode === 'paged'
        ? (textLengthOf(chapterText) ? Math.min(1, pagerPageStart / textLengthOf(chapterText)) : 0)
        : (latestPositionRef.current.scrollRatio || 0),
      ...coReadAuthorFields(),
      mode: 'coread',
      coread: true,
    });
  }

  function editCoReadNote(item) {
    if (!item || item.authorKind !== 'learner') return;
    setLibraryOpen(false);
    setEditor({
      ...item,
      ...coReadAuthorFields(),
      mode: 'coread',
      coread: true,
    });
  }

  async function removeCoReadNote(item) {
    if (!item?.id || !coRead?.room || busy) return;
    if (!(await confirm({
      title: '删除共读笔记',
      message: '删除这条共读笔记？',
      confirmText: '删除',
      danger: true,
    }))) return;
    setBusy('coread-note');
    try {
      await coReadingApi.deleteNote(coRead.room.id, item.id);
      setCoReadNotes((cur) => cur.filter((row) => row.id !== item.id));
      setEditor(null);
      toast('共读笔记已删除');
    } catch (e) {
      toast(e.message || '删除共读笔记失败');
    } finally {
      setBusy('');
    }
  }

  function jumpToCoReadNote(item) {
    jumpTo(item.chapterIndex, { pageIndex: item.pageIndex, scrollRatio: item.scrollRatio });
  }

  function goChapter(delta) {
    setPagerInitialPage(0);
    setPagerPage(0);
    setPagerSession((cur) => cur + 1);
    if (delta < 0) onPrevChapter?.();
    else onNextChapter?.();
  }

  const chapterPercent = total ? Math.round(((displayIndex + 1) / total) * 100) : 0;
  const coReadLabel = coRead?.room?.status === 'archived' ? '历史共读' : '共读';
  const sideTabs = [
    coRead?.room ? { key: 'coread-notes', label: `${coReadLabel}笔记`, Icon: IconBookOpen } : null,
    coRead?.room ? { key: 'coread-members', label: '家庭成员', Icon: IconUsers } : null,
    learningPanel ? { key: 'learning', label: '学习卡', Icon: IconNotebook } : null,
    { key: 'bookmarks', label: '书签', Icon: IconBookMarked },
    { key: 'notes', label: '笔记', Icon: IconPencil },
  ].filter(Boolean);
  const settingsContent = (
    <div className="kid-side-settings">
      <ReaderFontPicker value={prefs.fontFamily}
        onChange={(fontFamily) => updatePrefs({ fontFamily })} />
      <section className="kid-side-block">
        <div className="kid-side-block-head">
          <b>字号</b><span>{prefs.fontSize}px</span>
        </div>
        <div className="kid-side-row">
          <button type="button" className="reader-step" disabled={prefs.fontSize <= FONT_MIN}
            onClick={() => updatePrefs({ fontSize: clampFont(prefs.fontSize - 1) })}>A−</button>
          <button type="button" className="reader-step" disabled={prefs.fontSize >= FONT_MAX}
            onClick={() => updatePrefs({ fontSize: clampFont(prefs.fontSize + 1) })}>A+</button>
        </div>
      </section>
      <section className="kid-side-block">
        <div className="kid-side-block-head"><b>行距</b></div>
        <div className="kid-side-row">
          {[{ value: 1.7, label: '紧凑' }, { value: 1.95, label: '标准' }, { value: 2.2, label: '宽松' }].map((item) => (
            <button type="button" key={item.value}
              className={`reader-choice${Math.abs(prefs.lineHeight - item.value) < 0.01 ? ' on' : ''}`}
              onClick={() => updatePrefs({ lineHeight: item.value })}>{item.label}</button>
          ))}
        </div>
      </section>
      <section className="kid-side-block">
        <div className="kid-side-block-head"><b>阅读背景</b></div>
        <div className="reader-theme-grid">
          {READER_THEMES.map((item) => (
            <button type="button" key={item.value}
              className={`reader-theme${prefs.theme === item.value ? ' on' : ''}`}
              onClick={() => updatePrefs({ theme: item.value })}>
              <i style={{ background: item.bg, borderColor: item.rule }} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );

  const sideContent = sideTab === 'learning' ? learningPanel
    : (
      <KidReadingLibrary
        inline
        open
        tab={sideTab}
        bookmarks={bookmarks}
        annotations={annotations}
        onAddBookmark={addBookmark}
        onJumpBookmark={jumpToBookmark}
        onDeleteBookmark={removeBookmark}
        onJumpAnnotation={jumpToAnnotation}
        onEditAnnotation={editAnnotation}
        onDeleteAnnotation={removeAnnotation}
        busy={busy}
        coRead={coRead}
        coReadNotes={coReadNotes}
        onAddCoReadNote={addCoReadNote}
        onJumpCoRead={jumpToCoReadNote}
        onEditCoRead={editCoReadNote}
        onDeleteCoReadNote={removeCoReadNote}
        onRefreshCoRead={refreshCoRead}
      />
    );

  const actionCount = (hasChapters ? 5 : 0) + 2 + (learningPanel ? 1 : 0);

  return (
    <div className={`kid-read-mask${!desktop && chromeOpen ? ' chrome-open' : ''}${desktop ? ' desktop' : ''}`}>
      <>
          <header className={`kid-chrome-top${chromeOpen ? ' open' : ''}`} aria-hidden={!desktop && !chromeOpen}>
            <button type="button" className="kid-chrome-back" aria-label="返回书架" onClick={handleClose}>
              <IconChevronLeft size={22} />
            </button>
            <div className="kid-chrome-heading">
              <b title={book?.title || ''}>{book?.title || '正在打开…'}</b>
              <span>{hasChapters
                ? `${chapterTitle}${chapterStatus.percent ? ` · ${chapterStatus.percent}` : ''}`
                : (book?.mode || '')}</span>
            </div>
            {coRead?.room && (coRead.books?.length || 0) > 1 ? (
              <div className="kid-book-switch">
                <button type="button" className="kid-book-switch-btn"
                  aria-expanded={bookSwitchOpen} aria-haspopup="listbox"
                  onClick={() => setBookSwitchOpen((v) => !v)}>
                  <IconBookOpen size={14} />
                  <span>{coRead.books.find((item) => item.id === book?.id)?.title || book?.title || '切换书籍'}</span>
                  <IconChevronDown size={13} />
                </button>
                {bookSwitchOpen ? (
                  <>
                    <button type="button" className="kid-book-switch-shade" aria-label="关闭书籍列表"
                      onClick={() => setBookSwitchOpen(false)} />
                    <div className="kid-book-switch-menu" role="listbox" aria-label="共读书籍">
                      <div className="kid-book-switch-head">共读里的书 · {coRead.books.length} 本</div>
                      {coRead.books.map((item) => (
                        <button type="button" key={item.id} role="option"
                          aria-selected={item.id === book?.id}
                          className={`kid-book-switch-item${item.id === book?.id ? ' on' : ''}`}
                          onClick={() => {
                            setBookSwitchOpen(false);
                            if (item.id !== book?.id) onSwitchBook?.(item.id, coRead.room.id);
                          }}>
                          <span>{item.title}</span>
                          {item.id === book?.id ? <em>当前</em> : null}
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
            {desktop ? (
              <div className="kid-chrome-tools">
                <button type="button"
                  className={`kid-chrome-tool${settingsOpen ? ' on' : ''}`}
                  aria-expanded={settingsOpen} aria-haspopup="dialog"
                  onClick={() => setSettingsOpen((v) => !v)}>
                  <IconPalette size={17} />
                  <span>设置</span>
                </button>
              </div>
            ) : null}
          </header>

          {desktop && settingsOpen ? (
            <div className="kid-settings-pop" role="dialog" aria-label="阅读设置">
              <div className="kid-settings-pop-head">
                <b>阅读设置</b>
                <button type="button" aria-label="关闭设置" onClick={() => setSettingsOpen(false)}>×</button>
              </div>
              <div className="kid-settings-pop-body">{settingsContent}</div>
            </div>
          ) : null}

          {!desktop ? (
          <div className={`kid-chrome-bottom${actionCount > 5 ? ' dense' : ''}${chromeOpen ? ' open' : ''}`}
            aria-hidden={!chromeOpen}
            style={{ gridTemplateColumns: `repeat(${Math.max(1, actionCount)}, minmax(0, 1fr))` }}>
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={() => setTocOpen(true)}>
                <IconToc size={19} />
                <span>目录</span>
              </button>
            ) : null}
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={() => setPanel('progress')}>
                <IconUsage size={19} />
                <span>进度</span>
              </button>
            ) : null}
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={() => openLibrary('bookmarks')}>
                <IconBookMarked size={19} />
                <span>书签</span>
              </button>
            ) : null}
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={() => openLibrary('notes')}>
                <IconPencil size={19} />
                <span>笔记</span>
              </button>
            ) : null}
            {hasChapters ? (
              <button type="button" className="kid-chrome-action" onClick={openCoRead}>
                <IconUsers size={19} />
                <span>{coRead?.room?.status === 'archived' ? '历史共读' : '共读'}</span>
              </button>
            ) : null}
            <button type="button" className="kid-chrome-action" onClick={() => setPanel('theme')}>
              <IconPalette size={19} />
              <span>阅读背景</span>
            </button>
            <button type="button" className="kid-chrome-action" onClick={() => setPanel('font')}>
              <span className="kid-font-aa">Aa</span>
              <span>字体</span>
            </button>
            {learningPanel ? (
              <button type="button" className="kid-chrome-action" onClick={() => setSideOpen(true)}>
                <IconNotebook size={19} />
                <span>学习卡</span>
              </button>
            ) : null}
          </div>
          ) : null}
        </>

      {hasChapters && !blocked ? (
        <ReaderStatusBar
          className="kid-statusbar"
          title={book?.title || ''}
          progress={chapterStatus.label}
          prefs={prefs}
        />
      ) : null}

      <div className="kid-read-body">
        {hasChapters ? (
          <aside className={`kid-read-toc${tocOpen ? ' open' : ''}`}>
            <div className="kid-read-toc-head">
              <b>目录</b>
              <span>{total} 章</span>
              <button type="button" className="kid-read-drawer-close toc-close"
                aria-label="关闭目录" onClick={() => setTocOpen(false)}>×</button>
            </div>
            <div className="kid-read-toc-list" ref={tocRef}>
              {chapterTitles.map((title, index) => (
                <button type="button" key={index}
                  className={index === displayIndex ? 'on' : ''}
                  onClick={() => jumpTo(index)}>
                  <span>{title || `第 ${index + 1} 章`}</span>
                  <em>{index + 1}</em>
                </button>
              ))}
            </div>
          </aside>
        ) : null}

        <main className="kid-read-main" style={{ background: theme.bg }}>
          {blocked ? (
            <div className="kid-read-blocked">
              <b>今天的课外阅读时间已经用完</b>
              <span>可以请家长重置阅读时长，或发送一次加时申请。</span>
              <button type="button" className="btn ghost mini" disabled={requesting} onClick={onRequestMore}>
                {requesting ? '发送中…' : '申请更多时间'}
              </button>
            </div>
          ) : null}

          {!blocked && hasChapters && !stateReady ? (
            <div className="kid-read-state">正在恢复阅读位置…</div>
          ) : null}

          {!blocked && hasChapters && stateReady ? (
            prefs.pageMode === 'paged' ? (
              chapter ? (
                <ChapterPager
                  key={`kid-pager-${chapterIndex}-${pagerSession}`}
                  className="kid-read-pager"
                  text={chapterText}
                  prefs={prefs}
                  initialPage={pagerInitialPage}
                  annotations={displayAnnotations.filter((item) => Number(item.chapterIndex) === Number(chapterIndex))}
                  onAnnotationClick={handleAnnotationClick}
                  onPageChange={handlePageChange}
                  hasPrevChapter={chapterIndex > 0}
                  hasNextChapter={chapterIndex < total - 1}
                  onPrevChapter={() => goChapter(-1)}
                  onNextChapter={() => goChapter(1)}
                  onTap={desktop ? undefined : toggleChrome}
                  onSwipe={() => setChromeOpen(false)}
                />
              ) : <div className="kid-read-state">正在打开这一章…</div>
            ) : (
              <div className="kid-read-scroll" ref={scrollRef} onClick={desktop ? undefined : toggleChrome}>
                <div className="kid-read-text" style={readerTextStyle(prefs)}>
                  <ChapterFeed
                    key={`kid-feed-${feedSession}`}
                    bookId={book.id}
                    startIndex={feedStart}
                    startRatio={feedStartRatio}
                    total={total}
                    annotations={displayAnnotations}
                    scrollRef={scrollRef}
                    onActiveChange={handleActiveChange}
                    onPositionChange={handlePositionChange}
                    onAnnotationClick={handleAnnotationClick}
                  />
                </div>
              </div>
            )
          ) : null}

          {!blocked && !hasChapters ? (
            <div className="kid-read-state">
              <b>{book?.hasFile ? '这本书以原文件保存' : '这本书还没有正文'}</b>
              <p>{book?.hasFile
                ? '可以打开原版阅读，或请家长上传可解析的电子书。'
                : '请让家长上传电子书后再来阅读。'}</p>
              {book?.hasFile ? (
                <button type="button" className="btn pri mini"
                  onClick={() => window.location.assign(`/read-book/${book.id}`)}>
                  打开原版阅读
                </button>
              ) : null}
            </div>
          ) : null}
        </main>

        {(learningPanel || desktop) ? (
          <aside className={`kid-read-side${sideOpen ? ' open' : ''}${desktop ? ' desktop' : ''}`}>
            {desktop ? (
              <>
                <div className="kid-side-tabs" role="tablist" aria-label="阅读侧栏">
                  {sideTabs.map(({ key, label, Icon }) => (
                    <button type="button" key={key} role="tab" aria-selected={sideTab === key}
                      className={sideTab === key ? 'on' : ''}
                      onClick={() => setSideTab(key)}>
                      <Icon size={16} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <div className="kid-read-side-scroll">{sideContent}</div>
              </>
            ) : (
              <>
                <div className="kid-read-side-head">
                  <b>本章学习卡</b>
                  <button type="button" className="kid-read-drawer-close side-close"
                    aria-label="关闭学习卡" onClick={() => setSideOpen(false)}>×</button>
                </div>
                <div className="kid-read-side-scroll">{learningPanel}</div>
              </>
            )}
          </aside>
        ) : null}

        {(tocOpen || sideOpen) ? (
          <button type="button" className={`kid-read-shade${tocOpen ? ' toc' : ''}${sideOpen ? ' side' : ''}`}
            aria-label="关闭侧栏"
            onClick={() => { setTocOpen(false); setSideOpen(false); }} />
        ) : null}
      </div>

      {desktop && hasChapters && !blocked ? (
        <div className="kid-read-progressbar" role="group" aria-label="阅读进度">
          <span className="kid-pb-title" title={chapterTitle}>{chapterTitle}</span>
          <input type="range" className="kid-pb-range"
            min={1} max={Math.max(1, total)} value={displayIndex + 1}
            disabled={total <= 1} aria-label="跳转章节"
            onChange={(event) => jumpTo(Number(event.target.value) - 1)} />
          <span className="kid-pb-meta">{displayIndex + 1} / {Math.max(1, total)} 章 · {chapterPercent}%</span>
        </div>
      ) : null}

      <MobileReaderMenu
        force
        panel={panel}
        onClose={() => setPanel(null)}
        prefs={prefs}
        onChange={updatePrefs}
        chapterIndex={displayIndex}
        chapterTotal={hasChapters ? total : 0}
        labelFor={(index) => chapterTitles[index] || `第 ${index + 1} 章`}
        onJump={(index) => jumpTo(index)}
      />

      <KidReadingLibrary
        open={libraryOpen}
        tab={libraryTab}
        onTabChange={(tab) => {
          setLibraryTab(tab);
          if (tab === 'coread') refreshCoRead();
        }}
        onClose={() => setLibraryOpen(false)}
        bookmarks={bookmarks}
        annotations={annotations}
        onAddBookmark={addBookmark}
        onJumpBookmark={jumpToBookmark}
        onDeleteBookmark={removeBookmark}
        onJumpAnnotation={jumpToAnnotation}
        onEditAnnotation={editAnnotation}
        onDeleteAnnotation={removeAnnotation}
        busy={Boolean(busy)}
        coRead={coRead}
        coReadNotes={coReadNotes}
        onAddCoReadNote={addCoReadNote}
        onJumpCoRead={jumpToCoReadNote}
        onEditCoRead={editCoReadNote}
        onDeleteCoReadNote={removeCoReadNote}
        onRefreshCoRead={refreshCoRead}
      />

      <SelectionToolbar
        selection={selection}
        onHighlight={highlightSelection}
        onNote={noteSelection}
        onShare={coRead?.room ? shareSelection : null}
        onCancel={clearSelection}
      />

      <AnnotationEditor
        draft={editor}
        onClose={() => setEditor(null)}
        onSave={saveAnnotation}
        onDelete={editor?.coread ? removeCoReadNote : removeAnnotation}
        busy={Boolean(busy)}
      />

      {!desktop && !chromeOpen && !hintDone ? <div className="kid-tap-hint">轻触屏幕显示菜单</div> : null}
    </div>
  );
}
