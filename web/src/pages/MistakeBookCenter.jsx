import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, Select, useConfirm, useToast } from '../components.jsx';
import {
  IconBookOpen, IconCamera, IconChevronLeft, IconCheckCircle, IconPlus, IconTrash, IconUpload,
} from '../icons.jsx';
import { GROUPED_GRADE_OPTIONS, SEMESTER_GRADES, SEMESTER_TERMS, semesterLabel } from '../semester.js';
import '../mistakeBook.css';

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
          options={GROUPED_GRADE_OPTIONS} /></label>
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

function PhotoEntryModal({ book, onClose, onSaved }) {
  const toast = useToast();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [stem, setStem] = useState('');
  const [note, setNote] = useState('');
  const [ocrText, setOcrText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function choose(next) {
    if (!next) return;
    if (preview) URL.revokeObjectURL(preview);
    setFile(next);
    setPreview(URL.createObjectURL(next));
  }

  async function save() {
    if (!file) { toast('请先拍照或选择照片'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      if (stem.trim()) form.append('stem', stem.trim());
      if (note.trim()) form.append('note', note.trim());
      const out = await api.addMistakePhoto(book.id, form);
      if (out.ocr) setOcrText(out.ocr);
      toast(out.ocr ? '照片已加入，已自动识别文字' : '照片已加入错题集，可再补充题目文字');
      onSaved();
    } catch (e) { toast(e.message || '照片上传失败'); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`拍照录入 · ${book.title}`} onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy || !file} onClick={save}>
          {busy ? '识别中…' : '加入错题集'}
        </button>
      </div>}>
      <button type="button" className="mistake-photo-picker" onClick={() => inputRef.current?.click()}>
        {preview ? <img src={preview} alt="错题照片预览" /> : (
          <>
            <IconCamera size={26} />
            <b>拍照或选择错题照片</b>
            <span>支持 JPG / PNG / WebP；有文字识别时会自动填入题目</span>
          </>
        )}
      </button>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => choose(e.target.files?.[0])} />
      {ocrText ? <p className="hint">已识别到：{ocrText.slice(0, 200)}</p> : null}
      <label className="f"><span>题目文字（选填，识别失败时建议填写）</span>
        <textarea className="i" rows={4} value={stem} maxLength={8000}
          placeholder="照片里的题目、答案或批改情况，可以手动补一句…"
          onChange={(e) => setStem(e.target.value)} />
      </label>
      <label className="f"><span>我的提醒（选填）</span>
        <textarea className="i" rows={2} value={note} maxLength={4000}
          placeholder="例如：这题错在看错单位。" onChange={(e) => setNote(e.target.value)} />
      </label>
    </Modal>
  );
}

function ChildDocUploadModal({ onClose, onSaved }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!file) { toast('请选择要上传的资料'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('scopeType', 'student');
      if (title.trim()) form.append('title', title.trim());
      if (subject.trim()) form.append('subject', subject.trim());
      form.append('audienceGrades', '[]');
      await api.kbUploadDocument(form);
      toast('资料已加入我的知识库');
      onSaved();
    } catch (e) { toast(e.message || '上传失败'); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="上传我的资料" onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={save}>{busy ? '解析中…' : '上传'}</button>
      </div>}>
      <label className="f"><span>原文件</span>
        <input className="i" type="file" disabled={busy}
          accept=".pdf,.docx,.doc,.txt,.md,.markdown,.epub,.mobi,.azw,.azw3,.html,.htm,.xhtml,.fb2"
          onChange={(e) => {
            const next = e.target.files?.[0] || null;
            setFile(next);
            if (next && !title) setTitle(next.name.replace(/\.[^.]+$/, ''));
          }} />
      </label>
      <div className="field-pair">
        <label className="f"><span>资料名称</span>
          <input className="i" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="f"><span>学科（选填）</span>
          <input className="i" value={subject} maxLength={30} onChange={(e) => setSubject(e.target.value)} />
        </label>
      </div>
      <p className="hint">资料只对你自己的 AI 可见，老师和家长都不会看到。</p>
    </Modal>
  );
}

