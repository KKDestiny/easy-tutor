import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconCopy, IconKey, IconMail, IconRefresh, IconShield, IconTrash } from '../icons.jsx';

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

export default function ChildProfile({ learner, onSaved }) {
  const toast = useToast();
  const [name, setName] = useState(learner.name || '');
  const [grade, setGrade] = useState(learner.grade || '一年级');
  const [term, setTerm] = useState(learner.term || '上');
  const [edition, setEdition] = useState(learner.edition || '人教版');
  const [subjects, setSubjects] = useState(learner.subjects || []);
  const [aiProfile, setAiProfile] = useState(learner.aiProfile || '');
  const [memory, setMemory] = useState(null);
  const [audit, setAudit] = useState([]);
  const [messages, setMessages] = useState([]);
  const [pairCode, setPairCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageBody, setMessageBody] = useState('');
  const [auditFilter, setAuditFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [memoryOut, auditOut, messageOut] = await Promise.all([
        api.learnerMemory(learner.id).catch(() => null),
        api.learnerAudit(learner.id, 30).catch(() => ({ items: [] })),
        api.messages({ box: 'sent', learnerId: learner.id }).catch(() => ({ items: [] })),
      ]);
      setMemory(memoryOut);
      setAudit(auditOut?.items || []);
      setMessages(messageOut?.items || []);
      if (!learner.disabled) {
        try {
          const code = await api.learnerPairCode(learner.id);
          setPairCode(code?.code || '');
        } catch { setPairCode(''); }
      } else {
        setPairCode('');
      }
    } finally {
      setLoading(false);
    }
  }, [learner.id, learner.disabled]);

  useEffect(() => {
    setName(learner.name || '');
    setGrade(learner.grade || '一年级');
    setTerm(learner.term || '上');
    setEdition(learner.edition || '人教版');
    setSubjects(learner.subjects || []);
    setAiProfile(learner.aiProfile || '');
    load();
  }, [learner, load]);

  async function saveProfile() {
    setBusy(true);
    try {
      await api.patchLearner(learner.id, { name: name.trim() || learner.name, grade, term, edition, subjects });
      toast('孩子资料已保存');
      await onSaved?.();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function saveAiProfile() {
    setBusy(true);
    try {
      await api.patchLearner(learner.id, { aiProfile });
      toast('AI 提示词已保存');
      await onSaved?.();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function copyPair() {
    try {
      await navigator.clipboard.writeText(pairCode);
      toast('配对码已复制');
    } catch { toast(`配对码：${pairCode}`); }
  }

  async function resetPair() {
    if (!window.confirm('重置配对码？旧码会立即失效，已登录设备不受影响。')) return;
    setBusy(true);
    try {
      const out = await api.resetLearnerPairCode(learner.id);
      setPairCode(out?.code || '');
      toast('配对码已重置');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function toggleDisabled() {
    const next = !learner.disabled;
    if (next && !window.confirm('禁用后孩子端会立即退出，学习记录保留。确定禁用？')) return;
    setBusy(true);
    try {
      await api.patchLearner(learner.id, { disabled: next });
      toast(next ? '孩子端已禁用' : '孩子端已启用');
      await onSaved?.();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function setFactStatus(fact, status) {
    setBusy(true);
    try {
      await api.setMemoryFactStatus(learner.id, fact.id, status);
      setMemory(await api.learnerMemory(learner.id));
      toast(status === 'confirmed' ? '已确认这条记忆' : '已停用这条记忆');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function sendMessage() {
    const body = messageBody.trim();
    if (!body) return;
    setBusy(true);
    try {
      await api.sendMessage({ learnerId: learner.id, title: '家长留言', body });
      setMessageBody('');
      setMessageOpen(false);
      setMessages((await api.messages({ box: 'sent', learnerId: learner.id })).items || []);
      toast('站内信已发送给孩子');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  const shownAudit = audit.filter((item) => auditFilter === 'all' || item.status === auditFilter);
  const lastLogin = audit.find((item) => item.type === 'auth.learner.login');
  const facts = memory?.facts || [];
  const skills = memory?.skills || [];

  if (loading) return <Loading text="正在读取孩子档案…" />;

  return (
    <>
      <PageHead icon={IconShield} title="档案与账号" desc="孩子资料、账号、学习记忆、登录审计和家长留言。" />
      <div className="child-profile-grid">
        <section className="card">
          <div className="card-head"><div><h3>孩子资料</h3><p className="muted">姓名、学段和教材</p></div><span className={`pill ${learner.disabled ? 'warn' : 'ok'}`}>{learner.disabled ? '已禁用' : '使用中'}</span></div>
          <label className="f"><span>姓名</span><input className="i" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="grid2">
            <label className="f"><span>年级</span><Select value={grade} onChange={setGrade} options={['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三', '高一', '高二', '高三'].map((item) => ({ value: item, label: item }))} ariaLabel="年级" /></label>
            <label className="f"><span>学期</span><Select value={term} onChange={setTerm} options={[{ value: '上', label: '上学期' }, { value: '下', label: '下学期' }]} ariaLabel="学期" /></label>
          </div>
          <label className="f"><span>教材版本</span><input className="i" value={edition} onChange={(e) => setEdition(e.target.value)} /></label>
          <div className="chips" style={{ marginBottom: 10 }}>
            {['语文', '数学', '英语', '科学', '道德与法治'].map((item) => {
              const current = subjects.find((subject) => subject.key === item || subject.label === item);
              const on = current ? current.on !== false : false;
              return <button key={item} className={on ? 'on' : ''} onClick={() => {
                setSubjects((cur) => {
                  const exists = cur.find((subject) => subject.key === item || subject.label === item);
                  if (exists) return cur.map((subject) => subject === exists ? { ...subject, on: !on } : subject);
                  return [...cur, { key: item, label: item, on: true }];
                });
              }}>{item}</button>;
            })}
          </div>
          <button className="btn pri mini" onClick={saveProfile} disabled={busy}>{busy ? '保存中…' : '保存资料'}</button>
        </section>

        <section className="card">
          <div className="card-head"><div><h3>账号与设备</h3><p className="muted">孩子端配对登录</p></div><span className={`pill ${learner.disabled ? 'warn' : 'ok'}`}>{learner.disabled ? '已禁用' : '使用中'}</span></div>
          <div className="muted">长期配对码</div>
          <div className="child-pair-code">{pairCode ? `${pairCode.slice(0, 3)} ${pairCode.slice(3)}` : learner.disabled ? '账号已禁用' : '读取中…'}</div>
          <div className="chips">
            <button className="btn ghost mini" onClick={copyPair} disabled={!pairCode}><IconCopy size={13} />复制</button>
            <button className="btn ghost mini" onClick={resetPair} disabled={busy || learner.disabled}><IconRefresh size={13} />重置</button>
          </div>
          <div className="row"><span className="grow muted">最近登录</span><b>{lastLogin ? fmtDate(lastLogin.createdAt) : '—'}</b></div>
          <div className="row"><span className="grow muted">账号状态</span><b>{learner.disabled ? '已停用' : '启用中'}</b></div>
          <button className={`btn ${learner.disabled ? 'pri' : 'ghost'} mini`} onClick={toggleDisabled} disabled={busy}>{learner.disabled ? '启用账号' : '禁用账号'}</button>
        </section>

        <section className="card">
          <div className="card-head"><div><h3>AI 提示词</h3><p className="muted">老师需要知道的偏好、习惯和禁忌</p></div></div>
          <textarea className="i" rows={5} value={aiProfile} onChange={(e) => setAiProfile(e.target.value)} placeholder="例如：先看例子再做题；连续 15 分钟需要休息。" style={{ width: '100%' }} />
          <div className="chips" style={{ marginTop: 8 }}><button className="btn pri mini" onClick={saveAiProfile} disabled={busy}>保存提示词</button></div>
        </section>

        <section className="card">
          <div className="card-head"><div><h3>学习记忆</h3><p className="muted">系统从学习证据形成，家长可确认</p></div><span className="pill">{facts.length} 条事实</span></div>
          {facts.map((fact) => (
            <div className="row" key={fact.id} style={{ alignItems: 'flex-start' }}>
              <span className={`pill ${fact.status === 'confirmed' ? 'ok' : fact.status === 'retired' ? 'mark' : 'warn'}`}>{fact.status === 'confirmed' ? '已确认' : fact.status === 'retired' ? '已停用' : '待确认'}</span>
              <div className="grow"><div style={{ fontSize: '.8rem' }}>{fact.value}</div><div className="muted" style={{ fontSize: '.7rem' }}>{fact.domain} · {fact.key}</div></div>
              {fact.status !== 'confirmed' ? <button className="btn ghost mini" onClick={() => setFactStatus(fact, 'confirmed')} disabled={busy}>确认</button> : null}
              {fact.status !== 'retired' ? <button className="btn ghost danger mini" onClick={() => setFactStatus(fact, 'retired')} disabled={busy}>停用</button> : null}
            </div>
          ))}
          {skills.slice(0, 6).map((skill) => (
            <div className="row" key={skill.skill}>
              <span className="grow">{skill.skill} <span className="muted">· {skill.subject}</span></span>
              <span className={`pill ${skill.mastery < 0.55 ? 'warn' : 'ok'}`}>{Math.round((skill.mastery || 0) * 100)}%</span>
            </div>
          ))}
          {!facts.length && !skills.length ? <p className="muted">还没有学习记忆，等孩子做几次练习后再看。</p> : null}
        </section>

        <section className="card child-audit-card">
          <div className="card-head"><div><h3>审计日志</h3><p className="muted">主要展示孩子端登录、失败和账号操作</p></div><span className="pill">{audit.length} 条</span></div>
          <div className="chips" style={{ marginBottom: 8 }}>
            <button className={auditFilter === 'all' ? 'on' : ''} onClick={() => setAuditFilter('all')}>全部</button>
            <button className={auditFilter === 'success' ? 'on' : ''} onClick={() => setAuditFilter('success')}>成功</button>
            <button className={auditFilter === 'failed' ? 'on' : ''} onClick={() => setAuditFilter('failed')}>失败</button>
          </div>
          <div className="table-wrap">
            <table className="ug-table">
              <thead><tr><th>时间</th><th>事件</th><th>设备</th><th>来源 IP</th><th>结果</th></tr></thead>
              <tbody>
                {shownAudit.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{fmtDate(item.createdAt)}</td>
                    <td>{item.label}</td>
                    <td>{item.device || '孩子端'}</td>
                    <td className="mono">{item.ip || '—'}</td>
                    <td><span className={`pill ${item.status === 'failed' ? 'mark' : 'ok'}`}>{item.status === 'failed' ? '失败' : '成功'}</span></td>
                  </tr>
                ))}
                {!shownAudit.length ? <tr><td className="ug-empty" colSpan={5}>还没有登录记录</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><div><h3>家长留言</h3><p className="muted">只给孩子看的站内信</p></div><button className="btn ghost mini" onClick={() => setMessageOpen(true)}><IconMail size={13} />发送</button></div>
          {messages.slice(0, 6).map((item) => (
            <div className="row" key={item.id} style={{ alignItems: 'flex-start' }}>
              <span className="pill">留言</span>
              <div className="grow"><div style={{ fontSize: '.8rem' }}>{item.body}</div><div className="muted" style={{ fontSize: '.7rem' }}>{fmtDate(item.createdAt)}</div></div>
            </div>
          ))}
          {!messages.length ? <p className="muted">还没有给孩子发送留言。</p> : null}
        </section>
      </div>

      {messageOpen ? (
        <Modal title="发送家长留言" onClose={() => { if (!busy) setMessageOpen(false); }}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setMessageOpen(false)} disabled={busy}>取消</button><button className="btn pri mini" onClick={sendMessage} disabled={busy}>{busy ? '发送中…' : '发送'}</button></div>}>
          <label className="f"><span>内容</span><textarea className="i" rows={4} value={messageBody} onChange={(e) => setMessageBody(e.target.value)} placeholder="例如：今天先做数学错题，读完一章就可以休息。" /></label>
        </Modal>
      ) : null}
    </>
  );
}
