import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import AdmZip from 'adm-zip';
import { db, logEvent, nowIso, paths, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { READING_BANDS } from '../subjects.js';
import { ensureBookDirs, removeReadingFile, resolveReadingPath } from '../files.js';
import {
  entryBuffer, fileSha256, packageError, packagePath, readZipPackage, safeEntryName, savePackage,
  sendZip, sha256, zipUpload,
} from '../packageKit.js';

const r = Router();
r.use(auth, requireParent);

const FORMAT = 'easy-tutor-reading-package';

function naturalKey(book) {
  return `${book.band}|${book.title}`;
}

function fileExt(value) {
  const m = String(value || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1].slice(0, 10) : '';
}

function safeExt(value) {
  const m = String(value || '').toLowerCase().match(/^[a-z0-9]{1,10}$/);
  return m ? m[0] : '';
}

function normalizeChapters(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 2000).map((chapter) => ({
    title: String(chapter?.title || '').trim(),
    text: String(chapter?.text || ''),
  })).filter((chapter) => chapter.title || chapter.text);
}

function normalizeBook(raw, index) {
  const title = String(raw?.title || '').trim().slice(0, 200);
  if (!title) throw packageError(422, `第 ${index + 1} 本课外书缺少书名`);
  const band = String(raw?.band || '').trim();
  if (!READING_BANDS.includes(band)) throw packageError(422, `第 ${index + 1} 本课外书的学段无效`);
  const chapters = normalizeChapters(raw?.chapters);
  const file = raw?.file ? String(raw.file) : '';
  const fileEntry = file ? safeEntryName(file) : '';
  if (fileEntry && !fileEntry.startsWith('files/')) {
    throw packageError(422, `课外书「${title}」的原文件路径不在 files/ 目录下`);
  }
  const fileName = String(raw?.fileName || path.posix.basename(fileEntry || '')).slice(0, 200);
  const fileType = safeExt(raw?.fileType) || safeExt(fileExt(fileEntry)) || '';
  return {
    id: String(raw?.id || '').slice(0, 80),
    title,
    author: String(raw?.author || '').trim().slice(0, 200),
    band,
    mode: String(raw?.mode || '讨论模式').trim().slice(0, 40),
    total: Math.max(0, Number(raw?.total) || chapters.length),
    status: raw?.status === 'ready' ? 'ready' : 'pending',
    color: /^#[0-9a-fA-F]{6}$/.test(String(raw?.color || '')) ? String(raw.color) : '#2B5CA8',
    excerpt: String(raw?.excerpt || '').slice(0, 500),
    question: String(raw?.question || '').slice(0, 1000),
    chapters,
    fileEntry,
    fileType,
    fileName,
    fileSha256: '',
    fileSize: 0,
  };
}

function currentMeta(row) {
  let chapterCount = 0;
  try { chapterCount = JSON.parse(row.chapters || '[]').length; } catch { chapterCount = 0; }
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    band: row.band,
    mode: row.mode,
    total: Number(row.total) || chapterCount,
    status: row.status,
    chapterCount,
    hasFile: Boolean(resolveReadingPath(row.file_path)),
    fileType: row.file_type || '',
  };
}

function bookMeta(book) {
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    band: book.band,
    mode: book.mode,
    total: book.total,
    status: book.status,
    chapterCount: book.chapters.length,
    hasFile: Boolean(book.fileEntry),
    fileType: book.fileType,
  };
}

function changeLabels(current, book, fileHashes) {
  const changes = [];
  if (current.title !== book.title) changes.push('书名');
  if ((current.author || '') !== book.author) changes.push('作者');
  if (current.band !== book.band) changes.push('学段');
  if (current.mode !== book.mode) changes.push('讲法');
  if (current.status !== book.status) changes.push('状态');
  if ((current.excerpt || '') !== book.excerpt) changes.push('简介');
  if ((current.question || '') !== book.question) changes.push('阅读提示');
  let currentChapters = [];
  try { currentChapters = JSON.parse(current.chapters || '[]'); } catch { currentChapters = []; }
  if (JSON.stringify(normalizeChapters(currentChapters)) !== JSON.stringify(book.chapters)) changes.push('章节内容');
  const currentFile = resolveReadingPath(current.file_path);
  let currentHash = fileHashes.get(current.id);
  if (currentHash === undefined) {
    currentHash = currentFile ? fileSha256(currentFile) : '';
    fileHashes.set(current.id, currentHash);
  }
  if (book.fileEntry) {
    if (!currentFile || currentHash !== book.fileSha256) changes.push('原文件');
  } else if (currentFile) {
    changes.push('原文件（包内没有）');
  }
  return changes;
}

