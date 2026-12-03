import React, { useState } from 'react';
import { Select } from './components.jsx';
import { IconChevronRight } from './icons.jsx';

export const AUDIT_RANGES = [
  { key: 'today', label: '今天' },
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
  { key: 'all', label: '全部' },
  { key: 'custom', label: '自定义' },
];

export const AUDIT_PAGE_SIZES = [20, 50, 100, 200];

export function ymd(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 把时间范围选项换算成接口需要的 ISO 起止时间。 */
export function auditRangeQuery(range, fromDate, toDate) {
  const now = new Date();
  const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).toISOString();
  const dayEnd = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).toISOString();
  if (range === 'today') return { from: dayStart(now), to: dayEnd(now) };
  if (range === '7d') {
    return { from: dayStart(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), to: dayEnd(now) };
  }
  if (range === '30d') {
    return { from: dayStart(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29)), to: dayEnd(now) };
  }
  if (range === 'custom') {
    const from = fromDate ? new Date(`${fromDate}T00:00:00`) : null;
    const to = toDate ? new Date(`${toDate}T23:59:59.999`) : null;
    return {
      from: from && !Number.isNaN(from.getTime()) ? from.toISOString() : '',
      to: to && !Number.isNaN(to.getTime()) ? to.toISOString() : '',
    };
  }
  return { from: '', to: '' };
}

export function auditRangeLabel(query) {
  if (!query.from && !query.to) return '全部时间';
  const fmt = (iso) => {
    if (!iso) return '…';
    const date = new Date(iso);
    return `${date.getMonth() + 1}/${date.getDate()}`;
  };
  return `${fmt(query.from)} – ${fmt(query.to)}`;
}

/** 时间范围筛选条：管理端与孩子端审计共用。 */
export function AuditRangeBar({ range, fromDate, toDate, query, onPick, onFromChange, onToChange }) {
  return (
    <div className="audit-filterbar">
      <span className="audit-filter-label">时间范围</span>
      <div className="chips">
        {AUDIT_RANGES.map((item) => (
          <button type="button" key={item.key}
            className={range === item.key ? 'on' : ''}
            aria-pressed={range === item.key}
            onClick={() => onPick(item.key)}>
            {item.label}
          </button>
        ))}
      </div>
      {range === 'custom' ? (
        <div className="audit-date-range">
          <input className="i" type="date" value={fromDate} max={toDate || ''}
            aria-label="开始日期" onChange={(e) => onFromChange(e.target.value)} />
          <span className="muted">至</span>
          <input className="i" type="date" value={toDate} min={fromDate || ''}
            aria-label="结束日期" onChange={(e) => onToChange(e.target.value)} />
        </div>
      ) : (
        <span className="audit-range-label">{auditRangeLabel(query)}</span>
      )}
    </div>
  );
}

/** 审计分页条：管理端与孩子端共用。 */
export function AuditPager({ page, pages, pageSize, total, offset = 0, limit = pageSize, onPage, onPageSize }) {
  const [jump, setJump] = useState('');
  const shownFrom = total ? offset + 1 : 0;
  const shownTo = total ? Math.min(offset + limit, total) : 0;

  function goJump() {
    if (!jump) return;
    const target = Math.round(Number(jump));
    if (!Number.isFinite(target)) return;
    onPage(Math.min(pages - 1, Math.max(0, target - 1)));
    setJump('');
  }

  return (
    <div className="audit-pager">
      <span className="muted">共 {total} 条 · 当前 {shownFrom}–{shownTo}</span>
      <span className="spacer" />
      <label className="audit-page-size">
        每页
        <Select
          value={String(pageSize)}
          onChange={(value) => onPageSize(Number(value))}
          options={AUDIT_PAGE_SIZES.map((size) => ({ value: String(size), label: `${size} 条` }))}
          ariaLabel="每页条数"
          className="audit-size-select"
        />
      </label>
      <button type="button" className="btn ghost mini" disabled={page <= 0} onClick={() => onPage(0)}>
        首页
      </button>
      <button type="button" className="btn ghost mini" disabled={page <= 0} onClick={() => onPage(Math.max(0, page - 1))}>
        <IconChevronRight size={13} style={{ transform: 'rotate(180deg)' }} />上一页
      </button>
      <span className="audit-page-num">第 {page + 1} / {pages} 页</span>
      <button type="button" className="btn ghost mini" disabled={page + 1 >= pages} onClick={() => onPage(Math.min(pages - 1, page + 1))}>
        下一页<IconChevronRight size={13} />
      </button>
      <button type="button" className="btn ghost mini" disabled={page + 1 >= pages} onClick={() => onPage(pages - 1)}>
        末页
      </button>
      {pages > 1 ? (
        <label className="audit-jump">
          跳至
          <input className="i" type="number" min="1" max={pages} value={jump}
            aria-label="跳转页码" placeholder={String(page + 1)}
            onChange={(e) => setJump(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') goJump(); }}
            onBlur={goJump} />
          页
        </label>
      ) : null}
    </div>
  );
}
