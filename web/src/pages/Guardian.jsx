import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import { LearnerAvatar, Loading, ThemeToggle } from '../components.jsx';
import {
  IconBookOpen, IconCheckCircle, IconClock, IconLogout, IconTeacher, IconUsers,
} from '../icons.jsx';

const fmt = (d) => (d ? new Date(d).toLocaleString('zh-CN', { hour12: false }) : '暂无');
const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('zh-CN') : '暂无');

export default function Guardian() {
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.guardianOverview().then(setData).catch((e) => {
      if (e.status === 401) { auth.clear(); nav('/guardian/login', { replace: true }); return; }
      setError(e.message);
    });
  }, [nav]);

  function logout() {
    api.logout().catch(() => {});
    auth.clear();
    nav('/guardian/login', { replace: true });
  }

  if (error) return <div className="center"><div className="card"><p className="err">{error}</p><a className="btn pri" href="/guardian/login">重新登录</a></div></div>;
  if (!data) return <div className="center"><Loading text="正在读取孩子的学习情况…" /></div>;
  const learner = data.learner;
  const m = data.metrics;
  const teacherMap = new Map();
  for (const t of data.teachers) {
    const item = teacherMap.get(t.name) || { name: t.name, labels: [] };
    const label = t.role === 'homeroom' ? '班主任' : t.subject;
    if (label && !item.labels.includes(label)) item.labels.push(label);
    teacherMap.set(t.name, item);
  }
  const teachers = Array.from(teacherMap.values());

  return (
    <div className="wrap guardian-wrap">
      <header className="kid-top">
        <div className="logo"><BrandLockup size={34} /></div>
        <span className="grade"><IconUsers size={14} />家长查看</span>
        <div className="spacer" />
        <ThemeToggle />
        <button className="iconbtn" onClick={logout} aria-label="退出家长查看" title="退出"><IconLogout size={17} /></button>
      </header>

      <section className="me-card guardian-hero">
        <LearnerAvatar learner={learner} className="xl" />
        <div className="grow">
          <span className="teacher-eyebrow">{data.term?.name || '当前学期'}</span>
          <h1>{learner.name}</h1>
          <p>{[learner.grade, learner.term, learner.edition, data.group?.name].filter(Boolean).join(' · ')}</p>
          <div className="pill-row">
            {data.flags.length ? data.flags.map((f) => <span key={f.key} className={`pill ${f.tone === 'mark' ? 'mark' : 'warn'}`}>{f.label}</span>) : <span className="pill ok">状态平稳</span>}
          </div>
        </div>
      </section>

      <div className="overview-strip report-stats">
        <div className="stat"><span>完成课时</span><b>{m.lessonsDone}</b><span>当前学期</span></div>
        <div className="stat"><span>练习</span><b>{m.practiceTotal} 题</b><span>{m.accuracy == null ? '暂无正确率' : `正确率 ${m.accuracy}%`}</span></div>
        <div className="stat"><span>课外阅读</span><b>{m.readingChapters} 章</b><span>提问 {m.questionsAsked} 次</span></div>
        <div className="stat"><span>待消化错题</span><b>{m.mistakesOpen}</b><span>本期新增 {m.wrongNew}</span></div>
      </div>

      <div className="teacher-grid-2">
        <section className="card">
          <div className="card-head"><h3>任课老师</h3><span className="muted">{teachers.length} 人</span></div>
          {teachers.length ? teachers.map((t) => (
            <div className="row" key={t.name}>
              <span className="subject-ic"><IconTeacher size={16} /></span>
              <span className="grow"><b>{t.name}</b><br /><span className="muted">{t.labels.join(' · ')}</span></span>
              <span className="pill">{t.labels.join(' / ')}</span>
            </div>
          )) : <p className="muted">老师还没有配置任课信息。</p>}
        </section>

        <section className="card">
          <div className="card-head"><h3>老师评语</h3><span className="muted">已发布</span></div>
          {data.comments.length ? data.comments.map((c) => (
            <div className="teacher-note" key={c.id}>
              <div className="pill-row"><span className="pill pen">{c.type === 'subject' ? c.subject : '班主任评语'}</span><span className="muted">{c.authorName} · {fmtDay(c.publishedAt)}</span></div>
              <p>{c.content}</p>
            </div>
          )) : <p className="muted">本学期还没有已发布的评语。</p>}
        </section>
      </div>

      <section className="card">
        <div className="card-head"><h3>最近学习记录</h3><span className="muted">只展示自己孩子</span></div>
        <div className="teacher-timeline">
          {data.timeline.map((item, i) => (
            <div className="teacher-timeline-item" key={`${item.type}-${i}`}>
              <span className={`teacher-timeline-dot ${item.type}`} />
              <div className="grow"><b>{item.title}</b><p>{item.detail || '无补充说明'}</p></div>
              <span className="muted">{fmtDay(item.at)}</span>
            </div>
          ))}
          {!data.timeline.length ? <p className="muted">还没有学习记录。</p> : null}
        </div>
      </section>

      <div className="privacy-note" style={{ marginTop: 14 }}>
        <b>隐私说明</b>
        <span>家长查看码只能查看自己孩子的学习情况。班级其他学生、教师评教原始回答和学校管理数据均不可见。</span>
      </div>
    </div>
  );
}
