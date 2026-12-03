import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Loading, Select, useToast } from '../components.jsx';
import { IconPlus, IconRefresh, IconSend, IconSparkles, IconTeacher } from '../icons.jsx';

function fmtTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function ChildAgentChat({ learner }) {
  const toast = useToast();
  const subjects = (learner.subjects || [])
    .filter((item) => item.on !== false)
    .map((item) => item.label || item.key)
    .filter(Boolean);
  const [subject, setSubject] = useState(subjects[0] || '');
  const [threads, setThreads] = useState([]);
  const [activeId, setActiveId] = useState('');
  const [thread, setThread] = useState(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const scrollRef = useRef(null);

  const loadThreads = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.agentPlatformThreads({ learnerId: learner.id });
      setThreads(out?.items || []);
    } catch (e) {
      toast(e.message);
      setThreads([]);
    } finally {
      setLoading(false);
    }
  }, [learner.id, toast]);

  useEffect(() => { loadThreads(); }, [loadThreads]);

  const visibleThreads = threads.filter((item) => !subject || item.subject === subject);

  const openThread = useCallback(async (id) => {
    if (!id) { setActiveId(''); setThread(null); return; }
    setActiveId(id);
    setThreadLoading(true);
    try {
      setThread(await api.agentPlatformThread(id));
    } catch (e) {
      toast(e.message);
      setThread(null);
    } finally {
      setThreadLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (threadLoading) return;
    if (activeId) return;
    if (visibleThreads[0]) openThread(visibleThreads[0].id);
    else setThread(null);
  }, [visibleThreads, activeId, threadLoading, openThread]);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [thread?.messages?.length]);

  async function createThread() {
    if (!subject) { toast('请先选择学科'); return; }
    setBusy(true);
    try {
      const created = await api.agentPlatformCreateThread({
        learnerId: learner.id, subject, title: `${subject} · 老师协作`,
      });
      setThread(created);
      setActiveId(created.id);
      await loadThreads();
      toast('已开启新的老师协作');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const value = text.trim();
    if (!value || !thread || busy) return;
    setBusy(true);
    try {
      const out = await api.agentPlatformSend(thread.id, value);
      setThread(out.thread);
      setText('');
      await loadThreads();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function extractMemory() {
    if (!thread || memoryBusy) return;
    setMemoryBusy(true);
    try {
      const out = await api.agentPlatformMemoryCandidates(thread.id);
      if (out?.created) {
        toast(`已生成 ${out.created} 条记忆候选，请到「学习画像」确认`);
      } else if (out?.reason === 'no_focus_signal') {
        toast('这次对话还没有可整理的教学重点');
      } else {
        toast('没有新的记忆候选，已有标签不会重复生成');
      }
    } catch (e) {
      toast(e.message);
    } finally {
      setMemoryBusy(false);
    }
  }

  async function summarize() {
    if (!thread || summarizing) return;
    setSummarizing(true);
    try {
      await api.agentPlatformSummarize(thread.id);
      setThread(await api.agentPlatformThread(thread.id));
      toast('当前对话已压缩为摘要');
    } catch (e) {
      toast(e.message);
    } finally {
      setSummarizing(false);
    }
  }

  const subjectOptions = (subjects.length ? subjects : ['数学']).map((item) => ({ value: item, label: item }));

  return (
    <>
      <div className="child-msg-context">
        <b>家长协作视角</b>
        <span>你在这里和 AI 老师讨论怎么教、检查老师是否执行教学方针；孩子在孩子端有自己的学习对话，不共用这里的消息。</span>
      </div>
      <div className="child-msg-layout">
        <section className="card child-msg-list-pane">
        <div className="child-msg-list-head">
          <div>
            <h3>老师协作</h3>
            <p className="muted">家长视角 · {visibleThreads.length} 个对话 · 定义版本固定</p>
          </div>
          <button type="button" className="iconbtn" title="刷新" aria-label="刷新对话"
            onClick={loadThreads} disabled={loading}>
            <IconRefresh size={15} />
          </button>
        </div>
        <div className="child-msg-list-scroll">
          <div className="row" style={{ paddingTop: 0, marginBottom: 10 }}>
            <Select className="grow" value={subject} onChange={(value) => { setSubject(value); setActiveId(''); setThread(null); }}
              options={subjectOptions} ariaLabel="选择学科" />
            <button type="button" className="btn pri mini" onClick={createThread} disabled={busy}>
              <IconPlus size={14} />新建
            </button>
          </div>
          {loading && !threads.length ? <Loading text="正在读取老师对话…" /> : null}
          {!loading && !visibleThreads.length ? (
            <div className="child-msg-empty">
              <span className="empty-icon"><IconTeacher size={22} /></span>
              <b>还没有老师协作对话</b>
              <p className="muted">这是家长和 AI 老师的协作台：讨论怎么教、检查老师是否执行教学方针。孩子端的学习对话不在这里。</p>
              <button type="button" className="btn pri mini" onClick={createThread} disabled={busy}>
                <IconPlus size={14} />新建协作对话
              </button>
            </div>
          ) : null}
          {visibleThreads.length ? (
            <div className="msg-list child-msg-list">
              {visibleThreads.map((item) => (
                <button type="button" key={item.id}
                  className={`msg-card${item.id === activeId ? ' selected' : ''}`}
                  onClick={() => openThread(item.id)}>
                  <span className="msg-card-dot" aria-hidden="true" />
                  <span className="msg-card-main">
                    <span className="msg-card-top">
                      <span className="pill">{item.subject}</span>
                      <b>{item.title}</b>
                      <span className="spacer" />
                      <span className="msg-time">{fmtTime(item.lastMessageAt || item.updatedAt)}</span>
                    </span>
                    <span className="msg-card-meta">
                      <span>{item.definitionName || 'AI 老师'}</span>
                      <span>·</span>
                      <span>定义 v{item.definitionVersion}</span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <section className="card child-msg-reader">
        {threadLoading && !thread ? <div className="child-msg-placeholder"><Loading text="正在打开对话…" /></div> : null}
        {!threadLoading && !thread ? (
          <div className="child-msg-placeholder">
            <span className="empty-icon"><IconTeacher size={22} /></span>
            <b>选择或新建一条老师对话</b>
            <p className="muted">老师会先确认卡点，再给一个小步骤；不会直接给作业答案。</p>
          </div>
        ) : null}
        {thread ? (
          <>
            <div className="child-msg-reader-head">
              <span className="pill pen">{thread.definition?.name || 'AI 老师'}</span>
              <span className="pill">{thread.subject}</span>
              <span className={`pill ${thread.status === 'open' ? 'ok' : ''}`}>{thread.status === 'open' ? '进行中' : thread.status}</span>
              <span className="spacer" />
              <button type="button" className="btn ghost mini" onClick={summarize}
                disabled={summarizing || !thread.messages.length}>
                <IconSparkles size={13} />{summarizing ? '压缩中…' : '压缩上下文'}
              </button>
              <button type="button" className="btn ghost mini" onClick={extractMemory}
                disabled={memoryBusy || !thread.messages.length}>
                <IconSparkles size={13} />{memoryBusy ? '整理中…' : '整理记忆'}
              </button>
            </div>
            {thread.directive ? (
              <div className="row" style={{ alignItems: 'flex-start', padding: '8px 0 0' }}>
                <span className="pill warn">教学方针</span>
                <span className="grow" style={{ fontSize: '.76rem', lineHeight: 1.6 }}>
                  {thread.directive.goal}
                  {thread.directive.focusSkills?.length ? ` · 重点：${thread.directive.focusSkills.join('、')}` : ''}
                </span>
              </div>
            ) : null}
            <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 0' }}>
              {thread.messages.length ? thread.messages.map((message) => (
                <div key={message.id} style={{ marginBottom: 10, textAlign: message.role === 'user' ? 'right' : 'left' }}>
                  <span className={`pill ${message.role === 'user' ? '' : 'pen'}`}>{message.role === 'user' ? '孩子' : '老师'}</span>
                  <div style={{
                    display: 'inline-block', maxWidth: '84%', marginTop: 4, padding: '9px 11px',
                    borderRadius: 10, border: '1px solid var(--rule)',
                    background: message.role === 'user' ? 'var(--pen-tint)' : 'var(--card-2)',
                    color: 'var(--ink)', whiteSpace: 'pre-wrap', lineHeight: 1.75,
                    fontSize: '.84rem', textAlign: 'left', wordBreak: 'break-word',
                  }}>
                    {message.content}
                  </div>
                  {message.citations?.length ? (
                    <div style={{ marginTop: 4, fontSize: '.66rem', color: 'var(--ink3)' }}>
                      {message.citations.slice(0, 3).map((cite, index) => (
                        <span key={`${message.id}-${index}`} style={{ marginLeft: 6 }}>
                          {cite.page || cite.ref || cite.sourceTitle || '引用'}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              )) : (
                <div className="child-msg-placeholder" style={{ minHeight: 180 }}>
                  <span className="empty-icon"><IconTeacher size={22} /></span>
                  <b>先说说你卡在哪里</b>
                  <p className="muted">老师会先听你的思路，再决定给什么提示。</p>
                </div>
              )}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <input className="i" value={text} onChange={(e) => setText(e.target.value)}
                placeholder={`问${thread.definition?.name || '老师'}：你卡在哪一步？`}
                style={{ flex: 1 }}
                onKeyDown={(e) => { if (e.key === 'Enter') send(); }} />
              <button type="button" className="btn pri mini" onClick={send} disabled={busy || !text.trim()}>
                <IconSend size={14} />{busy ? '思考中…' : '发送'}
              </button>
            </div>
            <p className="hint" style={{ marginTop: 8 }}>
              这个对话会保存；下次打开可以继续。新对话不会清空孩子的长期记忆。
            </p>
          </>
        ) : null}
      </section>
      </div>
    </>
  );
}
