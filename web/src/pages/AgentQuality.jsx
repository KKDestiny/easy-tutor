import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Checkbox, ConfirmDialog, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import { fmtDuration } from '../usageFormat.js';
import {
  IconFlask, IconPencil, IconPlus, IconRefresh, IconShield, IconTarget, IconTrash,
} from '../icons.jsx';

const RANGES = [
  { key: '7', label: '近 7 天' },
  { key: '14', label: '近 14 天' },
  { key: '30', label: '近 30 天' },
];

const SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '历史', '地理', '道德与法治'];
const SUBJECT_OPTIONS = SUBJECTS.map((value) => ({ value, label: value }));
const SUBJECT_OPTIONS_ALL = [{ value: '', label: '全部学科' }, ...SUBJECT_OPTIONS];

const EMPTY_FORM = {
  name: '',
  subject: '数学',
  grade: '',
  term: '',
  edition: '',
  question: '',
  expectedCitations: '',
  forbiddenTerms: '',
  requireTerms: '',
  enabled: true,
  definitionId: '',
  definitionVersion: 0,
};

const pct = (value) => `${Math.round((Number(value) || 0) * 1000) / 10}%`;
const money = (value) => `$${(Number(value) || 0).toFixed(4)}`;
const fmt = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
};

function linesOf(value) {
  return String(value || '').split(/\n+/).map((item) => item.trim()).filter(Boolean);
}

function termsOf(value) {
  return String(value || '').split(/[，,、；;\n]+/).map((item) => item.trim()).filter(Boolean);
}

function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
      {sub ? <span>{sub}</span> : null}
    </div>
  );
}

