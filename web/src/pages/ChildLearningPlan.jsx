import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import {
  IconCheckCircle, IconEye, IconFlask, IconPlay, IconRefresh, IconSparkles, IconStop,
  IconTarget, IconTrash,
} from '../icons.jsx';

const PLAN_STATUS = {
  draft: { label: '待批准', tone: 'warn' },
  active: { label: '进行中', tone: 'ok' },
  paused: { label: '已暂停', tone: '' },
  done: { label: '已完成', tone: 'pen' },
};

const STEP_STATUS = {
  pending: { label: '待开始', tone: '' },
  active: { label: '当前环节', tone: 'ok' },
  done: { label: '已完成', tone: 'pen' },
};

const TASK_STATUS = {
  draft: { label: '待家长确认', tone: 'warn' },
  assigned: { label: '已发给孩儿', tone: 'ok' },
  completed: { label: '已完成', tone: 'pen' },
};

const WEEK_OPTIONS = [
  { value: '1', label: '1 周 · 3 个学习环节' },
  { value: '2', label: '2 周 · 6 个学习环节' },
  { value: '4', label: '4 周 · 12 个学习环节' },
  { value: '8', label: '8 周 · 24 个学习环节' },
];

const ROLE_LABELS = {
  planner: '规划师',
  teacher: '学科老师',
  reviewer: '教研员',
  parent: '家长',
  system: '系统',
};

const ROLE_TONES = {
  planner: 'pen',
  teacher: 'ok',
  reviewer: 'warn',
  parent: '',
  system: '',
};

const fmt = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
};

const readableGoal = (goal) => String(goal || '')
  .replace(/步骤/g, '环节')
  .replace(/(\d+)\s*步/g, '$1 个环节');

function ProgressBar({ value, target }) {
  const percent = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0;
  return (
    <div>
      <div className="row" style={{ padding: 0, marginBottom: 4 }}>
        <span className="muted" style={{ fontSize: '.68rem' }}>练习完成 {value}/{target}</span>
        <span className="spacer" />
        <span className="mono" style={{ fontSize: '.68rem' }}>{percent}%</span>
      </div>
      <div className="meter"><i style={{ width: `${Math.max(2, percent)}%` }} /></div>
    </div>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
      {sub ? <span>{sub}</span> : null}
    </div>
  );
}

