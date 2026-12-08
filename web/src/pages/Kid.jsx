import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { readUiState, useUiState, writeUiState } from '../uiState.js';
import { stageLabel, stageLabelOfGrade, stageOfGrade } from '../aiStages.js';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import { VoiceButton } from '../voiceInput.jsx';
import { MediaViewer } from '../components/MediaViewer.jsx';
import TextbookPanel from '../components/TextbookPanel.jsx';
import LessonGuide from '../components/LessonGuide.jsx';
import {
  KidNavModal, KidStyleModal, normalizeKidPrefs, styleName,
} from '../components/KidPreferences.jsx';
import { ReadAloudButton, htmlToText, readAloud, stopReading } from '../readAloud.jsx';
import KidSemester from './KidSemester.jsx';
import KidReadingDesk from './KidReadingDesk.jsx';
import KidRewards from './KidRewards.jsx';
import MistakeBookCenter from './MistakeBookCenter.jsx';
import { thumbUrl } from './aiApps/format.js';
import { coReadingApi } from '../coReadingApi.js';
import {
  USAGE_CATEGORIES, fmtLimit, fmtSeconds, usageBlocked, usageCategory,
  useActiveUsage, useLearnerUsage, usePageVisible, useReadingActivity,
} from '../screenTime.js';
import { ErrBox, LearnerAvatar, Loading, Meter, Modal, ThemeToggle, useToast } from '../components.jsx';
import {
  IconArrowRight, IconArrowUpRight, IconAlert, IconAsk, IconBookOpen, IconBooks, IconCalendar, IconCheck, IconChevronDown, IconChevronLeft,
  IconCheckCircle, IconChevronRight, IconClock, IconClose, IconFile, IconFolder, IconHomework, IconHome, IconKey, IconLogout,
  IconMail, IconMedal, IconMessages, IconStar, IconPencil, IconPlay, IconRefresh, IconSearch, IconSend, IconTarget, IconTeacher, IconSparkles, IconMusic, IconUpload, IconVideo, IconGrid, IconList, IconPalette, IconVolume, IconSettings, IconUsers, TaskIcon, SubjectIcon, SpecialIcon,
} from '../icons.jsx';

const TABS = [
  { key: 'today', icon: IconHome, label: '今天' },
  { key: 'rewards', icon: IconStar, label: '奖励' },
  { key: 'book', icon: IconBookOpen, label: '课本' },
  { key: 'homework', icon: IconHomework, label: '作业' },
  { key: 'semester', icon: IconCalendar, label: '学期' },
  { key: 'shelf', icon: IconBooks, label: '书架' },
  { key: 'practice', icon: IconPencil, label: '练习' },
  { key: 'special', icon: IconTarget, label: '专项' },
  { key: 'apps', icon: IconSparkles, label: '应用' },
  { key: 'media', icon: IconPlay, label: '影音' },
  { key: 'me', icon: IconMedal, label: '我的' },
];
const TAB_KEYS = TABS.map((tab) => tab.key);
// 手机底部显示用户排序后的前 4 个入口，其余收进「更多」；顺序完全由导航设置决定。
const PRIMARY_TAB_COUNT = 4;

function coReadTimeLabel(item) {
  if (!item) return '';
  if (item.dateStatus === 'upcoming') return `${item.daysUntilStart || 0} 天后开始`;
  if (item.dateStatus === 'active') {
    if (item.daysLeft == null) return '进行中';
    return item.daysLeft === 0 ? '今天结束' : `还剩 ${item.daysLeft} 天`;
  }
  return '已结束';
}

const USAGE_ICONS = {
  ai: IconAsk,
  video: IconVideo,
  audio: IconMusic,
  reading: IconBookOpen,
};

const STAGE_HERO = {
  pre_k: '今天玩一玩、说一说，就是很重要的学习。',
  primary_low: '每完成一小步，就给自己一个小鼓励。',
  primary_high: '先完成今天的任务，再去做喜欢的事。',
  junior: '按自己的节奏推进，卡住时先标记出来。',
  senior: '先看计划，再专注完成今天最重要的一项。',
};

/** 练习题的朗读文本：连题干和选项一起读，幼儿园孩子不用认字也能做题。 */
function practiceSpeechText(question) {
  if (!question) return '';
  const parts = [];
  if (question.tag) parts.push(question.tag);
  parts.push(question.stem);
  (question.options || []).forEach((option, index) => {
    parts.push(`选项 ${String.fromCharCode(65 + index)}：${option}`);
  });
  return parts.filter(Boolean).join('。');
}

