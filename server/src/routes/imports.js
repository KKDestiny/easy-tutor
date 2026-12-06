import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner, requireParent } from '../auth.js';
import {
  extractPages, jobId,
} from '../ingest.js';
import { parseReadingFile } from '../readingImport.js';
import { GRADES, SUBJECTS, applies, editionFor, READING_BANDS, UNIFIED } from '../subjects.js';
import { tenantOf } from '../tenant.js';
import { resolveSmeduLink } from '../smedu.js';
import { uploadFileName } from '../textEncoding.js';
import { parseTextbookTocSmart } from '../tocAi.js';
import { syncTextbookLessons } from '../textbookLessons.js';
import { scheduleSourceRemoval, scheduleSourceSync, syncAllSources } from '../kb/index.js';
import { deleteReadingAccessForSource, loadReadingAccessContext, canLearnerAccessBook, readingAccessDetails, readingAccessSummary, saveReadingAccess } from '../readingAccess.js';
import {
  cleanupImportFiles, detectFileType, EBOOK_EXTS, extOf, isPdfBuffer, promoteImportFile, promoteImportPdf,
  removeBookPdf, removeReadingFile, resolvePdfPath, resolveReadingPath, saveImportFile, saveImportPdf,
} from '../files.js';

const r = Router();

/** 导入完成后异步重建知识库，避免阻塞导入响应。 */
function scheduleKbSync() {
  setImmediate(() => {
    try {
      const out = syncAllSources();
      console.log(`[kb] 导入后同步 ${out.sources} 个来源 / ${out.chunks} 个块`);
    } catch (e) {
      console.warn(`[kb] 导入后同步失败: ${e.message}`);
    }
  });
}
r.use(auth, requireParent);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
});

const TERMS = ['上', '下', '全'];
const READING_MODES = ['讲述模式', '复述模式', '讨论模式', '主题模式', '思辨模式'];

