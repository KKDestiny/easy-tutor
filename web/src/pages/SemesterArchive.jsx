import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  ConfirmDialog, ErrBox, LearnerAvatar, Loading, Modal, Select, useToast,
} from '../components.jsx';
import { IconCheckCircle, IconPlus } from '../icons.jsx';
import {
  EXAM_TYPES, HOMEWORK_STATUS_LABEL, SEMESTER_GRADES, SEMESTER_TERMS, examTypeLabel, semesterLabel,
} from '../semester.js';
import ExamReport from './ExamReport.jsx';

const DEFAULT_SUBJECTS = ['语文', '数学', '英语', '健康', '语言', '社会', '科学探究', '艺术'];

export function ProgressEditor({ learner, book, onClose, onSaved }) {
  const toast = useToast();
  const [completed, setCompleted] = useState(Number(book.doneLessons) || 0);
  const [busy, setBusy] = useState(false);
  const lessons = book.lessons || [];
  const percent = lessons.length ? Math.round((completed / lessons.length) * 100) : 0;
  const nextLesson = completed < lessons.length ? lessons[completed] : null;

  async function save() {
    setBusy(true);
    try {
      await api.setTextbookProgress(learner.id, {
        textbookId: book.id,
        completedLessons: completed,
      });
      toast('教材进度已更新');
      onSaved();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`设置教材进度 · ${book.subject}`} onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy || !lessons.length} onClick={save}>
          {busy ? '保存中…' : '保存进度'}
        </button>
      </div>}>
      <p className="progress-editor-lead">
        <b>{book.title}</b> 共 {lessons.length} 课。直接点击下面的课时即可设置进度：
        这一课及之前的课时标记为已学完，后面的恢复为未完成。
      </p>
      <div className="progress-editor-summary">
        <div className="progress-editor-summary-line">
          <span>当前进度 · 已学完 <b>{completed}</b> / {lessons.length} 课</span>
          <em>{percent}%</em>
        </div>
        <div className="progress-editor-bar"><i style={{ width: `${percent}%` }} /></div>
        <div className="progress-editor-summary-foot">
          <span>{nextLesson ? `下一课：${nextLesson.no} ${nextLesson.title}` : (lessons.length ? '这本教材已全部学完' : '还没有课时')}</span>
          <button type="button" disabled={!completed} onClick={() => setCompleted(0)}>设为尚未开始</button>
        </div>
      </div>
      <div className="progress-editor-preview" role="list">
        {lessons.map((lesson, index) => {
          const done = index < completed;
          const next = index === completed;
          return (
            <button type="button" role="listitem" aria-pressed={done}
              className={`progress-lesson${done ? ' done' : ''}${next ? ' next' : ''}`}
              key={lesson.id} onClick={() => setCompleted(index + 1)}
              title={`设置进度：${lesson.no} ${lesson.title} 及之前已学完`}>
              <span className="progress-lesson-dot">
                {done ? <IconCheckCircle size={14} /> : index + 1}
              </span>
              <b>{lesson.no} {lesson.title}</b>
              <span>{done ? '已学完' : (next ? '下一课' : '未开始')}</span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

export function ExamEditor({ learner, grade, term, exam, subjects, onClose, onSaved }) {
  const toast = useToast();
  const [type, setType] = useState(exam?.type || 'quiz');
  const [title, setTitle] = useState(exam?.title || '');
  const [examDate, setExamDate] = useState(exam?.examDate || '');
  const [parentComment, setParentComment] = useState(exam?.parentComment || '');
  const [teacherComment, setTeacherComment] = useState(exam?.teacherComment || '');
  const [scores, setScores] = useState(() => {
    if (exam?.scores?.length) {
      return exam.scores.map((item) => ({
        subject: item.subject, score: String(item.score), fullScore: String(item.fullScore),
      }));
    }
    const list = (subjects?.length ? subjects : DEFAULT_SUBJECTS).slice(0, 8);
    return list.map((subject) => ({ subject, score: '', fullScore: '100' }));
  });
  const [busy, setBusy] = useState(false);

  const subjectOptions = [...new Set([...(subjects || []), ...scores.map((item) => item.subject), ...DEFAULT_SUBJECTS])]
    .filter(Boolean)
    .map((subject) => ({ value: subject, label: subject }));

  function setScore(index, patch) {
    setScores((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  async function save() {
    if (!title.trim()) { toast('请填写考试名称'); return; }
    const filled = scores
      .filter((row) => String(row.score).trim() !== '')
      .map((row) => ({
        subject: row.subject,
        score: Number(row.score),
        fullScore: Number(row.fullScore) || 100,
      }));
    if (!filled.length) { toast('请至少填写一个学科的成绩'); return; }
    setBusy(true);
    try {
      const body = {
        grade, term, type, title: title.trim(), examDate,
        parentComment: parentComment.trim(), teacherComment: teacherComment.trim(), scores: filled,
      };
      if (exam) await api.updateExam(exam.id, body);
      else await api.createExam(learner.id, body);
      toast(exam ? '考试成绩已更新' : '考试成绩已保存');
      onSaved();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal wide title={`${exam ? '编辑' : '记录'}考试 · ${semesterLabel(grade, term)}`} onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存成绩'}</button>
      </div>}>
      <div className="grid2 exam-editor-top">
        <label className="f"><span>考试类型</span>
          <Select value={type} onChange={setType} ariaLabel="考试类型"
            options={EXAM_TYPES.map((item) => ({ value: item.key, label: item.label }))} />
        </label>
        <label className="f"><span>考试日期</span>
          <input className="i" type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
        </label>
      </div>
      <label className="f"><span>考试名称</span>
        <input className="i" value={title} maxLength={120} placeholder={`例如：${semesterLabel(grade, term)}${examTypeLabel(type)}`}
          onChange={(e) => setTitle(e.target.value)} />
      </label>

      <div className="exam-editor-scores-head">
        <div><b>各科成绩</b><span>满分可按实际试卷修改</span></div>
        <button type="button" className="btn ghost mini"
          onClick={() => setScores((rows) => [...rows, { subject: '其他', score: '', fullScore: '100' }])}>
          <IconPlus size={13} />添加学科
        </button>
      </div>
      <div className="exam-editor-scores">
        {scores.map((row, index) => (
          <div className="exam-editor-score-row" key={`${index}-${row.subject}`}>
            <Select value={row.subject} onChange={(value) => setScore(index, { subject: value })}
              options={subjectOptions} ariaLabel={`第 ${index + 1} 个学科`} />
            <label><span>得分</span><input className="i" type="number" min="0" step="0.5" value={row.score}
              onChange={(e) => setScore(index, { score: e.target.value })} /></label>
            <label><span>满分</span><input className="i" type="number" min="1" step="1" value={row.fullScore}
              onChange={(e) => setScore(index, { fullScore: e.target.value })} /></label>
            <button type="button" className="btn ghost danger mini" disabled={scores.length <= 1}
              onClick={() => setScores((rows) => rows.filter((_, i) => i !== index))}>删除</button>
          </div>
        ))}
      </div>

      <div className="grid2 exam-editor-comments">
        <label className="f"><span>家长评语</span>
          <textarea className="i" rows={3} maxLength={5000} value={parentComment}
            placeholder="家长对这次考试的分析、鼓励或提醒…" onChange={(e) => setParentComment(e.target.value)} />
        </label>
        <label className="f"><span>老师评语</span>
          <textarea className="i" rows={3} maxLength={5000} value={teacherComment}
            placeholder="老师对本次成绩的评语（由家长代为记录）…" onChange={(e) => setTeacherComment(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

export default function SemesterArchive({ learner }) {
  const toast = useToast();
  const [grade, setGrade] = useUiState(`semester:${learner.id}:grade`, learner.grade);
  const [term, setTerm] = useUiState(`semester:${learner.id}:term`, learner.term);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [examEditor, setExamEditor] = useState(null);
  const [progressBook, setProgressBook] = useState(null);
  const [deleteExam, setDeleteExam] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const out = await api.semesterOverview(learner.id, grade, term);
      setData(out);
    } catch (e) {
      setError(e.message);
      setData(null);
    } finally { setLoading(false); }
  }, [learner.id, grade, term]);

  useEffect(() => { load(); }, [load, tick]);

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

  const subjects = data?.subjects || [];

  return (
    <>
      <div className="semester-toolbar">
        <span className="semester-toolbar-label">查看学期</span>
        <Select value={grade} onChange={setGrade} ariaLabel="学期年级"
          options={SEMESTER_GRADES.map((value) => ({ value, label: value }))} />
        <Select value={term} onChange={setTerm} ariaLabel="上下学期"
          options={SEMESTER_TERMS} />
        <span className="spacer" />
        {data ? <span className="pill">{data.stats.textbookCount} 本教材 · {data.stats.examCount} 次考试 · {data.stats.homeworkCount} 份作业</span> : null}
        <button type="button" className="btn pri mini" onClick={() => setExamEditor({ create: true })}>
          <IconPlus size={14} />记录成绩
        </button>
      </div>

      {error ? <ErrBox error={error} onRetry={() => setTick((value) => value + 1)} /> : null}
      {loading && !data ? <Loading text="正在整理学期档案…" /> : null}

          {data ? (
            <>
              <section className="card semester-hero">
                <LearnerAvatar learner={learner} />
                <div className="semester-hero-copy">
                  <h3>{learner.name} · {data.semester.label}</h3>
                  <p>{learner.edition} · {data.subjects.join('、') || '尚未设置学科'}</p>
                </div>
                <div className="semester-stats">
                  <div><span>课本</span><b>{data.stats.textbookCount}</b></div>
                  <div><span>考试</span><b>{data.stats.examCount}</b></div>
                  <div><span>成绩均分</span><b>{data.stats.examAverage == null ? '—' : `${data.stats.examAverage}%`}</b></div>
                  <div><span>作业</span><b>{data.stats.homeworkCount}</b></div>
                  <div><span>已批改</span><b>{data.stats.reviewedCount}</b></div>
                </div>
              </section>

              <div className="semester-columns">
                <section className="card semester-exams">
                  <div className="card-head">
                    <div><h3>成绩单</h3><p className="muted">家长记录，孩子可在学习台查看</p></div>
                    <button type="button" className="btn ghost mini" onClick={() => setExamEditor({ create: true })}>
                      <IconPlus size={13} />记录考试
                    </button>
                  </div>
                  {data.exams.length ? (
                    <ExamReport exams={data.exams}
                      onEdit={(exam) => setExamEditor({ exam })}
                      onDelete={(exam) => setDeleteExam(exam)} />
                  ) : (
                    <div className="semester-empty">这个学期还没有考试成绩，点击「记录考试」开始记录。</div>
                  )}
                </section>

                <div className="semester-side">
                  <section className="card">
                    <div className="card-head"><h3>本学期课本</h3><span className="muted">{data.textbooks.length} 本</span></div>
                    {data.textbooks.length ? (
                      <div className="semester-book-list">
                        {data.textbooks.map((book) => {
                          const total = book.totalLessons || book.lessons?.length || 0;
                          const done = Number(book.doneLessons) || 0;
                          const percent = total ? Math.round((done / total) * 100) : 0;
                          return (
                            <div className="semester-book-row has-action" key={book.id}>
                              <div className="semester-book-info">
                                <span className="semester-book-subject">{book.subject}</span>
                                <div><b>{book.title}</b><span>{total} 课 · {book.version}</span></div>
                              </div>
                              <button type="button" className="btn ghost mini"
                                onClick={() => setProgressBook(book)}>设置进度</button>
                              <span className="semester-book-progress">
                                <em>{done}/{total} 课 · {percent}%</em>
                                <i><span style={{ width: `${percent}%` }} /></i>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    ) : <p className="muted">这个学期还没有导入教材。</p>}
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
                    ) : <p className="muted">考试成绩里填写的家长评语和老师评语会汇总在这里。</p>}
                  </section>
                </div>
              </div>
            </>
          ) : null}

      {examEditor ? (
        <ExamEditor learner={learner} grade={grade} term={term}
          exam={examEditor.exam} subjects={subjects}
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
    </>
  );
}
