import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Loading, useToast } from '../components.jsx';
import { IconAudit } from '../icons.jsx';
import { useUiState } from '../uiState.js';
import { AUDIT_PAGE_SIZES, AUDIT_RANGES, AuditPager, AuditRangeBar, auditRangeQuery, ymd } from '../auditUi.jsx';

function fmtDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

export default function ChildAudit({ learner }) {
  const toast = useToast();
  const [filter, setFilter] = useUiState(`child-audit:${learner.id}:status`, 'all', {
    validate: (value) => ['all', 'success', 'failed'].includes(value),
  });
  const [range, setRange] = useUiState(`child-audit:${learner.id}:range`, 'all', {
    validate: (value) => AUDIT_RANGES.some((item) => item.key === value),
  });
  const [fromDate, setFromDate] = useUiState(`child-audit:${learner.id}:from`, '');
  const [toDate, setToDate] = useUiState(`child-audit:${learner.id}:to`, '');
  const [page, setPage] = useUiState(`child-audit:${learner.id}:page`, 0, {
    validate: (value) => Number.isInteger(value) && value >= 0,
  });
  const [pageSize, setPageSize] = useUiState(`child-audit:${learner.id}:size`, 20, {
    validate: (value) => AUDIT_PAGE_SIZES.includes(value),
  });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  const rangeQuery = useMemo(
    () => auditRangeQuery(range, fromDate, toDate),
    [range, fromDate, toDate],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.learnerAudit(learner.id, {
      limit: pageSize,
      offset: page * pageSize,
      status: filter,
      from: rangeQuery.from,
      to: rangeQuery.to,
    })
      .then((out) => { if (alive) setData(out); })
      .catch((e) => { if (alive) toast(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [learner.id, filter, page, pageSize, rangeQuery.from, rangeQuery.to, tick, toast]);

  const items = data?.items || [];
  const total = Number(data?.total) || 0;
  const pages = Math.max(1, Math.ceil(total / (data?.limit || pageSize)));

  useEffect(() => {
    if (data && page >= pages) setPage(pages - 1);
  }, [data, page, pages, setPage]);

  function pickFilter(key) {
    setFilter(key);
    setPage(0);
  }

  function pickRange(key) {
    setRange(key);
    setPage(0);
    if (key === 'custom' && !fromDate && !toDate) {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      setFromDate(ymd(start));
      setToDate(ymd(now));
    }
  }

  function changeFromDate(value) {
    setFromDate(value);
    if (value && toDate && value > toDate) setToDate(value);
    setPage(0);
  }

  function changeToDate(value) {
    setToDate(value);
    if (value && fromDate && value < fromDate) setFromDate(value);
    setPage(0);
  }

  function changePageSize(value) {
    setPageSize(Number(value));
    setPage(0);
  }

  return (
    <div className="child-audit">
      <section className="card child-audit-card">
        <div className="card-head">
          <div>
            <h3>审计日志</h3>
            <p className="muted" style={{ margin: '2px 0 0' }}>{learner.name} 的孩子端登录、失败和账号操作记录</p>
          </div>
          <button type="button" className="btn ghost mini" onClick={() => setTick((x) => x + 1)} disabled={loading}>
            刷新
          </button>
        </div>

        <AuditRangeBar
          range={range}
          fromDate={fromDate}
          toDate={toDate}
          query={rangeQuery}
          onPick={pickRange}
          onFromChange={changeFromDate}
          onToChange={changeToDate}
        />

        <div className="chips child-audit-status">
          <button type="button" className={filter === 'all' ? 'on' : ''} onClick={() => pickFilter('all')}>全部</button>
          <button type="button" className={filter === 'success' ? 'on' : ''} onClick={() => pickFilter('success')}>成功</button>
          <button type="button" className={filter === 'failed' ? 'on' : ''} onClick={() => pickFilter('failed')}>失败</button>
        </div>

        {loading && !data ? <Loading text="正在读取审计日志…" /> : (
          <div className="audit-table-scroll">
            <table className="ug-table">
              <thead><tr><th>时间</th><th>事件</th><th>设备</th><th>来源 IP</th><th>结果</th></tr></thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{fmtDate(item.createdAt)}</td>
                    <td>{item.label}</td>
                    <td>{item.device || '孩子端'}</td>
                    <td className="mono">{item.ip || '—'}</td>
                    <td><span className={`pill ${item.status === 'failed' ? 'mark' : 'ok'}`}>{item.status === 'failed' ? '失败' : '成功'}</span></td>
                  </tr>
                ))}
                {!items.length ? <tr><td className="ug-empty" colSpan={5}>这个范围内还没有记录</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
        {loading && data ? <p className="audit-loading">正在刷新…</p> : null}

        {total > 0 ? (
          <AuditPager
            page={page}
            pages={pages}
            pageSize={pageSize}
            total={total}
            offset={data?.offset || 0}
            limit={data?.limit || pageSize}
            onPage={setPage}
            onPageSize={changePageSize}
          />
        ) : null}
      </section>
    </div>
  );
}