async function fetchUrl(url) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('only_http');
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`download_${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > 60 * 1024 * 1024) throw new Error('file_too_large');
  const ab = await res.arrayBuffer();
  if (ab.byteLength > 60 * 1024 * 1024) throw new Error('file_too_large');
  const name = decodeURIComponent(new URL(res.url).pathname.split('/').pop() || 'download.pdf');
  return { buffer: Buffer.from(ab), filename: name };
}

function modeForBand(band = '') {
  if (band.startsWith('1-2')) return '讲述模式';
  if (band.startsWith('3-4')) return '复述模式';
  if (band.startsWith('5-6')) return '讨论模式';
  if (band === '初中') return '主题模式';
  return '思辨模式';
}

/* ---------- 公共课本库:矩阵 ---------- */
r.get('/library', (req, res) => {
  const edition = String(req.query.edition || '人教版');
  const scope = String(req.query.scope || '').trim();
  const preschool = scope === 'preschool' || (!scope && edition === '通用');
  const schoolStage = { primary: '小学', junior: '初中', senior: '高中' }[scope] || '';
  const grades = preschool
    ? GRADES.filter((g) => g.n === 0)
    : (schoolStage ? GRADES.filter((g) => g.stage === schoolStage) : GRADES.filter((g) => g.n > 0));
  const subjectDefs = SUBJECTS.filter((s) => Boolean(s.preschool) === preschool);
  const allowed = new Set(subjectDefs.map((s) => s.key));
  const rows = db.prepare('SELECT * FROM textbooks WHERE tenant_id=? AND archived=0 ORDER BY grade, subject, term').all(tenantOf(req))
    .filter((t) => allowed.has(t.subject) && t.edition === editionFor(t.subject, edition));

  const cells = {};
  for (const t of rows) {
    const k = `${t.grade}|${t.subject}`;
    cells[k] = cells[k] || {};
    const book = {
      id: t.id, title: t.title, version: t.version, term: t.term,
      totalLessons: t.total_lessons, source: t.source, importedAt: t.imported_at,
      status: t.status,
    };
    if (!cells[k][t.term]) cells[k][t.term] = { ...book, books: [] };
    cells[k][t.term].books.push(book);
  }

  let applicable = 0; let covered = 0;
  for (const g of grades) {
    for (const s of subjectDefs) {
      if (!applies(s, g.n)) continue;
      applicable += 1;
      const c = cells[`${g.key}|${s.key}`];
      if (c && Object.keys(c).length) covered += 1;
    }
  }

  res.json({
    edition,
    scope,
    grades,
    subjects: subjectDefs.map((s) => ({ ...s, unified: UNIFIED.has(s.key), edition: editionFor(s.key, edition) })),
    cells,
    coverage: { applicable, covered },
  });
});

/* ---------- 解析智慧教育平台页面链接 ---------- */
r.post('/imports/resolve-link', async (req, res) => {
  try {
    const out = await resolveSmeduLink(req.body?.pageUrl || req.body?.url);
    res.json({
      ok: true, contentId: out.contentId, title: out.title, size: out.size,
      pdfUrl: out.pdfUrl, tried: out.tried.map((t) => ({ host: new URL(t.url).host, ok: t.ok, status: t.status })),
    });
  } catch (e) {
    res.status(422).json({ error: e.message, hint: e.hint || '', tried: e.tried || [] });
  }
});

/* ---------- 上传/URL 解析预览(不写业务表) ---------- */
r.post('/imports/preview', upload.single('file'), async (req, res, next) => {
  try {
    const cutoff = new Date(Date.now() - 864e5).toISOString();
    db.prepare('DELETE FROM import_jobs WHERE created_at < ?').run(cutoff);
    cleanupImportFiles();

    const kind = req.body?.kind === 'reading' ? 'reading' : 'textbook';
    const id = jobId();
    let buffer; let filename; let resolved = null; let source = 'upload';
    let sourceUrl = ''; let pdfUrl = '';
    if (req.file) {
      buffer = req.file.buffer;
      filename = uploadFileName(req.file.originalname, 'upload');
    } else if (req.body?.pageUrl) {
      sourceUrl = String(req.body.pageUrl);
      resolved = await resolveSmeduLink(sourceUrl);
      pdfUrl = resolved.pdfUrl;
      ({ buffer, filename } = await fetchUrl(resolved.pdfUrl));
      filename = `${resolved.title || filename}`.replace(/\.pdf$/i, '') + '.pdf';
      source = 'smartedu';
    } else if (req.body?.url) {
      sourceUrl = String(req.body.url);
      pdfUrl = sourceUrl;
      ({ buffer, filename } = await fetchUrl(sourceUrl));
      source = 'url';
    } else {
      return res.status(400).json({ error: 'file_or_url_required' });
    }

    const fileType = detectFileType(filename, buffer);

    // 教材保留原始 PDF;课外书保留原始文件(PDF/TXT/EPUB/MOBI/AZW3 等)
    let tempPdf = '';
    if (kind === 'textbook' && (fileType === 'pdf' || isPdfBuffer(buffer))) {
      try { tempPdf = saveImportPdf(id, buffer); } catch (e) {
        console.warn('[import] 保存原始 PDF 失败:', e.message);
      }
    }
    let tempFile = '';
    if (kind === 'reading') {
      try { tempFile = saveImportFile(id, buffer, fileType); } catch (e) {
        console.warn('[import] 保存课外书原文件失败:', e.message);
      }
    }

    const isEbook = kind === 'reading' && EBOOK_EXTS.has(fileType);
    let pages = { pages: [''], method: 'ebook-original' };
    let noText = false;
    let chapters = [];
    let method = '';
    let encoding = '';
    if (kind === 'textbook') {
      pages = await extractPages(buffer, filename);
      noText = !pages.pages.some((p) => p.trim());
      if (noText) {
        return res.status(422).json({
          error: 'no_text',
          hint: '没有提取到文字。若是扫描版 PDF/图片,需要 OCR,当前版本不支持;请换文字版 PDF 或 DOCX。',
        });
      }
    } else {
      const parsed = await parseReadingFile(buffer, filename, fileType);
      chapters = parsed.chapters;
      method = parsed.encoding ? `${parsed.encoding}+${parsed.method}` : parsed.method;
      encoding = parsed.encoding;
    }

    let toc = [];
    let aiToc = null;
    if (kind === 'textbook') {
      const parsed = await parseTextbookTocSmart(pages.pages, {
        grade: req.body?.grade || '', term: req.body?.term || '',
        subject: req.body?.subject || '', title: filename.replace(/\.[^.]+$/, ''),
      });
      toc = parsed.toc;
      method = `${pages.method}+${parsed.method}`;
      aiToc = parsed;
    }

    db.prepare('INSERT INTO import_jobs(id,kind,meta,pages,toc,created_at) VALUES(?,?,?,?,?,?)').run(
      id, kind,
      JSON.stringify({
        filename, source, tempPdf, tempFile, fileType, sourceUrl, pdfUrl, encoding,
      }),
      JSON.stringify(pages.pages),
      JSON.stringify(kind === 'textbook' ? toc : chapters),
      nowIso(),
    );

    res.json({
      jobId: id,
      kind,
      filename,
      format: fileType,
      ebook: isEbook,
      encoding,
      totalPages: kind === 'textbook' ? pages.pages.length : 0,
      method,
      toc,
      chapters: chapters.map((c) => ({ title: c.title, chars: c.text.length })),
      sample: (kind === 'textbook' ? pages.pages[0] : chapters[0]?.text || '').slice(0, 300),
      resolved: resolved ? { contentId: resolved.contentId, title: resolved.title, pdfUrl: resolved.pdfUrl } : null,
      source,
      hasPdf: Boolean(tempPdf),
      hasFile: Boolean(tempPdf || tempFile),
      tocResolver: kind === 'textbook' ? (aiToc?.ai ? 'ai' : 'local') : '',
      tocAiError: kind === 'textbook' ? (aiToc?.aiError || '') : '',
    });
  } catch (e) {
    if (['unsupported_format', 'only_http', 'file_too_large', 'not_smartedu_link', 'no_pdf', 'pdf_unreachable', 'details_unavailable'].includes(e.message) || e.message.startsWith('download_')) {
      return res.status(422).json({ error: e.message, hint: e.hint || '' });
    }
    next(e);
  }
});

/* ---------- 确认导入 ---------- */
r.post('/imports/commit', (req, res) => {
  const { jobId: id } = req.body || {};
  const job = db.prepare('SELECT * FROM import_jobs WHERE id=?').get(String(id || ''));
  if (!job) return res.status(404).json({ error: 'job_not_found' });

  const meta = JSON.parse(job.meta || '{}');
  const pages = JSON.parse(job.pages || '[]');
  const parsed = JSON.parse(job.toc || '[]');

  try {
    if (job.kind === 'reading') {
      const tenantId = tenantOf(req);
      const title = String(req.body?.title || meta.filename || '未命名').trim();
      const author = String(req.body?.author || '').trim();
      const band = String(req.body?.band || '5-6 年级').trim();
      if (!READING_BANDS.includes(band)) return res.status(400).json({ error: 'bad_band' });
      const mode = String(req.body?.mode || modeForBand(band));
      const requestedGroup = String(req.body?.groupId || '').trim();
      if (requestedGroup) {
        const group = readingGroupOr404(requestedGroup, tenantId);
        if (!group || group.stage !== band) {
          return res.status(400).json({ error: 'bad_group', message: '目标文件夹与学段不匹配' });
        }
      }
      const chapters = parsed;
      const total = chapters.length;
      const excerpt = (chapters[0]?.text || '').slice(0, 300);
      const source = meta.source === 'url' ? 'url' : 'upload';
      const existing = db.prepare(
        'SELECT * FROM reading_library WHERE tenant_id=? AND title=? AND band=?',
      ).get(tenantId, title, band);
      const groupId = req.body?.groupId === undefined
        ? (existing?.group_id || '')
        : requestedGroup;

      let bookId;
      if (existing) {
        bookId = existing.id;
        if (meta.tempFile) removeReadingFile(existing.file_path);
        db.prepare(
          `UPDATE reading_library
              SET chapters=?, total=?, status='ready', excerpt=?, mode=?, author=?, source=?, group_id=?
            WHERE id=? AND tenant_id=?`,
        ).run(
          JSON.stringify(chapters), total, excerpt, mode, author || existing.author,
          source, groupId, bookId, tenantId,
        );
      } else {
        bookId = uid('rl_');
        const sort = (db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM reading_library WHERE tenant_id=? AND band=?').get(tenantId, band)?.s || 0) + 1;
        db.prepare(
          `INSERT INTO reading_library(id,tenant_id,title,author,band,group_id,mode,total,status,color,excerpt,question,chapters,sort,source,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          bookId, tenantId, title, author, band, groupId, mode, total, 'ready', '#2B5CA8',
          excerpt, '', JSON.stringify(chapters), sort, source, nowIso(),
        );
      }

      let filePath = existing?.file_path || '';
      const fileType = String(meta.fileType || '');
      if (meta.tempFile) {
        try {
          filePath = promoteImportFile(meta.tempFile, bookId, fileType);
          db.prepare(
            'UPDATE reading_library SET file_path=?, file_type=?, file_name=? WHERE id=? AND tenant_id=?',
          ).run(filePath, fileType, String(meta.filename || ''), bookId, tenantId);
        } catch (e) {
          console.warn('[import] 课外书原文件落盘失败:', e.message);
        }
      }

      logEvent({
        actor: 'parent', type: 'reading.import',
        payload: { bookId, title, band, chapters: total, source, fileType },
      });
      db.prepare('DELETE FROM import_jobs WHERE id=?').run(job.id);
      scheduleKbSync();
      return res.json({
        ok: true, kind: 'reading', bookId, title, band, chapters: total,
        format: fileType, hasFile: Boolean(filePath),
      });
    }

    // 教材:写入公共库(年级 + 册次 + 科目 + 版本)
    const grade = String(req.body?.grade || '');
    const term = String(req.body?.term || '');
    const subject = String(req.body?.subject || '');
    if (!GRADES.some((g) => g.key === grade)) return res.status(400).json({ error: 'bad_grade' });
    if (!TERMS.includes(term)) return res.status(400).json({ error: 'bad_term' });
    const subjectDef = SUBJECTS.find((s) => s.key === subject);
    if (!subjectDef) return res.status(400).json({ error: 'bad_subject' });
    if (!applies(subjectDef, GRADES.find((g) => g.key === grade).n)) {
      return res.status(400).json({ error: 'subject_not_in_grade' });
    }
    const edition = editionFor(subject, String(req.body?.edition || '人教版'));
    const toc = parsed;
    const totalLessons = toc.reduce((a, u) => a + u.ls.length, 0);
    if (!totalLessons) return res.status(422).json({ error: 'empty_toc' });

    const tenantId = tenantOf(req);
    const siblings = db.prepare(
      'SELECT id, term, pdf_path FROM textbooks WHERE tenant_id=? AND grade=? AND subject=? AND edition=? AND archived=0',
    ).all(tenantId, grade, subject, edition);

    // 学龄前没有统一教材，同一领域允许家长上传多本自备教材/活动方案。
    if (!subjectDef.preschool) {
      if (term === '全' && siblings.some((x) => x.term === '上' || x.term === '下')) {
        return res.status(409).json({ error: 'term_conflict', hint: '已存在上/下册,不能再导入全一册;请先删除上册或下册。' });
      }
      if (term !== '全' && siblings.some((x) => x.term === '全')) {
        return res.status(409).json({ error: 'term_conflict', hint: '已存在全一册,不能再导入上/下册。' });
      }

      const same = siblings.find((x) => x.term === term);
      if (same) {
        if (!req.body?.replace) {
          return res.status(409).json({ error: 'already_exists', hint: '这个格子已有教材;确认替换请带 replace=true。' });
        }
        removeBookPdf(same.pdf_path);
        db.prepare('DELETE FROM textbooks WHERE id=? AND tenant_id=?').run(same.id, tenantId);
      }
    }

    const title = String(req.body?.title || meta.filename?.replace(/\.[^.]+$/, '') || `${grade}${term}${subject}`).trim();
    const version = String(req.body?.version || edition).trim();
    const bookId = uid('tb_');

    db.prepare(
      `INSERT INTO textbooks(id,tenant_id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,source_url,pdf_url,status,imported_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(bookId, tenantId, grade, term, subject, edition, title, version, totalLessons,
      JSON.stringify(toc),
      JSON.stringify(Object.fromEntries(pages.map((t, i) => [`P${i + 1}`, t]))),
      ['url', 'smartedu'].includes(meta.source) ? meta.source : 'upload',
      String(meta.sourceUrl || ''), String(meta.pdfUrl || ''), 'ready', nowIso());

    let seq = 0;
    for (const unit of toc) {
      for (const lesson of unit.ls) {
        seq += 1;
        const [from, to] = String(lesson.p).split('-');
        db.prepare(
          'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
        ).run(`${bookId}-${seq}`, bookId, unit.u, lesson.no, lesson.t, from, to, seq);
      }
    }

    let pdfPath = '';
    if (meta.tempPdf) {
      try {
        pdfPath = promoteImportPdf(meta.tempPdf, bookId);
        db.prepare('UPDATE textbooks SET pdf_path=? WHERE id=?').run(pdfPath, bookId);
      } catch (e) {
        console.warn('[import] 原始 PDF 落盘失败:', e.message);
      }
    }

    logEvent({
      actor: 'parent', type: 'textbook.import',
      payload: { bookId, grade, term, subject, edition, lessons: totalLessons, pages: pages.length },
    });
    db.prepare('DELETE FROM import_jobs WHERE id=?').run(job.id);

    res.json({
      ok: true, kind: 'textbook', bookId, grade, term, subject, edition,
      title, totalLessons, totalPages: pages.length, toc, hasPdf: Boolean(pdfPath),
    });
    scheduleKbSync();
  } catch (e) {
    console.error('[import commit]', e);
    res.status(500).json({ error: 'commit_failed' });
  }
});

/* ---------- 已移除教材：保留课时与孩子进度 ---------- */
r.get('/textbooks/archived', (req, res) => {
  const edition = String(req.query.edition || '').trim();
  const rows = db.prepare(
    'SELECT * FROM textbooks WHERE archived=1 ORDER BY archived_at DESC, imported_at DESC',
  ).all().filter((t) => !edition || t.edition === editionFor(t.subject, edition));
  res.json({
    books: rows.map((t) => ({
      id: t.id, grade: t.grade, term: t.term, subject: t.subject, edition: t.edition,
      title: t.title, version: t.version, totalLessons: t.total_lessons,
      archivedAt: t.archived_at,
    })),
  });
});

r.post('/textbooks/:id/restore', (req, res) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  const subjectDef = SUBJECTS.find((item) => item.key === t.subject);
  const conflict = subjectDef?.preschool ? null : db.prepare(
    `SELECT id,title FROM textbooks
      WHERE grade=? AND term=? AND subject=? AND edition=? AND archived=0 AND id<>?`,
  ).get(t.grade, t.term, t.subject, t.edition, t.id);
  if (conflict) {
    return res.status(409).json({
      error: 'slot_occupied',
      message: `同一册次已有教材「${conflict.title}」，请先移除当前教材再恢复。`,
    });
  }
  db.prepare("UPDATE textbooks SET archived=0, archived_at='' WHERE id=?").run(t.id);
  logEvent({ actor: 'parent', type: 'textbook.restore', payload: { bookId: t.id, title: t.title } });
  scheduleSourceSync('textbook', t.id);
  res.json({ ok: true });
});

/* ---------- 用 AI 重新解析已有教材目录（按课时序号保留孩子进度） ---------- */
r.post('/textbooks/:id/reparse-toc', async (req, res, next) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  const file = resolvePdfPath(t.pdf_path);
  if (!file) return res.status(400).json({ error: 'pdf_not_saved', message: '这本教材没有保存原始 PDF，无法重新解析目录' });
  try {
    const pages = await extractPages(fs.readFileSync(file), `${t.id}.pdf`);
    const parsed = await parseTextbookTocSmart(pages.pages, {
      grade: t.grade, term: t.term, subject: t.subject, title: t.title, refId: t.id,
    });
    const totalLessons = parsed.toc.reduce((sum, unit) => sum + unit.ls.length, 0);
    if (!totalLessons) return res.status(422).json({ error: 'empty_toc', message: '没有解析出可用课时' });
    db.exec('BEGIN');
    try {
      syncTextbookLessons(db, t.id, parsed.toc);
      db.prepare(
        "UPDATE textbooks SET total_lessons=?,toc=?,pages=?,status='ready' WHERE id=?",
      ).run(
        totalLessons, JSON.stringify(parsed.toc),
        JSON.stringify(Object.fromEntries(pages.pages.map((text, index) => [`P${index + 1}`, text]))),
        t.id,
      );
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
    logEvent({
      actor: 'parent', type: 'textbook.reparse_toc',
      payload: { bookId: t.id, title: t.title, totalLessons, resolver: parsed.ai ? 'ai' : 'local' },
    });
    scheduleSourceSync('textbook', t.id);
    res.json({
      ok: true, totalLessons, toc: parsed.toc,
      resolver: parsed.ai ? 'ai' : 'local', aiError: parsed.aiError || '',
    });
  } catch (e) {
    if (e.status) return next(e);
    console.error('[textbook reparse]', e);
    res.status(502).json({ error: 'reparse_failed', message: e.message || '重新解析教材目录失败' });
  }
});

/* ---------- 单本详情(目录) ---------- */
r.get('/textbooks/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  res.json({
    id: t.id, grade: t.grade, term: t.term, subject: t.subject, edition: t.edition,
    title: t.title, version: t.version, totalLessons: t.total_lessons,
    toc: JSON.parse(t.toc || '[]'), source: t.source, status: t.status, importedAt: t.imported_at,
    sourceUrl: t.source_url || '', pdfUrl: t.pdf_url || '',
    hasPdf: Boolean(resolvePdfPath(t.pdf_path)),
  });
});

/* ---------- 阅读原始 PDF ---------- */
r.get('/textbooks/:id/pdf', (req, res) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  const file = resolvePdfPath(t.pdf_path);
  if (!file) return res.status(404).json({ error: 'pdf_not_saved', message: '这本教材导入时没有保存原始 PDF' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`${t.title}.pdf`)}`);
  res.sendFile(file);
});

