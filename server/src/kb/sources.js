import fs from 'node:fs';
import { db } from '../db.js';
import { extOf, resolveKbPath, resolvePdfPath, resolveReadingPath } from '../files.js';
import { audienceLabel, gradesForBand } from './audience.js';
import { syncDocument } from './documents.js';
import { syncMistakeBook } from './mistakes.js';
import { listSources, removeSource, removeSourceByRef, replaceSourceChunks, upsertSource } from './indexer.js';

function pageNumber(value) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : NaN;
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function pagesInRange(pages, from, to) {
  const a = pageNumber(from);
  const b = pageNumber(to);
  const out = {};
  for (const [key, text] of Object.entries(pages || {})) {
    const n = pageNumber(key);
    if (!Number.isNaN(n) && n >= a && n <= b) out[key] = text;
  }
  return out;
}

function syncTextbook(book) {
  const pages = parseJson(book.pages, {});
  const lessons = db.prepare(
    'SELECT id,title,page_from,page_to FROM lessons WHERE textbook_id=? ORDER BY seq, id',
  ).all(book.id);
  const pageLesson = new Map();
  for (const lesson of lessons) {
    for (const key of Object.keys(pagesInRange(pages, lesson.page_from, lesson.page_to))) {
      if (!pageLesson.has(key)) pageLesson.set(key, lesson);
    }
  }
  const sourceId = upsertSource({
    kind: 'textbook',
    refId: book.id,
    title: book.title,
    subject: book.subject,
    grade: book.grade,
    term: book.term,
    edition: book.edition,
    authority: 90,
    audienceGrades: [book.grade],
    meta: { version: book.version || '', totalLessons: book.total_lessons || 0 },
  });
  const chunks = [];
  for (const [page, text] of Object.entries(pages)) {
    const body = String(text || '').trim();
    if (body.length < 10) continue;
    const lesson = pageLesson.get(page);
    chunks.push({
      text: body,
      locator: { page, textbookId: book.id, lessonTitle: lesson?.title || '' },
      lessonId: lesson?.id || '',
      subject: book.subject,
      grade: book.grade,
      term: book.term,
      edition: book.edition,
      authority: 90,
    });
  }
  return replaceSourceChunks(sourceId, chunks);
}

function syncStandards() {
  const rows = db.prepare('SELECT id,ref,quote FROM standards').all();
  const sourceId = upsertSource({
    kind: 'standard',
    refId: 'standards',
    title: '义务教育课程标准',
    authority: 100,
    audienceGrades: '',
    meta: { count: rows.length },
  });
  const chunks = rows.map((row) => ({
    text: `${row.ref}\n${row.quote}`,
    locator: { ref: row.ref },
    authority: 100,
  }));
  return replaceSourceChunks(sourceId, chunks);
}

function chapterText(chapter) {
  if (!chapter || typeof chapter !== 'object') return String(chapter || '');
  const candidates = [chapter.content, chapter.text, chapter.body, chapter.passage, chapter.summary];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  if (Array.isArray(chapter.paragraphs)) {
    return chapter.paragraphs.map((p) => String(p || '')).join('\n');
  }
  return '';
}

function syncReadingBook(book) {
  const chapters = parseJson(book.chapters, []);
  const sourceId = upsertSource({
    kind: 'reading',
    refId: book.id,
    title: book.title,
    subject: '语文',
    grade: book.band || '',
    authority: 60,
    audienceGrades: gradesForBand(book.band),
    meta: { author: book.author || '', band: book.band || '' },
  });
  const rows = [];
  chapters.forEach((chapter, index) => {
    const text = chapterText(chapter).trim();
    if (text.length < 20) return;
    rows.push({
      text,
      locator: { chapter: index + 1, title: chapter?.title || '' },
      subject: '语文',
      grade: book.band || '',
      authority: 60,
    });
  });
  return replaceSourceChunks(sourceId, rows);
}

