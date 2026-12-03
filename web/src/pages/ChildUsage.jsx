import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { USAGE_CATEGORIES, fmtSeconds, usageCategory } from '../screenTime.js';
import { Checkbox, ConfirmDialog, Loading, Modal, useToast } from '../components.jsx';
import {
  IconBookOpen, IconCalendar, IconChevronLeft, IconChevronRight, IconMusic, IconSparkles, IconVideo,
} from '../icons.jsx';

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
const PERIOD_OPTIONS = [
  ['day', '按天'],
  ['week', '按周'],
  ['calendar', '月历'],
  ['heatmap', '热力图'],
];
const RANGE_OPTIONS = [7, 14, 30, 90];
const HEAT_TYPES = [{ key: 'total', label: '全部' }, ...USAGE_CATEGORIES];

function dkey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shift(dateStr, days) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return dkey(date);
}

function monday(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return dkey(date);
}

function mondayIndex(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}

function monthRangeOf(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return {
    from: `${y}-${String(m).padStart(2, '0')}-01`,
    to: dkey(new Date(y, m, 0)),
  };
}

function monthLabelOf(dateStr) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return `${y} 年 ${m} 月`;
}

function shiftMonth(dateStr, delta) {
  const [y, m] = String(dateStr).split('-').map(Number);
  return dkey(new Date(y, m - 1 + delta, 1));
}

function monthCalendarCells(dateStr) {
  const { from } = monthRangeOf(dateStr);
  const [y, m] = from.split('-').map(Number);
  const totalDays = new Date(y, m, 0).getDate();
  const begin = shift(from, -mondayIndex(from));
  const cellCount = Math.ceil((mondayIndex(from) + totalDays) / 7) * 7;
  return Array.from({ length: cellCount }, (_, i) => shift(begin, i));
}

function dateRange(from, to) {
  const out = [];
  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < 400) {
    out.push(cursor);
    cursor = shift(cursor, 1);
    guard += 1;
  }
  return out;
}

function lastYearHeatmap(today) {
  const begin = shift(today, -mondayIndex(today) - 52 * 7);
  const days = Array.from({ length: 53 * 7 }, (_, i) => shift(begin, i));
  return { from: begin, to: today, today, days };
}

function dateLabel(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' });
}

function shortDate(date) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
}

function weekdayOf(date) {
  return WEEKDAYS[new Date(`${date}T00:00:00`).getDay()] || '';
}

function sumSeconds(days, key = '') {
  return days.reduce((sum, day) => sum + (key ? (day.categories?.[key] || 0) : (day.totalSeconds || 0)), 0);
}