function loadPackage(buffer) {
  const { zip, manifest } = readZipPackage(buffer, { format: FORMAT, label: '课外书' });
  const rawBooks = Array.isArray(manifest?.books) ? manifest.books : [];
  if (!rawBooks.length) throw packageError(422, '内容包里没有课外书');
  if (rawBooks.length > 1000) throw packageError(422, '内容包内课外书数量过多');
  const books = [];
  const ids = new Set();
  const naturals = new Set();
  for (let i = 0; i < rawBooks.length; i += 1) {
    const book = normalizeBook(rawBooks[i], i);
    if (book.id && ids.has(book.id)) throw packageError(422, `内容包内存在重复 ID：${book.title}`);
    if (book.id) ids.add(book.id);
    const natural = naturalKey(book);
    if (naturals.has(natural)) throw packageError(422, `内容包内存在同学段同名课外书：${book.title}`);
    naturals.add(natural);
    if (book.fileEntry) {
      const data = entryBuffer(zip, book.fileEntry, `课外书「${book.title}」`);
      book.fileSha256 = sha256(data);
      book.fileSize = data.length;
    }
    books.push(book);
  }
  return { zip, manifest, books };
}

function buildDiff(loaded) {
  const currentRows = db.prepare('SELECT * FROM reading_library ORDER BY band, sort, title').all();
  const byId = new Map(currentRows.map((row) => [row.id, row]));
  const byNatural = new Map(currentRows.map((row) => [naturalKey(row), row]));
  const fileHashes = new Map();
  const items = { new: [], update: [], same: [], conflict: [] };
  const matchedIds = new Set();

  for (const book of loaded.books) {
    const base = { key: book.id || naturalKey(book), book: bookMeta(book) };
    const idMatch = book.id ? byId.get(book.id) : null;
    const naturalMatch = byNatural.get(naturalKey(book));
    if (idMatch && naturalMatch && idMatch.id !== naturalMatch.id) {
      matchedIds.add(idMatch.id);
      matchedIds.add(naturalMatch.id);
      items.conflict.push({
        ...base,
        current: [currentMeta(idMatch), currentMeta(naturalMatch)],
        conflictReason: '同一 ID 与同学段同名书籍指向两条不同记录',
      });
      continue;
    }
    const current = idMatch || naturalMatch;
    if (current) {
      matchedIds.add(current.id);
      const changes = changeLabels(current, book, fileHashes);
      const item = { ...base, key: current.id, current: currentMeta(current), changes };
      if (changes.length) items.update.push(item);
      else items.same.push(item);
    } else {
      items.new.push(base);
    }
  }

  const scope = String(loaded.manifest.scope || 'all');
  const scoped = scope === 'all' ? currentRows : currentRows.filter((row) => row.band === scope);
  const currentOnly = scoped
    .filter((row) => !matchedIds.has(row.id))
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

function nextSort(band) {
  return Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM reading_library WHERE band=?').get(band)?.s || 0) + 1;
}

function writeBookRow(bookId, book, existing, filePath) {
  if (existing) {
    db.prepare(
      `UPDATE reading_library SET title=?, author=?, band=?, mode=?, total=?, status=?, color=?,
         excerpt=?, question=?, chapters=?, source='package', file_path=?, file_type=?, file_name=?, sort=?
       WHERE id=?`,
    ).run(
      book.title, book.author, book.band, book.mode, book.total, book.status, book.color,
      book.excerpt, book.question, JSON.stringify(book.chapters), filePath,
      book.fileType, book.fileName, existing.sort, bookId,
    );
  } else {
    db.prepare(
      `INSERT INTO reading_library(id,title,author,band,mode,total,status,color,excerpt,question,
         chapters,sort,source,file_path,file_type,file_name,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'package', ?,?,?,?)`,
    ).run(
      bookId, book.title, book.author, book.band, book.mode, book.total, book.status, book.color,
      book.excerpt, book.question, JSON.stringify(book.chapters), nextSort(book.band),
      filePath, book.fileType, book.fileName, nowIso(),
    );
  }
}

/* ---------- 导出 ---------- */
r.get('/imports/reading/export', (req, res) => {
  try {
    const scope = String(req.query.band || 'all');
    const all = db.prepare('SELECT * FROM reading_library ORDER BY band, sort, title').all();
    const rows = scope === 'all' ? all : all.filter((row) => row.band === scope);
    if (!rows.length) return res.status(404).json({ error: 'empty_library', message: '当前范围内没有可导出的课外书' });

    const zip = new AdmZip();
    const manifest = {
      format: FORMAT, version: 1, app: 'EasyTutor', exportedAt: nowIso(),
      scope, count: rows.length, books: [],
    };
    for (const row of rows) {
      const filePath = resolveReadingPath(row.file_path);
      const ext = safeExt(row.file_type) || safeExt(fileExt(row.file_path)) || 'bin';
      const fileEntry = filePath ? `files/${row.id}.${ext}` : '';
      if (filePath) zip.addFile(fileEntry, fs.readFileSync(filePath));
      manifest.books.push({
        id: row.id, title: row.title, author: row.author, band: row.band, mode: row.mode,
        total: Number(row.total) || 0, status: row.status, color: row.color,
        excerpt: row.excerpt, question: row.question,
        chapters: JSON.parse(row.chapters || '[]'), source: row.source, createdAt: row.created_at,
        file: fileEntry, fileType: row.file_type || '', fileName: row.file_name || '',
      });
    }
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    const stamp = new Date().toISOString().slice(0, 10);
    sendZip(res, zip, `easy-tutor-reading-${scope === 'all' ? 'all' : scope}-${stamp}.zip`);
  } catch (e) {
    console.error('[reading export]', e);
    res.status(500).json({ error: 'export_failed', message: '导出课外书包失败' });
  }
});

/* ---------- 检查差异 ---------- */
r.post('/imports/reading/inspect', zipUpload, (req, res) => {
  if (!req.file?.buffer) return res.status(400).json({ error: 'file_required', message: '请选择课外书内容包' });
  let loaded;
  try { loaded = loadPackage(req.file.buffer); }
  catch (e) { return res.status(e.status || 422).json({ error: 'package_invalid', message: e.message }); }
  const diff = buildDiff(loaded);
  const packageId = savePackage(req.file.buffer);
  res.json({
    packageId,
    filename: req.file.originalname || 'reading.zip',
    exportedAt: loaded.manifest.exportedAt || '',
    scope: loaded.manifest.scope || '',
    summary: diff.summary,
    items: diff.items,
    currentOnly: diff.currentOnly,
  });
});

/* ---------- 确认导入 ---------- */
r.post('/imports/reading/commit', (req, res) => {
  const file = packagePath(req.body?.packageId);
  if (!file || !fs.existsSync(file)) {
    return res.status(404).json({ error: 'package_not_found', message: '内容包已过期，请重新选择文件检查差异' });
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

  const apply = [];
  for (const item of diff.items.new) apply.push({ ...item, action: 'create' });
  if (mode === 'overwrite') {
    for (const item of diff.items.update) apply.push({ ...item, action: 'update' });
    for (const item of diff.items.conflict) apply.push({ ...item, action: 'conflict' });
  }
  const deleteRows = [];
  const deleteIds = new Set();
  if (mode === 'overwrite') {
    for (const item of diff.items.conflict) {
      for (const current of item.current || []) {
        if (!deleteIds.has(current.id)) { deleteIds.add(current.id); deleteRows.push(current); }
      }
    }
    if (removeMissing) {
      for (const current of diff.currentOnly) {
        if (!deleteIds.has(current.id)) { deleteIds.add(current.id); deleteRows.push(current); }
      }
    }
  }
  const skipped = mode === 'merge' ? diff.items.update.length + diff.items.conflict.length : 0;

  if (!apply.length && !deleteRows.length) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return res.json({ ok: true, mode, created: 0, updated: 0, resolved: 0, deleted: 0, skipped, unchanged: diff.items.same.length, warnings: [] });
  }

  ensureBookDirs();
  const operations = apply.map((item) => {
    const current = item.action === 'update' ? item.current : null;
    return { item, bookId: current?.id || uid('rl_'), current };
  });
  const staging = [];
  try {
    for (const operation of operations) {
      const book = loaded.books.find((candidate) => (candidate.id || naturalKey(candidate)) === operation.item.key
        || (operation.current && naturalKey(candidate) === naturalKey(operation.current)));
      if (!book || !book.fileEntry) continue;
      const data = entryBuffer(loaded.zip, book.fileEntry, `课外书「${book.title}」`);
      const ext = book.fileType || fileExt(book.fileEntry) || 'bin';
      const tempPath = path.join(paths.IMPORTS_DIR, `${req.body.packageId}-${operation.bookId}.${ext}`);
      fs.writeFileSync(tempPath, data);
      staging.push({
        tempPath,
        targetPath: path.join(paths.READING_DIR, `${operation.bookId}.${ext}`),
        bookId: operation.bookId,
        ext,
        fileName: book.fileName,
      });
    }
  } catch (e) {
    for (const staged of staging) { try { fs.unlinkSync(staged.tempPath); } catch { /* ignore */ } }
    return res.status(e.status || 500).json({ error: 'commit_failed', message: e.message || '准备原文件失败' });
  }

  const removedFiles = [];
  let created = 0;
  let updated = 0;
  let resolved = 0;
  try {
    db.exec('BEGIN');
    for (const current of deleteRows) {
      const row = db.prepare('SELECT * FROM reading_library WHERE id=?').get(current.id);
      if (row) removedFiles.push(row.file_path);
      db.prepare('DELETE FROM reading_library WHERE id=?').run(current.id);
    }
    for (const operation of operations) {
      const { item, bookId, current } = operation;
      const book = loaded.books.find((candidate) => (candidate.id || naturalKey(candidate)) === item.key
        || (current && naturalKey(candidate) === naturalKey(current)));
      if (!book) throw new Error('课外书数据不一致');
      const staged = staging.find((s) => s.bookId === bookId);
      const filePath = staged ? `reading/${bookId}.${staged.ext}` : '';
      const existing = current ? db.prepare('SELECT * FROM reading_library WHERE id=?').get(bookId) : null;
      if (existing?.file_path && existing.file_path !== filePath) removedFiles.push(existing.file_path);
      writeBookRow(bookId, book, existing, filePath);
      if (item.action === 'update') updated += 1;
      else if (item.action === 'conflict') resolved += 1;
      else created += 1;
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    for (const staged of staging) { try { fs.unlinkSync(staged.tempPath); } catch { /* ignore */ } }
    console.error('[reading package commit]', e);
    return res.status(500).json({ error: 'commit_failed', message: '导入课外书失败，已回滚数据库' });
  }

  const warnings = [];
  for (const staged of staging) {
    try {
      ensureBookDirs();
      try { fs.renameSync(staged.tempPath, staged.targetPath); }
      catch { fs.copyFileSync(staged.tempPath, staged.targetPath); fs.unlinkSync(staged.tempPath); }
    } catch (e) {
      warnings.push(`原文件写入失败：${path.basename(staged.targetPath)}`);
      console.warn('[reading package] 原文件落盘失败:', e.message);
    }
  }
  for (const stored of removedFiles) removeReadingFile(stored);
  try { fs.unlinkSync(file); } catch { /* ignore */ }

  logEvent({
    actor: 'parent', type: 'reading.package.import',
    payload: { mode, removeMissing, created, updated, resolved, deleted: deleteRows.length, skipped, unchanged: diff.items.same.length },
  });
  res.json({
    ok: true, mode, created, updated, resolved, deleted: deleteRows.length,
    skipped, unchanged: diff.items.same.length, warnings,
  });
});

export default r;
