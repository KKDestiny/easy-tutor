import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { readUiState, useUiState, writeUiState } from '../uiState.js';
import { stageLabel, stageOfGrade } from '../aiStages.js';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import { VoiceButton } from '../voiceInput.jsx';
import {
  USAGE_CATEGORIES, fmtLimit, fmtSeconds, usageBlocked, usageCategory,
  useActiveUsage, useLearnerUsage, usePageVisible, useReadingActivity,
} from '../screenTime.js';
import { ErrBox, LearnerAvatar, Loading, Meter, Modal, ThemeToggle, useToast } from '../components.jsx';
import {
  IconArrowRight, IconArrowUpRight, IconAlert, IconAsk, IconBookOpen, IconBooks, IconCheck, IconChevronLeft,
  IconCheckCircle, IconChevronRight, IconClock, IconClose, IconFile, IconFolder, IconHomework, IconHome, IconKey, IconLogout,
  IconMail, IconMedal, IconMessages, IconPencil, IconPlay, IconSearch, IconSend, IconTarget, IconTeacher, IconSparkles, IconMusic, IconUpload, IconVideo, TaskIcon, SubjectIcon, SpecialIcon,
} from '../icons.jsx';

const TABS = [
  { key: 'today', icon: IconHome, label: '今天' },
  { key: 'book', icon: IconBookOpen, label: '课本' },
  { key: 'homework', icon: IconHomework, label: '作业' },
  { key: 'shelf', icon: IconBooks, label: '书架' },
  { key: 'practice', icon: IconPencil, label: '练习' },
  { key: 'special', icon: IconTarget, label: '专项' },
  { key: 'apps', icon: IconSparkles, label: '应用' },
  { key: 'media', icon: IconPlay, label: '影音' },
  { key: 'me', icon: IconMedal, label: '我的' },
];

const STAGE_HERO = {
  primary_low: '每完成一小步，就给自己一个小鼓励。',
  primary_high: '先完成今天的任务，再去做喜欢的事。',
  junior: '按自己的节奏推进，卡住时先标记出来。',
  senior: '先看计划，再专注完成今天最重要的一项。',
};

function lessonHint(lesson) {
  const p = lesson.pageFrom;
  const subject = lesson.subject || '';
  if (['语文', '英语'].includes(subject)) {
    return <>先读一遍 {p} 的课文,遇到不认识的字词先圈出来,再告诉我:<b>这段话主要讲了什么?</b>说清了再往下读。</>;
  }
  if (['道德与法治', '思想政治', '历史'].includes(subject)) {
    return <>先看 {p} 的图和故事,想一想:<b>如果是你,会怎么做?为什么?</b>说完再对照课本。</>;
  }
  if (['科学', '物理', '化学', '生物', '地理'].includes(subject)) {
    return <>先看 {p} 的现象或实验,猜一猜:<b>可能会发生什么?依据是什么?</b>再读课本验证。</>;
  }
  return <>先别急着算。读一遍 {p} 的例子,圈出关键的那一步,然后告诉我:<b>这一步为什么这样做?</b>说清了再动笔。</>;
}

