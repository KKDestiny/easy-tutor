import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, PageHead, useToast } from '../components.jsx';
import { IconMail } from '../icons.jsx';

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

export default function ChildMessages({ learner }) {
  const toast = useToast();
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.messages({ box: 'sent', learnerId: learner.id });
      setMessages(out?.items || []);
    } catch (e) {
      toast(e.message);
    } finally {
      setLoading(false);
    }
  }, [learner.id, toast]);

  useEffect(() => { load(); }, [load]);

  async function send() {
    const value = body.trim();
    if (!value) return;
    setBusy(true);
    try {
      await api.sendMessage({ learnerId: learner.id, title: '家长留言', body: value });
      setBody('');
      setOpen(false);
      await load();
      toast('家长留言已发送');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconMail}
        title="家长留言"
        desc={`只给 ${learner.name} 看的站内信；孩子在学习台的消息中心查看。`}
      >
        <button type="button" className="btn pri mini" onClick={() => setOpen(true)}>
          <IconMail size={14} />发送留言
        </button>
      </PageHead>
      <section className="card">
        <div className="card-head">
          <div><h3>留言记录</h3><p className="muted">已发送 {messages.length} 条</p></div>
        </div>
        {loading ? <Loading text="正在读取家长留言…" /> : null}
        {!loading && messages.map((item) => (
          <div className="row" key={item.id} style={{ alignItems: 'flex-start' }}>
            <span className="pill">留言</span>
            <div className="grow">
              <div style={{ fontSize: '.82rem', lineHeight: 1.7 }}>{item.body}</div>
              <div className="muted" style={{ fontSize: '.7rem' }}>{fmtDate(item.createdAt)}</div>
            </div>
          </div>
        ))}
        {!loading && !messages.length ? <p className="muted">还没有给孩子发送留言。</p> : null}
      </section>

      {open ? (
        <Modal title="发送家长留言" onClose={() => { if (!busy) setOpen(false); }}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini" onClick={() => setOpen(false)} disabled={busy}>取消</button>
            <button type="button" className="btn pri mini" onClick={send} disabled={busy || !body.trim()}>
              {busy ? '发送中…' : '发送'}
            </button>
          </div>}>
          <label className="f"><span>内容</span>
            <textarea className="i" rows={4} value={body} onChange={(e) => setBody(e.target.value)}
              placeholder="例如：今天先做数学错题，读完一章就可以休息。" />
          </label>
        </Modal>
      ) : null}
    </>
  );
}
