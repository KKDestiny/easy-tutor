import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { PageHead, Select, useToast } from '../components.jsx';
import { IconMessages, IconSparkles } from '../icons.jsx';

export default function Partners({ initialLearnerId = '' }) {
  const toast = useToast();
  const [personas, setPersonas] = useState([]);
  const [learners, setLearners] = useState([]);
  const [learnerId, setLearnerId] = useState(initialLearnerId || '');
  const [personaKey, setPersonaKey] = useState('planner');
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const loadThreads = useCallback(async () => {
    try {
      const out = await api.partnerThreads(learnerId ? { learnerId } : {});
      setThreads(out.items || []);
    } catch (e) {
      toast(e.message);
    }
  }, [learnerId, toast]);

  useEffect(() => {
    api.partnerPersonas().then((out) => setPersonas(out.items || [])).catch((e) => toast(e.message));
    api.learners().then((rows) => setLearners(rows || [])).catch(() => setLearners([]));
  }, [toast]);

  useEffect(() => { loadThreads(); }, [loadThreads]);

  useEffect(() => {
    if (initialLearnerId) setLearnerId(initialLearnerId);
  }, [initialLearnerId]);

  async function createThread() {
    setBusy(true);
    try {
      const thread = await api.partnerCreateThread({ personaKey, learnerId });
      setActive(thread);
      setText('');
      await loadThreads();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openThread(id) {
    try {
      setActive(await api.partnerThread(id));
      setText('');
    } catch (e) {
      toast(e.message);
    }
  }

  async function send() {
    const value = text.trim();
    if (!value || busy || !active) return;
    setBusy(true);
    try {
      const out = await api.partnerSend(active.id, value);
      setActive(out.thread);
      setText('');
      await loadThreads();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeThread() {
    if (!active) return;
    setBusy(true);
    try {
      await api.partnerDeleteThread(active.id);
      setActive(null);
      await loadThreads();
      toast('对话已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  const persona = personas.find((item) => item.key === personaKey);

  return (
    <>
      <PageHead
        icon={IconMessages}
        title="AI 教育专家"
        desc="只在家长/教师端使用的成人协作专家；不会出现在孩子端，也不接外部 IM。"
      />
      <div className="card">
        <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          {personas.map((item) => (
            <button
              key={item.key}
              className={`btn ${personaKey === item.key ? 'pri' : 'ghost'} mini`}
              onClick={() => setPersonaKey(item.key)}
            >
              {item.name}
            </button>
          ))}
        </div>
        <p className="muted" style={{ fontSize: '.78rem', marginBottom: 8 }}>{persona?.description}</p>
        <div className="teacher-toolbar">
          <Select
            value={learnerId}
            onChange={setLearnerId}
            options={[{ value: '', label: '不绑定孩子' }, ...learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))]}
            ariaLabel="专家对话绑定的孩子"
            className="ug-select"
          />
          <button className="btn pri mini" onClick={createThread} disabled={busy}>新建对话</button>
        </div>
      </div>

      <div className="lr-columns" style={{ alignItems: 'flex-start' }}>
        <div className="card" style={{ flex: '0 0 300px', minWidth: 260 }}>
          <div className="card-head"><h3>对话</h3><span className="muted">{threads.length} 个</span></div>
          {threads.map((thread) => (
            <button
              type="button"
              key={thread.id}
              className={`side-link${active?.id === thread.id ? ' on' : ''}`}
              onClick={() => openThread(thread.id)}
              style={{ display: 'block', width: '100%', textAlign: 'left' }}
            >
              <b style={{ display: 'block', fontSize: '.8rem' }}>{thread.title}</b>
              <span className="muted" style={{ fontSize: '.68rem' }}>{thread.lastMessage || '还没有消息'}</span>
            </button>
          ))}
          {!threads.length ? <p className="muted">还没有对话。选一个专家，再点「新建对话」。</p> : null}
        </div>

        <div className="card" style={{ flex: 1, minWidth: 320 }}>
          {active ? (
            <>
              <div className="card-head">
                <h3>{active.title}</h3>
                <button className="btn ghost danger mini" onClick={removeThread} disabled={busy}>删除</button>
              </div>
              <div style={{ maxHeight: 420, overflowY: 'auto', padding: '4px 0' }}>
                {active.messages.map((message) => (
                  <div key={message.id} style={{ marginBottom: 10, textAlign: message.role === 'user' ? 'right' : 'left' }}>
                    <span className={`pill ${message.role === 'user' ? '' : 'pen'}`}>{message.role === 'user' ? '我' : '专家'}</span>
                    <div
                      style={{
                        display: 'inline-block', maxWidth: '86%', marginTop: 4, padding: '8px 10px',
                        borderRadius: 10, background: message.role === 'user' ? 'var(--pen-tint)' : 'var(--card-2)', color: 'var(--ink)', border: '1px solid var(--rule)',
                        whiteSpace: 'pre-wrap', lineHeight: 1.7, fontSize: '.84rem', textAlign: 'left', wordBreak: 'break-word',
                      }}
                    >
                      {message.content}
                    </div>
                  </div>
                ))}
                {!active.messages.length ? <p className="muted">先说说你现在最想解决的一个问题。</p> : null}
              </div>
              <div className="row" style={{ marginTop: 10 }}>
                <input
                  className="i"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="例如：这周数学怎么安排？"
                  style={{ flex: 1 }}
                  onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
                />
                <button className="btn pri mini" onClick={send} disabled={busy || !text.trim()}>{busy ? '思考中…' : '发送'}</button>
              </div>
              <p className="hint"><IconSparkles size={13} /> 专家会读取这个孩子已确认的记忆与薄弱点，但不会把对话展示给孩子。</p>
            </>
          ) : <p className="muted">选择左侧对话，或新建一个。专家只给成人建议，不替代老师或专业支持。</p>}
        </div>
      </div>
    </>
  );
}