/* ---------- 阅读教材:逐页文本 ---------- */
r.get('/textbooks/:id/pages', (req, res) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  const map = JSON.parse(t.pages || '{}');
  const n = (p) => {
    const m = String(p || '').match(/\d+/);
    return m ? Number(m[0]) : 0;
  };
  const pages = Object.entries(map)
    .map(([page, text]) => ({ page, text: String(text || '') }))
    .sort((a, b) => n(a.page) - n(b.page));
  res.json({
    id: t.id, title: t.title, grade: t.grade, term: t.term, subject: t.subject,
    edition: t.edition, version: t.version, toc: JSON.parse(t.toc || '[]'),
    totalPages: pages.length, pages, hasPdf: Boolean(resolvePdfPath(t.pdf_path)),
  });
});

/* ---------- 修改教材名称 ---------- */
r.patch('/textbooks/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  const title = String(req.body?.title || '').trim();
  if (!title) return res.status(400).json({ error: 'title_required', message: '教材名称不能为空' });
  if (title.length > 120) return res.status(400).json({ error: 'title_too_long', message: '教材名称不能超过 120 字' });
  db.prepare('UPDATE textbooks SET title=? WHERE id=?').run(title, t.id);
  logEvent({
    actor: 'parent', type: 'textbook.rename',
    payload: { bookId: t.id, from: t.title, to: title },
  });
  res.json({ ok: true, id: t.id, title });
});

