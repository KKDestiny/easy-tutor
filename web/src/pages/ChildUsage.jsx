import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { USAGE_CATEGORIES, fmtSeconds, usageCategory } from '../screenTime.js';
import { Checkbox, ConfirmDialog, Loading, useToast } from '../components.jsx';
import { IconBookOpen, IconMusic, IconSparkles, IconVideo } from '../icons.jsx';

const CATEGORY_ICONS = {
  ai: IconSparkles,
  video: IconVideo,
  audio: IconMusic,
  reading: IconBookOpen,
};
const CATEGORY_COLORS = {
  ai: 'var(--pen)',
  video: 'var(--mark)',
  audio: 'var(--warn)',
  reading: 'var(--ok)',
};
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(date) {
  return WEEKDAYS[new Date(`${date}T00:00:00`).getDay()] || '';
}

function shortDate(date) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function sumSeconds(days, key = '') {
  return days.reduce((sum, day) => sum + (key ? (day.categories?.[key] || 0) : (day.totalSeconds || 0)), 0);
}

function UsageTrendChart({ days }) {
  const width = 680;
  const height = 230;
  const pad = { left: 42, right: 12, top: 14, bottom: 42 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const series = USAGE_CATEGORIES.map((cat) => ({
    ...cat,
    color: CATEGORY_COLORS[cat.key],
    points: days.map((day) => (day.categories?.[cat.key] || 0) / 60),
  }));
  const yMax = Math.max(30, Math.ceil(Math.max(...series.flatMap((item) => item.points), 0) / 30) * 30);
  const x = (index) => pad.left + (days.length <= 1 ? plotWidth / 2 : (index * plotWidth) / (days.length - 1));
  const y = (minutes) => pad.top + plotHeight - (Math.min(minutes, yMax) / yMax) * plotHeight;
  const showEvery = days.length > 10 ? 5 : 1;

  return (
    <div className="usage-chart-scroll">
      <svg className="usage-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="分类用时趋势图">
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const lineY = pad.top + plotHeight * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={pad.left} y1={lineY} x2={width - pad.right} y2={lineY}
                stroke="var(--rule)" strokeDasharray={ratio === 0 ? '' : '3 5'} />
              <text x={pad.left - 8} y={lineY + 4} textAnchor="end" fontSize="10" fill="var(--ink3)">
                {Math.round(yMax * ratio)}
              </text>
            </g>
          );
        })}
        {series.map((item) => (
          <g key={item.key}>
            <polyline
              points={item.points.map((value, index) => `${x(index)},${y(value)}`).join(' ')}
              fill="none" stroke={item.color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"
            />
            {days.length <= 10 ? item.points.map((value, index) => (
              <circle key={days[index].date} cx={x(index)} cy={y(value)} r="2.8" fill={item.color}>
                <title>{`${days[index].date} ${item.label}：${Math.round(value)} 分钟`}</title>
              </circle>
            )) : null}
          </g>
        ))}
        {days.map((day, index) => ((index % showEvery === 0 || index === days.length - 1) ? (
          <g key={day.date}>
            <text x={x(index)} y={height - 24} textAnchor="middle" fontSize="10" fill="var(--ink2)">
              {days.length <= 10 ? weekdayOf(day.date) : shortDate(day.date)}
            </text>
            {days.length <= 10 ? (
              <text x={x(index)} y={height - 10} textAnchor="middle" fontSize="9" fill="var(--ink3)">
                {shortDate(day.date)}
              </text>
            ) : null}
          </g>
        ) : null))}
      </svg>
    </div>
  );
}

/**
 * 孩子级使用时长与限额。复用于家长孩子详情和孩子工作台，
 * 所有数据仍走现有 /learners/:id/usage 与 PATCH /learners/:id。
 */
