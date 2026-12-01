import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import { db, logEvent, nowIso, paths, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { GRADES, SUBJECTS, applies, editionFor } from '../subjects.js';
import { ensureBookDirs, removeBookPdf, resolvePdfPath } from '../files.js';

const r = Router();
r.use(auth, requireParent);

const PACKAGE_FORMAT = 'easy-tutor-textbook-package';
const PACKAGE_VERSION = 1;
const MAX_PACKAGE_SIZE = 300 * 1024 * 1024;
const MAX_MANIFEST_SIZE = 100 * 1024 * 1024;
const MAX_PDF_SIZE = 200 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED = 650 * 1024 * 1024;
const TERMS = ['上', '下', '全'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PACKAGE_SIZE, files: 1 },
});

function uploadPackage(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'file_too_large', message: '教材包不能超过 300 MB' });
    }
    if (err) return next(err);
    next();
  });
}

function packageError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function safeEntryName(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw || raw.includes('\0')) return '';
  const normalized = path.posix.normalize(raw);
  if (normalized.startsWith('..') || normalized.includes('/../') || normalized === '.') return '';
  return normalized;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function fileSha256(file) {
  try { return sha256(fs.readFileSync(file)); } catch { return ''; }
}

function keyOf(book) {
  return [book.grade, book.term, book.subject, book.edition].join('|');
}

function slotOf(book) {
  return [book.grade, book.subject, book.edition].join('|');
}

function normalizedPages(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const key of Object.keys(value).sort()) out[key] = String(value[key] ?? '');
  return out;
}

function normalizeBook(raw, index) {
  const grade = String(raw?.grade || '').trim();
  const term = String(raw?.term || '').trim();
  const subject = String(raw?.subject || '').trim();
  const gradeDef = GRADES.find((g) => g.key === grade);
  const subjectDef = SUBJECTS.find((s) => s.key === subject);
  if (!gradeDef) throw packageError(422, `第 ${index + 1} 本教材的年级无效`);
  if (!TERMS.includes(term)) throw packageError(422, `第 ${index + 1} 本教材的册次无效`);
  if (!subjectDef) throw packageError(422, `第 ${index + 1} 本教材的科目无效`);
  if (!applies(subjectDef, gradeDef.n)) throw packageError(422, `第 ${index + 1} 本教材的科目与年级不匹配`);
  const edition = editionFor(subject, String(raw?.edition || '人教版').trim().slice(0, 20) || '人教版');

  const toc = Array.isArray(raw?.toc) ? raw.toc.map((unit) => ({
    u: String(unit?.u || '').trim() || '未命名单元',
    ls: (Array.isArray(unit?.ls) ? unit.ls : []).map((lesson) => ({
      no: String(lesson?.no || '').trim(),
      t: String(lesson?.t || '').trim(),
      p: String(lesson?.p || '').trim(),
    })).filter((lesson) => lesson.t || lesson.no),
  })).filter((unit) => unit.ls.length) : [];
  const totalLessons = toc.reduce((sum, unit) => sum + unit.ls.length, 0);
  if (!totalLessons) throw packageError(422, `第 ${index + 1} 本教材没有有效目录`);

  const pdfEntry = raw?.pdf ? safeEntryName(raw.pdf) : '';
  if (pdfEntry && !pdfEntry.startsWith('files/')) {
    throw packageError(422, `第 ${index + 1} 本教材的 PDF 路径不在 files/ 目录下`);
  }

  return {
    grade,
    term,
    subject,
    edition,
    title: String(raw?.title || `${grade}${term}册 · ${subject}`).trim().slice(0, 120),
    version: String(raw?.version || edition).trim().slice(0, 40),
    totalLessons,
    toc,
    pages: normalizedPages(raw?.pages),
    sourceUrl: String(raw?.sourceUrl || '').slice(0, 2000),
    pdfUrl: String(raw?.pdfUrl || '').slice(0, 2000),
    pdfEntry,
    pdfSha256: '',
    pdfSize: 0,
  };
}