function syncReadingBooks() {
  const books = db.prepare("SELECT * FROM reading_library WHERE status='ready'").all();
  const active = new Set(books.map((book) => book.id));
  // 删书 / 退回未就绪后，旧索引必须一起消失，否则 AI 仍会引用已经删掉的书。
  for (const source of db.prepare("SELECT id,ref_id FROM kb_sources WHERE kind='reading' AND scope_type='global'").all()) {
    if (!active.has(source.ref_id)) removeSource(source.id);
  }
  let chunks = 0;
  for (const book of books) chunks += syncReadingBook(book).chunks;
  return chunks;
}

function syncSpecialModule(row) {
  const goals = parseJson(row.goals, []);
  const text = [
    row.summary,
    Array.isArray(goals) && goals.length ? `目标：${goals.join('、')}` : '',
    row.content,
    row.practice ? `练习：${row.practice}` : '',
  ].filter(Boolean).join('\n\n').trim();
  if (text.length < 20) {
    // 正文被清空后不能再保留可检索的旧副本。
    removeSourceByRef('special', row.id);
    return { sourceId: '', chunks: 0 };
  }
  const sourceId = upsertSource({
    kind: 'special',
    refId: row.id,
    title: row.title,
    subject: row.category || '',
    grade: row.band || '',
    authority: 70,
    audienceGrades: gradesForBand(row.band),
    meta: { level: row.level || '', band: row.band || '', category: row.category || '' },
  });
  return replaceSourceChunks(sourceId, [{
    text: text.slice(0, 20_000),
    locator: { module: row.id, title: row.title, category: row.category || '' },
    subject: row.category || '',
    grade: row.band || '',
    authority: 70,
  }]);
}

function syncSpecialModules() {
  const modules = db.prepare('SELECT * FROM special_modules ORDER BY category, band, sort, id').all();
  const active = new Set(modules.map((row) => row.id));
  for (const source of db.prepare("SELECT id,ref_id FROM kb_sources WHERE kind='special' AND scope_type='global'").all()) {
    if (!active.has(source.ref_id)) removeSource(source.id);
  }
  let chunks = 0;
  for (const row of modules) chunks += syncSpecialModule(row).chunks;
  return chunks;
}

/** 同步当前活动库的教材、课标、课外书、专项。可重复执行；每次全量替换单个来源的块。 */
export function syncAllSources() {
  const textbooks = db.prepare('SELECT * FROM textbooks WHERE archived=0').all();
  const active = new Set(textbooks.map((book) => book.id));
  for (const source of db.prepare("SELECT id,ref_id FROM kb_sources WHERE kind='textbook' AND scope_type='global'").all()) {
    if (!active.has(source.ref_id)) removeSource(source.id);
  }
  let chunks = 0;
  for (const book of textbooks) {
    const out = syncTextbook(book);
    chunks += out.chunks;
  }
  chunks += syncStandards().chunks;
  chunks += syncReadingBooks();
  chunks += syncSpecialModules();
  return {
    textbooks: textbooks.length,
    chunks,
    sources: Number(db.prepare('SELECT COUNT(*) AS c FROM kb_sources').get().c) || 0,
  };
}

/** 首次启动、来源为空、或新教材尚未登记时自动同步；其余情况走管理端 rebuild。 */
export function syncAllSourcesIfNeeded() {
  const count = Number(db.prepare('SELECT COUNT(*) AS c FROM kb_sources').get().c) || 0;
  const missing = Number(db.prepare(
    `SELECT COUNT(*) AS c FROM textbooks t
      WHERE t.archived=0 AND NOT EXISTS (
        SELECT 1 FROM kb_sources s WHERE s.kind='textbook' AND s.ref_id=t.id AND s.scope_type='global'
      )`,
  ).get().c) || 0;
  if (count > 0 && missing === 0) return { skipped: true, sources: count };
  return syncAllSources();
}

/**
 * 按业务来源重建单个索引：只动这一本书/这一份专项，不触碰其他来源。
 * 原资料已删除或归档时顺手把索引移出，避免检索到已经不存在的书。
 */
