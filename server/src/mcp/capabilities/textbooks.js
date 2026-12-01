import fs from 'node:fs';
import { getSchoolDb, getSystemDb, nowIso, uid } from '../../db.js';
import { GRADES, SUBJECTS, applies, editionFor } from '../../subjects.js';
import { extractPages, jobId, parseTextbookToc } from '../../ingest.js';
import { resolveSmeduLink } from '../../smedu.js';
import { isPdfBuffer, promoteImportPdf, removeBookPdf, resolvePdfPath, saveImportPdf } from '../../files.js';
import { logEvent } from '../../db.js';

const TERMS = ['上', '下', '全'];
const MAX_PDF = 60 * 1024 * 1024;
const MAX_PAGE_TEXT = 20;

function connFor(client) {
  return client.space === 'school' ? getSchoolDb() : getSystemDb();
}

function numPage(value) {
  const m = String(value || '').match(/\d+/);
  return m ? Number(m[0]) : 0;
}

function readString(args, key, { required = false, max = 200 } = {}) {
  const value = String(args?.[key] == null ? '' : args[key]).trim();
  if (required && !value) throw new Error(`缺少参数 ${key}`);
  return value.slice(0, max);
}

function readBool(args, key) {
  return args?.[key] === true || args?.[key] === 'true';
}

function audit(conn, type, payload) {
  conn.prepare(
    'INSERT INTO events(id, learner_id, actor, type, payload, created_at) VALUES(?,?,?,?,?,?)',
  ).run(uid('ev_'), null, 'mcp', type, JSON.stringify(payload), nowIso());
}