function loadPackage(buffer) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw packageError(422, '文件不是有效的 ZIP 教材包');
  }
  const entries = zip.getEntries();
  if (!entries.length) throw packageError(422, '教材包是空的');
  if (entries.length > 2000) throw packageError(422, '教材包内文件数量过多');

  let totalSize = 0;
  for (const entry of entries) {
    totalSize += Number(entry.header?.size) || 0;
    if (totalSize > MAX_TOTAL_UNCOMPRESSED) {
      throw packageError(413, '教材包解压后的体积过大');
    }
  }

  const manifestEntry = zip.getEntry('manifest.json');
  if (!manifestEntry || manifestEntry.isDirectory) throw packageError(422, '教材包缺少 manifest.json');
  if ((Number(manifestEntry.header?.size) || 0) > MAX_MANIFEST_SIZE) {
    throw packageError(413, '教材包清单过大');
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  } catch {
    throw packageError(422, 'manifest.json 不是有效的 JSON');
  }
  if (manifest?.format !== PACKAGE_FORMAT) throw packageError(422, '不是 EasyTutor 教材包');
  if (Number(manifest?.version) !== PACKAGE_VERSION) throw packageError(422, '教材包版本不受支持');
  const rawBooks = Array.isArray(manifest?.textbooks) ? manifest.textbooks : [];
  if (!rawBooks.length) throw packageError(422, '教材包里没有教材');
  if (rawBooks.length > 1000) throw packageError(422, '教材包内教材数量过多');

  const books = [];
  const keys = new Set();
  for (let i = 0; i < rawBooks.length; i += 1) {
    const book = normalizeBook(rawBooks[i], i);
    const key = keyOf(book);
    if (keys.has(key)) throw packageError(422, `教材包内存在重复教材：${book.title}`);
    keys.add(key);

    if (book.pdfEntry) {
      const entry = zip.getEntry(book.pdfEntry);
      if (!entry || entry.isDirectory) throw packageError(422, `教材「${book.title}」的 PDF 文件缺失`);
      if ((Number(entry.header?.size) || 0) > MAX_PDF_SIZE) {
        throw packageError(413, `教材「${book.title}」的 PDF 超过 200 MB`);
      }
      let data;
      try { data = entry.getData(); } catch { throw packageError(422, `无法读取教材「${book.title}」的 PDF`); }
      book.pdfSha256 = sha256(data);
      book.pdfSize = data.length;
    }
    books.push(book);
  }

  const termGroups = new Map();
  for (const book of books) {
    const slot = slotOf(book);
    if (!termGroups.has(slot)) termGroups.set(slot, new Set());
    termGroups.get(slot).add(book.term);
  }
  for (const terms of termGroups.values()) {
    if (terms.has('全') && (terms.has('上') || terms.has('下'))) {
      throw packageError(422, '教材包内同一科目同时包含全一册和上/下册，无法导入');
    }
  }

  return { zip, manifest, books };
}

function currentMeta(row) {
  return {
    id: row.id,
    title: row.title,
    grade: row.grade,
    term: row.term,
    subject: row.subject,
    edition: row.edition,
    version: row.version,
    totalLessons: Number(row.total_lessons) || 0,
    hasPdf: Boolean(resolvePdfPath(row.pdf_path)),
  };
}

function bookMeta(book) {
  return {
    title: book.title,
    grade: book.grade,
    term: book.term,
    subject: book.subject,
    edition: book.edition,
    version: book.version,
    totalLessons: book.totalLessons,
    hasPdf: Boolean(book.pdfEntry),
    pdfSize: book.pdfSize,
  };
}

function changeLabels(current, book, pdfHashes) {
  const changes = [];
  if (String(current.title || '') !== book.title) changes.push('教材名称');
  if (String(current.version || '') !== book.version) changes.push('版本说明');
  let currentToc = [];
  try { currentToc = JSON.parse(current.toc || '[]'); } catch { currentToc = []; }
  if (JSON.stringify(currentToc) !== JSON.stringify(book.toc)) changes.push('目录与课时');
  let currentPages = {};
  try { currentPages = JSON.parse(current.pages || '{}'); } catch { currentPages = {}; }
  if (JSON.stringify(normalizedPages(currentPages)) !== JSON.stringify(book.pages)) changes.push('页面文本');
  if ((current.source_url || '') !== book.sourceUrl || (current.pdf_url || '') !== book.pdfUrl) changes.push('来源链接');
  const currentPdf = resolvePdfPath(current.pdf_path);
  let currentHash = pdfHashes.get(current.id);
  if (currentHash === undefined) {
    currentHash = currentPdf ? fileSha256(currentPdf) : '';
    pdfHashes.set(current.id, currentHash);
  }
  if (book.pdfEntry) {
    if (!currentPdf || currentHash !== book.pdfSha256) changes.push('原始 PDF');
  } else if (currentPdf) {
    changes.push('原始 PDF（包内没有）');
  }
  return changes;
}

