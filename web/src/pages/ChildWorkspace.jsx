import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import './ChildWorkspace.css';
import { LearnerAvatar, LearnerGenderMark, Modal, PageHead, Select, useToast } from '../components.jsx';
import AvatarCrop from '../components/AvatarCrop.jsx';
import AIAvatar from '../components/AIAvatar.jsx';
import { isPreschoolGrade, stageLabelOfGrade } from '../aiStages.js';
import { readUiState, useUiState } from '../uiState.js';
import { isAiRunning, useAiActivity } from '../aiActivity.js';
import { GROUPED_SEMESTER_OPTIONS, SEMESTER_GRADES } from '../semester.js';
import {
  IconArrowUpRight, IconAudit, IconBookOpen, IconCalendar, IconChevronLeft, IconChevronRight, IconClock, IconDashboard, IconEye,
  IconHomework, IconMail, IconMedal, IconMessages, IconNotebook, IconPencil, IconReport, IconSchool, IconSparkles, IconTarget, IconTeacher, IconTrash, IconUpload, IconUsers,
} from '../icons.jsx';
import { USAGE_CATEGORIES, fmtSeconds, usageCategory, useLearnerUsage } from '../screenTime.js';
import ChildPlanning from './ChildPlanning.jsx';
import SemesterPlan from './SemesterPlan.jsx';
import ChildQA from './ChildQA.jsx';
import ChildUsage from './ChildUsage.jsx';
import ChildProfile from './ChildProfile.jsx';
import ChildMessages from './ChildMessages.jsx';
import ChildContent from './ChildContent.jsx';
import ChildKbDocs from './ChildKbDocs.jsx';
import ChildAudit from './ChildAudit.jsx';
import ChildTeachers from './ChildTeachers.jsx';
import ChildLearningPlan from './ChildLearningPlan.jsx';
import LearnerMemory from './LearnerMemory.jsx';
import Homework from './Homework.jsx';
import LearningReport from './LearningReport.jsx';
import DeepResearch from './DeepResearch.jsx';
import CreativeStudio from './CreativeStudio.jsx';
import AiTeachers, { TeacherEditModal, TeacherExpertiseModal } from './AiTeachers.jsx';
import ChildExperts from './ChildExperts.jsx';
import ChildSchoolTeachers from './ChildSchoolTeachers.jsx';
import Rewards from './Rewards.jsx';

const NAV_GROUPS = [
  {
    label: '总览',
    items: [{ key: 'overview', label: '统计', icon: IconDashboard }],
  },
  {
    label: '教学',
    items: [
      { key: 'semester', label: '学期计划', icon: IconReport },
      { key: 'plan', label: '学习计划', icon: IconTarget },
      { key: 'planning', label: '备课', icon: IconNotebook },
      { key: 'homework', label: '作业', icon: IconHomework },
      { key: 'rewards', label: '奖励与惩罚', icon: IconMedal },
      { key: 'schoolteachers', label: '科任老师', icon: IconSchool },
    ],
  },
  {
    label: '研究与创作',
    items: [
      { key: 'research', label: '深度研究', icon: IconSparkles },
      { key: 'creative', label: '创作工坊', icon: IconBookOpen },
    ],
  },
  {
    label: 'AI 协作',
    items: [
      { key: 'teachers', label: 'AI 老师', icon: IconTeacher },
      { key: 'expert', label: 'AI 教育专家', icon: IconUsers },
      { key: 'qa', label: '问答记录', icon: IconMessages },
    ],
  },
  {
    label: '数据与管理',
    items: [
      { key: 'content', label: '可学内容', icon: IconBookOpen },
      { key: 'kbdocs', label: '知识库资料', icon: IconUpload },
      { key: 'memory', label: '学习画像', icon: IconTarget },
      { key: 'usage', label: '用时与限制', icon: IconClock },
      { key: 'messages', label: '与孩子对话', icon: IconMail },
      { key: 'audit', label: '审计日志', icon: IconAudit },
      { key: 'profile', label: '账号管理', icon: IconUsers },
    ],
  },
];

const NAV_KEYS = new Set(NAV_GROUPS.flatMap((group) => group.items.map((item) => item.key)));
const SEMESTER_AWARE_TABS = new Set(['overview', 'semester', 'plan', 'planning', 'homework', 'qa', 'schoolteachers']);
const USAGE_COLORS = { ai: 'var(--pen)', video: 'var(--mark)', audio: 'var(--warn)', reading: 'var(--ok)' };

