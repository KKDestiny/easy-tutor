import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Checkbox, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconPlus, IconSparkles, IconTarget } from '../icons.jsx';

const SUBJECT_ORDER = ['语文', '数学', '英语', '科学', '道德与法治', '习惯', '其他'];

function GoalRow({ goal, busy, onToggle, onDelete }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start', opacity: busy ? 0.6 : 1 }}>
      <Checkbox checked={goal.done} disabled={busy} onChange={(next) => onToggle(goal, next)} ariaLabel={`完成 ${goal.title}`} />
      <div className="grow">
        <div style={{ fontSize: '.86rem', fontWeight: 600, textDecoration: goal.done ? 'line-through' : 'none' }}>{goal.title}</div>
        <div className="muted" style={{ fontSize: '.72rem' }}>{goal.measure || '未设置衡量方式'}</div>
      </div>
      <span className={`pill ${goal.done ? 'ok' : 'warn'}`}>{goal.done ? '已完成' : '进行中'}</span>
      <button type="button" className="btn ghost danger mini" disabled={busy} onClick={() => onDelete(goal)}>删除</button>
    </div>
  );
}

export default function SemesterPlan({ learner, grade = '', term = '' }) {
  const toast = useToast();
  const planGrade = grade || learner.grade;
  const planTerm = term || learner.term;
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [addOpen, setAddOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [form, setForm] = useState({ subject: '', title: '', measure: '' });
  const [brief, setBrief] = useState('');

  const subjectOptions = useMemo(() => {
    const enabled = (learner.subjects || [])
      .filter((subject) => subject.on !== false)
      .map((subject) => subject.label || subject.key)
      .filter(Boolean);
    const planned = (plan?.goals || []).map((goal) => goal.subject).filter(Boolean);
    const base = enabled.length ? enabled : SUBJECT_ORDER;
    return [...new Set([...base, ...planned, '习惯', '其他'])];
  }, [learner.subjects, plan?.goals]);
  const defaultSubject = subjectOptions[0] || '数学';

  useEffect(() => {
    setForm((current) => ({ ...current, subject: current.subject || defaultSubject }));
  }, [defaultSubject]);

  function openAdd(subject = defaultSubject) {
    setForm({ subject, title: '', measure: '' });
    setAddOpen(true);
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPlan(await api.semesterPlan(learner.id, { grade: planGrade, term: planTerm }));
    } catch (e) {
      toast(e.message);
      setPlan(null);
    } finally {
      setLoading(false);
    }
  }, [learner.id, planGrade, planTerm, toast]);

  useEffect(() => { load(); }, [load]);

  async function toggle(goal, done) {
    setBusy(true);
    try {
      setPlan(await api.updateSemesterGoal(learner.id, goal.id, { done, grade: planGrade, term: planTerm }));
      toast(done ? '目标已完成，达成率已更新' : '目标已恢复为进行中');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function remove(goal) {
    if (!window.confirm(`删除目标「${goal.title}」？`)) return;
    setBusy(true);
    try {
      setPlan(await api.deleteSemesterGoal(learner.id, goal.id, { grade: planGrade, term: planTerm }));
      toast('目标已删除');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function addGoal() {
    if (!form.title.trim()) { toast('请填写目标'); return; }
    setBusy(true);
    try {
      setPlan(await api.addSemesterGoal(learner.id, { ...form, grade: planGrade, term: planTerm }));
      setAddOpen(false);
      setForm((current) => ({ ...current, title: '', measure: '' }));
      toast(`${form.subject}目标已添加`);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function generate() {
    setBusy(true);
    try {
      const out = await api.generateSemesterPlan(learner.id, { brief, grade: planGrade, term: planTerm });
      setPlan(out);
      setAiOpen(false);
      toast(out.warning || 'AI 已生成本学期计划');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading text="正在读取学期计划…" />;
  if (!plan) return <div className="card muted">学期计划读取失败。</div>;

  const visible = plan.goals.filter((goal) => filter === 'all' || (filter === 'done' ? goal.done : !goal.done));
  const grouped = new Map();
  for (const goal of visible) {
    const key = SUBJECT_ORDER.includes(goal.subject) ? goal.subject : '其他';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(goal);
  }
  const groupedSubjects = SUBJECT_ORDER.filter((subject) => grouped.has(subject));

  return (
    <>
      <PageHead icon={IconTarget} title="学期计划" desc={`正在查看 ${planGrade}${planTerm}学期。目标会持续保留；勾选目标即可评估达成情况，AI 生成时会保留已完成目标。`} >
        <button className="btn ghost mini" onClick={() => setAiOpen(true)} disabled={busy}><IconSparkles size={14} />AI 帮我制定</button>
        <button className="btn pri mini" onClick={() => openAdd()} disabled={busy}><IconPlus size={14} />添加目标</button>
      </PageHead>

      <section className="card">
        <div className="card-head">
          <div><h3>{plan.title}</h3><p className="muted">{plan.grade} · {plan.term}学期 · 目标会保留到本学期结束</p></div>
          <span className="pill">{plan.stats.percent}% 达成率</span>
        </div>
        <div className="row" style={{ gap: 22, flexWrap: 'wrap' }}>
          <span><b style={{ fontSize: '1.15rem' }}>{plan.stats.total}</b> <span className="muted">目标</span></span>
          <span><b style={{ fontSize: '1.15rem' }}>{plan.stats.done}</b> <span className="muted">已完成</span></span>
          <span><b style={{ fontSize: '1.15rem' }}>{plan.stats.pending}</b> <span className="muted">进行中</span></span>
          <span className="grow"><span className="meter"><i style={{ width: `${plan.stats.percent}%` }} /></span></span>
        </div>
        <div className="chips" style={{ marginTop: 10 }}>
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>全部</button>
          <button className={filter === 'pending' ? 'on' : ''} onClick={() => setFilter('pending')}>进行中</button>
          <button className={filter === 'done' ? 'on' : ''} onClick={() => setFilter('done')}>已完成</button>
        </div>
        <div className="semester-groups">
          {groupedSubjects.map((subject) => {
            const goals = grouped.get(subject);
            const doneCount = goals.filter((goal) => goal.done).length;
            return (
              <section className="semester-subject" key={subject}>
                <div className="semester-subject-head">
                  <div className="semester-subject-title">
                    <b>{subject}</b>
                    <span>{doneCount}/{goals.length} 完成</span>
                  </div>
                  <button type="button" className="btn ghost mini" onClick={() => openAdd(subject)} disabled={busy}>
                    <IconPlus size={12} />添加目标
                  </button>
                </div>
                <div className="semester-subject-list">
                  {goals.map((goal) => <GoalRow key={goal.id} goal={goal} busy={busy} onToggle={toggle} onDelete={remove} />)}
                </div>
              </section>
            );
          })}
          {!visible.length ? <p className="muted">{plan.goals.length ? '当前筛选下没有目标。' : '还没有学期目标。可以手动添加，或让 AI 制定。'}</p> : null}
        </div>
      </section>

      {addOpen ? (
        <Modal title={`添加${form.subject}目标`} onClose={() => { if (!busy) setAddOpen(false); }}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setAddOpen(false)} disabled={busy}>取消</button><button className="btn pri mini" onClick={addGoal} disabled={busy}>{busy ? '保存中…' : '添加目标'}</button></div>}>
          <label className="f"><span>学科</span>
            <Select value={form.subject} onChange={(v) => setForm({ ...form, subject: v })} options={subjectOptions.map((item) => ({ value: item, label: item }))} ariaLabel="目标学科" />
          </label>
          <label className="f"><span>目标</span><input className="i" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：完成 8 个单元识字" /></label>
          <label className="f"><span>衡量方式</span><input className="i" value={form.measure} onChange={(e) => setForm({ ...form, measure: e.target.value })} placeholder="例如：单元测 / 每周 1 篇" /></label>
        </Modal>
      ) : null}

      {aiOpen ? (
        <Modal title="AI 帮我制定学期计划" onClose={() => { if (!busy) setAiOpen(false); }}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setAiOpen(false)} disabled={busy}>取消</button><button className="btn pri mini" onClick={generate} disabled={busy}><IconSparkles size={14} />{busy ? '生成中…' : '生成计划'}</button></div>}>
          <p className="hint">AI 会结合所选学期的年级、教材进度、薄弱点和学习记忆生成目标；已完成目标会保留，未完成目标会被替换。</p>
          <label className="f"><span>本学期希望优先解决什么？</span><textarea className="i" rows={4} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="例如：每天可投入 30 分钟；优先补数学进位加法；希望养成每天阅读的习惯。" /></label>
        </Modal>
      ) : null}
    </>
  );
}
