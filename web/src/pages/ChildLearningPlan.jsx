import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, Loading, PageHead, Select, useToast } from '../components.jsx';
import {
  IconCheckCircle, IconFlask, IconPlay, IconRefresh, IconSparkles, IconStop, IconTarget, IconTrash,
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

/** 旧计划文案里的“步/步骤”统一显示成“环节”，避免家长误解为天数或题数。 */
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

export default function ChildLearningPlan({ learner }) {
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.agentPlans(learner.id, { subject });
      setPlans(out.items || []);
    } catch (e) {
      toast(e.message);
      setPlans([]);
    } finally {
      setLoading(false);
    }
  }, [learner.id, subject, toast]);

  useEffect(() => { load(); }, [load]);

  const plan = plans[0] || null;
  const activeStep = useMemo(
    () => (plan?.steps || []).find((step) => step.status === 'active') || null,
    [plan],
  );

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
      () => api.agentPlanGenerate(learner.id, { subject, weeks: Number(weeks) || 1 }),
      '已生成学习计划草案，请家长批准后启动',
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

  function makePractice(step) {
    return run(
      () => api.agentPlanPractice(plan.id, step.id, { count: Number(practiceCount) || 5 }),
      `已生成 ${practiceCount} 道练习，进入孩子端「练习」队列`,
    );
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

  return (
    <>
      <PageHead icon={IconTarget} title="学习计划" desc="每周拆成 3 个学习环节：找回起点、变式练习、迁移复盘。家长批准后，AI 老师按环节出练习。">
        {plan?.status === 'active' ? (
          <button className="btn ghost mini" onClick={pause} disabled={busy}>
            <IconStop size={13} />暂停
          </button>
        ) : null}
        {plan?.status === 'paused' ? (
          <button className="btn pri mini" onClick={resume} disabled={busy}>
            <IconPlay size={13} />继续计划
          </button>
        ) : null}
        {plan?.status === 'done' ? (
          <button className="btn pri mini" onClick={generate} disabled={busy}>
            <IconSparkles size={13} />生成下一轮
          </button>
        ) : null}
      </PageHead>

      <div className="chips" role="group" aria-label="学习计划学科" style={{ marginBottom: 12 }}>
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

      {!plan || plan.status === 'done' ? (
        <div className="teacher-toolbar" style={{ marginBottom: 12 }}>
          <span className="muted">新计划跨度</span>
          <Select value={weeks} onChange={setWeeks} options={WEEK_OPTIONS} ariaLabel="计划跨度" />
          <span className="spacer" />
          {!plan ? (
            <button className="btn pri mini" onClick={generate} disabled={busy || loading}>
              <IconSparkles size={13} />{busy ? '生成中…' : '生成计划'}
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="hint" style={{ margin: '0 0 12px' }}>
        每个「环节」是一小组学习任务，不是一道题，也不是一天：找回起点 → 变式练习 → 迁移复盘。
        完成当前环节的练习后，才会进入下一个。
      </p>

      {loading ? <Loading /> : null}

      {!loading && !plan ? (
        <div className="card" style={{ margin: 0 }}>
          <b style={{ fontSize: '.9rem' }}>{subject}还没有学习计划</b>
          <p className="hint" style={{ marginBottom: 0 }}>
            生成后会先得到一份草案：1 周包含 3 个学习环节，长期计划每周同样 3 个环节。家长批准前不会启动，
            也不会主动给孩子出题。
          </p>
        </div>
      ) : null}

      {plan ? (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-head" style={{ alignItems: 'flex-start' }}>
            <div>
              <h3 style={{ marginBottom: 4 }}>{readableGoal(plan.goal)}</h3>
              <div className="muted" style={{ fontSize: '.7rem', lineHeight: 1.7 }}>
                <span className={`pill ${planTone.tone}`}>{planTone.label}</span>
                <span style={{ marginLeft: 8 }}>
                  {plan.subject} · {plan.planType === 'long' ? `${plan.weeks} 周长计划` : '单周计划'}
                  {' · '}
                  {plan.autonomyLevel === 'scheduled' ? '自动排练习' : '引导式自主'}
                </span>
              </div>
            </div>
            <div className="table-actions">
              {plan.status === 'draft' ? (
                <>
                  <button className="btn pri mini" onClick={approve} disabled={busy}>
                    <IconCheckCircle size={13} />批准并启动
                  </button>
                  <button className="btn ghost mini" onClick={() => setDiscard(plan)} disabled={busy}>
                    <IconTrash size={13} />放弃
                  </button>
                </>
              ) : null}
              {plan.status === 'active' ? (
                <>
                  <button className="btn ghost mini" onClick={toggleAutonomy} disabled={busy}>
                    {plan.autonomyLevel === 'scheduled' ? '关闭自动排练习' : '开启自动排练习'}
                  </button>
                  <button className="btn ghost mini" onClick={refreshProgress} disabled={busy}>
                    <IconRefresh size={13} />刷新进度
                  </button>
                </>
              ) : null}
            </div>
          </div>

          <div className="row" style={{ padding: '4px 0 0' }}>
            <span className="muted" style={{ fontSize: '.7rem' }}>
              规划师/老师：{plan.teacherName || '未绑定定义'}
              {plan.sourceDirectiveGoal ? ` · 依据方针「${plan.sourceDirectiveGoal}」` : ' · 依据当前薄弱点'}
            </span>
            <span className="spacer" />
            <span className="muted" style={{ fontSize: '.68rem' }}>创建 {fmt(plan.createdAt)}</span>
          </div>

          {plan.status === 'draft' ? (
            <p className="hint" style={{ margin: '10px 0 0' }}>
              批准后第 1 个环节自动变为当前环节。开启自动排练习后，系统按每日额度自动衔接下一个环节。
            </p>
          ) : null}
        </div>
      ) : null}

      {report ? (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-head" style={{ marginBottom: 8 }}>
            <h3>今日学习日报</h3>
            <span className="muted">{report.date}</span>
          </div>
          <div className="grid2" style={{ gap: 8 }}>
            <div className="row" style={{ padding: '4px 0' }}>
              <span className="muted">答题</span>
              <span className="spacer" />
              <b>{report.practice.answered} 题</b>
              <span className="muted">正确率 {Math.round((report.practice.accuracy || 0) * 100)}%</span>
            </div>
            <div className="row" style={{ padding: '4px 0' }}>
              <span className="muted">练习任务</span>
              <span className="spacer" />
              <b>{report.tasks.completed}/{report.tasks.total}</b>
              <span className="muted">完成</span>
            </div>
            <div className="row" style={{ padding: '4px 0' }}>
              <span className="muted">自动排练习</span>
              <span className="spacer" />
              <b>{report.auto.batches} 批</b>
              <span className="muted">{report.auto.questions} 题</span>
            </div>
            <div className="row" style={{ padding: '4px 0' }}>
              <span className="muted">完成环节</span>
              <span className="spacer" />
              <b>{report.stepsCompleted.length}</b>
              <span className="muted">{report.needsAttention ? '有待处理' : '状态正常'}</span>
            </div>
          </div>
          {report.plans?.filter((item) => item.status === 'active').slice(0, 1).map((item) => (
            <p className="hint" key={item.id} style={{ margin: '8px 0 0' }}>
              当前：{item.subject} {item.progress.done}/{item.progress.total} 个环节
              {item.activeStep ? ` · ${item.activeStep.title} · 练习 ${item.activeStep.practiceCompleted}/${item.activeStep.practiceTarget}` : ''}
            </p>
          ))}
          {report.week ? (
            <p className="hint" style={{ margin: '4px 0 0' }}>
              本周累计：答题 {report.week.answered} 题 · 正确率 {Math.round((report.week.accuracy || 0) * 100)}%
              {' · '}自动练习 {report.week.autoBatches} 批 · 完成环节 {report.week.stepsCompleted}
            </p>
          ) : null}
          <div className="row" style={{ paddingTop: 8 }}>
            <span className="spacer" />
            {plan?.autonomyLevel === 'scheduled' ? (
              <button className="btn ghost mini" onClick={runSchedulerNow} disabled={busy}>
                <IconRefresh size={12} />立即检查自动排练习
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {(plan?.steps || []).map((step, index, list) => {
        const stepTone = STEP_STATUS[step.status] || STEP_STATUS.pending;
        const isActive = step.status === 'active';
        const showWeek = index === 0 || list[index - 1].week !== step.week;
        return (
          <React.Fragment key={step.id}>
            {showWeek ? (
              <div className="row" style={{ padding: '4px 2px 6px' }}>
                <b style={{ fontSize: '.82rem' }}>第 {step.week || 1} 周</b>
                <span className="spacer" />
                <span className="muted" style={{ fontSize: '.66rem' }}>
                  {list.filter((item) => (item.week || 1) === (step.week || 1)).length} 个学习环节
                </span>
              </div>
            ) : null}
            <div className="card" style={{ marginBottom: 10, opacity: step.status === 'done' ? .82 : 1 }}>
              <div className="row" style={{ padding: 0, alignItems: 'flex-start' }}>
                <span className="pill pen" style={{ flex: 'none' }}>{step.seq}</span>
                <div className="grow">
                  <b style={{ fontSize: '.92rem' }}>{step.title}</b>
                  <div className="muted" style={{ fontSize: '.68rem', marginTop: 2 }}>
                    重点：{step.focusSkill || '—'} · <span className={`pill ${stepTone.tone}`}>{stepTone.label}</span>
                  </div>
                </div>
                <div className="table-actions">
                  {plan.status === 'active' && step.status === 'pending' && !activeStep ? (
                    <button className="btn ghost mini" onClick={() => activate(step)} disabled={busy}>
                      <IconPlay size={12} />设为当前
                    </button>
                  ) : null}
                </div>
              </div>

              <p style={{ margin: '8px 0 4px', fontSize: '.82rem', lineHeight: 1.75 }}>{step.action}</p>
              <p className="muted" style={{ margin: '0 0 10px', fontSize: '.7rem' }}>
                完成标准：{step.successCriteria}
              </p>

              <ProgressBar value={step.practiceCompleted} target={step.practiceTarget} />

              {isActive && plan.status === 'active' ? (
                <div className="row" style={{ paddingTop: 10 }}>
                  <label className="f" style={{ margin: 0, width: 130 }}>
                    <span>本次练习量</span>
                    <Select
                      value={practiceCount}
                      onChange={setPracticeCount}
                      options={[3, 5, 8, 10].map((value) => ({ value: String(value), label: `${value} 题` }))}
                      ariaLabel="本次练习量"
                    />
                  </label>
                  <span className="spacer" />
                  <button className="btn pri mini" onClick={() => makePractice(step)} disabled={busy}>
                    <IconFlask size={13} />生成练习
                  </button>
                </div>
              ) : null}

              {isActive && plan.status !== 'active' ? (
                <p className="hint" style={{ margin: '8px 0 0' }}>
                  计划已暂停；继续计划后才能生成练习。
                </p>
              ) : null}

              {step.tasks?.length ? (
                <div style={{ marginTop: 10, borderTop: '1px solid var(--rule)', paddingTop: 8 }}>
                  {step.tasks.map((task) => (
                    <div className="row" key={task.id} style={{ padding: '5px 0' }}>
                      <span className={`pill ${task.status === 'completed' ? 'ok' : ''}`}>
                        {task.status === 'completed' ? '已完成' : '待完成'}
                      </span>
                      <span className="grow muted" style={{ fontSize: '.68rem' }}>
                        {task.source === 'scheduler' ? '自动 · ' : ''}
                        {task.targetCount} 题 · 已做 {task.completedCount} 题 · {fmt(task.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </React.Fragment>
        );
      })}

      {collab ? (
        <div className="card" style={{ marginBottom: 12 }}>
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
            <div key={message.id} style={{ padding: '7px 0', borderTop: '1px solid var(--rule)' }}>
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

      {plan?.status === 'done' ? (
        <div className="card" style={{ margin: 0 }}>
          <b style={{ fontSize: '.9rem' }}>计划已完成</b>
          <p className="hint" style={{ marginBottom: 0 }}>
            所有学习环节的练习都已完成，掌握度与错因已回流到学习画像。可以重新生成下一轮计划。
          </p>
        </div>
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