export default function Kid() {
  const nav = useNavigate();
  const toast = useToast();
  const [learner, setLearner] = useState(() => auth.learner);
  const pageVisible = usePageVisible();
  const { usage, refresh: refreshUsage, report: reportUsage } = useLearnerUsage(learner?.id);
  const [requestingUsage, setRequestingUsage] = useState('');
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageTab, setMessageTab] = useState('received');
  const [messageData, setMessageData] = useState({ received: [], sent: [], unread: 0 });
  const [messageDetail, setMessageDetail] = useState(null);
  const [messageLoading, setMessageLoading] = useState(false);
  const [aiStatus, setAiStatus] = useState({ usable: true, loading: true, message: '' });
  const [homeworkTutorActive, setHomeworkTutorActive] = useState(false);
  const [mediaPlaying, setMediaPlaying] = useState(false);
  const mediaElRef = useRef(null);
  const [mode] = useState(() => auth.mode);
  const kidScope = `kid:${mode}:${learner?.id || 'anon'}`;
  const allowedViews = TABS.filter((t) => t.key !== 'homework' || mode === 'family').map((t) => t.key);
  const [view, setView] = useUiState(`${kidScope}:view`, 'today', {
    validate: (value) => allowedViews.includes(value),
  });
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

  useEffect(() => {
    if (mode !== 'family' || !learner?.id) return undefined;
    let alive = true;
    const load = () => { if (alive) refreshMessages({ quiet: true }); };
    load();
    const timer = window.setInterval(load, 30000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [learner?.id, mode, refreshMessages]);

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
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaKind, setMediaKind] = useUiState(`${kidScope}:mediaKind`, 'music', {
    validate: (value) => ['music', 'video'].includes(value),
  });
  const [mediaPlayer, setMediaPlayer] = useState(null);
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

  const [bookId, setBookId] = useUiState(`${kidScope}:book`, null);
  const [chapterIdx, setChapterIdx] = useState(0);
  const chapterRestoredFor = useRef('');
  const [chapterData, setChapterData] = useState(null);
  const [askOpen, setAskOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [askText, setAskText] = useState('');
  const [askBusy, setAskBusy] = useState(false);
  const msgRef = useRef(null);

  const load = useCallback(async () => {
    if (!learner?.id) return;
    setError(null);
    try {
      const [t, c, r, sp, apps] = await Promise.all([
        api.today(learner.id), api.curriculum(learner.id), api.reading(learner.id),
        api.learnerSpecials(learner.id), api.learnerAiApps(learner.id),
      ]);
      setToday(t); setCurriculum(c); setReading(r); setSpecials(sp); setAiApps(apps);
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
    const b = reading.find((x) => x.id === bookId);
    if (!b || !b.hasChapters || b.status !== 'ready') { setChapterData(null); return; }
    const max = Math.max(0, b.total - 1);
    let idx;
    if (chapterRestoredFor.current !== b.id) {
      chapterRestoredFor.current = b.id;
      const saved = readUiState(`${kidScope}:chapter:${b.id}`, null);
      idx = Number.isInteger(saved) && saved >= 0 && saved <= max ? saved : Math.min(Math.max(0, b.chapter), max);
      setChapterIdx(idx);
    } else {
      idx = chapterIdx;
    }
    api.readingChapter(b.id, idx).then(setChapterData).catch(() => setChapterData(null));
  }, [bookId, reading]); // eslint-disable-line react-hooks/exhaustive-deps

  function openChapter(i) {
    if (!guardReading()) return;
    const b = reading.find((x) => x.id === bookId);
    if (!b) return;
    setChapterIdx(i);
    writeUiState(`${kidScope}:chapter:${b.id}`, i);
    api.readingChapter(b.id, i).then(setChapterData).catch(() => setChapterData(null));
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
    setPicked(choice);
    try {
      const out = await api.attempt(learner.id, queue[qi].id, choice);
      setFeedback(out);
      if (out.correct) toast('答对了');
    } catch (e) { toast(e.message); }
  }

  async function nextQ() {
    if (qi + 1 < queue.length) { setQi(qi + 1); setPicked(null); setFeedback(null); return; }
    setDone(true);
    await load();
  }

  async function chapterDone() {
    if (!guardReading()) return;
    try {
      const out = await api.chapterDone(bookId);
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
    setMsgs((m) => [...m, { role: 'me', text: value }]);
    setAskBusy(true);
    try {
      const out = await api.ask(learner.id, value, view === 'book' ? lessonId : null);
      setMsgs((m) => [...m, { role: 'ai', text: out.html, cite: out.cite }]);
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
    } finally { setAskBusy(false); }
  }

  function openAsk() {
    if (aiBlocked) { toast('今天的 AI 提问时间已经用完'); return; }
    if (aiStatus.usable === false) { toast(aiStatus.message || '家长还没有配置可用的大模型，AI 提问暂不可用'); return; }
    if (!askOpen) {
      setAskOpen(true);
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
  const readingEnabled = view === 'shelf' && pageVisible && !readingBlocked && !askOpen && !mediaPlayer
    && reading.some((book) => book.id === bookId && book.status === 'ready');
  const readingActive = useReadingActivity(readingEnabled);
  useActiveUsage({ learnerId: learner?.id, category: 'ai', active: aiActive, report: reportUsage });
  useActiveUsage({ learnerId: learner?.id, category: mediaCategory, active: mediaActive, report: reportUsage });
  useActiveUsage({ learnerId: learner?.id, category: 'reading', active: readingActive, report: reportUsage });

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

  function openMessageCenter() {
    setMessageDetail(null);
    setMessageOpen(true);
    refreshMessages();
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
  }

  function closeMedia() {
    setMediaPlaying(false);
    setMediaPlayer(null);
  }

  function onMediaPlay() {
    const blocked = mediaCategory === 'video' ? videoBlocked : audioBlocked;
    if (blocked) {
      try { mediaElRef.current?.pause(); } catch { /* ignore */ }
      toast(mediaCategory === 'video' ? '今天的看视频时间已经用完' : '今天的听音频时间已经用完');
      return;
    }
    setMediaPlaying(true);
  }

  function exit() {
    auth.clear();
    nav('/pair', { replace: true });
  }

  if (!learner) return <div className="center muted">没有学习者信息,请重新配对。<Link to="/pair">返回</Link></div>;
  if (loading) return <div className="center"><Loading text="正在打开你的学习台…" /></div>;

  const stage = stageOfGrade(learner.grade);
  const currentBook = curriculum.find((b) => b.id === subject) || curriculum[0];
  const currentLesson = currentBook?.lessons.find((l) => l.id === lessonId) || currentBook?.lessons[0];
  const currentReading = reading.find((b) => b.id === bookId);
  const totalUsedSeconds = usage?.totalUsedSeconds || 0;
  const anyUsageBlocked = Boolean(usage?.categories?.some((item) => item.blocked));
  const specialCategories = [...new Set(specials.map((s) => s.category))].filter(Boolean);
  const shownSpecials = specialCategory ? specials.filter((s) => s.category === specialCategory) : specials;
  const specialsDone = specials.filter((s) => s.done).length;

  return (
    <div className="wrap kid-wrap" data-stage={stage}>
      <header className="kid-top">
        <div className="logo">
          <BrandLockup size={30} />
        </div>
        <span className="grade"><IconTeacher size={14} />{learner.grade} · {learner.term}学期</span>
        <div className="spacer" />
        <span className={`limit${anyUsageBlocked ? ' low' : ''}`} title="按 AI、视频、音频、阅读分别统计"><IconClock size={14} />今日已用 {fmtSeconds(totalUsedSeconds)}</span>
        {mode === 'family' ? (
          <button type="button" className="iconbtn kid-msg-btn" aria-label="消息中心" title="消息中心"
            onClick={openMessageCenter}>
            <IconMail size={17} />
            {messageData.unread > 0 ? <span className="kid-msg-badge">{messageData.unread > 99 ? '99+' : messageData.unread}</span> : null}
          </button>
        ) : null}
        <Link to="/parent/login" className="parent-link" aria-label="家长入口"><IconKey size={14} /><span>家长入口</span></Link>
        <ThemeToggle />
        <LearnerAvatar learner={learner} />
      </header>

      <nav className="nav" aria-label="学习台导航">
        {TABS.filter((t) => t.key !== 'homework' || mode === 'family').map((t) => {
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

      {view === 'book' && (
        <>
          <div className="section-head">
            <div>
              <h2>我的课本</h2>
              <p>{currentBook ? `${currentBook.title} · 已学 ${currentBook.doneLessons} / ${currentBook.totalLessons} 课` : '该科目教材尚未导入'}</p>
            </div>
            {currentBook ? (
              <a className="btn ghost mini" style={{ textDecoration: 'none' }} href={`/read/${currentBook.id}`} target="_blank" rel="noopener noreferrer">
                阅读原版教材 <IconArrowUpRight size={13} />
              </a>
            ) : null}
          </div>

          <div className="chips subject-chips" style={{ marginBottom: 10 }}>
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

          <div className="duo">
            <div className="toc">
              {currentBook
                ? [...new Set(currentBook.lessons.map((l) => l.unit))].map((unit) => (
                  <div key={unit}>
                    <div className="unit">{unit}</div>
                    {currentBook.lessons.filter((l) => l.unit === unit).map((l) => (
                      <button key={l.id} className={l.id === lessonId ? 'on' : ''} onClick={() => setLessonId(l.id)}>
                        <span>{l.no} {l.title}</span>
                        <span className="st">{l.done ? <IconCheck size={13} /> : `${l.pageFrom}-${l.pageTo}`}</span>
                      </button>
                    ))}
                  </div>
                ))
                : <div className="muted">该科目教材尚未导入，请让家长在后台导入。</div>}
            </div>
            <div>
              {lesson ? (
                <>
                  <div className="page">
                    <div className="head"><span>{lesson.title}</span><span>{lesson.version} · {lesson.pageFrom}-{lesson.pageTo}</span></div>
                    <div className="body">
                      {lesson.pages.map((p) => (
                        <p key={p.page}><span className="pn">{p.page}</span>{p.text}</p>
                      ))}
                    </div>
                  </div>
                  <div className="ai">
                    <b>老师提示</b>
                    <p style={{ margin: '.4em 0' }}>
                      {lessonHint(lesson)}
                    </p>
                    <div className="acts">
                      <button className="btn ghost mini" onClick={openAsk} disabled={aiBlocked || aiUnavailable}
                        title={aiUnavailable ? aiStatus.message : ''}><IconAsk size={14} />问老师</button>
                      <button className="btn ok mini" onClick={checkin} disabled={lesson.done}>
                        {lesson.done ? <><IconCheck size={14} />本课已打卡</> : <><IconCheck size={14} />本课学完，打卡</>}
                      </button>
                    </div>
                  </div>
                </>
              ) : <div className="card muted">选择左侧的一课开始。</div>}
            </div>
          </div>
        </>
      )}

      {view === 'practice' && (
        <>
          <div className="section-head">
            <div>
              <h2>每日练习</h2>
              <p>复习队列会按掌握情况自动排期，答错的题会更早再出现。</p>
            </div>
            {!done && queue.length > 0 ? <span className="pill pen">第 {qi + 1} / {queue.length} 题</span> : null}
          </div>
          {done && (
            <div className="card empty-state practice-done">
              <span className="empty-icon ok"><IconCheckCircle size={26} /></span>
              <b>今天的练习完成</b>
              <p className="muted">错题已进入错题本，明天会再安排一次。</p>
              <button className="btn pri" onClick={() => setView('today')}>回到今天 <IconArrowRight size={15} /></button>
            </div>
          )}
          {!done && queue[qi] && (
            <div className="card practice-card">
              <div className="practice-tag">{queue[qi].tag}</div>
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
                  <span>{feedback.explanation}</span>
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
              <p className="muted">去课本学新的一课吧。</p>
              <button className="btn ghost mini" onClick={() => setView('book')}>去课本 <IconArrowRight size={13} /></button>
            </div>
          )}
        </>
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
            {reading.map((b) => (
              <button key={b.id} className={`book${b.id === bookId ? ' sel' : ''}${b.status === 'ready' ? '' : ' off'}`}
                onClick={() => { if (b.status !== 'ready') { toast('这本书还在等家长上传'); return; } if (readingBlocked) { toast('今天的课外阅读时间已经用完'); return; } setBookId(b.id); }}>
                <div className="cov" style={{ background: b.color }}>
                  <b>{b.title}</b>
                  <span>{b.author}</span>
                </div>
                <div className="book-info">
                  <b>{b.title}</b>
                  <span>{b.status === 'ready' ? `${b.chapter ? Math.round((b.chapter / Math.max(1, b.total)) * 100) + '%' : '未开始'} · ${b.mode}` : '待家长上传'}</span>
                </div>
                <span className="book-progress"><i style={{ width: `${b.status === 'ready' ? Math.round((b.chapter / Math.max(1, b.total)) * 100) : 0}%` }} /></span>
              </button>
            ))}
          </div>

          {currentReading && currentReading.status === 'ready' && (
            <div className={`card reading-card${readingBlocked ? ' usage-locked' : ''}`} style={{ marginTop: 12 }}>
              {readingBlocked ? (
                <div className="usage-limit-overlay">
                  <IconClock size={22} />
                  <b>今天的课外阅读时间已经用完</b>
                  <span>可以请家长重置阅读时长，或发送一次加时申请。</span>
                  <button type="button" className="btn ghost mini" disabled={Boolean(requestingUsage)}
                    onClick={() => requestMoreTime('reading')}>
                    {requestingUsage === 'reading' ? '发送中…' : '申请更多时间'}
                  </button>
                </div>
              ) : null}
              <div className="card-head">
                <h3>{currentReading.title} · {currentReading.hasChapters ? (chapterData?.title || `第 ${chapterIdx + 1} 章`) : (currentReading.hasFile ? '原文' : `第 ${currentReading.chapter + 1} 章`)}</h3>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span className="pill pen">{currentReading.mode}</span>
                  {currentReading.hasFile ? (
                    <a className="btn ghost mini" style={{ textDecoration: 'none' }} href={`/read-book/${currentReading.id}`} target="_blank" rel="noopener noreferrer"
                      onClick={(e) => { if (readingBlocked) { e.preventDefault(); toast('今天的课外阅读时间已经用完'); } }}>
                      阅读原文 <IconArrowUpRight size={13} />
                    </a>
                  ) : null}
                </div>
              </div>

              {currentReading.hasChapters ? (
                <>
                  <div className="chips" style={{ marginBottom: 10 }}>
                    {currentReading.chapterTitles.map((t, i) => (
                      <button key={i} className={i === chapterIdx ? 'on' : ''} onClick={() => openChapter(i)}>{t}</button>
                    ))}
                  </div>
                  <div className="reading-text">
                    {chapterData ? chapterData.text : '正在打开这一章…'}
                  </div>
                </>
              ) : currentReading.hasFile ? (
                <p className="muted">
                  这本书以 {String(currentReading.fileType || '电子书').toUpperCase()} 原文件保存。
                  点击上方「阅读原文」在新标签页查看原版内容。
                </p>
              ) : (
                <p className="reading-text">{currentReading.excerpt}</p>
              )}

              <div className="ai reading-ask">
                <b><IconTeacher size={16} />老师的问题</b>
                <p style={{ margin: '.4em 0' }}>{currentReading.question || '这一章里，哪一句让你停了一下？先读给老师听，再说说为什么。'}</p>
                <div className="acts">
                  <button className="btn ghost mini" onClick={openAsk} disabled={aiBlocked || aiUnavailable}
                    title={aiUnavailable ? aiStatus.message : ''}><IconAsk size={14} />和老师聊</button>
                  <button className="btn ok mini" onClick={chapterDone} disabled={currentReading.chapter >= currentReading.total}>
                    <IconCheck size={14} />本章读完
                  </button>
                </div>
              </div>

              <div className="row reading-progress-row">
                <span className="pill pen">阅读进度</span>
                <Meter value={(currentReading.chapter / Math.max(1, currentReading.total)) * 100} tone="ok" />
                <span className="muted">已读 {currentReading.chapter} / {currentReading.total} 章</span>
              </div>
            </div>
          )}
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
                <button key={a.id} className="kid-app-card" onClick={() => window.open(api.aiAppHostUrl(a.id), '_blank', 'noopener')}>
                  <span className="kid-app-ic"><IconSparkles size={20} /></span>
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
            ) : null}

            {itemResults.length ? (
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
        <Modal wide title={mediaPlayer.title} onClose={closeMedia}>
          <div className="media-player">
            {mediaPlayer.source === 'link' ? (
              <div className="kid-media-link">
                <p className="muted">这是外部链接，点击后在新标签页打开。</p>
                <button type="button" className="btn pri" onClick={() => window.open(mediaPlayer.url, '_blank', 'noopener')}>打开链接</button>
              </div>
            ) : mediaPlayer.kind === 'video' ? (
              <video ref={mediaElRef} controls autoPlay playsInline src={api.mediaFileUrl(mediaPlayer.id)} onPlay={onMediaPlay} onPause={() => setMediaPlaying(false)} onEnded={() => setMediaPlaying(false)} onError={() => setMediaPlaying(false)} />
            ) : (
              <div className="media-audio-player">
                <span className="media-audio-icon"><IconMusic size={26} /></span>
                <audio ref={mediaElRef} controls autoPlay src={api.mediaFileUrl(mediaPlayer.id)} onPlay={onMediaPlay} onPause={() => setMediaPlaying(false)} onEnded={() => setMediaPlaying(false)} onError={() => setMediaPlaying(false)} />
              </div>
            )}
            <p className="muted">{mediaPlayer.description || (mediaPlayer.source === 'link' ? '外部链接' : '授权内容')}</p>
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
        </>
      )}

      <div className="tabbar">
        {TABS.filter((t) => t.key !== 'homework' || mode === 'family').map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.key} className={view === t.key ? 'on' : ''} aria-current={view === t.key ? 'page' : undefined} onClick={() => setView(t.key)}>
              <Icon size={20} />{t.label}
            </button>
          );
        })}
      </div>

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
            <div className="msgs" ref={msgRef}>
              {msgs.map((m, i) => (
                <div key={i} className={`msg ${m.role}`}>
                  {m.text}
                  {m.cite ? <span className="cite">引用：{m.cite}</span> : null}
                </div>
              ))}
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

      {messageOpen ? (
        <Modal wide title="消息中心"
          onClose={() => { setMessageOpen(false); setMessageDetail(null); }}
          footer={<div className="modal-actions">
            {messageDetail ? (
              <button type="button" className="btn ghost mini" onClick={() => setMessageDetail(null)}>返回列表</button>
            ) : null}
            <button type="button" className="btn ghost mini" onClick={() => { setMessageOpen(false); setMessageDetail(null); }}>关闭</button>
          </div>}>
          {messageDetail ? (
            <>
              <div className="msg-detail-meta">
                <span className={`pill ${messageDetail.category === 'time_request' ? 'pen' : (messageDetail.category === 'usage_exhausted' ? 'warn' : '')}`}>
                  {messageDetail.categoryLabel}
                </span>
                {messageDetail.senderRole === 'parent'
                  ? <span className="pill">家长来信</span>
                  : <span className="pill">我发出的</span>}
                <span className="muted">{new Date(messageDetail.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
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
            <>
              <div className="msg-toolbar kid-msg-toolbar">
                <div className="chips">
                  <button type="button" className={messageTab === 'received' ? 'on' : ''}
                    onClick={() => setMessageTab('received')}>
                    收到的{messageData.unread ? ` · ${messageData.unread} 未读` : ''}
                  </button>
                  <button type="button" className={messageTab === 'sent' ? 'on' : ''}
                    onClick={() => setMessageTab('sent')}>
                    我发出的{messageData.sent.length ? ` ${messageData.sent.length}` : ''}
                  </button>
                </div>
                <span className="spacer" />
                <button type="button" className="btn ghost mini" onClick={() => refreshMessages()}
                  disabled={messageLoading}>
                  刷新
                </button>
                <button type="button" className="btn ghost mini" onClick={markAllMessagesRead}
                  disabled={!messageData.unread}>
                  全部设为已读
                </button>
              </div>
              {messageLoading && !messageData.received.length && !messageData.sent.length
                ? <Loading text="正在读取站内信…" />
                : null}
              {(() => {
                const list = messageTab === 'received' ? messageData.received : messageData.sent;
                if (messageLoading) return null;
                if (!list.length) {
                  return (
                    <div className="card empty-state">
                      <span className="empty-icon"><IconMail size={22} /></span>
                      <b>{messageTab === 'received' ? '还没有收到站内信' : '还没有发出过申请'}</b>
                      <p className="muted">{messageTab === 'received'
                        ? '家长留言或系统提醒会出现在这里。'
                        : '申请更多使用时间后，可以在这里查看发送记录。'}</p>
                    </div>
                  );
                }
                return (
                  <div className="msg-list">
                    {list.map((message) => (
                      <button type="button" key={message.id}
                        className={`msg-card${messageTab === 'received' && !message.read ? ' unread' : ''}`}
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
            </>
          )}
        </Modal>
      ) : null}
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
        <div className="chips">
          <button className={period === 'day' ? 'on' : ''} onClick={() => setPeriod('day')}>当天</button>
          <button className={period === 'week' ? 'on' : ''} onClick={() => setPeriod('week')}>这一周</button>
        </div>
        <label className="homework-date">
          <IconClock size={14} />
          <input type="date" className="i" value={anchor} aria-label="选择作业日期"
            onChange={(e) => setAnchor(e.target.value || kidDayKey())} />
        </label>
        <div className="date-quick-picks" aria-label="快速选择日期">
          {KID_QUICK_DAYS.map((item) => {
            const value = kidShift(kidDayKey(), item.offset);
            return (
              <button key={item.label} type="button" className={anchor === value ? 'on' : ''}
                onClick={() => setAnchor(value)}>{item.label}</button>
            );
          })}
        </div>
        {period === 'week' ? <span className="pill">{range.from} ~ {range.to}</span> : null}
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
    try {
      const out = await api.askHomeworkTutor(learner.id, assignment.id, { text: question, questionId });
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
    } finally { setBusy(false); }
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
                <b>{m.teacherName || teacherName}</b>
                <div dangerouslySetInnerHTML={{ __html: m.html }} />
              </div>
            )}
          </div>
        ))}
        {busy ? <div className="kid-hw-thinking"><span /><span /><span />老师正在想怎么提示你…</div> : null}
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
