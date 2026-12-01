import { db, nowIso, uid } from './db.js';

/**
 * AI Token 用量:一次实际消耗 Token 的模型调用记一条。
 *
 * 记录口径(与个人网站后台一致):
 *  - 以厂商响应里的 usage 为准;输入/输出都为 0 的调用不记(多数失败属于这类);
 *  - 消耗了 Token 但结果失败(空回复、解析失败、流中断)也要记,ok=false,方便发现白烧;
 *  - 不做历史回填,不建按天预聚合表;当前家庭规模直接实时聚合。
 */

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

export function usageOfResponse(data) {
  const u = data?.usage || {};
  return {
    promptTokens: num(u.prompt_tokens ?? u.input_tokens),
    completionTokens: num(u.completion_tokens ?? u.output_tokens),
  };
}

export function recordUsage(input) {
  const promptTokens = num(input?.promptTokens);
  const completionTokens = num(input?.completionTokens);
  if (!promptTokens && !completionTokens) return;
  if (!input?.scope || !input?.feature || !input?.refId) return;
  try {
    db.prepare(
      `INSERT INTO ai_usage_events
        (id,scope,feature,ref_id,ref_title,provider_id,provider_name,model,
         prompt_tokens,completion_tokens,duration_ms,ok,meta,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      uid('use_'),
      String(input.scope),
      String(input.feature),
      String(input.refId),
      String(input.refTitle || '').slice(0, 120),
      String(input.providerId || ''),
      String(input.providerName || '').slice(0, 80),
      String(input.model || '').slice(0, 160),
      promptTokens,
      completionTokens,
      num(input.durationMs),
      input.ok === false ? 0 : 1,
      JSON.stringify(input.meta || {}).slice(0, 2000),
      nowIso(),
    );
  } catch (e) {
    // 统计失败绝不影响业务调用
    console.warn('[ai-usage] 记录失败:', e?.message || e);
  }
}

function rangeWhere(q = {}) {
  const clauses = [];
  const params = [];
  const iso = (v) => {
    if (!v) return '';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  };
  const from = iso(q.from);
  const to = iso(q.to);
  if (from) { clauses.push('created_at >= ?'); params.push(from); }
  if (to) { clauses.push('created_at <= ?'); params.push(to); }
  if (q.scope) { clauses.push('scope = ?'); params.push(String(q.scope)); }
  if (q.feature) { clauses.push('feature = ?'); params.push(String(q.feature)); }
  if (q.providerId) { clauses.push('provider_id = ?'); params.push(String(q.providerId)); }
  if (q.model) { clauses.push('model = ?'); params.push(String(q.model)); }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

function pick(r) {
  const promptTokens = Number(r?.promptTokens) || 0;
  const completionTokens = Number(r?.completionTokens) || 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    calls: Number(r?.calls) || 0,
    errors: Number(r?.errors) || 0,
    lastAt: r?.lastAt || null,
  };
}

const SUM_COLS = `
  COALESCE(SUM(prompt_tokens),0) AS promptTokens,
  COALESCE(SUM(completion_tokens),0) AS completionTokens,
  COALESCE(SUM(prompt_tokens + completion_tokens),0) AS totalTokens,
  COUNT(*) AS calls,
  COALESCE(SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END),0) AS errors,
  MAX(created_at) AS lastAt`;

/** 总览:总量 + 按模块 + 按供应商/模型 */
export function usageOverview(q = {}) {
  const { where, params } = rangeWhere(q);
  const total = pick(db.prepare(
    `SELECT ${SUM_COLS} FROM ai_usage_events ${where}`,
  ).get(...params));

  const byScope = db.prepare(
    `SELECT scope, ${SUM_COLS} FROM ai_usage_events ${where}
      GROUP BY scope ORDER BY totalTokens DESC`,
  ).all(...params).map((r) => ({ scope: r.scope, ...pick(r) }));

  const byFeature = db.prepare(
    `SELECT scope, feature, ${SUM_COLS} FROM ai_usage_events ${where}
      GROUP BY scope, feature ORDER BY totalTokens DESC`,
  ).all(...params).map((r) => ({ scope: r.scope, feature: r.feature, ...pick(r) }));

  const byModel = db.prepare(
    `SELECT provider_id AS providerId, provider_name AS providerName, model, ${SUM_COLS}
       FROM ai_usage_events ${where}
      GROUP BY provider_id, provider_name, model
      ORDER BY totalTokens DESC LIMIT 50`,
  ).all(...params).map((r) => ({
    providerId: r.providerId || '',
    providerName: r.providerName || '（未记录）',
    model: r.model || '（未记录）',
    ...pick(r),
  }));

  return { total, byScope, byFeature, byModel };
}

/** 按实体聚合:孩子或 AI 应用各一行,附能力拆分 */
function groupedEntities(where, params) {
  const rows = db.prepare(
    `SELECT scope, ref_id AS refId, ref_title AS refTitle, ${SUM_COLS}
       FROM ai_usage_events ${where}
      GROUP BY scope, ref_id
      ORDER BY totalTokens DESC LIMIT 500`,
  ).all(...params);

  const featureRows = db.prepare(
    `SELECT scope, ref_id AS refId, feature,
            COALESCE(SUM(prompt_tokens),0) AS promptTokens,
            COALESCE(SUM(completion_tokens),0) AS completionTokens,
            COUNT(*) AS calls
       FROM ai_usage_events ${where}
      GROUP BY scope, ref_id, feature`,
  ).all(...params);

  const byEntity = new Map();
  for (const f of featureRows) {
    const key = `${f.scope}:${f.refId}`;
    if (!byEntity.has(key)) byEntity.set(key, []);
    byEntity.get(key).push({
      feature: f.feature,
      promptTokens: Number(f.promptTokens) || 0,
      completionTokens: Number(f.completionTokens) || 0,
      totalTokens: (Number(f.promptTokens) || 0) + (Number(f.completionTokens) || 0),
      calls: Number(f.calls) || 0,
    });
  }

  return rows.map((r) => ({
    scope: r.scope,
    refId: r.refId,
    refTitle: r.refTitle || r.refId,
    ...pick(r),
    features: (byEntity.get(`${r.scope}:${r.refId}`) || [])
      .sort((a, b) => b.totalTokens - a.totalTokens),
  }));
}

/** 孩子列表:只统计学习者自己的问答、练习等消耗 */
export function usageEntities(q = {}) {
  const { where, params } = rangeWhere({ ...q, scope: 'learner' });
  return { entities: groupedEntities(where, params) };
}

/** AI 应用列表:按应用聚合生成与修改应用消耗的 Token */
export function usageApps(q = {}) {
  const { where, params } = rangeWhere({ ...q, scope: 'app' });
  return { apps: groupedEntities(where, params) };
}

/** 系统任务列表:教材目录解析、按年级批量备课等不归属孩子或应用的调用 */
export function usageSystem(q = {}) {
  const { where, params } = rangeWhere({ ...q, scope: 'system' });
  const rows = db.prepare(
    `SELECT ref_id AS refId, ref_title AS refTitle, ${SUM_COLS}
       FROM ai_usage_events ${where}
      GROUP BY ref_id, ref_title
      ORDER BY totalTokens DESC LIMIT 200`,
  ).all(...params);
  const featureRows = db.prepare(
    `SELECT ref_id AS refId, ref_title AS refTitle, feature,
            COALESCE(SUM(prompt_tokens),0) AS promptTokens,
            COALESCE(SUM(completion_tokens),0) AS completionTokens,
            COUNT(*) AS calls
       FROM ai_usage_events ${where}
      GROUP BY ref_id, ref_title, feature`,
  ).all(...params);
  const byTask = new Map();
  for (const f of featureRows) {
    const key = `${f.refId}\u0000${f.refTitle}`;
    if (!byTask.has(key)) byTask.set(key, []);
    const promptTokens = Number(f.promptTokens) || 0;
    const completionTokens = Number(f.completionTokens) || 0;
    byTask.get(key).push({
      feature: f.feature,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      calls: Number(f.calls) || 0,
    });
  }
  return {
    tasks: rows.map((r) => ({
      scope: 'system',
      refId: r.refId,
      refTitle: r.refTitle || '系统',
      ...pick(r),
      features: (byTask.get(`${r.refId}\u0000${r.refTitle}`) || [])
        .sort((a, b) => b.totalTokens - a.totalTokens),
    })),
  };
}

/** 筛选下拉用:历史上出现过的供应商/模型 */
export function usageOptions() {
  const models = db.prepare(
    `SELECT provider_id AS providerId, provider_name AS providerName, model,
            COALESCE(SUM(prompt_tokens + completion_tokens),0) AS totalTokens,
            COUNT(*) AS calls
       FROM ai_usage_events
      GROUP BY provider_id, provider_name, model
      ORDER BY totalTokens DESC`,
  ).all().map((r) => ({
    providerId: r.providerId || '',
    providerName: r.providerName || '（未记录）',
    model: r.model || '（未记录）',
    totalTokens: Number(r.totalTokens) || 0,
    calls: Number(r.calls) || 0,
  }));
  return { models };
}

/** 全局按天序列(热力图):近 N 天,按服务器本地时区归桶 */
export function usageDaily(days = 365) {
  const span = Math.min(730, Math.max(1, Number(days) || 365));
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (span - 1));
  const rows = db.prepare(
    `SELECT date(created_at, 'localtime') AS day,
            COALESCE(SUM(prompt_tokens + completion_tokens),0) AS tokens,
            COUNT(*) AS calls,
            COALESCE(SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END),0) AS errors
       FROM ai_usage_events
      WHERE created_at >= ?
      GROUP BY day ORDER BY day`,
  ).all(from.toISOString());
  return {
    days: rows.map((r) => ({
      date: r.day,
      tokens: Number(r.tokens) || 0,
      calls: Number(r.calls) || 0,
      errors: Number(r.errors) || 0,
    })),
  };
}

/** 单实体详情:总卡 + 能力拆分 + 近 N 天柱状 + 模型 + 最近 50 次 */
export function usageEntityDetail(refId, days = 30, scope = 'learner', refTitle = '') {
  if (!refId) return null;
  const span = Math.min(365, Math.max(1, Number(days) || 30));
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (span - 1));
  const titleClause = refTitle ? ' AND ref_title=?' : '';
  const titleParams = refTitle ? [refTitle] : [];

  const daily = db.prepare(
    `SELECT date(created_at, 'localtime') AS day,
            COALESCE(SUM(prompt_tokens),0) AS promptTokens,
            COALESCE(SUM(completion_tokens),0) AS completionTokens,
            COALESCE(SUM(prompt_tokens + completion_tokens),0) AS totalTokens,
            COUNT(*) AS calls
       FROM ai_usage_events
      WHERE scope=? AND ref_id=?${titleClause} AND created_at >= ?
      GROUP BY day ORDER BY day`,
  ).all(scope, refId, ...titleParams, from.toISOString()).map((r) => ({
    day: r.day,
    promptTokens: Number(r.promptTokens) || 0,
    completionTokens: Number(r.completionTokens) || 0,
    totalTokens: Number(r.totalTokens) || 0,
    calls: Number(r.calls) || 0,
  }));

  const features = db.prepare(
    `SELECT feature, ${SUM_COLS} FROM ai_usage_events
      WHERE scope=? AND ref_id=?${titleClause} GROUP BY feature ORDER BY totalTokens DESC`,
  ).all(scope, refId, ...titleParams).map((r) => ({ feature: r.feature, ...pick(r) }));

  const models = db.prepare(
    `SELECT provider_id AS providerId, provider_name AS providerName, model, ${SUM_COLS}
       FROM ai_usage_events
      WHERE scope=? AND ref_id=?${titleClause}
      GROUP BY provider_id, provider_name, model
      ORDER BY totalTokens DESC LIMIT 20`,
  ).all(scope, refId, ...titleParams).map((r) => ({
    providerId: r.providerId || '',
    providerName: r.providerName || '（未记录）',
    model: r.model || '（未记录）',
    ...pick(r),
  }));

  const recent = db.prepare(
    `SELECT feature, ref_title AS refTitle, provider_name AS providerName, model,
            prompt_tokens AS promptTokens, completion_tokens AS completionTokens,
            duration_ms AS durationMs, ok, created_at AS createdAt
       FROM ai_usage_events
      WHERE scope=? AND ref_id=?${titleClause} ORDER BY created_at DESC LIMIT 50`,
  ).all(scope, refId, ...titleParams).map((r) => ({
    ...r,
    promptTokens: Number(r.promptTokens) || 0,
    completionTokens: Number(r.completionTokens) || 0,
    durationMs: Number(r.durationMs) || 0,
    ok: r.ok !== 0,
  }));

  const total = features.reduce(
    (acc, f) => ({
      promptTokens: acc.promptTokens + f.promptTokens,
      completionTokens: acc.completionTokens + f.completionTokens,
      totalTokens: acc.totalTokens + f.totalTokens,
      calls: acc.calls + f.calls,
      errors: acc.errors + f.errors,
    }),
    { promptTokens: 0, completionTokens: 0, totalTokens: 0, calls: 0, errors: 0 },
  );

  return { total, daily, features, models, recent };
}
