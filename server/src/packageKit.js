import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import AdmZip from 'adm-zip';
import { paths } from './db.js';

export const PACKAGE_VERSION = 1;
export const MAX_PACKAGE_SIZE = 300 * 1024 * 1024;
export const MAX_MANIFEST_SIZE = 100 * 1024 * 1024;
export const MAX_ENTRY_SIZE = 200 * 1024 * 1024;
export const MAX_TOTAL_UNCOMPRESSED = 650 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PACKAGE_SIZE, files: 1 },
});

export function zipUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'file_too_large', message: '内容包不能超过 300 MB' });
    }
    if (err) return next(err);
    next();
  });
}

export function packageError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

export function safeEntryName(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw || raw.includes('\0')) return '';
  const normalized = path.posix.normalize(raw);
  if (normalized.startsWith('..') || normalized.includes('/../') || normalized === '.') return '';
  return normalized;
}

export function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function fileSha256(file) {
  try { return sha256(fs.readFileSync(file)); } catch { return ''; }
}

export function readZipPackage(buffer, { format, label }) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw packageError(422, '文件不是有效的 ZIP 内容包');
  }
  const entries = zip.getEntries();
  if (!entries.length) throw packageError(422, '内容包是空的');
  if (entries.length > 5000) throw packageError(422, '内容包内文件数量过多');

  let totalSize = 0;
  for (const entry of entries) {
    totalSize += Number(entry.header?.size) || 0;
    if (totalSize > MAX_TOTAL_UNCOMPRESSED) throw packageError(413, '内容包解压后的体积过大');
  }

  const manifestEntry = zip.getEntry('manifest.json');
  if (!manifestEntry || manifestEntry.isDirectory) throw packageError(422, '内容包缺少 manifest.json');
  if ((Number(manifestEntry.header?.size) || 0) > MAX_MANIFEST_SIZE) {
    throw packageError(413, '内容包清单过大');
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  } catch {
    throw packageError(422, 'manifest.json 不是有效的 JSON');
  }
  if (manifest?.format !== format) throw packageError(422, `不是${label}内容包`);
  if (Number(manifest?.version) !== PACKAGE_VERSION) throw packageError(422, '内容包版本不受支持');
  return { zip, manifest };
}

export function entryBuffer(zip, entryName, label, maxSize = MAX_ENTRY_SIZE) {
  const name = safeEntryName(entryName);
  if (!name) return null;
  const entry = zip.getEntry(name);
  if (!entry || entry.isDirectory) throw packageError(422, `${label}的文件缺失`);
  if ((Number(entry.header?.size) || 0) > maxSize) throw packageError(413, `${label}的文件超过 200 MB`);
  try { return entry.getData(); } catch { throw packageError(422, `无法读取${label}的文件`); }
}

export function packagePath(packageId) {
  if (!/^pkg_[a-f0-9]{16}$/.test(String(packageId || ''))) return '';
  return path.join(paths.IMPORTS_DIR, `${packageId}.zip`);
}

export function savePackage(buffer) {
  fs.mkdirSync(paths.IMPORTS_DIR, { recursive: true });
  const packageId = `pkg_${crypto.randomBytes(8).toString('hex')}`;
  fs.writeFileSync(path.join(paths.IMPORTS_DIR, `${packageId}.zip`), buffer);
  cleanupPackages();
  return packageId;
}

export function cleanupPackages() {
  const cutoff = Date.now() - 86400000;
  try {
    for (const name of fs.readdirSync(paths.IMPORTS_DIR)) {
      if (!name.startsWith('pkg_') || !name.endsWith('.zip')) continue;
      const file = path.join(paths.IMPORTS_DIR, name);
      try { if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

export function sendZip(res, zip, filename) {
  zip.addFile('README.txt', Buffer.from(
    `EasyTutor 内容包\n\n导入方式：管理后台对应管理页 → 批量导入，选择本 ZIP 文件。\n导入前系统会显示与当前内容的差异，并让你选择增量导入或全量覆盖。\n`,
    'utf8',
  ));
  const buffer = zip.toBuffer();
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="easy-tutor-package.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
}
