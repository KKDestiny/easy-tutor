import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { LearnerAvatar, PageHead, Select, useToast } from '../components.jsx';
import { stageLabelOfGrade } from '../aiStages.js';
import { useUiState } from '../uiState.js';
import { isAiRunning, useAiActivity } from '../aiActivity.js';
import { SEMESTER_GRADES, SEMESTER_TERMS } from '../semester.js';
import {
  IconAudit, IconBookOpen, IconCalendar, IconChevronLeft, IconChevronRight, IconClock, IconDashboard, IconEye, IconEyeOff,
  IconHomework, IconMail, IconMessages, IconNotebook, IconPencil, IconReport, IconSparkles, IconTarget, IconTeacher, IconUsers,
} from '../icons.jsx';
import { USAGE_CATEGORIES, fmtSeconds, usageCategory, useLearnerUsage } from '../screenTime.js';
import ChildPlanning from './ChildPlanning.jsx';
import SemesterPlan from './SemesterPlan.jsx';
import ChildQA from './ChildQA.jsx';
import ChildUsage from './ChildUsage.jsx';
import ChildProfile from './ChildProfile.jsx';
import ChildMessages from './ChildMessages.jsx';
import ChildAudit from './ChildAudit.jsx';
import ChildAgentChat from './ChildAgentChat.jsx';
import ChildLearningPlan from './ChildLearningPlan.jsx';
import LearnerMemory from './LearnerMemory.jsx';
import Homework from './Homework.jsx';
import LearningReport from './LearningReport.jsx';
import DeepResearch from './DeepResearch.jsx';
import CreativeStudio from './CreativeStudio.jsx';
import AiTeachers, { TeacherEditModal, TeacherExpertiseModal } from './AiTeachers.jsx';
import Partners from './Partners.jsx';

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
      { key: 'qa', label: '问答记录', icon: IconMessages },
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
      { key: 'agentchat', label: '老师协作', icon: IconMessages },
      { key: 'expert', label: 'AI 教育专家', icon: IconUsers },
    ],
  },
  {
    label: '数据与管理',
    items: [
      { key: 'memory', label: '学习画像', icon: IconTarget },
      { key: 'usage', label: '用时与限制', icon: IconClock },
      { key: 'messages', label: '与孩子对话', icon: IconMail },
      { key: 'audit', label: '审计日志', icon: IconAudit },
      { key: 'profile', label: '档案与账号', icon: IconUsers },
    ],
  },
];

const NAV_KEYS = new Set(NAV_GROUPS.flatMap((group) => group.items.map((item) => item.key)));
const SEMESTER_OPTIONS = SEMESTER_GRADES.flatMap((grade) => SEMESTER_TERMS.map((term) => ({
  value: `${grade}|${term.value}`,
  label: `${grade}${term.label}`,
})));
const SEMESTER_AWARE_TABS = new Set(['overview', 'semester', 'plan', 'planning', 'homework', 'qa']);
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

