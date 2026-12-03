import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Type } from 'typebox';
import {
  APP_LIMITS, checkAppErrors, guardPath, isTextFile, listAppFiles,
} from './check.js';

export const APP_TOOL_NAMES = [
  'file_read', 'file_write', 'file_edit', 'file_delete', 'file_move', 'file_copy',
  'file_glob', 'file_grep', 'check_app',
];

/** 单次读取的字符预算：大文件必须分段读，别把一轮上下文塞爆 */
const READ_MAX_CHARS = 60_000;
const GREP_MAX_HITS = 60;
const GREP_CONTEXT_MAX = 3;
const GREP_LINE_MAX = 300;

function toolOk(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }], details: {} };
}

/**
 * 工具失败必须 throw：PI 只有捕获到异常才会把 tool result 标成 isError。
 * 返回 { content: '{"error":…}' } 只是「成功结果里带 error 字段」，
 * 模型能看到错误，但事件流/UI 会把这次调用当成功。
 */
function toolFail(reason) {
  const text = String(reason ?? '工具失败');
  // 内层 toolFail 抛出的已经是 {"error":…}；外层 catch 再包一次会套娃。
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && 'error' in parsed) throw new Error(text);
  } catch (e) {
    if (e instanceof Error && e.message === text) throw e;
  }
  throw new Error(JSON.stringify({ error: text }));
}

