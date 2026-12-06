import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { stageLabel, stageOfGrade } from '../aiStages.js';
import { SEMESTER_GRADES } from '../semester.js';
import {
  ConfirmDialog, ErrBox, LearnerAvatar, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import {
  IconCalendar, IconCheck, IconChevronLeft, IconChevronRight, IconFile, IconNotebook,
  IconPencil, IconPlus, IconSparkles, IconTeacher, IconTrash,
} from '../icons.jsx';

const HOMEWORK_SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治', '思想政治', '历史', '地理', '物理', '化学', '生物', '心理健康教育', '健康', '语言', '社会', '科学探究', '艺术', '其他'];

const STATUS = {
  assigned: { label: '待完成', cls: '' },
  tutoring: { label: '辅导中', cls: 'pen' },
  reviewed: { label: '已批改', cls: 'ok' },
};

function dkey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shift(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return dkey(date);
}

function monday(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return dkey(date);
}

const QUICK_DAYS = [
  { label: '昨天', offset: -1 },
  { label: '今天', offset: 0 },
  { label: '明天', offset: 1 },
];

function quickDay(offset) {
  return shift(dkey(), offset);
}

function dateLabel(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
}

function monthRangeOf(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return {
    from: `${y}-${String(m).padStart(2, '0')}-01`,
    to: dkey(new Date(y, m, 0)),
  };
}

function monthLabelOf(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return `${y} 年 ${m} 月`;
}

function shiftMonth(dateStr, delta) {
  const [y, m] = String(dateStr).split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return dkey(d);
}

function mondayIndex(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}

function monthCalendarCells(dateStr) {
  const { from } = monthRangeOf(dateStr);
  const [y, m] = from.split('-').map(Number);
  const totalDays = new Date(y, m, 0).getDate();
  const begin = shift(from, -mondayIndex(from));
  const cellCount = Math.ceil((mondayIndex(from) + totalDays) / 7) * 7;
  return Array.from({ length: cellCount }, (_, i) => shift(begin, i));
}

function lastYearHeatmap(today) {
  const begin = shift(today, -mondayIndex(today) - 52 * 7);
  const end = shift(today, 6 - mondayIndex(today));
  const days = Array.from({ length: 53 * 7 }, (_, i) => shift(begin, i));
  return { from: begin, to: end, today, days };
}

function heatLevel(count) {
  const n = Number(count) || 0;
  if (!n) return 0;
  if (n === 1) return 1;
  if (n === 2) return 2;
  if (n <= 4) return 3;
  return 4;
}

function sourceText(item) {
  if (item.source !== 'teacher') return '家长布置';
  return item.teacherName ? `老师布置 · ${item.teacherName}` : '老师布置';
}

export default function Homework({
  learner, learners, lid, setLid, embedded = false, grade = '', term = '',
  autoCreate = false, onAutoCreateHandled = null,
}) {
  const toast = useToast();
  const [period, setPeriod] = useUiState(`homework:${learner?.id || 'all'}:period`, 'day', {
    validate: (value) => ['day', 'week', 'calendar', 'heatmap'].includes(value),
  });
  const [anchor, setAnchor] = useUiState(`homework:${learner?.id || 'all'}:anchor`, () => dkey());
  const [data, setData] = useState(null);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [teachers, setTeachers] = useState([]);
  const [formOpen, setFormOpen] = useState(null); // {mode:'create'|'edit', assignment?}
  const [reviewTarget, setReviewTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [historyTarget, setHistoryTarget] = useState(null);
  const [evalTarget, setEvalTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const heatmapRef = useRef(null);
  const heatmapScrolledRef = useRef(false);
  const semesterAnchorRef = useRef('');

  useEffect(() => {
    if (!autoCreate) return;
    setFormOpen({ mode: 'create' });
    onAutoCreateHandled?.();
  }, [autoCreate, onAutoCreateHandled]);

  useEffect(() => {
    if (!grade || !term) return;
    const key = `${grade}|${term}`;
    if (semesterAnchorRef.current === key) return;
    const previous = semesterAnchorRef.current;
    semesterAnchorRef.current = key;
    const currentIndex = SEMESTER_GRADES.indexOf(learner?.grade);
    const selectedIndex = SEMESTER_GRADES.indexOf(grade);
    const currentOrder = currentIndex * 2 + (learner?.term === '下' ? 1 : 0);
    const selectedOrder = selectedIndex * 2 + (term === '下' ? 1 : 0);
    const delta = selectedOrder - currentOrder;
    if (!previous && !delta) return;
    setAnchor(delta ? shiftMonth(dkey(), delta * 6) : dkey());
  }, [grade, term, learner?.grade, learner?.term, setAnchor]);

  const today = dkey();
  const weekStart = monday(today);
  const navAnchor = period === 'week' ? monday(anchor) : anchor;
  const navStep = period === 'day' ? 1 : 7;
  const prevLabel = period === 'day' ? '前一天' : '上一周';
  const nextLabel = period === 'day' ? '后一天' : '下一周';
  const quickPicks = period === 'week'
    ? [
      { label: '上周', value: shift(weekStart, -7) },
      { label: '本周', value: weekStart },
      { label: '下周', value: shift(weekStart, 7) },
    ].map((item) => ({ ...item, selected: navAnchor === item.value }))
    : period === 'calendar'
      ? [
        { label: '上月', value: shiftMonth(today, -1) },
        { label: '本月', value: today },
        { label: '下月', value: shiftMonth(today, 1) },
      ].map((item) => ({ ...item, selected: anchor.slice(0, 7) === item.value.slice(0, 7) }))
      : QUICK_DAYS.map((item) => {
        const value = quickDay(item.offset);
        return { ...item, value, selected: navAnchor === value };
      });

  const range = useMemo(() => {
    if (period === 'week') {
      const begin = monday(anchor);
      return { from: begin, to: shift(begin, 6) };
    }
    return { from: anchor, to: anchor };
  }, [period, anchor]);

  const calendarRange = useMemo(() => monthRangeOf(anchor), [anchor]);
  const heatmap = useMemo(() => lastYearHeatmap(today), [today]);
  const summaryRange = period === 'calendar'
    ? calendarRange
    : period === 'heatmap'
      ? { from: heatmap.from, to: today }
      : null;
  const summaryMap = useMemo(
    () => new Map((summary?.days || []).map((day) => [day.date, day])),
    [summary],
  );

  const load = useCallback(async () => {
    if (!learner?.id) return;
    setLoading(true);
    setError('');
    try {
      const [out, sum] = await Promise.all([
        api.homeworkList(learner.id, { ...range, grade, term }),
        summaryRange ? api.homeworkSummary(learner.id, { ...summaryRange, grade, term }) : Promise.resolve(null),
      ]);
      setData(out);
      setSummary(sum);
    } catch (e) {
      setError(e.message);
    } finally { setLoading(false); }
  }, [learner?.id, range.from, range.to, summaryRange?.from, summaryRange?.to, grade, term]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (period !== 'heatmap') { heatmapScrolledRef.current = false; return; }
    if (heatmapScrolledRef.current) return;
    heatmapScrolledRef.current = true;
    requestAnimationFrame(() => {
      if (heatmapRef.current) heatmapRef.current.scrollLeft = heatmapRef.current.scrollWidth;
    });
  }, [period]);
  useEffect(() => {
    api.aiTeachers().then((out) => setTeachers(out.teachers || [])).catch(() => setTeachers([]));
  }, []);

  async function toggleAiHelp(item) {
    try {
      const out = await api.setHomeworkAiHelp(item.id, !item.aiHelpEnabled);
      setData((cur) => cur ? {
        ...cur,
        assignments: cur.assignments.map((a) => a.id === item.id ? { ...a, aiHelpEnabled: out.aiHelpEnabled } : a),
      } : cur);
      toast(out.aiHelpEnabled ? '已允许孩子向 AI 老师请教' : '已关闭 AI 辅导');
    } catch (e) { toast(e.message); }
  }

  async function remove() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteHomework(deleteTarget.id);
      toast('作业已删除');
      setDeleteTarget(null);
      load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  if (!learner) {
    return (
      <>
        <PageHead icon={IconNotebook} title="作业" desc="按孩子、每天或每周布置和批改作业。" />
        <div className="card empty-state">
          <span className="empty-icon"><IconNotebook size={22} /></span>
          <b>先添加一个孩子</b>
          <p className="muted">有了孩子档案后，就可以在这里布置作业、导入老师布置的作业照片或 PDF。</p>
        </div>
      </>
    );
  }

  const assignments = data?.assignments || [];
  const calendarCells = period === 'calendar' ? monthCalendarCells(anchor) : [];
  const grouped = [];
  for (const item of assignments) {
    const key = period === 'week' ? item.dueDate : 'day';
    let group = grouped.find((g) => g.key === key);
    if (!group) { group = { key, items: [] }; grouped.push(group); }
    group.items.push(item);
  }

  return (
    <>
      <PageHead
        icon={IconNotebook}
        title="作业"
        desc={embedded
          ? `当前只显示 ${learner.name} 的作业，可按天、周、月历或近一年热力图查看；照片/PDF 由 AI 直接识别题目。`
          : '按孩子布置和批改作业，可按天、周、月历或近一年热力图查看；照片/PDF 由 AI 直接识别题目。'}
      >
      </PageHead>

      <div className={`learner-workspace${embedded ? ' embedded' : ''}`}>
        {!embedded ? (
          <aside className="card learner-rail" aria-label="孩子列表">
            <div className="learner-rail-head"><div><b>孩子</b><span>{learners.length} 位</span></div></div>
            <div className="learner-list">
              {learners.map((l) => (
                <button type="button" key={l.id}
                  className={`learner-list-item${l.id === learner.id ? ' on' : ''}`}
                  onClick={() => setLid(l.id)}>
                  <LearnerAvatar learner={l} className="sm" />
                  <span className="learner-list-copy">
                    <b>{l.name}</b>
                    <small>{l.grade} · {l.term}学期</small>
                  </span>
                  <IconChevronRight size={14} />
                </button>
              ))}
            </div>
          </aside>
        ) : null}

        <div className="learner-main">
          <div className={`admin-hw-toolbar admin-hw-${period}`}>
            <div className="admin-hw-viewswitch" role="group" aria-label="作业查看方式">
              {[['day', '按天'], ['week', '按周'], ['calendar', '月历'], ['heatmap', '热力图']].map(([key, label]) => (
                <button key={key} type="button" className={period === key ? 'on' : ''}
                  onClick={() => setPeriod(key)}>{label}</button>
              ))}
            </div>

            <div className="admin-hw-datezone">
              {(period === 'day' || period === 'week') ? (
                <>
                  <div className="admin-hw-date-nav">
                    <button type="button" className="admin-hw-navbtn" aria-label={prevLabel} title={prevLabel}
                      onClick={() => setAnchor(shift(navAnchor, -navStep))}>
                      <IconChevronLeft size={16} />
                    </button>
                    <label className="homework-date admin-hw-date-picker">
                      <input type="date" className="i" value={navAnchor} aria-label="选择作业日期"
                        onChange={(e) => setAnchor(e.target.value || dkey())} />
                    </label>
                    <button type="button" className="admin-hw-navbtn" aria-label={nextLabel} title={nextLabel}
                      onClick={() => setAnchor(shift(navAnchor, navStep))}>
                      <IconChevronRight size={16} />
                    </button>
                  </div>
                  <div className="date-quick-picks admin-hw-quick-days" aria-label="快速选择日期">
                    {quickPicks.map((item) => (
                      <button key={item.label} type="button" className={item.selected ? 'on' : ''}
                        onClick={() => setAnchor(item.value)}>{item.label}</button>
                    ))}
                  </div>
                </>
              ) : null}

              {period === 'calendar' ? (
                <>
                  <div className="admin-hw-date-nav">
                    <button type="button" className="admin-hw-navbtn" aria-label="上个月" title="上个月"
                      onClick={() => setAnchor(shiftMonth(anchor, -1))}>
                      <IconChevronLeft size={16} />
                    </button>
                    <label className="homework-date admin-hw-date-picker">
                      <input type="month" className="i" value={anchor.slice(0, 7)} aria-label="选择作业月份"
                        onChange={(e) => { if (e.target.value) setAnchor(`${e.target.value}-01`); }} />
                    </label>
                    <button type="button" className="admin-hw-navbtn" aria-label="下个月" title="下个月"
                      onClick={() => setAnchor(shiftMonth(anchor, 1))}>
                      <IconChevronRight size={16} />
                    </button>
                  </div>
                  <div className="date-quick-picks admin-hw-quick-days" aria-label="快速选择月份">
                    {quickPicks.map((item) => (
                      <button key={item.label} type="button" className={item.selected ? 'on' : ''}
                        onClick={() => setAnchor(item.value)}>{item.label}</button>
                    ))}
                  </div>
                </>
              ) : null}

              {period === 'heatmap' ? (
                <span className="pill">近一年 · {heatmap.from} ~ {today}</span>
              ) : null}
            </div>

            <span className="muted admin-hw-count">{assignments.length} 份作业</span>
            <button type="button" className="btn pri mini admin-hw-add"
              onClick={() => setFormOpen({ mode: 'create' })}>
              <IconPlus size={14} />布置作业
            </button>

            {period === 'week' ? (
              <div className="admin-hw-range">
                <IconCalendar size={13} />
                本周范围：{dateLabel(range.from)} — {dateLabel(range.to)}
              </div>
            ) : null}
          </div>

          {period === 'calendar' ? (
            <section className="card homework-calendar">
              <div className="homework-calendar-head">
                <div>
                  <h3>{monthLabelOf(anchor)}作业月历</h3>
                  <p className="muted">点击日期查看当天作业；圆点数字表示当天作业份数。</p>
                </div>
                <div className="homework-calendar-actions">
                  <button type="button" className="btn ghost mini"
                    onClick={() => setAnchor(shiftMonth(anchor, -1))}>
                    <IconChevronLeft size={14} />上个月
                  </button>
                  <button type="button" className={`btn ${anchor.slice(0, 7) === today.slice(0, 7) ? 'pri' : 'ghost'} mini`}
                    onClick={() => setAnchor(today)}>当月</button>
                  <button type="button" className="btn ghost mini"
                    onClick={() => setAnchor(shiftMonth(anchor, 1))}>
                    下个月<IconChevronRight size={14} />
                  </button>
                  <span className="pill">{summary ? `${summary.total} 份` : '统计中'}</span>
                </div>
              </div>
              <div className="homework-calendar-weekdays" aria-hidden="true">
                {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day}>{day}</span>)}
              </div>
              <div className="homework-calendar-grid">
                {calendarCells.map((date) => {
                  const info = summaryMap.get(date);
                  const outside = date.slice(0, 7) !== anchor.slice(0, 7);
                  const title = `${dateLabel(date)}${info?.count ? ` · ${info.count} 份作业${info.subjects?.length ? `：${info.subjects.join('、')}` : ''}` : ' · 没有作业'}`;
                  return (
                    <button type="button" key={date}
                      className={[
                        'homework-calendar-day',
                        outside ? 'outside' : '',
                        date === anchor ? 'selected' : '',
                        date === today ? 'today' : '',
                      ].filter(Boolean).join(' ')}
                      title={title} aria-pressed={date === anchor}
                      onClick={() => setAnchor(date)}>
                      <span>{Number(date.slice(8, 10))}</span>
                      {info?.count ? <em>{info.count > 9 ? '9+' : info.count}</em> : null}
                      {info?.count ? <small>{info.subjects.slice(0, 1).join('')}</small> : null}
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {period === 'heatmap' ? (
            <section className="card homework-heatmap">
              <div className="homework-calendar-head">
                <div>
                  <h3>近一年作业热力图</h3>
                  <p className="muted">每个格子代表一天，颜色越深表示当天作业越多。点击格子查看当天作业。</p>
                </div>
                <span className="pill">{summary ? `${summary.total} 份` : '统计中'}</span>
              </div>
              <div className="homework-heatmap-scroll" ref={heatmapRef}>
                <div className="homework-heatmap-body">
                  <div className="homework-heatmap-weekdays" aria-hidden="true">
                    {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day}>{day}</span>)}
                  </div>
                  <div className="homework-heatmap-grid" role="grid" aria-label="近一年每日作业数量">
                    {heatmap.days.map((date) => {
                      const info = summaryMap.get(date);
                      const future = date > today;
                      const level = heatLevel(info?.count);
                      return (
                        <button type="button" key={date}
                          className={[
                            'homework-heat-cell',
                            `heat-${level}`,
                            date === anchor ? 'selected' : '',
                            date === today ? 'today' : '',
                            future ? 'future' : '',
                          ].filter(Boolean).join(' ')}
                          disabled={future}
                          title={future ? date : `${dateLabel(date)} · ${info?.count || 0} 份作业`}
                          aria-label={`${date}，${info?.count || 0} 份作业`}
                          onClick={() => setAnchor(date)} />
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="homework-heatmap-legend">
                <span>少</span>
                {[0, 1, 2, 3, 4].map((level) => <i key={level} className={`heat-${level}`} />)}
                <span>多</span>
                <span className="spacer" />
                <span className="muted">{heatmap.from} ~ {today}</span>
              </div>
            </section>
          ) : null}

          {(period === 'calendar' || period === 'heatmap') ? (
            <div className="homework-selected-head">
              <div>
                <h3>{dateLabel(anchor)}的作业</h3>
                <p className="muted">点击上方日期或格子切换；点「今天」回到今天。</p>
              </div>
              <span className="pill pen">{assignments.length} 份</span>
            </div>
          ) : null}

          {error ? <ErrBox error={error} onRetry={load} /> : null}
          {loading && !data ? <Loading text="正在读取作业…" /> : null}

          {!loading && !assignments.length ? (
            <div className="card empty-state">
              <span className="empty-icon"><IconNotebook size={22} /></span>
              <b>{period === 'week' ? '这一周还没有作业' : '这一天还没有作业'}</b>
              <p className="muted">可以手动布置，也可以把老师发的作业照片或 PDF 导进来。</p>
              <button type="button" className="btn pri mini" onClick={() => setFormOpen({ mode: 'create' })}>
                <IconPlus size={14} />布置作业
              </button>
            </div>
          ) : null}

          {grouped.map((group) => (
            <section key={group.key} className="homework-group">
              {period === 'week' ? <h3 className="homework-day-title">{dateLabel(group.key)}</h3> : null}
              {group.items.map((item) => {
                const status = STATUS[item.status] || STATUS.assigned;
                return (
                  <article className={`card homework-card${item.aiHelpEnabled ? ' ai-on' : ''}`} key={item.id}>
                    <div className="homework-head">
                      <div className="grow">
                        <div className="homework-title-row">
                          <span className="pill pen">{item.subject || '作业'}</span>
                          <h3>{item.title}</h3>
                          <span className={`pill ${status.cls}`}>{status.label}</span>
                          {item.score != null ? <span className="pill ok">{item.score} 分</span> : null}
                        </div>
                        <p className="muted">
                          {sourceText(item)} · {item.scope === 'week' ? `本周 ${item.weekStart} ~ ${item.dueEnd}` : dateLabel(item.dueDate)}
                          {item.aiTeacher ? ` · AI 老师：${item.aiTeacher.name}${item.aiTeacher.stage ? `（${stageLabel(item.aiTeacher.stage)}）` : ''}` : ''}
                          {item.submissionCount ? ` · 最近提交：${item.lastSubmitterName || '—'}（共 ${item.submissionCount} 次）` : ''}
                        </p>
                      </div>
                      <button type="button" className={`btn mini ${item.aiHelpEnabled ? 'pri' : 'ghost'}`}
                        onClick={() => toggleAiHelp(item)}>
                        {item.aiHelpEnabled ? <><IconCheck size={13} />已允许AI辅导</> : '允许AI辅导'}
                      </button>
                    </div>

                    {item.questions?.length ? (
                      <ol className="homework-questions">
                        {item.questions.slice(0, 3).map((q) => <li key={q.id}>{q.text}</li>)}
                        {item.questions.length > 3 ? <li className="muted">还有 {item.questions.length - 3} 道题…</li> : null}
                      </ol>
                    ) : null}

                    {item.parentComment || item.parentNote || item.score != null ? (
                      <div className="homework-review">
                        {item.score != null ? <span className="homework-score">{item.score}<small>分</small></span> : null}
                        <div className="grow">
                          {item.parentComment ? <p><b>评语：</b>{item.parentComment}</p> : null}
                          {item.parentNote ? <p><b>笔记：</b>{item.parentNote}</p> : null}
                        </div>
                      </div>
                    ) : null}

                    <div className="homework-actions">
                      {item.hasOriginal ? (
                        <a className="btn ghost mini" href={api.homeworkFileUrl(item.id)} target="_blank" rel="noreferrer">
                          <IconFile size={13} />查看原文件
                        </a>
                      ) : null}
                      <button type="button" className="btn ghost mini" onClick={() => setEvalTarget(item)}>
                        <IconSparkles size={13} />AI 评价{item.submissionCount ? ` (${item.submissionCount})` : ''}
                      </button>
                      <button type="button" className="btn ghost mini" onClick={() => setHistoryTarget(item)}>
                        <IconTeacher size={13} />辅导记录
                      </button>
                      <button type="button" className="btn ghost mini" onClick={() => setReviewTarget(item)}>
                        <IconCheck size={13} />批改/评语
                      </button>
                      <button type="button" className="btn ghost mini" onClick={() => setFormOpen({ mode: 'edit', assignment: item })}>
                        <IconPencil size={13} />编辑
                      </button>
                      <button type="button" className="btn ghost danger mini" onClick={() => setDeleteTarget(item)}>
                        <IconTrash size={13} />删除
                      </button>
                    </div>
                  </article>
                );
              })}
            </section>
          ))}
        </div>
      </div>

      {formOpen ? (
        <HomeworkFormModal
          mode={formOpen.mode}
          assignment={formOpen.assignment}
          learner={learner}
          teachers={teachers}
          defaultDate={anchor}
          defaultScope={period === 'week' ? 'week' : 'day'}
          grade={grade}
          term={term}
          onClose={() => setFormOpen(null)}
          onDone={() => { setFormOpen(null); load(); }}
        />
      ) : null}

      {reviewTarget ? (
        <HomeworkReviewModal assignment={reviewTarget} onClose={() => setReviewTarget(null)}
          onDone={() => { setReviewTarget(null); load(); }} />
      ) : null}

      {historyTarget ? (
        <HomeworkHistoryModal assignment={historyTarget} learner={learner} onClose={() => setHistoryTarget(null)} />
      ) : null}

      {evalTarget ? (
        <HomeworkAiEvaluateModal assignment={evalTarget} learner={learner} onClose={() => setEvalTarget(null)} />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog title="删除作业"
          message={`删除「${deleteTarget.title}」？题目、原文件和辅导记录会一起删除，无法恢复。`}
          confirmText="删除" danger busy={busy}
          onCancel={() => setDeleteTarget(null)} onConfirm={remove} />
      ) : null}
    </>
  );
}

function HomeworkFormModal({
  mode, assignment, learner, teachers, defaultDate, defaultScope, grade = '', term = '', onClose, onDone,
}) {
  const toast = useToast();
  const isEdit = mode === 'edit';
  const [subject, setSubject] = useState(assignment?.subject || (isEdit ? '数学' : ''));
  const [title, setTitle] = useState(assignment?.title || '');
  const [date, setDate] = useState(assignment?.dueDate || defaultDate);
  const [scope, setScope] = useState(assignment?.scope || defaultScope);
  const [source, setSource] = useState(assignment?.source || 'parent');
  const [teacherName, setTeacherName] = useState(assignment?.teacherName || '');
  const [aiTeacherId, setAiTeacherId] = useState(assignment?.aiTeacherId || '');
  const [aiHelpEnabled, setAiHelpEnabled] = useState(Boolean(assignment?.aiHelpEnabled));
  const [file, setFile] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [authorizedTeacherIds, setAuthorizedTeacherIds] = useState(null);
  const learnerStage = stageOfGrade(learner?.grade);
  useEffect(() => {
    if (!learner?.id) { setAuthorizedTeacherIds(null); return; }
    api.learnerAiTeachers(learner.id)
      .then((out) => setAuthorizedTeacherIds(new Set((out.subjects || []).flatMap((item) => (item.teachers || []).map((teacher) => teacher.id)))))
      .catch(() => setAuthorizedTeacherIds(null));
  }, [learner?.id]);
  const stageTeachers = teachers.filter((t) => t.enabled
    && (!authorizedTeacherIds || authorizedTeacherIds.has(t.id))
    && (t.stage === learnerStage || t.stage === 'all' || t.id === aiTeacherId)
    && (!subject || t.subject === subject || t.id === aiTeacherId));

  async function submit() {
    if (!title.trim() && (isEdit || !file)) { setError('请填写作业标题'); return; }
    if (!isEdit && !file && !text.trim()) { setError('请上传作业照片/PDF，或填写题目内容'); return; }
    setBusy(true); setError('');
    try {
      if (isEdit) {
        await api.patchHomework(assignment.id, {
          subject, title: title.trim(), date, scope, source, teacherName, aiTeacherId, aiHelpEnabled,
        });
        toast('作业信息已更新');
      } else if (file) {
        const form = new FormData();
        form.append('file', file);
        form.append('subject', subject);
        form.append('date', date);
        form.append('scope', scope);
        form.append('source', source);
        form.append('aiHelpEnabled', aiHelpEnabled ? '1' : '0');
        if (title.trim()) form.append('title', title.trim());
        if (teacherName.trim()) form.append('teacherName', teacherName.trim());
        if (aiTeacherId) form.append('aiTeacherId', aiTeacherId);
        if (grade) form.append('grade', grade);
        if (term) form.append('term', term);
        const out = await api.importHomework(learner.id, form);
        toast(`已识别并布置 ${out.questions?.length || 0} 道题`);
      } else {
        await api.createHomework(learner.id, {
          subject, title: title.trim(), date, scope, source, teacherName, aiTeacherId, aiHelpEnabled, text,
          grade, term,
        });
        toast('作业已布置');
      }
      onDone();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={isEdit ? '编辑作业' : '布置作业'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>
          {busy ? (file ? '识别中…' : '保存中…') : (isEdit ? '保存' : '布置')}
        </button>
      </div>}>
      {!isEdit ? (
        <label className="f homework-file-field">
          <span>作业照片 / PDF（选填）</span>
          <input className="i" type="file" accept="image/*,application/pdf"
            onChange={(e) => setFile(e.target.files?.[0] || null)} />
          <small>{file ? `已选择：${file.name}` : '上传后由 AI 直接读取题目；不上传也可以手动填写下面的题目内容。'}</small>
        </label>
      ) : assignment?.hasOriginal ? (
        <p className="hint homework-original-hint">这次作业已保留原文件，可继续在作业卡片上查看。</p>
      ) : null}

      <div className="form-grid two">
        <label className="f"><span>学科</span>
          <Select value={subject} onChange={(value) => { setSubject(value); setAiTeacherId(''); }} ariaLabel="学科"
            options={[{ value: '', label: '自动识别（看作业内容）' }, ...HOMEWORK_SUBJECTS.map((item) => ({ value: item, label: item }))]} />
        </label>
        <label className="f"><span>标题</span>
          <input className="i" value={title} maxLength={120}
            placeholder={file ? '留空自动生成' : '例如：第五单元口算练习'}
            onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="f"><span>日期</span>
          <input className="i" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="date-quick-picks" aria-label="快速选择日期">
            {QUICK_DAYS.map((item) => (
              <button key={item.label} type="button" className={date === quickDay(item.offset) ? 'on' : ''}
                onClick={() => setDate(quickDay(item.offset))}>{item.label}</button>
            ))}
          </div>
        </label>
        <label className="f"><span>范围</span>
          <Select value={scope} onChange={setScope} ariaLabel="作业范围"
            options={[{ value: 'day', label: '当天' }, { value: 'week', label: '本周' }]} />
        </label>
        <label className="f"><span>布置人</span>
          <Select value={source} onChange={setSource} ariaLabel="布置人"
            options={[{ value: 'parent', label: '家长布置' }, { value: 'teacher', label: '老师布置' }]} />
        </label>
        <label className="f"><span>老师姓名</span>
          <input className="i" value={teacherName} maxLength={40} placeholder="老师布置时填写"
            onChange={(e) => setTeacherName(e.target.value)} />
        </label>
        <label className="f"><span>AI 老师</span>
          <Select value={aiTeacherId} onChange={setAiTeacherId} ariaLabel="AI 老师"
            options={[{ value: '', label: '自动选择同学科、同学段老师' }, ...stageTeachers.map((t) => ({
              value: t.id,
              label: `${t.name} · ${stageLabel(t.stage)}${(t.stage !== learnerStage && t.stage !== 'all') ? '（跨学段）' : ''}`,
            }))]} />
        </label>
        <div className="f homework-ai-field">
          <span>允许孩子向 AI 老师提问</span>
          <div className="homework-ai-control">
            <button type="button" className={`switch${aiHelpEnabled ? ' on' : ''}`} role="switch"
              aria-checked={aiHelpEnabled} aria-label="允许孩子向 AI 老师提问"
              onClick={() => setAiHelpEnabled((v) => !v)}><span /></button>
            <small>{aiHelpEnabled ? '已允许，孩子可发起辅导' : '默认不允许'}</small>
          </div>
        </div>
      </div>

      {!isEdit && !file ? (
        <label className="f"><span>题目内容</span>
          <textarea className="i" rows={7} value={text}
            placeholder="把题目按题号粘贴进来，或简单描述作业要求。系统会自动拆题并选择 AI 老师。"
            onChange={(e) => setText(e.target.value)} />
        </label>
      ) : null}
      {error ? <div className="err" role="alert">{error}</div> : null}
      <p className="hint">AI 辅导默认关闭；布置后也可以在作业卡片上随时打开或关闭。</p>
    </Modal>
  );
}

function HomeworkReviewModal({ assignment, onClose, onDone }) {
  const toast = useToast();
  const [score, setScore] = useState(assignment.score == null ? '' : String(assignment.score));
  const [comment, setComment] = useState(assignment.parentComment || '');
  const [note, setNote] = useState(assignment.parentNote || '');
  const [status, setStatus] = useState('reviewed');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const learnerStage = stageOfGrade(learner?.grade);
  const stageTeachers = teachers.filter((t) => t.enabled
    && (t.stage === learnerStage || t.stage === 'all' || t.id === aiTeacherId)
    && (!subject || t.subject === subject || t.id === aiTeacherId));

  async function submit() {
    if (score !== '' && (Number(score) < 0 || Number(score) > 100)) { setError('分数应在 0-100 之间'); return; }
    setBusy(true); setError('');
    try {
      await api.reviewHomework(assignment.id, { score: score === '' ? null : Number(score), comment, note, status });
      toast('批改已保存');
      onDone();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`批改 · ${assignment.title}`} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
      </div>}>
      <div className="form-grid two">
        <label className="f"><span>分数（0-100）</span>
          <input className="i" type="number" min="0" max="100" value={score} onChange={(e) => setScore(e.target.value)} />
        </label>
        <label className="f"><span>状态</span>
          <Select value={status} onChange={setStatus} ariaLabel="作业状态"
            options={[{ value: 'assigned', label: '待完成' }, { value: 'tutoring', label: '辅导中' }, { value: 'reviewed', label: '已批改' }]} />
        </label>
      </div>
      <label className="f"><span>给孩子的评语</span>
        <textarea className="i" rows={4} value={comment} maxLength={2000}
          placeholder="孩子能看到这段评语。" onChange={(e) => setComment(e.target.value)} />
      </label>
      <label className="f"><span>家长笔记（孩子可见）</span>
        <textarea className="i" rows={4} value={note} maxLength={4000}
          placeholder="记录错因、下一步练习计划等。" onChange={(e) => setNote(e.target.value)} />
      </label>
      {error ? <div className="err" role="alert">{error}</div> : null}
    </Modal>
  );
}

function HomeworkHistoryModal({ assignment, learner, onClose }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setRows(null);
    setError('');
    api.homeworkTutorHistory(learner.id, assignment.id)
      .then((out) => { if (alive) setRows(out.items || []); })
      .catch((e) => { if (alive) setError(e); });
    return () => { alive = false; };
  }, [assignment.id, learner.id, tick]);

  return (
    <Modal title={`AI 辅导记录 · ${assignment.title}`} onClose={onClose} wide
      footer={<div className="modal-actions"><button type="button" className="btn pri mini" onClick={onClose}>关闭</button></div>}>
      {error ? <ErrBox error={error} onRetry={() => setTick((x) => x + 1)} /> : null}
      {!rows && !error ? <Loading text="正在读取辅导记录…" /> : null}
      {rows && !rows.length ? <p className="muted">孩子还没有向 AI 老师请教过这次作业。</p> : null}
      {rows?.map((row) => (
        <div className="homework-chat" key={row.id}>
          <div className="homework-chat-q"><b>孩子问</b><p>{row.question}</p></div>
          <div className="homework-chat-a"><b>{row.teacherName || 'AI 老师'}答</b><div dangerouslySetInnerHTML={{ __html: row.answer?.html || '' }} /></div>
          <span className="muted">{new Date(row.createdAt).toLocaleString('zh-CN')}</span>
        </div>
      ))}
    </Modal>
  );
}


function HomeworkAiEvaluateModal({ assignment, learner, onClose }) {
  const toast = useToast();
  const fileRef = useRef(null);
  const [rows, setRows] = useState(null);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [evaluatingId, setEvaluatingId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setRows(null);
    setError('');
    try {
      const out = await api.homeworkEvaluations(assignment.id);
      setRows(out.items || []);
    } catch (e) { setError(e.message); setRows([]); }
  }, [assignment.id]);

  useEffect(() => { load(); }, [load]);

  function pickFiles(event) {
    const list = Array.from(event.target.files || []).slice(0, 6);
    setFiles(list);
    setError('');
  }

  async function submit() {
    if (!files.length) { setError('请选择至少一张孩子完成的作业照片或 PDF'); return; }
    setBusy(true); setError('');
    try {
      const form = new FormData();
      files.forEach((file) => form.append('photos', file));
      const out = await api.evaluateHomework(assignment.id, form);
      setRows((cur) => [out, ...(cur || [])]);
      setFiles([]);
      if (fileRef.current) fileRef.current.value = '';
      toast('AI 老师已完成评价');
    } catch (e) {
      await load();
      setError(e.message);
    }
    finally { setBusy(false); }
  }

  async function evaluateSubmitted(item) {
    setEvaluatingId(item.id);
    setError('');
    try {
      const out = await api.evaluateHomeworkSubmission(assignment.id, item.id);
      setRows((cur) => (cur || []).map((row) => (row.id === out.id ? out : row)));
      toast('AI 老师已完成评价');
    } catch (e) { setError(e.message); }
    finally { setEvaluatingId(''); }
  }

  return (
    <Modal wide title={`AI 作业评价 · ${assignment.title}`} onClose={onClose}
      footer={<div className="modal-actions"><button type="button" className="btn pri mini" onClick={onClose}>关闭</button></div>}>
      <div className="ai-eval-privacy">
        <IconTeacher size={16} />
        <div>
          <b>仅家长可见</b>
          <span>AI 会结合孩子近期学习情况、作业完成情况、性格特点与题目难度给出参考评分和评价。孩子端不会看到这些内容，只会看到你写的评语和分数。</span>
        </div>
      </div>

      <div className="ai-eval-upload">
        <label className="f">
          <span>孩子完成的作业照片 / PDF</span>
          <input ref={fileRef} className="i" type="file" accept="image/*,application/pdf" multiple onChange={pickFiles} />
          <small>最多 6 张，按顺序提交；请尽量拍清楚、光线均匀。支持 JPG、PNG、WebP 和 PDF。</small>
        </label>
        {files.length ? (
          <div className="ai-eval-picked">
            {files.map((file, i) => <span className="pill" key={`${file.name}-${i}`}>{i + 1}. {file.name}</span>)}
          </div>
        ) : null}
        <div className="ai-eval-submit">
          <span className="muted">{learner.name} · {assignment.subject} · 第 {assignment.questions?.length || 0} 题</span>
          <button type="button" className="btn pri mini" disabled={busy || !files.length} onClick={submit}>
            {busy ? 'AI 正在批改…' : '提交照片并评价'}
          </button>
        </div>
      </div>

      {error ? <div className="err" role="alert">{error}</div> : null}
      {rows === null ? <Loading text="正在读取评价记录…" /> : null}
      {rows && !rows.length ? (
        <div className="card empty-state ai-eval-empty">
          <span className="empty-icon"><IconSparkles size={22} /></span>
          <b>还没有 AI 评价</b>
          <p className="muted">上传孩子完成的作业照片后，AI 老师会给出评分、完成度、优点、问题和下一步建议。</p>
        </div>
      ) : null}

      {rows?.map((item) => (
        <article className="ai-eval-card" key={item.id}>
          <div className="ai-eval-head">
            <div className="grow">
              <div className="pill-row">
                <span className={`pill ${item.submitterRole === 'learner' ? 'ok' : 'pen'}`}>
                  {item.submitterRole === 'learner' ? '孩子提交' : '家长提交'}
                </span>
                <span className="pill">{item.submitterName || '—'}</span>
                {item.status === 'submitted' ? <span className="pill warn">待 AI 评价</span> : (
                  <>
                    <span className="pill pen">AI 参考分 {item.score == null ? '—' : item.score}</span>
                    <span className="pill">{item.difficulty || '难度未判断'}</span>
                    <span className="pill">{item.completion || '完成度未判断'}</span>
                    {item.confidence != null ? <span className="pill">置信度 {item.confidence}%</span> : null}
                  </>
                )}
              </div>
              <p className="muted">
                由 {item.submitterName || '—'} 于 {new Date(item.submittedAt || item.createdAt).toLocaleString('zh-CN', { hour12: false })} 提交
                {item.status === 'evaluated' && item.teacherName ? ` · ${item.teacherName} 评价` : ''}
              </p>
            </div>
            <span className="ai-eval-only">家长专属</span>
          </div>

          {item.files?.length ? (
            <div className="ai-eval-files">
              {item.files.map((file) => (
                <a key={file.index} href={api.homeworkEvaluationFileUrl(assignment.id, item.id, file.index)}
                  target="_blank" rel="noreferrer" className="ai-eval-file">
                  {file.isPdf
                    ? <><IconFile size={18} /><span>{file.name}</span></>
                    : <img src={api.homeworkEvaluationFileUrl(assignment.id, item.id, file.index)} alt={file.name} loading="lazy" />}
                </a>
              ))}
            </div>
          ) : null}

          {item.status === 'submitted' ? (
            <div className="ai-eval-pending">
              <div>
                <b>这份作业还没有 AI 评价</b>
                <span>确认照片清晰后，可以调用同一学段、同学科的 AI 老师批改。</span>
              </div>
              <button type="button" className="btn pri mini" disabled={Boolean(evaluatingId)}
                onClick={() => evaluateSubmitted(item)}>
                <IconSparkles size={13} />{evaluatingId === item.id ? 'AI 正在批改…' : 'AI 评价这份提交'}
              </button>
            </div>
          ) : (
            <div className="ai-eval-body">
              <p className="ai-eval-text">{item.evaluation}</p>
              {item.strengths?.length ? (
                <div className="ai-eval-list ok">
                  <b>做得好的地方</b>
                  <ul>{item.strengths.map((text, i) => <li key={i}>{text}</li>)}</ul>
                </div>
              ) : null}
              {item.issues?.length ? (
                <div className="ai-eval-list warn">
                  <b>需要关注</b>
                  <ul>{item.issues.map((text, i) => <li key={i}>{text}</li>)}</ul>
                </div>
              ) : null}
              {item.suggestion ? <div className="ai-eval-suggestion"><b>下一步建议</b><p>{item.suggestion}</p></div> : null}
            </div>
          )}
        </article>
      ))}
    </Modal>
  );
}
