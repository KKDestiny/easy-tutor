import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconDownload, IconTarget, IconTrash } from '../icons.jsx';

const DOMAIN_OPTIONS = [
  { value: 'preference', label: '偏好' },
  { value: 'habit', label: '习惯' },
  { value: 'constraint', label: '限制' },
  { value: 'goal', label: '目标' },
  { value: 'learning', label: '学习情况' },
];
const DOMAIN_LABELS = Object.fromEntries(DOMAIN_OPTIONS.map((item) => [item.value, item.label]));
const SOURCE_LABELS = {
  parent: '家长补充',
  ai: 'AI 整理',
  rules: '学习记录',
  llm: 'AI 整理',
  agent_thread: '老师协作',
};

function domainLabel(domain) {
  return DOMAIN_LABELS[domain] || domain || '其他';
}

function sourceLabel(source) {
  return SOURCE_LABELS[source] || source || '—';
}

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
          {domainLabel(fact.domain)} · {fact.key} · 置信度 {pct(fact.confidence)} · 来源 {sourceLabel(fact.source)}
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

export default function LearnerMemory({ learnerId, learner, onSaved } = {}) {
  const toast = useToast();
  const fixedId = learnerId ? String(learnerId) : '';
  const [learners, setLearners] = useState([]);
  const [lid, setLid] = useState(fixedId);
  const [memory, setMemory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearConfirm, setClearConfirm] = useState('');
  const [clearTranscripts, setClearTranscripts] = useState(false);
  const [prefBusy, setPrefBusy] = useState(false);
  const [aiProfile, setAiProfile] = useState(learner?.aiProfile || '');
  const [factForm, setFactForm] = useState({ domain: 'preference', key: '', value: '' });

  useEffect(() => {
    setAiProfile(learner?.aiProfile || '');
  }, [learner?.id, learner?.aiProfile]);

  const load = useCallback(async (id) => {
    if (!id) {
      setMemory(null);
      setLoading(false);
      return;
    }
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

  // 放在孩子工作台时固定当前孩子，不再拉取和切换其他孩子。
  useEffect(() => {
    if (fixedId) {
      setLid(fixedId);
      load(fixedId);
      return;
    }
    api.learners().then((rows) => {
      setLearners(rows || []);
      const first = rows?.[0]?.id || '';
      setLid(first);
      if (first) load(first);
      else setLoading(false);
    }).catch((e) => { toast(e.message); setLoading(false); });
  }, [fixedId, load, toast]);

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

  function openAddFact() {
    setFactForm({ domain: 'preference', key: '', value: '' });
    setAddOpen(true);
  }

  async function addFact() {
    if (!lid) return;
    const key = factForm.key.trim();
    const value = factForm.value.trim();
    if (!key || !value) {
      toast('请填写记忆标签和具体内容');
      return;
    }
    setAddBusy(true);
    try {
      await api.createMemoryFact(lid, { domain: factForm.domain, key, value });
      setAddOpen(false);
      toast('记忆事实已新增，已用于后续 AI 教学');
      await load(lid);
    } catch (e) {
      toast(e.message);
    } finally {
      setAddBusy(false);
    }
  }

  async function generateCandidates() {
    if (!lid) return;
    setGenBusy(true);
    try {
      const out = await api.generateMemoryCandidates(lid, { limit: 5 });
      if (!out?.generated) {
        toast(out?.reason === 'no_records'
          ? '还没有练习或学习记录，暂时无法生成候选事实'
          : '没有新的候选事实，已有标签不会重复生成');
        return;
      }
      toast(`已生成 ${out.generated} 条候选事实，请在下方确认`);
      await load(lid);
    } catch (e) {
      toast(e.message);
    } finally {
      setGenBusy(false);
    }
  }

  async function exportMemory() {
    if (!lid || exportBusy) return;
    setExportBusy(true);
    try {
      const data = await api.exportLearnerMemory(lid);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `easy-tutor-memory-${data.learner?.name || lid}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('学习记忆已导出');
    } catch (e) {
      toast(e.message);
    } finally {
      setExportBusy(false);
    }
  }

  async function clearMemory() {
    if (!lid) return;
    if (clearConfirm.trim().toUpperCase() !== 'CLEAR') {
      toast('请输入 CLEAR 确认清空');
      return;
    }
    setClearBusy(true);
    try {
      const out = await api.clearLearnerMemory(lid, {
        confirm: 'CLEAR',
        includeTranscripts: clearTranscripts,
      });
      setClearOpen(false);
      setClearConfirm('');
      toast(`已清空学习记忆${out.counts?.learner_facts ? `（${out.counts.learner_facts} 条事实）` : ''}`);
      await load(lid);
      await onSaved?.();
    } catch (e) {
      toast(e.message);
    } finally {
      setClearBusy(false);
    }
  }

  async function saveAiProfile() {
    if (!learner?.id) return;
    setPrefBusy(true);
    try {
      await api.patchLearner(learner.id, { aiProfile });
      toast('AI 辅导偏好已保存');
      await onSaved?.();
    } catch (e) {
      toast(e.message);
    } finally {
      setPrefBusy(false);
    }
  }

  const skills = memory?.skills || [];
  const facts = memory?.facts || [];
  const evidence = memory?.evidence || [];

  return (
    <>
      <PageHead icon={IconTarget} title="学习画像"
        desc={fixedId
          ? `根据${learner?.name ? `「${learner.name}」` : '孩子'}的练习证据与家长补充形成的学习画像。可维护 AI 记忆事实和辅导偏好，候选事实确认后才会进入教学上下文。`
          : '系统根据学习证据形成的孩子画像。候选事实需要家长确认，确认后才会用于教学。'}>
        <button type="button" className="btn ghost mini" onClick={openAddFact} disabled={!lid || genBusy}>
          新增记忆
        </button>
        <button type="button" className="btn pri mini" onClick={generateCandidates} disabled={!lid || genBusy || addBusy}>
          {genBusy ? '生成中…' : '从学习记录生成'}
        </button>
        <button type="button" className="btn ghost mini" onClick={exportMemory} disabled={!lid || exportBusy}>
          <IconDownload size={14} />{exportBusy ? '导出中…' : '导出记忆'}
        </button>
        <button type="button" className="btn ghost danger mini" disabled={!lid || clearBusy}
          onClick={() => { setClearConfirm(''); setClearTranscripts(false); setClearOpen(true); }}>
          <IconTrash size={14} />清空记忆
        </button>
        {fixedId ? null : (
          <Select
            value={lid}
            onChange={changeLearner}
            options={learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))}
            ariaLabel="选择孩子"
            className="ug-select"
          />
        )}
      </PageHead>

      {loading ? <Loading /> : !memory ? <p className="muted">还没有可用的学习画像。先让孩子做几道练习，或手动新增记忆事实。</p> : (
        <>
          <div className="overview-strip">
            <div className="stat"><span>知识点</span><b>{skills.length}</b><span>有证据的知识点</span></div>
            <div className="stat"><span>薄弱点</span><b>{memory.weakSkills?.length || 0}</b><span>掌握度低于 55%</span></div>
            <div className="stat"><span>学习证据</span><b>{evidence.length}</b><span>最近 {evidence.length} 条</span></div>
            <div className="stat"><span>已确认事实</span><b>{memory.confirmedFacts?.length || 0}</b><span>用于个性化教学</span></div>
          </div>

          <div className="card">
            <div className="card-head"><h3>AI 记忆事实</h3><span className="muted">候选事实不会直接使用，家长确认或停用后生效</span></div>
            {facts.map((fact) => <FactRow key={fact.id} fact={fact} onStatus={setStatus} busy={busy} />)}
            {!facts.length ? <p className="muted">还没有记忆事实。可以手动新增，或从孩子的学习记录生成候选事实。</p> : null}
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h3>AI 辅导偏好</h3>
                <p className="muted">家长写给 AI 老师的自由文本，不会向孩子复述，也不会覆盖教学与安全规则</p>
              </div>
            </div>
            <textarea className="i" rows={5} value={aiProfile} maxLength={4000}
              onChange={(e) => setAiProfile(e.target.value)}
              placeholder="例如：先看例子再做题；连续 15 分钟需要休息；讲应用题时先让孩子圈出已知条件。"
              style={{ width: '100%' }} />
            <div className="chips" style={{ marginTop: 8 }}>
              <button type="button" className="btn pri mini" onClick={saveAiProfile} disabled={prefBusy || !learner?.id}>
                {prefBusy ? '保存中…' : '保存偏好'}
              </button>
            </div>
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
      {addOpen ? (
        <Modal
          title="新增记忆事实"
          onClose={() => { if (!addBusy) setAddOpen(false); }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={addBusy}
                onClick={() => setAddOpen(false)}>取消</button>
              <button type="button" className="btn pri mini" disabled={addBusy} onClick={addFact}>
                {addBusy ? '保存中…' : '保存并启用'}
              </button>
            </div>
          )}
        >
          <div className="grid2">
            <label className="f">
              <span>类别</span>
              <Select value={factForm.domain} ariaLabel="记忆类别" options={DOMAIN_OPTIONS}
                onChange={(domain) => setFactForm((cur) => ({ ...cur, domain }))} />
            </label>
            <label className="f">
              <span>标签</span>
              <input className="i" value={factForm.key} maxLength={80}
                placeholder="例如：讲解方式、注意力时长"
                onChange={(e) => setFactForm((cur) => ({ ...cur, key: e.target.value }))} />
            </label>
          </div>
          <label className="f">
            <span>具体内容</span>
            <textarea className="i" rows={4} value={factForm.value} maxLength={1000}
              placeholder="例如：先看一个例子再开始做题，连续学习 15 分钟后需要短休息。"
              style={{ width: '100%' }}
              onChange={(e) => setFactForm((cur) => ({ ...cur, value: e.target.value }))} />
          </label>
          <p className="hint">新增后立即标记为“已确认”，会进入备课、深研、阅读辅导等 AI 教学上下文。</p>
        </Modal>
      ) : null}

      {clearOpen ? (
        <ConfirmDialog
          title="清空学习记忆"
          message="会删除记忆事实、技能掌握度、学习证据、学习事件与老师协作摘要。默认保留老师协作原文；勾选后连对话记录一起删除。此操作不可恢复。"
          confirmText="清空记忆"
          danger
          busy={clearBusy}
          onCancel={() => { if (!clearBusy) setClearOpen(false); }}
          onConfirm={clearMemory}
        >
          <label className="f"><span>输入 CLEAR 确认</span>
            <input className="i" value={clearConfirm} onChange={(e) => setClearConfirm(e.target.value)}
              placeholder="CLEAR" autoFocus />
          </label>
          <label className="row" style={{ alignItems: 'center', gap: 8, paddingTop: 8 }}>
            <input type="checkbox" checked={clearTranscripts}
              onChange={(e) => setClearTranscripts(e.target.checked)} />
            <span className="muted">同时删除老师协作原文（不可恢复）</span>
          </label>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
