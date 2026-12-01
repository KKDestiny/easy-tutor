import fsp from 'node:fs/promises';
import path from 'node:path';
import { Type } from 'typebox';
import {
  APP_LIMITS, checkAppErrors, guardPath, isTextFile, listAppFiles,
} from './check.js';

export const APP_TOOL_NAMES = [
  'file_read', 'file_write', 'file_edit', 'file_glob', 'file_grep', 'check_app',
];

function toolOk(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }], details: {} };
}

function toolFail(reason) {
  return { content: [{ type: 'text', text: JSON.stringify({ error: String(reason || '工具失败') }) }], details: {} };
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

async function totalBytes(root) {
  const files = await listAppFiles(root);
  return files.reduce((sum, file) => sum + file.size, 0);
}
export function buildAppTools(pi, root) {
  const pathParam = Type.String({ description: '相对应用目录的路径，如 index.html、css/style.css' });

  const fileRead = pi.defineTool({
    name: 'file_read',
    label: '读文件',
    description: '读取应用目录下的一个文本文件（最多 500 行，每行最多 500 字符）',
    parameters: Type.Object({
      path: pathParam,
      offset: Type.Optional(Type.Number({ description: '起始行（从 0 起）' })),
    }),
    execute: async (_id, p) => {
      try {
        const abs = guardPath(root, p.path);
        const raw = await fsp.readFile(abs, 'utf8');
        const all = raw.split('\n');
        const start = Math.max(0, Number(p.offset) || 0);
        const lines = all.slice(start, start + APP_LIMITS.maxReadLines)
          .map((line) => (line.length > APP_LIMITS.maxLineChars ? `${line.slice(0, APP_LIMITS.maxLineChars)}…` : line));
        return toolOk({
          path: p.path,
          totalLines: all.length,
          offset: start,
          showing: lines.length,
          truncated: all.length > start + lines.length,
          content: lines.join('\n'),
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileWrite = pi.defineTool({
    name: 'file_write',
    label: '写文件',
    description: '创建或整体覆盖应用目录下的一个文本文件（不必先建目录）',
    parameters: Type.Object({ path: pathParam, content: Type.String({ description: '文件完整内容' }) }),
    execute: async (_id, p) => {
      try {
        const content = String(p.content ?? '');
        const bytes = Buffer.byteLength(content, 'utf8');
        if (bytes > APP_LIMITS.maxFileBytes) return toolFail(`单文件超过 ${Math.round(APP_LIMITS.maxFileBytes / 1024)}KB`);
        const abs = guardPath(root, p.path);
        const files = await listAppFiles(root);
        if (!files.some((f) => f.path === p.path) && files.length >= APP_LIMITS.maxFiles) {
          return toolFail(`文件数超过上限 ${APP_LIMITS.maxFiles}`);
        }
        const others = files.filter((f) => f.path !== p.path).reduce((sum, f) => sum + f.size, 0);
        if (others + bytes > APP_LIMITS.maxTotalBytes) return toolFail('应用总大小超过 3MB');
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        await fsp.writeFile(abs, content, 'utf8');
        return toolOk({ path: p.path, bytes });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileEdit = pi.defineTool({
    name: 'file_edit',
    label: '改文件',
    description: '对已有文件做精确替换（oldString 必须在文件中唯一）',
    parameters: Type.Object({
      path: pathParam,
      oldString: Type.String({ description: '要替换的原文片段' }),
      newString: Type.String({ description: '替换后的片段' }),
    }),
    execute: async (_id, p) => {
      try {
        const abs = guardPath(root, p.path);
        const raw = await fsp.readFile(abs, 'utf8');
        const oldString = String(p.oldString ?? '');
        if (!oldString) return toolFail('oldString 不能为空');
        const first = raw.indexOf(oldString);
        if (first < 0) return toolFail('oldString 在文件中未找到，先 file_read 确认原文');
        if (raw.indexOf(oldString, first + oldString.length) >= 0) return toolFail('oldString 不唯一，请带更多上下文');
        const next = raw.slice(0, first) + String(p.newString ?? '') + raw.slice(first + oldString.length);
        if (Buffer.byteLength(next, 'utf8') > APP_LIMITS.maxFileBytes) return toolFail('修改后文件超过大小上限');
        await fsp.writeFile(abs, next, 'utf8');
        return toolOk({ path: p.path, bytes: Buffer.byteLength(next, 'utf8') });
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
        const files = await listAppFiles(root);
        return toolOk({ files: files.filter((f) => re.test(f.path)).map((f) => f.path) });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const fileGrep = pi.defineTool({
    name: 'file_grep',
    label: '搜内容',
    description: '在应用文本文件中按正则搜索，返回最多 60 条匹配',
    parameters: Type.Object({
      pattern: Type.String({ description: 'JavaScript 正则表达式' }),
      path: Type.Optional(Type.String({ description: '限定文件或目录，默认全部' })),
    }),
    execute: async (_id, p) => {
      try {
        const re = new RegExp(String(p.pattern || ''), 'i');
        const rootAbs = p.path ? guardPath(root, p.path) : root;
        const files = await listAppFiles(root);
        const matches = [];
        for (const file of files) {
          if (!file.abs.startsWith(rootAbs)) continue;
          if (!isTextFile(file.path) || file.size > APP_LIMITS.maxFileBytes) continue;
          const lines = (await fsp.readFile(file.abs, 'utf8')).split('\n');
          lines.forEach((line, index) => {
            if (matches.length >= 60 || !re.test(line)) return;
            matches.push({ path: file.path, line: index + 1, text: line.slice(0, 300) });
          });
          if (matches.length >= 60) break;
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
    execute: async () => {
      try {
        const errors = await checkAppErrors(root);
        return toolOk({ ok: errors.length === 0, errors });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  return [fileRead, fileWrite, fileEdit, fileGlob, fileGrep, checkApp];
}
