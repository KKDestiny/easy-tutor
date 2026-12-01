import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { ErrBox, Loading, Select } from '../components.jsx';
import { IconArrowRight, IconBookOpen, IconCalendar, IconCheckCircle } from '../icons.jsx';
import {
  HOMEWORK_STATUS_LABEL, SEMESTER_GRADES, SEMESTER_TERMS, semesterLabel,
} from '../semester.js';
import ExamReport from './ExamReport.jsx';
import { MistakeCover } from './MistakeBookCenter.jsx';

export default function KidSemester({ learner, onOpenMistakes }) {
  const scope = `kid:${learner.id}:semester`;
  const [grade, setGrade] = useUiState(`${scope}:grade`, learner.grade || SEMESTER_GRADES[0], {
    validate: (value) => SEMESTER_GRADES.includes(value),
  });
  const [term, setTerm] = useUiState(`${scope}:term`, learner.term || '上', {
    validate: (value) => ['上', '下'].includes(value),
  });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.semesterOverview(learner.id, grade, term));
    } catch (e) {
      setError(e.message);
      setData(null);
    } finally { setLoading(false); }
  }, [learner.id, grade, term]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <div className="section-head">
        <div>
          <h2>学期档案</h2>
          <p>把每个学期的课本、成绩单、错题集、评语和作业收在一起。错题集只有你自己能看到。</p>
        </div>
        <span className="pill">{semesterLabel(grade, term)}</span>
      </div>

      <div className="semester-toolbar kid-semester-toolbar">
        <span className="semester-toolbar-label">查看学期</span>
        <Select value={grade} onChange={setGrade} ariaLabel="选择年级"
          options={SEMESTER_GRADES.map((value) => ({ value, label: value }))} />
        <Select value={term} onChange={setTerm} ariaLabel="选择学期" options={SEMESTER_TERMS} />
        <span className="spacer" />
        {onOpenMistakes ? (
          <button type="button" className="btn ghost mini" onClick={() => onOpenMistakes('')}>
            <IconBookOpen size={14} />我的错题集
          </button>
        ) : null}
      </div>

      {error ? <ErrBox error={error} onRetry={load} /> : null}
      {loading && !data ? <Loading text="正在整理这个学期…" /> : null}

      {data ? (
        <>
          <section className="card kid-semester-hero">
            <span className="kid-semester-icon"><IconCalendar size={22} /></span>
            <div>
              <h3>{data.semester.label}</h3>
              <p>{learner.name} · {data.subjects.join('、') || '尚未设置学科'}</p>
            </div>
            <div className="semester-stats">
              <div><span>课本</span><b>{data.stats.textbookCount}</b></div>
              <div><span>考试</span><b>{data.stats.examCount}</b></div>
              <div><span>成绩均分</span><b>{data.stats.examAverage == null ? '—' : `${data.stats.examAverage}%`}</b></div>
              <div><span>作业</span><b>{data.stats.homeworkCount}</b></div>
            </div>
          </section>

          <div className="kid-semester-columns">
            <section className="card">
              <div className="card-head"><h3>成绩单</h3><span className="muted">{data.exams.length} 次考试</span></div>
              {data.exams.length ? <ExamReport exams={data.exams} /> : (
                <div className="semester-empty">这个学期还没有考试成绩。</div>
              )}
            </section>

            <section className="card">
              <div className="card-head"><h3>本学期课本</h3><span className="muted">{data.textbooks.length} 本</span></div>
              {data.textbooks.length ? (
                <div className="semester-book-list">
                  {data.textbooks.map((book) => {
                    const total = book.totalLessons || book.lessons?.length || 0;
                    const done = Number(book.doneLessons) || 0;
                    const percent = total ? Math.round((done / total) * 100) : 0;
                    return (
                      <div className="semester-book-row" key={book.id}>
                        <div className="semester-book-info">
                          <span className="semester-book-subject">{book.subject}</span>
                          <div><b>{book.title}</b><span>{total} 课 · {book.version}</span></div>
                        </div>
                        <span className="semester-book-progress">
                          <em>{done}/{total} 课 · {percent}%</em>
                          <i><span style={{ width: `${percent}%` }} /></i>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : <p className="muted">这个学期还没有导入课本。</p>}
            </section>

            <section className="card">
              <div className="card-head"><h3>本学期作业</h3><span className="muted">已批改 {data.homework.reviewed}/{data.homework.total}</span></div>
              {data.homework.assignments.length ? (
                <div className="semester-work-list">
                  {data.homework.assignments.map((item) => (
                    <div className="semester-work-row" key={item.id}>
                      <div><b>{item.title}</b><span>{item.subject} · {item.dueDate}</span></div>
                      <span className={`pill ${item.status === 'reviewed' ? 'ok' : item.status === 'tutoring' ? 'pen' : ''}`}>
                        {HOMEWORK_STATUS_LABEL[item.status] || item.status}
                      </span>
                      {item.score != null ? <b className="semester-work-score">{item.score}</b> : null}
                    </div>
                  ))}
                </div>
              ) : <p className="muted">这个学期还没有作业记录。</p>}
            </section>

            <section className="card kid-semester-mistakes">
              <div className="card-head">
                <div><h3>我的错题集</h3><p className="muted">只有你能看到</p></div>
                <button type="button" className="btn ghost mini" onClick={() => onOpenMistakes?.('')}>
                  查看全部<IconArrowRight size={13} />
                </button>
              </div>
              {(data.mistakeBooks || []).length ? (
                <div className="kid-mistake-cards">
                  {data.mistakeBooks.map((book) => (
                    <button type="button" className="kid-mistake-card" key={book.id}
                      onClick={() => onOpenMistakes?.(book.id)}>
                      <MistakeCover book={book} />
                      <span><b>{book.title}</b><small>{book.entryCount} 道错题 · {book.openCount} 道待消化</small></span>
                    </button>
                  ))}
                </div>
              ) : <p className="muted">还没有错题集。练习中答错的题会自动收进来。</p>}
            </section>

            <section className="card">
              <div className="card-head"><h3>评语</h3><span className="muted">{data.comments.length} 条</span></div>
              {data.comments.length ? (
                <div className="semester-comment-list">
                  {data.comments.map((comment, index) => (
                    <div className={`semester-comment ${comment.kind}`} key={`${comment.examId}-${comment.kind}-${index}`}>
                      <div><span>{comment.label}</span><small>{comment.examTitle}</small></div>
                      <p>{comment.text}</p>
                    </div>
                  ))}
                </div>
              ) : <p className="muted">家长或老师写下的评语会出现在这里。</p>}
            </section>
          </div>
        </>
      ) : null}
    </>
  );
}