export default function ChildLearningPlan({ learner, grade = '', term = '', onGo }) {
  const toast = useToast();
  const subjects = (learner.subjects || [])
    .filter((item) => item.on !== false)
    .map((item) => item.label || item.key)
    .filter(Boolean);
  const subjectOptions = (subjects.length ? subjects : ['数学']).map((item) => ({ value: item, label: item }));
  const [subject, setSubject] = useState(subjects[0] || '数学');
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [practiceCount, setPracticeCount] = useState('5');
  const [weeks, setWeeks] = useState('1');
  const [discard, setDiscard] = useState(null);
  const [collab, setCollab] = useState(null);
  const [report, setReport] = useState(null);
  const [extraLoading, setExtraLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [taskBusy, setTaskBusy] = useState(false);
  const [showAllWeeks, setShowAllWeeks] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.agentPlans(learner.id, { subject, grade, term });
      setPlans(out.items || []);
    } catch (e) {
      toast(e.message);
      setPlans([]);
    } finally {
      setLoading(false);
    }
  }, [learner.id, subject, grade, term, toast]);

  useEffect(() => { load(); }, [load]);

  const plan = plans[0] || null;
  const steps = plan?.steps || [];
  const activeStep = useMemo(
    () => steps.find((step) => step.status === 'active') || null,
    [steps],
  );
  const currentStep = activeStep || steps.find((step) => step.status === 'pending') || null;
  const currentWeek = currentStep?.week || 1;
  const weeksList = useMemo(
    () => [...new Set(steps.map((step) => Number(step.week) || 1))],
    [steps],
  );
  const visibleWeeks = showAllWeeks || plan?.status === 'done'
    ? weeksList
    : weeksList.filter((week) => week === currentWeek);
  const doneSteps = steps.filter((step) => step.status === 'done').length;

  useEffect(() => {
    setShowAllWeeks(false);
  }, [plan?.id]);

  useEffect(() => {
    if (!plan?.id) {
      setCollab(null);
      setReport(null);
      return;
    }
    let alive = true;
    setExtraLoading(true);
    Promise.all([
      api.agentPlanCollaboration(plan.id),
      api.agentPlanDailyReport(learner.id),
    ]).then(([collaboration, daily]) => {
      if (!alive) return;
      setCollab(collaboration);
      setReport(daily);
    }).catch((e) => {
      if (alive) toast(e.message);
    }).finally(() => {
      if (alive) setExtraLoading(false);
    });
    return () => { alive = false; };
  }, [plan?.id, plan?.updatedAt, learner.id, toast]);

  async function run(fn, message) {
    setBusy(true);
    try {
      await fn();
      if (message) toast(message);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  function generate() {
    return run(
      () => api.agentPlanGenerate(learner.id, {
        subject, weeks: Number(weeks) || 1, grade, term,
      }),
      '已生成学习计划草案，请检查后批准',
    );
  }

  function approve() {
    return run(() => api.agentPlanApprove(plan.id), '计划已启动，第 1 个学习环节开始执行');
  }

  function pause() {
    return run(() => api.agentPlanPause(plan.id), '计划已暂停');
  }

  function resume() {
    return run(() => api.agentPlanResume(plan.id), '计划已继续');
  }

  function refreshProgress() {
    return run(() => api.agentPlanSync(plan.id), '进度已刷新');
  }

  function activate(step) {
    return run(() => api.agentPlanActivateStep(plan.id, step.id), `已切换到「${step.title}」`);
  }

  function toggleAutonomy() {
    const next = plan.autonomyLevel === 'scheduled' ? 'guided' : 'scheduled';
    return run(
      () => api.agentPlanSetAutonomy(plan.id, next),
      next === 'scheduled' ? '已开启自动排练习' : '已关闭自动排练习',
    );
  }

  function runSchedulerNow() {
    return run(() => api.agentSchedulerRun(), '自动排练习已检查');
  }

  async function openTaskPreview(task) {
    if (!plan?.id) return;
    setPreview({ task, questions: null, loading: true });
    try {
      const out = await api.agentPlanTaskQuestions(plan.id, task.id);
      setPreview({ ...out, loading: false });
    } catch (e) {
      toast(e.message);
      setPreview({ task, questions: null, loading: false, error: e.message });
    }
  }

  async function makePractice(step) {
    setBusy(true);
    try {
      const out = await api.agentPlanPractice(plan.id, step.id, {
        count: Number(practiceCount) || 5,
      });
      toast(`已生成 ${out.task.targetCount} 道题，请先预览再发给孩子`);
      await load();
      await openTaskPreview(out.task);
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function approveTask() {
    if (!preview?.task) return;
    setTaskBusy(true);
    try {
      await api.agentPlanApproveTask(plan.id, preview.task.id);
      toast('题目已发给孩儿，进入孩子端「练习」');
      setPreview(null);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setTaskBusy(false);
    }
  }

  async function discardTask() {
    if (!preview?.task) return;
    setTaskBusy(true);
    try {
      await api.agentPlanDiscardTask(plan.id, preview.task.id);
      toast('这批练习已放弃');
      setPreview(null);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setTaskBusy(false);
    }
  }

  async function discardPlan() {
    if (!discard) return;
    setBusy(true);
    try {
      await api.agentPlanDelete(discard.id);
      toast('计划草案已放弃');
      setDiscard(null);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  const planTone = PLAN_STATUS[plan?.status] || PLAN_STATUS.draft;
  const currentTask = currentStep?.tasks?.find((task) => task.status === 'draft')
    || currentStep?.tasks?.find((task) => task.status === 'assigned')
    || null;
  const semesterLabel = `${grade || plan?.grade || ''}${term || plan?.term || ''}`;

  function renderStepActions(step) {
    if (plan.status !== 'active') return null;
    if (step.status === 'pending' && !activeStep) {
      return (
        <button className="btn ghost mini" onClick={() => activate(step)} disabled={busy}>
          <IconPlay size={12} />设为当前
        </button>
      );
    }
    if (step.status !== 'active') return null;
    if (currentTask?.status === 'draft') return null;
    return (
      <div className="row" style={{ padding: 0, gap: 8, flexWrap: 'wrap' }}>
        <label className="f" style={{ margin: 0, width: 120 }}>
          <span>本次题量</span>
          <Select
            value={practiceCount}
            onChange={setPracticeCount}
            options={[3, 5, 8, 10].map((value) => ({ value: String(value), label: `${value} 题` }))}
            ariaLabel="本次题量"
          />
        </label>
        <button className="btn pri mini" onClick={() => makePractice(step)} disabled={busy}>
          <IconFlask size={13} />生成练习
        </button>
      </div>
    );
  }

  return (
    <>
      <PageHead icon={IconTarget} title="学习计划" desc="按学期和学科拆成每周 3 个学习环节；家长确认题目后，孩子才会在「练习」里看到。">
        {plan?.status === 'active' ? (
          <button className="btn ghost mini" onClick={refreshProgress} disabled={busy}>
            <IconRefresh size={13} />刷新进度
          </button>
        ) : null}
      </PageHead>

      <div className="chips" role="group" aria-label="学习计划学科" style={{ marginBottom: 10 }}>
        {subjectOptions.map((item) => (
          <button
            key={item.value}
            type="button"
            className={subject === item.value ? 'on' : ''}
            aria-pressed={subject === item.value}
            disabled={busy}
            onClick={() => setSubject(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <p className="hint" style={{ margin: '0 0 12px' }}>
        学习计划负责长期拆解和每日练习；作业是需要提交、批改的任务，不会自动变成作业。
        {onGo ? (
          <>
            {' '}
            <button type="button" className="linklike" onClick={() => onGo('homework')}>去作业页</button>
          </>
        ) : null}
      </p>

      {!plan || plan.status === 'done' ? (
        <div className="teacher-toolbar" style={{ marginBottom: 12 }}>
          <span className="muted">新计划跨度</span>
          <Select value={weeks} onChange={setWeeks} options={WEEK_OPTIONS} ariaLabel="计划跨度" />
          <span className="spacer" />
          {!plan ? (
            <button className="btn pri mini" onClick={generate} disabled={busy || loading}>
              <IconSparkles size={13} />{busy ? '生成中…' : '生成学习计划'}
            </button>
          ) : null}
        </div>
      ) : null}

      {loading ? <Loading /> : null}

      {!loading && !plan ? (
        <div className="card lp-empty">
          <div className="lp-empty-copy">
            <b>{semesterLabel || ''}{subject}还没有学习计划</b>
            <p>生成后会先得到一份草案：每周 3 个学习环节，分别是找回起点、变式练习、迁移复盘。家长批准前不会启动，也不会给孩子出题。</p>
            <p className="muted">每个环节都有一小组练习；题目生成后会先给家长预览，确认后才进入孩子端「练习」。</p>
          </div>
          <button className="btn pri" onClick={generate} disabled={busy || loading}>
            <IconSparkles size={15} />生成学习计划
          </button>
        </div>
      ) : null}

      {plan ? (
        <div className={`card lp-hero lp-${plan.status}`}>
          <div className="lp-hero-main">
            <div className="lp-eyebrow">
              <span className={`pill ${planTone.tone}`}>{planTone.label}</span>
              <span>{semesterLabel} · {plan.subject} · {plan.planType === 'long' ? `${plan.weeks} 周长计划` : '单周计划'}</span>
            </div>
            <h3>{readableGoal(plan.goal)}</h3>

            {plan.status === 'draft' ? (
              <div className="lp-focus">
                <span className="lp-focus-label">下一步</span>
                <b>检查计划，批准后开始</b>
                <p>批准后第 1 个学习环节会变成当前环节。之后每生成一批题，都会先给你预览。</p>
              </div>
            ) : null}

            {plan.status === 'active' && currentStep ? (
              <div className="lp-focus">
                <span className="lp-focus-label">现在要做 · 第 {currentStep.week || 1} 周</span>
                <b>{currentStep.title}</b>
                <p>{currentStep.action}</p>
                <div className="row" style={{ padding: 0, gap: 8, flexWrap: 'wrap' }}>
                  {currentTask ? (
                    <button className="btn pri mini" onClick={() => openTaskPreview(currentTask)} disabled={busy}>
                      <IconEye size={13} />
                      {currentTask.status === 'draft' ? '预览并确认题目' : '查看已发题目'}
                    </button>
                  ) : null}
                  {renderStepActions(currentStep)}
                  {currentTask?.status === 'draft' ? (
                    <span className="pill warn">题目待确认，孩子还看不到</span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {plan.status === 'paused' ? (
              <div className="lp-focus">
                <span className="lp-focus-label">已暂停</span>
                <b>{currentStep ? `停在：${currentStep.title}` : '计划已暂停'}</b>
                <p>继续后可以接着当前环节；已生成的练习仍会保留。</p>
                <button className="btn pri mini" onClick={resume} disabled={busy}>
                  <IconPlay size={13} />继续计划
                </button>
              </div>
            ) : null}

            {plan.status === 'done' ? (
              <div className="lp-focus">
                <span className="lp-focus-label">本轮完成</span>
                <b>所有学习环节都已完成</b>
                <p>掌握度和错因已经回流到学习画像，可以生成下一轮计划。</p>
              </div>
            ) : null}
          </div>

          <div className="lp-hero-side">
            <div className="lp-side-row">
              <span className="muted">计划进度</span>
              <b>{doneSteps}/{steps.length} 个环节</b>
            </div>
            <div className="meter"><i style={{ width: `${steps.length ? Math.max(2, (doneSteps / steps.length) * 100) : 2}%` }} /></div>
            <div className="lp-side-row">
              <span className="muted">当前周</span>
              <b>第 {currentWeek} / {plan.weeks || 1} 周</b>
            </div>
            <div className="lp-side-row">
              <span className="muted">自动排练习</span>
              <b>{plan.autonomyLevel === 'scheduled' ? '已开启' : '未开启'}</b>
            </div>
            <div className="lp-side-actions">
              {plan.status === 'draft' ? (
                <>
                  <button className="btn pri mini" onClick={approve} disabled={busy}>
                    <IconCheckCircle size={13} />批准并启动
                  </button>
                  <button className="btn ghost mini" onClick={() => setDiscard(plan)} disabled={busy}>
                    <IconTrash size={13} />放弃草案
                  </button>
                </>
              ) : null}
              {plan.status === 'active' ? (
                <>
                  <button className="btn ghost mini" onClick={pause} disabled={busy}>
                    <IconStop size={13} />暂停计划
                  </button>
                  <button className="btn ghost mini" onClick={toggleAutonomy} disabled={busy}>
                    {plan.autonomyLevel === 'scheduled' ? '关闭自动排练习' : '开启自动排练习'}
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {report ? (
        <div className="overview-strip lp-report" style={{ marginBottom: 12 }}>
          <Stat label="今日答题" value={`${report.practice.answered} 题`}
            sub={`正确率 ${Math.round((report.practice.accuracy || 0) * 100)}%`} />
          <Stat label="今日练习任务" value={`${report.tasks.completed}/${report.tasks.total}`}
            sub={`${report.tasks.completedQuestions}/${report.tasks.questions} 题完成`} />
          <Stat label="自动排练习" value={`${report.auto.batches} 批`}
            sub={`${report.auto.questions} 题`} />
          <Stat label="本周累计" value={`${report.week.answered} 题`}
            sub={`完成环节 ${report.week.stepsCompleted} 个`} />
        </div>
      ) : null}

      {plan && steps.length ? (
        <div className="lp-roadmap-head">
          <div>
            <b>学习路线</b>
            <span className="muted">按顺序完成；当前环节完成后才会进入下一个</span>
          </div>
          <div className="row" style={{ padding: 0 }}>
            {plan.autonomyLevel === 'scheduled' ? (
              <button className="btn ghost mini" onClick={runSchedulerNow} disabled={busy}>
                <IconRefresh size={12} />立即检查自动排练习
              </button>
            ) : null}
            {weeksList.length > 1 ? (
              <button className="btn ghost mini" onClick={() => setShowAllWeeks((value) => !value)}>
                {showAllWeeks ? '只看当前周' : `展开全部 ${weeksList.length} 周`}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {plan && steps.length ? visibleWeeks.map((week) => (
        <div className="lp-week" key={week}>
          <div className="lp-week-head">
            <b>第 {week} 周</b>
            <span className="muted">{steps.filter((step) => (step.week || 1) === week).length} 个学习环节</span>
          </div>
          {steps.filter((step) => (step.week || 1) === week).map((step) => {
            const stepTone = STEP_STATUS[step.status] || STEP_STATUS.pending;
            const isActive = step.status === 'active';
            return (
              <div className={`card lp-step${isActive ? ' is-active' : ''}${step.status === 'done' ? ' is-done' : ''}`} key={step.id}>
                <div className="lp-step-head">
                  <span className="pill pen">{step.seq}</span>
                  <div className="lp-step-title">
                    <b>{step.title}</b>
                    <span className="muted">重点：{step.focusSkill || '—'}</span>
                  </div>
                  <span className={`pill ${stepTone.tone}`}>{stepTone.label}</span>
                </div>
                {isActive ? (
                  <>
                    <p className="lp-step-action">{step.action}</p>
                    <p className="muted" style={{ margin: '0 0 10px', fontSize: '.7rem' }}>
                      完成标准：{step.successCriteria}
                    </p>
                    <ProgressBar value={step.practiceCompleted} target={step.practiceTarget} />
                    <div style={{ marginTop: 10 }}>
                      {renderStepActions(step)}
                    </div>
                  </>
                ) : (
                  <div className="lp-step-progress">
                    <ProgressBar value={step.practiceCompleted} target={step.practiceTarget} />
                  </div>
                )}

                {step.tasks?.length ? (
                  <div className="lp-task-list">
                    {step.tasks.map((task) => {
                      const taskTone = TASK_STATUS[task.status] || TASK_STATUS.assigned;
                      return (
                        <div className="lp-task-row" key={task.id}>
                          <span className={`pill ${taskTone.tone}`}>{taskTone.label}</span>
                          <span className="grow muted" style={{ fontSize: '.68rem' }}>
                            {task.targetCount} 题 · 已做 {task.completedCount} 题 · {fmt(task.createdAt)}
                          </span>
                          <button className="btn ghost mini" onClick={() => openTaskPreview(task)} disabled={busy}>
                            <IconEye size={12} />查看题目
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )) : null}

      {collab ? (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="card-head" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
            <div>
              <h3>多 Agent 协作</h3>
              <div className="muted" style={{ fontSize: '.68rem', marginTop: 3 }}>
                规划师 {collab.definitions?.planner?.name || '—'}
                {' · '}学科老师 {collab.definitions?.teacher?.name || '—'}
                {' · '}教研员 {collab.definitions?.reviewer?.name || '—'}
              </div>
            </div>
            <span className={`pill ${collab.review?.ok ? 'ok' : 'warn'}`}>
              {collab.review?.ok ? '教研检查通过' : '教研有提醒'}
            </span>
          </div>
          {collab.messages?.map((message) => (
            <div key={message.id} className="lp-collab-row">
              <div className="row" style={{ padding: 0, marginBottom: 3 }}>
                <span className={`pill ${ROLE_TONES[message.role] || ''}`}>
                  {ROLE_LABELS[message.role] || message.role}
                </span>
                <span className="muted" style={{ fontSize: '.64rem' }}>{fmt(message.createdAt)}</span>
              </div>
              <div style={{ fontSize: '.78rem', lineHeight: 1.7 }}>{message.content}</div>
            </div>
          ))}
          {extraLoading ? <p className="hint">协作记录刷新中…</p> : null}
        </div>
      ) : null}

      {preview ? (
        <Modal
          title={preview.task?.status === 'draft' ? '预览题目，确认后发给孩子' : '练习题目'}
          onClose={() => { if (!taskBusy) setPreview(null); }}
          wide
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" onClick={() => setPreview(null)} disabled={taskBusy}>关闭</button>
              {preview.task?.status === 'draft' ? (
                <>
                  <button className="btn ghost mini" onClick={discardTask} disabled={taskBusy}>
                    {taskBusy ? '处理中…' : '放弃这批'}
                  </button>
                  <button className="btn pri mini" onClick={approveTask} disabled={taskBusy || preview.loading}>
                    {taskBusy ? '处理中…' : '确认发给孩子'}
                  </button>
                </>
              ) : null}
            </div>
          )}
        >
          {preview.loading ? <Loading text="正在读取题目…" /> : null}
          {preview.error ? <p className="hint">{preview.error}</p> : null}
          {!preview.loading && !preview.error && !preview.questions?.length ? (
            <p className="hint">这批题目还没有内容。</p>
          ) : null}
          {preview.questions?.map((question, index) => (
            <div className="lp-question" key={question.id}>
              <div className="lp-question-head">
                <b>{index + 1}. {question.stem}</b>
                <span className="muted">{question.tag || question.subject}</span>
              </div>
              {question.options.map((option, optionIndex) => (
                <div
                  key={optionIndex}
                  className={`opt lp-option${optionIndex === question.answerIdx ? ' ok' : ''}`}
                >
                  <span className="opt-key">{String.fromCharCode(65 + optionIndex)}</span>
                  <span>{option}</span>
                  {optionIndex === question.answerIdx ? <span className="pill ok">正确答案</span> : null}
                </div>
              ))}
              <p className="hint" style={{ margin: '4px 0 0' }}>
                解析：{question.explanation || '暂无解析'}
              </p>
            </div>
          ))}
        </Modal>
      ) : null}

      {discard ? (
        <ConfirmDialog
          title="放弃计划草案"
          message={`确定放弃「${readableGoal(discard.goal)}」？草案里的学习环节会一并删除。`}
          confirmText="放弃"
          danger
          busy={busy}
          onCancel={() => setDiscard(null)}
          onConfirm={discardPlan}
        />
      ) : null}
    </>
  );
}