function buildDiff(loaded) {
  const currentRows = db.prepare('SELECT * FROM textbooks WHERE archived=0 ORDER BY grade, subject, term').all();
  const currentByKey = new Map(currentRows.map((row) => [keyOf(row), row]));
  const currentBySlot = new Map();
  for (const row of currentRows) {
    const slot = slotOf(row);
    if (!currentBySlot.has(slot)) currentBySlot.set(slot, []);
    currentBySlot.get(slot).push(row);
  }
  const pdfHashes = new Map();
  const items = { new: [], update: [], same: [], conflict: [] };
  const conflictIds = new Set();
  const packageKeys = new Set(loaded.books.map(keyOf));

  for (const book of loaded.books) {
    const key = keyOf(book);
    const current = currentByKey.get(key);
    const base = { key, book: bookMeta(book) };
    if (current) {
      const changes = changeLabels(current, book, pdfHashes);
      const item = { ...base, current: currentMeta(current), changes };
      if (changes.length) items.update.push(item);
      else items.same.push(item);
      continue;
    }

    const siblings = currentBySlot.get(slotOf(book)) || [];
    const conflicts = book.term === '全'
      ? siblings.filter((row) => row.term === '上' || row.term === '下')
      : siblings.filter((row) => row.term === '全');
    if (conflicts.length) {
      for (const row of conflicts) conflictIds.add(row.id);
      items.conflict.push({
        ...base,
        current: conflicts.map(currentMeta),
        conflictReason: `与当前${conflicts.map((row) => `${row.term}册`).join('、')}冲突`,
      });
    } else {
      items.new.push(base);
    }
  }

  const scope = String(loaded.manifest.scope || 'all');
  const scopedCurrent = scope === 'all'
    ? currentRows
    : currentRows.filter((row) => row.edition === editionFor(row.subject, scope));
  const currentOnly = scopedCurrent
    .filter((row) => !packageKeys.has(keyOf(row)) && !conflictIds.has(row.id))
    .map(currentMeta);

  return {
    items,
    currentOnly,
    summary: {
      total: loaded.books.length,
      new: items.new.length,
      update: items.update.length,
      same: items.same.length,
      conflict: items.conflict.length,
      currentOnly: currentOnly.length,
    },
  };
}

function syncLessons(bookId, toc) {
  const existing = db.prepare('SELECT id, seq FROM lessons WHERE textbook_id=?').all(bookId);
  const bySeq = new Map(existing.map((row) => [Number(row.seq), row.id]));
  let seq = 0;
  for (const unit of toc) {
    for (const lesson of unit.ls) {
      seq += 1;
      const [from, to] = String(lesson.p || '').split('-');
      const pageFrom = from || '';
      const pageTo = to || from || '';
      const existingId = bySeq.get(seq);
      if (existingId) {
        db.prepare(
          'UPDATE lessons SET unit=?, no=?, title=?, page_from=?, page_to=? WHERE id=?',
        ).run(unit.u, lesson.no, lesson.t, pageFrom, pageTo, existingId);
      } else {
        db.prepare(
          'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
        ).run(`${bookId}-${seq}`, bookId, unit.u, lesson.no, lesson.t, pageFrom, pageTo, seq);
      }
    }
  }
  db.prepare('DELETE FROM lessons WHERE textbook_id=? AND seq>?').run(bookId, seq);
}

function packagePath(packageId) {
  if (!/^pkg_[a-f0-9]{16}$/.test(String(packageId || ''))) return '';
  return path.join(paths.IMPORTS_DIR, `${packageId}.zip`);
}