function heatLevel(value, max) {
  const n = Number(value) || 0;
  if (!n) return 0;
  const ratio = n / Math.max(1, Number(max) || 0);
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function niceStep(value) {
  const raw = Math.max(5, Number(value) || 5);
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const n = raw / base;
  const nice = [1, 2, 2.5, 3, 4, 5, 7.5, 10].find((item) => n <= item) || 10;
  return nice * base;
}

function usageTitle(day, category = 'total') {
  const label = category === 'total' ? '总用时' : (USAGE_CATEGORIES.find((cat) => cat.key === category)?.label || category);
  const seconds = category === 'total' ? day.totalSeconds : day.categories?.[category];
  return `${dateLabel(day.date)} · ${label}：${Math.round((seconds || 0) / 60)} 分钟`;
}

function UsageBarChart({ days }) {
  const width = 700;
  const height = 250;
  const pad = { left: 42, right: 12, top: 18, bottom: 48 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const totals = days.map((day) => (day.totalSeconds || 0) / 60);
  const step = niceStep(Math.max(...totals, 1) / 4);
  const yMax = step * 4;
  const slot = plotWidth / Math.max(1, days.length);
  const barWidth = Math.max(3, Math.min(28, slot * (days.length > 31 ? 0.72 : 0.58)));
  const y = (minutes) => pad.top + plotHeight - (Math.min(minutes, yMax) / yMax) * plotHeight;
  const showEvery = days.length <= 10 ? 1 : days.length <= 31 ? 5 : 15;
  const showValues = days.length <= 14;

  return (
    <div className="usage-chart-scroll">
      <svg className="usage-chart usage-bar-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="分类用时柱状图">
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const lineY = pad.top + plotHeight * (1 - ratio);
          return (
            <g key={ratio}>
              <line x1={pad.left} y1={lineY} x2={width - pad.right} y2={lineY}
                stroke="var(--rule)" strokeDasharray={ratio === 0 ? '' : '3 5'} />
              <text x={pad.left - 8} y={lineY + 4} textAnchor="end" fontSize="10" fill="var(--ink3)">
                {Number.isInteger(yMax * ratio) ? yMax * ratio : (yMax * ratio).toFixed(1)}
              </text>
            </g>
          );
        })}
        {days.map((day, index) => {
          const left = pad.left + index * slot + (slot - barWidth) / 2;
          let bottom = 0;
          const total = totals[index];
          return (
            <g className="usage-bar-day" key={day.date}>
              <rect x={left} y={pad.top} width={barWidth} height={plotHeight} fill="transparent">
                <title>{`${dateLabel(day.date)} 总计 ${Math.round(total)} 分钟\n${USAGE_CATEGORIES.map((cat) => `${cat.label}：${Math.round((day.categories?.[cat.key] || 0) / 60)} 分钟`).join('\n')}`}</title>
              </rect>
              {USAGE_CATEGORIES.map((cat) => {
                const minutes = (day.categories?.[cat.key] || 0) / 60;
                if (!minutes) return null;
                const top = bottom + minutes;
                const rectY = y(top);
                const rectH = Math.max(1, y(bottom) - rectY);
                bottom = top;
                return (
                  <rect key={cat.key} x={left} y={rectY} width={barWidth} height={rectH}
                    fill={CATEGORY_COLORS[cat.key]} rx={days.length > 31 ? 1 : 2} />
                );
              })}
              {showValues && total > 0 ? (
                <text x={left + barWidth / 2} y={y(total) - 4} textAnchor="middle" fontSize="9" fill="var(--ink3)">
                  {Math.round(total)}
                </text>
              ) : null}
            </g>
          );
        })}
        {days.map((day, index) => {
          if (index % showEvery !== 0 && index !== days.length - 1) return null;
          const left = pad.left + index * slot + slot / 2;
          return (
            <g key={`label-${day.date}`}>
              <text x={left} y={height - 24} textAnchor="middle" fontSize="10" fill="var(--ink2)">
                {days.length <= 10 ? weekdayOf(day.date) : shortDate(day.date)}
              </text>
              {days.length <= 10 ? (
                <text x={left} y={height - 10} textAnchor="middle" fontSize="9" fill="var(--ink3)">
                  {shortDate(day.date)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function UsageMonthCalendar({ anchor, byDate, today, onSelect }) {
  const cells = monthCalendarCells(anchor);
  const monthKey = anchor.slice(0, 7);
  const values = cells.map((date) => byDate.get(date)?.totalSeconds || 0);
  const max = Math.max(...values, 1);
  return (
    <div className="usage-calendar">
      <div className="usage-calendar-weekdays" aria-hidden="true">
        {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day}>{day}</span>)}
      </div>
      <div className="usage-calendar-grid" role="grid" aria-label={`${monthLabelOf(anchor)}每日用时`}>
        {cells.map((date) => {
          const day = byDate.get(date) || { date, categories: {}, totalSeconds: 0 };
          const outside = date.slice(0, 7) !== monthKey;
          const future = date > today;
          const level = heatLevel(day.totalSeconds, max);
          const minutes = Math.round((day.totalSeconds || 0) / 60);
          return (
            <button type="button" key={date}
              className={[
                'usage-calendar-day', `heat-${level}`,
                outside ? 'outside' : '', future ? 'future' : '',
                date === anchor ? 'selected' : '', date === today ? 'today' : '',
              ].filter(Boolean).join(' ')}
              disabled={outside || future}
              title={`${dateLabel(date)} · ${minutes} 分钟\n${USAGE_CATEGORIES.map((cat) => `${cat.label}：${Math.round((day.categories?.[cat.key] || 0) / 60)} 分钟`).join('\n')}`}
              aria-label={`${dateLabel(date)}，共 ${minutes} 分钟`}
              onClick={() => onSelect(date)}>
              <span>{Number(date.slice(8, 10))}</span>
              <b>{minutes ? `${minutes} 分` : '—'}</b>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function UsageHeatmap({ heatmap, byDate, category, anchor, today, onSelect }) {
  const scrollRef = useRef(null);
  const heatType = HEAT_TYPES.find((item) => item.key === category) || HEAT_TYPES[0];
  const valueOf = (day) => (category === 'total' ? (day.totalSeconds || 0) : (day.categories?.[category] || 0));
  const values = heatmap.days.map((date) => valueOf(byDate.get(date) || {})).filter((value) => value > 0);
  const max = Math.max(...values, 1);
  const color = category === 'total' ? 'var(--pen)' : CATEGORY_COLORS[category];

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollLeft = scrollRef.current.scrollWidth;
  }, []);

  return (
    <div className="usage-heatmap">
      <div className="homework-heatmap-scroll" ref={scrollRef}>
        <div className="homework-heatmap-body">
          <div className="homework-heatmap-weekdays" aria-hidden="true">
            {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="homework-heatmap-grid usage-heat-grid" role="grid"
            aria-label={`近一年每日${heatType.label}用时`} style={{ '--usage-heat': color }}>
            {heatmap.days.map((date) => {
              const day = byDate.get(date) || { date, categories: {}, totalSeconds: 0 };
              const value = valueOf(day);
              const level = heatLevel(value, max);
              const future = date > today;
              const minutes = Math.round(value / 60);
              return (
                <button type="button" key={date}
                  className={[
                    'homework-heat-cell', `heat-${level}`,
                    date === anchor ? 'selected' : '', date === today ? 'today' : '', future ? 'future' : '',
                  ].filter(Boolean).join(' ')}
                  disabled={future}
                  title={future ? date : (category === 'total'
                    ? `${dateLabel(date)} · 总用时：${minutes} 分钟`
                    : `${usageTitle(day, category)}\n总计：${Math.round((day.totalSeconds || 0) / 60)} 分钟`)}
                  aria-label={future ? date : `${dateLabel(date)}，${heatType.label} ${minutes} 分钟`}
                  onClick={() => onSelect(date)} />
              );
            })}
          </div>
        </div>
      </div>
      <div className="homework-heatmap-legend usage-heat-legend" style={{ '--usage-heat': color }}>
        <span>少</span>
        {[0, 1, 2, 3, 4].map((level) => <i key={level} className={`heat-${level}`} />)}
        <span>多</span>
        <span className="spacer" />
        <span className="muted">{heatmap.from} ~ {today} · 单位：分钟</span>
      </div>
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
  const [period, setPeriod] = useUiState(`child-usage:${learner.id}:period`, 'day', {
    validate: (value) => ['day', 'week', 'calendar', 'heatmap'].includes(value),
  });
  const [anchor, setAnchor] = useUiState(`child-usage:${learner.id}:anchor`, () => dkey());
  const [rangeDays, setRangeDays] = useUiState(`child-usage:${learner.id}:range`, 30, {
    validate: (value) => RANGE_OPTIONS.includes(Number(value)),
  });
  const [heatCategory, setHeatCategory] = useUiState(`child-usage:${learner.id}:heat`, 'total', {
    validate: (value) => HEAT_TYPES.some((item) => item.key === value),
  });
  const [limits, setLimits] = useState(() => Object.fromEntries(
    USAGE_CATEGORIES.map((cat) => [cat.key, learner.usageLimits?.[cat.key] ?? null]),
  ));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resetTarget, setResetTarget] = useState(null);
  const [limitOpen, setLimitOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [usageOut, historyOut] = await Promise.all([
        api.learnerUsage(learner.id),
        api.learnerUsageHistory(learner.id, 371),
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
      setLimitOpen(false);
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

  const today = dkey();
  const activeAnchor = /^\d{4}-\d{2}-\d{2}$/.test(String(anchor)) ? (anchor > today ? today : anchor) : today;
  const allDays = useMemo(() => history?.categories || [], [history]);
  const byDate = useMemo(() => new Map(allDays.map((day) => [day.date, day])), [allDays]);
  const dayOf = useCallback((date) => byDate.get(date) || { date, categories: {}, totalSeconds: 0 }, [byDate]);
  const heatmap = useMemo(() => lastYearHeatmap(today), [today]);

  const view = useMemo(() => {
    if (period === 'week') {
      const from = monday(activeAnchor);
      return { from, to: shift(from, 6), days: dateRange(from, shift(from, 6)) };
    }
    if (period === 'calendar') {
      const month = monthRangeOf(activeAnchor);
      return { from: month.from, to: month.to, days: dateRange(month.from, month.to) };
    }
    if (period === 'heatmap') {
      return { from: heatmap.from, to: today, days: heatmap.days.filter((date) => date <= today) };
    }
    const to = activeAnchor;
    const from = shift(to, -(Number(rangeDays) - 1));
    return { from, to, days: dateRange(from, to) };
  }, [period, activeAnchor, rangeDays, heatmap, today]);

  const viewDayInfos = useMemo(() => view.days.map(dayOf), [view.days, dayOf]);
  const summaryDates = useMemo(
    () => (period === 'heatmap' ? view.days : view.days.filter((date) => date <= today)),
    [period, view.days, today],
  );
  const summaryDayInfos = useMemo(() => summaryDates.map(dayOf), [summaryDates, dayOf]);
  const prevSummaryDayInfos = useMemo(() => {
    if (period === 'heatmap') return [];
    if (period === 'calendar') {
      const previous = monthRangeOf(shiftMonth(view.from, -1));
      return dateRange(previous.from, previous.to).slice(0, Math.max(1, summaryDates.length)).map(dayOf);
    }
    const span = period === 'week' ? Math.max(1, summaryDates.length) : Number(rangeDays);
    return dateRange(shift(view.from, -span), shift(view.from, -1)).map(dayOf);
  }, [period, view.from, rangeDays, summaryDates.length, dayOf]);

  const summaryTotal = sumSeconds(summaryDayInfos);
  const prevTotal = sumSeconds(prevSummaryDayInfos);
  const changePct = prevTotal > 0 ? Math.round(((summaryTotal - prevTotal) / prevTotal) * 100) : null;
  const summaryAverage = summaryDayInfos.length ? Math.round(summaryTotal / summaryDayInfos.length) : 0;
  const topCategory = useMemo(() => USAGE_CATEGORIES
    .map((cat) => ({ ...cat, seconds: sumSeconds(summaryDayInfos, cat.key) }))
    .sort((a, b) => b.seconds - a.seconds)[0], [summaryDayInfos]);
  const topShare = summaryTotal > 0 && topCategory ? Math.round((topCategory.seconds / summaryTotal) * 100) : 0;
  const savedLimits = usage?.limits || {};
  const overLimitDays = summaryDayInfos.filter((day) => USAGE_CATEGORIES.some((cat) => {
    const limit = savedLimits[cat.key];
    return limit != null && (day.categories?.[cat.key] || 0) >= limit * 60;
  })).length;
  const weekendDays = summaryDayInfos.filter((day) => [0, 6].includes(new Date(`${day.date}T00:00:00`).getDay()));
  const weekdayDays = summaryDayInfos.filter((day) => ![0, 6].includes(new Date(`${day.date}T00:00:00`).getDay()));
  const average = (days) => (days.length ? Math.round(sumSeconds(days) / days.length) : 0);

  const summaryLabel = period === 'day'
    ? (activeAnchor === today ? `近 ${rangeDays} 天` : `${shortDate(view.from)} ~ ${shortDate(view.to)}`)
    : period === 'week'
      ? (view.from === monday(today) ? '本周' : `${shortDate(view.from)} 当周`)
      : period === 'calendar'
        ? monthLabelOf(activeAnchor)
        : '近一年';
  const summaryRangeLabel = period === 'heatmap'
    ? `${heatmap.from} ~ ${today}`
    : `${view.from} ~ ${summaryDates[summaryDates.length - 1] || view.to}`;
  const heatType = HEAT_TYPES.find((item) => item.key === heatCategory) || HEAT_TYPES[0];
  const historyFrom = history?.from || '';
  const chartTitle = period === 'day'
    ? (activeAnchor === today ? `近 ${rangeDays} 天分类用时` : `分类用时 · ${shortDate(view.from)} ~ ${shortDate(view.to)}`)
    : period === 'week'
      ? `分类用时 · ${shortDate(view.from)} ~ ${shortDate(view.to)}`
      : period === 'calendar'
        ? `${monthLabelOf(activeAnchor)}分类用时`
        : (heatCategory === 'total' ? '近一年用时热力图' : `近一年${heatType.label}热力图`);
  const chartDesc = period === 'calendar'
    ? '每个日期显示当天总用时，颜色越深表示用时越多；点击日期查看明细。'
    : period === 'heatmap'
      ? '每个格子代表一天；可切换全部、AI、视频、音频或阅读，查看不同类型的时间分布。'
      : '每个柱子代表一天，按四类内容堆叠；悬停可查看当天各分类分钟数。';
  const detailDates = period === 'heatmap'
    ? [activeAnchor]
    : view.days.filter((date) => date <= today);
  const detailDayInfos = useMemo(() => detailDates.map(dayOf), [detailDates, dayOf]);

  const insights = [];
  if (!summaryDayInfos.length) {
    insights.push(`${summaryLabel}还没有可统计的用时。`);
  } else if (!summaryTotal) {
    insights.push(`${summaryLabel}还没有主动使用记录，孩子开始学习后会在这里形成趋势。`);
  } else {
    insights.push(`${summaryLabel}共使用 ${fmtSeconds(summaryTotal)}，日均 ${fmtSeconds(summaryAverage)}。`);
    if (changePct != null) {
      insights.push(`较上一周期${changePct >= 0 ? '增加' : '减少'} ${Math.abs(changePct)}%。`);
    } else if (period !== 'heatmap') {
      insights.push('上一周期还没有记录，暂时无法比较。');
    }
    if (topCategory?.seconds) {
      insights.push(`最常使用「${topCategory.label}」，占 ${topShare}%。`);
    }
    if (period !== 'heatmap' && weekendDays.length && weekdayDays.length) {
      insights.push(`周末日均 ${fmtSeconds(average(weekendDays))}，工作日日均 ${fmtSeconds(average(weekdayDays))}。`);
    } else if (period !== 'heatmap' && weekdayDays.length) {
      insights.push(`工作日日均 ${fmtSeconds(average(weekdayDays))}。`);
    }
    if (overLimitDays) {
      insights.push(`${summaryLabel}有 ${overLimitDays} 天触发过至少一个类别的每日限额。`);
    } else {
      insights.push(`${summaryLabel}没有触发每日限额。`);
    }
  }

  const periodStep = period === 'week' ? 7 : 1;
  const navPrev = () => {
    if (period === 'calendar') setAnchor(shiftMonth(activeAnchor, -1));
    else setAnchor(shift(period === 'week' ? monday(activeAnchor) : activeAnchor, -periodStep));
  };
  const navNext = () => {
    if (period === 'calendar') setAnchor(shiftMonth(activeAnchor, 1));
    else setAnchor(shift(period === 'week' ? monday(activeAnchor) : activeAnchor, periodStep));
  };
  const navNextDisabled = period === 'calendar'
    ? activeAnchor.slice(0, 7) >= today.slice(0, 7)
    : period === 'week'
      ? monday(activeAnchor) >= monday(today)
      : activeAnchor >= today;
  const navPrevDisabled = Boolean(historyFrom) && (
    period === 'calendar'
      ? activeAnchor.slice(0, 7) <= historyFrom.slice(0, 7)
      : period === 'week'
        ? monday(activeAnchor) <= monday(historyFrom)
        : activeAnchor <= historyFrom
  );
  const quickPicks = period === 'week'
    ? [
      { label: '上周', value: shift(monday(today), -7) },
      { label: '本周', value: monday(today) },
    ].map((item) => ({ ...item, selected: monday(activeAnchor) === item.value }))
    : period === 'calendar'
      ? [
        { label: '上月', value: shiftMonth(today, -1) },
        { label: '本月', value: today },
      ].map((item) => ({ ...item, selected: activeAnchor.slice(0, 7) === item.value.slice(0, 7) }))
      : [];

  return (
    <>
      <section className={`card usage-today-card compact${embedded ? ' embedded' : ''}`}>
        <div className="card-head">
          <div>
            <h3>今日用时与限额</h3>
            <p>{usage?.date ? `${usage.date} · ` : ''}只统计主动提问、播放和阅读的时间，打开页面不计时。</p>
          </div>
          <div className="usage-today-head-actions">
            <span className="pill">{usage ? `总计 ${fmtSeconds(usage.totalUsedSeconds)}` : '读取中…'}</span>
            <button type="button" className="btn ghost mini" disabled={busy} onClick={load}>刷新</button>
            <button type="button" className="btn ghost mini" onClick={() => setLimitOpen(true)}>调整限额</button>
          </div>
        </div>
        <div className="usage-today-compact-grid">
          {USAGE_CATEGORIES.map((cat) => {
            const info = usageCategory(usage, cat.key);
            const limit = limits[cat.key];
            const unlimited = limit == null;
            const blocked = Boolean(info?.blocked);
            const usedSeconds = info?.usedSeconds || 0;
            const percent = unlimited ? 0 : Math.min(100, limit > 0 ? (usedSeconds / (limit * 60)) * 100 : 100);
            const Icon = CATEGORY_ICONS[cat.key];
            return (
              <article className={`usage-today-compact-item${blocked ? ' blocked' : ''}`} key={cat.key}>
                <div className="usage-today-compact-top">
                  <span className="usage-today-icon"><Icon size={15} /></span>
                  <b>{cat.label}</b>
                  <span className="usage-today-compact-value">
                    <b>{Math.floor(usedSeconds / 60)}</b>
                    <small> / {unlimited ? '不限' : `${limit} 分`}</small>
                  </span>
                </div>
                <div className={`usage-today-meter${unlimited ? ' unlimited' : ''}${blocked ? ' blocked' : ''}`}>
                  <i style={{ width: `${percent}%` }} />
                </div>
                <div className="usage-today-meta">
                  <span>{blocked ? '已达上限' : (unlimited ? '不限制' : `剩余 ${fmtSeconds(info?.remainingSeconds || 0)}`)}</span>
                  <span>{unlimited ? '—' : `${Math.round(percent)}%`}</span>
                </div>
              </article>
            );
          })}
        </div>
        {error && !limitOpen ? <div className="err" role="alert">{error}</div> : null}
      </section>

      {limitOpen ? (
        <Modal title="设置每日用时限额" onClose={() => { if (!busy) setLimitOpen(false); }}
          sheetClassName="usage-limit-sheet"
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini" disabled={busy} onClick={() => setLimitOpen(false)}>取消</button>
            <button type="button" className="btn pri mini" disabled={busy} onClick={saveLimits}>{busy ? '保存中…' : '保存用时设置'}</button>
          </div>}>
          <p className="hint" style={{ marginTop: 0 }}>修改后立即生效，孩子端会按新限额使用；“重置今天”只清零这一类别，其他类别不受影响。</p>
          <div className="usage-limit-list">
            {USAGE_CATEGORIES.map((cat) => {
              const info = usageCategory(usage, cat.key);
              const limit = limits[cat.key];
              const unlimited = limit == null;
              const usedSeconds = info?.usedSeconds || 0;
              const Icon = CATEGORY_ICONS[cat.key];
              return (
                <div className="usage-limit-row" key={cat.key}>
                  <div className="usage-limit-name">
                    <span className="usage-today-icon"><Icon size={15} /></span>
                    <div><b>{cat.label}</b><small>今日已用 {fmtSeconds(usedSeconds)}</small></div>
                  </div>
                  <div className="usage-limit-field">
                    <input className="i" type="number" min={0} max={1440} disabled={unlimited || busy}
                      aria-label={`${cat.label}每日限额（分钟）`}
                      value={unlimited ? '' : limit}
                      placeholder="不限"
                      onChange={(e) => {
                        const raw = e.target.value;
                        setLimits((cur) => ({ ...cur, [cat.key]: raw === '' ? null : Math.max(0, Number(raw)) }));
                      }} />
                    <span>分钟</span>
                  </div>
                  <Checkbox checked={unlimited} disabled={busy}
                    onChange={(next) => setLimits((cur) => ({ ...cur, [cat.key]: next ? null : (cur[cat.key] ?? 30) }))}
                    ariaLabel={`${cat.label}不限时`}>不限时</Checkbox>
                  <button type="button" className="btn ghost mini" disabled={busy || !usedSeconds}
                    onClick={() => setResetTarget(cat)}>重置今天</button>
                </div>
              );
            })}
          </div>
          {error ? <div className="err" role="alert">{error}</div> : null}
        </Modal>
      ) : null}

      <div className="admin-hw-toolbar usage-view-toolbar">
        <div className="admin-hw-viewswitch" role="group" aria-label="用时查看方式">
          {PERIOD_OPTIONS.map(([key, label]) => (
            <button type="button" key={key} className={period === key ? 'on' : ''}
              onClick={() => setPeriod(key)}>{label}</button>
          ))}
        </div>

        <div className="admin-hw-datezone">
          {period !== 'heatmap' ? (
            <div className="admin-hw-date-nav">
              <button type="button" className="admin-hw-navbtn" aria-label={period === 'calendar' ? '上个月' : period === 'week' ? '上一周' : '前一天'}
                title={period === 'calendar' ? '上个月' : period === 'week' ? '上一周' : '前一天'} onClick={navPrev}
                disabled={navPrevDisabled}>
                <IconChevronLeft size={16} />
              </button>
              <label className="homework-date admin-hw-date-picker">
                {period === 'calendar' ? (
                  <input type="month" className="i" value={activeAnchor.slice(0, 7)}
                    min={historyFrom ? historyFrom.slice(0, 7) : undefined} max={today.slice(0, 7)}
                    aria-label="选择月份"
                    onChange={(e) => { if (e.target.value) setAnchor(`${e.target.value}-01`); }} />
                ) : (
                  <input type="date" className="i" value={period === 'week' ? monday(activeAnchor) : activeAnchor}
                    min={historyFrom || undefined} max={today}
                    aria-label={period === 'week' ? '选择周内日期' : '选择结束日期'}
                    onChange={(e) => { if (e.target.value) setAnchor(period === 'week' ? monday(e.target.value) : e.target.value); }} />
                )}
              </label>
              <button type="button" className="admin-hw-navbtn" aria-label={period === 'calendar' ? '下个月' : period === 'week' ? '下一周' : '后一天'}
                title={period === 'calendar' ? '下个月' : period === 'week' ? '下一周' : '后一天'} onClick={navNext} disabled={navNextDisabled}>
                <IconChevronRight size={16} />
              </button>
            </div>
          ) : null}

          {period === 'day' ? (
            <div className="date-quick-picks admin-hw-quick-days" aria-label="快速选择天数">
              {RANGE_OPTIONS.map((days) => (
                <button type="button" key={days} className={rangeDays === days && activeAnchor === today ? 'on' : ''}
                  onClick={() => { setRangeDays(days); setAnchor(today); }}>近 {days} 天</button>
              ))}
            </div>
          ) : null}

          {(period === 'week' || period === 'calendar') ? (
            <div className="date-quick-picks admin-hw-quick-days" aria-label="快速选择周期">
              {quickPicks.map((item) => (
                <button type="button" key={item.label} className={item.selected ? 'on' : ''}
                  onClick={() => setAnchor(item.value)}>{item.label}</button>
              ))}
            </div>
          ) : null}

          {period === 'heatmap' ? (
            <div className="chips usage-heat-type-chips" role="group" aria-label="热力图数据类型">
              {HEAT_TYPES.map((item) => (
                <button type="button" key={item.key} className={heatCategory === item.key ? 'on' : ''}
                  onClick={() => setHeatCategory(item.key)}>{item.label}</button>
              ))}
            </div>
          ) : null}
        </div>

        <span className="muted admin-hw-count">{period === 'heatmap'
          ? '近一年'
          : period === 'calendar'
            ? monthLabelOf(activeAnchor)
            : period === 'week'
              ? (view.from === monday(today) ? '本周' : `${shortDate(view.from)} 当周`)
              : `近 ${rangeDays} 天`}</span>

        {period !== 'heatmap' ? (
          <div className="admin-hw-range">
            <IconCalendar size={13} />
            {period === 'calendar' ? `${view.from} ~ ${summaryDates[summaryDates.length - 1] || view.to}` : `${view.from} ~ ${view.to}`}
          </div>
        ) : null}
      </div>

      <div className={`usage-lower${period === 'calendar' || period === 'heatmap' ? ' single' : ''}`}>
        <section className={`card usage-chart-card${period === 'calendar' || period === 'heatmap' ? ' wide' : ''}`}>
          <div className="card-head">
            <div><h3>{chartTitle}</h3><p>{chartDesc}</p></div>
          </div>
          {!history ? <Loading text="正在读取历史用时…" /> : period === 'calendar' ? (
            <UsageMonthCalendar anchor={activeAnchor} byDate={byDate} today={today} onSelect={setAnchor} />
          ) : period === 'heatmap' ? (
            <UsageHeatmap heatmap={heatmap} byDate={byDate} category={heatCategory}
              anchor={activeAnchor} today={today} onSelect={setAnchor} />
          ) : (
            <UsageBarChart days={viewDayInfos} />
          )}
          {period === 'day' || period === 'week' ? (
            <div className="usage-chart-legend">
              {USAGE_CATEGORIES.map((cat) => (
                <span key={cat.key}><i style={{ background: CATEGORY_COLORS[cat.key] }} />{cat.label}</span>
              ))}
              <span className="usage-chart-unit">单位：分钟</span>
            </div>
          ) : null}
        </section>

        <div className="usage-side">
          <section className="card usage-summary-card">
            <div className="card-head"><div><h3>{summaryLabel}概览</h3><p>{summaryRangeLabel}{period === 'heatmap' ? ' · 四类合计' : ''}</p></div></div>
            <div className="usage-summary-stats">
              <div><span>总用时</span><b>{fmtSeconds(summaryTotal)}</b></div>
              <div><span>日均</span><b>{fmtSeconds(summaryAverage)}</b></div>
              <div>
                <span>较上一周期</span>
                <b className={changePct == null ? '' : (changePct > 0 ? 'up' : changePct < 0 ? 'down' : '')}>
                  {changePct == null ? '—' : `${changePct > 0 ? '+' : ''}${changePct}%`}
                </b>
              </div>
            </div>
            <div className="usage-summary-tips">
              <div className="usage-summary-tips-title">使用提示</div>
              <ul className="usage-tips">
                {insights.map((text) => <li key={text}>{text}</li>)}
              </ul>
            </div>
          </section>

          <section className="card usage-share-card">
            <div className="card-head"><div><h3>分类占比</h3><p>{summaryLabel}</p></div></div>
            {USAGE_CATEGORIES.map((cat) => {
              const seconds = sumSeconds(summaryDayInfos, cat.key);
              const percent = summaryTotal > 0 ? Math.round((seconds / summaryTotal) * 100) : 0;
              return (
                <div className="usage-share-row" key={cat.key}>
                  <span className="usage-share-label"><i style={{ background: CATEGORY_COLORS[cat.key] }} />{cat.label}</span>
                  <span className="usage-share-meter"><i style={{ width: `${percent}%`, background: CATEGORY_COLORS[cat.key] }} /></span>
                  <b>{percent}%</b>
                </div>
              );
            })}
          </section>
        </div>
      </div>

      <section className="card usage-daily-card">
        <div className="card-head">
          <div>
            <h3>{period === 'heatmap' ? '所选日期明细' : '每日用时明细'}</h3>
            <p>{period === 'heatmap' ? dateLabel(activeAnchor) : `${detailDates[0] || view.from} ~ ${detailDates[detailDates.length - 1] || view.to} 分类汇总`}</p>
          </div>
          <span className="pill">{detailDayInfos.length} 天</span>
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
              {detailDayInfos.slice().reverse().map((day) => (
                <tr key={day.date} className={day.date === activeAnchor ? 'selected' : ''}>
                  <td className="mono">{day.date} <span className="muted">{weekdayOf(day.date)}</span></td>
                  {USAGE_CATEGORIES.map((cat) => (
                    <td key={cat.key}>{Math.floor((day.categories?.[cat.key] || 0) / 60)} 分</td>
                  ))}
                  <td><b>{Math.floor(day.totalSeconds / 60)} 分</b></td>
                </tr>
              ))}
              {!detailDayInfos.length ? <tr><td className="ug-empty" colSpan={6}>还没有可展示的用时记录</td></tr> : null}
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
