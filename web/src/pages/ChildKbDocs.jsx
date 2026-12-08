import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, PageHead, useConfirm, useToast } from '../components.jsx';
import { IconBookOpen, IconTrash, IconUpload } from '../icons.jsx';
import '../mistakeBook.css';

function UploadModal({ learner, onClose, onSaved }) {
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
      form.append('learnerId', learner.id);
      if (title.trim()) form.append('title', title.trim());
      if (subject.trim()) form.append('subject', subject.trim());
      await api.kbUploadStudentDocument(form);
      toast(`已加入 ${learner.name} 的知识库`);
      onSaved();
    } catch (e) { toast(e.message || '上传失败'); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`替 ${learner.name} 上传资料`} onClose={() => { if (!busy) onClose(); }}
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
      <p className="hint">资料只进入 {learner.name} 的私有知识库；你只能看到自己上传的这部分，看不到孩子的错题集和自传资料。</p>
    </Modal>
  );
}

export default function ChildKbDocs({ learner }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.kbStudentDocuments(learner.id);
      setItems(Array.isArray(out.items) ? out.items : []);
    } catch (e) { toast(e.message || '读取资料失败'); }
    finally { setLoading(false); }
  }, [learner.id, toast]);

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
    <>
      <PageHead icon={IconUpload} title="知识库资料" desc={`替 ${learner.name} 上传补充资料；这里只显示你上传的部分。`}>
        <button type="button" className="btn pri mini" onClick={() => setUploadOpen(true)}>
          <IconUpload size={14} />上传资料
        </button>
      </PageHead>
      <div className="card">
        <div className="card-head">
          <h3>我上传的资料</h3>
          <span className="muted">{items.length} 份</span>
        </div>
        {loading ? <Loading text="正在读取…" /> : null}
        {!loading && !items.length ? <p className="muted">还没有上传资料。可以上传讲义、试卷或补充阅读。</p> : null}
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
      </div>
      {uploadOpen ? (
        <UploadModal learner={learner} onClose={() => setUploadOpen(false)}
          onSaved={async () => { setUploadOpen(false); await load(); }} />
      ) : null}
    </>
  );
}
