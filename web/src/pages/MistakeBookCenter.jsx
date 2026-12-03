import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, Select, useToast } from '../components.jsx';
import {
  IconBookOpen, IconChevronLeft, IconCheckCircle, IconPlus, IconTrash, IconUpload,
} from '../icons.jsx';
import { SEMESTER_GRADES, SEMESTER_TERMS, semesterLabel } from '../semester.js';

const COVER_TONES = [
  'linear-gradient(135deg, #e8a24c, #b86b2d)',
  'linear-gradient(135deg, #67a8a2, #356f73)',
  'linear-gradient(135deg, #7895d4, #4f63a6)',
  'linear-gradient(135deg, #bd7f9f, #875070)',
  'linear-gradient(135deg, #8fa96a, #5b773d)',
];
const DEFAULT_SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治', '健康', '语言', '社会', '科学探究', '艺术'];

function toneOf(book) {
  const text = String(book?.subject || '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) % 997;
  return COVER_TONES[hash % COVER_TONES.length];
}

function readCover(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 800;
        canvas.height = 600;
        const ctx = canvas.getContext('2d');
        const scale = Math.max(800 / image.width, 600 / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        ctx.drawImage(image, (800 - width) / 2, (600 - height) / 2, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      } catch (e) {
        reject(e);
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
    image.src = url;
  });
}

export function MistakeCover({ book, detail = false }) {
  return (
    <span className={`mistake-cover${detail ? ' detail' : ''}`} style={book?.cover ? undefined : { background: toneOf(book) }}>
      {book?.cover ? <img src={book.cover} alt="" /> : (
        <>
          <IconBookOpen size={detail ? 30 : 22} />
          <b>{book?.subject || '错题集'}</b>
          <span>{book ? semesterLabel(book.grade, book.term) : ''}</span>
        </>
      )}
    </span>
  );
}

function CreateBookModal({ learner, subjects, onClose, onCreated }) {
  const toast = useToast();
  const [subject, setSubject] = useState(subjects[0] || '语文');
  const [grade, setGrade] = useState(learner.grade || SEMESTER_GRADES[0]);
  const [term, setTerm] = useState(learner.term || '上');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const options = [...new Set([...subjects, ...DEFAULT_SUBJECTS])].map((value) => ({ value, label: value }));

  async function create() {
    setBusy(true);
    try {
      const out = await api.createMistakeBook(learner.id, {
        subject, grade, term, title: title.trim() || undefined,
      });
      toast('错题集已创建');
      onCreated(out);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="新建错题集" onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={create}>{busy ? '创建中…' : '创建'}</button>
      </div>}>
      <label className="f"><span>学科</span><Select value={subject} onChange={setSubject} ariaLabel="错题集学科" options={options} /></label>
      <div className="grid2">
        <label className="f"><span>年级</span><Select value={grade} onChange={setGrade} ariaLabel="错题集年级"
          options={SEMESTER_GRADES.map((value) => ({ value, label: value }))} /></label>
        <label className="f"><span>学期</span><Select value={term} onChange={setTerm} ariaLabel="错题集学期" options={SEMESTER_TERMS} /></label>
      </div>
      <label className="f"><span>名称（选填）</span>
        <input className="i" value={title} maxLength={80} placeholder={`默认：${subject}错题集`}
          onChange={(e) => setTitle(e.target.value)} />
      </label>
    </Modal>
  );
}

function AddEntryModal({ book, onClose, onSaved }) {
  const toast = useToast();
  const [stem, setStem] = useState('');
  const [explanation, setExplanation] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!stem.trim()) { toast('请填写题目内容'); return; }
    setBusy(true);
    try {
      await api.addMistakeEntry(book.id, {
        stem: stem.trim(), explanation: explanation.trim(), note: note.trim(),
      });
      toast('错题已加入');
      onSaved();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`添加错题 · ${book.title}`} onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={save}>{busy ? '保存中…' : '加入错题集'}</button>
      </div>}>
      <label className="f"><span>题目内容</span>
        <textarea className="i" rows={5} value={stem} maxLength={8000}
          placeholder="把题目抄下来，或写下题目在试卷上的位置…" onChange={(e) => setStem(e.target.value)} />
      </label>
      <label className="f"><span>正确答案 / 解析（选填）</span>
        <textarea className="i" rows={3} value={explanation} maxLength={8000}
          onChange={(e) => setExplanation(e.target.value)} />
      </label>
      <label className="f"><span>我的提醒（选填）</span>
        <textarea className="i" rows={2} value={note} maxLength={4000}
          placeholder="例如：单位没有统一，下次先圈单位。" onChange={(e) => setNote(e.target.value)} />
      </label>
    </Modal>
  );
}