export default function ChildUsage({ learner, onSaved, embedded = false }) {
  const toast = useToast();
  const [usage, setUsage] = useState(null);
  const [history, setHistory] = useState(null);
  const [range, setRange] = useState(7);
  const [limits, setLimits] = useState(() => Object.fromEntries(
    USAGE_CATEGORIES.map((cat) => [cat.key, learner.usageLimits?.[cat.key] ?? null]),
  ));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resetTarget, setResetTarget] = useState(null);

  const load = useCallback(async () => {
    try {
      const [usageOut, historyOut] = await Promise.all([
        api.learnerUsage(learner.id),
        api.learnerUsageHistory(learner.id, 30),
      ]);
      setUsage(usageOut);
      setHistory(historyOut);
      setError('');
    } catch (e) { setError(e.message); }
  }, [learner.id]);

  useEffect(() => {
    setUsage(null);
    setHistory(null);
    setLimits(Object.fromEntries(
      USAGE_CATEGORIES.map((cat) => [cat.key, learner.usageLimits?.[cat.key] ?? null]),
    ));
    load();
  }, [learner.id, learner.usageLimits, load]);

  async function saveLimits() {
    setBusy(true);
    setError('');
    try {
      await api.patchLearner(learner.id, { usageLimits: limits });
      toast('分类使用时长已保存');
      await onSaved?.();
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function doReset() {
    if (!resetTarget) return;
    setBusy(true);
    setError('');
    try {
      const out = await api.resetLearnerUsage(learner.id, resetTarget.key);
      setUsage(out);
      setResetTarget(null);
      toast(`${resetTarget.label}时长已重置`);
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const chartDays = useMemo(() => (history?.categories || []).slice(-range), [history, range]);
  const last7 = useMemo(() => (history?.categories || []).slice(-7), [history]);
  const prev7 = useMemo(() => (history?.categories || []).slice(-14, -7), [history]);
  const weekTotal = sumSeconds(last7);
  const prevTotal = sumSeconds(prev7);
  const changePct = prevTotal > 0 ? Math.round(((weekTotal - prevTotal) / prevTotal) * 100) : null;
  const topCategory = useMemo(() => {
    const rows = USAGE_CATEGORIES.map((cat) => ({ ...cat, seconds: sumSeconds(last7, cat.key) }));
    return rows.sort((a, b) => b.seconds - a.seconds)[0];
  }, [last7]);
  const topShare = weekTotal > 0 && topCategory ? Math.round((topCategory.seconds / weekTotal) * 100) : 0;
  const savedLimits = usage?.limits || {};
  const overLimitDays = last7.filter((day) => USAGE_CATEGORIES.some((cat) => {
    const limit = savedLimits[cat.key];
    return limit != null && (day.categories?.[cat.key] || 0) >= limit * 60;
  })).length;
  const weekendDays = last7.filter((day) => [0, 6].includes(new Date(`${day.date}T00:00:00`).getDay()));
  const weekdayDays = last7.filter((day) => ![0, 6].includes(new Date(`${day.date}T00:00:00`).getDay()));
  const average = (days) => (days.length ? Math.round(sumSeconds(days) / days.length) : 0);

  const insights = [];
  if (!last7.length) {
    insights.push('最近 7 天还没有可统计的用时。');
  } else if (!weekTotal) {
    insights.push('最近 7 天还没有主动使用记录，孩子开始学习后会在这里形成趋势。');
  } else {
    insights.push(`最近 7 天共使用 ${fmtSeconds(weekTotal)}，日均 ${fmtSeconds(Math.round(weekTotal / 7))}。`);
    if (changePct != null) {
      insights.push(`较前 7 天${changePct >= 0 ? '增加' : '减少'} ${Math.abs(changePct)}%。`);
    } else if (prevTotal === 0) {
      insights.push('前 7 天还没有记录，暂时无法比较周环比。');
    }
    if (topCategory?.seconds) {
      insights.push(`最常使用「${topCategory.label}」，占本周 ${topShare}%。`);
    }
    insights.push(`周末日均 ${fmtSeconds(average(weekendDays))}，工作日日均 ${fmtSeconds(average(weekdayDays))}。`);
    if (overLimitDays) {
      insights.push(`本周有 ${overLimitDays} 天触发过至少一个类别的每日限额。`);
    } else {
      insights.push('本周没有触发每日限额。');
    }
  }

  return (
    <>
      <section className={`card usage-today-card${embedded ? ' embedded' : ''}`}>
        <div className="card-head">
          <div>
            <h3>今日用时与限额</h3>
            <p>{usage?.date ? `${usage.date} · ` : ''}只统计主动提问、播放和阅读的时间，打开页面不计时。</p>
          </div>
          <div className="usage-today-head-actions">
            <span className="pill">{usage ? `总计 ${fmtSeconds(usage.totalUsedSeconds)}` : '读取中…'}</span>
            <button type="button" className="btn ghost mini" disabled={busy} onClick={load}>刷新</button>
          </div>
        </div>
        <div className="usage-today-grid">
          {USAGE_CATEGORIES.map((cat) => {
            const info = usageCategory(usage, cat.key);
            const limit = limits[cat.key];
            const unlimited = limit == null;
            const blocked = Boolean(info?.blocked);
            const usedSeconds = info?.usedSeconds || 0;
            const percent = unlimited ? 100 : Math.min(100, limit > 0 ? (usedSeconds / (limit * 60)) * 100 : 100);
            const Icon = CATEGORY_ICONS[cat.key];
            return (
              <article className={`usage-today-item${blocked ? ' blocked' : ''}`} key={cat.key}>
                <div className="usage-today-head">
                  <span className="usage-today-icon"><Icon size={16} /></span>
                  <b>{cat.label}</b>
                  <span className={`pill ${blocked ? 'mark' : ''}`}>{blocked ? '已达上限' : '今天'}</span>
                </div>
                <div className="usage-today-number">
                  <b>{Math.floor(usedSeconds / 60)}</b>
                  <small> / {unlimited ? '不限' : `${limit} 分钟`}</small>
                </div>
                <div className={`usage-today-meter${unlimited ? ' unlimited' : ''}${blocked ? ' blocked' : ''}`}>
                  <i style={{ width: `${percent}%` }} />
                </div>
                <div className="usage-today-controls">
                  <input className="i" type="number" min={0} max={1440} disabled={unlimited}
                    aria-label={`${cat.label}每日限额（分钟）`}
                    value={unlimited ? '' : limit}
                    placeholder="不限"
                    onChange={(e) => {
                      const raw = e.target.value;
                      setLimits((cur) => ({ ...cur, [cat.key]: raw === '' ? null : Math.max(0, Number(raw)) }));
                    }} />
                  <span className="usage-today-unit">分钟</span>
                  <Checkbox
                    checked={unlimited}
                    onChange={(next) => setLimits((cur) => ({ ...cur, [cat.key]: next ? null : (cur[cat.key] ?? 30) }))}
                    ariaLabel={`${cat.label}不限时`}
                  >不限时</Checkbox>
                  <button type="button" className="btn ghost mini" disabled={busy || !usedSeconds}
                    onClick={() => setResetTarget(cat)}>重置</button>
                </div>
                <div className="usage-today-meta">
                  <span>今日已用 {info ? fmtSeconds(usedSeconds) : '读取中…'}</span>
                  <span>{info?.limitMinutes == null ? '不限制' : `剩余 ${fmtSeconds(info.remainingSeconds)}`}</span>
                </div>
              </article>
            );
          })}
        </div>
        <div className="usage-today-actions">
          <span className="muted">修改后立即生效，孩子端会按新限额使用；重置只清零今天。</span>
          <button type="button" className="btn pri mini" disabled={busy} onClick={saveLimits}>
            {busy ? '保存中…' : '保存用时设置'}
          </button>
        </div>
        {error ? <div className="err" role="alert">{error}</div> : null}
      </section>

      <div className="usage-lower">
        <section className="card usage-chart-card">
          <div className="card-head">
            <div><h3>近 {range} 天分类用时</h3><p>四类内容分别统计，不做合并</p></div>
            <div className="chips">
              <button type="button" className={range === 7 ? 'on' : ''} onClick={() => setRange(7)}>7 天</button>
              <button type="button" className={range === 30 ? 'on' : ''} onClick={() => setRange(30)}>30 天</button>
            </div>
          </div>
          {!history ? <Loading text="正在读取历史用时…" /> : <UsageTrendChart days={chartDays} />}
          <div className="usage-chart-legend">
            {USAGE_CATEGORIES.map((cat) => (
              <span key={cat.key}><i style={{ background: CATEGORY_COLORS[cat.key] }} />{cat.label}</span>
            ))}
            <span className="usage-chart-unit">单位：分钟</span>
          </div>
        </section>

        <div className="usage-side">
          <section className="card usage-summary-card">
            <div className="card-head"><div><h3>本周概览</h3><p>最近 7 天，截至今天</p></div></div>
            <div className="usage-summary-stats">
              <div><span>总用时</span><b>{fmtSeconds(weekTotal)}</b></div>
              <div><span>日均</span><b>{fmtSeconds(Math.round(weekTotal / 7))}</b></div>
              <div>
                <span>较前 7 天</span>
                <b className={changePct == null ? '' : (changePct > 0 ? 'up' : changePct < 0 ? 'down' : '')}>
                  {changePct == null ? '—' : `${changePct > 0 ? '+' : ''}${changePct}%`}
                </b>
              </div>
            </div>
          </section>

          <section className="card usage-share-card">
            <div className="card-head"><div><h3>分类占比</h3><p>最近 7 天</p></div></div>
            {USAGE_CATEGORIES.map((cat) => {
              const seconds = sumSeconds(last7, cat.key);
              const percent = weekTotal > 0 ? Math.round((seconds / weekTotal) * 100) : 0;
              return (
                <div className="usage-share-row" key={cat.key}>
                  <span className="usage-share-label"><i style={{ background: CATEGORY_COLORS[cat.key] }} />{cat.label}</span>
                  <span className="usage-share-meter"><i style={{ width: `${percent}%`, background: CATEGORY_COLORS[cat.key] }} /></span>
                  <b>{percent}%</b>
                </div>
              );
            })}
          </section>

          <section className="card usage-tips-card">
            <div className="card-head"><div><h3>使用提示</h3><p>根据最近 7 天记录自动总结</p></div></div>
            <ul className="usage-tips">
              {insights.map((text) => <li key={text}>{text}</li>)}
            </ul>
          </section>
        </div>
      </div>

      <section className="card usage-daily-card">
        <div className="card-head">
          <div><h3>每日用时明细</h3><p>最近 {range} 天分类汇总</p></div>
          <span className="pill">{range} 天</span>
        </div>
        <div className="table-wrap">
          <table className="ug-table">
            <thead>
              <tr>
                <th>日期</th>
                {USAGE_CATEGORIES.map((cat) => <th key={cat.key}>{cat.label}</th>)}
                <th>总计</th>
              </tr>
            </thead>
            <tbody>
              {chartDays.slice().reverse().map((day) => (
                <tr key={day.date}>
                  <td className="mono">{day.date} <span className="muted">{weekdayOf(day.date)}</span></td>
                  {USAGE_CATEGORIES.map((cat) => (
                    <td key={cat.key}>{Math.floor((day.categories?.[cat.key] || 0) / 60)} 分</td>
                  ))}
                  <td><b>{Math.floor(day.totalSeconds / 60)} 分</b></td>
                </tr>
              ))}
              {!chartDays.length ? <tr><td className="ug-empty" colSpan={6}>还没有可展示的用时记录</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>

      {resetTarget ? (
        <ConfirmDialog title={`重置${resetTarget.label}时长`}
          message={`重置「${learner.name}」今天已累计的${resetTarget.label}时长？只会清零这一类别，其他类别不受影响。`}
          confirmText="重置" danger busy={busy}
          onCancel={() => { if (!busy) setResetTarget(null); }}
          onConfirm={doReset} />
      ) : null}
    </>
  );
}
