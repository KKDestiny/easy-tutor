import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  ConfirmDialog, ErrBox, LearnerAvatar, Loading, Select, useToast,
} from '../components.jsx';
import {
  IconAlert, IconBookOpen, IconBooks, IconChevronLeft, IconChevronRight, IconHomework, IconMusic, IconPlay, IconPlus, IconReport, IconSparkles, IconTarget, IconVideo,
} from '../icons.jsx';
import { fmtSeconds } from '../screenTime.js';
import { HOMEWORK_STATUS_LABEL, SEMESTER_GRADES, SEMESTER_TERMS } from '../semester.js';
import ExamReport from './ExamReport.jsx';
import { ExamEditor, ProgressEditor } from './SemesterArchive.jsx';

function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shiftDay(value, days) {
  const [y, m, d] = String(value).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}

function shiftMonth(value, months) {
  const [y, m, d] = String(value || dayKey()).split('-').map(Number);
  const date = new Date(y, m - 1, 1);
  date.setMonth(date.getMonth() + months);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(d || 1, lastDay));
  return dayKey(date);
}

function scrollToSection(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const USAGE_META = [
  { key: 'ai', label: 'AI 提问', icon: IconSparkles },
  { key: 'video', label: '看视频', icon: IconVideo },
  { key: 'audio', label: '听音频', icon: IconMusic },
  { key: 'reading', label: '课外阅读', icon: IconBookOpen },
];

const SEMESTER_OPTIONS = SEMESTER_GRADES.flatMap((grade) => SEMESTER_TERMS.map((term) => ({
  value: `${grade}|${term.value}`,
  label: `${grade}${term.label}`,
})));

export default function LearningReport({
  learner, hideIdentity = false, semesterGrade = '', semesterTerm = '', onSemesterChange = null,
}) {
  const toast = useToast();
  const scope = `learning-report:${learner.id}`;
  const [grade, setGrade] = useUiState(`${scope}:grade`, learner.grade);
  const [term, setTerm] = useUiState(`${scope}:term`, learner.term);
  const activeGrade = semesterGrade || grade;
  const activeTerm = semesterTerm || term;
  const [period, setPeriod] = useUiState(`${scope}:period`, 'month', {
    validate: (value) => ['day', 'week', 'month', 'term', 'range'].includes(value),
  });
  const [anchor, setAnchor] = useUiState(`${scope}:anchor`, () => dayKey());
  const [rangeFrom, setRangeFrom] = useUiState(`${scope}:from`, () => shiftDay(dayKey(), -29));
  const [rangeTo, setRangeTo] = useUiState(`${scope}:to`, () => dayKey());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [examEditor, setExamEditor] = useState(null);
  const [progressBook, setProgressBook] = useState(null);
  const [deleteExam, setDeleteExam] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = period === 'range' ? { from: rangeFrom, to: rangeTo } : { date: anchor };
      const validRange = period !== 'range' || (rangeFrom && rangeTo && rangeFrom <= rangeTo);
      const [report, semester, reading, examAnalysis] = await Promise.all([
        validRange ? api.report(learner.id, period, query) : Promise.resolve(null),
        api.semesterOverview(learner.id, activeGrade, activeTerm),
        api.reading(learner.id).catch(() => []),
        api.examAnalysis(learner.id, { grade: activeGrade, term: activeTerm }).catch(() => null),
      ]);
      setData({ report, semester, reading: reading || [], examAnalysis });
    } catch (e) {
      setData(null);
      setError(e.message);
    } finally { setLoading(false); }
  }, [learner.id, activeGrade, activeTerm, period, anchor, rangeFrom, rangeTo, tick]);

  useEffect(() => { load(); }, [load]);

  async function removeExam() {
    if (!deleteExam) return;
    setDeleting(true);
    try {
      await api.deleteExam(deleteExam.id);
      toast('考试记录已删除');
      setDeleteExam(null);
      setTick((value) => value + 1);
    } catch (e) { toast(e.message); }
    finally { setDeleting(false); }
  }

  const report = data?.report;
  const semester = data?.semester;
  const reading = data?.reading || [];
  const metrics = report?.metrics;
  const usage = report?.usage || { ai: 0, video: 0, audio: 0, reading: 0, totalSeconds: 0 };
  const textbooks = semester?.textbooks || [];
  const exams = semester?.exams || [];
  const examAnalysis = data?.examAnalysis;
  const homework = semester?.homework || { total: 0, reviewed: 0, averageScore: null, bySubject: {}, assignments: [] };
  const comments = semester?.comments || [];

  const totalLessons = textbooks.reduce((sum, book) => sum + (Number(book.totalLessons) || 0), 0);
  const doneLessons = textbooks.reduce((sum, book) => sum + (Number(book.doneLessons) || 0), 0);
  const textbookPct = totalLessons ? Math.round((doneLessons / totalLessons) * 100) : 0;
  const homeworkPct = homework.total ? Math.round((homework.reviewed / homework.total) * 100) : 0;
  const examAvg = semester?.stats?.examAverage;
  const activeReading = reading.filter((book) => book.status === 'ready' && (Number(book.chapter) || 0) < (Number(book.total) || 0));
  const semesterLabel = `${activeGrade}${activeTerm === '上' ? '上学期' : '下学期'}`;
  const periodName = period === 'day' ? '当天' : period === 'week' ? '本周' : period === 'month' ? '本月' : period === 'term' ? semesterLabel : '所选时段';

  const subjectNames = [...new Set([
    ...(semester?.subjects || []),
    ...textbooks.map((book) => book.subject),
    ...exams.flatMap((exam) => (exam.scores || []).map((score) => score.subject)),
    ...Object.keys(homework.bySubject || {}),
  ].filter(Boolean))];
  const subjectRows = subjectNames.map((subject) => {
    const book = textbooks.find((item) => item.subject === subject) || null;
    let latest = null;
    for (const exam of exams) {
      const score = (exam.scores || []).find((item) => item.subject === subject);
      if (score) { latest = { exam, score }; break; }
    }
    return { subject, book, latest, homework: homework.bySubject?.[subject] || { total: 0, reviewed: 0, average: null } };
  });

  const kpis = [
    {
      key: 'book', icon: IconBookOpen, label: '教材完成', tone: 'pen',
      value: totalLessons ? `${textbookPct}%` : '—',
      note: totalLessons ? `已学 ${doneLessons} / ${totalLessons} 课` : '本学期还没有教材',
      progress: textbookPct,
    },
    {
      key: 'homework', icon: IconHomework, label: '作业完成', tone: 'ok',
      value: homework.total ? `${homeworkPct}%` : '—',
      note: homework.total ? `已批改 ${homework.reviewed} / ${homework.total} 份` : '本学期还没有作业',
      progress: homeworkPct,
    },
    {
      key: 'exam', icon: IconReport, label: '考试成绩', tone: 'warm',
      value: examAvg == null ? '—' : `${examAvg}%`,
      note: exams.length ? `${exams.length} 次考试` : '还没有考试成绩',
      progress: examAvg == null ? 0 : examAvg,
    },
    {
      key: 'practice', icon: IconTarget, label: '练习正确率', tone: 'ok',
      value: metrics?.accuracy == null ? '—' : `${metrics.accuracy}%`,
      note: metrics ? `本期练习 ${metrics.practiceTotal} 题` : '本期没有练习',
      progress: metrics?.accuracy == null ? 0 : metrics.accuracy,
    },
    {
      key: 'mistakes', icon: IconAlert, label: '待消化错题', tone: 'warm',
      value: metrics ? `${metrics.mistakesOpen}` : '—',
      note: metrics ? `本期新增 ${metrics.wrongNew} 道` : '暂无数据',
      progress: null,
    },
    {
      key: 'reading', icon: IconBooks, label: '课外阅读', tone: 'blue',
      value: metrics ? `${metrics.readingChapters} 章` : '—',
      note: `${periodName}读完 · ${activeReading.length} 本在读书`,
      progress: null,
    },
    {
      key: 'media', icon: IconPlay, label: '影音时长', tone: 'warm',
      value: fmtSeconds(usage.video + usage.audio),
      note: `视频 ${fmtSeconds(usage.video)} · 音频 ${fmtSeconds(usage.audio)}`,
      progress: null,
    },
    {
      key: 'ai', icon: IconSparkles, label: 'AI 提问', tone: 'pen',
      value: metrics ? `${metrics.questionsAsked} 次` : '—',
      note: `${periodName} AI 使用 ${fmtSeconds(usage.ai)}`,
      progress: null,
    },
  ];

  const maxUsage = Math.max(1, ...USAGE_META.map((item) => usage[item.key] || 0));

  return (
    <div className="report-dashboard">
      <div className="lr-filterbar">
        <div className="lr-filter-period">
          <span className="lr-filter-label">统计区间</span>
          <div className="chips">
            {[['day', '按天'], ['week', '按周'], ['month', '按月'], ['term', '按学期'], ['range', '自定义']].map(([key, label]) => (
              <button key={key} type="button" className={period === key ? 'on' : ''}
                onClick={() => setPeriod(key)}>{label}</button>
            ))}
          </div>
          {period === 'day' ? (
            <div className="lr-date-control">
              <button type="button" className="lr-date-step" aria-label="前一天" title="前一天"
                onClick={() => setAnchor(shiftDay(anchor || dayKey(), -1))}>
                <IconChevronLeft size={15} />
              </button>
              <input className="i" type="date" value={anchor} aria-label="报告日期"
                onChange={(e) => setAnchor(e.target.value || dayKey())} />
              <button type="button" className="lr-date-step" aria-label="后一天" title="后一天"
                onClick={() => setAnchor(shiftDay(anchor || dayKey(), 1))}>
                <IconChevronRight size={15} />
              </button>
            </div>
          ) : null}
          {period === 'week' ? (
            <div className="lr-date-control">
              <button type="button" className="lr-date-step" aria-label="上一周" title="上一周"
                onClick={() => setAnchor(shiftDay(anchor || dayKey(), -7))}>
                <IconChevronLeft size={15} />
              </button>
              <input className="i" type="date" value={anchor} aria-label="所在周"
                onChange={(e) => setAnchor(e.target.value || dayKey())} />
              <button type="button" className="lr-date-step" aria-label="下一周" title="下一周"
                onClick={() => setAnchor(shiftDay(anchor || dayKey(), 7))}>
                <IconChevronRight size={15} />
              </button>
            </div>
          ) : null}
          {period === 'month' ? (
            <div className="lr-date-control">
              <button type="button" className="lr-date-step" aria-label="上个月" title="上个月"
                onClick={() => setAnchor(shiftMonth(anchor || dayKey(), -1))}>
                <IconChevronLeft size={15} />
              </button>
              <input className="i" type="month" value={(anchor || '').slice(0, 7)} aria-label="所在月份"
                onChange={(e) => { if (e.target.value) setAnchor(`${e.target.value}-01`); }} />
              <button type="button" className="lr-date-step" aria-label="下个月" title="下个月"
                onClick={() => setAnchor(shiftMonth(anchor || dayKey(), 1))}>
                <IconChevronRight size={15} />
              </button>
            </div>
          ) : null}
          {period === 'term' ? (
            <Select className="lr-term-select" value={`${activeGrade}|${activeTerm}`}
              ariaLabel="选择学期" options={SEMESTER_OPTIONS}
              onChange={(value) => {
                const [nextGrade, nextTerm] = String(value).split('|');
                if (semesterGrade || semesterTerm) {
                  onSemesterChange?.(nextGrade, nextTerm);
                } else {
                  setGrade(nextGrade);
                  setTerm(nextTerm);
                }
              }} />
          ) : null}
          {period === 'range' ? (
            <div className="lr-date-range">
              <input className="i" type="date" value={rangeFrom} aria-label="开始日期"
                onChange={(e) => setRangeFrom(e.target.value)} />
              <span className="lr-date-sep">至</span>
              <input className="i" type="date" value={rangeTo} aria-label="结束日期"
                onChange={(e) => setRangeTo(e.target.value)} />
            </div>
          ) : null}
          {period !== 'term' && report?.rangeLabel && period !== 'range' ? (
            <span className="pill pen lr-range-pill">{report.rangeLabel}</span>
          ) : null}
        </div>
      </div>

      {loading && !data ? <Loading text="正在生成学习报告…" /> : null}
      {error ? <ErrBox error={error} onRetry={() => setTick((value) => value + 1)} /> : null}

      {data ? (
        <>
          <section className={`lr-hero card${hideIdentity ? ' no-id' : ''}`}>
            {!hideIdentity ? (
              <div className="lr-hero-id">
                <LearnerAvatar learner={learner} />
                <div>
                  <span className="lr-eyebrow">学习统计 · {semester?.semester?.label}</span>
                  <h2>{learner.name}</h2>
                  <p>{learner.edition} · {(semester?.subjects || []).join('、') || '还没有设置学科'}</p>
                </div>
              </div>
            ) : null}
            <div className="lr-hero-summary">
              <span className="pill">{semester?.semester?.label || `${activeGrade}${activeTerm === '上' ? '上学期' : '下学期'}`}</span>
              <p>{report?.summary ? report.summary.replace(/本周期/g, periodName) : '正在汇总这个孩子的学习情况。'}</p>
              <small>报告由本机学习记录汇总，供家长和教师阅读，不构成正式测评。</small>
            </div>
          </section>

          <nav className="lr-jump" aria-label="报告快速定位">
            <span>快速定位</span>
            <button type="button" onClick={() => scrollToSection('lr-subjects')}>学科进度</button>
            <button type="button" onClick={() => scrollToSection('lr-exams')}>成绩单</button>
            <button type="button" onClick={() => scrollToSection('lr-homework')}>作业</button>
            <button type="button" onClick={() => scrollToSection('lr-reading')}>课外阅读</button>
            <button type="button" onClick={() => scrollToSection('lr-usage')}>影音与 AI</button>
            <button type="button" onClick={() => scrollToSection('lr-comments')}>评语</button>
          </nav>

          <div className="lr-kpis">
            {kpis.map((item) => {
              const Icon = item.icon;
              return (
                <div className={`lr-kpi ${item.tone}`} key={item.key}>
                  <span className="lr-kpi-icon"><Icon size={18} /></span>
                  <div className="lr-kpi-copy">
                    <span>{item.label}</span>
                    <b>{item.value}</b>
                    <small>{item.note}</small>
                  </div>
                  {item.progress != null ? (
                    <span className="lr-kpi-bar"><i style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} /></span>
                  ) : null}
                </div>
              );
            })}
          </div>

          <section className="card lr-section" id="lr-subjects">
            <div className="card-head">
              <div><h3>学科进度</h3><p className="muted">教材、最近考试与本学期作业完成情况</p></div>
              <span className="pill">{subjectRows.length} 个学科</span>
            </div>
            <div className="lr-subject-table">
              <div className="lr-subject-row head">
                <span>学科</span><span>教材进度</span><span>最近考试</span><span>本学期作业</span>
              </div>
              {subjectRows.map((row) => {
                const total = Number(row.book?.totalLessons) || 0;
                const done = Number(row.book?.doneLessons) || 0;
                const pct = total ? Math.round((done / total) * 100) : 0;
                return (
                  <div className="lr-subject-row" key={row.subject}>
                    <span className="lr-subject-name"><b>{row.subject}</b>{row.book ? <small>{row.book.title}</small> : <small>未导入教材</small>}</span>
                    <span className="lr-subject-progress">
                      {row.book ? (
                        <>
                          <span><i style={{ width: `${pct}%` }} /></span>
                          <span className="lr-subject-progress-meta">
                            <em>{done}/{total} 课 · {pct}%</em>
                            <button type="button" onClick={() => setProgressBook(row.book)}
                              title="设置这本教材的学习进度" aria-label={`设置${row.subject}教材进度`}>
                              设置进度
                            </button>
                          </span>
                        </>
                      ) : <em className="muted">—</em>}
                    </span>
                    <span className="lr-subject-exam">
                      {row.latest ? (
                        <>
                          <b>{row.latest.score.score}<small> / {row.latest.score.fullScore}</small></b>
                          <em>{row.latest.exam.title}</em>
                        </>
                      ) : <em className="muted">还没有成绩</em>}
                    </span>
                    <span className="lr-subject-work">
                      {row.homework.total ? (
                        <>
                          <b>{row.homework.reviewed}/{row.homework.total} 已批改</b>
                          <em>{row.homework.average == null ? '暂无均分' : `均分 ${row.homework.average}`}</em>
                        </>
                      ) : <em className="muted">没有作业</em>}
                    </span>
                  </div>
                );
              })}
              {!subjectRows.length ? <div className="lr-empty">这个学期还没有可汇总的学科数据。</div> : null}
            </div>
          </section>


          <div className="lr-columns">
            <div className="lr-main-col">
              <section className="card lr-section" id="lr-exams">
                <div className="card-head">
                  <div><h3>成绩单</h3><p className="muted">家长记录，孩子在学习台查看</p></div>
                  <button type="button" className="btn ghost mini" onClick={() => setExamEditor({ create: true })}>
                    <IconPlus size={13} />记录考试
                  </button>
                </div>
                {examAnalysis ? (
                  <div style={{ marginBottom: 16, padding: '10px 12px', border: '1px solid var(--line)', borderRadius: 10 }}>
                    <div className="row" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
                      <span className="pill pen">成绩分析</span>
                      <p className="muted" style={{ margin: 0, lineHeight: 1.7 }}>{examAnalysis.summary}</p>
                    </div>
                    <div className="row" style={{ gap: 18, flexWrap: 'wrap', marginBottom: 8 }}>
                      <span><b>{examAnalysis.coverage.exams}</b> <span className="muted">次考试</span></span>
                      <span><b>{examAnalysis.overall.latest ? `${examAnalysis.overall.latest.average}%` : '—'}</b> <span className="muted">最近平均</span></span>
                      <span><b>{examAnalysis.coverage.openMistakes}</b> <span className="muted">道错题待掌握</span></span>
                      <span className="muted">置信度 {examAnalysis.coverage.confidence === 'high' ? '高' : examAnalysis.coverage.confidence === 'medium' ? '中' : '低'}</span>
                    </div>
                    {examAnalysis.findings?.slice(0, 4).map((item, index) => (
                      <div className="row" key={`${item.title}-${index}`} style={{ alignItems: 'flex-start' }}>
                        <span className={`pill ${item.kind === 'strength' ? 'ok' : item.kind === 'risk' ? 'mark' : ''}`}>
                          {item.kind === 'strength' ? '优势' : item.kind === 'risk' ? '需关注' : '数据'}
                        </span>
                        <div className="grow">
                          <div style={{ fontSize: '.8rem' }}><b>{item.title}</b></div>
                          <div className="muted" style={{ fontSize: '.72rem', lineHeight: 1.6 }}>{item.detail}</div>
                        </div>
                      </div>
                    ))}
                    {examAnalysis.recommendations?.length ? (
                      <div className="hint" style={{ marginTop: 6 }}>{examAnalysis.recommendations[0]}</div>
                    ) : null}
                  </div>
                ) : null}
                {exams.length ? (
                  <ExamReport exams={exams}
                    onEdit={(exam) => setExamEditor({ exam })}
                    onDelete={(exam) => setDeleteExam(exam)} />
                ) : <div className="lr-empty">这个学期还没有考试成绩。</div>}
              </section>

              <section className="card lr-section" id="lr-homework">
                <div className="card-head">
                  <div><h3>作业情况</h3><p className="muted">本学期共 {homework.total} 份，已批改 {homework.reviewed} 份</p></div>
                  {homework.averageScore != null ? <span className="pill ok">均分 {homework.averageScore}</span> : null}
                </div>
                <div className="lr-progress-line">
                  <span><i style={{ width: `${homeworkPct}%` }} /></span>
                  <em>{homeworkPct}% 已完成批改</em>
                </div>
                {homework.assignments.length ? (
                  <div className="lr-work-list">
                    {homework.assignments.map((item) => (
                      <div className="lr-work-row" key={item.id}>
                        <span className={`lr-work-dot ${item.status === 'reviewed' ? 'ok' : ''}`}><IconHomework size={13} /></span>
                        <div><b>{item.title}</b><span>{item.subject} · {item.dueDate}</span></div>
                        <span className={`pill ${item.status === 'reviewed' ? 'ok' : item.status === 'tutoring' ? 'pen' : ''}`}>
                          {HOMEWORK_STATUS_LABEL[item.status] || item.status}
                        </span>
                        {item.score != null ? <b className="lr-work-score">{item.score}</b> : null}
                      </div>
                    ))}
                  </div>
                ) : <div className="lr-empty">本学期还没有作业记录。</div>}
              </section>
            </div>

            <aside className="lr-side-col">
              <section className="card lr-section" id="lr-usage">
                <div className="card-head">
                  <div><h3>影音与 AI</h3><p className="muted">{periodName}实际使用</p></div>
                  <span className="pill">{fmtSeconds(usage.totalSeconds)}</span>
                </div>
                <div className="lr-usage-list">
                  {USAGE_META.map((item) => {
                    const Icon = item.icon;
                    const seconds = usage[item.key] || 0;
                    return (
                      <div className="lr-usage-row" key={item.key}>
                        <span className="lr-usage-icon"><Icon size={15} /></span>
                        <div className="lr-usage-main">
                          <div><b>{item.label}</b><span>{fmtSeconds(seconds)}</span></div>
                          <span><i style={{ width: `${Math.round((seconds / maxUsage) * 100)}%` }} /></span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="lr-note">只统计实际提问、播放和阅读时间，打开页面不计时。</p>
              </section>

              <section className="card lr-section" id="lr-reading">
                <div className="card-head">
                  <div><h3>课外阅读</h3><p className="muted">{periodName}读完 {metrics?.readingChapters || 0} 章</p></div>
                  <span className="pill">{activeReading.length} 本在读书</span>
                </div>
                {reading.length ? (
                  <div className="lr-reading-list">
                    {reading.filter((book) => book.status === 'ready').slice(0, 5).map((book) => {
                      const total = Number(book.total) || 0;
                      const chapter = Number(book.chapter) || 0;
                      const pct = total ? Math.round((chapter / total) * 100) : 0;
                      return (
                        <div className="lr-reading-row" key={book.id}>
                          <span className="lr-reading-cover" style={{ background: book.color || 'var(--pen)' }}>{book.title.slice(0, 1)}</span>
                          <div><b>{book.title}</b><span>{book.author || book.band} · {chapter}/{total} 章</span>
                            <span className="lr-reading-bar"><i style={{ width: `${pct}%` }} /></span>
                          </div>
                          <em>{pct}%</em>
                        </div>
                      );
                    })}
                  </div>
                ) : <div className="lr-empty">书架里还没有可阅读的书。</div>}
              </section>

              <section className="card lr-section" id="lr-comments">
                <div className="card-head">
                  <div><h3>评语</h3><p className="muted">来自考试成绩记录</p></div>
                  <span className="pill">{comments.length} 条</span>
                </div>
                {comments.length ? (
                  <div className="lr-comment-list">
                    {comments.map((comment, index) => (
                      <div className={`lr-comment ${comment.kind}`} key={`${comment.examId}-${comment.kind}-${index}`}>
                        <div><span>{comment.label}</span><small>{comment.examTitle}</small></div>
                        <p>{comment.text}</p>
                      </div>
                    ))}
                  </div>
                ) : <div className="lr-empty">还没有家长或老师评语。</div>}
              </section>
            </aside>
          </div>
        </>
      ) : null}

      {examEditor ? (
        <ExamEditor learner={learner} grade={activeGrade} term={activeTerm}
          exam={examEditor.exam} subjects={semester?.subjects || []}
          onClose={() => setExamEditor(null)}
          onSaved={() => { setExamEditor(null); setTick((value) => value + 1); }} />
      ) : null}

      {progressBook ? (
        <ProgressEditor learner={learner} book={progressBook}
          onClose={() => setProgressBook(null)}
          onSaved={() => { setProgressBook(null); setTick((value) => value + 1); }} />
      ) : null}

      {deleteExam ? (
        <ConfirmDialog title="删除考试记录" danger busy={deleting}
          message={`删除「${deleteExam.title}」？该次考试的所有学科成绩与评语会一起删除，无法恢复。`}
          confirmText="删除"
          onCancel={() => { if (!deleting) setDeleteExam(null); }}
          onConfirm={removeExam} />
      ) : null}
    </div>
  );
}
