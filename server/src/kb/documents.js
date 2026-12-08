import { db, nowIso, uid } from '../db.js';
import { DEFAULT_TENANT_ID } from '../tenant.js';
import { removeKbFile, resolveKbPath, saveKbFile } from '../files.js';
import { parseReadingFile } from '../readingImport.js';
import { audienceIncludes, audienceLabel, audienceText } from './audience.js';
import {
  removeSourceByRef, replaceSourceChunks, upsertSource,
} from './indexer.js';

const SCOPES = new Set(['global', 'school', 'teacher', 'class', 'student']);

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function chapterText(chapter) {
  if (!chapter || typeof chapter !== 'object') return String(chapter || '');
  const candidates = [chapter.content, chapter.text, chapter.body, chapter.passage, chapter.summary];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  if (Array.isArray(chapter.paragraphs)) return chapter.paragraphs.map((item) => String(item || '')).join('\n');
  return '';
}

function normalizeScope(scopeType) {
  const value = String(scopeType || 'global').trim();
  return SCOPES.has(value) ? value : 'global';
}

function scopeRefOf(scopeType, scopeId) {
  return scopeType === 'global' ? '' : clean(scopeId, 160);
}

export function documentView(row) {
  if (!row) return null;
  const chapters = parseJson(row.chapters, []);
  const source = db.prepare(
    'SELECT id FROM kb_sources WHERE scope_type=? AND scope_id=? AND kind=? AND ref_id=?',
  ).get(row.scope_type || 'global', row.scope_id || '', 'document', row.id);
  return {
    id: row.id,
    kind: 'document',
    scopeType: row.scope_type || 'global',
    scopeId: row.scope_id || '',
    schoolId: row.school_id || '',
    ownerId: row.owner_id || '',
    title: row.title || '',
    subject: row.subject || '',
    grade: row.grade || '',
    term: row.term || '',
    edition: row.edition || '',
    audienceGrades: row.audience_grades || '',
    audienceLabel: audienceLabel(row.audience_grades || ''),
    fileName: row.file_name || '',
    fileType: row.file_type || '',
    fileSize: Number(row.file_size) || 0,
    hasFile: Boolean(resolveKbPath(row.file_path)),
    chapterCount: chapters.length,
    sourceId: source?.id || '',
    chunkCount: source
      ? Number(db.prepare('SELECT COUNT(*) AS c FROM kb_chunks WHERE source_id=?').get(source.id).c) || 0
      : 0,
    status: row.status || 'ready',
    createdBy: row.created_by || '',
    createdByRole: row.created_by_role || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getDocument(docId) {
  return db.prepare('SELECT * FROM kb_documents WHERE id=?').get(String(docId || '')) || null;
}

export function listDocuments({
  tenantId = DEFAULT_TENANT_ID, scopeType = 'global', scopeId = '', ownerId = '',
  audienceGrade = '', limit = 200,
} = {}) {
  const scope = normalizeScope(scopeType);
  const clauses = ['tenant_id=?'];
  const params = [clean(tenantId, 80) || DEFAULT_TENANT_ID, scope];
  clauses.push('scope_type=?');
  if (scope !== 'global') {
    clauses.push('scope_id=?');
    params.push(clean(scopeId, 160));
  }
  if (ownerId) {
    clauses.push('owner_id=?');
    params.push(clean(ownerId, 120));
  }
  if (audienceGrade) {
    clauses.push("(audience_grades='' OR instr(audience_grades, ?) > 0)");
    params.push(`,${clean(audienceGrade, 40)},`);
  }
  const rows = db.prepare(
    `SELECT * FROM kb_documents WHERE ${clauses.join(' AND ')}
      ORDER BY created_at DESC LIMIT ?`,
  ).all(...params, Math.min(500, Math.max(1, Number(limit) || 200)));
  return rows.map(documentView);
}

/** 把文档正文切成检索块并登记来源；scope/audience 原样带到 kb_sources。 */
export function syncDocument(docId) {
  const doc = getDocument(docId);
  if (!doc) return { sourceId: '', chunks: 0, removed: true };
  const scopeType = normalizeScope(doc.scope_type);
  const scopeId = scopeRefOf(scopeType, doc.scope_id);
  const chapters = parseJson(doc.chapters, []);
  const chunks = [];
  chapters.forEach((chapter, index) => {
    const text = chapterText(chapter).trim();
    if (text.length < 10) return;
    chunks.push({
      text,
      locator: { documentId: doc.id, chapter: index + 1, title: chapter?.title || '' },
      subject: doc.subject || '',
      grade: doc.grade || '',
      term: doc.term || '',
      edition: doc.edition || '',
    });
  });
  if (!chunks.length) {
    removeSourceByRef('document', doc.id, { scopeType, scopeId, tenantId: doc.tenant_id });
    return { sourceId: '', chunks: 0, removed: true };
  }
  const sourceId = upsertSource({
    kind: 'document',
    refId: doc.id,
    title: doc.title || doc.file_name || '未命名资料',
    subject: doc.subject || '',
    grade: doc.grade || '',
    term: doc.term || '',
    edition: doc.edition || '',
    authority: scopeType === 'student' ? 95 : 80,
    scopeType,
    scopeId,
    schoolId: doc.school_id || '',
    ownerId: doc.owner_id || '',
    audienceGrades: doc.audience_grades || '',
    tenantId: doc.tenant_id || DEFAULT_TENANT_ID,
    meta: {
      fileName: doc.file_name || '',
      fileType: doc.file_type || '',
      fileSize: Number(doc.file_size) || 0,
    },
  });
  const out = replaceSourceChunks(sourceId, chunks);
  return { sourceId, chunks: out.chunks, removed: false };
}

export async function createDocument({
  tenantId = DEFAULT_TENANT_ID,
  scopeType = 'global',
  scopeId = '',
  schoolId = '',
  ownerId = '',
  createdBy = '',
  createdByRole = '',
  title = '',
  subject = '',
  grade = '',
  term = '',
  edition = '',
  audienceGrades = [],
  buffer,
  fileName = '',
  fileType = 'txt',
} = {}) {
  const scope = normalizeScope(scopeType);
  const scopeRef = scopeRefOf(scope, scopeId);
  if (scope !== 'global' && !scopeRef) {
    throw Object.assign(new Error('缺少知识库归属'), { code: 'scope_required' });
  }
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw Object.assign(new Error('文件为空'), { code: 'empty_file' });
  }
  const type = String(fileType || 'txt').toLowerCase();
  const parsed = await parseReadingFile(buffer, fileName, type);
  const chapters = Array.isArray(parsed.chapters) ? parsed.chapters : [];
  if (!chapters.length) {
    throw Object.assign(new Error('没有从文件里解析出正文'), { code: 'empty_document' });
  }
  const id = uid('kbd_');
  const filePath = saveKbFile(id, buffer, type);
  const audience = Array.isArray(audienceGrades)
    ? audienceText(audienceGrades)
    : (() => {
      const text = String(audienceGrades || '').trim();
      if (!text) return '';
      return text.startsWith(',') ? text : `,${text},`;
    })();
  const now = nowIso();
  db.prepare(
    `INSERT INTO kb_documents(
       id,tenant_id,school_id,scope_type,scope_id,owner_id,title,subject,grade,term,edition,
       audience_grades,file_name,file_type,file_path,file_size,chapters,status,
       created_by,created_by_role,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ready',?,?,?,?)`,
  ).run(
    id, clean(tenantId, 80) || DEFAULT_TENANT_ID, clean(schoolId, 80), scope, scopeRef,
    clean(ownerId, 120), clean(title, 200) || clean(fileName, 200) || '未命名资料',
    clean(subject, 40), clean(grade, 40), clean(term, 20), clean(edition, 40),
    audience, clean(fileName, 240), type, filePath, buffer.length,
    JSON.stringify(chapters), clean(createdBy, 120), clean(createdByRole, 30), now, now,
  );
  const indexed = syncDocument(id);
  return { ...documentView(getDocument(id)), sourceId: indexed.sourceId, chunkCount: indexed.chunks };
}

export function removeDocument(docId) {
  const doc = getDocument(docId);
  if (!doc) return false;
  const scopeType = normalizeScope(doc.scope_type);
  const scopeId = scopeRefOf(scopeType, doc.scope_id);
  removeSourceByRef('document', doc.id, { scopeType, scopeId, tenantId: doc.tenant_id });
  removeKbFile(doc.file_path);
  db.prepare('DELETE FROM kb_documents WHERE id=?').run(doc.id);
  return true;
}

export function documentVisibleToGrade(doc, grade) {
  return audienceIncludes(doc?.audience_grades || '', grade);
}