/* ---------- 从教材库移除（保留课时与孩子进度，可恢复） ---------- */
r.delete('/textbooks/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM textbooks WHERE id=?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  db.prepare('UPDATE textbooks SET archived=1, archived_at=? WHERE id=?').run(nowIso(), t.id);
  logEvent({ actor: 'parent', type: 'textbook.archive', payload: { bookId: t.id, grade: t.grade, term: t.term, subject: t.subject } });
  scheduleSourceRemoval('textbook', t.id);
  res.json({ ok: true, archived: true });
});

/** 删除课外书前，先把它从共读房间摘掉；房间还有其他书时改由其他书当主书。 */
function detachCoReadBook(bookId) {
  try {
    const rooms = db.prepare('SELECT id FROM reading_co_reads WHERE book_id=?').all(bookId);
    for (const room of rooms) {
      const other = db.prepare(
        `SELECT book_id FROM reading_co_read_books
          WHERE co_read_id=? AND book_id<>? ORDER BY created_at LIMIT 1`,
      ).get(room.id, bookId);
      if (other) {
        db.prepare('UPDATE reading_co_reads SET book_id=? WHERE id=?').run(other.book_id, room.id);
      } else {
        db.prepare('DELETE FROM reading_co_reads WHERE id=?').run(room.id);
      }
    }
    db.prepare('DELETE FROM reading_co_read_notes WHERE book_id=?').run(bookId);
    db.prepare('DELETE FROM reading_co_read_books WHERE book_id=?').run(bookId);
  } catch { /* 旧库没有共读表时忽略 */ }
}

