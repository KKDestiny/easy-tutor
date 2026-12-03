import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ErrBox, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconCalendar, IconChevronRight, IconMessages } from '../icons.jsx';

function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function plainAnswer(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function dayOptionLabel(value, count, today) {
  if (value === today) return `今天 · ${count} 条`;
  return `${value.slice(5)} · ${count} 条`;
}

export default function ChildQA({ learner, grade = '', term = '' }) {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [dates, setDates] = useState([]);
  const [date, setDate] = useState(dayKey());
  const [kind, setKind] = useState('');
  const [subject, setSubject] = useState('');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);
  const today = dayKey();

  useEffect(() => {
    setDate(grade === learner.grade && term === learner.term ? dayKey() : '');
    setSubject('');
  }, [grade, term, learner.grade, learner.term]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.qaList(learner.id, date, kind, { grade, term })
      .then((out) => {
        if (!alive) return;
        setRows(out.items || []);
        setDates(out.dates || []);
      })
      .catch((e) => {
        if (!alive) return;
        setRows([]);
        setDates([]);
        setError(e);
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [learner.id, date, kind, grade, term, tick]);

  const dateOptions = [];
  if (!dates.some((item) => item.date === today)) dateOptions.push({ value: today, label: '今天' });
  for (const item of dates) dateOptions.push({ value: item.date, label: dayOptionLabel(item.date, item.count, today) });
  dateOptions.push({ value: '', label: '全部日期' });

  const subjects = [...new Set(rows.map((row) => row.subject).filter(Boolean))];
  const shown = subject ? rows.filter((row) => row.subject === subject) : rows;
  const emptyTitle = kind === 'homework'
    ? (date === '' ? '还没有作业辅导记录' : '这个时间没有作业辅导记录')
    : kind === 'textbook'
      ? (date === '' ? '还没有课本辅导记录' : '这个时间没有课本辅导记录')
      : date === '' ? '还没有提问记录' : date === today ? '今天还没有提问' : '这一天没有提问记录';

  return (
    <>
      <PageHead icon={IconMessages} title="问答记录" desc={`${learner.name} 问过的每一个问题、回答和引用。`} />
      <div className="qa-filterbar">
        <div className="qa-date-field">
          <span className="qa-filter-label"><IconCalendar size={14} />日期</span>
          <Select className="qa-date-select" value={date}
            onChange={(value) => { setDate(value); setSubject(''); }}
            options={dateOptions} ariaLabel="筛选日期" menuWidth={250} />
        </div>
        <div className="chips qa-kind-chips">
          <button className={!kind ? 'on' : ''} onClick={() => { setKind(''); setSubject(''); }}>全部类型</button>
          <button className={kind === 'textbook' ? 'on' : ''} onClick={() => { setKind('textbook'); setSubject(''); }}>课本辅导</button>
          <button className={kind === 'homework' ? 'on' : ''} onClick={() => { setKind('homework'); setSubject(''); }}>作业辅导</button>
        </div>
        <span className="spacer" />
        <span className="pill pen">{shown.length} 条</span>
      </div>
      <div className="qa-subject-filter">
        <span className="qa-filter-label">科目</span>
        <div className="chips">
          <button className={!subject ? 'on' : ''} onClick={() => setSubject('')}>全部科目</button>
          {subjects.map((item) => <button key={item} className={subject === item ? 'on' : ''} onClick={() => setSubject(item)}>{item}</button>)}
        </div>
      </div>

      {error ? <ErrBox error={error} onRetry={() => setTick((value) => value + 1)} /> : null}
      {loading ? <Loading text="正在读取问答记录…" /> : null}
      {!loading && !error && !shown.length ? (
        <div className="card empty-state">
          <span className="empty-icon"><IconMessages size={22} /></span>
          <b>{emptyTitle}</b>
          <p className="muted">可以切换日期，或等孩子在「问老师」里提问后再查看。</p>
        </div>
      ) : null}
      {!loading && !error && shown.length ? (
        <div className="qa-list">
          {shown.map((item) => (
            <button type="button" className="qa-card" key={item.id} onClick={() => setDetail(item)}>
              <span className="qa-card-body">
                <span className="qa-card-question"><span className="qa-qmark">问</span><b>{item.question}</b></span>
                <span className="qa-card-preview">{plainAnswer(item.answer?.html)}</span>
                <span className="qa-card-meta">
                  <span className={`pill qa-kind ${item.kind === 'homework' ? 'hw' : ''}`}>{item.kind === 'homework' ? '作业辅导' : '课本辅导'}</span>
                  {item.subject ? <span className="pill pen">{item.subject}</span> : null}
                  <span>{new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
                  <span>{item.kind === 'homework' ? `作业 · ${item.homeworkTitle || '未命名作业'}${item.aiTeacherName ? ` · ${item.aiTeacherName}` : ''}` : (item.lessonTitle ? `课时 · ${item.lessonTitle}` : '自由提问')}</span>
                </span>
              </span>
              <IconChevronRight size={16} className="qa-card-arrow" />
            </button>
          ))}
        </div>
      ) : null}

      {detail ? (
        <Modal title="问答详情" onClose={() => setDetail(null)} wide
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button></div>}>
          <div className="qa-detail-meta">
            <span className="pill pen">{learner.name}</span>
            <span className={`pill qa-kind ${detail.kind === 'homework' ? 'hw' : ''}`}>{detail.kind === 'homework' ? '作业辅导' : '课本辅导'}</span>
            {detail.subject ? <span className="pill">{detail.subject}</span> : null}
            <span className="muted">{detail.kind === 'homework' ? `作业 · ${detail.homeworkTitle || '未命名作业'}${detail.aiTeacherName ? ` · AI 老师 ${detail.aiTeacherName}` : ''}` : (detail.lessonTitle ? `课时 · ${detail.lessonTitle}` : '自由提问')}</span>
            <span className="muted">{new Date(detail.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
          </div>
          <div className="qa-turn question"><div className="qa-turn-head"><span className="qa-role">孩子问</span></div><p className="qa-question-full">{detail.question}</p></div>
          <div className="qa-turn answer">
            <div className="qa-turn-head"><span className="qa-role">{detail.kind === 'homework' ? 'AI 老师答' : '老师答'}</span></div>
            <div className="qa-answer-body" dangerouslySetInnerHTML={{ __html: detail.answer?.html || '' }} />
            {detail.answer?.cite ? <span className="cite">引用：{detail.answer.cite}</span> : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
