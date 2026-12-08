import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Checkbox, Loading, Modal, PageHead, Select, useConfirm, useToast } from '../components.jsx';
import { IconBookOpen, IconPlus, IconSparkles, IconTarget, IconTrash } from '../icons.jsx';
import { PreschoolGuideModal, PreschoolSourceLinks } from '../components/PreschoolGuide.jsx';
import {
  PRESCHOOL_GUIDE_DOMAINS, guideDomain, preschoolStageOf, preschoolSubjectKey, preschoolSubjectLabel,
} from '../../../shared/preschoolGuide.js';

const SUBJECT_ORDER = ['健康', '语言', '社会', '科学探究', '艺术', '语文', '数学', '英语', '科学', '道德与法治', '习惯', '其他'];

function ChoiceChips({ options, value, onChange, compact = false, ariaLabel = '' }) {
  return (
    <div className={`chips semester-domain-chips${compact ? ' compact' : ''}`} role="group" aria-label={ariaLabel || undefined}>
      {options.map((option) => (
        <button type="button" key={option} className={value === option ? 'on' : ''}
          aria-pressed={value === option} onClick={() => onChange(option)}>{option}</button>
      ))}
    </div>
  );
}

function DomainChips({ value, onChange, compact = false }) {
  return (
    <ChoiceChips compact={compact} value={value} onChange={onChange} ariaLabel="领域"
      options={PRESCHOOL_GUIDE_DOMAINS.map((domain) => domain.key)} />
  );
}

function GoalRow({ goal, busy, onToggle, onDelete }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start', opacity: busy ? 0.6 : 1 }}>
      <Checkbox checked={goal.done} disabled={busy} onChange={(next) => onToggle(goal, next)} ariaLabel={`完成 ${goal.title}`} />
      <div className="grow">
        <div style={{ fontSize: '.86rem', fontWeight: 600, textDecoration: goal.done ? 'line-through' : 'none' }}>{goal.title}</div>
        <div className="muted" style={{ fontSize: '.72rem' }}>
          {goal.guideArea ? <span className="pill" style={{ marginRight: 6 }}>{goal.guideArea}</span> : null}
          {goal.measure || '未设置衡量方式'}
        </div>
      </div>
      <span className={`pill ${goal.done ? 'ok' : 'warn'}`}>{goal.done ? '已完成' : '进行中'}</span>
      <button type="button" className="btn ghost danger mini" disabled={busy} onClick={() => onDelete(goal)}>删除</button>
    </div>
  );
}

function DraftRow({ draft, index, stage, onChange, onRemove }) {
  const domain = stage ? (guideDomain(draft.subject) || PRESCHOOL_GUIDE_DOMAINS[0]) : null;
  return (
    <div className="plan-ai-row">
      <span className="plan-ai-index">{index + 1}</span>
      <div className="plan-ai-fields">
        {stage ? (
          <>
            <div className="plan-ai-domain">
              <span>领域</span>
              <DomainChips compact value={domain.key} onChange={(v) => onChange({ subject: v, guideArea: '' })} />
            </div>
            <label className="full"><span>《指南》方面</span>
              <Select value={draft.guideArea || ''} onChange={(v) => onChange({ guideArea: v })}
                options={[{ value: '', label: '未指定' }, ...domain.areas.map((area) => ({ value: area.key, label: area.key }))]}
                ariaLabel="方面" />
            </label>
          </>
        ) : (
          <label className="full"><span>分类</span>
            <input className="i" value={draft.subject || ''} onChange={(e) => onChange({ subject: e.target.value })} />
          </label>
        )}
        <label className="full"><span>目标</span>
          <input className="i" value={draft.title || ''} onChange={(e) => onChange({ title: e.target.value })} />
        </label>
        <label className="full"><span>衡量方式</span>
          <input className="i" value={draft.measure || ''} onChange={(e) => onChange({ measure: e.target.value })} />
        </label>
        <div className="plan-ai-row-foot">
          <span className="muted">{stage ? '对应《指南》目标，可调整措辞' : '可按孩子实际情况调整'}</span>
          <button type="button" className="btn ghost danger mini" onClick={onRemove}>
            <IconTrash size={12} />删除
          </button>
        </div>
      </div>
    </div>
  );
}