r.delete('/reading-library/:id', (req, res) => {
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'not_found' });
  removeReadingFile(book.file_path);
  deleteReadingAccessForSource(tenantOf(req), 'book', book.id);
  detachCoReadBook(book.id);
  db.prepare('DELETE FROM reading_library WHERE id=?').run(book.id);
  logEvent({ actor: 'parent', type: 'reading.delete', payload: { bookId: book.id, band: book.band } });
  scheduleSourceRemoval('reading', book.id);
  res.json({ ok: true });
});

// 兼容旧调用方
r.delete('/reading/:id', (req, res) => {
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'not_found' });
  removeReadingFile(book.file_path);
  deleteReadingAccessForSource(tenantOf(req), 'book', book.id);
  detachCoReadBook(book.id);
  db.prepare('DELETE FROM reading_library WHERE id=?').run(book.id);
  logEvent({ actor: 'parent', type: 'reading.delete', payload: { bookId: book.id, band: book.band } });
  scheduleSourceRemoval('reading', book.id);
  res.json({ ok: true });
});

/* ---------- 用原文件重新解析正文（修复旧书编码/分章） ---------- */
r.post('/reading/:id/reparse', async (req, res) => {
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const filePath = resolveReadingPath(book.file_path);
  if (!filePath) {
    return res.status(404).json({ error: 'file_not_saved', message: '这本书没有保存原文件，请重新上传' });
  }
  const filename = book.file_name || filePath.split('/').pop() || '';
  const fileType = String(book.file_type || '').toLowerCase() || extOf(filename);
  try {
    const parsed = await parseReadingFile(fs.readFileSync(filePath), filename, fileType);
    const chapters = parsed.chapters.filter((chapter) => chapter.title || chapter.text);
    if (!chapters.length) {
      return res.status(422).json({
        error: 'no_text', message: '原文件里没有解析出可读章节，仍可下载原文件阅读',
      });
    }
    const total = chapters.length;
    const excerpt = String(chapters[0]?.text || '').slice(0, 300);
    db.prepare(
      "UPDATE reading_library SET chapters=?, total=?, status='ready', excerpt=? WHERE id=?",
    ).run(JSON.stringify(chapters), total, excerpt, book.id);
    // 分章结果可能变化，把已记录的章节进度收进新范围。
    db.prepare(
      'UPDATE reading_progress SET chapter=MAX(0,MIN(chapter,?)) WHERE book_id=?',
    ).run(Math.max(0, total - 1), book.id);
    logEvent({
      actor: 'parent', type: 'reading.reparse',
      payload: { bookId: book.id, chapters: total, method: parsed.method, encoding: parsed.encoding },
    });
    scheduleSourceSync('reading', book.id);
    res.json({ ok: true, chapters: total, method: parsed.method, encoding: parsed.encoding });
  } catch (e) {
    console.warn('[reading reparse]', e);
    res.status(e.message === 'unsupported_format' ? 422 : 500).json({
      error: e.message || 'reparse_failed',
      message: e.hint || e.message || '重新解析失败',
    });
  }
});