function semesterOrder(grade, term) {
  const index = SEMESTER_GRADES.indexOf(grade);
  return (index < 0 ? 0 : index) * 2 + (term === '下' ? 1 : 0);
}

function teacherCardData(teacher) {
  let expertise = teacher.expertise;
  if (typeof expertise === 'string') {
    try { expertise = JSON.parse(expertise || '{}'); } catch { expertise = {}; }
  }
  return {
    ...teacher,
    enabled: teacher.enabled !== false,
    expertise: expertise && typeof expertise === 'object' ? expertise : {},
  };
}

function openChildWorkspace(learnerId) {
  if (!learnerId) return;
  window.open(`/parent?child=${encodeURIComponent(learnerId)}&section=child`, '_blank', 'noopener,noreferrer');
}

function ChildHero({ learner, teachers, pairCode, onGo, onHomework, onTeacher, onTeacherChat, onManageAuth, onAvatarSaved }) {
  const toast = useToast();
  const [pairOpen, setPairOpen] = useState(false);
  const [avatar, setAvatar] = useState(learner.avatar || '');
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [hoverTeacher, setHoverTeacher] = useState(null);
  const hoverTimer = useRef(null);
  const shownTeachers = teachers.slice(0, 5);
  const pairReady = Boolean(pairCode) && !learner.disabled;
  const pairText = learner.disabled ? '账号已禁用' : (pairReady ? '••••••' : '不可用');

  // 悬浮时展示老师简介卡片；短暂延迟收起，方便把鼠标移进卡片里。
  // 卡片挂到 body 上（fixed 定位），避免被 Hero 的 overflow:hidden 裁掉。
  function openTeacherPop(teacher, anchorEl) {
    window.clearTimeout(hoverTimer.current);
    if (!anchorEl) { setHoverTeacher(teacher); return; }
    const rect = anchorEl.getBoundingClientRect();
    const width = 272;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 12));
    const y = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 12));
    setHoverTeacher({ ...teacher, popX: Math.round(x), popY: Math.round(y) });
  }
  function closeTeacherPop() {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHoverTeacher(null), 160);
  }
  useEffect(() => {
    if (!hoverTeacher) return undefined;
    // 页面滚动或窗口变化时卡片不跟随，直接收起。
    const hide = () => setHoverTeacher(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [hoverTeacher]);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  useEffect(() => { setAvatar(learner.avatar || ''); }, [learner.avatar]);

  async function saveAvatar(next) {
    setAvatarBusy(true);
    try {
      setAvatar(next);
      await api.patchLearner(learner.id, { avatar: next });
      await onAvatarSaved?.();
      setCropOpen(false);
      setAvatarOpen(false);
      toast(next ? '头像已更新' : '已恢复为姓名首字头像');
    } catch (e) {
      toast(e.message || '头像保存失败');
    } finally {
      setAvatarBusy(false);
    }
  }

  async function copyPair() {
    if (!pairReady) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pairCode);
      } else {
        const el = document.createElement('textarea');
        el.value = pairCode;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(el);
        if (!ok) throw new Error('copy_failed');
      }
      toast('配对码已复制');
    } catch {
      toast(`配对码：${pairCode}`);
    }
  }

  return (
    <section className="child-hero">
      <div className="child-hero-main">
        <button type="button" className="child-hero-avatar-btn" title="点击更新头像"
          aria-label="更新孩子头像" onClick={() => setAvatarOpen(true)}>
          <LearnerAvatar learner={{ ...learner, avatar }} className="xl child-hero-avatar" />
          <span className="child-hero-avatar-hint">更换</span>
        </button>
        <div className="child-hero-copy">
          <div className="child-hero-eyebrow">孩子工作台 · 所有学习事务从这里开始</div>
          <div className="child-hero-title-row">
            <h1>
              {learner.name}
              <LearnerGenderMark gender={learner.gender} className="child-hero-gender" />
            </h1>
            <button type="button" className="btn ghost mini child-hero-open"
              title="在新标签页打开当前孩子页" aria-label="在新标签页打开当前孩子页"
              onClick={() => openChildWorkspace(learner.id)}>
              <IconArrowUpRight size={13} />新标签页
            </button>
          </div>
          <div className="child-hero-meta">
            <span>{learner.grade}</span>
            <span className="child-hero-dot" />
            <span>{learner.term}学期</span>
            <span className="child-hero-dot" />
            <span>{learner.edition}</span>
            <span className="child-hero-dot" />
            <span className="pill ok">{stageLabelOfGrade(learner.grade)}</span>
            <button type="button" className="child-hero-edit" onClick={() => onGo('profile')} title="编辑孩子资料与学段">
              <IconPencil size={12} />编辑
            </button>
            {learner.disabled ? <span className="pill warn">账号已禁用</span> : null}
          </div>
          <div className="child-hero-teachers">
            <span className="child-hero-label">已授权老师</span>
            {shownTeachers.map((teacher) => (
              <span className="child-hero-teacher-wrap" key={`${teacher.id}-${teacher.subject}`}
                onMouseEnter={(event) => openTeacherPop(teacher, event.currentTarget)}
                onMouseLeave={closeTeacherPop}>
                <button type="button" className="child-hero-teacher"
                  onClick={() => onTeacher?.(teacher)}
                  onFocus={(event) => openTeacherPop(teacher, event.currentTarget)}
                  onBlur={closeTeacherPop}
                  aria-expanded={hoverTeacher?.id === teacher.id}
                  aria-haspopup="dialog"
                  title={`查看 ${teacher.name} 的老师卡片`}>
                  <AIAvatar name={teacher.name} subject={teacher.subject} stage={teacher.stage} avatar={teacher.avatar} size="xs" />
                  {teacher.name} · {teacher.subject}
                </button>
              </span>
            ))}
            {!teachers.length ? <span className="child-hero-empty">还没有授权老师</span> : null}
            <button type="button" className="child-hero-link" onClick={() => onManageAuth?.() || onGo('teachers')}>管理授权</button>
          </div>
        </div>
      </div>
      <div className="child-hero-actions">
        <button className="btn pri" type="button" onClick={() => onGo('planning')}><IconNotebook size={15} />去备课</button>
        <button className="btn" type="button" onClick={onHomework}><IconHomework size={15} />布置作业</button>
        <div className="child-hero-pair">
          <button type="button" className="child-hero-pair-copy" onClick={() => setPairOpen(true)}
            title="查看孩子配对码">
            <span className="child-hero-pair-label">配对码</span>
            <span className="child-hero-pair-code">{pairText}</span>
          </button>
          <button type="button" className="child-hero-eye" disabled={!pairReady}
            aria-label="查看配对码" title="查看配对码"
            onClick={() => setPairOpen(true)}>
            <IconEye size={15} />
          </button>
        </div>
      </div>

      {pairOpen ? (
        <Modal title="孩子配对码" onClose={() => setPairOpen(false)}>
          <div className="pair-code-card">
            <div className="pair-code-profile">
              <LearnerAvatar learner={learner} className="lg" />
              <div className="pair-code-profile-copy">
                <b>{learner.name}</b>
                <span>{[learner.grade, learner.term ? `${learner.term}学期` : '', learner.edition].filter(Boolean).join(' · ')}</span>
              </div>
            </div>
            <div className="pair-code-main">
              <span className="pair-code-label">配对码</span>
              {pairReady ? (
                <b className="pair-code-value">{pairCode.slice(0, 3)} {pairCode.slice(3)}</b>
              ) : (
                <b className="pair-code-value disabled">{learner.disabled ? '账号已禁用' : '暂不可用'}</b>
              )}
              <span className="pair-code-hint">在孩子端登录页输入这组配对码</span>
            </div>
            <div className="pair-code-actions">
              <button type="button" className="btn pri mini" onClick={copyPair} disabled={!pairReady}>
                复制配对码
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {hoverTeacher ? createPortal(
        <span className="child-teacher-pop" role="dialog" aria-label={`${hoverTeacher.name} 简介`}
          style={{ left: hoverTeacher.popX, top: hoverTeacher.popY }}
          onMouseEnter={() => openTeacherPop(hoverTeacher)}
          onMouseLeave={closeTeacherPop}>
          <span className="child-teacher-pop-head">
            <AIAvatar name={hoverTeacher.name} subject={hoverTeacher.subject} stage={hoverTeacher.stage} avatar={hoverTeacher.avatar} size="sm" />
            <span className="child-teacher-pop-copy">
              <b>{hoverTeacher.name}</b>
              <span className="pill-row"><span className="pill pen">{hoverTeacher.subject}</span></span>
            </span>
          </span>
          <p className="child-teacher-pop-desc">{hoverTeacher.description || hoverTeacher.profession || 'AI 辅导教师'}</p>
          <button type="button" className="btn pri mini"
            onClick={() => { setHoverTeacher(null); onTeacherChat?.(hoverTeacher); }}>
            <IconMessages size={13} />与{hoverTeacher.name}对话
          </button>
        </span>,
        // 挂到 .admin（家庭暖琥珀色板所在作用域）里，避免 body 上取不到家庭主题的 --pen。
        document.querySelector('.admin') || document.body,
      ) : null}

      {avatarOpen ? (
        <Modal title="更新孩子头像" onClose={() => { if (!avatarBusy) setAvatarOpen(false); }}>
          <div className="child-avatar-modal">
            <LearnerAvatar learner={{ ...learner, avatar }} className="xl" />
            <div className="grow">
              <div className="row" style={{ padding: 0, gap: 6 }}>
                <button type="button" className="btn pri mini" disabled={avatarBusy}
                  onClick={() => setCropOpen(true)}>
                  <IconUpload size={14} />{avatar ? '更换头像' : '上传头像'}
                </button>
                {avatar ? (
                  <button type="button" className="btn ghost danger mini" disabled={avatarBusy}
                    onClick={() => saveAvatar('')}>
                    <IconTrash size={14} />移除头像
                  </button>
                ) : null}
              </div>
              <p className="hint" style={{ margin: '8px 0 0' }}>
                不上传时显示孩子姓名首字。上传后会在孩子工作台、孩子端和老师卡片中更新。
              </p>
            </div>
          </div>
        </Modal>
      ) : null}

      {cropOpen ? (
        <AvatarCrop
          onClose={() => setCropOpen(false)}
          onCropped={(value) => saveAvatar(value)}
        />
      ) : null}
    </section>
  );
}

export default function ChildWorkspace({ learner, learners, lid, setLid, onReload, onOpenSection }) {
  // 按标签页与会话保存所选入口，刷新后仍停留在原来的模块。
  // 左侧入口在孩子之间共用：切换孩子时保持当前模块，不回到每个孩子各自的旧入口。
  const [tab, setTab] = useUiState('child-workspace:tab', () => readUiState(`child-workspace:${learner.id}:tab`, 'overview'), {
    validate: (value) => NAV_KEYS.has(value),
  });
  const aiActivity = useAiActivity();
  const [semesterGrade, setSemesterGrade] = useUiState(`child-workspace:${learner.id}:semester-grade`, learner.grade, {
    validate: (value) => SEMESTER_GRADES.includes(value),
  });
  const [semesterTerm, setSemesterTerm] = useUiState(`child-workspace:${learner.id}:semester-term`, learner.term, {
    validate: (value) => ['上', '下'].includes(value),
  });
  const currentSemesterOrder = semesterOrder(learner.grade, learner.term);
  const selectedSemesterOrder = semesterOrder(semesterGrade, semesterTerm);
  const semesterRelation = selectedSemesterOrder === currentSemesterOrder
    ? '当前学期'
    : (selectedSemesterOrder < currentSemesterOrder ? '历史学期' : '未来学期');

  function shiftSemester(delta) {
    const max = SEMESTER_GRADES.length * 2 - 1;
    const next = Math.min(Math.max(selectedSemesterOrder + delta, 0), max);
    setSemesterGrade(SEMESTER_GRADES[Math.floor(next / 2)]);
    setSemesterTerm(next % 2 === 0 ? '上' : '下');
  }

  function resetSemester() {
    setSemesterGrade(learner.grade);
    setSemesterTerm(learner.term);
  }

  const [teachers, setTeachers] = useState([]);
  const [teacherDetail, setTeacherDetail] = useState(null);
  const [teacherChatRequest, setTeacherChatRequest] = useState(null);
  const [teacherManageRequest, setTeacherManageRequest] = useState(null);
  const [teacherEdit, setTeacherEdit] = useState(null);
  const [teacherTick, setTeacherTick] = useState(0);
  const [pairCode, setPairCode] = useState('');
  const [homeworkCreate, setHomeworkCreate] = useState(false);
  const { usage } = useLearnerUsage(learner.id);

  function openHomeworkCreate() {
    setHomeworkCreate(true);
    setTab('homework');
  }

  function startTeacherChat(teacher) {
    setTeacherDetail(null);
    setTeacherChatRequest({
      teacherId: teacher.id,
      teacherName: teacher.name,
      subject: teacher.subject,
      nonce: Date.now(),
    });
    setTab('teachers');
  }

  // Hero 点「管理授权」：打开 AI 老师页并直接进入授权管理视图。
  function openTeacherManage() {
    setTeacherManageRequest({ nonce: Date.now() });
    setTab('teachers');
  }

  useEffect(() => {
    let alive = true;
    setPairCode('');
    if (learner.disabled) return undefined;
    api.learnerPairCode(learner.id)
      .then((out) => { if (alive) setPairCode(out?.code || ''); })
      .catch(() => {});
    return () => { alive = false; };
  }, [learner.id, learner.disabled]);

  useEffect(() => { setTeachers([]); }, [learner?.id]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [tab]);

  // 审计页需要锁住整页高度，只让日志列表滚动；用类名而不是 :has()，兼容性更稳。
  useEffect(() => {
    const shell = document.querySelector('.admin');
    if (!shell) return undefined;
    shell.classList.toggle('child-audit-mode', tab === 'audit');
    return () => shell.classList.remove('child-audit-mode');
  }, [tab]);

  useEffect(() => {
    let alive = true;
    if (!learner?.id) { setTeachers([]); return undefined; }
    api.learnerAiTeachers(learner.id)
      .then((out) => {
        if (!alive) return;
        setTeachers((out?.subjects || []).flatMap((item) => (item.teachers || []).map((teacher) => ({
          ...teacher,
          subject: teacher.subject || item.subject,
        }))));
      })
      .catch(() => { if (alive) setTeachers([]); });
    return () => { alive = false; };
  }, [learner?.id, tab, teacherTick]);

  if (!learner) {
    return <div className="card empty-state"><span className="empty-icon"><IconUsers size={22} /></span><b>还没有选择孩子</b><p className="muted">请先在左侧「孩子」分组里选择一个孩子。</p></div>;
  }

  return (
    <div className={`child-workspace-page${tab === 'audit' ? ' audit-mode' : ''}`}>
      <ChildHero learner={learner} teachers={teachers} pairCode={pairCode} onGo={setTab} onHomework={openHomeworkCreate}
        onAvatarSaved={onReload}
        onTeacher={(teacher) => setTeacherDetail(teacherCardData(teacher))}
        onTeacherChat={startTeacherChat}
        onManageAuth={openTeacherManage} />
      <div className={`child-workspace${tab === 'teachers' ? ' is-teacher-chat' : ''}`}>
        <aside className="child-subnav" aria-label="孩子工作台导航">
          <nav>
            {NAV_GROUPS.map((group) => (
              <div className="child-nav-group" key={group.label}>
                <span className="child-nav-label">{group.label}</span>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const label = item.key === 'schoolteachers' && isPreschoolGrade(learner.grade)
                    ? '班级老师'
                    : item.label;
                  return (
                    <button type="button" key={item.key} className={tab === item.key ? 'on' : ''} onClick={() => setTab(item.key)}>
                      <Icon size={17} /><span>{label}</span>
                      {isAiRunning(aiActivity, item.key) ? (
                        <span className="ai-live-badge" title="AI 正在运行">AI</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <button type="button" className="child-usage-footer" onClick={() => setTab('usage')} title="查看用时明细">
            <span className="child-usage-footer-head">
              <span><IconClock size={13} />今日用时</span>
              <b>{usage ? fmtSeconds(usage.totalUsedSeconds) : '读取中…'}</b>
            </span>
            <span className="child-usage-footer-grid">
              {USAGE_CATEGORIES.map((cat) => {
                const info = usageCategory(usage, cat.key);
                const seconds = info?.usedSeconds || 0;
                return (
                  <span className={`child-usage-footer-item${info?.blocked ? ' blocked' : ''}`} key={cat.key}
                    title={`${cat.label}：${fmtSeconds(seconds)}`}>
                    <i style={{ background: USAGE_COLORS[cat.key] }} />
                    <span>{cat.short}</span>
                    <b>{usage ? `${Math.floor(seconds / 60)}分` : '…'}</b>
                  </span>
                );
              })}
            </span>
          </button>
        </aside>

        <div className="child-main">
          {SEMESTER_AWARE_TABS.has(tab) ? (
            <div className="child-semester-bar">
              <div className="child-semester-copy">
                <span className="child-semester-label"><IconCalendar size={14} />查看学期</span>
                <span className={`pill ${semesterRelation === '当前学期' ? 'ok' : 'warn'}`}>{semesterRelation}</span>
                <span className="child-semester-hint">统计、学期计划、学习计划、备课、作业、问答记录、科任老师会按所选学期显示</span>
              </div>
              <div className="child-semester-controls">
                <button type="button" className="child-semester-step" aria-label="上一学期" title="上一学期"
                  disabled={selectedSemesterOrder <= 0} onClick={() => shiftSemester(-1)}>
                  <IconChevronLeft size={16} />
                </button>
                <Select className="child-semester-select" value={`${semesterGrade}|${semesterTerm}`}
                  options={GROUPED_SEMESTER_OPTIONS} ariaLabel="查看学期"
                  onChange={(value) => {
                    const [nextGrade, nextTerm] = String(value).split('|');
                    setSemesterGrade(nextGrade);
                    setSemesterTerm(nextTerm);
                  }} />
                <button type="button" className="child-semester-step" aria-label="下一学期" title="下一学期"
                  disabled={selectedSemesterOrder >= SEMESTER_GRADES.length * 2 - 1} onClick={() => shiftSemester(1)}>
                  <IconChevronRight size={16} />
                </button>
                {semesterRelation !== '当前学期' ? (
                  <button type="button" className="btn ghost mini" onClick={resetSemester}>回到当前学期</button>
                ) : null}
              </div>
            </div>
          ) : null}
          {tab === 'overview' ? (
            <LearningReport learner={learner} hideIdentity
              semesterGrade={semesterGrade} semesterTerm={semesterTerm}
              onSemesterChange={(nextGrade, nextTerm) => {
                setSemesterGrade(nextGrade);
                setSemesterTerm(nextTerm);
              }} />
          ) : null}
          {tab === 'plan' ? <ChildLearningPlan learner={learner} grade={semesterGrade} term={semesterTerm} onGo={setTab} /> : null}
          {tab === 'planning' ? <ChildPlanning learner={learner} grade={semesterGrade} term={semesterTerm} /> : null}
          {tab === 'semester' ? <SemesterPlan learner={learner} grade={semesterGrade} term={semesterTerm} /> : null}
          {tab === 'homework' ? (
            <Homework learner={learner} learners={learners} lid={lid} setLid={setLid} embedded
              grade={semesterGrade} term={semesterTerm}
              autoCreate={homeworkCreate}
              onAutoCreateHandled={() => setHomeworkCreate(false)} />
          ) : null}
          {tab === 'rewards' ? (
            <Rewards learners={[learner]} learner={learner} embedded locked />
          ) : null}
          {tab === 'qa' ? <ChildQA learner={learner} grade={semesterGrade} term={semesterTerm} /> : null}
          {tab === 'schoolteachers' ? <ChildSchoolTeachers learner={learner} grade={semesterGrade} term={semesterTerm} /> : null}
          {tab === 'research' ? <DeepResearch initialLearnerId={learner.id} /> : null}
          {tab === 'creative' ? <CreativeStudio initialLearnerId={learner.id} /> : null}
          {tab === 'teachers' ? (
            <ChildTeachers
              learner={learner}
              onManageAll={() => onOpenSection?.('aiteachers')}
              chatRequest={teacherChatRequest}
              onChatHandled={() => setTeacherChatRequest(null)}
              manageRequest={teacherManageRequest}
              onManageHandled={() => setTeacherManageRequest(null)}
            />
          ) : null}
          {tab === 'expert' ? <ChildExperts learner={learner} /> : null}
          {tab === 'content' ? <ChildContent learner={learner} onOpenCoread={() => onOpenSection?.('coread')} /> : null}
          {tab === 'kbdocs' ? <ChildKbDocs learner={learner} /> : null}
          {tab === 'memory' ? <LearnerMemory learnerId={learner.id} learner={learner} onSaved={onReload} /> : null}
          {tab === 'messages' ? <ChildMessages learner={learner} /> : null}
          {tab === 'usage' ? (
            <>
              <PageHead icon={IconClock} title="用时与限制" desc={`${learner.name} 的视频、音频、课外阅读和 AI 提问每日时长。`} />
              <ChildUsage learner={learner} onSaved={onReload} />
            </>
          ) : null}
          {tab === 'audit' ? <ChildAudit learner={learner} /> : null}
          {tab === 'profile' ? <ChildProfile learner={learner} onSaved={onReload} onDeleted={onReload} /> : null}
        </div>
      </div>

      {teacherDetail ? (
        <TeacherExpertiseModal teacher={teacherDetail}
          onClose={() => setTeacherDetail(null)}
          onChat={startTeacherChat}
          onEdit={() => { setTeacherEdit(teacherDetail); setTeacherDetail(null); }} />
      ) : null}
      {teacherEdit ? (
        <TeacherEditModal target={teacherEdit}
          onClose={() => setTeacherEdit(null)}
          onDone={() => { setTeacherEdit(null); setTeacherTick((value) => value + 1); }} />
      ) : null}
    </div>
  );
}