function ChildDocsPanel({ learner }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.kbMyDocuments();
      setItems(Array.isArray(out.items) ? out.items : []);
    } catch (e) { toast(e.message || '读取我的资料失败'); }
    finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function remove(doc) {
    if (!(await confirm({
      title: '删除资料',
      message: `删除「${doc.title}」？原文件也会删除。`,
      confirmText: '删除',
      danger: true,
    }))) return;
    try {
      await api.kbDeleteDocument(doc.id);
      await load();
      toast('资料已删除');
    } catch (e) { toast(e.message); }
  }

  return (
    <div className="kb-child-panel">
      <div className="kb-child-panel-head">
        <div>
          <b>我的资料</b>
          <span>自己上传的学习资料，只有你和你的 AI 能看到。</span>
        </div>
        <button type="button" className="btn pri mini" onClick={() => setUploadOpen(true)}>
          <IconUpload size={13} />上传
        </button>
      </div>
      {loading ? <Loading text="正在读取我的资料…" /> : null}
      {!loading && !items.length ? <div className="semester-empty">还没有自己的资料。可以上传笔记、讲义或试卷。</div> : null}
      <div className="kb-child-doc-list">
        {items.map((doc) => (
          <article className="kb-child-doc" key={doc.id}>
            <div className="kb-child-doc-copy">
              <b>{doc.title}</b>
              <span>{doc.fileName} · {doc.chunkCount} 个检索块{doc.subject ? ` · ${doc.subject}` : ''}</span>
            </div>
            <div className="kb-child-doc-actions">
              <a className="btn ghost mini" href={api.kbDocumentFileUrl(doc.id)} target="_blank" rel="noreferrer">
                <IconBookOpen size={13} />打开
              </a>
              <button type="button" className="btn ghost danger mini" onClick={() => remove(doc)}>
                <IconTrash size={13} />删除
              </button>
            </div>
          </article>
        ))}
      </div>
      {uploadOpen ? (
        <ChildDocUploadModal onClose={() => setUploadOpen(false)}
          onSaved={async () => { setUploadOpen(false); await load(); }} />
      ) : null}
    </div>
  );
}

const SOURCE_KIND_LABEL = {
  textbook: '教材', standard: '课标', reading: '课外书', special: '专项', document: '资料', mistake: '错题集',
};

