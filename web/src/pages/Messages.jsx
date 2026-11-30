import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ErrBox, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconMail, IconSend } from '../icons.jsx';
import { useUiState } from '../uiState.js';

const fmtTime = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
};

const roleText = (role) => (role === 'parent' ? '家长' : (role === 'learner' ? '孩子' : '系统'));

export default function Messages({ learners = [] }) {
  const toast = useToast();
  const [box, setBox] = useUiState('messages:parent:box', 'inbox', {
    validate: (value) => ['inbox', 'sent'].includes(value),
  });
  const [learnerFilter, setLearnerFilter] = useUiState('messages:parent:learner', 'all');
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [detail, setDetail] = useState(null);
  const [sending, setSending] = useState(false);
  const [form, setForm] = useState({
    learnerId: learners[0]?.id || '',
    title: '',
    body: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = { box };
      if (learnerFilter !== 'all') q.learnerId = learnerFilter;
      const out = await api.messages(q);
      setItems(out.items || []);
      setUnread(Number(out.unread) || 0);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [box, learnerFilter]);

  useEffect(() => { load(); }, [load, tick]);
  useEffect(() => {
    if (!form.learnerId && learners[0]?.id) {
      setForm((cur) => ({ ...cur, learnerId: learners[0].id }));
    }
  }, [form.learnerId, learners]);

  async function openMessage(message) {
    setDetail(message);
    if (box !== 'inbox' || message.read) return;
    try {
      const out = await api.readMessage(message.id);
      setItems((list) => list.map((row) => (row.id === message.id ? out.message : row)));
      setUnread((value) => Math.max(0, value - 1));
      setDetail(out.message);
    } catch (e) {
      toast(e.message);
    }
  }

  async function markAllRead() {
    try {
      const out = await api.readAllMessages();
      toast(out.updated ? `已将 ${out.updated} 封站内信设为已读` : '没有未读站内信');
      setTick((value) => value + 1);
    } catch (e) {
      toast(e.message);
    }
  }

  async function send(e) {
    e.preventDefault();
    if (!form.learnerId) { toast('请选择孩子'); return; }
    if (!form.body.trim()) { toast('请输入站内信内容'); return; }
    setSending(true);
    try {
      await api.sendMessage({
        learnerId: form.learnerId,
        title: form.title.trim(),
        body: form.body.trim(),
      });
      toast('站内信已发送给孩子');
      setForm((cur) => ({ ...cur, title: '', body: '' }));
      setBox('sent');
      setTick((value) => value + 1);
    } catch (e2) {
      toast(e2.message);
    } finally {
      setSending(false);
    }
  }

  const learnerOptions = [
    { value: 'all', label: '全部孩子' },
    ...learners.map((item) => ({ value: item.id, label: `${item.name}${item.grade ? ` · ${item.grade}` : ''}` })),
  ];
  const recipientOptions = learners.map((item) => ({ value: item.id, label: item.name }));

  return (
    <>
      <PageHead
        icon={IconMail}
        title="站内信"
        desc="孩子的用量提醒、加时申请和家长留言都会先进入站内信；孩子在学习台的消息中心查看。"
      />

      <div className="msg-workspace">
        <section className="card msg-compose">
          <div className="card-head">
            <h3>发站内信</h3>
            <span className="pill pen">家长留言</span>
          </div>
          <form onSubmit={send} className="msg-compose-form">
            <label className="f"><span>发给</span>
              <Select value={form.learnerId} onChange={(value) => setForm((cur) => ({ ...cur, learnerId: value }))}
                ariaLabel="选择孩子" options={recipientOptions} />
            </label>
            <label className="f"><span>标题（选填）</span>
              <input className="i" value={form.title} maxLength={160} placeholder="不填则显示为「家长留言」"
                onChange={(e) => setForm((cur) => ({ ...cur, title: e.target.value }))} />
            </label>
            <label className="f"><span>内容</span>
              <textarea className="i msg-compose-body" value={form.body} maxLength={12000} rows={8}
                placeholder="写下想对孩子说的话、今天的提醒，或需要孩子完成的事情…"
                onChange={(e) => setForm((cur) => ({ ...cur, body: e.target.value }))} />
            </label>
            <div className="msg-compose-actions">
              <span className="muted">{form.body.length} / 12000</span>
              <button type="submit" className="btn pri mini" disabled={sending || !form.body.trim()}>
                <IconSend size={14} />{sending ? '发送中…' : '发送给孩子'}
              </button>
            </div>
          </form>
          <p className="hint">发送后孩子打开「消息中心」即可看到；在「已发送」里可以确认孩子是否已读。</p>
        </section>

        <div className="msg-main">
          <div className="msg-toolbar">
            <div className="chips">
              <button type="button" className={box === 'inbox' ? 'on' : ''} onClick={() => setBox('inbox')}>
                收件箱{unread ? ` ${unread}` : ''}
              </button>
              <button type="button" className={box === 'sent' ? 'on' : ''} onClick={() => setBox('sent')}>已发送</button>
            </div>
            <Select value={learnerFilter} onChange={setLearnerFilter} ariaLabel="按孩子筛选"
              options={learnerOptions} menuWidth={220} />
            <span className="spacer" />
            <button type="button" className="btn ghost mini" onClick={() => setTick((value) => value + 1)} disabled={loading}>
              刷新
            </button>
            {box === 'inbox' ? (
              <button type="button" className="btn ghost mini" onClick={markAllRead} disabled={!unread}>
                全部设为已读
              </button>
            ) : null}
          </div>

          {error ? <ErrBox error={error} onRetry={() => setTick((value) => value + 1)} /> : null}
          {loading ? <Loading text="正在读取站内信…" /> : null}

          {!loading && !error && !items.length ? (
            <div className="card empty-state">
              <span className="empty-icon"><IconMail size={22} /></span>
              <b>{box === 'inbox' ? '还没有收到站内信' : '还没有发出站内信'}</b>
              <p className="muted">{box === 'inbox'
                ? '孩子用量耗尽、申请加时后会出现在这里，也可以直接给孩子写一封。'
                : '在左侧填写内容，发给指定的孩子。'}</p>
            </div>
          ) : null}

          {!loading && !error && items.length ? (
            <div className="msg-list">
              {items.map((message) => (
                <button type="button" key={message.id}
                  className={`msg-card${box === 'inbox' && !message.read ? ' unread' : ''}`}
                  onClick={() => openMessage(message)}>
                  <span className="msg-card-dot" aria-hidden="true" />
                  <span className="msg-card-main">
                    <span className="msg-card-top">
                      <span className={`pill ${message.category === 'time_request' ? 'pen' : (message.category === 'usage_exhausted' ? 'warn' : '')}`}>
                        {message.categoryLabel}
                      </span>
                      <b>{message.title}</b>
                      <span className="spacer" />
                      <span className="msg-time">{fmtTime(message.createdAt)}</span>
                    </span>
                    <span className="msg-card-meta">
                      <span>{message.learnerName || '孩子'}</span>
                      <span>·</span>
                      {box === 'sent'
                        ? <span>发给 {message.learnerName || '孩子'}</span>
                        : <span>{message.senderRole === 'system' ? '系统提醒' : `${roleText(message.senderRole)} ${message.senderName || ''}`}</span>}
                      {box === 'sent' ? (
                        <>
                          <span>·</span>
                          <span className={message.read ? 'msg-read' : 'msg-unread'}>{message.read ? '孩子已读' : '孩子未读'}</span>
                        </>
                      ) : null}
                    </span>
                    <span className="msg-snippet">{message.body.replace(/\s+/g, ' ').slice(0, 150)}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {detail ? (
        <Modal title={detail.title} onClose={() => setDetail(null)}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button>
          </div>}>
          <div className="msg-detail-meta">
            <span className={`pill ${detail.category === 'time_request' ? 'pen' : (detail.category === 'usage_exhausted' ? 'warn' : '')}`}>
              {detail.categoryLabel}
            </span>
            <span className="pill">{detail.learnerName || '孩子'}</span>
            <span className="muted">{roleText(detail.senderRole)}{detail.senderName ? ` · ${detail.senderName}` : ''}</span>
            <span className="spacer" />
            <span className="muted">{new Date(detail.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
          </div>
          <div className="msg-detail-body">{detail.body}</div>
          {box === 'sent' ? (
            <p className={`msg-detail-read${detail.read ? ' read' : ''}`}>
              {detail.read ? '孩子已经读过这封站内信' : '孩子还没有读这封站内信'}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