async function fetchPdfBuffer(url) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) throw new Error('只支持 http 或 https 链接');
  const res = await fetch(target, { redirect: 'follow', signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`下载失败：HTTP ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_PDF) throw new Error('文件超过 60MB 限制');
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_PDF) throw new Error('文件超过 60MB 限制');
  return { buffer: data, finalUrl: res.url || target };
}

function bookView(t) {
  return {
    id: t.id, grade: t.grade, term: t.term, subject: t.subject, edition: t.edition,
    title: t.title, version: t.version, totalLessons: Number(t.total_lessons) || 0,
    source: t.source, importedAt: t.imported_at,
  };
}

function tocSummary(toc) {
  return (toc || []).map((unit) => ({
    unit: unit.u,
    lessons: (unit.ls || []).map((lesson) => ({
      no: lesson.no, title: lesson.t, pages: lesson.p,
    })),
  }));
}

const textbookLibraryOverview = {
  name: 'textbook_library_overview',
  description: '查看教材库。按年级、科目和册次返回已导入教材与覆盖率，Agent 可据此判断缺少哪本书。',
  inputSchema: {
    type: 'object',
    properties: {
      edition: { type: 'string', description: '教材版本，默认人教版', default: '人教版' },
    },
  },
  scopes: ['textbook:read'],
  async handler(args, { client }) {
    const conn = connFor(client);
    const edition = readString(args, 'edition', { max: 20 }) || '人教版';
    const rows = conn.prepare('SELECT * FROM textbooks WHERE archived=0 ORDER BY grade, subject, term').all()
      .filter((t) => t.edition === editionFor(t.subject, edition));
    const cells = new Map();
    for (const t of rows) {
      const key = `${t.grade}|${t.subject}`;
      if (!cells.has(key)) cells.set(key, {});
      cells.get(key)[t.term] = bookView(t);
    }
    let applicable = 0;
    let covered = 0;
    for (const g of GRADES) {
      for (const s of SUBJECTS) {
        if (!applies(s, g.n)) continue;
        applicable += 1;
        if (cells.has(`${g.key}|${s.key}`)) covered += 1;
      }
    }
    return {
      edition,
      coverage: { covered, applicable },
      books: rows.map(bookView),
      cells: Object.fromEntries(cells),
    };
  },
};

const textbookGet = {
  name: 'textbook_get',
  description: '读取一本教材的详情与目录（单元、课时、页码范围）。',
  inputSchema: {
    type: 'object', required: ['bookId'],
    properties: { bookId: { type: 'string', description: '教材 ID' } },
  },
  scopes: ['textbook:read'],
  async handler(args, { client }) {
    const conn = connFor(client);
    const bookId = readString(args, 'bookId', { required: true, max: 120 });
    const t = conn.prepare('SELECT * FROM textbooks WHERE id=?').get(bookId);
    if (!t) return { ok: false, error: 'not_found', hint: '教材不存在' };
    const pages = JSON.parse(t.pages || '{}');
    return {
      ok: true,
      ...bookView(t),
      pageCount: Object.keys(pages).length,
      toc: JSON.parse(t.toc || '[]'),
      sourceUrl: t.source_url || '',
      pdfUrl: t.pdf_url || '',
      hasPdf: Boolean(resolvePdfPath(t.pdf_path)),
    };
  },
};

const textbookPages = {
  name: 'textbook_pages',
  description: `读取教材某段页码的文本。一次最多返回 ${MAX_PAGE_TEXT} 页，避免把整本书塞进上下文。`,
  inputSchema: {
    type: 'object', required: ['bookId'],
    properties: {
      bookId: { type: 'string', description: '教材 ID' },
      fromPage: { type: 'integer', description: '起始页，默认 1', default: 1 },
      toPage: { type: 'integer', description: '结束页，默认起始页后 9 页' },
    },
  },
  scopes: ['textbook:read'],
  async handler(args, { client }) {
    const conn = connFor(client);
    const bookId = readString(args, 'bookId', { required: true, max: 120 });
    const t = conn.prepare('SELECT * FROM textbooks WHERE id=?').get(bookId);
    if (!t) return { ok: false, error: 'not_found', hint: '教材不存在' };
    const all = Object.entries(JSON.parse(t.pages || '{}'))
      .map(([page, text]) => ({ page, number: numPage(page), text: String(text || '') }))
      .sort((a, b) => a.number - b.number);
    const totalPages = all.length;
    const from = Math.max(1, Number(args?.fromPage) || 1);
    const toRaw = Number(args?.toPage) || Math.min(totalPages, from + 9);
    const to = Math.max(from, toRaw);
    const selected = all
      .filter((p) => p.number >= from && p.number <= to)
      .slice(0, MAX_PAGE_TEXT)
      .map(({ page, number, text }) => ({ page, pageNumber: number, text }));
    return {
      ok: true, bookId, title: t.title, totalPages,
      fromPage: from,
      toPage: selected.length ? selected[selected.length - 1].pageNumber : to,
      hasMore: all.some((p) => p.number > (selected[selected.length - 1]?.pageNumber || to)),
      pages: selected,
    };
  },
};

const textbookImportPreview = {
  name: 'textbook_import_preview',
  description: '从智慧教育平台教材页或 PDF 直链预览导入：下载并解析目录，返回 jobId 和目录，不写入教材库。确认后再调用 textbook_import_commit。',
  inputSchema: {
    type: 'object', required: ['url'],
    properties: {
      url: { type: 'string', description: '智慧教育平台教材详情页链接，或 PDF 直链' },
    },
  },
  scopes: ['textbook:write'],
  async handler(args, { client }) {
    const conn = connFor(client);
    const inputUrl = readString(args, 'url', { required: true, max: 2000 });
    let pdfUrl = inputUrl;
    let resolved = null;
    try { resolved = await resolveSmeduLink(inputUrl); pdfUrl = resolved.pdfUrl; } catch { /* 按 PDF 直链处理 */ }
    const { buffer, finalUrl } = await fetchPdfBuffer(pdfUrl);
    if (!isPdfBuffer(buffer)) throw new Error('这个地址不是可解析的 PDF；智能导入目前只接收 PDF 直链或智慧教育平台教材页');
    const id = jobId();
    const title = String(resolved?.title || '').trim() || decodeURIComponent((new URL(finalUrl).pathname.split('/').pop() || '教材')).replace(/\.pdf$/i, '');
    const filename = `${title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 100)}.pdf`;
    const tempPdf = saveImportPdf(id, buffer);
    const extracted = await extractPages(buffer, filename);
    if (!extracted.pages.some((p) => String(p || '').trim())) {
      throw new Error('没有从 PDF 提取到文字，扫描版暂不支持');
    }
    const parsed = parseTextbookToc(extracted.pages);
    if (!parsed.toc.length) throw new Error('没有识别出教材目录');
    conn.prepare('INSERT INTO import_jobs(id,kind,meta,pages,toc,created_at) VALUES(?,?,?,?,?,?)').run(
      id, 'textbook',
      JSON.stringify({
        filename, source: resolved ? 'smartedu' : 'url', tempPdf, fileType: 'pdf',
        sourceUrl: inputUrl, pdfUrl: resolved?.pdfUrl || inputUrl,
      }),
      JSON.stringify(extracted.pages),
      JSON.stringify(parsed.toc),
      nowIso(),
    );
    return {
      ok: true, jobId: id, title, filename,
      totalPages: extracted.pages.length,
      totalLessons: parsed.toc.reduce((sum, unit) => sum + (unit.ls?.length || 0), 0),
      toc: tocSummary(parsed.toc),
      next: '确认目录后调用 textbook_import_commit，并指定 grade / term / subject / edition。',
    };
  },
};

const textbookImportCommit = {
  name: 'textbook_import_commit',
  description: '把 textbook_import_preview 解析出的教材正式写入教材库。已有同格教材时必须显式传 replace=true。',
  inputSchema: {
    type: 'object', required: ['jobId', 'grade', 'term', 'subject'],
    properties: {
      jobId: { type: 'string', description: '预览返回的 jobId' },
      grade: { type: 'string', description: '年级，例如 一年级' },
      term: { type: 'string', enum: TERMS, description: '上 / 下 / 全' },
      subject: { type: 'string', description: '学科，例如 数学' },
      edition: { type: 'string', description: '版本，默认人教版' },
      title: { type: 'string', description: '教材名称，可省略' },
      version: { type: 'string', description: '版本说明，可省略' },
      replace: { type: 'boolean', description: '已有同册教材时是否替换', default: false },
    },
  },
  scopes: ['textbook:write'],
  async handler(args, { client }) {
    const conn = connFor(client);
    const id = readString(args, 'jobId', { required: true, max: 120 });
    const job = conn.prepare('SELECT * FROM import_jobs WHERE id=? AND kind=?').get(id, 'textbook');
    if (!job) return { ok: false, error: 'job_not_found', hint: '预览任务不存在或已过期，请重新 preview' };
    const meta = JSON.parse(job.meta || '{}');
    const pages = JSON.parse(job.pages || '[]');
    const toc = JSON.parse(job.toc || '[]');
    const grade = readString(args, 'grade', { required: true, max: 20 });
    const term = readString(args, 'term', { required: true, max: 2 });
    const subject = readString(args, 'subject', { required: true, max: 20 });
    const gradeDef = GRADES.find((g) => g.key === grade);
    const subjectDef = SUBJECTS.find((s) => s.key === subject);
    if (!gradeDef) return { ok: false, error: 'bad_grade', hint: `年级必须是：${GRADES.map((g) => g.key).join('、')}` };
    if (!TERMS.includes(term)) return { ok: false, error: 'bad_term', hint: 'term 必须是 上 / 下 / 全' };
    if (!subjectDef) return { ok: false, error: 'bad_subject', hint: '学科不存在' };
    if (!applies(subjectDef, gradeDef.n)) return { ok: false, error: 'subject_not_in_grade', hint: '该学科不适用于这个年级' };
    const edition = editionFor(subject, readString(args, 'edition', { max: 20 }) || '人教版');
    const totalLessons = toc.reduce((sum, unit) => sum + (unit.ls?.length || 0), 0);
    if (!totalLessons) return { ok: false, error: 'empty_toc', hint: '预览没有识别出课时，请更换 PDF' };
    const siblings = conn.prepare(
      'SELECT id, term, pdf_path FROM textbooks WHERE grade=? AND subject=? AND edition=? AND archived=0',
    ).all(grade, subject, edition);
    if (term === '全' && siblings.some((x) => x.term === '上' || x.term === '下')) {
      return { ok: false, error: 'term_conflict', hint: '已存在上/下册，不能再导入全一册；请先删除上册或下册。' };
    }
    if (term !== '全' && siblings.some((x) => x.term === '全')) {
      return { ok: false, error: 'term_conflict', hint: '已存在全一册，不能再导入上/下册。' };
    }
    const same = siblings.find((x) => x.term === term);
    if (same) {
      if (!readBool(args, 'replace')) {
        return { ok: false, error: 'already_exists', hint: '这个格子已有教材；确认替换请带 replace=true。', existingBookId: same.id };
      }
      removeBookPdf(same.pdf_path);
      conn.prepare('DELETE FROM textbooks WHERE id=?').run(same.id);
    }
    const title = readString(args, 'title', { max: 120 })
      || String(meta.filename || '').replace(/\.[^.]+$/, '')
      || `${grade}${term === '全' ? '' : term}${subject}`;
    const version = readString(args, 'version', { max: 40 }) || edition;
    const bookId = uid('tb_');
    conn.prepare(
      `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,source_url,pdf_url,status,imported_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      bookId, grade, term, subject, edition, title, version, totalLessons,
      JSON.stringify(toc),
      JSON.stringify(Object.fromEntries(pages.map((text, i) => [`P${i + 1}`, text]))),
      ['url', 'smartedu'].includes(meta.source) ? meta.source : 'upload',
      String(meta.sourceUrl || ''), String(meta.pdfUrl || ''), 'ready', nowIso(),
    );
    let seq = 0;
    for (const unit of toc) {
      for (const lesson of unit.ls || []) {
        seq += 1;
        const [from, to] = String(lesson.p).split('-');
        conn.prepare(
          'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
        ).run(`${bookId}-${seq}`, bookId, unit.u, lesson.no, lesson.t, from, to, seq);
      }
    }
    let hasPdf = false;
    if (meta.tempPdf && fs.existsSync(meta.tempPdf)) {
      try {
        const pdfPath = promoteImportPdf(meta.tempPdf, bookId);
        conn.prepare('UPDATE textbooks SET pdf_path=? WHERE id=?').run(pdfPath, bookId);
        hasPdf = true;
      } catch { /* PDF 落盘失败不影响书本文本 */ }
    }
    conn.prepare('DELETE FROM import_jobs WHERE id=?').run(job.id);
    audit(conn, 'textbook.import', { bookId, grade, term, subject, edition, lessons: totalLessons, pages: pages.length, via: 'mcp' });
    return {
      ok: true, bookId, grade, term, subject, edition, title,
      totalLessons, totalPages: pages.length, hasPdf, source: meta.source || 'url',
    };
  },
};