export function syncSourceByRef(kind, refId, {
  scopeType = 'global', scopeId = '', tenantId = undefined,
} = {}) {
  const sourceKind = String(kind || '').trim();
  const ref = String(refId || '').trim();
  if (!sourceKind || !ref) return { kind: sourceKind, refId: ref, chunks: 0, removed: false };
  const scope = { scopeType, scopeId, ...(tenantId ? { tenantId } : {}) };

  if (sourceKind === 'textbook') {
    const book = db.prepare('SELECT * FROM textbooks WHERE id=? AND archived=0').get(ref);
    if (!book) {
      removeSourceByRef('textbook', ref, scope);
      return { kind: sourceKind, refId: ref, chunks: 0, removed: true };
    }
    return { kind: sourceKind, refId: ref, removed: false, ...syncTextbook(book) };
  }

  if (sourceKind === 'reading') {
    const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(ref);
    if (!book || book.status !== 'ready') {
      removeSourceByRef('reading', ref, scope);
      return { kind: sourceKind, refId: ref, chunks: 0, removed: true };
    }
    return { kind: sourceKind, refId: ref, removed: false, ...syncReadingBook(book) };
  }

  if (sourceKind === 'special') {
    const row = db.prepare('SELECT * FROM special_modules WHERE id=?').get(ref);
    if (!row) {
      removeSourceByRef('special', ref, scope);
      return { kind: sourceKind, refId: ref, chunks: 0, removed: true };
    }
    const out = syncSpecialModule(row);
    const still = db.prepare(
      'SELECT 1 FROM kb_sources WHERE scope_type=? AND scope_id=? AND kind=? AND ref_id=?',
    ).get(scopeType, scopeType === 'global' ? '' : String(scopeId || ''), 'special', ref);
    return { kind: sourceKind, refId: ref, chunks: out.chunks, removed: !still };
  }

  if (sourceKind === 'standard') {
    return { kind: sourceKind, refId: ref, removed: false, ...syncStandards() };
  }

  if (sourceKind === 'document') {
    const out = syncDocument(ref);
    return { kind: sourceKind, refId: ref, chunks: out.chunks, removed: out.removed };
  }

  if (sourceKind === 'mistake') {
    const out = syncMistakeBook(ref);
    return { kind: sourceKind, refId: ref, chunks: out.chunks, removed: out.removed };
  }

  return { kind: sourceKind, refId: ref, chunks: 0, removed: false, unsupported: true };
}

/** 从面板点「更新索引」：按来源 ID 找到业务来源后重建。 */
export function reindexSource(sourceId) {
  const source = db.prepare('SELECT * FROM kb_sources WHERE id=?').get(String(sourceId || ''));
  if (!source) return null;
  return {
    sourceId: source.id,
    title: source.title,
    ...syncSourceByRef(source.kind, source.ref_id, {
      scopeType: source.scope_type || 'global',
      scopeId: source.scope_id || '',
      tenantId: source.tenant_id || undefined,
    }),
  };
}

/** 资料内容变化后异步重建这一条来源，避免请求里等分词。 */
export function scheduleSourceSync(kind, refId, scope = {}) {
  setImmediate(() => {
    try {
      const out = syncSourceByRef(kind, refId, scope);
      console.log(`[kb] 已更新来源 ${kind}:${refId} / ${out.chunks} 个块`);
    } catch (e) {
      console.warn(`[kb] 更新来源失败 ${kind}:${refId}: ${e.message}`);
    }
  });
}

/** 资料删除/归档后异步移出索引，避免几百万倒排行的级联删除拖慢请求。 */
export function scheduleSourceRemoval(kind, refId, scope = {}) {
  setImmediate(() => {
    try {
      if (removeSourceByRef(kind, refId, scope)) console.log(`[kb] 已移出来源 ${kind}:${refId}`);
    } catch (e) {
      console.warn(`[kb] 移出来源失败 ${kind}:${refId}: ${e.message}`);
    }
  });
}

function statSize(filePath) {
  if (!filePath) return 0;
  try { return Number(fs.statSync(filePath).size) || 0; } catch { return 0; }
}

