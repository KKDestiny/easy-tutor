import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Loading, Meter, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconNotebook, IconRefresh } from '../icons.jsx';

/**
 * 孩子工作台的「备课」页：复用现有 curriculum / textbook-progress /
 * learner-prep API，左侧是学科进度，右侧是该孩子的学科备课。
 */
export default function ChildPlanning({ learner, grade = '', term = '' }) {
  const toast = useToast();
  const planGrade = grade || learner.grade;
  const planTerm = term || learner.term;
  const [curriculum, setCurriculum] = useState([]);
  const [lessons, setLessons] = useState([]);
  const [subject, setSubject] = useState('');
  const [selected, setSelected] = useState('');
  const [card, setCard] = useState(null);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progressBook, setProgressBook] = useState(null);
  const [progressCount, setProgressCount] = useState(0);

  const loadCurriculum = useCallback(async () => {
    try {
      setCurriculum(await api.curriculum(learner.id, { grade: planGrade, term: planTerm }));
    } catch (e) {
      toast(e.message);
      setCurriculum([]);
    }
  }, [learner.id, planGrade, planTerm, toast]);

  const loadLessons = useCallback(async () => {
    if (!subject) {
      setLessons([]);
      setSelected('');
      setLoading(false);
      return;
    }
    try {
      const list = await api.learnerPrepLessons(learner.id, subject, { grade: planGrade, term: planTerm });
      setLessons(list || []);
      setSelected((cur) => (cur && list.some((item) => item.id === cur) ? cur : (list[0]?.id || '')));
    } catch (e) {
      toast(e.message);
      setLessons([]);
    } finally {
      setLoading(false);
    }
  }, [learner.id, subject, planGrade, planTerm, toast]);

  useEffect(() => { loadCurriculum(); }, [loadCurriculum]);
  useEffect(() => { setLoading(true); loadLessons(); }, [loadLessons]);

  const subjects = useMemo(() => [...new Set(curriculum.map((book) => book.subject).filter(Boolean))], [curriculum]);

  useEffect(() => {
    if (!subjects.length) { setSubject(''); return; }
    setSubject((current) => (current && subjects.includes(current) ? current : subjects[0]));
  }, [subjects]);

  useEffect(() => {
    setSelected('');
    setCard(null);
    setNote('');
  }, [subject]);

  useEffect(() => {
    if (!selected) { setCard(null); return undefined; }
    let alive = true;
    api.learnerPrepCard(learner.id, selected)
      .then((out) => { if (alive) { setCard(out); setNote(out?.note || ''); } })
      .catch(() => { if (alive) { setCard(null); setNote(''); } });
    return () => { alive = false; };
  }, [learner.id, selected]);

  const shownLessons = lessons;
  const preparedCount = shownLessons.filter((lesson) => lesson.status !== 'none').length;
  const currentCard = card?.card;
  const lessonGroups = useMemo(() => {
    const books = [];
    for (const lesson of shownLessons) {
      let book = books.find((item) => item.book === lesson.book);
      if (!book) { book = { book: lesson.book, units: [] }; books.push(book); }
      let unit = book.units.find((item) => item.unit === lesson.unit);
      if (!unit) { unit = { unit: lesson.unit, lessons: [] }; book.units.push(unit); }
      unit.lessons.push(lesson);
    }
    return books;
  }, [shownLessons]);

  async function generate() {
    if (!selected) return;
    setBusy(true);
    try {
      const out = await api.learnerPrepGenerate(learner.id, selected, { grade: planGrade, term: planTerm });
      const fresh = await api.learnerPrepCard(learner.id, selected);
      setCard(fresh);
      setNote(fresh?.note || '');
      toast(out.warning
        ? `模型生成失败，已回退本地模板：${out.warning}`.slice(0, 180)
        : `学科备课已生成，引用 ${out.validation?.verified?.length || 0} 条已核对`);
      await loadLessons();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveNote() {
    if (!selected) return;
    try {
      await api.learnerPrepNote(learner.id, selected, note);
      toast('备课备注已保存');
    } catch (e) {
      toast(e.message);
    }
  }

  function openProgress(book) {
    const current = book.lessons.filter((lesson) => lesson.done).length;
    setProgressBook(book);
    setProgressCount(current);
  }

  async function saveProgress() {
    if (!progressBook) return;
    setBusy(true);
    try {
      await api.setTextbookProgress(learner.id, {
        textbookId: progressBook.id,
        completedLessons: Number(progressCount),
      });
      setProgressBook(null);
      toast('学科进度已更新，备课会使用最新进度');
      await loadCurriculum();
      await loadLessons();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead icon={IconNotebook} title="备课" desc={`正在查看 ${planGrade}${planTerm}学期。这个孩子的各学科进度和学科备课按孩子独立保存，不会和其他孩子共用。`} />
      <section className="card child-progress-card">
        <div className="card-head">
          <div><h3>各学科当前进度</h3><p className="hint" style={{ margin: 0 }}>设置最新学到的课时，备课会按这个进度调整。</p></div>
          <span className="pill">{curriculum.length} 本教材</span>
        </div>
        {curriculum.length ? (
          <div className="child-progress-grid">
            {curriculum.map((book) => {
              const done = book.lessons.filter((lesson) => lesson.done).length;
              const next = book.lessons.find((lesson) => !lesson.done) || book.lessons[book.lessons.length - 1];
              const pct = book.totalLessons ? Math.round((done / book.totalLessons) * 100) : 0;
              return (
                <div className="child-progress-item" key={book.id}>
                  <div className="row" style={{ paddingTop: 0 }}>
                    <b className="grow">{book.subject}</b>
                    <span className="pill">{done}/{book.totalLessons} 课</span>
                  </div>
                  <div className="child-progress-title">{next?.title || '还没有课时'}</div>
                  <Meter value={pct} />
                  <div className="row" style={{ paddingBottom: 0 }}>
                    <span className="muted">当前 {pct}% · {book.term}学期</span>
                    <button type="button" className="btn ghost mini" onClick={() => openProgress(book)} disabled={!book.lessons.length}>
                      更新进度
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : <p className="muted">还没有可用教材，请先在「教材管理」导入。</p>}
      </section>

      <div className="prep-grid child-prep-layout" style={{ marginTop: 14 }}>
        <div className="card prep-catalog">
          <div className="card-head">
            <div>
              <h3>{subject ? `${subject}备课` : '学科备课'}</h3>
              <p className="hint" style={{ margin: 0 }}>当前孩子专属 · 已备 {preparedCount}/{shownLessons.length}</p>
            </div>
            <span className="pill ok">仅 {learner.name}</span>
          </div>
          <div className="chips child-prep-subjects">
            {subjects.map((item) => (
              <button key={item} className={subject === item ? 'on' : ''} onClick={() => setSubject(item)}>{item}</button>
            ))}
          </div>
          {!loading && !subjects.length ? <p className="muted">还没有可用教材，请先在「教材管理」导入。</p> : null}
          {subjects.length && (!subject || loading) ? <Loading text="正在读取课时…" /> : null}
          {subject && !loading && !shownLessons.length ? <p className="muted">这个孩子还没有可用课时。</p> : null}
          <div className="child-prep-books">
            {lessonGroups.map((book) => (
              <div className="child-prep-book" key={book.book}>
                <div className="child-prep-book-title">{book.book}</div>
                {book.units.map((unit) => (
                  <div className="child-prep-unit" key={unit.unit}>
                    <div className="child-prep-unit-title">{unit.unit}</div>
                    {unit.lessons.map((lesson) => (
                      <button key={lesson.id} type="button" className={`child-prep-lesson${selected === lesson.id ? ' on' : ''}`}
                        onClick={() => setSelected(lesson.id)}>
                        <span className="child-prep-lesson-no">{lesson.no}</span>
                        <span className="child-prep-lesson-title">{lesson.title}</span>
                        <span className={`pill ${lesson.status === 'verified' ? 'ok' : lesson.status === 'draft' ? 'warn' : ''}`}>
                          {lesson.status === 'verified' ? '已备' : lesson.status === 'draft' ? '待核对' : '未备'}
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div>
          {!selected && !loading ? <div className="card muted">选择左侧一节课，查看或生成这个孩子的学科备课。</div> : null}
          {selected && !currentCard ? (
            <div className="card">
              <p>这节课还没有备课方案。</p>
              <button className="btn pri" type="button" onClick={generate} disabled={busy}>{busy ? '生成中…' : '生成学科备课'}</button>
            </div>
          ) : null}
          {currentCard ? (
            <>
              <div className="card">
                <div className="card-head">
                  <h3>{currentCard.meta?.subject} · {currentCard.meta?.lesson}</h3>
                  <span className="pill pen">{currentCard.meta?.pages}</span>
                </div>
                <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.72rem' }}>
                  生成方式：{card.generatedBy === 'llm' ? '模型' : '本地模板'} · {card.generatedAt ? new Date(card.generatedAt).toLocaleString() : '—'}
                </div>
                <div className="ai" style={{ marginTop: 10 }}><b>目标（一句话）</b><br />{currentCard.objective}</div>
                <div style={{ marginTop: 12 }}>
                  {[['知识', currentCard.goals?.knowledge], ['能力', currentCard.goals?.ability], ['素养', currentCard.goals?.literacy]].map(([key, value]) => (
                    <div className="goal" key={key}><span className="k">{key}</span><span>{value}</span></div>
                  ))}
                  <div className="goal"><span className="k">重点</span><span>{currentCard.key_point}</span></div>
                  <div className="goal"><span className="k">难点</span><span>{currentCard.difficulty}</span></div>
                </div>
              </div>
              <div className="card">
                <div className="card-head"><h3>教学流程</h3><span className="muted">共 {currentCard.total_minutes} 分钟</span></div>
                <div className="flowline">
                  {(currentCard.flow || []).map((step) => (
                    <span key={step.stage}><b>{step.stage}</b><em>{step.minutes} 分钟</em>{step.how}</span>
                  ))}
                </div>
              </div>
              <div className="card">
                <div className="card-head"><h3>引用核对</h3><span className={`pill ${card.status === 'verified' ? 'ok' : 'warn'}`}>{card.status === 'verified' ? '全部已核对' : '有引用待核对'}</span></div>
                {(card.citations || []).map((citation, index) => (
                  <div key={index} className="quote" style={{ marginTop: index ? 8 : 0 }}>
                    <b>{citation.kind === 'standard' ? citation.ref : `教材第 ${citation.page} 页`}</b>
                    <p>{citation.quote}</p>
                    <span className={`pill ${citation.ok ? 'ok' : 'warn'}`}>{citation.ok ? '已核对' : '待核对'}</span>
                  </div>
                ))}
              </div>
              <div className="card">
                <div className="card-head"><h3>我的备注</h3></div>
                <textarea className="i" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：先复习上一单元的关键方法，再看本课例题…" />
                <div className="chips" style={{ marginTop: 10 }}>
                  <button className="btn pri mini" type="button" onClick={saveNote}>保存备注</button>
                  <button className="btn ghost mini" type="button" onClick={generate} disabled={busy}><IconRefresh size={13} />{busy ? '生成中…' : '重新生成'}</button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {progressBook ? (
        <Modal title={`更新${progressBook.subject}进度`} onClose={() => { if (!busy) setProgressBook(null); }}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setProgressBook(null)} disabled={busy}>取消</button><button className="btn pri mini" onClick={saveProgress} disabled={busy}>{busy ? '保存中…' : '保存进度'}</button></div>}>
          <p className="hint">选择这个孩子已经学到第几课，保存后会同步到备课和学科进度。</p>
          <label className="f"><span>最新进度</span>
            <Select
              value={String(progressCount)}
              onChange={(value) => setProgressCount(Number(value))}
              options={progressBook.lessons.map((lesson, index) => ({ value: String(index + 1), label: `第 ${index + 1} 课 · ${lesson.title}` })).concat([{ value: '0', label: '未开始' }])}
              ariaLabel="最新进度"
            />
          </label>
        </Modal>
      ) : null}
    </>
  );
}