/* ---------- 课外书文件夹 ---------- */
function readingGroupOr404(id, tenantId = '') {
  return tenantId
    ? (db.prepare("SELECT * FROM media_groups WHERE id=? AND kind='reading' AND tenant_id=?").get(String(id || ''), tenantId) || null)
    : (db.prepare("SELECT * FROM media_groups WHERE id=? AND kind='reading'").get(String(id || '')) || null);
}

function readingGroupView(row, itemCount = 0) {
  return {
    id: row.id, kind: 'reading', parentId: row.parent_id || '', name: row.name,
    stage: row.stage || '', stages: row.stage ? [row.stage] : [],
    sort: Number(row.sort) || 0, createdAt: row.created_at, itemCount,
  };
}

function readingSubtreeIds(rootId, tenantId = 'default') {
  return db.prepare(
    `WITH RECURSIVE subtree(id) AS (
       SELECT id FROM media_groups WHERE id=? AND kind='reading' AND tenant_id=?
       UNION ALL
       SELECT g.id FROM media_groups g JOIN subtree s ON g.parent_id = s.id
        WHERE g.kind='reading' AND g.tenant_id=?
     )
     SELECT id FROM subtree`,
  ).all(rootId, tenantId, tenantId).map((row) => row.id);
}

r.get('/reading-library/groups', (req, res) => {
  const tenantId = tenantOf(req);
  const rows = db.prepare(
    "SELECT * FROM media_groups WHERE kind='reading' AND tenant_id=? ORDER BY stage, sort, created_at",
  ).all(tenantId);
  const counts = db.prepare(
    'SELECT group_id, COUNT(*) AS c FROM reading_library WHERE tenant_id=? GROUP BY group_id',
  ).all(tenantId);
  const byGroup = Object.fromEntries(counts.map((row) => [row.group_id, Number(row.c)]));
  res.json({ groups: rows.map((row) => readingGroupView(row, byGroup[row.id] || 0)) });
});

r.post('/reading-library/groups', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const band = String(req.body?.band || '').trim();
  const parentId = String(req.body?.parentId || '').trim();
  if (!name) return res.status(400).json({ error: 'bad_request', message: '文件夹名称不能为空' });
  if (!READING_BANDS.includes(band)) return res.status(400).json({ error: 'bad_band', message: '学段不正确' });
  if (parentId) {
    const parent = readingGroupOr404(parentId, tenantOf(req));
    if (!parent || parent.stage !== band) {
      return res.status(400).json({ error: 'bad_parent', message: '上级文件夹不存在' });
    }
  }
  const id = uid('rg_');
  const sort = Number(db.prepare(
    'SELECT COALESCE(MAX(sort),0) AS s FROM media_groups WHERE tenant_id=? AND kind=? AND parent_id=?',
  ).get(tenantOf(req), 'reading', parentId).s || 0) + 1;
  db.prepare(
    'INSERT INTO media_groups(id,tenant_id,kind,parent_id,name,stage,stages,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(id, tenantOf(req), 'reading', parentId, name, band, JSON.stringify([band]), sort, nowIso());
  logEvent({ actor: 'parent', type: 'reading.group.create', payload: { id, name, band, parentId } });
  res.status(201).json(readingGroupView(readingGroupOr404(id, tenantOf(req))));
});

r.patch('/reading-library/groups/:id', (req, res) => {
  const cur = readingGroupOr404(req.params.id, tenantOf(req));
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const name = req.body?.name == null ? cur.name : String(req.body.name).trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '文件夹名称不能为空' });
  if (req.body?.parentId === undefined) {
    db.prepare('UPDATE media_groups SET name=? WHERE id=?').run(name, cur.id);
    return res.json(readingGroupView(readingGroupOr404(cur.id, tenantOf(req))));
  }
  const parentId = String(req.body.parentId || '').trim();
  if (parentId) {
    const parent = readingGroupOr404(parentId, tenantOf(req));
    if (!parent || parent.stage !== cur.stage) {
      return res.status(400).json({ error: 'bad_parent', message: '只能在同学段内移动文件夹' });
    }
    let cursor = parent;
    while (cursor) {
      if (cursor.id === cur.id) {
        return res.status(409).json({ error: 'cycle', message: '不能移动到自身或其子文件夹' });
      }
      cursor = cursor.parent_id ? readingGroupOr404(cursor.parent_id, tenantOf(req)) : null;
    }
  }
  db.prepare('UPDATE media_groups SET name=?, parent_id=? WHERE id=?').run(name, parentId, cur.id);
  logEvent({ actor: 'parent', type: 'reading.group.update', payload: { id: cur.id, name, parentId } });
  res.json(readingGroupView(readingGroupOr404(cur.id, tenantOf(req))));
});

