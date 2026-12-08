import fs from 'node:fs';
import path from 'node:path';
import { paths } from './db.js';

const PDF_HEAD = Buffer.from('%PDF-');
export const EBOOK_EXTS = new Set(['epub', 'mobi', 'azw3', 'azw']);
export const READER_EXTS = new Set([
  'pdf', 'txt', 'md', 'markdown', 'text', 'log', 'csv',
  'epub', 'mobi', 'azw3', 'azw', 'docx', 'doc',
  'html', 'htm', 'xhtml', 'fb2',
]);

export function extOf(filename = '') {
  const m = String(filename).toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

/** 识别电子书/文档类型;文件名优先,缺失时看文件头 */
export function detectFileType(filename, buffer) {
  const byName = extOf(filename);
  if (READER_EXTS.has(byName)) return byName;
  if (isPdfBuffer(buffer)) return 'pdf';
  if (Buffer.isBuffer(buffer) && buffer.length > 68) {
    const sig = buffer.subarray(60, 68).toString('latin1');
    if (sig.includes('BOOKMOBI')) return 'mobi';
  }
  if (Buffer.isBuffer(buffer) && buffer.length >= 4
    && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return 'epub';
  }
  if (Buffer.isBuffer(buffer)) {
    const head = buffer.subarray(0, 200).toString('utf8').trim().toLowerCase();
    if (head.startsWith('<?xml') && head.includes('fictionbook')) return 'fb2';
  }
  return 'txt';
}

export function isPdfBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 5 && buf.subarray(0, 5).equals(PDF_HEAD);
}

export function ensureBookDirs() {
  fs.mkdirSync(paths.BOOKS_DIR, { recursive: true });
  fs.mkdirSync(paths.READING_DIR, { recursive: true });
  fs.mkdirSync(paths.IMPORTS_DIR, { recursive: true });
  fs.mkdirSync(paths.RESEARCH_DIR, { recursive: true });
  fs.mkdirSync(paths.MEDIA_DIR, { recursive: true });
  fs.mkdirSync(paths.KB_DIR, { recursive: true });
  fs.mkdirSync(paths.MISTAKES_DIR, { recursive: true });
}

export function saveImportPdf(jobId, buffer) {
  ensureBookDirs();
  const p = path.join(paths.IMPORTS_DIR, `${jobId}.pdf`);
  fs.writeFileSync(p, buffer);
  return p;
}

export function saveBookPdf(bookId, buffer) {
  ensureBookDirs();
  const p = path.join(paths.BOOKS_DIR, `${bookId}.pdf`);
  fs.writeFileSync(p, buffer);
  return `books/${bookId}.pdf`;
}

/** 把预览阶段的临时 PDF 转成正式教材文件,返回存库的相对路径 */
export function promoteImportPdf(tempPath, bookId) {
  ensureBookDirs();
  const target = path.join(paths.BOOKS_DIR, `${bookId}.pdf`);
  try {
    fs.renameSync(tempPath, target);
  } catch {
    fs.copyFileSync(tempPath, target);
    try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
  }
  return `books/${bookId}.pdf`;
}

/** DB 里存相对路径(books/xxx.pdf);兼容可能写入过的绝对路径 */
export function resolvePdfPath(stored) {
  if (!stored) return '';
  const p = path.isAbsolute(stored) ? stored : path.join(paths.DATA_DIR, stored);
  return fs.existsSync(p) ? p : '';
}

export function removeBookPdf(stored) {
  const p = resolvePdfPath(stored);
  if (!p) return;
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

/** 课外书:预览阶段临时保存原文件 */
export function saveImportFile(jobId, buffer, ext) {
  ensureBookDirs();
  const p = path.join(paths.IMPORTS_DIR, `${jobId}.${ext || 'bin'}`);
  fs.writeFileSync(p, buffer);
  return p;
}

export function promoteImportFile(tempPath, bookId, ext) {
  ensureBookDirs();
  const target = path.join(paths.READING_DIR, `${bookId}.${ext || 'bin'}`);
  try {
    fs.renameSync(tempPath, target);
  } catch {
    fs.copyFileSync(tempPath, target);
    try { fs.unlinkSync(tempPath); } catch { /* ignore */ }
  }
  return `reading/${bookId}.${ext || 'bin'}`;
}

export function resolveReadingPath(stored) {
  if (!stored) return '';
  const p = path.isAbsolute(stored) ? stored : path.join(paths.DATA_DIR, stored);
  return fs.existsSync(p) ? p : '';
}

export function removeReadingFile(stored) {
  const p = resolveReadingPath(stored);
  if (!p) return;
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

/* ---------- 知识库文档 ---------- */
export function saveKbFile(docId, buffer, ext) {
  ensureBookDirs();
  const suffix = ext || 'bin';
  const p = path.join(paths.KB_DIR, `${docId}.${suffix}`);
  fs.writeFileSync(p, buffer);
  return `kb/${docId}.${suffix}`;
}

export function resolveKbPath(stored) {
  if (!stored) return '';
  const p = path.isAbsolute(stored) ? stored : path.join(paths.DATA_DIR, stored);
  return fs.existsSync(p) ? p : '';
}

export function removeKbFile(stored) {
  const p = resolveKbPath(stored);
  if (!p) return;
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

/* ---------- 错题照片 ---------- */
export function saveMistakeImage(entryId, buffer, ext) {
  ensureBookDirs();
  const suffix = ext || 'jpg';
  const p = path.join(paths.MISTAKES_DIR, `${entryId}.${suffix}`);
  fs.writeFileSync(p, buffer);
  return `mistakes/${entryId}.${suffix}`;
}

export function resolveMistakeImage(stored) {
  if (!stored) return '';
  const p = path.isAbsolute(stored) ? stored : path.join(paths.DATA_DIR, stored);
  return fs.existsSync(p) ? p : '';
}

export function removeMistakeImage(stored) {
  const p = resolveMistakeImage(stored);
  if (!p) return;
  try { fs.unlinkSync(p); } catch { /* ignore */ }
}

/** 预览阶段超过 24h 的临时 PDF 清掉(与 import_jobs 的清理节奏一致) */
export function cleanupImportFiles(maxAgeMs = 86400000) {
  ensureBookDirs();
  const cutoff = Date.now() - maxAgeMs;
  try {
    for (const name of fs.readdirSync(paths.IMPORTS_DIR)) {
      const p = path.join(paths.IMPORTS_DIR, name);
      try {
        if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}
