/** 分类使用时长：只统计主动使用，不统计单纯打开页面。 */
export const USAGE_CATEGORIES = [
  { key: 'ai', label: 'AI 提问', description: '问老师、作业 AI 辅导' },
  { key: 'video', label: '看视频', description: '视频播放期间' },
  { key: 'audio', label: '听音频', description: '音乐、音频播放期间' },
  { key: 'reading', label: '课外阅读', description: '阅读电子书，长时间无操作自动暂停' },
];

export const USAGE_KEYS = USAGE_CATEGORIES.map((item) => item.key);
const USAGE_SET = new Set(USAGE_KEYS);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function defaultUsageLimits(fallbackMinutes = 30) {
  const fallback = Math.max(0, Math.round(Number(fallbackMinutes) || 30));
  return Object.fromEntries(USAGE_KEYS.map((key) => [key, fallback]));
}

/** usage_limits 中 null / 空字符串表示不限；缺失字段回退到旧的每日限额。 */
export function normalizeUsageLimits(raw, fallbackMinutes = 30) {
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw || '{}'); } catch { obj = {}; }
  }
  if (!obj || typeof obj !== 'object') obj = {};
  const fallback = defaultUsageLimits(fallbackMinutes);
  const out = {};
  for (const key of USAGE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) {
      out[key] = fallback[key];
      continue;
    }
    const value = obj[key];
    if (value === null || value === '' || value === undefined) {
      out[key] = null;
      continue;
    }
    const minutes = Number(value);
    out[key] = Number.isFinite(minutes) ? Math.max(0, Math.min(24 * 60, Math.round(minutes))) : fallback[key];
  }
  return out;
}

export function normalizeUsageCategory(category) {
  return USAGE_SET.has(String(category)) ? String(category) : '';
}

export function usageSummary(conn, learnerId, date = localDayKey()) {
  const learner = conn.prepare('SELECT id,daily_limit,usage_limits FROM learners WHERE id=?').get(String(learnerId || ''));
  if (!learner) return null;
  const day = DATE_RE.test(String(date)) ? String(date) : localDayKey();
  const limits = normalizeUsageLimits(learner.usage_limits, learner.daily_limit);
  const rows = conn.prepare(
    'SELECT category,seconds FROM learner_usage_daily WHERE learner_id=? AND date=?',
  ).all(learner.id, day);
  const used = Object.fromEntries(rows.map((row) => [row.category, Number(row.seconds) || 0]));
  const categories = USAGE_CATEGORIES.map((item) => {
    const usedSeconds = Math.max(0, Math.round(used[item.key] || 0));
    const limitMinutes = limits[item.key];
    const limitSeconds = limitMinutes == null ? null : limitMinutes * 60;
    return {
      ...item,
      usedSeconds,
      usedMinutes: Math.floor(usedSeconds / 60),
      limitMinutes,
      limitSeconds,
      remainingSeconds: limitSeconds == null ? null : Math.max(0, limitSeconds - usedSeconds),
      blocked: limitSeconds != null && usedSeconds >= limitSeconds,
      unlimited: limitMinutes == null,
    };
  });
  return {
    learnerId: learner.id,
    date: day,
    categories,
    limits,
    totalUsedSeconds: categories.reduce((sum, item) => sum + item.usedSeconds, 0),
  };
}

export function usageHistory(conn, learnerId, { days = 7, endDate = localDayKey() } = {}) {
  const learner = conn.prepare('SELECT id FROM learners WHERE id=?').get(String(learnerId || ''));
  if (!learner) return null;
  const span = Math.max(1, Math.min(400, Math.round(Number(days) || 7)));
  const end = DATE_RE.test(String(endDate)) ? String(endDate) : localDayKey();
  const [year, month, day] = end.split('-').map(Number);
  const dates = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const date = new Date(year, month - 1, day);
    date.setDate(date.getDate() - i);
    dates.push(localDayKey(date));
  }
  const byDate = new Map(dates.map((date) => [date, Object.fromEntries(USAGE_KEYS.map((key) => [key, 0]))]));
  const rows = conn.prepare(
    'SELECT date,category,seconds FROM learner_usage_daily WHERE learner_id=? AND date>=? AND date<=?',
  ).all(learner.id, dates[0], end);
  for (const row of rows) {
    const bucket = byDate.get(row.date);
    if (!bucket || !USAGE_SET.has(row.category)) continue;
    bucket[row.category] += Math.max(0, Number(row.seconds) || 0);
  }
  const items = dates.map((date) => {
    const categories = byDate.get(date);
    return {
      date,
      categories,
      totalSeconds: USAGE_KEYS.reduce((sum, key) => sum + categories[key], 0),
    };
  });
  const totals = Object.fromEntries(USAGE_KEYS.map((key) => [
    key,
    items.reduce((sum, item) => sum + item.categories[key], 0),
  ]));
  totals.totalSeconds = items.reduce((sum, item) => sum + item.totalSeconds, 0);
  return {
    learnerId: learner.id,
    from: dates[0],
    to: end,
    days: span,
    categories: items,
    totals,
  };
}

export function addUsage(conn, learnerId, category, seconds, date = localDayKey()) {
  const key = normalizeUsageCategory(category);
  const amount = Math.max(0, Math.min(600, Math.round(Number(seconds) || 0)));
  if (!key || amount <= 0) return usageSummary(conn, learnerId, date);
  const day = DATE_RE.test(String(date)) ? String(date) : localDayKey();
  conn.prepare(
    `INSERT INTO learner_usage_daily(learner_id,date,category,seconds,updated_at)
     VALUES(?,?,?,?,?)
     ON CONFLICT(learner_id,date,category) DO UPDATE SET
       seconds=learner_usage_daily.seconds+excluded.seconds,
       updated_at=excluded.updated_at`,
  ).run(learnerId, day, key, amount, new Date().toISOString());
  if (day === localDayKey()) {
    const total = conn.prepare(
      'SELECT COALESCE(SUM(seconds),0) AS seconds FROM learner_usage_daily WHERE learner_id=? AND date=?',
    ).get(learnerId, day).seconds;
    conn.prepare('UPDATE learners SET used_minutes=?,used_date=? WHERE id=?')
      .run(Math.floor((Number(total) || 0) / 60), day, learnerId);
  }
  return usageSummary(conn, learnerId, day);
}

export function resetUsage(conn, learnerId, category = '', date = localDayKey()) {
  const day = DATE_RE.test(String(date)) ? String(date) : localDayKey();
  const key = normalizeUsageCategory(category);
  if (key) {
    conn.prepare('DELETE FROM learner_usage_daily WHERE learner_id=? AND date=? AND category=?')
      .run(learnerId, day, key);
  } else {
    conn.prepare('DELETE FROM learner_usage_daily WHERE learner_id=? AND date=?').run(learnerId, day);
  }
  if (day === localDayKey()) {
    const total = conn.prepare(
      'SELECT COALESCE(SUM(seconds),0) AS seconds FROM learner_usage_daily WHERE learner_id=? AND date=?',
    ).get(learnerId, day).seconds;
    conn.prepare('UPDATE learners SET used_minutes=?,used_date=? WHERE id=?')
      .run(Math.floor((Number(total) || 0) / 60), day, learnerId);
  }
  return usageSummary(conn, learnerId, day);
}

export function isUsageBlocked(conn, learnerId, category, date = localDayKey()) {
  const summary = usageSummary(conn, learnerId, date);
  return Boolean(summary?.categories.find((item) => item.key === category)?.blocked);
}