function baseName(value) {
  return String(value || '').split(/[\\/]/).pop() || '';
}

/**
 * 知识库里的「原始文件」清单：只列真正保存到本机的教材 PDF 与课外书原文件。
 * 按资料库（textbooks / reading_library）生成，没建索引的文件也能在这里看到并补建；
 * 没有保存原文件的旧资料不列进来——它们只在「资料索引 / 检索分块」里出现。
 */
export function listSourceFiles({
  tenantId = '', scopeType = 'global', scopeId = '',
} = {}) {
  const scope = ['global', 'school', 'teacher', 'class', 'student'].includes(scopeType)
    ? scopeType : 'global';
  const scopeRef = scope === 'global' ? '' : String(scopeId || '');
  const sourceIds = new Map(
    db.prepare('SELECT id,kind,ref_id,scope_type,scope_id FROM kb_sources').all()
      .map((row) => [`${row.scope_type || 'global'}:${row.scope_id || ''}:${row.kind}:${row.ref_id}`, row.id]),
  );
  const chunkCounts = new Map(
    db.prepare('SELECT source_id, COUNT(*) AS c FROM kb_chunks GROUP BY source_id').all()
      .map((row) => [row.source_id, Number(row.c) || 0]),
  );

  const items = [];
  if (scope === 'global') {
    const textbooks = db.prepare(
      `SELECT * FROM textbooks WHERE archived=0 ${tenantId ? 'AND tenant_id=?' : ''}
        ORDER BY imported_at DESC, grade, subject`,
    ).all(...(tenantId ? [tenantId] : []));
    for (const book of textbooks) {
      const filePath = resolvePdfPath(book.pdf_path);
      if (!filePath) continue;
      const sourceId = sourceIds.get(`global::textbook:${book.id}`) || '';
      items.push({
        kind: 'textbook',
        refId: book.id,
        sourceId,
        title: book.title,
        fileName: `${book.title}.pdf`,
        fileType: 'pdf',
        fileSize: statSize(filePath),
        hasFile: true,
        subject: book.subject || '',
        grade: book.grade || '',
        term: book.term || '',
        edition: book.edition || '',
        audienceGrades: book.grade ? `,${book.grade},` : '',
        audienceLabel: book.grade || '全年级',
        scopeType: 'global',
        scopeId: '',
        importedAt: book.imported_at || '',
        status: book.status || '',
        chunkCount: sourceId ? (chunkCounts.get(sourceId) || 0) : 0,
        indexed: Boolean(sourceId),
      });
    }

    const books = db.prepare(
      `SELECT * FROM reading_library WHERE status='ready' ${tenantId ? 'AND tenant_id=?' : ''}
        ORDER BY created_at DESC, band, title`,
    ).all(...(tenantId ? [tenantId] : []));
    for (const book of books) {
      const filePath = resolveReadingPath(book.file_path);
      if (!filePath) continue;
      const sourceId = sourceIds.get(`global::reading:${book.id}`) || '';
      const fileType = String(book.file_type || extOf(book.file_name || book.file_path) || '').toLowerCase();
      const audience = gradesForBand(book.band);
      items.push({
        kind: 'reading',
        refId: book.id,
        sourceId,
        title: book.title,
        fileName: book.file_name || baseName(book.file_path) || (fileType ? `${book.title}.${fileType}` : ''),
        fileType,
        fileSize: statSize(filePath),
        hasFile: true,
        subject: '语文',
        grade: book.band || '',
        term: '',
        edition: '',
        audienceGrades: audience.length ? `,${audience.join(',')},` : '',
        audienceLabel: audience.length ? book.band : '全年级',
        scopeType: 'global',
        scopeId: '',
        importedAt: book.created_at || '',
        status: book.status || '',
        chunkCount: sourceId ? (chunkCounts.get(sourceId) || 0) : 0,
        indexed: Boolean(sourceId),
      });
    }
  }

  const docs = db.prepare(
    `SELECT * FROM kb_documents WHERE scope_type=? AND scope_id=? ${tenantId ? 'AND tenant_id=?' : ''}
      ORDER BY created_at DESC`,
  ).all(scope, scopeRef, ...(tenantId ? [tenantId] : []));
  for (const doc of docs) {
    const filePath = resolveKbPath(doc.file_path);
    if (!filePath) continue;
    const sourceId = sourceIds.get(`${scope}:${scopeRef}:document:${doc.id}`) || '';
    items.push({
      kind: 'document',
      refId: doc.id,
      sourceId,
      title: doc.title,
      fileName: doc.file_name || baseName(doc.file_path),
      fileType: doc.file_type || extOf(doc.file_name || doc.file_path),
      fileSize: Number(doc.file_size) || statSize(filePath),
      hasFile: true,
      subject: doc.subject || '',
      grade: doc.grade || '',
      term: doc.term || '',
      edition: doc.edition || '',
      audienceGrades: doc.audience_grades || '',
      audienceLabel: audienceLabel(doc.audience_grades || ''),
      scopeType: scope,
      scopeId: scopeRef,
      importedAt: doc.created_at || '',
      status: doc.status || 'ready',
      chunkCount: sourceId ? (chunkCounts.get(sourceId) || 0) : 0,
      indexed: Boolean(sourceId),
    });
  }

  items.sort((a, b) => String(b.importedAt || '').localeCompare(String(a.importedAt || '')));
  return {
    items,
    total: items.length,
    fileCount: items.filter((item) => item.hasFile).length,
    indexedCount: items.filter((item) => item.indexed).length,
  };
}