export default function MistakeBookCenter({ learner, initialBookId = '', onClose }) {
  const toast = useToast();
  const fileRef = useRef(null);
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [subject, setSubject] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [selected, setSelected] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [deleteEntryId, setDeleteEntryId] = useState('');

  const subjects = useMemo(() => {
    const learnerSubjects = (learner.subjects || [])
      .filter((item) => item.on !== false)
      .map((item) => item.label || item.key);
    const base = [...new Set([
      ...books.map((book) => book.subject),
      ...learnerSubjects,
    ].filter(Boolean))];
    return base.length ? base : DEFAULT_SUBJECTS;
  }, [books, learner.subjects]);

  const loadBooks = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const out = await api.mistakeBooks(learner.id);
      setBooks(out.books || []);
      return out.books || [];
    } catch (e) {
      setError(e.message);
      return [];
    } finally { setLoading(false); }
  }, [learner.id]);

  const openBook = useCallback(async (id) => {
    if (!id) return;
    setSelectedId(id);
    setDetailLoading(true);
    try {
      const out = await api.mistakeBook(id);
      setSelected(out);
    } catch (e) {
      toast(e.message);
      setSelectedId('');
      setSelected(null);
    } finally { setDetailLoading(false); }
  }, [toast]);

  useEffect(() => {
    loadBooks().then((list) => {
      if (initialBookId && list.some((book) => book.id === initialBookId)) openBook(initialBookId);
    });
  }, [initialBookId, loadBooks, openBook]);

  useEffect(() => { setDeleteEntryId(''); }, [selectedId]);

  const shown = subject ? books.filter((book) => book.subject === subject) : books;

  async function chooseCover(file) {
    if (!file || !selected?.book) return;
    setCoverBusy(true);
    try {
      const cover = await readCover(file);
      const out = await api.updateMistakeBook(selected.book.id, { cover });
      setSelected((cur) => cur ? { ...cur, book: out } : cur);
      setBooks((list) => list.map((book) => (book.id === out.id ? out : book)));
      toast('封面已更新');
    } catch (e) { toast(e.message || '封面设置失败'); }
    finally {
      setCoverBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function toggleMastered(entry) {
    try {
      const next = !entry.mastered;
      await api.updateMistakeEntry(entry.id, { mastered: next });
      setSelected((cur) => cur ? {
        ...cur,
        entries: cur.entries.map((item) => (item.id === entry.id ? { ...item, mastered: next } : item)),
      } : cur);
      const out = await api.mistakeBooks(learner.id);
      setBooks(out.books || []);
    } catch (e) { toast(e.message); }
  }

  async function saveNote(entry, note) {
    if (note === entry.note) return;
    try {
      await api.updateMistakeEntry(entry.id, { note });
      setSelected((cur) => cur ? {
        ...cur,
        entries: cur.entries.map((item) => (item.id === entry.id ? { ...item, note } : item)),
      } : cur);
    } catch (e) { toast(e.message); }
  }

  async function removeEntry(entry) {
    if (deleteEntryId !== entry.id) { setDeleteEntryId(entry.id); return; }
    try {
      await api.deleteMistakeEntry(entry.id);
      setSelected((cur) => cur ? { ...cur, entries: cur.entries.filter((item) => item.id !== entry.id) } : cur);
      setDeleteEntryId('');
      const out = await api.mistakeBooks(learner.id);
      setBooks(out.books || []);
      toast('错题已移除');
    } catch (e) { toast(e.message); }
  }

  async function reloadDetail() {
    setAddOpen(false);
    if (selectedId) await openBook(selectedId);
  }

  return (
    <>
      <Modal wide title="我的错题集" onClose={onClose}
        sheetClassName="mistake-sheet"
        bodyClassName="mistake-body"
        sheetStyle={{ height: 'min(760px, 90vh)' }}
        bodyStyle={{ padding: 0, overflow: 'hidden', flex: 1, minHeight: 0, display: 'flex' }}>
        <div className="mistake-center">
          {selectedId ? (
            <div className="mistake-detail">
              <div className="mistake-detail-bar">
                <button type="button" className="btn ghost mini"
                  onClick={() => { setSelectedId(''); setSelected(null); }}>
                  <IconChevronLeft size={14} />全部错题集
                </button>
                <span className="spacer" />
                {selected?.book ? (
                  <button type="button" className="btn ghost mini" disabled={coverBusy}
                    onClick={() => fileRef.current?.click()}>
                    <IconUpload size={13} />{coverBusy ? '处理中…' : '设置封面'}
                  </button>
                ) : null}
              </div>
              <input ref={fileRef} type="file" accept="image/*" hidden
                onChange={(e) => chooseCover(e.target.files?.[0])} />
              {detailLoading || !selected ? <div className="mistake-loading"><Loading text="正在打开错题集…" /></div> : (
                <div className="mistake-detail-scroll">
                  <div className="mistake-book-head">
                    <MistakeCover book={selected.book} detail />
                    <div className="mistake-book-headcopy">
                      <h3>{selected.book.title}</h3>
                      <p>{selected.book.subject} · {semesterLabel(selected.book.grade, selected.book.term)}</p>
                      <div className="chips">
                        <span className="pill pen">{selected.entries.length} 道错题</span>
                        <span className="pill warn">{selected.entries.filter((entry) => !entry.mastered).length} 道待消化</span>
                        <span className="pill ok">{selected.entries.filter((entry) => entry.mastered).length} 道已掌握</span>
                      </div>
                    </div>
                  </div>
                  <div className="mistake-entry-toolbar">
                    <b>错题明细</b>
                    <span className="muted">答错的练习题会自动收进来，只有你自己能看到。</span>
                    <span className="spacer" />
                    <button type="button" className="btn ghost mini" onClick={() => setAddOpen(true)}>
                      <IconPlus size={13} />手动添加
                    </button>
                  </div>
                  {selected.entries.length ? (
                    <div className="mistake-entry-list">
                      {selected.entries.map((entry, index) => (
                        <article className={`mistake-entry${entry.mastered ? ' mastered' : ''}`} key={entry.id}>
                          <div className="mistake-entry-head">
                            <span className="mistake-entry-index">{index + 1}</span>
                            <span className="pill warn">错了 {entry.wrongCount} 次</span>
                            <span className="muted">最近 {new Date(entry.lastWrongAt).toLocaleDateString('zh-CN')}</span>
                            <span className="spacer" />
                            <button type="button" className={`btn ${entry.mastered ? 'ghost' : 'ok'} mini`}
                              onClick={() => toggleMastered(entry)}>
                              <IconCheckCircle size={13} />{entry.mastered ? '重新标记' : '已掌握'}
                            </button>
                          </div>
                          <p className="mistake-stem">{entry.stem}</p>
                          {entry.options.length ? (
                            <div className="mistake-options">
                              {entry.options.map((option, optionIndex) => {
                                const cls = optionIndex === entry.answerIndex ? ' ok' : (optionIndex === entry.chosenIndex ? ' no' : '');
                                return (
                                  <div className={`mistake-option${cls}`} key={optionIndex}>
                                    <span>{String.fromCharCode(65 + optionIndex)}</span>
                                    <b>{option}</b>
                                    {optionIndex === entry.answerIndex ? <em>正确答案</em> : null}
                                    {optionIndex === entry.chosenIndex && optionIndex !== entry.answerIndex ? <em>当时选择</em> : null}
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                          {entry.explanation ? (
                            <div className="mistake-explanation"><b>解析</b><p>{entry.explanation}</p></div>
                          ) : null}
                          <label className="mistake-note">
                            <span>我的提醒</span>
                            <textarea className="i" defaultValue={entry.note} maxLength={4000}
                              placeholder="这道题错在哪？下次先做什么？"
                              onBlur={(e) => saveNote(entry, e.target.value)} />
                          </label>
                          <div className="mistake-entry-foot">
                            <span>离开输入框后自动保存笔记</span>
                            <span className="spacer" />
                            <button type="button" className={`btn ghost mini${deleteEntryId === entry.id ? ' danger' : ''}`}
                              onClick={() => removeEntry(entry)}>
                              <IconTrash size={13} />{deleteEntryId === entry.id ? '确认删除' : '删除'}
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="semester-empty">这个错题集还是空的。练习中答错的题会自动收进来，也可以手动添加。</div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="mistake-library">
              <div className="mistake-library-head">
                <div>
                  <b>按学科整理</b>
                  <span>选择学科可以串起这个学科所有学期的错题集</span>
                </div>
                <span className="spacer" />
                <button type="button" className="btn ghost mini" onClick={() => setCreateOpen(true)}>
                  <IconPlus size={13} />新建错题集
                </button>
              </div>
              <div className="chips mistake-subject-tabs">
                <button type="button" className={!subject ? 'on' : ''} onClick={() => setSubject('')}>全部学科</button>
                {subjects.map((item) => (
                  <button type="button" key={item} className={subject === item ? 'on' : ''}
                    onClick={() => setSubject(item)}>{item}</button>
                ))}
              </div>
              {loading ? <div className="mistake-loading"><Loading text="正在读取错题集…" /></div> : null}
              {!loading && error ? <div className="semester-empty">{error}</div> : null}
              {!loading && !error && !shown.length ? (
                <div className="semester-empty">
                  还没有错题集。练习中答错会自动生成；也可以点「新建错题集」先建一本。
                </div>
              ) : null}
              <div className="mistake-book-grid">
                {shown.map((book) => (
                  <button type="button" className="mistake-book-card" key={book.id} onClick={() => openBook(book.id)}>
                    <MistakeCover book={book} />
                    <span className="mistake-book-copy">
                      <b>{book.title}</b>
                      <span>{semesterLabel(book.grade, book.term)}</span>
                      <span>{book.entryCount} 道错题 · {book.openCount} 道待消化</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {createOpen ? (
        <CreateBookModal learner={learner} subjects={subjects} onClose={() => setCreateOpen(false)}
          onCreated={async (book) => {
            setCreateOpen(false);
            const list = await loadBooks();
            if (list.some((item) => item.id === book.id)) openBook(book.id);
          }} />
      ) : null}

      {addOpen && selected?.book ? (
        <AddEntryModal book={selected.book} onClose={() => setAddOpen(false)} onSaved={reloadDetail} />
      ) : null}
    </>
  );
}