r.delete('/reading-library/groups/:id', (req, res) => {
  const cur = readingGroupOr404(req.params.id, tenantOf(req));
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const mode = req.query.mode === 'purge' ? 'purge' : 'keep';
  let purgedBooks = [];
  try {
    db.exec('BEGIN');
    if (mode === 'purge') {
      const ids = readingSubtreeIds(cur.id, tenantOf(req));
      const marks = ids.map(() => '?').join(',');
      const books = db.prepare(`SELECT * FROM reading_library WHERE group_id IN (${marks})`).all(...ids);
      purgedBooks = books;
      for (const book of books) removeReadingFile(book.file_path);
      if (books.length) db.prepare(`DELETE FROM reading_library WHERE group_id IN (${marks})`).run(...ids);
      for (const groupId of ids) deleteReadingAccessForSource(tenantOf(req), 'group', groupId);
      for (const book of books) deleteReadingAccessForSource(tenantOf(req), 'book', book.id);
      db.prepare(`DELETE FROM media_groups WHERE id IN (${marks})`).run(...ids);
    } else {
      db.prepare('UPDATE media_groups SET parent_id=? WHERE parent_id=?').run(cur.parent_id || '', cur.id);
      db.prepare('UPDATE reading_library SET group_id=? WHERE group_id=?').run(cur.parent_id || '', cur.id);
      deleteReadingAccessForSource(tenantOf(req), 'group', cur.id);
      db.prepare('DELETE FROM media_groups WHERE id=?').run(cur.id);
    }
    db.exec('COMMIT');
    for (const book of purgedBooks) scheduleSourceRemoval('reading', book.id);
    logEvent({
      actor: 'parent', type: 'reading.group.delete',
      payload: { id: cur.id, name: cur.name, band: cur.stage, mode },
    });
    res.json({ ok: true, mode });
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    res.status(500).json({ error: 'delete_failed', message: e.message || '删除文件夹失败' });
  }
});

/* ---------- 课外书授权范围 ---------- */
r.get('/reading-library/access-summary', (req, res) => {
  res.json(readingAccessSummary(tenantOf(req)));
});

/** 检查一批孩子对一批书的单独授权情况；共读授权不参与这里的判断。 */
r.post('/reading-library/access-check', (req, res) => {
  const learnerIds = [...new Set((Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : [])
    .map((id) => String(id || '').trim()).filter(Boolean))];
  const learners = learnerIds
    .map((id) => db.prepare('SELECT * FROM learners WHERE id=?').get(id))
    .filter((learner) => learner && canAccessLearner(req, learner.id));
  const bookIds = [...new Set((Array.isArray(req.body?.bookIds) ? req.body.bookIds : [])
    .map((id) => String(id || '').trim()).filter(Boolean))];
  const ctx = loadReadingAccessContext(tenantOf(req));
  const unauthorized = {};
  for (const bookId of bookIds) {
    const book = db.prepare('SELECT * FROM reading_library WHERE id=? AND tenant_id=?')
      .get(bookId, tenantOf(req));
    if (!book) continue;
    unauthorized[bookId] = learners
      .filter((learner) => !canLearnerAccessBook(learner, book, ctx))
      .map((learner) => learner.id);
  }
  res.json({ unauthorized });
});

r.get('/reading-library/access', (req, res) => {
  const sourceType = req.query.sourceType === 'group' ? 'group' : 'book';
  const sourceId = String(req.query.sourceId || '');
  const details = readingAccessDetails(tenantOf(req), sourceType, sourceId);
  if (!details) return res.status(404).json({ error: 'not_found' });
  res.json(details);
});

r.put('/reading-library/access', (req, res) => {
  const sourceType = req.body?.sourceType === 'group' ? 'group' : 'book';
  const sourceId = String(req.body?.sourceId || '');
  const scope = ['default', 'restricted', 'inherit'].includes(req.body?.scope)
    ? req.body.scope
    : 'restricted';
  const mode = req.body?.mode === 'propagate' ? 'propagate' : 'preserve';
  const learnerIds = Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : [];
  const classIds = Array.isArray(req.body?.classIds) ? req.body.classIds : [];
  const result = saveReadingAccess({
    tenantId: tenantOf(req), sourceType, sourceId, scope, learnerIds, classIds, mode,
  });
  if (!result) return res.status(404).json({ error: 'not_found' });
  logEvent({
    actor: 'parent', type: 'reading.access.update',
    payload: { sourceType, sourceId, scope, mode: result.mode, learners: learnerIds.length, classes: classIds.length },
  });
  res.json({
    ok: true,
    ...result,
    access: readingAccessDetails(tenantOf(req), sourceType, sourceId),
  });
});

