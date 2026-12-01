import fsp from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { paths } from '../db.js';

export const APP_LIMITS = {
  maxFiles: 24,
  maxFileBytes: 300 * 1024,
  maxTotalBytes: 3 * 1024 * 1024,
  maxReadLines: 500,
  maxLineChars: 500,
};

const TEXT_EXTS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.xml', '.webmanifest',
]);

export function appAgentRoot(appId) {
  return path.join(paths.DATA_DIR, 'ai-apps', String(appId || 'app'));
}

export function stagingDir(appId) {
  return path.join(appAgentRoot(appId), 'staging');
}

/** 防止路径穿越：只允许应用 staging 内的相对路径。 */
export function guardPath(root, relative) {
  const raw = String(relative || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw || raw.includes('\0')) throw new Error('路径不能为空');
  const abs = path.resolve(root, raw);
  const base = path.resolve(root);
  if (abs !== base && !abs.startsWith(`${base}${path.sep}`)) throw new Error(`路径越界：${relative}`);
  return abs;
}

export function isTextFile(file) {
  return TEXT_EXTS.has(path.extname(String(file || '')).toLowerCase());
}

export async function listAppFiles(root) {
  const out = [];
  async function walk(dir, depth) {
    if (depth > 12) return;
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      if (entry.isSymbolicLink()) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs, depth + 1);
      else if (entry.isFile()) {
        const stat = await fsp.stat(abs);
        out.push({
          path: path.relative(root, abs).split(path.sep).join('/'),
          size: stat.size,
          abs,
        });
      }
    }
  }
  await walk(root, 0);
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

export async function readAppFiles(root) {
  const files = await listAppFiles(root);
  const out = [];
  for (const file of files) {
    if (!isTextFile(file.path)) continue;
    if (file.size > APP_LIMITS.maxFileBytes) continue;
    try {
      out.push({ path: file.path, content: await fsp.readFile(file.abs, 'utf8') });
    } catch { /* ignore */ }
  }
  return out;
}

export async function writePreviousFiles(appId, files = []) {
  const root = stagingDir(appId);
  await fsp.mkdir(root, { recursive: true });
  const existing = await listAppFiles(root);
  if (existing.length) return root;
  for (const file of files) {
    const rel = String(file?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || Buffer.byteLength(String(file?.content || ''), 'utf8') > APP_LIMITS.maxFileBytes) continue;
    const abs = guardPath(root, rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, String(file.content ?? ''), 'utf8');
  }
  return root;
}

export async function clearStaging(appId) {
  const root = stagingDir(appId);
  await fsp.rm(root, { recursive: true, force: true });
}

function localRefs(html) {
  const refs = [];
  const re = /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  let match;
  while ((match = re.exec(html))) {
    const value = match[1].trim();
    if (!value || value.startsWith('#') || value.startsWith('data:') || /^https?:\/\//i.test(value)) continue;
    refs.push(value.split('?')[0].split('#')[0].replace(/^\.?\//, ''));
  }
  return [...new Set(refs)];
}

function inlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html))) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/.test(attrs)) continue;
    if (/type\s*=\s*["']module["']/i.test(attrs)) continue;
    const code = (match[2] || '').trim();
    if (code) out.push(code);
  }
  return out;
}

function compileJs(code, filename) {
  try {
    new vm.Script(code, { filename });
    return null;
  } catch (e) {
    return `${filename}: ${e.message}`;
  }
}

/** 发布前自检：入口、配额、JS 语法、本地资源引用。只编译，不执行。 */
export async function checkAppErrors(root) {
  const errors = [];
  const files = await listAppFiles(root);
  if (!files.some((f) => f.path === 'index.html')) errors.push('缺少 index.html');
  if (files.length > APP_LIMITS.maxFiles) errors.push(`文件数 ${files.length} 超过上限 ${APP_LIMITS.maxFiles}`);
  let total = 0;
  for (const file of files) {
    total += file.size;
    if (file.size > APP_LIMITS.maxFileBytes) errors.push(`${file.path} 超过单文件 ${Math.round(APP_LIMITS.maxFileBytes / 1024)}KB`);
  }
  if (total > APP_LIMITS.maxTotalBytes) errors.push(`总大小超过 ${Math.round(APP_LIMITS.maxTotalBytes / 1024 / 1024)}MB`);

  const raw = new Map();
  for (const file of files) {
    if (!isTextFile(file.path)) continue;
    if (file.size > APP_LIMITS.maxFileBytes) continue;
    raw.set(file.path, await fsp.readFile(file.abs, 'utf8'));
  }

  for (const [rel, code] of raw) {
    if (/\.(js|mjs)$/i.test(rel)) {
      const err = compileJs(code, rel);
      if (err) errors.push(err);
    }
    if (/\.html?$/i.test(rel)) {
      inlineScripts(code).forEach((js, i) => {
        const err = compileJs(js, `${rel} inline script #${i + 1}`);
        if (err) errors.push(err);
      });
      for (const ref of localRefs(code)) {
        if (!files.some((f) => f.path === ref)) errors.push(`${rel} 引用了不存在的本地资源 ${ref}`);
      }
    }
  }
  return [...new Set(errors)];
}