function ChildHero({ learner, teachers, pairCode, onGo, onHomework, onTeacher }) {
  const toast = useToast();
  const [pairVisible, setPairVisible] = useState(false);
  const shownTeachers = teachers.slice(0, 5);
  const pairReady = Boolean(pairCode) && !learner.disabled;
  const pairText = learner.disabled
    ? '账号已禁用'
    : (pairReady && pairVisible ? `${pairCode.slice(0, 3)} ${pairCode.slice(3)}` : '******');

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
        <LearnerAvatar learner={learner} className="xl child-hero-avatar" />
        <div className="child-hero-copy">
          <div className="child-hero-eyebrow">孩子工作台 · 所有学习事务从这里开始</div>
          <h1>{learner.name}</h1>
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
              <button type="button" className="child-hero-teacher" key={`${teacher.id}-${teacher.subject}`}
                onClick={() => onTeacher?.(teacher)} title={`查看 ${teacher.name} 的老师卡片`}>
                <span className="avatar child-hero-teacher-avatar">{teacher.name?.slice(0, 1) || '师'}</span>
                {teacher.name} · {teacher.subject}
              </button>
            ))}
            {!teachers.length ? <span className="child-hero-empty">还没有授权老师</span> : null}
            <button type="button" className="child-hero-link" onClick={() => onGo('teachers')}>管理授权</button>
          </div>
        </div>
      </div>
      <div className="child-hero-actions">
        <button className="btn pri" type="button" onClick={() => onGo('planning')}><IconNotebook size={15} />去备课</button>
        <button className="btn" type="button" onClick={onHomework}><IconHomework size={15} />布置作业</button>
        <div className="child-hero-pair">
          <button type="button" className="child-hero-pair-copy" onClick={copyPair} disabled={!pairReady}
            title={pairReady ? '点击复制配对码' : '配对码不可用'}>
            <span className="child-hero-pair-label">配对码</span>
            <span className="child-hero-pair-code">{pairText}</span>
          </button>
          <button type="button" className="child-hero-eye" disabled={!pairReady}
            aria-label={pairVisible ? '隐藏配对码' : '显示配对码'}
            title={pairVisible ? '隐藏配对码' : '显示配对码'}
            onClick={() => setPairVisible((visible) => !visible)}>
            {pairVisible ? <IconEyeOff size={15} /> : <IconEye size={15} />}
          </button>
        </div>
      </div>
    </section>
  );
}

export default function ChildWorkspace({ learner, learners, lid, setLid, onReload, onOpenSection }) {
  // 按标签页与会话保存所选入口，刷新后仍停留在原来的模块。
  const [tab, setTab] = useUiState(`child-workspace:${learner.id}:tab`, 'overview', {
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
  const [teacherEdit, setTeacherEdit] = useState(null);
  const [teacherTick, setTeacherTick] = useState(0);
  const [pairCode, setPairCode] = useState('');
  const [homeworkCreate, setHomeworkCreate] = useState(false);
  const { usage } = useLearnerUsage(learner.id);

  function openHomeworkCreate() {
    setHomeworkCreate(true);
    setTab('homework');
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
        onTeacher={(teacher) => setTeacherDetail(teacherCardData(teacher))} />
      <div className="child-workspace">
        <aside className="child-subnav" aria-label="孩子工作台导航">
          <nav>
            {NAV_GROUPS.map((group) => (
              <div className="child-nav-group" key={group.label}>
                <span className="child-nav-label">{group.label}</span>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button type="button" key={item.key} className={tab === item.key ? 'on' : ''} onClick={() => setTab(item.key)}>
                      <Icon size={17} /><span>{item.label}</span>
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
                <span className="child-semester-hint">统计、学期计划、备课、作业、问答记录会按所选学期显示</span>
              </div>
              <div className="child-semester-controls">
                <button type="button" className="child-semester-step" aria-label="上一学期" title="上一学期"
                  disabled={selectedSemesterOrder <= 0} onClick={() => shiftSemester(-1)}>
                  <IconChevronLeft size={16} />
                </button>
                <Select className="child-semester-select" value={`${semesterGrade}|${semesterTerm}`}
                  options={SEMESTER_OPTIONS} ariaLabel="查看学期"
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
          {tab === 'qa' ? <ChildQA learner={learner} grade={semesterGrade} term={semesterTerm} /> : null}
          {tab === 'research' ? <DeepResearch initialLearnerId={learner.id} /> : null}
          {tab === 'creative' ? <CreativeStudio initialLearnerId={learner.id} /> : null}
          {tab === 'teachers' ? <AiTeachers initialLearnerId={learner.id} onManageAll={() => onOpenSection?.('aiteachers')} /> : null}
          {tab === 'agentchat' ? <ChildAgentChat learner={learner} /> : null}
          {tab === 'expert' ? <Partners initialLearnerId={learner.id} /> : null}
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