export default function SemesterPlan({ learner, grade = '', term = '' }) {
  const toast = useToast();
  const confirm = useConfirm();
  const planGrade = grade || learner.grade;
  const planTerm = term || learner.term;
  const stage = preschoolStageOf(planGrade);
  const isPreschool = Boolean(stage);
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [addOpen, setAddOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [form, setForm] = useState({ subject: '', guideArea: '', title: '', measure: '' });
  const [brief, setBrief] = useState('');
  const [drafts, setDrafts] = useState([]);
  const [draftMeta, setDraftMeta] = useState(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [replacePending, setReplacePending] = useState(true);

  const subjectOptions = useMemo(() => {
    if (isPreschool) return PRESCHOOL_GUIDE_DOMAINS.map((domain) => domain.key);
    const enabled = (learner.subjects || [])
      .filter((subject) => subject.on !== false)
      .map((subject) => subject.label || subject.key)
      .filter(Boolean);
    const planned = (plan?.goals || []).map((goal) => goal.subject).filter(Boolean);
    const base = enabled.length ? enabled : SUBJECT_ORDER;
    return [...new Set([...base, ...planned, '习惯', '其他'])];
  }, [isPreschool, learner.subjects, plan?.goals]);
  const defaultSubject = subjectOptions[0] || '健康';

  useEffect(() => {
    setForm((current) => ({ ...current, subject: current.subject || defaultSubject }));
  }, [defaultSubject]);

  const formDomain = isPreschool ? (guideDomain(form.subject) || PRESCHOOL_GUIDE_DOMAINS[0]) : null;

  function openAdd(subject = defaultSubject) {
    setForm({ subject, guideArea: '', title: '', measure: '' });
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
    if (!(await confirm({
      title: '删除目标',
      message: `删除目标「${goal.title}」？`,
      confirmText: '删除',
      danger: true,
    }))) return;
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
      setPlan(await api.addSemesterGoal(learner.id, {
        subject: isPreschool ? preschoolSubjectKey(form.subject) : form.subject,
        guideArea: isPreschool ? form.guideArea : '',
        title: form.title,
        measure: form.measure,
        grade: planGrade,
        term: planTerm,
      }));
      setAddOpen(false);
      setForm((current) => ({ ...current, title: '', measure: '' }));
      toast(`${form.subject}目标已添加`);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  function openAi() {
    setDrafts([]);
    setDraftMeta(null);
    setReplacePending(true);
    setAiOpen(true);
  }

  async function preview() {
    setDraftLoading(true);
    try {
      const out = await api.previewSemesterPlan(learner.id, { brief, grade: planGrade, term: planTerm });
      setDrafts((out.goals || []).map((goal, index) => ({ ...goal, key: `${index}-${goal.title}` })));
      setDraftMeta(out);
      if (out.warning) toast(out.warning);
    } catch (e) { toast(e.message); }
    finally { setDraftLoading(false); }
  }

  function updateDraft(index, patch) {
    setDrafts((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function removeDraft(index) {
    setDrafts((current) => current.filter((_, i) => i !== index));
  }

  function addDraft() {
    setDrafts((current) => [...current, {
      key: `manual-${Date.now()}`,
      subject: isPreschool ? '健康' : defaultSubject,
      guideArea: '',
      title: '',
      measure: '',
    }]);
  }

  async function commitDrafts() {
    const goals = drafts
      .map((draft) => ({ ...draft, title: String(draft.title || '').trim() }))
      .filter((draft) => draft.title)
      .map((draft) => ({
        subject: draft.subject,
        guideArea: draft.guideArea || '',
        title: draft.title,
        measure: draft.measure || '',
      }));
    if (!goals.length) { toast('至少保留一条目标'); return; }
    setCommitting(true);
    try {
      const out = await api.bulkSemesterGoals(learner.id, {
        goals, replacePending, grade: planGrade, term: planTerm,
      });
      setPlan(out);
      setAiOpen(false);
      setDrafts([]);
      toast(`已创建 ${goals.length} 个目标`);
    } catch (e) { toast(e.message); }
    finally { setCommitting(false); }
  }

  if (loading) return <Loading text="正在读取学期计划…" />;
  if (!plan) return <div className="card muted">学期计划读取失败。</div>;

  const visible = plan.goals.filter((goal) => filter === 'all' || (filter === 'done' ? goal.done : !goal.done));
  const goalGroup = (goal) => {
    if (isPreschool) return preschoolSubjectLabel(goal.subject) || '其他';
    return SUBJECT_ORDER.includes(goal.subject) ? goal.subject : '其他';
  };
  const grouped = new Map();
  for (const goal of visible) {
    const key = goalGroup(goal);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(goal);
  }

  const validDraftCount = drafts.filter((draft) => String(draft.title || '').trim()).length;
  const groupKeys = (() => {
    if (isPreschool) {
      const keys = PRESCHOOL_GUIDE_DOMAINS.map((domain) => domain.key);
      if ([...grouped.keys()].some((key) => !keys.includes(key))) keys.push('其他');
      return keys;
    }
    const enabled = (learner.subjects || [])
      .filter((subject) => subject.on !== false)
      .map((subject) => subject.label || subject.key)
      .filter(Boolean);
    const planned = (plan?.goals || []).map(goalGroup).filter(Boolean);
    const keys = [...new Set([...enabled, ...planned, '习惯', '其他'])];
    if (!enabled.length) return [...new Set([...planned, '习惯', '其他'])];
    return keys.sort((a, b) => {
      const ai = SUBJECT_ORDER.indexOf(a); const bi = SUBJECT_ORDER.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
  })();

  return (
    <>
      <PageHead icon={IconTarget} title="学期计划"
        desc={`正在查看 ${planGrade}${planTerm}学期${stage ? ` · 当前${stage.key}（${stage.age}），按《指南》五领域分类` : ''}。目标会持续保留；勾选目标即可评估达成情况。`} />

      {isPreschool ? (
        <section className="preschool-docs plan-guide-banner">
          <div className="preschool-docs-copy">
            <b>{stage.key}发展指南 · {stage.age}</b>
            <span>目标分类固定为健康、语言、社会、科学、艺术五个领域；每个目标可以标注《指南》中的具体方面。</span>
          </div>
          <button type="button" className="btn ghost mini" onClick={() => setGuideOpen(true)}>
            <IconBookOpen size={14} />查看{stage.key}发展指南
          </button>
          <PreschoolSourceLinks compact />
        </section>
      ) : null}

      <section className="card">
        <div className="card-head semester-plan-card-head">
          <div><h3>{plan.title}</h3><p className="muted">{plan.grade} · {plan.term}学期 · 目标会保留到本学期结束</p></div>
          <div className="semester-plan-actions">
            <button className="btn ghost mini" onClick={openAi} disabled={busy}>
              <IconSparkles size={14} />{isPreschool ? 'AI 按指南制定' : 'AI 帮我制定'}
            </button>
            <button className="btn pri mini" onClick={() => openAdd()} disabled={busy}><IconPlus size={14} />添加目标</button>
            <span className="pill">{plan.stats.percent}% 达成率</span>
          </div>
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
          {groupKeys.map((subject) => {
            const goals = grouped.get(subject) || [];
            const doneCount = goals.filter((goal) => goal.done).length;
            const domain = isPreschool ? guideDomain(subject) : null;
            return (
              <section className={`semester-subject${goals.length ? '' : ' empty'}`} key={subject}>
                <div className="semester-subject-head">
                  <div className="semester-subject-title">
                    <b>{subject}{domain ? <span className="muted" style={{ fontWeight: 400, marginLeft: 6 }}>{domain.areas.length} 个方面</span> : null}</b>
                    <span>{doneCount}/{goals.length} 完成</span>
                  </div>
                  <button type="button" className="btn ghost mini" onClick={() => openAdd(subject)} disabled={busy}>
                    <IconPlus size={12} />添加目标
                  </button>
                </div>
                <div className="semester-subject-list">
                  {goals.map((goal) => <GoalRow key={goal.id} goal={goal} busy={busy} onToggle={toggle} onDelete={remove} />)}
                  {!goals.length ? (
                    <div className="semester-empty-group">
                      {filter === 'all' ? '这个领域还没有目标，可以手动添加或让 AI 按指南生成。' : '当前筛选下没有目标。'}
                    </div>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </section>

      {guideOpen ? (
        <PreschoolGuideModal stage={planGrade} onClose={() => setGuideOpen(false)} />
      ) : null}

      {addOpen ? (
        <Modal title={`添加${form.subject}目标`} onClose={() => { if (!busy) setAddOpen(false); }}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setAddOpen(false)} disabled={busy}>取消</button><button className="btn pri mini" onClick={addGoal} disabled={busy}>{busy ? '保存中…' : '添加目标'}</button></div>}>
          {isPreschool ? (
            <div className="semester-domain-field">
              <span>领域</span>
              <DomainChips value={form.subject} onChange={(v) => setForm({ ...form, subject: v, guideArea: '' })} />
            </div>
          ) : (
            <div className="semester-domain-field">
              <span>学科</span>
              <ChoiceChips value={form.subject} onChange={(v) => setForm({ ...form, subject: v, guideArea: '' })}
                options={subjectOptions} ariaLabel="学科" />
            </div>
          )}
          {isPreschool ? (
            <label className="f"><span>《指南》方面</span>
              <Select value={form.guideArea} onChange={(v) => setForm({ ...form, guideArea: v })}
                options={[{ value: '', label: '不指定' }, ...(formDomain?.areas || []).map((area) => ({ value: area.key, label: area.key }))]}
                ariaLabel="指南方面" />
            </label>
          ) : null}
          <label className="f"><span>目标</span><input className="i" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={isPreschool ? '例如：每天户外活动 20 分钟' : '例如：完成 8 个单元识字'} /></label>
          <label className="f"><span>衡量方式</span><input className="i" value={form.measure} onChange={(e) => setForm({ ...form, measure: e.target.value })} placeholder={isPreschool ? '例如：每周至少 5 天，家长观察记录' : '例如：单元测 / 每周 1 篇'} /></label>
        </Modal>
      ) : null}

      {aiOpen ? (
        <Modal title={isPreschool ? `AI 按${stage.key}《指南》生成目标` : 'AI 帮我制定学期计划'} onClose={() => { if (!draftLoading && !committing) setAiOpen(false); }}
          wide sheetClassName="plan-ai-sheet"
          footer={<div className="plan-ai-actions">
            <label className="plan-ai-replace">
              <input type="checkbox" checked={replacePending} onChange={(e) => setReplacePending(e.target.checked)} />
              替换现有未完成目标（已完成保留）
            </label>
            <span className="spacer" />
            <button className="btn ghost mini" onClick={() => setAiOpen(false)} disabled={draftLoading || committing}>取消</button>
            <button className="btn ghost mini" onClick={preview} disabled={draftLoading || committing}>
              <IconSparkles size={14} />{draftLoading ? '生成中…' : (drafts.length ? '重新生成' : '生成草案')}
            </button>
            <button className="btn pri mini" onClick={commitDrafts} disabled={draftLoading || committing || !validDraftCount}>
              {committing ? '创建中…' : `确认创建 ${validDraftCount} 个目标`}
            </button>
          </div>}>
          <p className="hint plan-ai-intro">
            {isPreschool
              ? `AI 会按《3-6岁儿童学习与发展指南》${stage.key}（${stage.age}）的要求生成草案，以游戏、生活和亲子互动为主。草案不会直接写入，请先修改或删除，再点“确认创建”。`
              : 'AI 会结合所选学期的年级、教材进度、薄弱点和学习画像生成草案。草案不会直接写入，请先修改或删除，再点“确认创建”。'}
          </p>
          <label className="f"><span>本学期希望优先解决什么？</span><textarea className="i" rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={isPreschool ? '例如：希望多安排户外活动；孩子最近对昆虫感兴趣；想练习自己收拾玩具。' : '例如：每天可投入 30 分钟；优先补数学进位加法；希望养成每天阅读的习惯。'} /></label>
          {draftMeta?.warning ? <p className="hint plan-ai-warning">提示：{draftMeta.warning}</p> : null}
          {drafts.length ? (
            <div className="plan-ai-list">
              {drafts.map((draft, index) => (
                <DraftRow key={draft.key || index} draft={draft} index={index} stage={isPreschool}
                  onChange={(patch) => updateDraft(index, patch)}
                  onRemove={() => removeDraft(index)} />
              ))}
            </div>
          ) : (
            <div className="semester-empty-group" style={{ marginTop: 10 }}>
              还没有草案。填写补充说明后点“生成草案”，确认无误再批量创建。
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            <button type="button" className="btn ghost mini" onClick={addDraft} disabled={draftLoading || committing}>
              <IconPlus size={12} />手动加一条
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
