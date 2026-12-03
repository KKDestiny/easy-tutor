import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, PageHead, useToast } from '../components.jsx';
import { IconMail, IconRefresh, IconSend } from '../icons.jsx';

function fmtTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

function fmtFull(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString('zh-CN', { hour12: false });
}

export default function ChildMessages({ learner }) {
  const toast = useToast();
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [selectedId, setSelectedId] = useState('');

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

  useEffect(() => {
    if (!messages.length) {
      if (selectedId) setSelectedId('');
      return;
    }
    if (!selectedId || !messages.some((item) => item.id === selectedId)) {
      setSelectedId(messages[0].id);
    }
  }, [messages, selectedId]);

  const selected = messages.find((item) => item.id === selectedId) || null;
  const readCount = messages.filter((item) => item.read).length;

  async function send() {
    const value = body.trim();
    if (!value) { toast('请输入留言内容'); return; }
    setBusy(true);
    try {
      const out = await api.sendMessage({
        learnerId: learner.id,
        title: title.trim() || '家长留言',
        body: value,
      });
      setBody('');
      setTitle('');
      setComposeOpen(false);
      await load();
      if (out?.id) setSelectedId(out.id);
      toast('留言已发送');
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
        title="与孩子对话"
        desc={`只给 ${learner.name} 看的站内信；孩子在学习台的消息中心查看。`}
      >
        <button type="button" className="btn pri mini" onClick={() => setComposeOpen(true)}>
          <IconMail size={14} />写留言
        </button>
      </PageHead>

      <div className="child-msg-layout">
        <section className="card child-msg-list-pane">
          <div className="child-msg-list-head">
            <div>
              <h3>留言记录</h3>
              <p className="muted">共 {messages.length} 条 · 孩子已读 {readCount} 条</p>
            </div>
            <button type="button" className="iconbtn" title="刷新" aria-label="刷新留言"
              onClick={load} disabled={loading}>
              <IconRefresh size={15} />
            </button>
          </div>
          <div className="child-msg-list-scroll">
            {loading && !messages.length ? <Loading text="正在读取对话…" /> : null}
            {!loading && !messages.length ? (
              <div className="child-msg-empty">
                <span className="empty-icon"><IconMail size={22} /></span>
                <b>还没有给孩子留言</b>
                <p className="muted">写一条留言，孩子打开消息中心就能看到。</p>
                <button type="button" className="btn pri mini" onClick={() => setComposeOpen(true)}>
                  <IconMail size={14} />写第一条留言
                </button>
              </div>
            ) : null}
            {messages.length ? (
              <div className="msg-list child-msg-list">
                {messages.map((item) => (
                  <button type="button" key={item.id}
                    className={`msg-card${item.read ? '' : ' unread'}${item.id === selectedId ? ' selected' : ''}`}
                    onClick={() => setSelectedId(item.id)}>
                    <span className="msg-card-dot" aria-hidden="true" />
                    <span className="msg-card-main">
                      <span className="msg-card-top">
                        <span className="pill">留言</span>
                        <b>{item.title || '家长留言'}</b>
                        <span className="spacer" />
                        <span className="msg-time">{fmtTime(item.createdAt)}</span>
                      </span>
                      <span className="msg-card-meta">
                        <span>发给 {learner.name}</span>
                        <span>·</span>
                        <span className={item.read ? 'msg-read' : 'msg-unread'}>{item.read ? '孩子已读' : '孩子未读'}</span>
                      </span>
                      <span className="msg-snippet">{String(item.body || '').replace(/\s+/g, ' ').slice(0, 150)}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </section>

        <section className="card child-msg-reader">
          {selected ? (
            <>
              <div className="child-msg-reader-head">
                <span className="pill">留言</span>
                <span className={`pill ${selected.read ? 'ok' : 'warn'}`}>
                  {selected.read ? '孩子已读' : '孩子未读'}
                </span>
                <span className="spacer" />
                <span className="muted" style={{ fontSize: '.7rem' }}>{fmtFull(selected.createdAt)}</span>
              </div>
              <h3 className="msg-detail-title">{selected.title || '家长留言'}</h3>
              <div className="msg-detail-meta">
                <span className="pill">家长</span>
                <span className="muted">发给 {learner.name}</span>
              </div>
              <div className="msg-detail-body child-msg-reader-body">
                {selected.body || '（无正文）'}
              </div>
            </>
          ) : (
            <div className="child-msg-placeholder">
              <span className="empty-icon"><IconMail size={22} /></span>
              <b>选择一条留言</b>
              <p className="muted">从左侧选择一条留言查看完整内容，或点击右上角写新留言。</p>
            </div>
          )}
        </section>
      </div>

      {composeOpen ? (
        <Modal title="写留言" onClose={() => { if (!busy) setComposeOpen(false); }}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini" onClick={() => setComposeOpen(false)} disabled={busy}>取消</button>
            <button type="button" className="btn pri mini" onClick={send} disabled={busy || !body.trim()}>
              <IconSend size={14} />{busy ? '发送中…' : '发送'}
            </button>
          </div>}>
          <label className="f"><span>标题（选填）</span>
            <input className="i" value={title} maxLength={160} placeholder="不填则显示为「家长留言」"
              onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="f"><span>内容</span>
            <textarea className="i" rows={5} value={body} maxLength={12000} onChange={(e) => setBody(e.target.value)}
              placeholder="例如：今天先做数学错题，读完一章就可以休息。" />
          </label>
        </Modal>
      ) : null}
    </>
  );
}
