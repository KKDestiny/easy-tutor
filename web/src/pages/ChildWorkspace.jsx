import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { LearnerAvatar, PageHead } from '../components.jsx';
import { stageLabel, stageOfGrade } from '../aiStages.js';
import {
  IconBookOpen, IconClock, IconDashboard, IconHomework, IconMessages, IconNotebook,
  IconReport, IconSparkles, IconTeacher, IconUsers,
} from '../icons.jsx';
import ChildPlanning from './ChildPlanning.jsx';
import SemesterPlan from './SemesterPlan.jsx';
import ChildQA from './ChildQA.jsx';
import ChildUsage from './ChildUsage.jsx';
import ChildProfile from './ChildProfile.jsx';
import Homework from './Homework.jsx';
import LearningReport from './LearningReport.jsx';
import DeepResearch from './DeepResearch.jsx';
import CreativeStudio from './CreativeStudio.jsx';
import AiTeachers from './AiTeachers.jsx';
import Partners from './Partners.jsx';

const NAV_GROUPS = [
  {
    label: '总览',
    items: [{ key: 'overview', label: '概览', icon: IconDashboard }],
  },
  {
    label: '教学',
    items: [
      { key: 'semester', label: '学期计划', icon: IconReport },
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
      { key: 'expert', label: 'AI 专家', icon: IconUsers },
    ],
  },
  {
    label: '数据与管理',
    items: [
      { key: 'usage', label: '用时与限制', icon: IconClock },
      { key: 'profile', label: '档案与账号', icon: IconUsers },
    ],
  },
];

function ChildHero({ learner, teachers, onGo }) {
  const shownTeachers = teachers.slice(0, 4);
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
            <span className="pill ok">{stageLabel(stageOfGrade(learner.grade))}</span>
            {learner.disabled ? <span className="pill warn">账号已禁用</span> : null}
          </div>
          <div className="child-hero-teachers">
            <span className="child-hero-label">已授权老师</span>
            {shownTeachers.map((teacher) => (
              <span className="child-hero-teacher" key={`${teacher.id}-${teacher.subject}`}>
                <span className="avatar child-hero-teacher-avatar">{teacher.name?.slice(0, 1) || '师'}</span>
                {teacher.name} · {teacher.subject}
              </span>
            ))}
            {!teachers.length ? <span className="child-hero-empty">还没有授权老师</span> : null}
            <button type="button" className="child-hero-link" onClick={() => onGo('teachers')}>管理授权</button>
          </div>
        </div>
      </div>
      <div className="child-hero-actions">
        <button className="btn pri" type="button" onClick={() => onGo('planning')}><IconNotebook size={15} />查看备课</button>
        <button className="btn" type="button" onClick={() => onGo('homework')}><IconHomework size={15} />布置作业</button>
        <button className="btn ghost" type="button" onClick={() => onGo('overview')}><IconDashboard size={15} />查看概览</button>
      </div>
    </section>
  );
}

export default function ChildWorkspace({ learner, learners, lid, setLid, onReload }) {
  const [tab, setTab] = useState('overview');
  const [teachers, setTeachers] = useState([]);

  useEffect(() => { setTab('overview'); }, [learner.id]);
  useEffect(() => { setTeachers([]); }, [learner?.id]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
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
  }, [learner?.id, tab]);

  if (!learner) {
    return <div className="card empty-state"><span className="empty-icon"><IconUsers size={22} /></span><b>还没有选择孩子</b><p className="muted">请先在左侧「孩子」分组里选择一个孩子。</p></div>;
  }

  return (
    <div className="child-workspace-page">
      <ChildHero learner={learner} teachers={teachers} onGo={setTab} />
      <div className="child-workspace">
        <aside className="child-subnav" aria-label="孩子工作台导航">
          <div className="child-subnav-head">
            <LearnerAvatar learner={learner} className="sm" />
            <div><b>{learner.name}</b><span>{learner.grade} · {learner.term}学期</span></div>
          </div>
          <nav>
            {NAV_GROUPS.map((group) => (
              <div className="child-nav-group" key={group.label}>
                <span className="child-nav-label">{group.label}</span>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button type="button" key={item.key} className={tab === item.key ? 'on' : ''} onClick={() => setTab(item.key)}>
                      <Icon size={15} /><span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        <div className="child-main">
          {tab === 'overview' ? <LearningReport learner={learner} hideIdentity /> : null}
          {tab === 'planning' ? <ChildPlanning learner={learner} /> : null}
          {tab === 'semester' ? <SemesterPlan learner={learner} /> : null}
          {tab === 'homework' ? <Homework learner={learner} learners={learners} lid={lid} setLid={setLid} embedded /> : null}
          {tab === 'qa' ? <ChildQA learner={learner} /> : null}
          {tab === 'research' ? <DeepResearch initialLearnerId={learner.id} /> : null}
          {tab === 'creative' ? <CreativeStudio initialLearnerId={learner.id} /> : null}
          {tab === 'teachers' ? <AiTeachers initialLearnerId={learner.id} /> : null}
          {tab === 'expert' ? <Partners initialLearnerId={learner.id} /> : null}
          {tab === 'usage' ? (
            <>
              <PageHead icon={IconClock} title="用时与限制" desc={`${learner.name} 的视频、音频、课外阅读和 AI 提问每日时长。`} />
              <ChildUsage learner={learner} onSaved={onReload} />
            </>
          ) : null}
          {tab === 'profile' ? <ChildProfile learner={learner} onSaved={onReload} /> : null}
        </div>
      </div>
    </div>
  );
}