r.patch('/reading-library/:id', (req, res) => {
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(String(req.params.id || ''));
  if (!book) return res.status(404).json({ error: 'not_found' });
  const body = req.body || {};

  const next = {
    title: book.title,
    author: book.author || '',
    band: book.band,
    mode: book.mode,
    groupId: book.group_id || '',
  };

  if (body.title !== undefined) {
    const title = String(body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'title_required', message: '书名不能为空' });
    if (title.length > 120) return res.status(400).json({ error: 'title_too_long', message: '书名不能超过 120 字' });
    next.title = title;
  }
  if (body.author !== undefined) {
    next.author = String(body.author || '').trim().slice(0, 80);
  }
  if (body.mode !== undefined) {
    const mode = String(body.mode || '').trim();
    if (!READING_MODES.includes(mode)) {
      return res.status(400).json({ error: 'bad_mode', message: '讲法不正确' });
    }
    next.mode = mode;
  }
  if (body.band !== undefined) {
    const band = String(body.band || '').trim();
    if (!READING_BANDS.includes(band)) {
      return res.status(400).json({ error: 'bad_band', message: '学段不正确' });
    }
    if (band !== next.band) next.groupId = ''; // 换学段后旧文件夹不再适用
    next.band = band;
  }
  if (body.groupId !== undefined) {
    next.groupId = String(body.groupId || '').trim();
  }
  if (next.groupId) {
    const group = readingGroupOr404(next.groupId, tenantOf(req));
    if (!group || group.stage !== next.band) {
      return res.status(400).json({ error: 'bad_group', message: '只能移动到同学段的文件夹' });
    }
  }

  const changes = {};
  for (const key of ['title', 'author', 'band', 'mode']) {
    if (next[key] !== (book[key] ?? '')) changes[key] = { from: book[key] ?? '', to: next[key] };
  }
  if (next.groupId !== (book.group_id || '')) {
    changes.groupId = { from: book.group_id || '', to: next.groupId };
  }

  try {
    db.prepare(
      'UPDATE reading_library SET title=?, author=?, band=?, mode=?, group_id=? WHERE id=?',
    ).run(next.title, next.author, next.band, next.mode, next.groupId, book.id);
  } catch (e) {
    if (String(e.message || '').includes('UNIQUE')) {
      return res.status(409).json({
        error: 'duplicate_title',
        message: `「${next.band}」学段已有同名书籍`,
      });
    }
    throw e;
  }

  logEvent({
    actor: 'parent', type: 'reading.update',
    payload: { bookId: book.id, title: next.title, band: next.band, changes },
  });
  res.json({
    ok: true,
    id: book.id,
    title: next.title,
    author: next.author,
    band: next.band,
    mode: next.mode,
    groupId: next.groupId,
  });
});

/* ---------- 学段公共书库 ---------- */
r.get('/reading-library', (req, res) => {
  const band = req.query.band ? String(req.query.band) : '';
  const tenantId = tenantOf(req);
  const rows = db.prepare(
    `SELECT * FROM reading_library WHERE tenant_id=? ${band ? 'AND band=?' : ''}
      ORDER BY band, sort, title`,
  ).all(...(band ? [tenantId, band] : [tenantId]));
  res.json(rows.map((b) => {
    const chapters = JSON.parse(b.chapters || '[]');
    return {
      id: b.id, title: b.title, author: b.author, band: b.band, mode: b.mode,
      groupId: b.group_id || '',
      total: Number(b.total) || chapters.length, status: b.status, color: b.color,
      excerpt: b.excerpt, question: b.question, source: b.source, createdAt: b.created_at,
      chapterCount: chapters.length,
      chapterTitles: chapters.map((c) => c.title),
      fileType: b.file_type || '',
      fileName: b.file_name || '',
      hasFile: Boolean(b.file_path),
    };
  }));
});

/* ---------- 推荐书单 ---------- */
r.get('/recommended', (req, res) => {
  const band = req.query.band ? String(req.query.band) : '';
  const rows = db.prepare(
    `SELECT * FROM recommended_books ${band ? 'WHERE band=?' : ''} ORDER BY band, category, title`,
  ).all(...(band ? [band] : []));
  res.json(rows);
});

/** 把推荐书加入学段公共书库(待上传文件) */
function addRecommendedToLibrary(rec) {
  const existing = db.prepare(
    'SELECT * FROM reading_library WHERE title=? AND band=?',
  ).get(rec.title, rec.band);
  if (existing) return { bookId: existing.id, existed: true };
  const id = uid('rl_');
  const sort = (db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM reading_library WHERE band=?').get(rec.band)?.s || 0) + 1;
  db.prepare(
    `INSERT INTO reading_library(id,title,author,band,mode,total,status,color,excerpt,question,chapters,sort,source,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, rec.title, rec.author, rec.band, modeForBand(rec.band),
    0, 'pending', '#2B5CA8', '', '', '[]', sort, 'recommended', nowIso(),
  );
  return { bookId: id, existed: false };
}

r.post('/reading-library/from-recommended', (req, res) => {
  const rec = db.prepare('SELECT * FROM recommended_books WHERE id=?').get(String(req.body?.recId || ''));
  if (!rec) return res.status(404).json({ error: 'recommendation_not_found' });
  const out = addRecommendedToLibrary(rec);
  if (!out.existed) {
    logEvent({ actor: 'parent', type: 'reading.recommend', payload: { bookId: out.bookId, title: rec.title, band: rec.band } });
  }
  res.json({ ok: true, ...out, needsUpload: true });
});

export default r;