export function kbStats({ scopeType = 'global', scopeId = '' } = {}) {
  const scope = ['global', 'school', 'teacher', 'class', 'student'].includes(scopeType)
    ? scopeType : 'global';
  const scopeRef = scope === 'global' ? '' : String(scopeId || '');
  const scopeParams = scope === 'global' ? [] : [scope, scopeRef];
  const sourceWhere = scope === 'global' ? "scope_type='global'" : 'scope_type=? AND scope_id=?';
  const joinedWhere = scope === 'global' ? "s.scope_type='global'" : 's.scope_type=? AND s.scope_id=?';
  const sources = db.prepare(
    `SELECT kind, COUNT(*) AS c, COALESCE(SUM(authority),0) AS a FROM kb_sources
      WHERE ${sourceWhere} GROUP BY kind ORDER BY kind`,
  ).all(...scopeParams).map((row) => ({ kind: row.kind, count: Number(row.c) || 0 }));
  const chunks = Number(db.prepare(
    `SELECT COUNT(*) AS c FROM kb_chunks c JOIN kb_sources s ON s.id=c.source_id WHERE ${joinedWhere}`,
  ).get(...scopeParams).c) || 0;
  // 不要在这里统计 kb_postings：倒排按「块 × 词」展开，教材一多就是几百万行，
  // 每次打开知识库都 COUNT(*) 要扫完整棵索引树（实测冷读 2–3 秒），
  // 而这个数字前端并不使用。需要诊断时单独查库，不要放进页面接口。
  const embeddings = Number(db.prepare(
    `SELECT COUNT(*) AS c FROM kb_embeddings e JOIN kb_chunks c ON c.id=e.chunk_id
       JOIN kb_sources s ON s.id=c.source_id WHERE ${joinedWhere}`,
  ).get(...scopeParams).c) || 0;
  const queries = Number(db.prepare('SELECT COUNT(*) AS c FROM kb_queries').get().c) || 0;
  const last = db.prepare('SELECT * FROM kb_queries ORDER BY created_at DESC LIMIT 1').get();
  return {
    sources,
    sourcesTotal: sources.reduce((sum, row) => sum + row.count, 0),
    chunks,
    embeddings,
    queries,
    lastQuery: last ? {
      query: last.query,
      usedIn: last.used_in,
      resultCount: Number(last.result_count) || 0,
      latencyMs: Number(last.latency_ms) || 0,
      createdAt: last.created_at,
    } : null,
  };
}

export { listSources };
