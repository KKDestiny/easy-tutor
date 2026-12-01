import React from 'react';
import { IconPencil, IconTrash } from '../icons.jsx';
import { examTypeLabel } from '../semester.js';

function averagePercent(exam) {
  const rows = (exam.scores || []).filter((score) => Number(score.fullScore) > 0);
  if (!rows.length) return null;
  return Math.round((rows.reduce((sum, score) => sum + (Number(score.score) / Number(score.fullScore)) * 100, 0) / rows.length) * 10) / 10;
}

export default function ExamReport({ exams = [], onEdit, onDelete }) {
  return (
    <div className="exam-report-list">
      {exams.map((exam) => {
        const avg = averagePercent(exam);
        return (
          <article className="exam-report" key={exam.id}>
            <div className="exam-report-head">
              <span className="pill pen">{exam.typeLabel || examTypeLabel(exam.type)}</span>
              <b>{exam.title}</b>
              <span className="spacer" />
              {exam.examDate ? <span className="exam-report-date">{exam.examDate}</span> : null}
              {avg != null ? <span className="exam-report-avg">平均 {avg}%</span> : null}
              {onEdit || onDelete ? (
                <span className="exam-report-actions">
                  {onEdit ? <button type="button" className="iconbtn" title="编辑考试" aria-label="编辑考试" onClick={() => onEdit(exam)}><IconPencil size={14} /></button> : null}
                  {onDelete ? <button type="button" className="iconbtn danger" title="删除考试" aria-label="删除考试" onClick={() => onDelete(exam)}><IconTrash size={14} /></button> : null}
                </span>
              ) : null}
            </div>
            <div className="exam-score-grid">
              {(exam.scores || []).map((score) => {
                const pct = Number(score.fullScore) > 0 ? Math.min(100, (Number(score.score) / Number(score.fullScore)) * 100) : 0;
                return (
                  <div className="exam-score" key={score.id || `${exam.id}-${score.subject}`}>
                    <div className="exam-score-line">
                      <b>{score.subject}</b>
                      <strong>{score.score}<small> / {score.fullScore}</small></strong>
                    </div>
                    <div className="exam-score-bar"><i style={{ width: `${pct}%` }} /></div>
                  </div>
                );
              })}
            </div>
            {exam.parentComment || exam.teacherComment ? (
              <div className="exam-comments">
                {exam.parentComment ? (
                  <div className="exam-comment parent"><span>家长评语</span><p>{exam.parentComment}</p></div>
                ) : null}
                {exam.teacherComment ? (
                  <div className="exam-comment teacher"><span>老师评语</span><p>{exam.teacherComment}</p></div>
                ) : null}
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
