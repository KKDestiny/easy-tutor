import { db, nowIso, uid } from '../db.js';
import { scopeClause } from './access.js';
import { audienceLabel } from './audience.js';
import { termsOf, tokenize } from './segmenter.js';
import { LOCAL_EMBEDDING_MODEL, cosine, embedText, parseVector } from './embeddings.js';

const K1 = 1.2;
const B = 0.75;
const SCOPE_BOOST = {
  student: 1.2, class: 1.15, teacher: 1.1, school: 1.05, global: 1,
};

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
    tenantId: clean(filters.tenantId, 80),
  };
}

function buildWhere(filters, scope = null) {
  const clauses = ["s.status='published'"];
  const params = [];
  if (scope) {
    const scoped = scopeClause(scope, 's');
    clauses.push(scoped.sql);
    params.push(...scoped.params);
  } else {
    // 没有传身份的调用只允许看家庭共享库，避免误把学生私库带进通用检索。
    clauses.push("s.scope_type='global'");
  }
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
  scope = null,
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

  const { where, params } = buildWhere(filters, scope);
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
            s.kind, s.title, s.scope_type, s.scope_id, s.audience_grades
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
    const idf = Math.max(0.01, Math.log(1 + (total - (df.get(row.term) || 0) + 0.5) / ((df.get(row.term) || 0) + 0.5)));
    const dl = Number(row.token_count) || 1;
    const tf = Number(row.tf) || 0;
    const denom = tf + K1 * (1 - B + B * (dl / avgdl));
    let score = idf * ((tf * (K1 + 1)) / (denom || 1));
    score *= 1 + (Math.max(0, Math.min(100, Number(row.authority) || 50)) / 400);
    score *= SCOPE_BOOST[row.scope_type] || 1;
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
        scopeType: row.scope_type || 'global',
        scopeId: row.scope_id || '',
        audienceGrades: row.audience_grades || '',
        authority: Number(row.authority) || 0,
        score,
      });
    }
  }

  const take = Math.min(20, Math.max(1, Number(limit) || 8));
  const bm25Items = [...byChunk.values()].sort((a, b) => b.score - a.score || b.authority - a.authority);
  const bm25Rank = new Map(bm25Items.map((item, index) => [item.chunkId, index + 1]));

  // 向量召回：使用本地哈希 embedding；没有向量的旧库自动退化为纯 BM25。
  const queryVector = embedText(text);
  const vectorRank = new Map();
  const vectorScores = new Map();
  try {
    const vectorRows = db.prepare(
      `SELECT e.chunk_id, e.vector,
              c.text, c.locator, c.lesson_id, c.subject, c.grade, c.term, c.edition, c.authority,
              c.source_id, s.kind, s.title, s.scope_type, s.scope_id, s.audience_grades
         FROM kb_embeddings e
         JOIN kb_chunks c ON c.id=e.chunk_id
         JOIN kb_sources s ON s.id=c.source_id
        WHERE e.model=? AND ${where}
        LIMIT 20000`,
    ).all(LOCAL_EMBEDDING_MODEL, ...params);
    const vectorItems = [];
    for (const row of vectorRows) {
      const similarity = cosine(queryVector, parseVector(row.vector));
      if (similarity < 0.2) continue;
      vectorItems.push({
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
        scopeType: row.scope_type || 'global',
        scopeId: row.scope_id || '',
        audienceGrades: row.audience_grades || '',
        authority: Number(row.authority) || 0,
        score: 0,
        vectorScore: Math.round(similarity * 1000) / 1000,
      });
    }
    vectorItems.sort((a, b) => b.vectorScore - a.vectorScore).slice(0, 40)
      .forEach((item, index) => {
        vectorRank.set(item.chunkId, index + 1);
        vectorScores.set(item.chunkId, item.vectorScore);
      });
  } catch (e) {
    console.warn(`[kb] 向量召回失败，使用 BM25: ${e.message}`);
  }

  const fused = new Map();
  for (const item of bm25Items) {
    fused.set(item.chunkId, {
      ...item,
      bm25Score: Math.round(item.score * 1000) / 1000,
      vectorScore: vectorScores.get(item.chunkId) || 0,
    });
  }
  // 只被向量召回的块，需要补一条完整 item。
  const missingIds = [...vectorRank.keys()].filter((id) => !fused.has(id));
  if (missingIds.length) {
    const placeholders = missingIds.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT c.id AS chunk_id, c.text, c.locator, c.lesson_id, c.subject, c.grade, c.term, c.edition,
              c.authority, c.source_id, s.kind, s.title, s.scope_type, s.scope_id, s.audience_grades
         FROM kb_chunks c JOIN kb_sources s ON s.id=c.source_id WHERE c.id IN (${placeholders})`,
    ).all(...missingIds);
    for (const row of rows) {
      fused.set(row.chunk_id, {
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
        scopeType: row.scope_type || 'global',
        scopeId: row.scope_id || '',
        audienceGrades: row.audience_grades || '',
        authority: Number(row.authority) || 0,
        score: 0,
        bm25Score: 0,
        vectorScore: vectorScores.get(row.chunk_id) || 0,
      });
    }
  }

  const items = [...fused.values()].map((item) => {
    const rankB = bm25Rank.get(item.chunkId) || 0;
    const rankV = vectorRank.get(item.chunkId) || 0;
    let rrf = (rankB ? 1 / (60 + rankB) : 0) + (rankV ? 1 / (60 + rankV) : 0);
    rrf *= 1 + (Math.max(0, Math.min(100, Number(item.authority) || 50)) / 400);
    rrf *= SCOPE_BOOST[item.scopeType] || 1;
    if (filters.lessonId && item.lessonId === filters.lessonId) rrf *= 1.25;
    return { ...item, score: Math.round(rrf * 10000) / 100 };
  }).sort((a, b) => b.score - a.score || b.authority - a.authority).slice(0, take);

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
      scopeType: item.scopeType || 'global',
      scopeLabel: item.scopeType === 'student' ? '我的资料' : '家庭知识库',
      audienceLabel: audienceLabel(item.audienceGrades || ''),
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
      scopeType: item.scopeType || 'global',
      audienceLabel: audienceLabel(item.audienceGrades || ''),
      score: Math.round(item.score * 1000) / 1000,
      bm25Score: item.bm25Score || 0,
      vectorScore: item.vectorScore || 0,
      preview: String(item.text || '').slice(0, 300),
    })),
    citations: out.citations,
  };
}