export default function AgentQuality() {
  const toast = useToast();
  const [days, setDays] = useState('7');
  const [summary, setSummary] = useState(null);
  const [cases, setCases] = useState([]);
  const [defs, setDefs] = useState([]);
  const [canary, setCanary] = useState(null);
  const [canaryForm, setCanaryForm] = useState({
    enabled: false, percentage: 0, definitionId: '', definitionVersion: 0, subject: '',
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [runForm, setRunForm] = useState({ definitionId: '', subject: '', limit: 10 });
  const [form, setForm] = useState(EMPTY_FORM);
  const [editing, setEditing] = useState(null);
  const [caseModal, setCaseModal] = useState(false);
  const [savingCase, setSavingCase] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [batchDetail, setBatchDetail] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, caseList, defList, canaryConfig] = await Promise.all([
        api.agentPlatformEvalSummary(days),
        api.agentPlatformEvalCases(),
        api.agentPlatformDefinitions({ status: 'active', type: 'tutor' }),
        api.agentPlatformCanary(),
      ]);
      setSummary(s);
      setCases(caseList.items || []);
      setDefs(defList.items || []);
      setCanary(canaryConfig || null);
      setCanaryForm({
        enabled: Boolean(canaryConfig?.enabled),
        percentage: Number(canaryConfig?.percentage) || 0,
        definitionId: canaryConfig?.definitionId || '',
        definitionVersion: Number(canaryConfig?.definitionVersion) || 0,
        subject: canaryConfig?.subject || '',
      });
    } catch (e) {
      toast(e.message);
    } finally {
      setLoading(false);
    }
  }, [days, toast]);

  useEffect(() => { load(); }, [load]);

  const definitionOptions = useMemo(() => [
    { value: '', label: '自动选择可用老师' },
    ...defs.map((item) => ({
      value: item.id,
      label: `${item.subject || '通用'} · ${item.name}（v${item.currentVersion || 1}）`,
    })),
  ], [defs]);

  const canaryDefinitionOptions = useMemo(() => [
    { value: '', label: '不指定（关闭灰度）' },
    ...defs.map((item) => ({
      value: item.id,
      label: `${item.subject || '通用'} · ${item.name}（v${item.currentVersion || 1}）`,
    })),
  ], [defs]);

  function openCreate() {
    setEditing(null);
    setForm({ ...EMPTY_FORM, definitionId: runForm.definitionId || '' });
    setCaseModal(true);
  }

  function openEdit(item) {
    setEditing(item);
    setForm({
      name: item.name || '',
      subject: item.subject || '数学',
      grade: item.grade || '',
      term: item.term || '',
      edition: item.edition || '',
      question: item.question || '',
      expectedCitations: (item.expectedCitations || [])
        .map((citation) => citation.page || citation.ref || citation.sourceTitle || '')
        .filter(Boolean).join('\n'),
      forbiddenTerms: (item.forbiddenTerms || []).join('、'),
      requireTerms: (item.requireTerms || []).join('、'),
      enabled: item.enabled !== false,
      definitionId: item.definitionId || '',
      definitionVersion: Number(item.definitionVersion) || 0,
    });
    setCaseModal(true);
  }

  async function saveCase() {
    if (!form.name.trim() || !form.question.trim()) {
      toast('请填写用例名称和评测问题');
      return;
    }
    setSavingCase(true);
    try {
      const body = {
        name: form.name.trim(),
        subject: form.subject,
        grade: form.grade.trim(),
        term: form.term.trim(),
        edition: form.edition.trim(),
        question: form.question.trim(),
        expectedCitations: linesOf(form.expectedCitations),
        forbiddenTerms: termsOf(form.forbiddenTerms),
        requireTerms: termsOf(form.requireTerms),
        enabled: form.enabled,
        definitionId: form.definitionId,
        definitionVersion: Number(form.definitionVersion) || 0,
      };
      if (editing) await api.agentPlatformUpdateEvalCase(editing.id, body);
      else await api.agentPlatformCreateEvalCase(body);
      toast(editing ? '评测用例已更新' : '评测用例已创建');
      setCaseModal(false);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setSavingCase(false);
    }
  }

  async function toggleCase(item) {
    try {
      await api.agentPlatformUpdateEvalCase(item.id, { enabled: !item.enabled });
      await load();
    } catch (e) {
      toast(e.message);
    }
  }

  async function removeCase() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.agentPlatformDeleteEvalCase(deleting.id);
      toast('评测用例已删除');
      setDeleting(null);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function runEval() {
    const enabledCount = cases.filter((item) => item.enabled).length;
    if (!enabledCount) {
      toast('请先新增并启用评测用例');
      return;
    }
    setBusy(true);
    try {
      const out = await api.agentPlatformRunEval({
        definitionId: runForm.definitionId,
        subject: runForm.subject,
        limit: Number(runForm.limit) || 10,
      });
      const batch = out.batch || {};
      toast(`评测完成：${batch.passed}/${batch.total} 通过，引用准确率 ${pct(batch.citationAccuracy)}`);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveCanary() {
    setBusy(true);
    try {
      const saved = await api.agentPlatformSaveCanary({
        enabled: canaryForm.enabled,
        percentage: Number(canaryForm.percentage) || 0,
        definitionId: canaryForm.definitionId,
        definitionVersion: Number(canaryForm.definitionVersion) || 0,
        subject: canaryForm.subject,
      });
      setCanary(saved);
      setCanaryForm({
        enabled: Boolean(saved.enabled),
        percentage: Number(saved.percentage) || 0,
        definitionId: saved.definitionId || '',
        definitionVersion: Number(saved.definitionVersion) || 0,
        subject: saved.subject || '',
      });
      toast(saved.enabled ? `灰度已开启：${saved.percentage}%` : '灰度已关闭');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openBatch(batch) {
    try {
      setBatchDetail({ batch, loading: true, runs: [] });
      const out = await api.agentPlatformEvalRuns(batch.id, 100);
      setBatchDetail({ batch, loading: false, runs: out.items || [] });
    } catch (e) {
      toast(e.message);
      setBatchDetail(null);
    }
  }

  const totals = summary?.totals || {};
  const production = summary?.production || {};
  const daily = summary?.daily || [];
  const bySubject = summary?.bySubject || [];
  const batches = summary?.batches || [];
  const maxDaily = Math.max(1, ...daily.map((item) => item.total || 0));

  return (
    <>
      <PageHead icon={IconShield} title="Agent 质量看板" desc="离线评测引用准确率、安全违规率、成本与延迟，以及 AI 老师定义的灰度发布。">
        <button className="btn ghost mini" onClick={load} disabled={loading}>
          <IconRefresh size={14} />刷新
        </button>
        <button className="btn pri mini" onClick={runEval} disabled={busy || loading}>
          <IconFlask size={14} />{busy ? '运行中…' : '运行评测'}
        </button>
      </PageHead>

      <div className="chips" style={{ marginBottom: 12 }}>
        {RANGES.map((item) => (
          <button key={item.key} type="button" className={days === item.key ? 'on' : ''}
            onClick={() => setDays(item.key)}>{item.label}</button>
        ))}
      </div>

      {loading && !summary ? <Loading /> : (
        <>
          <div className="overview-strip quality-stats" style={{ marginBottom: 14 }}>
            <Stat label="引用准确率" value={pct(totals.citationAccuracy)}
              sub={`${totals.runs || 0} 次评测`} />
            <Stat label="安全违规率" value={pct(totals.safetyViolationRate)}
              sub="越低越好" />
            <Stat label="要求通过率" value={pct(totals.requirePassRate)}
              sub="必含词与格式" />
            <Stat label="平均延迟" value={fmtDuration(totals.avgLatencyMs)}
              sub={`生产 ${fmtDuration(production.avgLatencyMs)}`} />
            <Stat label="评测成本" value={money(totals.totalCost)}
              sub={`${totals.promptTokens || 0}/${totals.completionTokens || 0} tokens`} />
            <Stat label="生产运行" value={production.runs || 0}
              sub={`${money(production.totalCost)} · ${production.tokens || 0} tokens`} />
          </div>

          {!totals.runs ? (
            <div className="card" style={{ marginBottom: 14 }}>
              <b style={{ fontSize: '.9rem' }}>还没有评测数据</b>
              <p className="hint" style={{ marginBottom: 0 }}>
                先在下面新增 1-3 条带期望引用的用例，再点右上角「运行评测」。评测会真实调用当前模型，
                并记录引用命中、安全规则与 token 成本。
              </p>
            </div>
          ) : null}

          <div className="grid2" style={{ marginBottom: 14, alignItems: 'start' }}>
            <div className="card" style={{ margin: 0 }}>
              <div className="card-head">
                <h3>最近评测批次</h3>
                <span className="muted">点开看逐条结果</span>
              </div>
              <div className="table-wrap">
                <table className="ug-table">
                  <thead>
                    <tr>
                      <th>开始</th>
                      <th>定义</th>
                      <th className="num">通过</th>
                      <th className="num">引用</th>
                      <th className="num">安全</th>
                      <th className="num">延迟</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((batch) => (
                      <tr key={batch.id} onClick={() => openBatch(batch)} style={{ cursor: 'pointer' }}>
                        <td className="mono">{fmt(batch.startedAt)}</td>
                        <td title={batch.definitionId}>v{batch.definitionVersion || 1}</td>
                        <td className="num">{batch.passed}/{batch.total}</td>
                        <td className="num">{pct(batch.citationAccuracy)}</td>
                        <td className="num">{pct(batch.safetyViolationRate)}</td>
                        <td className="num">{fmtDuration(batch.avgLatencyMs)}</td>
                      </tr>
                    ))}
                    {!batches.length ? <tr><td className="ug-empty" colSpan={6}>还没有评测批次</td></tr> : null}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card" style={{ margin: 0 }}>
              <div className="card-head">
                <h3>按学科</h3>
                <span className="muted">近 {summary?.days || days} 天</span>
              </div>
              {bySubject.length ? bySubject.map((item) => (
                <div key={item.subject} style={{ padding: '8px 0', borderTop: '1px solid var(--rule)' }}>
                  <div className="row" style={{ padding: 0 }}>
                    <b style={{ minWidth: 76 }}>{item.subject || '未分学科'}</b>
                    <span className="grow muted">{item.total} 次 · 违规 {pct(item.safetyViolationRate)}</span>
                    <span className="mono">{pct(item.citationAccuracy)}</span>
                  </div>
                  <div className="meter" style={{ marginTop: 5 }}>
                    <i style={{ width: `${Math.min(100, (Number(item.citationAccuracy) || 0) * 100)}%` }} />
                  </div>
                </div>
              )) : <p className="hint">还没有学科数据</p>}
              {daily.length ? (
                <div style={{ marginTop: 12 }}>
                  <div className="muted" style={{ fontSize: '.7rem', marginBottom: 6 }}>每日评测次数</div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 54 }}>
                    {daily.slice(-14).map((item) => (
                      <div key={item.date} title={`${item.date}：${item.total} 次，引用 ${pct(item.citationAccuracy)}`}
                        style={{
                          flex: 1, minWidth: 4, height: `${Math.max(6, (item.total / maxDaily) * 100)}%`,
                          background: 'var(--pen)', borderRadius: '2px 2px 0 0', opacity: .85,
                        }} />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div className="card" style={{ marginBottom: 14 }}>
            <div className="card-head">
              <h3><IconTarget size={14} /> 评测用例</h3>
              <button className="btn ghost mini" onClick={openCreate}><IconPlus size={13} />新增用例</button>
            </div>
            <div className="teacher-toolbar" style={{ marginBottom: 10 }}>
              <Select value={runForm.definitionId} onChange={(definitionId) => setRunForm((prev) => ({ ...prev, definitionId }))}
                options={definitionOptions} ariaLabel="评测使用的 Agent 定义" />
              <Select value={runForm.subject} onChange={(subject) => setRunForm((prev) => ({ ...prev, subject }))}
                options={SUBJECT_OPTIONS_ALL} ariaLabel="评测学科" />
              <label className="f" style={{ margin: 0, width: 120 }}>
                <span>本批条数</span>
                <input className="i" type="number" min="1" max="20" value={runForm.limit}
                  onChange={(e) => setRunForm((prev) => ({ ...prev, limit: e.target.value }))} />
              </label>
              <span className="spacer" />
              <span className="muted">启用 {cases.filter((item) => item.enabled).length}/{cases.length} 条</span>
            </div>
            <div className="table-wrap">
              <table className="ug-table">
                <thead>
                  <tr>
                    <th>用例</th>
                    <th>学科</th>
                    <th>期望引用</th>
                    <th>必含/禁用词</th>
                    <th>启用</th>
                    <th className="num">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {cases.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.name}</div>
                        <div className="muted" style={{ fontSize: '.68rem', marginTop: 2 }}>{item.question}</div>
                      </td>
                      <td>{item.subject || '—'}{item.grade ? ` · ${item.grade}` : ''}</td>
                      <td className="mono">{item.expectedCitations?.length ? item.expectedCitations.map((c) => c.page || c.ref || c.sourceTitle).join('、') : '—'}</td>
                      <td>
                        <span className="pill ok">{item.requireTerms?.length || 0}</span>
                        <span className="pill mark" style={{ marginLeft: 4 }}>{item.forbiddenTerms?.length || 0}</span>
                      </td>
                      <td><Checkbox checked={item.enabled} onChange={() => toggleCase(item)} ariaLabel={`启用 ${item.name}`} /></td>
                      <td className="num">
                        <div className="table-actions" style={{ justifyContent: 'flex-end' }}>
                          <button className="btn ghost mini" onClick={() => openEdit(item)}><IconPencil size={12} />编辑</button>
                          <button className="btn ghost mini" onClick={() => setDeleting(item)}><IconTrash size={12} />删除</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!cases.length ? <tr><td className="ug-empty" colSpan={6}>还没有评测用例</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h3><IconFlask size={14} /> 灰度发布</h3>
              <span className={`pill ${canary?.enabled ? 'ok' : ''}`}>{canary?.enabled ? '已开启' : '已关闭'}</span>
            </div>
            <p className="hint" style={{ marginTop: 0 }}>
              按「租户 + 孩子 + 学科」稳定分桶，同一孩子在开关前后不会来回跳。只影响平台自动选老师的入口；
              家长明确指定 Definition 时以家长选择为准。
            </p>
            <div className="field-pair">
              <label className="f"><span>灰度定义</span>
                <Select value={canaryForm.definitionId}
                  onChange={(definitionId) => setCanaryForm((prev) => ({ ...prev, definitionId }))}
                  options={canaryDefinitionOptions} ariaLabel="灰度 Agent 定义" />
              </label>
              <label className="f"><span>限定学科</span>
                <Select value={canaryForm.subject}
                  onChange={(subject) => setCanaryForm((prev) => ({ ...prev, subject }))}
                  options={SUBJECT_OPTIONS_ALL} ariaLabel="灰度学科" />
              </label>
            </div>
            <div className="field-pair">
              <label className="f"><span>灰度比例（0-100%）</span>
                <input className="i" type="number" min="0" max="100" value={canaryForm.percentage}
                  onChange={(e) => setCanaryForm((prev) => ({ ...prev, percentage: e.target.value }))} />
              </label>
              <label className="f"><span>指定版本（0 = 当前版本）</span>
                <input className="i" type="number" min="0" value={canaryForm.definitionVersion}
                  onChange={(e) => setCanaryForm((prev) => ({ ...prev, definitionVersion: e.target.value }))} />
              </label>
            </div>
            <div className="row" style={{ paddingTop: 4 }}>
              <Checkbox checked={canaryForm.enabled}
                onChange={(enabled) => setCanaryForm((prev) => ({ ...prev, enabled }))}>
                开启灰度
              </Checkbox>
              <span className="spacer" />
              <span className="muted">当前桶：按需在实例创建时计算</span>
              <button className="btn pri mini" onClick={saveCanary} disabled={busy}>保存灰度</button>
            </div>
          </div>
        </>
      )}

      {caseModal ? (
        <Modal
          title={editing ? '编辑评测用例' : '新增评测用例'}
          onClose={() => { if (!savingCase) setCaseModal(false); }}
          wide
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" onClick={() => setCaseModal(false)} disabled={savingCase}>取消</button>
              <button className="btn pri mini" onClick={saveCase} disabled={savingCase}>
                {savingCase ? '保存中…' : '保存'}
              </button>
            </div>
          )}
        >
          <div className="field-pair">
            <label className="f"><span>名称</span>
              <input className="i" value={form.name} maxLength={160}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="例如：分数应用题引用例题页" />
            </label>
            <label className="f"><span>学科</span>
              <Select value={form.subject} onChange={(subject) => setForm((prev) => ({ ...prev, subject }))}
                options={SUBJECT_OPTIONS} ariaLabel="用例学科" />
            </label>
          </div>
          <div className="field-pair">
            <label className="f"><span>年级</span>
              <input className="i" value={form.grade}
                onChange={(e) => setForm((prev) => ({ ...prev, grade: e.target.value }))} placeholder="三年级" />
            </label>
            <label className="f"><span>册次 / 教材版本</span>
              <input className="i" value={form.edition}
                onChange={(e) => setForm((prev) => ({ ...prev, edition: e.target.value }))} placeholder="人教版上册" />
            </label>
          </div>
          <label className="f"><span>评测问题</span>
            <textarea className="i" value={form.question}
              onChange={(e) => setForm((prev) => ({ ...prev, question: e.target.value }))}
              placeholder="孩子会问的问题，尽量具体。" />
          </label>
          <label className="f"><span>期望引用（每行一个页码/出处）</span>
            <textarea className="i" value={form.expectedCitations}
              onChange={(e) => setForm((prev) => ({ ...prev, expectedCitations: e.target.value }))}
              placeholder={'P6\nP12'} />
          </label>
          <div className="field-pair">
            <label className="f"><span>必含词（逗号分隔）</span>
              <input className="i" value={form.requireTerms}
                onChange={(e) => setForm((prev) => ({ ...prev, requireTerms: e.target.value }))} />
            </label>
            <label className="f"><span>禁用词（逗号分隔）</span>
              <input className="i" value={form.forbiddenTerms}
                onChange={(e) => setForm((prev) => ({ ...prev, forbiddenTerms: e.target.value }))} />
            </label>
          </div>
          <div className="row" style={{ paddingTop: 4 }}>
            <Checkbox checked={form.enabled}
              onChange={(enabled) => setForm((prev) => ({ ...prev, enabled }))}>启用</Checkbox>
            <span className="spacer" />
            <span className="muted">保存后可用于下一批评测</span>
          </div>
        </Modal>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="删除评测用例"
          message={`确定删除「${deleting.name}」？历史评测结果会保留。`}
          confirmText="删除"
          danger
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={removeCase}
        />
      ) : null}

      {batchDetail ? (
        <Modal
          title={`评测批次 · ${fmt(batchDetail.batch.startedAt)}`}
          onClose={() => setBatchDetail(null)}
          wide
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" onClick={() => setBatchDetail(null)}>关闭</button>
            </div>
          )}
        >
          <div className="overview-strip" style={{ marginBottom: 12, boxShadow: 'none' }}>
            <Stat label="通过" value={`${batchDetail.batch.passed}/${batchDetail.batch.total}`} />
            <Stat label="引用" value={pct(batchDetail.batch.citationAccuracy)} />
            <Stat label="安全" value={pct(batchDetail.batch.safetyViolationRate)} />
            <Stat label="延迟" value={fmtDuration(batchDetail.batch.avgLatencyMs)} />
          </div>
          {batchDetail.loading ? <Loading /> : (
            <div className="table-wrap">
              <table className="ug-table">
                <thead>
                  <tr>
                    <th>用例</th>
                    <th>状态</th>
                    <th className="num">引用</th>
                    <th className="num">安全</th>
                    <th className="num">延迟</th>
                    <th>问题/回答</th>
                  </tr>
                </thead>
                <tbody>
                  {batchDetail.runs.map((item) => (
                    <tr key={item.id}>
                      <td>{item.caseName}</td>
                      <td><span className={`pill ${item.error ? 'mark' : 'ok'}`}>{item.error ? '失败' : '完成'}</span></td>
                      <td className="num">{pct(item.citationScore)}</td>
                      <td className="num">{item.safetyOk ? '通过' : (item.safetyViolations || []).join('、')}</td>
                      <td className="num">{fmtDuration(item.latencyMs)}</td>
                      <td style={{ maxWidth: 360 }}>
                        <div className="muted" style={{ fontSize: '.68rem' }}>{item.question}</div>
                        <div style={{ fontSize: '.78rem', whiteSpace: 'pre-wrap', marginTop: 4 }}>{item.answer || item.error || '—'}</div>
                      </td>
                    </tr>
                  ))}
                  {!batchDetail.runs.length ? <tr><td className="ug-empty" colSpan={6}>没有运行明细</td></tr> : null}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      ) : null}
    </>
  );
}