function globToRegExp(pattern) {
  const escaped = String(pattern || '*')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function relOf(root, abs) {
  return path.relative(root, abs).split(path.sep).join('/');
}

/** 文件读取状态：写已有文件前必须读过，且读后内容不能被悄悄改掉 */
function createFileState() {
  const map = new Map();
  return {
    remember(rel, text, stat) {
      map.set(rel, { sha256: sha256(text), mtimeMs: Math.floor(stat.mtimeMs), size: stat.size });
    },
    forget(rel) {
      map.delete(rel);
    },
    error(rel, current, exists) {
      if (!exists) return '';
      const last = map.get(rel);
      if (!last) return `文件还没读过：先 file_read 读一遍 ${rel}，确认原文后再写`;
      if (last.sha256 !== current.sha256) return `文件读过后又被改过：先重新 file_read ${rel}，再写`;
      return '';
    },
  };
}

export function buildAppTools(pi, root) {
  const pathParam = Type.String({ description: '相对应用目录的路径，如 index.html、css/style.css' });
  const state = createFileState();
  const mutate = (abs, fn) => pi.withFileMutationQueue(abs, fn);
  const fileList = async () => listAppFiles(root);

  const fileRead = pi.defineTool({
    name: 'file_read',
    label: '读文件',
    description: '读取应用目录下的一个文本文件。默认从第 0 行起最多 500 行，可用 offset/limit 分段；单次最多约 60000 字符。写已有文件前必须先读。',
    parameters: Type.Object({
      path: pathParam,
      offset: Type.Optional(Type.Number({ description: '起始行（从 0 起）' })),
      limit: Type.Optional(Type.Number({ description: '最多读多少行（默认 500，上限 500）' })),
    }),
    execute: async (_id, p) => {
      try {
        const abs = guardPath(root, p.path);
        const rel = relOf(root, abs);
        const stat = await fsp.stat(abs);
        const raw = await fsp.readFile(abs, 'utf8');
        const all = raw.split('\n');
        const start = Math.max(0, Number(p.offset) || 0);
        const want = Math.max(1, Math.min(APP_LIMITS.maxReadLines, Number(p.limit) || APP_LIMITS.maxReadLines));
        const picked = [];
        let chars = 0;
        let clipped = false;
        for (let i = start; i < all.length && picked.length < want; i += 1) {
          let line = all[i];
          if (line.length > APP_LIMITS.maxLineChars) {
            line = `${line.slice(0, APP_LIMITS.maxLineChars)}…`;
            clipped = true;
          }
          if (picked.length > 0 && chars + line.length + 1 > READ_MAX_CHARS) break;
          picked.push(line);
          chars += line.length + 1;
        }
        // 读取即登记状态：后续 file_write / file_edit 用它判断「模型看过的版本」是否过期
        state.remember(rel, raw, stat);
        return toolOk({
          path: rel,
          totalLines: all.length,
          offset: start,
          showing: picked.length,
          chars,
          truncated: start + picked.length < all.length || clipped || chars >= READ_MAX_CHARS,
          content: picked.join('\n'),
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileWrite = pi.defineTool({
    name: 'file_write',
    label: '写文件',
    description: '创建或整体覆盖应用目录下的一个文本文件。覆盖已有文件前必须先 file_read；新建文件不需要。写操作串行执行。',
    parameters: Type.Object({ path: pathParam, content: Type.String({ description: '文件完整内容' }) }),
    executionMode: 'sequential',
    execute: async (_id, p) => {
      try {
        const content = String(p.content ?? '');
        const bytes = Buffer.byteLength(content, 'utf8');
        if (bytes > APP_LIMITS.maxFileBytes) {
          return toolFail(`单文件超过 ${Math.round(APP_LIMITS.maxFileBytes / 1024)}KB`);
        }
        const abs = guardPath(root, p.path);
        const rel = relOf(root, abs);
        return await mutate(abs, async () => {
          const files = await fileList();
          const exists = files.some((f) => f.path === rel);
          if (exists) {
            const raw = await fsp.readFile(abs, 'utf8');
            const stat = await fsp.stat(abs);
            const stale = state.error(rel, { sha256: sha256(raw), mtimeMs: Math.floor(stat.mtimeMs), size: stat.size }, true);
            if (stale) return toolFail(stale);
          } else if (files.length >= APP_LIMITS.maxFiles) {
            return toolFail(`文件数超过上限 ${APP_LIMITS.maxFiles}`);
          }
          const others = files.filter((f) => f.path !== rel).reduce((sum, f) => sum + f.size, 0);
          if (others + bytes > APP_LIMITS.maxTotalBytes) return toolFail('应用总大小超过 3MB');
          await fsp.mkdir(path.dirname(abs), { recursive: true });
          await fsp.writeFile(abs, content, 'utf8');
          const stat = await fsp.stat(abs);
          state.remember(rel, content, stat);
          return toolOk({ path: rel, bytes });
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileEdit = pi.defineTool({
    name: 'file_edit',
    label: '改文件',
    description: '对已有文件做精确替换（oldString 必须与原文完全一致且唯一）。改之前必须先 file_read；读后文件又变了会被拒绝。',
    parameters: Type.Object({
      path: pathParam,
      oldString: Type.String({ description: '要替换的原文片段' }),
      newString: Type.String({ description: '替换后的片段' }),
    }),
    executionMode: 'sequential',
    execute: async (_id, p) => {
      try {
        const abs = guardPath(root, p.path);
        const rel = relOf(root, abs);
        const oldString = String(p.oldString ?? '');
        if (!oldString) return toolFail('oldString 不能为空');
        return await mutate(abs, async () => {
          const raw = await fsp.readFile(abs, 'utf8');
          const stat = await fsp.stat(abs);
          const stale = state.error(rel, { sha256: sha256(raw), mtimeMs: Math.floor(stat.mtimeMs), size: stat.size }, true);
          if (stale) return toolFail(stale);
          const first = raw.indexOf(oldString);
          if (first < 0) return toolFail('oldString 在文件中未找到，先 file_read 确认原文');
          if (raw.indexOf(oldString, first + oldString.length) >= 0) return toolFail('oldString 不唯一，请带更多上下文');
          const next = raw.slice(0, first) + String(p.newString ?? '') + raw.slice(first + oldString.length);
          if (Buffer.byteLength(next, 'utf8') > APP_LIMITS.maxFileBytes) return toolFail('修改后文件超过大小上限');
          await fsp.writeFile(abs, next, 'utf8');
          const nextStat = await fsp.stat(abs);
          state.remember(rel, next, nextStat);
          return toolOk({ path: rel, bytes: Buffer.byteLength(next, 'utf8') });
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileDelete = pi.defineTool({
    name: 'file_delete',
    label: '删文件',
    description: '删除应用目录下的一个文件。删已有文件前必须先 file_read。',
    parameters: Type.Object({ path: pathParam }),
    executionMode: 'sequential',
    execute: async (_id, p) => {
      try {
        const abs = guardPath(root, p.path);
        const rel = relOf(root, abs);
        return await mutate(abs, async () => {
          const stat = await fsp.stat(abs).catch(() => null);
          if (!stat) return toolFail(`文件不存在：${rel}`);
          if (!stat.isFile()) return toolFail(`只能删除文件，不能删除目录：${rel}`);
          const raw = await fsp.readFile(abs, 'utf8');
          const stale = state.error(rel, { sha256: sha256(raw), mtimeMs: Math.floor(stat.mtimeMs), size: stat.size }, true);
          if (stale) return toolFail(stale);
          await fsp.rm(abs);
          state.forget(rel);
          return toolOk({ path: rel });
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileMove = pi.defineTool({
    name: 'file_move',
    label: '移动文件',
    description: '把应用目录下的文件移动/改名到另一个相对路径。源文件必须先 file_read；目标已存在时也必须先读。',
    parameters: Type.Object({
      from: Type.String({ description: '源相对路径' }),
      to: Type.String({ description: '目标相对路径' }),
    }),
    executionMode: 'sequential',
    execute: async (_id, p) => {
      try {
        const fromAbs = guardPath(root, p.from);
        const toAbs = guardPath(root, p.to);
        const fromRel = relOf(root, fromAbs);
        const toRel = relOf(root, toAbs);
        return await mutate(fromAbs, () => mutate(toAbs, async () => {
          const fromStat = await fsp.stat(fromAbs).catch(() => null);
          if (!fromStat?.isFile()) return toolFail(`源文件不存在：${fromRel}`);
          const raw = await fsp.readFile(fromAbs, 'utf8');
          const staleFrom = state.error(fromRel, { sha256: sha256(raw), mtimeMs: Math.floor(fromStat.mtimeMs), size: fromStat.size }, true);
          if (staleFrom) return toolFail(staleFrom);
          const toStat = await fsp.stat(toAbs).catch(() => null);
          if (toStat?.isDirectory()) return toolFail(`目标是一个目录：${toRel}`);
          if (toStat) {
            const toRaw = await fsp.readFile(toAbs, 'utf8');
            const staleTo = state.error(toRel, { sha256: sha256(toRaw), mtimeMs: Math.floor(toStat.mtimeMs), size: toStat.size }, true);
            if (staleTo) return toolFail(staleTo);
          }
          await fsp.mkdir(path.dirname(toAbs), { recursive: true });
          await fsp.rename(fromAbs, toAbs);
          state.forget(fromRel);
          const nextStat = await fsp.stat(toAbs);
          state.remember(toRel, raw, nextStat);
          return toolOk({ from: fromRel, to: toRel });
        }));
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileCopy = pi.defineTool({
    name: 'file_copy',
    label: '复制文件',
    description: '复制应用目录下的一个文件到另一个相对路径。目标已存在时必须先 file_read；新文件计入配额。',
    parameters: Type.Object({
      from: Type.String({ description: '源相对路径' }),
      to: Type.String({ description: '目标相对路径' }),
    }),
    executionMode: 'sequential',
    execute: async (_id, p) => {
      try {
        const fromAbs = guardPath(root, p.from);
        const toAbs = guardPath(root, p.to);
        const fromRel = relOf(root, fromAbs);
        const toRel = relOf(root, toAbs);
        return await mutate(toAbs, async () => {
          const fromStat = await fsp.stat(fromAbs).catch(() => null);
          if (!fromStat?.isFile()) return toolFail(`源文件不存在：${fromRel}`);
          if (fromStat.size > APP_LIMITS.maxFileBytes) {
            return toolFail(`复制被拒：单文件超过 ${Math.round(APP_LIMITS.maxFileBytes / 1024)}KB`);
          }
          const files = await fileList();
          const toStat = await fsp.stat(toAbs).catch(() => null);
          if (toStat?.isDirectory()) return toolFail(`目标是一个目录：${toRel}`);
          if (toStat) {
            const toRaw = await fsp.readFile(toAbs, 'utf8');
            const staleTo = state.error(toRel, { sha256: sha256(toRaw), mtimeMs: Math.floor(toStat.mtimeMs), size: toStat.size }, true);
            if (staleTo) return toolFail(staleTo);
          } else {
            if (files.length >= APP_LIMITS.maxFiles) return toolFail(`文件数超过上限 ${APP_LIMITS.maxFiles}`);
            const total = files.reduce((sum, f) => sum + f.size, 0);
            if (total + fromStat.size > APP_LIMITS.maxTotalBytes) return toolFail('应用总大小超过 3MB');
          }
          await fsp.mkdir(path.dirname(toAbs), { recursive: true });
          await fsp.copyFile(fromAbs, toAbs);
          const copied = await fsp.readFile(toAbs, 'utf8');
          const nextStat = await fsp.stat(toAbs);
          state.remember(toRel, copied, nextStat);
          return toolOk({ from: fromRel, to: toRel, bytes: fromStat.size });
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileGlob = pi.defineTool({
    name: 'file_glob',
    label: '列文件',
    description: '按 glob 列出应用目录下的文件（如 **/*.html、css/*.css）',
    parameters: Type.Object({ pattern: Type.Optional(Type.String({ description: 'glob，默认 **/*' })) }),
    execute: async (_id, p) => {
      try {
        const re = globToRegExp(p.pattern || '**/*');
        const files = await fileList();
        return toolOk({ files: files.filter((f) => re.test(f.path)).map((f) => f.path) });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileGrep = pi.defineTool({
    name: 'file_grep',
    label: '搜内容',
    description: '在应用文本文件中按正则搜索，返回最多 60 条匹配；可带前后文。',
    parameters: Type.Object({
      pattern: Type.String({ description: 'JavaScript 正则表达式' }),
      path: Type.Optional(Type.String({ description: '限定文件或目录，默认全部' })),
      caseSensitive: Type.Optional(Type.Boolean({ description: '是否区分大小写（默认 false）' })),
      context: Type.Optional(Type.Number({ description: '每条命中前后各带多少行（0-3，默认 0）' })),
    }),
    execute: async (_id, p) => {
      try {
        const re = new RegExp(String(p.pattern || ''), p.caseSensitive ? '' : 'i');
        const rootAbs = p.path ? guardPath(root, p.path) : root;
        const contextLines = Math.max(0, Math.min(GREP_CONTEXT_MAX, Number(p.context) || 0));
        const files = await fileList();
        const matches = [];
        for (const file of files) {
          if (!file.abs.startsWith(rootAbs)) continue;
          if (!isTextFile(file.path) || file.size > APP_LIMITS.maxFileBytes) continue;
          const lines = (await fsp.readFile(file.abs, 'utf8')).split('\n');
          for (let index = 0; index < lines.length; index += 1) {
            if (matches.length >= GREP_MAX_HITS || !re.test(lines[index])) continue;
            const hit = { path: file.path, line: index + 1, text: lines[index].slice(0, GREP_LINE_MAX) };
            if (contextLines > 0) {
              hit.before = lines.slice(Math.max(0, index - contextLines), index).map((line) => line.slice(0, GREP_LINE_MAX));
              hit.after = lines.slice(index + 1, index + 1 + contextLines).map((line) => line.slice(0, GREP_LINE_MAX));
            }
            matches.push(hit);
            if (matches.length >= GREP_MAX_HITS) break;
          }
          if (matches.length >= GREP_MAX_HITS) break;
        }
        return toolOk({ matches });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const checkApp = pi.defineTool({
    name: 'check_app',
    label: '自检应用',
    description: '检查 index.html、JS 语法、本地资源引用与文件配额；每轮结束前必须调用',
    parameters: Type.Object({}),
    executionMode: 'sequential',
    execute: async () => {
      try {
        const errors = await checkAppErrors(root);
        return toolOk({ ok: errors.length === 0, errors });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  return [fileRead, fileWrite, fileEdit, fileDelete, fileMove, fileCopy, fileGlob, fileGrep, checkApp];
}