/* ---------- 导出教材包 ---------- */
r.get('/imports/textbooks/export', (req, res) => {
  try {
    const scope = String(req.query.edition || 'all');
    const all = db.prepare('SELECT * FROM textbooks WHERE archived=0 ORDER BY grade, subject, term').all();
    const rows = scope === 'all'
      ? all
      : all.filter((row) => row.edition === editionFor(row.subject, scope));
    if (!rows.length) return res.status(404).json({ error: 'empty_library', message: '当前范围内没有可导出的教材' });

    const zip = new AdmZip();
    const manifest = {
      format: PACKAGE_FORMAT,
      version: PACKAGE_VERSION,
      app: 'EasyTutor',
      exportedAt: nowIso(),
      scope,
      count: rows.length,
      textbooks: [],
    };
    for (const row of rows) {
      const pdfPath = resolvePdfPath(row.pdf_path);
      const pdfEntry = pdfPath ? `files/${row.id}.pdf` : '';
      if (pdfPath) zip.addFile(pdfEntry, fs.readFileSync(pdfPath));
      manifest.textbooks.push({
        id: row.id,
        grade: row.grade,
        term: row.term,
        subject: row.subject,
        edition: row.edition,
        title: row.title,
        version: row.version,
        totalLessons: Number(row.total_lessons) || 0,
        toc: JSON.parse(row.toc || '[]'),
        pages: JSON.parse(row.pages || '{}'),
        source: row.source,
        sourceUrl: row.source_url || '',
        pdfUrl: row.pdf_url || '',
        importedAt: row.imported_at,
        pdf: pdfEntry,
      });
    }
    zip.addFile('README.txt', Buffer.from(
      'EasyTutor 教材包\n\n导入方式：管理后台 → 教材管理 → 批量导入，选择本 ZIP 文件。\n导入前系统会显示与当前课本库的差异，并让你选择增量导入或全量覆盖。\n',
      'utf8',
    ));
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    const buffer = zip.toBuffer();
    const stamp = new Date().toISOString().slice(0, 10);
    const label = scope === 'all' ? 'all' : scope;
    const filename = `easy-tutor-textbooks-${label}-${stamp}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="textbooks-${stamp}.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (e) {
    console.error('[textbook export]', e);
    res.status(500).json({ error: 'export_failed', message: '导出教材包失败' });
  }
});

/* ---------- 检查教材包:只比对,不写业务数据 ---------- */
r.post('/imports/textbooks/inspect', uploadPackage, (req, res) => {
  if (!req.file?.buffer) return res.status(400).json({ error: 'file_required', message: '请选择教材包' });
  let loaded;
  try {
    loaded = loadPackage(req.file.buffer);
  } catch (e) {
    return res.status(e.status || 422).json({ error: 'package_invalid', message: e.message });
  }
  const diff = buildDiff(loaded);
  const packageId = `pkg_${crypto.randomBytes(8).toString('hex')}`;
  fs.mkdirSync(paths.IMPORTS_DIR, { recursive: true });
  const target = path.join(paths.IMPORTS_DIR, `${packageId}.zip`);
  fs.writeFileSync(target, req.file.buffer);
  // 清理超过 24 小时的旧导入临时文件
  const cutoff = Date.now() - 86400000;
  try {
    for (const name of fs.readdirSync(paths.IMPORTS_DIR)) {
      const file = path.join(paths.IMPORTS_DIR, name);
      try { if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }

  res.json({
    packageId,
    filename: req.file.originalname || 'textbooks.zip',
    exportedAt: loaded.manifest.exportedAt || '',
    scope: loaded.manifest.scope || '',
    summary: diff.summary,
    items: diff.items,
    currentOnly: diff.currentOnly,
  });
});

/* ---------- 确认导入 ---------- */
r.post('/imports/textbooks/commit', (req, res) => {
  const packageId = String(req.body?.packageId || '');
  const file = packagePath(packageId);
  if (!file || !fs.existsSync(file)) {
    return res.status(404).json({ error: 'package_not_found', message: '教材包已过期，请重新选择文件检查差异' });
  }
  const mode = req.body?.mode === 'overwrite' ? 'overwrite' : 'merge';
  const removeMissing = mode === 'overwrite' && req.body?.removeMissing === true;

  let loaded;
  let diff;
  try {
    loaded = loadPackage(fs.readFileSync(file));
    diff = buildDiff(loaded);
  } catch (e) {
    return res.status(e.status || 422).json({ error: 'package_invalid', message: e.message });
  }

  const applyItems = [];
  const skipped = [];
  for (const item of diff.items.new) applyItems.push({ ...item, action: 'create' });
  if (mode === 'overwrite') {
    for (const item of diff.items.update) applyItems.push({ ...item, action: 'update' });
    for (const item of diff.items.conflict) applyItems.push({ ...item, action: 'conflict' });
  } else {
    for (const item of diff.items.update) skipped.push(item);
    for (const item of diff.items.conflict) skipped.push(item);
  }

  const deleteRows = [];
  const deleteIds = new Set();
  if (mode === 'overwrite') {
    for (const item of diff.items.conflict) {
      for (const current of item.current || []) {
        if (!deleteIds.has(current.id)) {
          deleteIds.add(current.id);
          deleteRows.push(current);
        }
      }
    }
    if (removeMissing) {
      for (const current of diff.currentOnly) {
        if (!deleteIds.has(current.id)) {
          deleteIds.add(current.id);
          deleteRows.push(current);
        }
      }
    }
  }

  if (!applyItems.length && !deleteRows.length) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return res.json({
      ok: true, mode, created: 0, updated: 0, resolved: 0, deleted: 0,
      skipped: skipped.length, unchanged: diff.items.same.length, warnings: [],
    });
  }

  ensureBookDirs();
  const staging = [];
  const operations = applyItems.map((item) => {
    const currentRow = diff.items.update.concat(diff.items.conflict)
      .find((candidate) => candidate.key === item.key)?.current;
    const currentSingle = item.action === 'update' ? currentRow : null;
    const bookId = currentSingle?.id || uid('tb_');
    return { item, bookId, currentSingle };
  });

  try {
    for (const operation of operations) {
      const { item, bookId } = operation;
      if (!item.book.hasPdf) continue;
      const entry = loaded.zip.getEntry(loaded.books.find((book) => keyOf(book) === item.key)?.pdfEntry || '');
      if (!entry) throw packageError(422, `无法读取教材「${item.book.title}」的 PDF`);
      const tempPath = path.join(paths.IMPORTS_DIR, `${packageId}-${bookId}.pdf`);
      fs.writeFileSync(tempPath, entry.getData());
      staging.push({ tempPath, targetPath: path.join(paths.BOOKS_DIR, `${bookId}.pdf`) });
    }
  } catch (e) {
    for (const staged of staging) { try { fs.unlinkSync(staged.tempPath); } catch { /* ignore */ } }
    return res.status(e.status || 500).json({ error: 'commit_failed', message: e.message || '准备教材文件失败' });
  }

  const removedPdfs = [];
  let created = 0;
  let updated = 0;
  let resolved = 0;

  try {
    db.exec('BEGIN');
    for (const current of deleteRows) {
      const row = db.prepare('SELECT * FROM textbooks WHERE id=?').get(current.id);
      if (row) removedPdfs.push(row.pdf_path);
      db.prepare('DELETE FROM textbooks WHERE id=?').run(current.id);
    }

    for (const operation of operations) {
      const { item, bookId, currentSingle } = operation;
      const book = loaded.books.find((candidate) => keyOf(candidate) === item.key);
      if (!book) throw new Error('教材数据不一致');
      const pdfPath = book.pdfEntry ? `books/${bookId}.pdf` : '';
      const importedAt = nowIso();
      if (item.action === 'update' && currentSingle) {
        const before = db.prepare('SELECT pdf_path FROM textbooks WHERE id=?').get(bookId);
        db.prepare(
          `UPDATE textbooks SET grade=?, term=?, subject=?, edition=?, title=?, version=?,
             total_lessons=?, toc=?, pages=?, source=?, source_url=?, pdf_url=?, pdf_path=?,
             status='ready', imported_at=? WHERE id=?`,
        ).run(
          book.grade, book.term, book.subject, book.edition, book.title, book.version,
          book.totalLessons, JSON.stringify(book.toc), JSON.stringify(book.pages), 'package',
          book.sourceUrl, book.pdfUrl, pdfPath, importedAt, bookId,
        );
        if (before?.pdf_path && !pdfPath) removedPdfs.push(before.pdf_path);
        updated += 1;
      } else {
        db.prepare(
          `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,
             source,source_url,pdf_url,pdf_path,status,imported_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ready', ?)`,
        ).run(
          bookId, book.grade, book.term, book.subject, book.edition, book.title, book.version,
          book.totalLessons, JSON.stringify(book.toc), JSON.stringify(book.pages), 'package',
          book.sourceUrl, book.pdfUrl, pdfPath, importedAt,
        );
        if (item.action === 'conflict') resolved += 1;
        else created += 1;
      }
      syncLessons(bookId, book.toc);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    for (const staged of staging) { try { fs.unlinkSync(staged.tempPath); } catch { /* ignore */ } }
    console.error('[textbook package commit]', e);
    return res.status(500).json({ error: 'commit_failed', message: '导入教材包失败，已回滚数据库' });
  }

  const warnings = [];
  for (const staged of staging) {
    try {
      ensureBookDirs();
      try { fs.renameSync(staged.tempPath, staged.targetPath); }
      catch { fs.copyFileSync(staged.tempPath, staged.targetPath); fs.unlinkSync(staged.tempPath); }
    } catch (e) {
      warnings.push(`教材文件写入失败：${path.basename(staged.targetPath)}`);
      console.warn('[textbook package] PDF 落盘失败:', e.message);
    }
  }
  for (const stored of removedPdfs) removeBookPdf(stored);
  try { fs.unlinkSync(file); } catch { /* ignore */ }

  const deleted = deleteRows.length;
  logEvent({
    actor: 'parent',
    type: 'textbook.package.import',
    payload: {
      packageId, mode, removeMissing, created, updated, resolved, deleted,
      skipped: skipped.length, unchanged: diff.items.same.length,
    },
  });
  res.json({
    ok: true,
    mode,
    created,
    updated,
    resolved,
    deleted,
    skipped: skipped.length,
    unchanged: diff.items.same.length,
    warnings,
  });
});

export default r;
