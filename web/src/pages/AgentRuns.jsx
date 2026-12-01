import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, PageHead, Select, useToast } from '../components.jsx';
import { IconModel, IconRefresh, IconSparkles } from '../icons.jsx';

const RUNTIME_OPTIONS = [
  { value: '', label: '全部运行时' },
  { value: 'pi', label: 'PI' },
  { value: 'deeptutor', label: 'DeepTutor' },
  { value: 'native', label: '原生' },
];
const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'running', label: '运行中' },
  { value: 'done', label: '完成' },
  { value: 'failed', label: '失败' },
  { value: 'cancelled', label: '取消' },
];
const STATUS_TONE = { running: 'pen', done: 'ok', failed: 'mark', cancelled: '' };

function fmt(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function HealthCard({ item, onRestart, busy }) {
  const tone = item.status === 'available' ? 'ok' : item.status === 'failed' ? 'mark' : 'warn';
  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="card-head" style={{ marginBottom: 6 }}>
        <h3><IconSparkles size={14} /> {item.name}</h3>
        <span className={`pill ${tone}`}>{item.status}</span>
      </div>
      <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.68rem', lineHeight: 1.7 }}>
        <div>{item.kind}</div>
        <div>model: {item.detail?.model || '—'}</div>
        <div>restarts: {item.restartCount || 0}</div>
        {item.lastError ? <div style={{ color: 'var(--mark)' }}>{item.lastError}</div> : null}
      </div>
      <div className="table-actions" style={{ marginTop: 8 }}>
        <button className="btn ghost mini" disabled={busy} onClick={() => onRestart(item.name)}>
          <IconRefresh size={13} />重启
        </button>
      </div>
    </div>
  );
}

export default function AgentRuns() {
  const toast = useToast();
  const [health, setHealth] = useState(null);
  const [runs, setRuns] = useState([]);
  const [total, setTotal] = useState(0);
  const [runtime, setRuntime] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [h, list] = await Promise.all([
        api.agentHealth(),
        api.agentRuns({ runtime, status, limit: 100 }),
      ]);
      setHealth(h);
      setRuns(list.items || []);
      setTotal(Number(list.total) || 0);
    } catch (e) {
      toast(e.message);
      setRuns([]);
    } finally {
      setLoading(false);
    }
  }, [runtime, status, toast]);

  useEffect(() => { load(); }, [load]);

  async function openRun(id) {
    try {
      setDetail(await api.agentRun(id));
    } catch (e) {
      toast(e.message);
    }
  }

  async function restart(name) {
    setBusy(true);
    try {
      await api.agentRestart(name);
      toast(`${name} 已重启`);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead icon={IconModel} title="Agent 运行" desc="PI / 教学 Agent / 原生模型的运行记录、健康状态与事件流。">
        <button className="btn ghost mini" onClick={load} disabled={loading}>
          <IconRefresh size={14} />刷新
        </button>
      </PageHead>

      {health ? (
        <div className="grid2" style={{ marginBottom: 14 }}>
          {(health.runtimes || []).map((item) => (
            <HealthCard key={item.name} item={item} onRestart={restart} busy={busy} />
          ))}
        </div>
      ) : null}

      <div className="card">
        <div className="teacher-toolbar" style={{ marginBottom: 10 }}>
          <Select value={runtime} onChange={setRuntime} options={RUNTIME_OPTIONS} ariaLabel="筛选运行时" />
          <Select value={status} onChange={setStatus} options={STATUS_OPTIONS} ariaLabel="筛选状态" />
          <span className="spacer" />
          <span className="muted">共 {total} 条 · 最近 100 条</span>
        </div>

        {loading ? <Loading /> : (
          <div className="table-wrap">
            <table className="ug-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>运行时</th>
                  <th>能力</th>
                  <th>状态</th>
                  <th>孩子/应用</th>
                  <th>模型</th>
                  <th className="num">Token</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id} onClick={() => openRun(run.id)} style={{ cursor: 'pointer' }}>
                    <td className="mono">{fmt(run.createdAt)}</td>
                    <td>{run.runtime}</td>
                    <td>{run.capability || '—'}</td>
                    <td><span className={`pill ${STATUS_TONE[run.status] || ''}`}>{run.status}</span></td>
                    <td>{run.learnerId || run.input?.appId || '—'}</td>
                    <td>{run.model || '—'}</td>
                    <td className="num">{run.promptTokens + run.completionTokens}</td>
                  </tr>
                ))}
                {!runs.length ? <tr><td className="ug-empty" colSpan={7}>还没有 Agent 运行记录</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {detail ? (
        <div className="card">
          <div className="card-head">
            <h3>Run {detail.run.id}</h3>
            <button className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button>
          </div>
          <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.68rem', lineHeight: 1.8 }}>
            <div>status: {detail.run.status} · runtime: {detail.run.runtime} · capability: {detail.run.capability}</div>
            <div>model: {detail.run.model || '—'} · provider: {detail.run.providerName || '—'}</div>
            <div>tokens: {detail.run.promptTokens}/{detail.run.completionTokens} · error: {detail.run.error || '—'}</div>
            <div>started: {fmt(detail.run.startedAt)} · finished: {fmt(detail.run.finishedAt)}</div>
          </div>
          <div style={{ marginTop: 12 }}>
            <b style={{ fontSize: '.86rem' }}>事件流</b>
            {detail.events.map((event) => (
              <div className="row" key={event.id} style={{ alignItems: 'flex-start' }}>
                <span className="pill">{event.type}</span>
                <span className="grow mono" style={{ fontSize: '.66rem', whiteSpace: 'pre-wrap' }}>
                  {JSON.stringify(event.payload)}
                </span>
                <span className="muted mono" style={{ fontSize: '.62rem' }}>#{event.seq}</span>
              </div>
            ))}
            {!detail.events.length ? <p className="muted">没有事件</p> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
