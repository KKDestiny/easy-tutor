import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, PageHead, useToast } from '../components.jsx';
import { IconAudit } from '../icons.jsx';

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

export default function ChildAudit({ learner }) {
  const toast = useToast();
  const [audit, setAudit] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.learnerAudit(learner.id, 30);
      setAudit(out?.items || []);
    } catch (e) {
      toast(e.message);
    } finally {
      setLoading(false);
    }
  }, [learner.id, toast]);

  useEffect(() => { load(); }, [load]);

  const shown = audit.filter((item) => filter === 'all' || item.status === filter);

  return (
    <>
      <PageHead
        icon={IconAudit}
        title="审计日志"
        desc={`${learner.name} 的孩子端登录、失败和账号操作记录。`}
      />
      <section className="card">
        <div className="card-head">
          <div><h3>最近记录</h3><p className="muted">最多展示最近 30 条</p></div>
          <span className="pill">{audit.length} 条</span>
        </div>
        <div className="chips" style={{ marginBottom: 8 }}>
          <button type="button" className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>全部</button>
          <button type="button" className={filter === 'success' ? 'on' : ''} onClick={() => setFilter('success')}>成功</button>
          <button type="button" className={filter === 'failed' ? 'on' : ''} onClick={() => setFilter('failed')}>失败</button>
        </div>
        {loading ? <Loading text="正在读取审计日志…" /> : (
          <div className="table-wrap">
            <table className="ug-table">
              <thead><tr><th>时间</th><th>事件</th><th>设备</th><th>来源 IP</th><th>结果</th></tr></thead>
              <tbody>
                {shown.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{fmtDate(item.createdAt)}</td>
                    <td>{item.label}</td>
                    <td>{item.device || '孩子端'}</td>
                    <td className="mono">{item.ip || '—'}</td>
                    <td><span className={`pill ${item.status === 'failed' ? 'mark' : 'ok'}`}>{item.status === 'failed' ? '失败' : '成功'}</span></td>
                  </tr>
                ))}
                {!shown.length ? <tr><td className="ug-empty" colSpan={5}>还没有登录记录</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
