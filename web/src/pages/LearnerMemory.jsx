import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, PageHead, Select, useToast } from '../components.jsx';
import { IconTarget } from '../icons.jsx';

function pct(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

function FactRow({ fact, onStatus, busy }) {
  return (
    <div className="row" style={{ alignItems: 'flex-start' }}>
      <span className={`pill ${fact.status === 'confirmed' ? 'ok' : fact.status === 'retired' ? 'mark' : 'warn'}`}>
        {fact.status === 'confirmed' ? '已确认' : fact.status === 'retired' ? '已退休' : '待确认'}
      </span>
      <div className="grow">
        <div style={{ fontSize: '.84rem' }}>{fact.value}</div>
        <div className="muted" style={{ fontSize: '.66rem' }}>
          {fact.domain} · {fact.key} · 置信度 {pct(fact.confidence)} · 来源 {fact.source || '—'}
        </div>
      </div>
      {fact.status !== 'confirmed' ? (
        <button className="btn ghost mini" disabled={busy} onClick={() => onStatus(fact, 'confirmed')}>确认</button>
      ) : null}
      {fact.status !== 'retired' ? (
        <button className="btn ghost danger mini" disabled={busy} onClick={() => onStatus(fact, 'retired')}>不再使用</button>
      ) : null}
    </div>
  );
}

export default function LearnerMemory() {
  const toast = useToast();
  const [learners, setLearners] = useState([]);
  const [lid, setLid] = useState('');
  const [memory, setMemory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (id) => {
    if (!id) return;
    setLoading(true);
    try {
      setMemory(await api.learnerMemory(id));
    } catch (e) {
      toast(e.message);
      setMemory(null);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    api.learners().then((rows) => {
      setLearners(rows || []);
      const first = rows?.[0]?.id || '';
      setLid(first);
      if (first) load(first);
      else setLoading(false);
    }).catch((e) => { toast(e.message); setLoading(false); });
  }, [load, toast]);

  async function changeLearner(id) {
    setLid(id);
    await load(id);
  }

  async function setStatus(fact, status) {
    setBusy(true);
    try {
      await api.setMemoryFactStatus(lid, fact.id, status);
      toast(status === 'confirmed' ? '已确认这条记忆' : '已停用这条记忆');
      await load(lid);
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  const skills = memory?.skills || [];
  const facts = memory?.facts || [];
  const evidence = memory?.evidence || [];

  return (
    <>
      <PageHead icon={IconTarget} title="学习记忆" desc="系统根据学习证据形成的孩子画像。候选事实需要家长确认，确认后才会用于教学。">
        <Select
          value={lid}
          onChange={changeLearner}
          options={learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))}
          ariaLabel="选择孩子"
          className="ug-select"
        />
      </PageHead>

      {loading ? <Loading /> : !memory ? <p className="muted">还没有可用的学习记忆。先让孩子做几道练习或完成一次辅导。</p> : (
        <>
          <div className="overview-strip">
            <div className="stat"><span>知识点</span><b>{skills.length}</b><span>有证据的知识点</span></div>
            <div className="stat"><span>薄弱点</span><b>{memory.weakSkills?.length || 0}</b><span>掌握度低于 55%</span></div>
            <div className="stat"><span>学习证据</span><b>{evidence.length}</b><span>最近 {evidence.length} 条</span></div>
            <div className="stat"><span>已确认事实</span><b>{memory.confirmedFacts?.length || 0}</b><span>用于个性化教学</span></div>
          </div>

          <div className="card">
            <div className="card-head"><h3>待确认与已确认</h3><span className="muted">候选事实不会直接写成事实，家长可确认或停用</span></div>
            {facts.map((fact) => <FactRow key={fact.id} fact={fact} onStatus={setStatus} busy={busy} />)}
            {!facts.length ? <p className="muted">还没有记录学习偏好或习惯。等练习与辅导积累后再来看。</p> : null}
          </div>

          <div className="card">
            <div className="card-head"><h3>知识点状态</h3><span className="muted">按掌握度从低到高</span></div>
            <div className="table-wrap">
              <table className="ug-table">
                <thead><tr><th>知识点</th><th>学科</th><th className="num">掌握度</th><th className="num">证据</th><th>常见错因</th><th>下次复习</th></tr></thead>
                <tbody>
                  {skills.map((skill) => (
                    <tr key={skill.skill}>
                      <td className="strong">{skill.skill}</td>
                      <td>{skill.subject || '—'}</td>
                      <td className="num">{pct(skill.mastery)}</td>
                      <td className="num">{skill.evidenceCount}</td>
                      <td>{(skill.errorPatterns || []).join('、') || '—'}</td>
                      <td className="mono">{skill.nextReviewAt ? new Date(skill.nextReviewAt).toLocaleDateString() : '—'}</td>
                    </tr>
                  ))}
                  {!skills.length ? <tr><td className="ug-empty" colSpan={6}>还没有知识点证据</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>最近证据</h3><span className="muted">AI 个性化判断的依据</span></div>
            <div className="table-wrap">
              <table className="ug-table">
                <thead><tr><th>时间</th><th>类型</th><th>知识点</th><th>结果</th><th>错因</th></tr></thead>
                <tbody>
                  {evidence.map((item, index) => (
                    <tr key={`${item.createdAt}-${index}`}>
                      <td className="mono">{item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}</td>
                      <td>{item.type}</td>
                      <td>{item.skill || '—'}</td>
                      <td><span className={`pill ${item.outcome === 'correct' ? 'ok' : item.outcome === 'wrong' ? 'mark' : ''}`}>{item.outcome || '—'}</span></td>
                      <td>{item.errorType || '—'}</td>
                    </tr>
                  ))}
                  {!evidence.length ? <tr><td className="ug-empty" colSpan={5}>还没有学习证据</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
