import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, ErrBox, Loading, Modal, Select, useToast } from '../components.jsx';
import {
  IconCheck, IconCheckCircle, IconChevronDown, IconEye, IconFlask, IconInfo, IconPlay,
  IconRefresh, IconSparkles, IconStop, IconTarget, IconTrash,
} from '../icons.jsx';
import './learningPlan.css';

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
  draft: { label: '待确认', tone: 'warn' },
  assigned: { label: '已发给孩子', tone: 'ok' },
  completed: { label: '已完成', tone: 'pen' },
};

const WEEK_OPTIONS = [
  { value: '1', label: '1 周', steps: 3 },
  { value: '2', label: '2 周', steps: 6 },
  { value: '4', label: '4 周', steps: 12 },
  { value: '8', label: '8 周', steps: 24 },
];

const SETUP_STEPS = [
  { title: '找回起点', body: '讲清一个薄弱点，做 3 道基础题。' },
  { title: '变式练习', body: '围绕同一方法做 5 道变式题，错题说出错因。' },
  { title: '迁移复盘', body: '用 4 道综合题检验，让孩子讲出完整步骤。' },
];

const FLOW_STEPS = [
  { key: 'approve', label: '批准计划' },
  { key: 'generate', label: '生成题目' },
  { key: 'confirm', label: '你确认' },
  { key: 'practice', label: '孩子完成' },
];

const HELP_STEPS = [
  { title: '生成草案', body: '选学科和跨度，AI 按学习画像里的薄弱点排每周 3 个环节：找回起点、变式练习、迁移复盘。' },
  { title: '批准启动', body: '草案先给你看。批准后第 1 个环节开始，计划不会自动发题给孩子。' },
  { title: '确认题目', body: '每个环节的目标是 3 到 5 道题；你预览答案和解析，确认后题目才进入孩子的「每日练习」。' },
  { title: '孩子完成', body: '孩子答完一整批，环节自动完成并进入下一个；全部环节完成，计划结束。' },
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
  if (!value) return '暂无';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
};

const fmtDate = (value) => {
  if (!value) return '暂无';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString();
};

const readableGoal = (goal) => String(goal || '')
  .replace(/学习环节/g, '环节')
  .replace(/(\d+)\s*步/g, '$1 个环节');

function countOptionsFor(max) {
  const values = [3, 5, 8, 10].filter((value) => value <= max);
  if (max > 0 && !values.includes(max)) values.push(max);
  return values.sort((a, b) => a - b).map((value) => ({ value: String(value), label: `${value} 题` }));
}

function StepProgress({ step, task = null, compact = false }) {
  const target = Math.max(1, Number(step.practiceTarget) || 0);
  const value = Math.min(Number(step.practiceCompleted) || 0, target);
  const isDone = step.status === 'done';
  if (task) {
    const batchTarget = Math.max(1, Number(task.targetCount) || 0);
    const batchDone = Math.min(Number(task.completedCount) || 0, batchTarget);
    const batchPercent = Math.round((batchDone / batchTarget) * 100);
    return (
      <div className={`lp-progress${compact ? ' compact' : ''}`}>
        <div className="lp-progress-meta">
          <span>本批 <b>{batchDone}</b> / {batchTarget} 题</span>
          <span>{task.status === 'draft' ? '待你确认' : task.status === 'completed' ? '本批已完成' : '孩子作答中'}</span>
        </div>
        <div className="meter"><i style={{ width: `${Math.max(2, batchPercent)}%` }} /></div>
        <div className="lp-progress-sub">整批完成后计入本环节 · 已计入 {value} / {target} 题</div>
      </div>
    );
  }
  if (compact) {
    if (isDone) return <div className="lp-step-done">已完成 {value} / {target} 题</div>;
    if (step.status === 'pending' && value === 0) return <div className="lp-step-target">目标 {target} 题</div>;
  }
  const percent = Math.round((value / target) * 100);
  return (
    <div className={`lp-progress${compact ? ' compact' : ''}`}>
      <div className="lp-progress-meta">
        <span>本环节 <b>{value}</b> / {target} 题</span>
        <span>{isDone ? '已达标' : step.status === 'pending' ? `目标 ${target} 题` : `还差 ${target - value} 题`}</span>
      </div>
      <div className="meter"><i className={isDone ? 'ok' : ''} style={{ width: `${Math.max(2, percent)}%` }} /></div>
    </div>
  );
}