export default function Kid() {
  const nav = useNavigate();
  const toast = useToast();
  const [learner, setLearner] = useState(() => auth.learner);
  const pageVisible = usePageVisible();
  const { usage, refresh: refreshUsage, report: reportUsage } = useLearnerUsage(learner?.id);
  const [requestingUsage, setRequestingUsage] = useState('');
  const [usageOpen, setUsageOpen] = useState(false);
  const usagePopRef = useRef(null);
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageTab, setMessageTab] = useState('received');
  const [messageData, setMessageData] = useState({ received: [], sent: [], unread: 0 });
  const [messageDetail, setMessageDetail] = useState(null);
  const [messageLoading, setMessageLoading] = useState(false);
  const [mistakeOpen, setMistakeOpen] = useState(false);
  const [mistakeBookId, setMistakeBookId] = useState('');
  const [aiStatus, setAiStatus] = useState({ usable: true, loading: true, message: '' });
  const [homeworkTutorActive, setHomeworkTutorActive] = useState(false);
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const mediaElRef = useRef(null);
  const [mode] = useState(() => auth.mode);
  const kidScope = `kid:${mode}:${learner?.id || 'anon'}`;
  const tabVisible = (tab) => mode === 'family' || !['homework', 'semester'].includes(tab.key);
  const [prefs, setPrefs] = useState(() => normalizeKidPrefs(learner?.flags, stageOfGrade(learner?.grade), TAB_KEYS));
  const [accountOpen, setAccountOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const accountRef = useRef(null);
  const orderedTabs = prefs.navOrder
    .map((key) => TABS.find((tab) => tab.key === key))
    .filter(Boolean)
    .filter(tabVisible);
  const visibleTabs = orderedTabs.filter((tab) => !prefs.navHidden.includes(tab.key));
  const navTabs = visibleTabs.length ? visibleTabs : orderedTabs.slice(0, 1);
  const primaryTabs = navTabs.slice(0, PRIMARY_TAB_COUNT);
  const moreTabs = navTabs.slice(PRIMARY_TAB_COUNT);
  const navKeySignature = navTabs.map((tab) => tab.key).join('|');
  const allowedViews = navTabs.map((t) => t.key);
  const [view, setView] = useUiState(`${kidScope}:view`, 'today', {
    validate: (value) => allowedViews.includes(value),
  });
  const moreActive = moreTabs.some((tab) => tab.key === view);

  useEffect(() => {
    setPrefs(normalizeKidPrefs(learner?.flags, stageOfGrade(learner?.grade), TAB_KEYS));
  }, [learner?.id, learner?.flags]);

  useEffect(() => {
    if (!navTabs.some((tab) => tab.key === view)) setView(navTabs[0]?.key || 'today');
  }, [navKeySignature, view]);

  useEffect(() => {
    if (!accountOpen) return undefined;
    const onDown = (event) => {
      if (!accountRef.current?.contains(event.target)) setAccountOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setAccountOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [accountOpen]);
  const refreshMessages = useCallback(async ({ quiet = false } = {}) => {
    if (!learner?.id || mode !== 'family') return null;
    if (!quiet) setMessageLoading(true);
    try {
      const out = await api.myMessages();
      setMessageData({
        received: out.received || [],
        sent: out.sent || [],
        unread: Number(out.unread) || 0,
      });
      return out;
    } catch {
      return null;
    } finally {
      if (!quiet) setMessageLoading(false);
    }
  }, [learner?.id, mode]);

  useEffect(() => () => stopReading(), []);

  useEffect(() => {
    if (mode !== 'family' || !learner?.id) return undefined;
    let alive = true;
    const load = () => { if (alive) refreshMessages({ quiet: true }); };
    load();
    const timer = window.setInterval(load, 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [learner?.id, mode, refreshMessages]);

  useEffect(() => {
    if (!usageOpen) return undefined;
    const onPointerDown = (event) => {
      if (!usagePopRef.current?.contains(event.target)) setUsageOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setUsageOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [usageOpen]);

  useEffect(() => {
    if (!learner?.id) return undefined;
    let alive = true;
    api.aiStatus()
      .then((out) => { if (alive) setAiStatus({ ...out, loading: false }); })
      .catch(() => { if (alive) setAiStatus({ usable: true, loading: false, message: '' }); });
    return () => { alive = false; };
  }, [learner?.id]);

  const [today, setToday] = useState(null);
  const [curriculum, setCurriculum] = useState([]);
  const [reading, setReading] = useState([]);
  const [extraReadingBooks, setExtraReadingBooks] = useState([]);
  const [coReadHistory, setCoReadHistory] = useState([]);
  const [specials, setSpecials] = useState([]);
  const [aiApps, setAiApps] = useState([]);
  const [studentComments, setStudentComments] = useState([]);
  const [feedbackCampaigns, setFeedbackCampaigns] = useState([]);
  const [feedbackTarget, setFeedbackTarget] = useState(null);
  const [feedbackAnswers, setFeedbackAnswers] = useState({});
  const [feedbackComment, setFeedbackComment] = useState('');
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [myMedia, setMyMedia] = useState({ items: [], groups: [], rootGroupIds: [], rootItemIds: [] });
  const [mediaFolder, setMediaFolder] = useUiState(`${kidScope}:mediaFolder`, '');
  const [mediaLayout, setMediaLayout] = useUiState(`${kidScope}:mediaLayout`, 'grid', {
    validate: (value) => ['grid', 'list'].includes(value),
  });
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaKind, setMediaKind] = useUiState(`${kidScope}:mediaKind`, 'music', {
    validate: (value) => ['music', 'video'].includes(value),
  });
  const [mediaPlayer, setMediaPlayer] = useState(null);
  const [mediaStudy, setMediaStudy] = useState(null);
  const [studyReflection, setStudyReflection] = useState('');
  const [studyBusy, setStudyBusy] = useState(false);
  const [specialCategory, setSpecialCategory] = useUiState(`${kidScope}:specialCategory`, '');
  const [activeSpecial, setActiveSpecial] = useState(null);
  const [completingSpecial, setCompletingSpecial] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const [subject, setSubject] = useUiState(`${kidScope}:subject`, null);
  const [lessonId, setLessonId] = useUiState(`${kidScope}:lesson`, null);
  const [lesson, setLesson] = useState(null);

  const [queue, setQueue] = useState([]);
  const [qi, setQi] = useState(0);
  const [picked, setPicked] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [done, setDone] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [autoReadPractice, setAutoReadPractice] = useState(
    () => stageOfGrade(learner?.grade) === 'pre_k',
  );

  // 阅读台里可打开的书：书架里的 + 共读带来但未单独授权的（后者不显示在书架）。
  const allReading = [...reading, ...extraReadingBooks.filter((b) => !reading.some((r) => r.id === b.id))];

  const [bookId, setBookId] = useUiState(`${kidScope}:book`, null);
  const [readingOpen, setReadingOpen] = useState(false);
  const openedReadQueryRef = useRef(false);
  const [chapterIdx, setChapterIdx] = useState(0);
  const chapterRestoredFor = useRef('');
  const [chapterData, setChapterData] = useState(null);
  const [bookCards, setBookCards] = useState(null);
  const [flashcardIndex, setFlashcardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [cardsBusy, setCardsBusy] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [bookTocOpen, setBookTocOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [askText, setAskText] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const [askStreamText, setAskStreamText] = useState('');
  const [askTeachers, setAskTeachers] = useState([]);
  const [askTeacherId, setAskTeacherId] = useState('');
  const msgRef = useRef(null);

  useEffect(() => {
    if (view !== 'book') { setGuideOpen(false); setBookTocOpen(false); }
  }, [view]);

  useEffect(() => {
    if (view !== 'shelf') setReadingOpen(false);
  }, [view]);

  useEffect(() => {
    if (!readingOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [readingOpen]);

  useEffect(() => {
    setGuideOpen(false);
  }, [lessonId]);

  useEffect(() => {
    if (!guideOpen) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setGuideOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [guideOpen]);

  useEffect(() => {
    if (!guideOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [guideOpen]);

  const load = useCallback(async () => {
    if (!learner?.id) return;
    setError(null);
    try {
      const [t, c, r, sp, apps, coHistory] = await Promise.all([
        api.today(learner.id), api.curriculum(learner.id), api.reading(learner.id),
        api.learnerSpecials(learner.id), api.learnerAiApps(learner.id),
        coReadingApi.history().catch(() => ({ items: [] })),
      ]);
      setToday(t); setCurriculum(c); setReading(r); setSpecials(sp); setAiApps(apps);
      setCoReadHistory(Array.isArray(coHistory?.items) ? coHistory.items : []);
      if (t.learner) {
        setLearner(t.learner);
        auth.set({ learner: t.learner });
      }
      const firstBook = c.find((b) => b.lessons?.length);
      const book = c.find((b) => b.id === subject) || firstBook;
      if (firstBook && !c.some((b) => b.id === subject)) setSubject(firstBook.id);
      if (book && !book.lessons.some((l) => l.id === lessonId)) {
        const next = book.lessons.find((l) => !l.done) || book.lessons[0];
        if (next) setLessonId(next.id);
      }
      if (!r.some((b) => b.id === bookId && b.status === 'ready')) {
        const ready = r.find((b) => b.status === 'ready');
        setBookId(ready?.id || null);
      }
    } catch (e) {
      if (e.status === 401) { auth.clear(); nav('/pair', { replace: true }); return; }
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [learner?.id, subject, lessonId, bookId, nav]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (view !== 'me') return undefined;
    let alive = true;
    Promise.all([api.studentComments(), api.studentFeedback()]).then(([c, f]) => {
      if (!alive) return;
      setStudentComments(c.comments || []);
      setFeedbackCampaigns(f.campaigns || []);
    }).catch(() => {});
    return () => { alive = false; };
  }, [view]);

  useEffect(() => {
    if (!mediaFolder || !myMedia.groups.length) return;
    const current = myMedia.groups.find((g) => g.id === mediaFolder);
    if (!current || current.kind !== mediaKind) setMediaFolder('');
  }, [mediaFolder, mediaKind, myMedia.groups, setMediaFolder]);

  useEffect(() => {
    if (view !== 'media') return undefined;
    let alive = true;
    api.myMedia().then((out) => {
      if (!alive) return;
      setMyMedia({
        items: out.items || [],
        groups: out.groups || [],
        rootGroupIds: out.rootGroupIds || [],
        rootItemIds: out.rootItemIds || [],
      });
    }).catch(() => {});
    return () => { alive = false; };
  }, [view]);

  useEffect(() => {
    if (!lessonId) return;
    api.lesson(lessonId).then(setLesson).catch(() => setLesson(null));
  }, [lessonId]);

  useEffect(() => {
    if (view !== 'practice' || !learner?.id) return;
    api.practice(learner.id).then((q) => {
      setQueue(q); setQi(0); setPicked(null); setFeedback(null); setDone(q.length === 0);
    }).catch(setError);
  }, [view, learner?.id]);

  useEffect(() => { if (msgRef.current) msgRef.current.scrollTop = msgRef.current.scrollHeight; }, [msgs]);

  useEffect(() => {
    const b = allReading.find((x) => x.id === bookId);
    if (!b || !b.hasChapters || b.status !== 'ready') { setChapterData(null); return; }
    const max = Math.max(0, b.total - 1);
    let idx;
    if (chapterRestoredFor.current !== b.id) {
      chapterRestoredFor.current = b.id;
      const saved = readUiState(`${kidScope}:chapter:${b.id}`, null);
      const serverPosition = b.position && Number.isInteger(Number(b.position.chapter))
        ? Number(b.position.chapter)
        : null;
      idx = serverPosition != null
        ? Math.max(0, Math.min(max, serverPosition))
        : (Number.isInteger(saved) && saved >= 0 && saved <= max ? saved : Math.min(Math.max(0, b.chapter), max));
      setChapterIdx(idx);
    } else {
      idx = chapterIdx;
    }
    api.readingChapter(b.id, idx).then(setChapterData).catch(() => setChapterData(null));
  }, [bookId, reading]); // eslint-disable-line react-hooks/exhaustive-deps

  function openReadingTab(book) {
    if (!book || book.status !== 'ready') {
      toast('这本书还在等家长上传');
      return;
    }
    if (readingBlocked) {
      toast('今天的课外阅读时间已经用完');
      return;
    }
    const url = `/kid?read=${encodeURIComponent(book.id)}`;
    const win = window.open(url, '_blank');
    if (win) {
      try { win.opener = null; } catch { /* ignore */ }
      return;
    }
    // 弹窗被拦截时退回当前标签页，仍然进入阅读台。
    window.location.assign(url);
  }

  function openReadingById(bookIdToOpen) {
    if (!bookIdToOpen) return;
    if (readingBlocked) {
      toast('今天的课外阅读时间已经用完');
      return;
    }
    const url = `/kid?read=${encodeURIComponent(bookIdToOpen)}`;
    const win = window.open(url, '_blank');
    if (win) {
      try { win.opener = null; } catch { /* ignore */ }
      return;
    }
    window.location.assign(url);
  }

  function openCoReadChannel(item) {
    if (!item) return;
    if (item.dateStatus === 'upcoming') {
      toast(`共读还没开始，${item.daysUntilStart || 0} 天后开始`);
      return;
    }
    // 打开这个共读最后读的那本：服务端记录（跨设备）优先，其次本机，最后才是频道默认书。
    const local = readUiState(`coread:kid:${item.id}:book`, null);
    openReadingById(item.lastBookId || local || item.bookId);
  }

  /** 共读里切书：同一标签页内换书，回到该书上次的位置。 */
  async function switchReadingBook(bookIdToOpen, roomId = '') {
    if (!bookIdToOpen || bookIdToOpen === bookId) return;
    let book = allReading.find((row) => row.id === bookIdToOpen && row.status === 'ready');
    if (!book) {
      book = await api.readingBook(bookIdToOpen, learner?.id).catch(() => null);
    }
    if (!book) { toast('这本书暂时不可读'); return; }
    if (book.status !== 'ready') { toast('这本书还在等家长上传'); return; }
    setExtraReadingBooks((cur) => (cur.some((row) => row.id === book.id) ? cur : [...cur, book]));
    if (roomId) writeUiState(`coread:kid:${roomId}:book`, book.id);
    setBookId(book.id);
    setView('shelf');
    setReadingOpen(true);
  }

  function openChapter(i) {
    if (!guardReading()) return;
    const b = allReading.find((x) => x.id === bookId);
    if (!b) return;
    setChapterIdx(i);
    setBookCards(null);
    setFlashcardIndex(0);
    setCardFlipped(false);
    writeUiState(`${kidScope}:chapter:${b.id}`, i);
    api.readingChapter(b.id, i).then(setChapterData).catch(() => setChapterData(null));
  }

  function handleReadingActive(i) {
    const b = allReading.find((x) => x.id === bookId);
    if (!b) return;
    const max = Math.max(0, (b.total || 1) - 1);
    const index = Math.max(0, Math.min(max, Number(i) || 0));
    setChapterIdx(index);
    setBookCards(null);
    setFlashcardIndex(0);
    setCardFlipped(false);
    writeUiState(`${kidScope}:chapter:${b.id}`, index);
    api.readingChapter(b.id, index).then(setChapterData).catch(() => { /* 卡片稍后再取 */ });
  }

  useEffect(() => {
    if (view !== 'shelf' || !bookId || !chapterData || !learner?.id) { setBookCards(null); return undefined; }
    let alive = true;
    api.readingCards(bookId, chapterIdx, learner.id)
      .then((out) => { if (alive) setBookCards(out); })
      .catch(() => { if (alive) setBookCards(null); });
    return () => { alive = false; };
  }, [view, bookId, chapterIdx, chapterData, learner?.id]);

  async function generateBookCards() {
    if (!bookId || !learner?.id || cardsBusy) return;
    setCardsBusy(true);
    try {
      const out = await api.readingCardsGenerate(bookId, chapterIdx, learner.id);
      setBookCards(out);
      setFlashcardIndex(0);
      setCardFlipped(false);
      toast(out.warning || '章节学习卡已生成');
    } catch (e) {
      toast(e.message);
    } finally {
      setCardsBusy(false);
    }
  }

  async function reviewBookCard(outcome) {
    const card = bookCards?.flashcards?.[flashcardIndex];
    if (!card || !learner?.id) return;
    setCardsBusy(true);
    try {
      const out = await api.flashcardReview(card.id, { learnerId: learner.id, outcome });
      toast(outcome === 'correct' ? `记住了，${out.intervalDays} 天后再复习` : '没关系，明天再见');
      setCardFlipped(false);
      setFlashcardIndex((idx) => (idx + 1) % Math.max(1, bookCards.flashcards.length));
    } catch (e) {
      toast(e.message);
    } finally {
      setCardsBusy(false);
    }
  }

  async function checkin() {
    try {
      await api.checkin(lessonId, 3);
      toast('已打卡，今天的课本任务完成');
      await load();
      if (learner?.id) setLesson(await api.lesson(lessonId));
    } catch (e) { toast(e.message); }
  }

  async function answer(choice) {
    if (picked !== null || !queue[qi]) return;
    stopReading();
    setPicked(choice);
    try {
      const out = await api.attempt(learner.id, queue[qi].id, choice);
      setFeedback(out);
      if (out.correct) toast('答对了');
    } catch (e) { toast(e.message); }
  }

  async function nextQ() {
    stopReading();
    if (qi + 1 < queue.length) { setQi(qi + 1); setPicked(null); setFeedback(null); return; }
    setDone(true);
    await load();
  }

  // 幼儿园默认自动读题；浏览器不允许自动播放时，孩子仍可点「听题目」。
  useEffect(() => {
    if (!autoReadPractice || stageOfGrade(learner?.grade) !== 'pre_k'
      || view !== 'practice' || done || !queue[qi]) return undefined;
    const timer = setTimeout(() => {
      try {
        if (typeof navigator !== 'undefined' && navigator.userActivation
          && !navigator.userActivation.hasBeenActive) return;
        readAloud(`practice:${queue[qi].id}`, practiceSpeechText(queue[qi]), {
          grade: learner?.grade || '',
          subject: queue[qi].subject || lesson?.subject || '',
        });
      } catch { /* 自动朗读失败时保留手动按钮 */ }
    }, 700);
    return () => {
      clearTimeout(timer);
      stopReading();
    };
  }, [autoReadPractice, view, done, qi, queue, learner?.grade, lesson?.subject]);

  async function generatePractice() {
    if (!learner?.id || generating) return;
    setGenerating(true);
    try {
      const out = await api.practiceGenerate(learner.id, {
        subject: lesson?.subject || '',
        lessonId: lessonId || '',
        count: 5,
      });
      if (!out.questions?.length) {
        toast('这次没有生成新题，可能和已有题目重复了');
      } else {
        toast(`已生成 ${out.questions.length} 道小测`);
      }
      const q = await api.practice(learner.id);
      setQueue(q || []);
      setQi(0);
      setPicked(null);
      setFeedback(null);
      setDone(!q?.length);
    } catch (e) {
      toast(e.message);
    } finally {
      setGenerating(false);
    }
  }

  async function chapterDone() {
    if (!guardReading()) return;
    try {
      const out = await api.chapterDone(bookId, chapterIdx);
      const nextIdx = Math.min(Math.max(0, Number(out.chapter) || 0), Math.max(0, (currentReading?.total || 1) - 1));
      setChapterIdx(nextIdx);
      writeUiState(`${kidScope}:chapter:${bookId}`, nextIdx);
      toast(`第 ${out.chapter} 章读完了`);
      await load();
    } catch (e) { toast(e.message); }
  }

  async function sendAsk(text) {
    const value = (text ?? askText).trim();
    if (!value || askBusy) return;
    setAskText('');
    setAskStreamText('');
    setMsgs((m) => [...m, { role: 'me', text: value }]);
    setAskBusy(true);
    try {
      const readingMode = view === 'shelf' && chapterData && bookId;
      const selectedTeacher = askTeachers.find((teacher) => teacher.id === askTeacherId);
      if (readingMode) {
        let streamed = '';
        const out = await api.readingChatStream(bookId, {
          learnerId: learner.id,
          chapterIndex: chapterIdx,
          question: value,
          history: msgs.slice(-6),
        }, {
          delta: (data) => {
            if (data?.reset) { streamed = ''; setAskStreamText(''); return; }
            if (data?.text) {
              streamed += data.text;
              setAskStreamText(streamed);
            }
          },
        });
        setMsgs((m) => [...m, { role: 'ai', text: out.html, cite: out.cite }]);
      } else {
        let streamed = '';
        const out = await api.askStream(
          learner.id,
          value,
          view === 'book' ? lessonId : null,
          askTeacherId,
          selectedTeacher?.subject || '',
          {
            delta: (data) => {
              if (data?.reset) { streamed = ''; setAskStreamText(''); return; }
              if (data?.text) {
                streamed += data.text;
                setAskStreamText(streamed);
              }
            },
          },
        );
        setMsgs((m) => [...m, { role: 'ai', text: out.html, cite: out.cite }]);
      }
    } catch (e) {
      if (e.status === 503) {
        setAiStatus((cur) => ({ ...cur, usable: false, message: e.message }));
        toast(e.message);
      }
      setMsgs((m) => [...m, {
        role: 'ai',
        text: e.status === 429
          ? '今天的 AI 提问时间已经用完，请让家长重置或明天再问。'
          : (e.status === 503 || e.status === 502 ? e.message : '老师这边暂时连不上，过一会儿再试试。'),
      }]);
    } finally {
      setAskStreamText('');
      setAskBusy(false);
    }
  }

  function openAsk() {
    if (aiBlocked) { toast('今天的 AI 提问时间已经用完'); return; }
    if (aiStatus.usable === false) { toast(aiStatus.message || '家长还没有配置可用的大模型，AI 提问暂不可用'); return; }
    if (!askOpen) {
      setAskOpen(true);
      if (learner?.id) {
        api.learnerAiTeachers(learner.id).then((out) => {
          const allRows = (out.subjects || []).flatMap((item) => (item.teachers || []).map((teacher) => ({ ...teacher, subject: item.subject })));
          const subject = view === 'book' ? lesson?.subject : '';
          const rows = subject ? allRows.filter((row) => row.subject === subject) : allRows;
          setAskTeachers(rows);
          setAskTeacherId(rows[0]?.id || '');
        }).catch(() => { setAskTeachers([]); setAskTeacherId(''); });
      }
      if (msgs.length === 0) {
        setMsgs([{ role: 'ai', text: '我是你的老师。有不理解的地方就问我。我会先问你几个问题，再一起找答案，不会直接给答案哦。' }]);
      }
    }
  }

  async function finishSpecial() {
    if (!activeSpecial || activeSpecial.done || completingSpecial) return;
    setCompletingSpecial(true);
    try {
      await api.completeSpecial(learner.id, activeSpecial.id);
      setSpecials((list) => list.map((s) => (s.id === activeSpecial.id ? { ...s, done: true } : s)));
      setActiveSpecial((cur) => (cur ? { ...cur, done: true } : cur));
      toast('这个专项已完成');
    } catch (e) {
      toast(e.message);
    } finally {
      setCompletingSpecial(false);
    }
  }

  const aiBlocked = usageBlocked(usage, 'ai');
  const aiUnavailable = aiStatus.usable === false;
  const videoBlocked = usageBlocked(usage, 'video');
  const audioBlocked = usageBlocked(usage, 'audio');
  const readingBlocked = usageBlocked(usage, 'reading');
  const aiActive = pageVisible && (askOpen || homeworkTutorActive);
  const mediaCategory = mediaPlayer?.kind === 'video' ? 'video' : (mediaPlayer?.kind === 'music' ? 'audio' : '');
  const mediaActive = mediaPlaying && Boolean(mediaCategory)
    && (mediaCategory === 'audio' || pageVisible);
  const readingEnabled = view === 'shelf' && readingOpen && pageVisible && !readingBlocked && !askOpen && !mediaPlayer
    && allReading.some((book) => book.id === bookId && book.status === 'ready');
  const readingActive = useReadingActivity(readingEnabled);
  useActiveUsage({ learnerId: learner?.id, category: 'ai', active: aiActive, report: reportUsage });
  useActiveUsage({ learnerId: learner?.id, category: mediaCategory, active: mediaActive, report: reportUsage });
  useActiveUsage({ learnerId: learner?.id, category: 'reading', active: readingActive, report: reportUsage });

  // 从书架卡片打开的新标签页通过 ?read=bookId 直接进入阅读台。
  useEffect(() => {
    if (openedReadQueryRef.current || !reading.length) return;
    const requested = new URLSearchParams(window.location.search).get('read');
    if (!requested) return;
    const known = allReading.find((item) => item.id === requested && item.status === 'ready');
    if (known) {
      openedReadQueryRef.current = true;
      setBookId(known.id);
      setView('shelf');
      if (readingBlocked) {
        toast('今天的课外阅读时间已经用完');
        return;
      }
      setReadingOpen(true);
      return;
    }
    // 书架里没有（例如只在共读里的书）：按共读成员身份取书后打开。
    openedReadQueryRef.current = true;
    api.readingBook(requested, learner?.id)
      .then((book) => {
        if (!book || book.status !== 'ready') { toast('这本书暂时不可读'); return; }
        setExtraReadingBooks((cur) => (cur.some((row) => row.id === book.id) ? cur : [...cur, book]));
        setBookId(book.id);
        setView('shelf');
        if (readingBlocked) {
          toast('今天的课外阅读时间已经用完');
          return;
        }
        setReadingOpen(true);
      })
      .catch(() => toast('这本书暂时不可读'));
  }, [reading, allReading, readingBlocked, learner?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function requestMoreTime(category) {
    if (!learner?.id || requestingUsage) return;
    setRequestingUsage(category);
    try {
      const out = await api.requestMoreTime(learner.id, category);
      toast(`已发送申请：本次 ${out.requestedMinutes} 分钟，今天累计申请 ${out.cumulativeRequestedMinutes} 分钟`);
      await refreshUsage();
      refreshMessages({ quiet: true });
    } catch (e) {
      toast(e.message);
    } finally {
      setRequestingUsage('');
    }
  }

  async function openMessage(message) {
    setMessageDetail(message);
    if (messageTab !== 'received' || message.read) return;
    try {
      const out = await api.readMyMessage(message.id);
      setMessageData((cur) => ({
        ...cur,
        unread: Math.max(0, cur.unread - 1),
        received: cur.received.map((row) => (row.id === message.id ? out.message : row)),
      }));
      setMessageDetail(out.message);
    } catch (e) {
      toast(e.message);
    }
  }

  async function markAllMessagesRead() {
    if (!messageData.unread) return;
    try {
      const out = await api.readAllMyMessages();
      setMessageData((cur) => ({
        ...cur,
        unread: 0,
        received: cur.received.map((row) => ({ ...row, read: true })),
      }));
      toast(out.updated ? `已将 ${out.updated} 封站内信设为已读` : '没有未读站内信');
    } catch (e) {
      toast(e.message);
    }
  }

  function switchMessageTab(tab) {
    if (tab === messageTab) return;
    setMessageTab(tab);
    setMessageDetail(null);
  }

  function openMessageCenter() {
    setMessageDetail(null);
    setMessageOpen(true);
    refreshMessages();
  }

  function toggleUsageDetail() {
    if (!usageOpen) refreshUsage();
    setUsageOpen((open) => !open);
  }

  useEffect(() => {
    if (!aiBlocked) return;
    if (askOpen) {
      setAskOpen(false);
      toast('今天的 AI 提问时间已经用完');
    }
  }, [aiBlocked, askOpen, toast]);

  useEffect(() => {
    if (!mediaCategory || !mediaPlaying) return;
    const blocked = mediaCategory === 'video' ? videoBlocked : audioBlocked;
    if (!blocked) return;
    try { mediaElRef.current?.pause(); } catch { /* ignore */ }
    setMediaPlaying(false);
    toast(mediaCategory === 'video' ? '今天的看视频时间已经用完' : '今天的听音频时间已经用完');
  }, [audioBlocked, mediaCategory, mediaPlaying, toast, videoBlocked]);

  function guardReading() {
    if (!readingBlocked) return true;
    toast('今天的课外阅读时间已经用完，请让家长重置或明天再读');
    return false;
  }

  function openMedia(item) {
    if (item.kind === 'video' && videoBlocked) {
      toast('今天的看视频时间已经用完');
      return;
    }
    if (item.kind === 'music' && audioBlocked) {
      toast('今天的听音频时间已经用完');
      return;
    }
    if (item.source === 'link' || !item.hasFile) {
      if (item.url) window.open(item.url, '_blank', 'noopener');
      else toast('这条内容没有可播放的文件');
      return;
    }
    setMediaPlaying(false);
    setMediaPlayer(item);
    setMediaStudy(null);
    setStudyReflection('');
    api.mediaStudy(item.id, learner?.id).then((out) => {
      setMediaStudy(out.plan || null);
      setStudyReflection(out.plan?.reflection || '');
    }).catch(() => setMediaStudy(null));
  }

  function closeMedia() {
    setMediaPlaying(false);
    setMediaPlayer(null);
    setMediaStudy(null);
    setStudyReflection('');
  }

  async function generateMediaStudy() {
    if (!mediaPlayer || !learner?.id || studyBusy) return;
    setStudyBusy(true);
    try {
      const out = await api.mediaStudyGenerate(mediaPlayer.id, learner.id);
      setMediaStudy(out);
      setStudyReflection(out.reflection || '');
      toast(out.warning || '学习任务已生成');
    } catch (e) {
      toast(e.message);
    } finally {
      setStudyBusy(false);
    }
  }

  async function saveMediaStudy(checked, complete = false) {
    if (!mediaPlayer || !learner?.id || !mediaStudy) return;
    setStudyBusy(true);
    try {
      const out = await api.mediaStudyProgress(mediaPlayer.id, {
        learnerId: learner.id,
        checked,
        reflection: studyReflection,
        complete,
      });
      setMediaStudy(out);
      if (complete) toast('这次影音学习已完成');
    } catch (e) {
      toast(e.message);
    } finally {
      setStudyBusy(false);
    }
  }

  function toggleStudyTask(task) {
    if (!mediaStudy) return;
    const checked = mediaStudy.tasks.filter((item) => (item.id === task.id ? !item.done : item.done)).map((item) => item.id);
    setMediaStudy({ ...mediaStudy, tasks: mediaStudy.tasks.map((item) => (item.id === task.id ? { ...item, done: !item.done } : item)) });
    saveMediaStudy(checked, false);
  }

  function openStandalone(item) {
    if (!item) return;
    const tab = window.open(`/watch/${item.id}`, '_blank');
    if (!tab) {
      toast('浏览器阻止了新标签页，请允许弹出窗口后重试');
      return;
    }
    try { tab.opener = null; } catch { /* ignore */ }
  }



  async function savePrefs(patch) {
    if (!learner?.id) return false;
    const stage = stageOfGrade(learner.grade);
    const previous = prefs;
    const previousFlags = learner.flags || {};
    const next = normalizeKidPrefs({ ...prefs, ...patch }, stage, TAB_KEYS);
    setPrefs(next);
    setPrefsSaving(true);
    setLearner((current) => (current ? { ...current, flags: { ...(current.flags || {}), ...next } } : current));
    auth.set({ learner: { ...learner, flags: { ...previousFlags, ...next } } });
    try {
      const out = await api.kidPrefs(learner.id, next);
      const saved = normalizeKidPrefs(out.flags, stage, TAB_KEYS);
      setPrefs(saved);
      const synced = { ...learner, flags: { ...previousFlags, ...(out.flags || {}) } };
      setLearner(synced);
      auth.set({ learner: synced });
      return true;
    } catch (e) {
      setPrefs(previous);
      setLearner((current) => (current ? { ...current, flags: { ...(current.flags || {}), ...previous } } : current));
      auth.set({ learner: { ...learner, flags: { ...previousFlags, ...previous } } });
      toast(e.message || '设置保存失败');
      return false;
    } finally {
      setPrefsSaving(false);
    }
  }

  async function chooseStyle(id) {
    if (id === prefs.uiStyle) return;
    if (await savePrefs({ uiStyle: id })) toast(`已换成「${styleName(id)}」`);
  }

  async function saveNavSettings({ navOrder, navHidden }) {
    if (await savePrefs({ navOrder, navHidden })) {
      setNavOpen(false);
      toast('导航已保存');
    }
  }

  function openStyleSettings() {
    setAccountOpen(false);
    setStyleOpen(true);
  }

  function openNavSettings() {
    setAccountOpen(false);
    setNavOpen(true);
  }

  function logout() {
    setAccountOpen(false);
    exit();
  }

  function exit() {
    auth.clear();
    nav('/pair', { replace: true });
  }

  if (!learner) return <div className="center muted">没有学习者信息,请重新配对。<Link to="/pair">返回</Link></div>;
  if (loading) return <div className="center"><Loading text="正在打开你的学习台…" /></div>;

  const stage = stageOfGrade(learner.grade);
  const currentBook = curriculum.find((b) => b.id === subject) || curriculum[0];
  const currentBookLabel = currentBook
    ? `${currentBook.subject} · ${currentBook.grade}${currentBook.term === '全' ? '全一册' : `${currentBook.term}册`}`
    : '我的课本';
  const currentLesson = currentBook?.lessons.find((l) => l.id === lessonId) || currentBook?.lessons[0];
  const currentReading = allReading.find((b) => b.id === bookId);
  const readingIsPdf = String(currentReading?.fileType || '').toLowerCase() === 'pdf';
  const readingHasTextChapters = Boolean(currentReading?.hasChapters && !readingIsPdf);
  const activeCoReads = coReadHistory.filter((item) => (
    item.dateStatus !== 'archived' && item.dateStatus !== 'ended'
  ));

  const readingLearningPanel = currentReading ? (
    <div className="kid-read-learning">
      {readingHasTextChapters ? (
        <>
          <div className="kid-read-learning-head">
            <b>章节学习卡</b>
            <button className="btn ghost mini" onClick={generateBookCards} disabled={cardsBusy || readingBlocked}>
              {cardsBusy ? '整理中…' : bookCards?.blocks?.length ? '重新生成' : '生成学习卡'}
            </button>
          </div>
          {chapterData ? (
            bookCards?.blocks?.length ? (
              <>
                {bookCards.blocks.map((block) => (
                  <div key={block.id} className="kid-read-card-block">
                    <span className="pill pen">{block.title}</span>
                    <p>{block.body}</p>
                  </div>
                ))}
                {bookCards.flashcards?.length ? (
                  <div className="kid-read-flash">
                    <div className="muted" style={{ fontSize: '.72rem', marginBottom: 6 }}>
                      记忆卡 {flashcardIndex + 1} / {bookCards.flashcards.length}
                    </div>
                    <div className="kid-read-flash-text">
                      {cardFlipped ? bookCards.flashcards[flashcardIndex].back : bookCards.flashcards[flashcardIndex].front}
                    </div>
                    <div className="row" style={{ marginTop: 8 }}>
                      {!cardFlipped ? (
                        <button className="btn ghost mini" onClick={() => setCardFlipped(true)}>看答案</button>
                      ) : (
                        <>
                          <button className="btn ok mini" disabled={cardsBusy} onClick={() => reviewBookCard('correct')}>记住了</button>
                          <button className="btn ghost mini" disabled={cardsBusy} onClick={() => reviewBookCard('wrong')}>还没记住</button>
                        </>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="muted" style={{ margin: 0 }}>把这一章整理成摘要、金句、词句和讨论问题，再生成几张记忆卡。</p>
            )
          ) : <p className="muted" style={{ margin: 0 }}>打开章节后可生成学习卡。</p>}
        </>
      ) : null}

      <div className="ai reading-ask">
        <b><IconTeacher size={16} />老师的问题</b>
        <p style={{ margin: '.4em 0' }}>{currentReading.question || '这一章里，哪一句让你停了一下？先读给老师听，再说说为什么。'}</p>
        <div className="acts">
          <button className="btn ghost mini" onClick={openAsk} disabled={aiBlocked || aiUnavailable}
            title={aiUnavailable ? aiStatus.message : ''}><IconAsk size={14} />就这一章提问</button>
        </div>
      </div>

      <div className="row reading-progress-row">
        <span className="pill pen">阅读进度</span>
        <Meter value={(currentReading.chapter / Math.max(1, currentReading.total)) * 100} tone="ok" />
        <span className="muted">已读 {currentReading.chapter} / {currentReading.total} 章</span>
      </div>

      {readingHasTextChapters ? (
        <button type="button" className="btn ok mini" style={{ alignSelf: 'flex-start' }}
          onClick={chapterDone} disabled={readingBlocked || currentReading.chapter >= currentReading.total}>
          本章读完
        </button>
      ) : null}
    </div>
  ) : null;
  const totalUsedSeconds = usage?.totalUsedSeconds || 0;
  const anyUsageBlocked = Boolean(usage?.categories?.some((item) => item.blocked));
  const specialCategories = [...new Set(specials.map((s) => s.category))].filter(Boolean);
  const shownSpecials = specialCategory ? specials.filter((s) => s.category === specialCategory) : specials;
  const specialsDone = specials.filter((s) => s.done).length;

  return (
    <div className={`wrap kid-wrap${view === 'book' ? ' kid-wrap-wide kid-book' : ''}`} data-stage={stage} data-kid-style={prefs.uiStyle}>
      <header className="kid-top">
        <div className="logo">
          <BrandLockup size={30} />
        </div>
        <span className="grade"><IconTeacher size={14} />{learner.grade} · {learner.term}学期</span>
        <div className="spacer" />
        <div className="kid-usage-pop-wrap" ref={usagePopRef}>
          <button type="button"
            className={`limit kid-usage-trigger${anyUsageBlocked ? ' low' : ''}`}
            title="查看今日各项使用时长"
            aria-haspopup="dialog" aria-expanded={usageOpen} aria-controls="kid-usage-detail"
            onClick={toggleUsageDetail}>
            <IconClock size={14} />今日已用 {fmtSeconds(totalUsedSeconds)}
            <IconChevronDown size={13} className="kid-usage-chev" />
          </button>
          {usageOpen ? (
            <div className="kid-usage-pop" id="kid-usage-detail" role="dialog" aria-modal="false" aria-label="今日使用时长明细">
              <div className="kid-usage-pop-head">
                <div className="kid-usage-pop-headcopy">
                  <b>今日使用时长</b>
                  <span>今日累计 · 打开页面不计时</span>
                </div>
                <strong>{fmtSeconds(totalUsedSeconds)}</strong>
              </div>
              <div className="kid-usage-pop-list">
                {USAGE_CATEGORIES.map((cat) => {
                  const info = usageCategory(usage, cat.key);
                  const UsageIcon = USAGE_ICONS[cat.key] || IconClock;
                  const pct = info?.limitSeconds ? Math.min(100, (info.usedSeconds / info.limitSeconds) * 100) : 0;
                  const status = !info
                    ? '读取中…'
                    : (info.unlimited ? '不限时长' : (info.blocked ? '今日已用完' : `还剩 ${fmtSeconds(info.remainingSeconds)}`));
                  return (
                    <div className={`kid-usage-pop-row${info?.blocked ? ' blocked' : ''}`} key={cat.key}>
                      <span className="kid-usage-pop-icon"><UsageIcon size={15} /></span>
                      <div className="kid-usage-pop-main">
                        <div className="kid-usage-pop-line">
                          <b>{cat.label}</b>
                          <span>{info ? fmtSeconds(info.usedSeconds) : '—'}</span>
                        </div>
                        <div className={`kid-usage-pop-track${info?.blocked ? ' blocked' : ''}${info?.unlimited ? ' unlimited' : ''}`}>
                          <i style={{ width: info?.unlimited ? '100%' : `${pct}%` }} />
                        </div>
                        <div className="kid-usage-pop-meta">
                          <span>{info ? (info.unlimited ? '不限' : `上限 ${fmtLimit(info.limitMinutes)}`) : '正在读取'}</span>
                          <span className={info?.blocked ? 'is-blocked' : ''}>{status}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="kid-usage-pop-foot">
                <span>只统计实际提问、播放和阅读</span>
                <button type="button" onClick={() => { setUsageOpen(false); setView('me'); }}>
                  查看「我的」<IconArrowRight size={12} />
                </button>
              </div>
            </div>
          ) : null}
        </div>
        {mode === 'family' ? (
          <button type="button" className="iconbtn kid-msg-btn" aria-label="消息中心" title="消息中心"
            onClick={openMessageCenter}>
            <IconMail size={17} />
            {messageData.unread > 0 ? <span className="kid-msg-badge">{messageData.unread > 99 ? '99+' : messageData.unread}</span> : null}
          </button>
        ) : null}
        <ThemeToggle />
        <div className="kid-account-wrap" ref={accountRef}>
          <button type="button" className="kid-account-btn"
            aria-haspopup="menu" aria-expanded={accountOpen} aria-label="账号与设置"
            onClick={() => setAccountOpen((open) => !open)}>
            <LearnerAvatar learner={learner} />
          </button>
          {accountOpen ? (
            <div className="kid-account-menu" role="menu" aria-label="账号与设置">
              <div className="kid-account-head">
                <LearnerAvatar learner={learner} />
                <div>
                  <b>{learner.name}</b>
                  <span>{learner.grade} · {stageLabelOfGrade(learner.grade)}</span>
                </div>
              </div>
              <button type="button" role="menuitem" onClick={openStyleSettings}>
                <IconPalette size={16} />
                <span>界面风格</span>
                <span className="kid-account-current">{styleName(prefs.uiStyle)}</span>
              </button>
              <button type="button" role="menuitem" onClick={openNavSettings}>
                <IconList size={16} />
                <span>导航设置</span>
              </button>
              <button type="button" role="menuitem" className="danger" onClick={logout}>
                <IconLogout size={16} />
                <span>退出登录</span>
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <nav className="nav" aria-label="学习台导航">
        {navTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} className={view === t.key ? 'on' : ''} aria-current={view === t.key ? 'page' : undefined} onClick={() => setView(t.key)}>
              <Icon size={17} />{t.label}
            </button>
          );
        })}
      </nav>

      {error ? <ErrBox error={error} onRetry={load} /> : null}

      {view === 'today' && today && (
        <>
          <section className="kid-hero">
            <div className="kid-hero-copy">
              <span className="kid-date">{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</span>
              <h1>你好，{learner.name}</h1>
              <p>{STAGE_HERO[stage] || '完成今天的任务就打卡'}</p>
            </div>
            <div
              className="progress-ring"
              style={{ '--p': `${Math.round((today.banner.done / Math.max(1, today.banner.total)) * 100)}%` }}
              aria-label={`今天完成 ${today.banner.done} / ${today.banner.total} 个任务`}
            >
              <div><b>{today.banner.done}<small>/{today.banner.total}</small></b><span>今日任务</span></div>
            </div>
          </section>

          <button type="button" className="kid-reward-entry" onClick={() => setView('rewards')}>
            <span className="kid-reward-entry-icon"><IconStar size={20} /></span>
            <span className="kid-reward-entry-copy"><b>我的奖励</b><small>看约定进度、礼物和星星</small></span>
            <IconChevronRight size={16} />
          </button>

          {activeCoReads.length ? (
            <section className="kid-today-coread">
              <div className="section-head">
                <div>
                  <h2>正在共读</h2>
                  <p>和家人一起读的书，打开后能看到共享笔记</p>
                </div>
                <span className="pill pen">{activeCoReads.length} 个频道</span>
              </div>
              <div className="kid-cohistory-list">
                {activeCoReads.map((item) => {
                  const upcoming = item.dateStatus === 'upcoming';
                  const bookLine = item.bookCount > 1
                    ? `${item.bookTitle || item.bookTitles} 等 ${item.bookCount} 本`
                    : (item.bookTitles || item.bookTitle);
                  return (
                    <button type="button"
                      className={`kid-coread-card${upcoming ? ' upcoming' : ''}`}
                      key={item.id}
                      onClick={() => openCoReadChannel(item)}>
                      <span className="kid-coread-head">
                        <span className="kid-coread-mark" aria-hidden="true"><IconBookOpen size={16} /></span>
                        <span className={`kid-coread-badge${upcoming ? ' upcoming' : ''}`}>
                          {upcoming ? '未开始' : '共读中'}
                        </span>
                        <span className="kid-coread-time">{coReadTimeLabel(item)}</span>
                      </span>
                      <b className="kid-coread-title">{item.title || item.bookTitles || item.bookTitle}</b>
                      <span className="kid-coread-books">{bookLine}</span>
                      <span className="kid-coread-foot">
                        <span>{item.noteCount} 条共读笔记</span>
                        <span className="kid-coread-go">
                          {upcoming ? '等待开始' : '进入共读'}
                          <IconChevronRight size={13} />
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          <div className="today-grid">
            <section className="today-tasks">
              <div className="section-head">
                <div><h2>今天要做</h2><p>按顺序完成，做完一项就轻松一点。</p></div>
                <span className="pill pen">{today.tasks.length} 项</span>
              </div>

              {today.tasks.map((t) => (
                <div key={t.type} className={`task${t.done ? ' done' : ''}`}>
                  <div className={`ic${t.type === 'reading' ? ' warm' : ''}`}>
                    <TaskIcon type={t.type} size={21} />
                  </div>
                  <div className="tx"><b>{t.title}</b><span>{t.sub}</span></div>
                  {t.done
                    ? <span className="pill ok"><IconCheck size={13} />已完成</span>
                    : (
                      <button className="btn pri mini task-start" onClick={() => setView(t.view)}>
                        开始 <IconArrowRight size={14} />
                      </button>
                    )}
                </div>
              ))}

              <div className={`day-summary${today.banner.allDone ? ' complete' : ''}`}>
                <div className="grow">
                  <b>{today.banner.allDone ? '今天全部完成，已打卡' : `今天还剩 ${today.banner.total - today.banner.done} 个任务`}</b>
                  <span>{today.banner.done} / {today.banner.total}{today.banner.allDone ? ' · 明天已排期' : ''}</span>
                </div>
                {today.banner.allDone ? <IconCheckCircle size={24} /> : null}
              </div>
            </section>

            <aside className="today-side">
              <section className="card progress-card">
                <div className="card-head">
                  <h3>各科进度</h3>
                  <button className="btn ghost mini" onClick={() => setView('book')}>去课本 <IconArrowRight size={13} /></button>
                </div>
                {today.progress.map((p) => (
                  <div className="row subject-progress" key={p.subject}>
                    <span className="subject-name"><SubjectIcon name={p.subject} size={15} />{p.subject}</span>
                    <Meter value={(p.done / Math.max(1, p.total)) * 100} tone="ok" />
                    <span className="pill pen">{p.done}/{p.total} 课</span>
                  </div>
                ))}
                {currentReading ? (
                  <div className="row subject-progress">
                    <span className="subject-name"><IconBooks size={15} />阅读</span>
                    <Meter value={(currentReading.chapter / Math.max(1, currentReading.total)) * 100} tone="warn" />
                    <span className="pill pen">{Math.round((currentReading.chapter / Math.max(1, currentReading.total)) * 100)}%</span>
                  </div>
                ) : null}
              </section>

              <div className="quick-actions">
                <button onClick={openAsk} disabled={aiBlocked || aiUnavailable}
                  title={aiUnavailable ? aiStatus.message : (aiBlocked ? '今天的 AI 提问时间已经用完' : '')}>
                  <span className="qic"><IconAsk size={19} /></span>
                  <b>问老师</b><small>先想再问</small>
                </button>
                <button onClick={() => setView('practice')}>
                  <span className="qic"><IconPencil size={19} /></span>
                  <b>做练习</b><small>复习错题</small>
                </button>
                <button onClick={() => setView('shelf')}>
                  <span className="qic"><IconBooks size={19} /></span>
                  <b>读书</b><small>课外阅读</small>
                </button>
              </div>
            </aside>
          </div>
        </>
      )}

      {view === 'homework' && (
        <KidHomework learner={learner} aiBlocked={aiBlocked} aiAvailable={!aiUnavailable} onTutorActive={setHomeworkTutorActive} />
      )}

      {view === 'rewards' && (
        <KidRewards learner={learner} />
      )}

      {view === 'book' && (
        <div className="book-screen">
          <div className="book-topbar">
            <div className="book-topbar-title">
              <b title={currentBook?.title || ''}>{currentBookLabel}</b>
              <span>{currentBook ? `已学 ${currentBook.doneLessons} / ${currentBook.totalLessons} 课` : '该科目教材尚未导入'}</span>
            </div>
            <div className="chips book-subjects">
              {curriculum.map((b) => {
                const dup = curriculum.filter((x) => x.subject === b.subject).length > 1;
                const label = dup
                  ? `${b.subject}·${b.term === '全' ? '全一册' : `${b.term}册`}`
                  : (b.term === '全' ? `${b.subject}（全）` : b.subject);
                return (
                  <button key={b.id} className={b.id === subject ? 'on' : ''} onClick={() => {
                    setSubject(b.id);
                    const next = b.lessons.find((l) => !l.done) || b.lessons[0];
                    setLessonId(next?.id || null);
                  }}><SubjectIcon name={b.subject} size={15} />{label}</button>
                );
              })}
              {learner.subjects
                .filter((s) => s.on !== false && !curriculum.some((b) => b.subject === s.label))
                .map((s) => (
                  <button key={s.label} disabled title="这个科目的教材还没导入">
                    <SubjectIcon name={s.label} size={15} />{s.label}
                  </button>
                ))}
            </div>
          </div>

          {lesson ? (
            <div className="book-lessonbar">
              <div className="book-lesson-name">
                <b>{lesson.no} {lesson.title}</b>
                <span>{lesson.pageFrom}{lesson.pageTo && lesson.pageTo !== lesson.pageFrom ? `-${lesson.pageTo}` : ''}</span>
              </div>
              <button type="button" className="book-lesson-action" onClick={() => setGuideOpen(true)}>
                <IconSparkles size={15} />建议
              </button>
              <button type="button" className="book-lesson-action" onClick={openAsk}
                disabled={aiBlocked || aiUnavailable} title={aiUnavailable ? aiStatus.message : ''}>
                <IconAsk size={15} />问
              </button>
              <button type="button" className={`book-lesson-action checkin${lesson.done ? ' done' : ''}`}
                onClick={checkin} disabled={lesson.done}>
                <IconCheck size={15} />{lesson.done ? '已打卡' : '打卡'}
              </button>
              <button type="button" className="book-lesson-action toc-only" onClick={() => setBookTocOpen(true)}>
                <IconList size={15} />目录
              </button>
            </div>
          ) : null}

          <div className="duo">
            <div className={`toc book-toc${bookTocOpen ? ' open' : ''}`}>
              <div className="book-toc-head">
                <b>目录</b>
                {currentBook ? <span>{currentBook.lessons.length} 课</span> : null}
                <button type="button" className="book-toc-close" aria-label="关闭目录"
                  onClick={() => setBookTocOpen(false)}>×</button>
              </div>
              {currentBook
                ? [...new Set(currentBook.lessons.map((l) => l.unit))].map((unit) => (
                  <div key={unit}>
                    <div className="unit">{unit}</div>
                    {currentBook.lessons.filter((l) => l.unit === unit).map((l) => (
                      <button key={l.id} className={l.id === lessonId ? 'on' : ''}
                        onClick={() => { setLessonId(l.id); setBookTocOpen(false); }}>
                        <span>{l.no} {l.title}</span>
                        <span className="st">{l.done ? <IconCheck size={13} /> : `${l.pageFrom}-${l.pageTo}`}</span>
                      </button>
                    ))}
                  </div>
                ))
                : <div className="muted">该科目教材尚未导入，请让家长在后台导入。</div>}
            </div>
            <div className="book-main">
              {lesson ? (
                <TextbookPanel
                  reader
                  lesson={{ ...lesson, textbookId: lesson.textbookId || currentBook?.id }}
                  learnerId={learner.id}
                />
              ) : <div className="card muted">选择左侧的一课开始。</div>}
            </div>
          </div>

          {bookTocOpen ? (
            <button type="button" className="book-toc-shade" aria-label="关闭目录"
              onClick={() => setBookTocOpen(false)} />
          ) : null}

          {guideOpen && lesson ? (
            <div className="book-guide-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) setGuideOpen(false); }}>
              <aside className="book-guide-drawer" role="dialog" aria-modal="true" aria-label="本课学习建议">
                <LessonGuide
                  lesson={lesson}
                  guide={lesson.guide}
                  storageKey={`${kidScope}:guide:${lesson.id}`}
                  onClose={() => setGuideOpen(false)}
                />
              </aside>
            </div>
          ) : null}
        </div>
      )}

      {view === 'practice' && (
        <>
          <div className="section-head">
            <div>
              <h2>每日练习</h2>
              <p>复习队列会按掌握情况自动排期，答错的题会更早再出现。</p>
              {stage === 'pre_k' ? (
                <p className="hint" style={{ margin: '4px 0 0' }}>不认识字也没关系，点题目右边的「听题目」，会连选项一起读。</p>
              ) : null}
            </div>
            <div className="row">
              {stage === 'pre_k' ? (
                <button
                  type="button"
                  className={`btn ghost mini${autoReadPractice ? ' on' : ''}`}
                  aria-pressed={autoReadPractice}
                  onClick={() => setAutoReadPractice((value) => !value)}
                >
                  <IconVolume size={13} />自动朗读：{autoReadPractice ? '开' : '关'}
                </button>
              ) : null}
              <button className="btn ghost mini" onClick={generatePractice} disabled={generating}>
                {generating ? '出题中…' : '生成小测'}
              </button>
              {!done && queue.length > 0 ? <span className="pill pen">第 {qi + 1} / {queue.length} 题</span> : null}
            </div>
          </div>
          {done && (
            <div className="card empty-state practice-done">
              <span className="empty-icon ok"><IconCheckCircle size={26} /></span>
              <b>今天的练习完成</b>
              <p className="muted">答错的题已自动进入你的错题集，只有你能看到；明天还会再安排一次。</p>
              <div className="action-row" style={{ justifyContent: 'center' }}>
                <button className="btn ghost mini" onClick={() => { setMistakeBookId(''); setMistakeOpen(true); }}>
                  <IconBookOpen size={14} />查看错题集
                </button>
                <button className="btn pri" onClick={() => setView('today')}>回到今天 <IconArrowRight size={15} /></button>
              </div>
            </div>
          )}
          {!done && queue[qi] && (
            <div className="card practice-card">
              <div className="row" style={{ padding: 0, marginBottom: 2, alignItems: 'center' }}>
                <span className="practice-tag">{queue[qi].tag}</span>
                <span className="spacer" />
                <ReadAloudButton
                  id={`practice:${queue[qi].id}`}
                  text={practiceSpeechText(queue[qi])}
                  label={stage === 'pre_k' ? '听题目' : '朗读题目'}
                  title="朗读题目和全部选项"
                  className="practice-read"
                  grade={learner.grade}
                  subject={queue[qi].subject || lesson?.subject || ''}
                />
              </div>
              <p className="practice-stem">{queue[qi].stem}</p>
              {queue[qi].options.map((opt, idx) => {
                let cls = 'opt';
                if (picked !== null && feedback) {
                  if (idx === feedback.answerIdx) cls += ' ok';
                  else if (idx === picked) cls += ' no';
                }
                return (
                  <button key={idx} className={cls} onClick={() => answer(idx)} disabled={picked !== null}>
                    <span className="opt-key">{String.fromCharCode(65 + idx)}</span>
                    <span>{opt}</span>
                    {picked !== null && feedback && idx === feedback.answerIdx ? <IconCheckCircle size={18} /> : null}
                    {picked !== null && feedback && idx === picked && idx !== feedback.answerIdx ? <IconClose size={18} /> : null}
                  </button>
                );
              })}
              {feedback && (
                <div className={`fb ${feedback.correct ? 'ok' : 'no'}`}>
                  <b className="fb-title">
                    {feedback.correct ? <><IconCheckCircle size={17} />答对了</> : <><IconAlert size={17} />差一点。</>}
                  </b>
                  <div className="row" style={{ padding: 0, alignItems: 'flex-start' }}>
                    <span className="grow">{feedback.explanation}</span>
                    <ReadAloudButton
                      id={`practice-fb:${queue[qi].id}`}
                      text={`${feedback.correct ? '答对了。' : '差一点。'}${feedback.explanation || ''}`}
                      label="听解析"
                      title="朗读答案解析"
                      grade={learner.grade}
                      subject={queue[qi].subject || lesson?.subject || ''}
                    />
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <button className="btn pri mini" onClick={nextQ}>
                      {qi + 1 < queue.length ? <>下一题 <IconArrowRight size={14} /></> : '完成练习'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
          {!done && queue.length === 0 && (
            <div className="card empty-state">
              <span className="empty-icon"><IconPencil size={22} /></span>
              <b>今天没有到期的复习题</b>
              <p className="muted">去课本学新的一课，或者让 AI 按当前课时出一组小测。</p>
              <div className="action-row" style={{ justifyContent: 'center' }}>
                <button className="btn ghost mini" onClick={() => setView('book')}>去课本 <IconArrowRight size={13} /></button>
                <button className="btn pri mini" onClick={generatePractice} disabled={generating}>
                  {generating ? '出题中…' : '生成 5 道小测'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {view === 'semester' && (
        <KidSemester learner={learner}
          onOpenMistakes={(bookId = '') => { setMistakeBookId(bookId); setMistakeOpen(true); }} />
      )}

      {view === 'shelf' && (
        <>
          <div className="section-head">
            <div>
              <h2>我的书架</h2>
              <p>依据教育部《中小学生阅读指导目录（2020年版）》 · {currentReading?.band || '当前学段'}</p>
            </div>
            <span className="pill pen">{reading.length} 本</span>
          </div>
          <div className="books">
            {reading.map((b) => {
              const serverPosition = b.position && Number.isInteger(Number(b.position.chapter))
                ? Number(b.position.chapter)
                : null;
              const started = serverPosition != null || Number(b.chapter) > 0;
              const progressPercent = b.status === 'ready'
                ? Math.round((((serverPosition != null ? serverPosition + 1 : Number(b.chapter)) || 0)
                  / Math.max(1, b.total)) * 100)
                : 0;
              return (
                <button key={b.id} className={`book${b.id === bookId ? ' sel' : ''}${b.status === 'ready' ? '' : ' off'}`}
                  onClick={() => openReadingTab(b)}>
                  <div className="cov" style={{ background: b.color }}>
                    <b>{b.title}</b>
                    <span>{b.author}</span>
                  </div>
                  <div className="book-info">
                    <b>{b.title}</b>
                    <span>{b.status === 'ready' ? `${started ? `${progressPercent}%` : '未开始'} · ${b.mode}` : '待家长上传'}</span>
                  </div>
                  <span className="book-progress"><i style={{ width: `${progressPercent}%` }} /></span>
                </button>
              );
            })}
          </div>

          <section className="kid-cohistory">
            <div className="section-head">
              <div>
                <h2>共读</h2>
                <p>进行中和已结束的共读，打开对应的书即可查看和修改笔记</p>
              </div>
              <span className="pill pen">{coReadHistory.length} 个</span>
            </div>
            {coReadHistory.length ? (
              <div className="kid-cohistory-list">
                {coReadHistory.map((item) => {
                  const title = item.title || item.bookTitles || item.bookTitle;
                  const books = item.bookTitles || item.bookTitle || '';
                  const statusLabel = item.dateStatus === 'upcoming' ? '未开始' : (item.dateStatus === 'active' ? '共读中' : '已结束');
                  return (
                    <button type="button" className="kid-cohistory-card" key={item.id}
                      onClick={() => openCoReadChannel(item)}>
                      <span className="kid-cohistory-icon"><IconBookOpen size={17} /></span>
                      <span className="kid-cohistory-copy">
                        <span className="kid-cohistory-title">
                          <b title={title}>{title}</b>
                          <span className={`pill ${item.dateStatus === 'active' ? 'ok' : ''}`}>{statusLabel}</span>
                        </span>
                        {books ? (
                          <span className="kid-cohistory-books" title={books}>{books}</span>
                        ) : null}
                        <span className="kid-cohistory-meta">
                          {coReadTimeLabel(item)}
                          {' · '}{item.noteCount} 条共读笔记
                        </span>
                      </span>
                      <IconChevronRight size={16} />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="card kid-cohistory-empty">
                <IconUsers size={22} />
                <b>还没有共读</b>
                <p>家长开启共读后，会在书架这里出现；打开对应的书也能看到共读笔记。</p>
              </div>
            )}
          </section>

          {readingOpen && currentReading ? (
            <KidReadingDesk
              book={currentReading}
              chapter={chapterData}
              chapterIndex={chapterIdx}
              chapterTitles={currentReading.chapterTitles || []}
              onSelectChapter={openChapter}
              onPrevChapter={() => { if (chapterIdx > 0) openChapter(chapterIdx - 1); }}
              onNextChapter={() => { if (chapterIdx < Math.max(0, (currentReading.total || 1) - 1)) openChapter(chapterIdx + 1); }}
              onClose={() => {
                setReadingOpen(false);
                if (learner?.id) {
                  api.reading(learner.id).then(setReading).catch(() => { /* 下次刷新再同步 */ });
                  coReadingApi.history()
                    .then((out) => setCoReadHistory(Array.isArray(out?.items) ? out.items : []))
                    .catch(() => { /* 下次刷新再同步 */ });
                }
              }}
              onActiveChapterChange={handleReadingActive}
              blocked={readingBlocked}
              requesting={requestingUsage === 'reading'}
              onRequestMore={() => requestMoreTime('reading')}
              learningPanel={readingLearningPanel}
              onSwitchBook={switchReadingBook}
            />
          ) : null}
        </>
      )}

      {view === 'special' && (
        <>
          <div className="section-head">
            <div>
              <h2>专项训练</h2>
              <p>按学段准备的英语、奥数、写作、物理原理等专项方法课。读完讲解，完成练习任务即可打卡。</p>
            </div>
            <span className="pill pen">{specialsDone} / {specials.length} 完成</span>
          </div>

          <div className="chips" style={{ marginBottom: 12 }}>
            <button className={!specialCategory ? 'on' : ''} onClick={() => setSpecialCategory('')}>全部</button>
            {specialCategories.map((c) => (
              <button key={c} className={specialCategory === c ? 'on' : ''} onClick={() => setSpecialCategory(c)}>{c}</button>
            ))}
          </div>

          {shownSpecials.length ? (
            <div className="special-kid-grid">
              {shownSpecials.map((s) => (
                <button
                  key={s.id}
                  className={`special-tile${s.done ? ' done' : ''}`}
                  onClick={() => setActiveSpecial(s)}
                >
                  <span className="special-icon"><SpecialIcon category={s.category} size={20} /></span>
                  <span className="special-tile-copy">
                    <span className="special-tile-top">
                      <b>{s.title}</b>
                      {s.done ? <IconCheckCircle size={17} /> : <IconArrowRight size={15} />}
                    </span>
                    <small>{s.category} · {s.band} · {s.level}</small>
                    <span className="special-tile-summary">{s.summary}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="card empty-state">
              <span className="empty-icon"><IconTarget size={22} /></span>
              <b>这个学段还没有专项</b>
              <p className="muted">请家长在后台「专项训练」中添加。</p>
            </div>
          )}
        </>
      )}

      {view === 'apps' && (
        <>
          <div className="section-head">
            <div>
              <h2>AI 应用</h2>
              <p>家长为你开放的小应用。点开后在新的标签页使用。</p>
            </div>
            <span className="pill pen">{aiApps.length} 个</span>
          </div>
          {aiApps.length ? (
            <div className="kid-app-grid">
              {aiApps.map((a) => (
                <button key={a.id} className="kid-app-card" onClick={() => window.open(api.aiAppHostUrl(a.slug || a.id), '_blank', 'noopener')}>
                  {thumbUrl(a) ? (
                    <img className="kid-app-cover" src={thumbUrl(a)} alt="" loading="lazy" />
                  ) : (
                    <span className="kid-app-ic"><IconSparkles size={20} /></span>
                  )}
                  <span className="kid-app-copy">
                    <b>{a.name}</b>
                    <span>{a.description || '家长为你准备的小应用'}</span>
                  </span>
                  <IconArrowUpRight size={16} />
                </button>
              ))}
            </div>
          ) : (
            <div className="card empty-state">
              <span className="empty-icon"><IconSparkles size={22} /></span>
              <b>还没有开放的 AI 应用</b>
              <p className="muted">等家长在后台生成并部署应用后，这里就会出现。</p>
            </div>
          )}
        </>
      )}

      {view === 'media' && (() => {
        const kindItems = myMedia.items.filter((x) => x.kind === mediaKind);
        const kindGroups = myMedia.groups.filter((g) => g.kind === mediaKind);
        const groupMap = new Map(kindGroups.map((g) => [g.id, g]));
        const rootGroupIds = new Set(myMedia.rootGroupIds?.length
          ? myMedia.rootGroupIds
          : kindGroups.filter((g) => !g.parentId).map((g) => g.id));
        const rootItemIds = new Set(myMedia.rootItemIds || []);
        const query = mediaSearch.trim().toLowerCase();
        const current = mediaFolder ? groupMap.get(mediaFolder) : null;
        const folderPath = [];
        let cursor = current;
        let guard = 0;
        while (cursor && guard < 50) {
          folderPath.unshift(cursor);
          if (rootGroupIds.has(cursor.id)) break;
          cursor = groupMap.get(cursor.parentId);
          guard += 1;
        }
        const pathLabel = (groupId) => {
          if (!groupId) return '未分组';
          const names = [];
          let g = groupMap.get(groupId);
          let depth = 0;
          while (g && depth < 50) {
            names.unshift(g.name);
            if (rootGroupIds.has(g.id) || !g.parentId) break;
            g = groupMap.get(g.parentId);
            depth += 1;
          }
          return names.join(' / ');
        };
        const childGroups = query ? [] : kindGroups.filter((g) => (
          current ? (g.parentId || '') === current.id : rootGroupIds.has(g.id)
        ));
        const itemResults = query
          ? kindItems.filter((item) => `${item.title} ${item.description || ''}`.toLowerCase().includes(query))
          : kindItems.filter((item) => (
            current ? (item.groupId || '') === current.id : (!item.groupId && rootItemIds.has(item.id))
          ));
        const switchKind = (kind) => {
          setMediaKind(kind);
          setMediaFolder('');
          setMediaSearch('');
        };
        const backId = current ? (rootGroupIds.has(current.id) ? '' : (current.parentId || '')) : '';
        const emptyTitle = query
          ? `没有找到“${mediaSearch.trim()}”`
          : (current ? '这个文件夹还是空的' : `还没有授权给你的${mediaKind === 'video' ? '视频' : '音乐'}`);
        return (
          <>
            <div className="section-head">
              <div>
                <h2>影音</h2>
                <p>按文件夹浏览老师或家长授权给你的音乐和视频，也可以直接搜索。</p>
              </div>
              <span className="pill pen">{kindItems.length} 项</span>
            </div>

            <div className="kid-media-top">
              <div className="chips">
                <button className={mediaKind === 'music' ? 'on' : ''} onClick={() => switchKind('music')}><IconMusic size={14} />音乐</button>
                <button className={mediaKind === 'video' ? 'on' : ''} onClick={() => switchKind('video')}><IconVideo size={14} />视频</button>
              </div>
              <label className="kid-media-search">
                <IconSearch size={16} />
                <input value={mediaSearch} onChange={(e) => setMediaSearch(e.target.value)}
                  placeholder={`搜索${mediaKind === 'video' ? '视频' : '音乐'}…`} aria-label="搜索影音" />
                {mediaSearch ? <button type="button" onClick={() => setMediaSearch('')} aria-label="清空搜索"><IconClose size={14} /></button> : null}
              </label>
              <div className="kid-media-viewtoggle" role="group" aria-label="显示方式">
                <button type="button" className={mediaLayout === 'grid' ? 'on' : ''}
                  aria-label="图标视图" title="图标视图" onClick={() => setMediaLayout('grid')}>
                  <IconGrid size={15} />
                </button>
                <button type="button" className={mediaLayout === 'list' ? 'on' : ''}
                  aria-label="列表视图" title="列表视图" onClick={() => setMediaLayout('list')}>
                  <IconList size={15} />
                </button>
              </div>
            </div>

            {!query ? (
              <div className="kid-media-breadcrumb">
                {current ? (
                  <button type="button" className="kid-media-back" onClick={() => setMediaFolder(backId)} aria-label="返回上级">
                    <IconChevronLeft size={15} />
                  </button>
                ) : null}
                <button type="button" className={!current ? 'current' : ''} onClick={() => setMediaFolder('')}>
                  <IconFolder size={14} />全部{mediaKind === 'video' ? '视频' : '音乐'}
                </button>
                {folderPath.map((g) => (
                  <React.Fragment key={g.id}>
                    <IconChevronRight size={13} />
                    <button type="button" className={g.id === current?.id ? 'current' : ''}
                      onClick={() => setMediaFolder(g.id)}>{g.name}</button>
                  </React.Fragment>
                ))}
              </div>
            ) : (
              <div className="kid-media-search-tip">在全部已授权内容中搜索，共找到 {itemResults.length} 项</div>
            )}

            {(mediaKind === 'video' && videoBlocked) || (mediaKind === 'music' && audioBlocked) ? (
              <div className="usage-request-banner">
                <span><IconClock size={16} />今天的{mediaKind === 'video' ? '看视频' : '听音频'}时间已经用完</span>
                <button type="button" className="btn ghost mini"
                  disabled={Boolean(requestingUsage)}
                  onClick={() => requestMoreTime(mediaKind === 'video' ? 'video' : 'audio')}>
                  {requestingUsage === (mediaKind === 'video' ? 'video' : 'audio') ? '发送中…' : '申请更多时间'}
                </button>
              </div>
            ) : null}

            {childGroups.length ? (
              mediaLayout === 'list' ? (
                <div className="kid-media-list">
                  {childGroups.map((g) => {
                    const childCount = kindGroups.filter((x) => (x.parentId || '') === g.id).length;
                    const fileCount = kindItems.filter((x) => (x.groupId || '') === g.id).length;
                    return (
                      <button type="button" className="kid-folder-row" key={g.id}
                        onClick={() => { setMediaSearch(''); setMediaFolder(g.id); }}>
                        <span className="kid-folder-icon"><IconFolder size={20} /></span>
                        <span className="kid-folder-copy">
                          <b>{g.name}</b>
                          <span>{childCount ? `${childCount} 个文件夹 · ` : ''}{fileCount} 个文件</span>
                        </span>
                        <IconChevronRight size={15} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="kid-folder-grid">
                  {childGroups.map((g) => {
                    const childCount = kindGroups.filter((x) => (x.parentId || '') === g.id).length;
                    const fileCount = kindItems.filter((x) => (x.groupId || '') === g.id).length;
                    return (
                      <button type="button" className="kid-folder-card" key={g.id}
                        onClick={() => { setMediaSearch(''); setMediaFolder(g.id); }}>
                        <span className="kid-folder-icon"><IconFolder size={21} /></span>
                        <span className="kid-folder-copy">
                          <b>{g.name}</b>
                          <span>{childCount ? `${childCount} 个文件夹 · ` : ''}{fileCount} 个文件</span>
                        </span>
                        <IconChevronRight size={15} />
                      </button>
                    );
                  })}
                </div>
              )
            ) : null}

            {itemResults.length ? (
              mediaLayout === 'list' ? (
                <div className="kid-media-list">
                  {itemResults.map((item) => (
                    <button type="button" className="kid-media-row" key={item.id} onClick={() => openMedia(item)}>
                      <span className={`kid-media-row-cover ${item.kind}`}>
                        {item.hasCover ? <img src={api.mediaCoverUrl(item.id)} alt="" loading="lazy" /> : (item.kind === 'video' ? <IconVideo size={21} /> : <IconMusic size={21} />)}
                      </span>
                      <span className="kid-media-row-copy">
                        <b>{item.title}</b>
                        <span>{query ? pathLabel(item.groupId) : (item.source === 'link' ? '外部链接' : (item.description || '授权内容'))}</span>
                      </span>
                      <span className="kid-media-row-kind">{item.kind === 'video' ? '视频' : '音乐'}</span>
                      <span className="kid-media-row-play"><IconPlay size={15} /></span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="kid-media-grid">
                  {itemResults.map((item) => (
                    <button type="button" className="kid-media-card" key={item.id} onClick={() => openMedia(item)}>
                      <span className={`kid-media-cover ${item.kind}`}>
                        {item.hasCover ? <img src={api.mediaCoverUrl(item.id)} alt="" loading="lazy" /> : (item.kind === 'video' ? <IconVideo size={22} /> : <IconMusic size={22} />)}
                        <span className="kid-media-play"><IconPlay size={16} /></span>
                      </span>
                      <span className="kid-media-copy">
                        <b>{item.title}</b>
                        <span className="muted">{query ? pathLabel(item.groupId) : (item.source === 'link' ? '外部链接' : '授权内容')}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )
            ) : null}

            {!childGroups.length && !itemResults.length ? (
              <div className="card empty-state">
                <span className="empty-icon">{query ? <IconSearch size={22} /> : (mediaKind === 'video' ? <IconVideo size={22} /> : <IconMusic size={22} />)}</span>
                <b>{emptyTitle}</b>
                <p className="muted">{query
                  ? '换一个关键词试试，搜索范围是家长或老师已授权的全部内容。'
                  : (current ? '可以让家长把内容放进这个文件夹，或返回上一级看看。' : '老师或家长授权后，会按文件夹出现在这里。')}</p>
              </div>
            ) : null}
          </>
        );
      })()}

      {mediaPlayer ? (
        <Modal wide title={mediaPlayer.title} onClose={closeMedia}
          sheetClassName="media-theater-sheet"
          sheetStyle={{ width: 'min(1120px, 96vw)', maxHeight: '94vh' }}
          bodyStyle={{ padding: 0, overflow: 'auto' }}>
          <MediaViewer
            ref={mediaElRef}
            item={mediaPlayer}
            group={myMedia.groups.find((g) => g.id === mediaPlayer.groupId) || null}
            blocked={mediaPlayer.kind === 'video' ? videoBlocked : audioBlocked}
            onPlayingChange={setMediaPlaying}
            onOpenStandalone={() => openStandalone(mediaPlayer)}
            onRequestMore={() => requestMoreTime(mediaPlayer.kind === 'video' ? 'video' : 'audio')}
            requestingMore={requestingUsage === (mediaPlayer.kind === 'video' ? 'video' : 'audio')}
          />
          <div style={{ padding: 12, borderTop: '1px solid var(--rule)' }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <b style={{ flex: 1 }}>学习任务</b>
              <button className="btn ghost mini" onClick={generateMediaStudy} disabled={studyBusy}>
                {studyBusy ? '生成中…' : mediaStudy ? '重新生成' : '生成学习任务'}
              </button>
            </div>
            {mediaStudy?.tasks?.length ? (
              <>
                {mediaStudy.tasks.map((task) => (
                  <button
                    type="button"
                    key={task.id}
                    className={`row${task.done ? ' done' : ''}`}
                    onClick={() => toggleStudyTask(task)}
                    style={{ width: '100%', textAlign: 'left', border: 0, background: 'transparent', padding: '6px 0', opacity: task.done ? 0.6 : 1 }}
                  >
                    <span className={`pill ${task.done ? 'ok' : 'pen'}`}>{task.done ? '完成' : '任务'}</span>
                    <span className="grow" style={{ fontSize: '.84rem', textDecoration: task.done ? 'line-through' : 'none' }}>{task.text}</span>
                  </button>
                ))}
                <p className="muted" style={{ fontSize: '.76rem', margin: '8px 0 4px' }}>{mediaStudy.reflectionPrompt}</p>
                <textarea
                  className="i"
                  rows={2}
                  value={studyReflection}
                  onChange={(e) => setStudyReflection(e.target.value)}
                  placeholder="写下你的收获或还想再看一遍的地方…"
                  style={{ width: '100%', marginBottom: 6 }}
                />
                <button
                  className="btn ok mini"
                  onClick={() => saveMediaStudy(mediaStudy.tasks.filter((task) => task.done).map((task) => task.id), true)}
                  disabled={studyBusy || Boolean(mediaStudy.completedAt)}
                >
                  {mediaStudy.completedAt ? '已完成' : '完成这次学习'}
                </button>
              </>
            ) : <p className="muted" style={{ margin: 0, fontSize: '.8rem' }}>生成 3 个可暂停完成的任务，看完/听完后写一句反思。</p>}
          </div>
        </Modal>
      ) : null}

      {view === 'me' && (
        <>
          <div className="section-head">
            <div><h2>我的</h2><p>今天的可用时长、课程与设备入口都放在这里。</p></div>
          </div>

          <section className="me-card">
            <LearnerAvatar learner={learner} className="xl" />
            <div className="grow">
              <b>{learner.name}</b>
              <span>{[learner.grade, `${learner.term}学期`, learner.edition].filter(Boolean).join(' · ')}</span>
            </div>
            <span className="pill pen">{learner.subjects.filter((s) => s.on !== false).length} 门课</span>
          </section>

          <div className="grid2 me-grid">
            <section className="card">
              <div className="card-head">
                <h3>今日使用时长</h3>
                <button type="button" className="btn ghost mini" onClick={refreshUsage}>刷新</button>
              </div>
              <div className="kid-usage-list">
                {USAGE_CATEGORIES.map((cat) => {
                  const info = usageCategory(usage, cat.key);
                  const pct = info?.limitSeconds ? (info.usedSeconds / info.limitSeconds) * 100 : 0;
                  return (
                    <div className={`kid-usage-row${info?.blocked ? ' blocked' : ''}`} key={cat.key}>
                      <div className="kid-usage-copy">
                        <b>{cat.label}</b>
                        <span>{info ? `${fmtSeconds(info.usedSeconds)} / ${fmtLimit(info.limitMinutes)}` : '读取中…'}</span>
                      </div>
                      {!info
                        ? <span className="pill">读取中</span>
                        : (info.limitMinutes == null
                          ? <span className="pill ok">不限</span>
                          : <Meter value={info.limitSeconds ? pct : 100} tone={info.blocked ? 'warn' : 'ok'} />)}
                      {info?.blocked ? (
                        <button type="button" className="kid-usage-request"
                          disabled={Boolean(requestingUsage)}
                          onClick={() => requestMoreTime(cat.key)}>
                          <IconSend size={13} />
                          {requestingUsage === cat.key ? '发送中…' : `申请更多 ${cat.short} 时间`}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              <p className="muted" style={{ marginTop: 8 }}>只统计实际提问、播放和阅读时间；打开页面不算。</p>
              <div className="action-row">
                <button className="btn ghost mini" onClick={openAsk} disabled={aiBlocked || aiUnavailable}
                  title={aiUnavailable ? aiStatus.message : ''}><IconAsk size={14} />问老师</button>
                <button className="btn ghost mini" onClick={exit}><IconLogout size={14} />退出这台设备</button>
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h3>我的课程</h3><span className="muted">{learner.subjects.filter((s) => s.on !== false).length} 门已开启</span></div>
              <div className="subject-list">
                {learner.subjects.map((s) => {
                  const hasBook = curriculum.some((b) => b.subject === s.key || b.subject === s.label);
                  return (
                    <div className="subject-row" key={s.key}>
                      <span className="subject-ic"><SubjectIcon name={s.key} size={17} /></span>
                      <div className="grow"><b>{s.label}</b><span className="muted">{s.on !== false ? '学习台可见' : '已关闭'}</span></div>
                      <span className={`pill ${hasBook ? 'ok' : 'warn'}`}>{hasBook ? '教材已导入' : '未导入'}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {mode === 'school' ? (
          <div className="grid2 me-grid">
            <section className="card">
              <div className="card-head"><h3>老师评语</h3><span className="muted">{studentComments.length} 条</span></div>
              {studentComments.length ? studentComments.map((c) => (
                <div className="teacher-note" key={c.id}>
                  <div className="pill-row"><span className="pill pen">{c.type === 'subject' ? c.subject : '班主任评语'}</span><span className="muted">{c.authorName} · {new Date(c.publishedAt).toLocaleDateString('zh-CN')}</span></div>
                  <p>{c.content}</p>
                </div>
              )) : <p className="muted">本学期还没有已发布的评语。</p>}
            </section>
            <section className="card">
              <div className="card-head"><h3>评价老师</h3><span className="muted">匿名</span></div>
              <p className="hint" style={{ marginTop: 0 }}>你的反馈不会显示名字，老师只看到汇总。请描述具体做法，不评价老师本人。</p>
              {feedbackCampaigns.length ? feedbackCampaigns.map((c) => (
                <div className="row" key={c.id}>
                  <span className="subject-ic"><IconMessages size={16} /></span>
                  <div className="grow"><b>{c.subject || '课程'} · {c.teacherName}</b><span className="muted">{c.title}</span></div>
                  {c.submitted ? <span className="pill ok">已提交</span> : <button className="btn pri mini" onClick={() => { setFeedbackTarget(c); setFeedbackAnswers({}); setFeedbackComment(''); }}>填写</button>}
                </div>
              )) : <p className="muted">目前没有开放的评教活动。</p>}
            </section>
          </div>
          ) : null}
        </>
      )}

      <div className="tabbar">
        {primaryTabs.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} className={view === t.key ? 'on' : ''} aria-current={view === t.key ? 'page' : undefined} onClick={() => setView(t.key)}>
              <Icon size={20} />{t.label}
            </button>
          );
        })}
        {moreTabs.length ? (
          <button type="button" className={moreActive || moreOpen ? 'on' : ''}
            onClick={() => setMoreOpen((cur) => !cur)}
            aria-haspopup="menu" aria-expanded={moreOpen}>
            <IconGrid size={20} />更多
          </button>
        ) : null}
      </div>

      {moreOpen && moreTabs.length ? (
        <>
          <button type="button" className="kid-more-shade" aria-label="关闭更多菜单"
            onClick={() => setMoreOpen(false)} />
          <div className="kid-more-pop" role="menu" aria-label="更多功能">
            <div className="kid-more-head">
              <span>更多</span>
              <button type="button" className="kid-more-gear" aria-label="导航设置" title="导航设置"
                onClick={() => { setMoreOpen(false); openNavSettings(); }}>
                <IconSettings size={16} />
              </button>
            </div>
            {moreTabs.map((t) => {
              const Icon = t.icon;
              return (
                <button type="button" key={t.key} role="menuitem"
                  className={view === t.key ? 'on' : ''}
                  onClick={() => { setView(t.key); setMoreOpen(false); }}>
                  <Icon size={18} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </>
      ) : null}

      {feedbackTarget ? (
        <Modal
          title={`评价老师 · ${feedbackTarget.subject || '课程'}`}
          onClose={() => { if (!feedbackBusy) setFeedbackTarget(null); }}
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" onClick={() => setFeedbackTarget(null)} disabled={feedbackBusy}>取消</button>
              <button className="btn pri mini" disabled={feedbackBusy} onClick={async () => {
                const answers = (feedbackTarget.questions || []).map((q) => ({ key: q.key, value: feedbackAnswers[q.key] }));
                if (answers.some((a) => !a.value)) { toast('请完成所有评分题'); return; }
                setFeedbackBusy(true);
                try {
                  await api.studentSubmitFeedback(feedbackTarget.id, { answers, comment: feedbackComment });
                  setFeedbackCampaigns((list) => list.map((c) => (c.id === feedbackTarget.id ? { ...c, submitted: true } : c)));
                  setFeedbackTarget(null);
                  toast('反馈已匿名提交，谢谢你的认真填写');
                } catch (e) { toast(e.message); }
                finally { setFeedbackBusy(false); }
              }}>{feedbackBusy ? '提交中…' : '匿名提交'}</button>
            </div>
          )}
        >
          <p className="hint" style={{ marginTop: 0 }}>反馈在活动结束后统一汇总，老师看不到你的名字。请按本学期真实感受选择。</p>
          {(feedbackTarget.questions || []).map((q) => (
            <div className="feedback-q" key={q.key}>
              <b>{q.text}</b>
              <div className="feedback-scale">
                {Array.from({ length: q.max - q.min + 1 }, (_, i) => q.min + i).map((v) => (
                  <button key={v} type="button" className={feedbackAnswers[q.key] === v ? 'on' : ''}
                    onClick={() => setFeedbackAnswers((cur) => ({ ...cur, [q.key]: v }))}>{v}</button>
                ))}
              </div>
            </div>
          ))}
          <label className="f"><span>想对老师说的话（选填）</span>
            <textarea className="i" value={feedbackComment} maxLength={1000} onChange={(e) => setFeedbackComment(e.target.value)} placeholder="例如：希望老师讲新知识时多给一个例子。" />
          </label>
        </Modal>
      ) : null}

      {activeSpecial ? (
        <Modal
          title={activeSpecial.title}
          onClose={() => setActiveSpecial(null)}
          wide
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" onClick={() => setActiveSpecial(null)}>关闭</button>
              <button
                type="button"
                className={`btn ${activeSpecial.done ? 'ok' : 'pri'} mini`}
                onClick={finishSpecial}
                disabled={activeSpecial.done || completingSpecial}
              >
                {activeSpecial.done
                  ? <><IconCheckCircle size={14} />已完成</>
                  : (completingSpecial ? '记录中…' : '完成这个专项')}
              </button>
            </div>
          )}
        >
          <div className="special-detail-meta">
            <span className="pill pen">{activeSpecial.category}</span>
            <span className="pill">{activeSpecial.band}</span>
            <span className="pill">{activeSpecial.level}</span>
            {activeSpecial.done ? <span className="pill ok"><IconCheckCircle size={13} />已完成</span> : null}
          </div>
          <p className="special-detail-summary">{activeSpecial.summary}</p>

          {activeSpecial.goals.length ? (
            <section className="special-section">
              <h4>学完能做到</h4>
              <ul className="special-goals">
                {activeSpecial.goals.map((g, i) => (
                  <li key={i}><IconCheck size={14} /><span>{g}</span></li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="special-section">
            <h4>专项讲解</h4>
            <div className="special-content">{activeSpecial.content}</div>
          </section>

          {activeSpecial.practice ? (
            <div className="ai special-practice">
              <b>试一试</b>
              <p>{activeSpecial.practice}</p>
            </div>
          ) : null}
        </Modal>
      ) : null}

      {askOpen && (
        <div className="sheet-mask ask-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) setAskOpen(false); }}>
          <div className="sheet ask-sheet">
            <div className="sh">
              <span className="avatar teacher"><IconTeacher size={16} /></span>
              <b>问老师</b>
              <span className="muted">{view === 'book' ? `课本 · ${lesson?.title || ''}` : '自由提问'}</span>
              <div className="spacer" />
              <button className="iconbtn" onClick={() => setAskOpen(false)} aria-label="关闭问答"><IconClose size={18} /></button>
            </div>
            {askTeachers.length && !(view === 'shelf' && chapterData) ? (
              <div className="chips ask-teacher-picker" style={{ padding: '6px 12px 0' }}>
                <span className="muted" style={{ fontSize: '.7rem' }}>老师</span>
                {askTeachers.map((teacher) => (
                  <button
                    key={teacher.id}
                    className={askTeacherId === teacher.id ? 'on' : ''}
                    onClick={() => setAskTeacherId(teacher.id)}
                    title={teacher.subject}
                  >
                    {teacher.name}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="msgs" ref={msgRef}>
              {msgs.map((m, i) => (
                <div key={i} className={`msg ${m.role}`}>
                  {m.text}
                  {m.role === 'ai' ? (
                    <div className="msg-foot">
                      {m.cite ? <span className="cite">引用：{m.cite}</span> : null}
                      <ReadAloudButton
                        id={`ask:${i}:${String(m.text || '').slice(0, 24)}`}
                        text={htmlToText(m.text)}
                        label="朗读"
                        title="朗读老师的回答"
                      />
                    </div>
                  ) : (m.cite ? <span className="cite">引用：{m.cite}</span> : null)}
                </div>
              ))}
              {askBusy && askStreamText ? (
                <div className="msg ai ask-streaming">
                  {askStreamText}<span className="ask-caret" aria-hidden="true" />
                </div>
              ) : null}
            </div>
            <div className="chips ask-suggestions">
              {['这道题我不会', '为什么要这样做', '直接告诉我答案'].map((t) => (
                <button key={t} className="btn ghost mini" onClick={() => sendAsk(t)}>{t}</button>
              ))}
            </div>
            <form className="askbar" onSubmit={(e) => { e.preventDefault(); sendAsk(); }}>
              <input value={askText} onChange={(e) => setAskText(e.target.value)} placeholder="说说不懂的地方…" />
              <VoiceButton disabled={askBusy} onError={toast}
                onText={(text) => setAskText((cur) => (cur ? `${cur} ${text}` : text))} />
              <button className="send" type="submit" disabled={askBusy || !askText.trim()} aria-label="发送问题"><IconSend size={18} /></button>
            </form>
          </div>
        </div>
      )}

      {mistakeOpen ? (
        <MistakeBookCenter learner={learner} initialBookId={mistakeBookId}
          onClose={() => { setMistakeOpen(false); setMistakeBookId(''); }} />
      ) : null}

      {messageOpen ? (
        <Modal wide title="消息中心"
          onClose={() => { setMessageOpen(false); setMessageDetail(null); }}
          sheetClassName="kid-msg-sheet"
          bodyClassName="kid-msg-body"
          sheetStyle={{ height: 'min(700px, 86vh)' }}
          bodyStyle={{ padding: 0, overflow: 'hidden', flex: 1, minHeight: 0, display: 'flex' }}>
          <div className={`kid-msg-center${messageDetail ? ' has-detail' : ''}`}>
            <aside className="kid-msg-side">
              <div className="kid-msg-side-head">
                <div className="chips kid-msg-tabs">
                  <button type="button" className={messageTab === 'received' ? 'on' : ''}
                    onClick={() => switchMessageTab('received')}>
                    收到的{messageData.unread ? ` · ${messageData.unread}` : ''}
                  </button>
                  <button type="button" className={messageTab === 'sent' ? 'on' : ''}
                    onClick={() => switchMessageTab('sent')}>
                    我发出的{messageData.sent.length ? ` ${messageData.sent.length}` : ''}
                  </button>
                </div>
                <button type="button" className={`iconbtn${messageLoading ? ' busy' : ''}`}
                  onClick={() => refreshMessages()} disabled={messageLoading}
                  title="刷新" aria-label="刷新站内信">
                  <IconRefresh size={15} />
                </button>
              </div>
              <div className="kid-msg-side-sub">
                <span>{messageTab === 'received'
                  ? (messageData.unread ? `${messageData.unread} 封未读` : '没有未读站内信')
                  : `${messageData.sent.length} 封已发出`}</span>
                <span className="spacer" />
                {messageTab === 'received' ? (
                  <button type="button" className="kid-msg-markread" onClick={markAllMessagesRead}
                    disabled={!messageData.unread}>全部设为已读</button>
                ) : null}
              </div>
              <div className="kid-msg-side-list">
                {messageLoading && !messageData.received.length && !messageData.sent.length
                  ? <Loading text="正在读取站内信…" />
                  : null}
                {(() => {
                  const list = messageTab === 'received' ? messageData.received : messageData.sent;
                  if (messageLoading && !list.length) return null;
                  if (!list.length) {
                    return (
                      <div className="kid-msg-empty">
                        <span className="empty-icon"><IconMail size={22} /></span>
                        <b>{messageTab === 'received' ? '还没有收到站内信' : '还没有发出过申请'}</b>
                        <p className="muted">{messageTab === 'received'
                          ? '家长留言或系统提醒会出现在这里。'
                          : '申请更多使用时间后，可以在这里查看发送记录。'}</p>
                      </div>
                    );
                  }
                  return (
                    <div className="msg-list kid-msg-list">
                      {list.map((message) => (
                        <button type="button" key={message.id}
                          className={`msg-card${(messageTab === 'received' && !message.read) ? ' unread' : ''}${messageDetail?.id === message.id ? ' selected' : ''}`}
                          onClick={() => openMessage(message)}>
                          <span className="msg-card-dot" aria-hidden="true" />
                          <span className="msg-card-main">
                            <span className="msg-card-top">
                              <span className={`pill ${message.category === 'time_request' ? 'pen' : (message.category === 'usage_exhausted' ? 'warn' : '')}`}>
                                {message.categoryLabel}
                              </span>
                              <b>{message.title}</b>
                              <span className="spacer" />
                              <span className="msg-time">{new Date(message.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
                            </span>
                            <span className="msg-card-meta">
                              {messageTab === 'received'
                                ? <span>{message.senderRole === 'system' ? '系统提醒' : `家长 ${message.senderName || ''}`}</span>
                                : <span>发给家长</span>}
                              {messageTab === 'sent' ? (
                                <>
                                  <span>·</span>
                                  <span className={message.read ? 'msg-read' : 'msg-unread'}>{message.read ? '家长已读' : '家长未读'}</span>
                                </>
                              ) : null}
                            </span>
                            <span className="msg-snippet">{message.body.replace(/\s+/g, ' ').slice(0, 140)}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </aside>

            <section className="kid-msg-reader">
              {messageDetail ? (
                <>
                  <div className="kid-msg-reader-top">
                    <button type="button" className="btn ghost mini kid-msg-back"
                      onClick={() => setMessageDetail(null)}>
                      <IconChevronLeft size={14} />返回列表
                    </button>
                    <span className="spacer" />
                    <span className="muted">{new Date(messageDetail.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
                  </div>
                  <div className="msg-detail-meta">
                    <span className={`pill ${messageDetail.category === 'time_request' ? 'pen' : (messageDetail.category === 'usage_exhausted' ? 'warn' : '')}`}>
                      {messageDetail.categoryLabel}
                    </span>
                    {messageDetail.senderRole === 'parent'
                      ? <span className="pill">家长来信</span>
                      : (messageDetail.senderRole === 'system' ? <span className="pill">系统提醒</span> : <span className="pill">我发出的</span>)}
                  </div>
                  <h3 className="msg-detail-title">{messageDetail.title}</h3>
                  <div className="msg-detail-body">{messageDetail.body}</div>
                  {messageDetail.senderRole === 'learner' ? (
                    <p className={`msg-detail-read${messageDetail.read ? ' read' : ''}`}>
                      {messageDetail.read ? '家长已经读过这封站内信' : '家长还没有读这封站内信'}
                    </p>
                  ) : null}
                  {messageDetail.senderRole === 'system' ? (
                    <p className="msg-detail-read">这是系统根据用量情况自动生成的提醒。</p>
                  ) : null}
                </>
              ) : (
                <div className="kid-msg-placeholder">
                  <span className="empty-icon"><IconMail size={22} /></span>
                  <b>选择一封站内信</b>
                  <p className="muted">从左侧列表选择家长留言或系统提醒，在这里查看完整内容。</p>
                </div>
              )}
            </section>
          </div>
        </Modal>
      ) : null}

      <KidStyleModal
        open={styleOpen}
        stage={stage}
        uiStyle={prefs.uiStyle}
        saving={prefsSaving}
        onChoose={chooseStyle}
        onClose={() => setStyleOpen(false)}
      />
      <KidNavModal
        open={navOpen}
        tabs={TABS.filter(tabVisible)}
        prefs={prefs}
        saving={prefsSaving}
        onSave={saveNavSettings}
        onClose={() => setNavOpen(false)}
      />
    </div>
  );
}

/* ---------------- 孩子端 · 作业 ---------------- */
const HW_STATUS = {
  assigned: { label: '待完成', cls: '' },
  tutoring: { label: '辅导中', cls: 'pen' },
  reviewed: { label: '已批改', cls: 'ok' },
};

function kidDayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function kidShift(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return kidDayKey(date);
}

function kidMonday(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return kidDayKey(date);
}

const KID_QUICK_DAYS = [
  { label: '昨天', offset: -1 },
  { label: '今天', offset: 0 },
  { label: '明天', offset: 1 },
];

function kidDateLabel(dateStr, full = false) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('zh-CN', full
    ? { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }
    : { month: 'long', day: 'numeric', weekday: 'short' });
}

function KidHomework({ learner, aiBlocked = false, aiAvailable = true, onTutorActive }) {
  const homeworkScope = `kid:${auth.mode}:${learner.id}:homework`;
  const [period, setPeriod] = useUiState(`${homeworkScope}:period`, 'day', {
    validate: (value) => ['day', 'week'].includes(value),
  });
  const [anchor, setAnchor] = useUiState(`${homeworkScope}:anchor`, () => kidDayKey());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tutorTarget, setTutorTarget] = useState(null);
  const [submitTarget, setSubmitTarget] = useState(null);
  const [tick, setTick] = useState(0);

  const range = period === 'week'
    ? (() => { const from = kidMonday(anchor); return { from, to: kidShift(from, 6) }; })()
    : { from: anchor, to: anchor };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.homeworkList(learner.id, range)
      .then((out) => { if (alive) setData(out); })
      .catch((e) => { if (alive) setError(e); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [learner.id, range.from, range.to, tick]);

  const assignments = data?.assignments || [];
  const groups = [];
  for (const item of assignments) {
    const key = period === 'week' ? item.dueDate : 'all';
    let group = groups.find((g) => g.key === key);
    if (!group) { group = { key, items: [] }; groups.push(group); }
    group.items.push(item);
  }
  const reviewed = assignments.filter((x) => x.status === 'reviewed').length;
  const todayKey = kidDayKey();
  const thisWeekMonday = kidMonday(todayKey);
  const quickPicks = period === 'day'
    ? KID_QUICK_DAYS.map((item) => {
      const value = kidShift(todayKey, item.offset);
      return { ...item, value, selected: anchor === value };
    })
    : [
      { label: '上周', value: kidShift(thisWeekMonday, -7) },
      { label: '本周', value: thisWeekMonday },
      { label: '下周', value: kidShift(thisWeekMonday, 7) },
    ].map((item) => ({ ...item, selected: kidMonday(anchor) === item.value }));
  const navStep = period === 'day' ? 1 : 7;
  const navAnchor = period === 'week' ? kidMonday(anchor) : anchor;
  const prevLabel = period === 'day' ? '前一天' : '上一周';
  const nextLabel = period === 'day' ? '后一天' : '下一周';

  return (
    <>
      <div className="section-head">
        <div>
          <h2>我的作业</h2>
          <p>家长和老师布置的作业都在这里。需要帮忙时，可以请 AI 老师给一点提示。</p>
        </div>
        <span className="pill pen">{assignments.length} 份{reviewed ? ` · ${reviewed} 份已批改` : ''}</span>
      </div>

      <div className="kid-hw-toolbar">
        <div className="kid-hw-viewswitch" role="group" aria-label="作业时间范围">
          <button type="button" className={period === 'day' ? 'on' : ''} onClick={() => setPeriod('day')}>按天</button>
          <button type="button" className={period === 'week' ? 'on' : ''} onClick={() => setPeriod('week')}>按周</button>
        </div>
        <div className="kid-hw-date-nav">
          <button type="button" className="kid-hw-navbtn" aria-label={prevLabel} title={prevLabel}
            onClick={() => setAnchor(kidShift(navAnchor, -navStep))}>
            <IconChevronLeft size={16} />
          </button>
          <label className="homework-date kid-hw-date-picker">
            <input type="date" className="i" value={navAnchor} aria-label="选择作业日期"
              onChange={(e) => setAnchor(e.target.value || kidDayKey())} />
          </label>
          <button type="button" className="kid-hw-navbtn" aria-label={nextLabel} title={nextLabel}
            onClick={() => setAnchor(kidShift(navAnchor, navStep))}>
            <IconChevronRight size={16} />
          </button>
        </div>
        <div className="date-quick-picks kid-hw-quick-days" aria-label="快速选择日期">
          {quickPicks.map((item) => (
            <button key={item.label} type="button" className={item.selected ? 'on' : ''}
              onClick={() => setAnchor(item.value)}>{item.label}</button>
          ))}
        </div>
        {period === 'week' ? (
          <div className="kid-hw-range">
            <IconCalendar size={13} />
            本周范围：{kidDateLabel(range.from)} — {kidDateLabel(range.to)}
          </div>
        ) : null}
      </div>

      {error ? <ErrBox error={error} onRetry={() => setTick((x) => x + 1)} /> : null}
      {loading && !data ? <Loading text="正在看看今天的作业…" /> : null}

      {!loading && !error && !assignments.length ? (
        <div className="card empty-state">
          <span className="empty-icon ok"><IconCheckCircle size={22} /></span>
          <b>{period === 'week' ? '这一周没有作业' : '这一天没有作业'}</b>
          <p className="muted">可以放心去读课外书，或者复习一下今天学过的内容。</p>
        </div>
      ) : null}

      {groups.map((group) => (
        <section className="kid-hw-group" key={group.key}>
          {period === 'week' ? <h3 className="homework-day-title">{kidDateLabel(group.key, true)}</h3> : null}
          {group.items.map((item) => {
            const status = HW_STATUS[item.status] || HW_STATUS.assigned;
            return (
              <article className={`card kid-hw-card${item.aiHelpEnabled ? ' ai-on' : ''}`} key={item.id}>
                <div className="homework-head">
                  <div className="grow">
                    <div className="homework-title-row">
                      <span className="pill pen">{item.subject || '作业'}</span>
                      <h3>{item.title}</h3>
                      <span className={`pill ${status.cls}`}>{status.label}</span>
                      {item.submissionCount ? <span className="pill ok">已提交 {item.submissionCount} 次</span> : null}
                    </div>
                    <p className="muted">
                      {item.source === 'teacher' ? `老师布置${item.teacherName ? ` · ${item.teacherName}` : ''}` : '家长布置'}
                      {' · '}
                      {item.scope === 'week' ? `本周 ${item.weekStart} ~ ${item.dueEnd}` : kidDateLabel(item.dueDate)}
                      {item.aiTeacher ? ` · AI 老师：${item.aiTeacher.name}${item.aiTeacher.stage ? `（${stageLabel(item.aiTeacher.stage)}）` : ''}` : ''}
                    </p>
                  </div>
                  {item.score != null ? <span className="homework-score">{item.score}<small>分</small></span> : null}
                </div>

                {item.questions?.length ? (
                  <ol className="homework-questions kid">
                    {item.questions.map((q) => (
                      <li key={q.id}>
                        <span>{q.text}</span>
                        {item.aiHelpEnabled ? (
                          <button type="button" className="kid-hw-qask"
                            disabled={aiBlocked || !aiAvailable}
                            title={!aiAvailable ? '家长还没有配置可用的大模型' : (aiBlocked ? '今天的 AI 提问时间已经用完' : '')}
                            onClick={() => { if (!aiBlocked && aiAvailable) setTutorTarget({ assignment: item, questionId: q.id }); }}>
                            问这题
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                ) : <p className="muted">这次作业没有具体题目，按老师或家长的要求完成即可。</p>}

                {item.parentComment || item.parentNote ? (
                  <div className="kid-hw-comment">
                    <b>家长评语</b>
                    {item.parentComment ? <p>{item.parentComment}</p> : null}
                    {item.parentNote ? <p><b>笔记：</b>{item.parentNote}</p> : null}
                  </div>
                ) : null}

                <div className="homework-actions">
                  {item.hasOriginal ? (
                    <a className="btn ghost mini" href={api.homeworkFileUrl(item.id)} target="_blank" rel="noreferrer">
                      <IconFile size={13} />看原题
                    </a>
                  ) : null}
                  <button type="button" className="btn ghost mini" onClick={() => setSubmitTarget(item)}>
                    <IconUpload size={14} />{item.submissionCount ? '重新提交作业' : '提交作业'}
                  </button>
                  {item.aiHelpEnabled ? (
                    <button type="button" className="btn pri mini" disabled={aiBlocked || !aiAvailable}
                      title={!aiAvailable ? '家长还没有配置可用的大模型' : ''}
                      onClick={() => { if (!aiBlocked && aiAvailable) setTutorTarget({ assignment: item }); }}>
                      <IconTeacher size={14} />{!aiAvailable ? 'AI 暂不可用' : (aiBlocked ? 'AI 提问时间已用完' : '请 AI 老师辅导')}
                    </button>
                  ) : (
                    <span className="kid-hw-locked"><IconKey size={13} />家长还没有打开这次作业的 AI 辅导</span>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ))}

      {tutorTarget ? (
        <KidHomeworkTutor
          learner={learner}
          assignment={tutorTarget.assignment}
          initialQuestionId={tutorTarget.questionId || ''}
          aiBlocked={aiBlocked}
          aiAvailable={aiAvailable}
          onActiveChange={onTutorActive}
          onClose={() => setTutorTarget(null)}
        />
      ) : null}

      {submitTarget ? (
        <KidHomeworkSubmit
          learner={learner}
          assignment={submitTarget}
          onClose={() => setSubmitTarget(null)}
          onDone={(out) => {
            setData((cur) => cur ? {
              ...cur,
              assignments: cur.assignments.map((item) => item.id === submitTarget.id ? {
                ...item,
                submissionCount: (item.submissionCount || 0) + 1,
                lastSubmittedAt: out.createdAt || new Date().toISOString(),
                lastSubmitterName: out.submitterName || learner.name,
                lastSubmitterRole: out.submitterRole || 'learner',
              } : item),
            } : cur);
            setSubmitTarget(null);
          }}
        />
      ) : null}
    </>
  );
}

function KidHomeworkTutor({ learner, assignment, initialQuestionId, aiBlocked = false, aiAvailable = true, onActiveChange, onClose }) {
  const toast = useToast();
  const teacherName = assignment.aiTeacher?.name || 'AI 老师';
  const [msgs, setMsgs] = useState([{
    role: 'ai', teacherName,
    html: `<p>我是${teacherName}。把卡住的地方告诉我，我们先一起看清题目，再一步一步想。我不会直接把整份答案给你。</p>`,
  }]);
  const [text, setText] = useState('');
  const [selectedQuestionId, setSelectedQuestionId] = useState(initialQuestionId || '');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [hwStreamText, setHwStreamText] = useState('');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const listRef = useRef(null);

  useEffect(() => {
    onActiveChange?.(true);
    return () => onActiveChange?.(false);
  }, [onActiveChange]);

  useEffect(() => {
    if (aiBlocked) {
      toast('今天的 AI 提问时间已经用完');
      onClose();
    } else if (!aiAvailable) {
      toast('家长还没有配置可用的大模型，AI 老师暂不可用');
      onClose();
    }
  }, [aiBlocked, aiAvailable]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api.homeworkTutorHistory(learner.id, assignment.id)
      .then((out) => {
        if (!alive) return;
        const history = [];
        for (const row of out.items || []) {
          history.push({ role: 'me', text: row.question });
          history.push({ role: 'ai', html: row.answer?.html || '', teacherName: row.teacherName || teacherName });
        }
        if (history.length) setMsgs((cur) => [cur[0], ...history]);
      })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [learner.id, assignment.id, tick]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [msgs, busy]);

  async function send(value, questionId = selectedQuestionId) {
    const question = String(value || '').trim();
    if ((!question && !questionId) || busy || loading) return;
    if (questionId) setSelectedQuestionId(questionId);
    setText('');
    setBusy(true);
    setError('');
    setMsgs((cur) => [...cur, { role: 'me', text: question || '这道题我不知道从哪里开始。' }]);
    setHwStreamText('');
    try {
      let streamed = '';
      const out = await api.askHomeworkTutorStream(learner.id, assignment.id, { text: question, questionId }, {
        delta: (data) => {
          if (data?.reset) { streamed = ''; setHwStreamText(''); return; }
          if (data?.text) {
            streamed += data.text;
            setHwStreamText(streamed);
          }
        },
      });
      setMsgs((cur) => [...cur, {
        role: 'ai', html: out.answer?.html || '', teacherName: out.teacher?.name || teacherName,
      }]);
    } catch (e) {
      const message = e.status === 403
        ? '家长还没有打开这次作业的 AI 辅导开关，先去问一下爸爸妈妈吧。'
        : e.status === 429
          ? '今天的 AI 提问时间已经用完，请让家长重置或明天再问。'
          : (e.status === 503 || e.status === 502 ? e.message : '老师这边暂时连不上，过一会儿再试试。');
      setMsgs((cur) => [...cur, { role: 'ai', teacherName, html: `<p>${message}</p>` }]);
      if (e.status !== 403) toast(e.message);
    } finally {
      setHwStreamText('');
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!initialQuestionId || loading) return;
    const q = (assignment.questions || []).find((item) => item.id === initialQuestionId);
    setSelectedQuestionId(initialQuestionId);
    setText(q ? `第 ${q.seq} 题我不太会，先给我一个提示。` : '这道题我不太会，先给我一个提示。');
  }, [initialQuestionId, loading, assignment.questions]);

  return (
    <Modal
      wide
      title={`${teacherName} · ${assignment.subject || '作业'}辅导`}
      onClose={onClose}
      sheetStyle={{ height: 'min(86vh, 760px)' }}
      bodyClassName="chat-modal-body"
      bodyStyle={{ padding: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0 }}
      footer={<div className="modal-actions"><button type="button" className="btn ghost mini" onClick={onClose}>先自己想想</button></div>}
    >
      <div className="kid-hw-tutor-note">
        <IconTeacher size={15} />
        <span>AI 老师会先问你已经想到哪一步，再给一个小提示。作业还是要自己完成。</span>
      </div>
      <div className="kid-hw-chat-list" ref={listRef}>
        {loading ? <Loading text="正在读取辅导记录…" /> : null}
        {error ? <ErrBox error={{ message: error }} onRetry={() => setTick((x) => x + 1)} /> : null}
        {msgs.map((m, i) => (
          <div className={`homework-chat ${m.role === 'me' ? 'mine' : 'theirs'}`} key={i}>
            {m.role === 'me' ? (
              <div className="homework-chat-q"><b>你问</b><p>{m.text}</p></div>
            ) : (
              <div className="homework-chat-a">
                <div className="homework-chat-a-head">
                  <b>{m.teacherName || teacherName}</b>
                  <ReadAloudButton
                    id={`hw:${i}:${String(m.html || '').slice(0, 24)}`}
                    text={htmlToText(m.html)}
                    label="朗读"
                    title="朗读老师的回答"
                  />
                </div>
                <div dangerouslySetInnerHTML={{ __html: m.html }} />
              </div>
            )}
          </div>
        ))}
        {busy && hwStreamText ? (
          <div className="homework-chat theirs">
            <div className="homework-chat-a">
              <div className="homework-chat-a-head"><b>{teacherName}</b></div>
              <div>{hwStreamText}<span className="ask-caret" aria-hidden="true" /></div>
            </div>
          </div>
        ) : busy ? <div className="kid-hw-thinking"><span /><span /><span />老师正在想怎么提示你…</div> : null}
      </div>

      <div className="chips kid-hw-qchips">
        {(assignment.questions || []).map((q) => (
          <button key={q.id} type="button" disabled={busy || loading}
            className={selectedQuestionId === q.id ? 'on' : ''}
            title={q.text}
            onClick={() => send(`第 ${q.seq} 题我不知道该从哪里开始，先给我一个提示。`, q.id)}>
            第 {q.seq} 题
          </button>
        ))}
        <button type="button" disabled={busy || loading} onClick={() => send('我已经写完了，帮我检查一下思路对不对。')}>检查思路</button>
      </div>

      <form className="askbar" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input value={text} onChange={(e) => setText(e.target.value)}
          placeholder="说说你卡在哪一步…" aria-label="向 AI 老师提问" />
        <VoiceButton disabled={busy || loading} onError={toast}
          onText={(spoken) => setText((cur) => (cur ? `${cur} ${spoken}` : spoken))} />
        <button className="send" type="submit" disabled={busy || loading || !text.trim()} aria-label="发送问题">
          <IconSend size={18} />
        </button>
      </form>
    </Modal>
  );
}


function KidHomeworkSubmit({ learner, assignment, onClose, onDone }) {
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!files.length) { setError('请先拍照或选择作业照片'); return; }
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      files.forEach((file) => form.append('photos', file));
      const out = await api.submitHomeworkPhotos(learner.id, assignment.id, form);
      toast('作业已提交，等家长查看');
      onDone(out);
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  }

  return (
    <Modal title={`提交作业 · ${assignment.title}`} onClose={onClose}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy || !files.length}>
          {busy ? '提交中…' : '提交给家长'}
        </button>
      </div>}>
      <div className="kid-submit-note">
        <IconUpload size={16} />
        <span>拍下你完成的作业，可以一次选择多张照片。提交后家长会在后台看到并给你反馈。</span>
      </div>
      <label className="f">
        <span>作业照片</span>
        <input className="i" type="file" accept="image/*,application/pdf" multiple
          onChange={(e) => setFiles(Array.from(e.target.files || []).slice(0, 6))} />
        <small className="muted">最多 6 张；拍照时尽量让纸张平整、光线充足。</small>
      </label>
      {files.length ? (
        <div className="chips" style={{ marginTop: 8 }}>
          {files.map((file, i) => <span className="pill" key={`${file.name}-${i}`}>{i + 1}. {file.name}</span>)}
        </div>
      ) : null}
      {error ? <div className="err" role="alert">{error}</div> : null}
    </Modal>
  );
}