const textbookDelete = {
  name: 'textbook_delete',
  description: '从教材库移除一本教材，保留课时与孩子学习进度，可恢复。需要 textbook:delete 权限，并且必须传 confirm=true。',
  inputSchema: {
    type: 'object', required: ['bookId', 'confirm'],
    properties: {
      bookId: { type: 'string', description: '教材 ID' },
      confirm: { type: 'boolean', const: true, description: '必须为 true，防止误删' },
    },
  },
  scopes: ['textbook:delete'],
  async handler(args, { client }) {
    if (!readBool(args, 'confirm')) return { ok: false, error: 'confirm_required', hint: '确需删除请传 confirm=true' };
    const conn = connFor(client);
    const bookId = readString(args, 'bookId', { required: true, max: 120 });
    const t = conn.prepare('SELECT * FROM textbooks WHERE id=?').get(bookId);
    if (!t) return { ok: false, error: 'not_found', hint: '教材不存在' };
    conn.prepare('UPDATE textbooks SET archived=1, archived_at=? WHERE id=?').run(new Date().toISOString(), bookId);
    audit(conn, 'textbook.archive', { bookId, grade: t.grade, term: t.term, subject: t.subject, via: 'mcp' });
    return { ok: true, bookId, title: t.title, archived: true };
  },
};

export const TEXTBOOK_TOOLS = [
  textbookLibraryOverview,
  textbookGet,
  textbookPages,
  textbookImportPreview,
  textbookImportCommit,
  textbookDelete,
];