function FlowSteps({ stage, done = false, skipConfirm = false }) {
  return (
    <ol className="lp-flow" aria-label="学习计划流程">
      {FLOW_STEPS.map((item, index) => {
        const skipped = !done && skipConfirm && index === 2;
        const state = skipped ? 'skipped' : done ? 'done' : index < stage ? 'done' : index === stage ? 'current' : 'todo';
        return (
          <li className={`lp-flow-item ${state}`} key={item.key}>
            <span className="lp-flow-dot">
              {state === 'done' ? <IconCheck size={12} strokeWidth={2.6} /> : skipped ? '-' : index + 1}
            </span>
            <span className="lp-flow-label">{skipped ? '未确认' : item.label}</span>
          </li>
        );
      })}
    </ol>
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
  const [loadError, setLoadError] = useState('');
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
  const [showCollab, setShowCollab] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setPlans([]);
    }
    setLoadError('');
    try {
      const out = await api.agentPlans(learner.id, { subject, grade, term });
      setPlans(out.items || []);
    } catch (e) {
      setPlans([]);
      setLoadError(e.message || '学习计划读取失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [learner.id, subject, grade, term]);

  useEffect(() => { load(); }, [load]);

  // 从孩子端回到这个标签页时静默拉一次，家长不用再找“刷新”按钮。
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible') {
        load({ silent: true });
        setRefreshTick((value) => value + 1);
      }
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => { setShowAllWeeks(false); }, [plans[0]?.id]);

  useEffect(() => {
    const planId = plans[0]?.id;
    if (!planId) {
      setCollab(null);
      setReport(null);
      return undefined;
    }
    let alive = true;
    setExtraLoading(true);
    Promise.all([
      api.agentPlanCollaboration(planId),
      api.agentPlanDailyReport(learner.id),
    ]).then(([collaboration, daily]) => {
      if (!alive) return;
      setCollab(collaboration);
      setReport(daily);
    }).catch(() => {
      if (alive) {
        setCollab(null);
        setReport(null);
      }
    }).finally(() => {
      if (alive) setExtraLoading(false);
    });
    return () => { alive = false; };
  }, [plans[0]?.id, plans[0]?.updatedAt, learner.id, refreshTick]);

  const plan = plans[0] || null;
  const steps = plan?.steps || [];
  const activeStep = useMemo(
    () => steps.find((step) => step.status === 'active') || null,
    [steps],
  );
  const nextStep = useMemo(
    () => steps.find((step) => step.status === 'pending') || null,
    [steps],
  );
  const currentStep = activeStep || nextStep;
  const currentWeek = currentStep?.week || 1;
  const weeksList = useMemo(
    () => [...new Set(steps.map((step) => Number(step.week) || 1))],
    [steps],
  );
  const doneSteps = steps.filter((step) => step.status === 'done').length;
  const draftTask = activeStep?.tasks?.find((task) => task.status === 'draft') || null;
  const assignedTask = activeStep?.tasks?.find((task) => task.status === 'assigned') || null;
  const practiceTarget = Number(activeStep?.practiceTarget) || 0;
  const practiceCap = practiceTarget > 0 ? practiceTarget * 2 : 0;
  const practiceRemaining = activeStep ? Math.max(0, practiceCap - (Number(activeStep.practiceGenerated) || 0)) : 0;
  const countOptions = countOptionsFor(practiceRemaining);
  const effectiveCount = countOptions.some((option) => option.value === practiceCount)
    ? practiceCount
    : (countOptions[countOptions.length - 1]?.value || '5');
  const visibleWeeks = showAllWeeks || plan?.status === 'done'
    ? weeksList
    : weeksList.filter((week) => week === currentWeek);
  const flowStage = !plan
    ? 0
    : plan.status === 'draft'
      ? 0
      : plan.status === 'done'
        ? FLOW_STEPS.length
        : draftTask
          ? 2
          : assignedTask
            ? 3
            : 1;
  const planTone = PLAN_STATUS[plan?.status] || PLAN_STATUS.draft;
  const semesterLabel = `${grade || plan?.grade || ''}${term || plan?.term || ''}`;
  const planSource = plan?.sourceDirectiveGoal
    ? `教育专家目标：${plan.sourceDirectiveGoal}`
    : '学习画像中的薄弱点';
  const todayAnswered = Number(report?.practice?.answered) || 0;
  const todayAccuracy = todayAnswered ? Math.round((Number(report.practice.accuracy) || 0) * 100) : null;
  const previewTask = preview?.task || null;
  const previewTaskTone = previewTask ? (TASK_STATUS[previewTask.status] || TASK_STATUS.assigned) : null;

  async function run(fn, message) {
    setBusy(true);
    try {
      await fn();
      if (message) toast(message);
      await load({ silent: true });
      setRefreshTick((value) => value + 1);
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
      '已生成计划草案，检查后批准启动',
    );
  }

  function approve() {
    return run(() => api.agentPlanApprove(plan.id), '计划已启动，当前环节开始');
  }

  function pause() {
    return run(() => api.agentPlanPause(plan.id), '计划已暂停');
  }

  function resume() {
    return run(() => api.agentPlanResume(plan.id), '计划已继续');
  }

  function refreshProgress() {
    return run(() => api.agentPlanSync(plan.id), '进度已同步');
  }

  function activate(step) {
    return run(() => api.agentPlanActivateStep(plan.id, step.id), `已切换到「${step.title}」`);
  }

  function toggleAutonomy() {
    const next = plan.autonomyLevel === 'scheduled' ? 'guided' : 'scheduled';
    return run(
      () => api.agentPlanSetAutonomy(plan.id, next),
      next === 'scheduled'
        ? '已开启自动排练习，自动生成的题目会直接进入孩子练习'
        : '已关闭自动排练习，恢复逐批确认',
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

  async function makePractice(step, count = effectiveCount) {
    setBusy(true);
    try {
      const out = await api.agentPlanPractice(plan.id, step.id, {
        count: Number(count) || 5,
      });
      toast(`已生成 ${out.task.targetCount} 道题，请先预览再发给孩子`);
      await load({ silent: true });
      setRefreshTick((value) => value + 1);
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
      toast('题目已发给孩子，进入「每日练习」');
      setPreview(null);
      await load({ silent: true });
      setRefreshTick((value) => value + 1);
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
      await load({ silent: true });
      setRefreshTick((value) => value + 1);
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
      await load({ silent: true });
      setRefreshTick((value) => value + 1);
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  function renderSetup() {
    const weekOption = WEEK_OPTIONS.find((option) => option.value === weeks) || WEEK_OPTIONS[0];
    return (
      <section className="card lp-setup">
        <div className="lp-setup-copy">
          <h3>{semesterLabel}还没有{subject}学习计划</h3>
          <p>AI 会按学习画像里的薄弱点，把 {subject} 排成每周 3 个环节的练习。</p>
          <ol className="lp-setup-steps">
            {SETUP_STEPS.map((item, index) => (
              <li className="lp-setup-step" key={item.title}>
                <span className="lp-setup-step-no">{index + 1}</span>
                <div>
                  <b>{item.title}</b>
                  <span>{item.body}</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="hint">生成的是草案，批准后才启动；每批题目先给你预览，确认后孩子才会看到。</p>
          {onGo ? (
            <div className="lp-setup-links">
              <span className="muted">学期计划定目标；这里安排每周练习；备课件准备讲解。</span>
              <button type="button" className="linklike" onClick={() => onGo('semester')}>去学期计划</button>
              <button type="button" className="linklike" onClick={() => onGo('planning')}>去备课</button>
            </div>
          ) : null}
        </div>
        <aside className="lp-setup-side">
          <span className="lp-setup-label">计划跨度</span>
          <div className="chips" role="group" aria-label="计划跨度">
            {WEEK_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={weeks === option.value ? 'on' : ''}
                aria-pressed={weeks === option.value}
                disabled={busy}
                onClick={() => setWeeks(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="lp-setup-summary">共 <b>{weekOption.steps}</b> 个环节</div>
          <button className="btn pri" type="button" onClick={generate} disabled={busy}>
            <IconSparkles size={15} />{busy ? '生成中…' : '生成计划草案'}
          </button>
          <p className="lp-setup-note">批准前不会给孩子出题。</p>
        </aside>
      </section>
    );
  }

  function renderPrimaryAction() {
    if (plan.status === 'draft') {
      return (
        <div className="lp-action">
          <div className="lp-action-copy">
            <b>检查后批准启动</b>
            <span>批准后第 1 个环节开始；题目仍要你确认，孩子才会看到。</span>
          </div>
          <button className="btn pri" type="button" onClick={approve} disabled={busy}>
            <IconCheckCircle size={15} />批准并启动
          </button>
          <button className="btn ghost danger" type="button" onClick={() => setDiscard(plan)} disabled={busy}>
            <IconTrash size={15} />放弃草案
          </button>
        </div>
      );
    }
    if (plan.status === 'paused') {
      return (
        <div className="lp-action">
          <div className="lp-action-copy">
            <b>继续后从当前环节接着走</b>
            <span>已生成的练习会保留，孩子仍可完成已发的题目。</span>
          </div>
          <button className="btn pri" type="button" onClick={resume} disabled={busy}>
            <IconPlay size={15} />继续计划
          </button>
        </div>
      );
    }
    if (plan.status === 'done') {
      return (
        <div className="lp-action">
          <div className="lp-action-copy">
            <b>生成下一轮计划</b>
            <span>按最新的薄弱点重新排；生成的是草案，批准后才启动。</span>
          </div>
          <div className="chips lp-inline-weeks" role="group" aria-label="下一轮计划跨度">
            {WEEK_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={weeks === option.value ? 'on' : ''}
                aria-pressed={weeks === option.value}
                disabled={busy}
                onClick={() => setWeeks(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <button className="btn pri" type="button" onClick={generate} disabled={busy}>
            <IconSparkles size={15} />{busy ? '生成中…' : '生成草案'}
          </button>
        </div>
      );
    }
    if (!activeStep) {
      return (
        <div className="lp-action">
          <div className="lp-action-copy">
            <b>没有进行中的环节</b>
            <span>{nextStep ? `可以从「${nextStep.title}」开始。` : '先同步一下进度，看看是否还有未完成的练习。'}</span>
          </div>
          {nextStep ? (
            <button className="btn pri" type="button" onClick={() => activate(nextStep)} disabled={busy}>
              <IconPlay size={15} />开始这个环节
            </button>
          ) : null}
          <button className={`btn ${nextStep ? 'ghost' : 'pri'}`} type="button" onClick={refreshProgress} disabled={busy}>
            <IconRefresh size={15} />同步进度
          </button>
        </div>
      );
    }
    if (draftTask) {
      return (
        <div className="lp-action">
          <div className="lp-action-copy">
            <b>有 {draftTask.targetCount} 道题等你确认</b>
            <span>孩子还看不到。确认后进入「每日练习」，也可以在预览里放弃这批。</span>
          </div>
          <button className="btn pri" type="button" onClick={() => openTaskPreview(draftTask)} disabled={busy}>
            <IconEye size={15} />预览并确认
          </button>
        </div>
      );
    }
    if (assignedTask) {
      return (
        <div className="lp-action">
          <div className="lp-action-copy">
            <b>已发给孩子，等孩子完成</b>
            <span>已完成 {assignedTask.completedCount}/{assignedTask.targetCount} 题。整批完成后，这个环节自动结束。</span>
          </div>
          <button className="btn ghost" type="button" onClick={() => openTaskPreview(assignedTask)} disabled={busy}>
            <IconEye size={15} />查看已发题目
          </button>
        </div>
      );
    }
    return (
      <div className="lp-action">
        <div className="lp-action-copy">
          <b>{practiceRemaining > 0 ? '生成这一环节的练习' : '本环节练习量已用完'}</b>
          <span>
            {practiceRemaining > 0
              ? `本环节还可生成 ${practiceRemaining} 题；生成后先给你预览，确认后才发给孩子。`
              : '等孩子完成已发的题目，或同步进度后进入下一个环节。'}
          </span>
        </div>
        {practiceRemaining > 0 ? (
          <>
            <label className="lp-count">
              <span>题量</span>
              <Select
                value={effectiveCount}
                onChange={setPracticeCount}
                options={countOptions}
                ariaLabel="本次题量"
              />
            </label>
            <button className="btn pri" type="button" onClick={() => makePractice(activeStep)} disabled={busy}>
              <IconFlask size={15} />{busy ? '生成中…' : '生成练习'}
            </button>
          </>
        ) : (
          <button className="btn ghost" type="button" onClick={refreshProgress} disabled={busy}>
            <IconRefresh size={15} />同步进度
          </button>
        )}
      </div>
    );
  }

  function renderFocusBody() {
    if (plan.status === 'draft') {
      return (
        <>
          <h3>{readableGoal(plan.goal)}</h3>
          <FlowSteps stage={0} />
          <p className="lp-focus-desc">先看一遍下面的每周安排，确认没问题再批准。</p>
          {renderPrimaryAction()}
        </>
      );
    }
    if (plan.status === 'done') {
      return (
        <>
          <h3>本轮计划已完成</h3>
          <FlowSteps stage={FLOW_STEPS.length} done />
          <p className="lp-focus-desc">
            共完成 {steps.length} 个环节{plan.completedAt ? `，最后一个环节在 ${fmtDate(plan.completedAt)} 完成` : ''}。
          </p>
          {renderPrimaryAction()}
        </>
      );
    }
    if (!currentStep) {
      return (
        <>
          <h3>没有进行中的环节</h3>
          <p className="lp-focus-desc">先同步一下进度，或重新生成一份计划。</p>
          {renderPrimaryAction()}
        </>
      );
    }
    const isPaused = plan.status === 'paused';
    return (
      <>
        <div className="lp-step-label">{isPaused ? '暂停在' : '当前环节'} · 第 {currentStep.week} 周</div>
        <h3>{currentStep.title}</h3>
        <FlowSteps
          stage={flowStage}
          skipConfirm={Boolean(assignedTask && assignedTask.source === 'scheduler')}
        />
        {renderPrimaryAction()}
        <div className="lp-focus-details">
          <div className="lp-detail">
            <span>本环节做什么</span>
            <p>{currentStep.action}</p>
          </div>
          <div className="lp-detail">
            <span>完成标准</span>
            <p>{currentStep.successCriteria}</p>
          </div>
        </div>
        <StepProgress step={currentStep} task={draftTask || assignedTask} />
        {plan.autonomyLevel === 'scheduled' ? (
          <p className="lp-auto-note">
            <IconRefresh size={12} />自动排练习已开启：系统会在额度内自动出题，自动生成的批次不经过预览，直接进入孩子的练习。
          </p>
        ) : null}
      </>
    );
  }

  function renderFocusStats() {
    if (plan.status === 'draft') {
      return (
        <div className="lp-focus-facts-wrap">
          <div className="lp-focus-facts">
            <span><em>跨度</em><b>{plan.weeks} 周</b></span>
            <span><em>环节</em><b>{steps.length} 个</b></span>
            <span><em>每环节</em><b>3 到 5 题</b></span>
            <span><em>学科老师</em><b>{plan.teacherName || '暂无'}</b></span>
          </div>
          <p className="lp-plan-source" title={planSource}>依据：{planSource}</p>
        </div>
      );
    }
    if (plan.status === 'done') {
      return (
        <div className="lp-focus-facts-wrap">
          <div className="lp-focus-facts">
            <span><em>完成环节</em><b>{doneSteps}/{steps.length}</b></span>
            <span><em>完成时间</em><b>{fmtDate(plan.completedAt)}</b></span>
            <span><em>本周答题</em><b>{report ? `${report.week.answered} 题` : '暂无'}</b></span>
          </div>
        </div>
      );
    }
    return (
      <div className="lp-focus-facts-wrap">
        <div className="lp-focus-facts">
          <span><em>环节</em><b>{doneSteps}/{steps.length}</b></span>
          <span><em>今日答题</em><b>{report ? `${todayAnswered} 题` : '暂无'}</b></span>
          <span><em>正确率</em><b>{todayAccuracy == null ? '暂无' : `${todayAccuracy}%`}</b></span>
          {plan.status === 'active' ? (
            <button className="btn ghost mini lp-focus-pause" type="button" onClick={pause} disabled={busy}>
              <IconStop size={13} />暂停
            </button>
          ) : null}
        </div>
        <div className="meter lp-focus-meter">
          <i style={{ width: `${steps.length ? Math.max(2, Math.round((doneSteps / steps.length) * 100)) : 2}%` }} />
        </div>
      </div>
    );
  }

  function renderTaskHistory(step) {
    const tasks = step.tasks || [];
    return (
      <details className="lp-history">
        <summary>练习记录 · {tasks.length} 批</summary>
        <div className="lp-history-body">
          {tasks.map((task) => {
            const taskTone = TASK_STATUS[task.status] || TASK_STATUS.assigned;
            return (
              <div className="lp-task-row" key={task.id}>
                <span className={`pill ${taskTone.tone}`}>{taskTone.label}</span>
                <span className="lp-task-meta">
                  {task.source === 'scheduler' ? '自动生成，' : ''}{task.targetCount} 题，已完成 {task.completedCount} 题（{fmt(task.createdAt)}）
                </span>
                <button className="btn ghost mini" type="button" onClick={() => openTaskPreview(task)} disabled={busy}>
                  <IconEye size={12} />查看题目
                </button>
              </div>
            );
          })}
        </div>
      </details>
    );
  }

  function renderStep(step) {
    const tone = STEP_STATUS[step.status] || STEP_STATUS.pending;
    const isActive = step.status === 'active';
    const isDone = step.status === 'done';
    const isReview = plan.status === 'draft';
    const stepTasks = step.tasks || [];
    const canAddPractice = plan.status === 'active' && isActive && !draftTask && practiceRemaining >= 3 && Boolean(assignedTask);
    return (
      <li className={`lp-step${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`} key={step.id}>
        <span className={`lp-step-no${isActive ? ' active' : ''}${isDone ? ' done' : ''}`}>
          {isDone ? <IconCheck size={13} strokeWidth={2.6} /> : step.seq}
        </span>
        <div className="lp-step-main">
          <div className="lp-step-head">
            <div className="lp-step-title">
              <b>{step.title}</b>
              <span>重点：{step.focusSkill || '暂无'}</span>
            </div>
            <span className={`pill ${tone.tone}`}>{tone.label}</span>
          </div>
          {isReview ? (
            <div className="lp-step-body">
              <div className="lp-step-detail-grid">
                <div className="lp-detail">
                  <span>本环节做什么</span>
                  <p>{step.action}</p>
                </div>
                <div className="lp-detail">
                  <span>完成标准</span>
                  <p>{step.successCriteria}</p>
                </div>
              </div>
              <span className="lp-step-target">本环节 {step.practiceTarget} 题</span>
              {stepTasks.length ? renderTaskHistory(step) : null}
            </div>
          ) : (
            <div className="lp-step-compact">
              {isActive ? (
                <span className="lp-step-active-line">
                  {draftTask
                    ? `本批 ${draftTask.completedCount}/${draftTask.targetCount} 题，待你确认`
                    : assignedTask
                      ? `本批 ${assignedTask.completedCount}/${assignedTask.targetCount} 题，孩子作答中`
                      : `本环节 ${step.practiceCompleted} / ${step.practiceTarget} 题`}
                </span>
              ) : (
                <StepProgress step={step} compact />
              )}
              {stepTasks.length ? renderTaskHistory(step) : null}
              {canAddPractice ? (
                <div className="lp-more-practice">
                  <span>还想多练一批？</span>
                  <Select
                    value={effectiveCount}
                    onChange={setPracticeCount}
                    options={countOptions}
                    ariaLabel="再生成题量"
                  />
                  <button className="btn ghost mini" type="button" onClick={() => makePractice(step, Number(effectiveCount))} disabled={busy}>
                    再生成
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </li>
    );
  }

  function renderRoadmap() {
    if (!steps.length) return null;
    const hint = plan.status === 'draft'
      ? '批准前可以先看一遍每周安排'
      : plan.status === 'done'
        ? '本轮所有环节都已完成'
        : '按顺序完成；当前环节完成后自动进入下一个';
    return (
      <section className="card lp-roadmap-card">
        <header className="lp-roadmap-head">
          <div className="lp-roadmap-copy">
            <h3>学习路线</h3>
            <p>{hint}</p>
          </div>
          <div className="lp-roadmap-actions">
            <span className="lp-roadmap-progress">{doneSteps}/{steps.length} 完成</span>
            {plan.status === 'active' ? (
              <button className="btn ghost mini" type="button" onClick={refreshProgress} disabled={busy}>
                <IconRefresh size={12} />同步进度
              </button>
            ) : null}
            {plan.status !== 'done' && weeksList.length > 1 ? (
              <button className="btn ghost mini" type="button" onClick={() => setShowAllWeeks((value) => !value)}>
                {showAllWeeks ? '只看当前周' : `展开全部 ${weeksList.length} 周`}
              </button>
            ) : null}
          </div>
        </header>
        {visibleWeeks.map((week) => {
          const weekSteps = steps.filter((step) => (Number(step.week) || 1) === week);
          const weekDone = weekSteps.filter((step) => step.status === 'done').length;
          return (
            <div className="lp-week" key={week}>
              <div className="lp-week-head">
                <b>第 {week} 周</b>
                <span>{weekSteps.length} 个环节</span>
                <span className="spacer" />
                <span className="muted">{weekDone}/{weekSteps.length} 完成</span>
              </div>
              <ol className="lp-step-list">
                {weekSteps.map((step) => renderStep(step))}
              </ol>
            </div>
          );
        })}
      </section>
    );
  }

  function renderAutoSettings() {
    if (!plan || !['active', 'paused'].includes(plan.status)) return null;
    const scheduled = plan.autonomyLevel === 'scheduled';
    return (
      <section className="card lp-settings">
        <div className="lp-settings-head">
          <div>
            <h3>自动排练习</h3>
            <p className="hint">开启后，系统按额度自动出题，直接进入孩子的「每日练习」，不再逐批等你确认。</p>
          </div>
          <button
            className={`btn mini ${scheduled ? 'ghost' : 'pri'}`}
            type="button"
            onClick={toggleAutonomy}
            disabled={busy}
          >
            {scheduled ? '关闭自动排练习' : '开启自动排练习'}
          </button>
        </div>
        <div className="lp-settings-meta">
          <span>按孩子：每天最多 2 批、12 题</span>
          <span>每周最多 10 批、60 题</span>
          {report?.auto ? <span>本周已自动生成 {report.auto.batches} 批、{report.auto.questions} 题</span> : null}
        </div>
        <div className="lp-settings-foot">
          <span className={`pill ${scheduled ? 'ok' : ''}`}>{scheduled ? '已开启' : '未开启'}</span>
          {scheduled ? (
            plan.status === 'active' ? (
              <>
                <button className="linklike" type="button" onClick={runSchedulerNow} disabled={busy}>立即检查一次</button>
                <span className="muted">系统每 30 分钟自动检查</span>
              </>
            ) : (
              <span className="muted">计划继续后才会自动出题</span>
            )
          ) : (
            <span className="muted">关闭时，练习由你在当前环节手动生成，并逐批预览确认。</span>
          )}
        </div>
      </section>
    );
  }

  function renderCollab() {
    if (!collab?.messages?.length) return null;
    return (
      <section className="card lp-collab">
        <button
          type="button"
          className="lp-collab-toggle"
          onClick={() => setShowCollab((value) => !value)}
          aria-expanded={showCollab}
        >
          <span className="lp-collab-copy">
            <b>协作记录</b>
            <span>规划师、学科老师、教研员对这个计划的讨论</span>
          </span>
          <span className="pill">{collab.messages.length} 条</span>
          <IconChevronDown size={16} className={`lp-chevron${showCollab ? ' open' : ''}`} />
        </button>
        {showCollab ? (
          <div className="lp-collab-body">
            <div className="lp-collab-defs">
              <span>规划师 {collab.definitions?.planner?.name || '暂无'}</span>
              <span>学科老师 {collab.definitions?.teacher?.name || '暂无'}</span>
              <span>教研员 {collab.definitions?.reviewer?.name || '暂无'}</span>
              <span className={`pill ${collab.review?.ok ? 'ok' : 'warn'}`}>
                {collab.review?.ok ? '教研检查通过' : '教研有提醒'}
              </span>
            </div>
            {collab.messages.map((message) => (
              <div className="lp-collab-row" key={message.id}>
                <div className="lp-collab-meta">
                  <span className={`pill ${ROLE_TONES[message.role] || ''}`}>
                    {ROLE_LABELS[message.role] || message.role}
                  </span>
                  <span className="muted">{fmt(message.createdAt)}</span>
                </div>
                <p>{message.content}</p>
              </div>
            ))}
            {extraLoading ? <p className="hint">协作记录刷新中…</p> : null}
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <div className="lp-redesign">
      <div className="lp-pagehead">
        <span className="lp-pagehead-icon"><IconTarget size={19} /></span>
        <div className="lp-pagehead-copy">
          <div className="lp-pagehead-title">
            <h2>学习计划</h2>
            <button className="btn ghost mini" type="button" onClick={() => setHelpOpen(true)}>
              <IconInfo size={14} />怎么用
            </button>
          </div>
          <p>把薄弱点排成每周 3 个环节；题目默认逐批确认后进入孩子的「每日练习」。</p>
        </div>
      </div>

      <div className="lp-toolbar">
        <span className="lp-toolbar-label">学科</span>
        <div className="chips" role="group" aria-label="学习计划学科">
          {subjectOptions.map((item) => (
            <button
              key={item.value}
              type="button"
              className={subject === item.value ? 'on' : ''}
              aria-pressed={subject === item.value}
              disabled={busy || loading}
              onClick={() => setSubject(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? <Loading text="正在读取学习计划…" /> : null}
      {!loading && loadError ? <ErrBox error={loadError} onRetry={() => load()} /> : null}
      {!loading && !loadError && !plan ? renderSetup() : null}
      {!loading && !loadError && plan ? (
        <>
          <section className={`card lp-focus-card lp-${plan.status}`}>
            <header className="lp-focus-head">
              <div className="lp-focus-heading">
                <span className={`pill ${planTone.tone}`}>{planTone.label}</span>
                <span className="lp-focus-meta">
                  {semesterLabel} · {plan.subject} · {plan.weeks} 周，{steps.length} 个环节
                </span>
              </div>
              {renderFocusStats()}
            </header>
            <div className="lp-focus-main">
              {plan.status !== 'draft' ? (
                <p className="lp-plan-goal" title={readableGoal(plan.goal)}>{readableGoal(plan.goal)}</p>
              ) : null}
              {renderFocusBody()}
            </div>
          </section>
          {renderRoadmap()}
          {renderAutoSettings()}
          {renderCollab()}
        </>
      ) : null}

      {preview ? (
        <Modal
          title={previewTask?.status === 'draft' ? '确认这批练习' : '练习题目'}
          onClose={() => { if (!taskBusy) setPreview(null); }}
          wide
          headerExtra={previewTask ? <span className={`pill ${previewTaskTone.tone}`}>{previewTaskTone.label}</span> : null}
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" type="button" onClick={() => setPreview(null)} disabled={taskBusy}>关闭</button>
              {previewTask?.status === 'draft' ? (
                <>
                  <button className="btn ghost danger mini" type="button" onClick={discardTask} disabled={taskBusy}>
                    {taskBusy ? '处理中…' : '放弃这批'}
                  </button>
                  <button className="btn pri mini" type="button" onClick={approveTask} disabled={taskBusy || preview.loading}>
                    {taskBusy ? '处理中…' : '确认发给孩子'}
                  </button>
                </>
              ) : null}
            </div>
          )}
        >
          {previewTask ? (
            <div className="lp-preview-note">
              <b>
                {previewTask.status === 'draft'
                  ? `这 ${previewTask.targetCount} 道题还没发给孩子`
                  : previewTask.status === 'completed'
                    ? '这批练习已完成'
                    : `已发给孩子，完成 ${previewTask.completedCount}/${previewTask.targetCount} 题`}
              </b>
              <p>
                {previewTask.status === 'draft'
                  ? '确认后进入孩子的「每日练习」。下面可以看到正确答案和解析。'
                  : previewTask.source === 'scheduler'
                    ? '这批题由自动排练习生成，没有经过逐批确认。'
                    : '孩子完成后，这个环节的进度会自动更新。'}
              </p>
            </div>
          ) : null}
          {preview.loading ? <Loading text="正在读取题目…" /> : null}
          {preview.error ? <p className="hint">{preview.error}</p> : null}
          {!preview.loading && !preview.error && !preview.questions?.length ? (
            <p className="hint">这批题目还没有内容。</p>
          ) : null}
          {(preview.questions || []).map((question, index) => (
            <div className="lp-question" key={question.id}>
              <div className="lp-question-head">
                <b>{index + 1}. {question.stem}</b>
                <span className="muted">{question.tag || question.subject}</span>
              </div>
              {(question.options || []).map((option, optionIndex) => (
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

      {helpOpen ? (
        <Modal
          title="学习计划怎么用"
          onClose={() => setHelpOpen(false)}
          footer={(
            <div className="modal-actions">
              <button className="btn pri mini" type="button" onClick={() => setHelpOpen(false)}>知道了</button>
            </div>
          )}
        >
          <div className="lp-help">
            {HELP_STEPS.map((item, index) => (
              <div className="lp-help-item" key={item.title}>
                <span className="lp-help-no">{index + 1}</span>
                <div>
                  <b>{item.title}</b>
                  <p>{item.body}</p>
                </div>
              </div>
            ))}
            <p className="hint">开启「自动排练习」后，系统会按额度自动出题并直接发给孩子，不再逐批等你确认。</p>
            <p className="hint">学习计划只安排「每日练习」，不会自动变成作业；需要提交和批改的任务请到「作业」页单独布置。</p>
          </div>
        </Modal>
      ) : null}

      {discard ? (
        <ConfirmDialog
          title="放弃计划草案"
          message={`确定放弃「${readableGoal(discard.goal)}」？草案里的环节会一并删除。`}
          confirmText="放弃"
          danger
          busy={busy}
          onCancel={() => setDiscard(null)}
          onConfirm={discardPlan}
        />
      ) : null}
    </div>
  );
}