function ChildFamilyPanel() {
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.kbMyFamilySources({ limit: 200 })
      .then((out) => { if (alive) setItems(Array.isArray(out.items) ? out.items : []); })
      .catch((e) => { if (alive) toast(e.message || '读取家庭资料失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [toast]);

  async function open(source) {
    setPreviewBusy(true);
    try {
      const out = await api.kbSource(source.id, { limit: 20 });
      setPreview(out);
    } catch (e) { toast(e.message); }
    finally { setPreviewBusy(false); }
  }

  return (
    <div className="kb-child-panel">
      <div className="kb-child-panel-head">
        <div>
          <b>家庭资料</b>
          <span>家庭共享的教材、课外书和上传资料；只显示适合你年级的内容。</span>
        </div>
      </div>
      {loading ? <Loading text="正在读取家庭资料…" /> : null}
      {!loading && !items.length ? <div className="semester-empty">暂时没有适合你年级的家庭资料。</div> : null}
      <div className="kb-child-doc-list">
        {items.map((source) => (
          <article className="kb-child-doc" key={source.id}>
            <div className="kb-child-doc-copy">
              <b>{source.title}</b>
              <span>
                {SOURCE_KIND_LABEL[source.kind] || source.kind}
                {source.subject ? ` · ${source.subject}` : ''}
                {source.audienceLabel ? ` · ${source.audienceLabel}` : ''}
              </span>
            </div>
            <div className="kb-child-doc-actions">
              <button type="button" className="btn ghost mini" disabled={previewBusy} onClick={() => open(source)}>
                <IconBookOpen size={13} />查看
              </button>
            </div>
          </article>
        ))}
      </div>
      {preview ? (
        <Modal title={`${preview.source.title} · 家庭资料`} onClose={() => setPreview(null)} wide>
          <div className="kb-child-preview">
            {preview.chunks.map((chunk) => (
              <article key={chunk.id}>
                <div className="kb-child-preview-head">
                  <span className="pill">{chunk.locator?.page ? `第 ${chunk.locator.page} 页` : `块 ${chunk.seq}`}</span>
                </div>
                <pre>{chunk.text}</pre>
              </article>
            ))}
            {!preview.chunks.length ? <p className="muted">这份资料还没有可查看的文本。</p> : null}
          </div>
        </Modal>
      ) : null}
    </div>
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
  const [photoOpen, setPhotoOpen] = useState(false);
  const [deleteEntryId, setDeleteEntryId] = useState('');
  const [tab, setTab] = useState('mistakes');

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

  async function refreshSelected() {
    if (selectedId) await openBook(selectedId);
    const out = await api.mistakeBooks(learner.id);
    setBooks(out.books || []);
  }

  async function curateEntry(entry) {
    try {
      await api.updateMistakeEntry(entry.id, { curated: true });
      await refreshSelected();
      toast('已加入错题集，并同步到你的私有知识库');
    } catch (e) { toast(e.message); }
  }

  async function uncurateEntry(entry) {
    try {
      await api.updateMistakeEntry(entry.id, { curated: false });
      await refreshSelected();
      toast('已移出错题集，回到待整理');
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
      <Modal wide title="我的知识库" onClose={onClose}
        sheetClassName="mistake-sheet"
        bodyClassName="mistake-body"
        sheetStyle={{ height: 'min(760px, 90vh)' }}
        bodyStyle={{ padding: 0, overflow: 'hidden', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <div className="kb-child-tabs">
          <button type="button" className={tab === 'mistakes' ? 'on' : ''} onClick={() => setTab('mistakes')}>我的错题集</button>
          <button type="button" className={tab === 'mine' ? 'on' : ''} onClick={() => setTab('mine')}>我的资料</button>
          <button type="button" className={tab === 'family' ? 'on' : ''} onClick={() => setTab('family')}>家庭资料</button>
        </div>
        {tab === 'mistakes' ? (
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
                        {selected.pending?.length ? <span className="pill">{selected.pending.length} 条待整理</span> : null}
                      </div>
                    </div>
                  </div>
                  <div className="mistake-entry-toolbar">
                    <b>错题明细</b>
                    <span className="muted">练习答错先放「待整理」，你点「加入」后才算错题集，也才会进入自己的知识库。</span>
                    <span className="spacer" />
                    <button type="button" className="btn ghost mini" onClick={() => setPhotoOpen(true)}>
                      <IconCamera size={13} />拍照录入
                    </button>
                    <button type="button" className="btn ghost mini" onClick={() => setAddOpen(true)}>
                      <IconPlus size={13} />手动添加
                    </button>
                  </div>
                  {selected.pending?.length ? (
                    <div className="mistake-pending">
                      <div className="mistake-entry-toolbar">
                        <b>待整理</b>
                        <span className="muted">练习答错只是记录，还没有算进错题集；觉得有必要再点「加入」。</span>
                      </div>
                      <div className="mistake-entry-list">
                        {selected.pending.map((entry) => (
                          <article className="mistake-entry pending" key={entry.id}>
                            <div className="mistake-entry-head">
                              <span className="pill warn">待整理</span>
                              <span className="muted">错了 {entry.wrongCount} 次</span>
                              <span className="spacer" />
                              <button type="button" className="btn pri mini" onClick={() => curateEntry(entry)}>
                                <IconPlus size={13} />加入错题集
                              </button>
                              <button type="button" className={`btn ghost mini${deleteEntryId === entry.id ? ' danger' : ''}`}
                                onClick={() => removeEntry(entry)}>
                                <IconTrash size={13} />{deleteEntryId === entry.id ? '确认忽略' : '忽略'}
                              </button>
                            </div>
                            <p className="mistake-stem">{entry.stem}</p>
                          </article>
                        ))}
                      </div>
                    </div>
                  ) : null}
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
                          {entry.hasImage ? (
                            <div className="mistake-photo">
                              <img src={api.mistakeEntryImageUrl(entry.id)} alt="错题照片" loading="lazy" />
                            </div>
                          ) : null}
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
                            <button type="button" className="btn ghost mini" onClick={() => uncurateEntry(entry)}>
                              移出错题集
                            </button>
                            <button type="button" className={`btn ghost mini${deleteEntryId === entry.id ? ' danger' : ''}`}
                              onClick={() => removeEntry(entry)}>
                              <IconTrash size={13} />{deleteEntryId === entry.id ? '确认删除' : '删除'}
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="semester-empty">还没有整理错题。练习答错会出现在「待整理」，点「加入错题集」才会收进来；也可以手动或拍照录入。</div>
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
                  还没有错题集。可以先点「新建错题集」，再把练习里的错题或拍照题整理进来。
                </div>
              ) : null}
              <div className="mistake-book-grid">
                {shown.map((book) => (
                  <button type="button" className="mistake-book-card" key={book.id} onClick={() => openBook(book.id)}>
                    <MistakeCover book={book} />
                    <span className="mistake-book-copy">
                      <b>{book.title}</b>
                      <span>{semesterLabel(book.grade, book.term)}</span>
                      <span>{book.entryCount} 道错题 · {book.openCount} 道待消化{book.pendingCount ? ` · ${book.pendingCount} 条待整理` : ''}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        ) : tab === 'mine' ? <ChildDocsPanel learner={learner} /> : <ChildFamilyPanel />}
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

      {photoOpen && selected?.book ? (
        <PhotoEntryModal book={selected.book} onClose={() => setPhotoOpen(false)} onSaved={reloadDetail} />
      ) : null}
    </>
  );
}
