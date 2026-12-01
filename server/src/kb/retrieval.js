import { db, nowIso, uid } from '../db.js';
import { termsOf, tokenize } from './segmenter.js';

const K1 = 1.2;
const B = 0.75;

function clean(value, max = 80) {
  return String(value ?? '').trim().slice(0, max);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function locatorText(locator) {
  const obj = locator && typeof locator === 'object' ? locator : {};
  if (obj.page) return String(obj.page);
  if (obj.ref) return String(obj.ref);
  if (obj.chapter) return `第 ${obj.chapter} 章${obj.title ? ` ${obj.title}` : ''}`;
  return '';
}

function normalizeFilters(filters = {}) {
  return {
    subject: clean(filters.subject, 40),
    grade: clean(filters.grade, 40),
    term: clean(filters.term, 20),
    edition: clean(filters.edition, 40),
    lessonId: clean(filters.lessonId, 80),
    kind: clean(filters.kind, 40),
  };
}

function buildWhere(filters) {
  const clauses = ["s.status='published'"];
  const params = [];
  if (filters.subject) {
    // 课标条目没有学科字段，保留为补充依据。
    clauses.push("(c.subject=? OR s.kind='standard')");
    params.push(filters.subject);
  }
  if (filters.grade) {
    clauses.push("(c.grade=? OR c.grade='' OR s.kind IN ('standard','special','reading'))");
    params.push(filters.grade);
  }
  if (filters.term) {
    clauses.push("(c.term=? OR s.kind IN ('standard','special','reading'))");
    params.push(filters.term);
  }
  if (filters.edition) {
    clauses.push("(c.edition=? OR s.kind IN ('standard','special','reading'))");
    params.push(filters.edition);
  }
  if (filters.kind) {
    clauses.push('s.kind=?');
    params.push(filters.kind);
  }
  return { where: clauses.join(' AND '), params };
}

function logQuery(query, filters, items, usedIn, startedAt) {
  try {
    db.prepare(
      `INSERT INTO kb_queries(id,query,filters,top_ids,used_in,latency_ms,result_count,created_at)
       VALUES(?,?,?,?,?,?,?,?)`,
    ).run(
      uid('kbq_'),
      String(query || '').slice(0, 2000),
      JSON.stringify(filters),
      JSON.stringify(items.map((item) => item.chunkId)),
      clean(usedIn, 60) || 'kb.search',
      Date.now() - startedAt,
      items.length,
      nowIso(),
    );
  } catch (e) {
    console.warn('[kb] 查询日志写入失败', e.message);
  }
}

/**
 * KB P0 检索：纯 JS BM25 + 元数据过滤 + 来源权威度/课时邻近加权。
 * 返回可直接拼进 prompt 的 context，以及逐条可回查的 citations。
 */
export function kbRetrieve(query, rawFilters = {}, {
  limit = 8,
  budgetChars = 3000,
  usedIn = 'kb.search',
} = {}) {
  const startedAt = Date.now();
  const filters = normalizeFilters(rawFilters);
  const text = String(query || '').trim();
  const terms = [...new Set(termsOf(text))].slice(0, 48);
  const empty = () => {
    const items = [];
    logQuery(text, filters, items, usedIn, startedAt);
    return { items, context: '', citations: [], query: text, filters, latencyMs: Date.now() - startedAt };
  };
  if (!terms.length) return empty();

  const { where, params } = buildWhere(filters);
  const corpus = db.prepare(
    `SELECT COUNT(*) AS n, AVG(c.token_count) AS avgdl
       FROM kb_chunks c JOIN kb_sources s ON s.id=c.source_id
      WHERE ${where}`,
  ).get(...params);
  const total = Number(corpus.n) || 0;
  const avgdl = Number(corpus.avgdl) || 1;
  if (!total) return empty();

  const placeholders = terms.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT p.term, p.chunk_id, p.tf,
            c.text, c.locator, c.lesson_id, c.token_count, c.authority,
            c.source_id, c.subject, c.grade, c.term, c.edition,
            s.kind, s.title
       FROM kb_postings p
       JOIN kb_chunks c ON c.id=p.chunk_id
       JOIN kb_sources s ON s.id=c.source_id
      WHERE p.term IN (${placeholders}) AND ${where}
      LIMIT 30000`,
  ).all(...terms, ...params);

  const df = new Map();
  for (const row of rows) df.set(row.term, (df.get(row.term) || 0) + 1);
  const byChunk = new Map();
  for (const row of rows) {
    const idf = Math.log(1 + (total - (df.get(row.term) || 0) + 0.5) / ((df.get(row.term) || 0) + 0.5));
    const dl = Number(row.token_count) || 1;
    const tf = Number(row.tf) || 0;
    const denom = tf + K1 * (1 - B + B * (dl / avgdl));
    let score = idf * ((tf * (K1 + 1)) / (denom || 1));
    score *= 1 + (Math.max(0, Math.min(100, Number(row.authority) || 50)) / 400);
    if (filters.lessonId && row.lesson_id === filters.lessonId) score *= 1.25;
    const prev = byChunk.get(row.chunk_id);
    if (prev) prev.score += score;
    else {
      byChunk.set(row.chunk_id, {
        chunkId: row.chunk_id,
        sourceId: row.source_id,
        kind: row.kind,
        sourceTitle: row.title,
        text: row.text,
        locator: parseJson(row.locator, {}),
        lessonId: row.lesson_id,
        subject: row.subject,
        grade: row.grade,
        term: row.term,
        edition: row.edition,
        authority: Number(row.authority) || 0,
        score,
      });
    }
  }

  const take = Math.min(20, Math.max(1, Number(limit) || 8));
  const items = [...byChunk.values()]
    .sort((a, b) => b.score - a.score || b.authority - a.authority)
    .slice(0, take);

  let context = '';
  const citations = [];
  for (const item of items) {
    const locator = locatorText(item.locator);
    const block = `【来源：${item.sourceTitle || item.kind}${locator ? `｜${locator}` : ''}】\n${item.text}`;
    if (context.length + block.length + 2 > budgetChars && context) break;
    context += `${context ? '\n\n' : ''}${block.slice(0, Math.max(200, budgetChars - context.length))}`;
    citations.push({
      chunkId: item.chunkId,
      sourceId: item.sourceId,
      kind: item.kind,
      sourceTitle: item.sourceTitle,
      lessonId: item.lessonId,
      locator: item.locator,
      quote: String(item.text || '').slice(0, 200),
      score: Math.round(item.score * 1000) / 1000,
    });
  }

  logQuery(text, filters, items, usedIn, startedAt);
  return {
    items,
    context,
    citations,
    query: text,
    filters,
    latencyMs: Date.now() - startedAt,
  };
}

export function kbSearchDebug(query, filters = {}, options = {}) {
  const out = kbRetrieve(query, filters, { ...options, limit: options.limit || 10, budgetChars: 12000 });
  return {
    query: out.query,
    filters: out.filters,
    latencyMs: out.latencyMs,
    items: out.items.map((item) => ({
      chunkId: item.chunkId,
      sourceId: item.sourceId,
      kind: item.kind,
      sourceTitle: item.sourceTitle,
      locator: item.locator,
      lessonId: item.lessonId,
      subject: item.subject,
      grade: item.grade,
      score: Math.round(item.score * 1000) / 1000,
      preview: String(item.text || '').slice(0, 300),
    })),
    citations: out.citations,
  };
}
