import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { htmlToText } from './htmlText.js';

export const EBOOK_TEXT_TYPES = new Set(['epub', 'mobi', 'azw', 'azw3']);

export function flattenToc(items, out = []) {
  for (const item of items || []) {
    if (item?.label) out.push(item);
    if (item?.children?.length) flattenToc(item.children, out);
  }
  return out;
}

function tocLabels(parser) {
  const labels = new Map();
  try {
    for (const item of flattenToc(parser.getToc?.() || [])) {
      const ref = parser.resolveHref?.(item.href);
      if (ref?.id && !labels.has(ref.id)) labels.set(ref.id, item.label);
    }
  } catch { /* 目录解析失败时退回章节序号 */ }
  return labels;
}

function firstLineTitle(text) {
  const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.length > 0 && line.length <= 40 ? line : '';
}

/**
 * 在服务端解析 EPUB / MOBI / AZW / AZW3，抽取按 spine 排列的章节文本。
 * 原文件仍会保留，前端可用原版排版阅读；这里提取的文本用于目录、学习卡和
 * 「章节文本」阅读。解析失败时返回空数组，由调用方回退到原文件阅读。
 */
export async function extractEbookChapters(buffer, fileType) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'et-ebook-'));
  let parser = null;
  try {
    const input = new Uint8Array(buffer);
    if (fileType === 'epub') {
      const { initEpubFile } = await import('@lingo-reader/epub-parser');
      parser = await initEpubFile(input, tempDir);
    } else if (fileType === 'azw3') {
      const { initKf8File } = await import('@lingo-reader/mobi-parser');
      parser = await initKf8File(input, tempDir);
    } else {
      const { initMobiFile } = await import('@lingo-reader/mobi-parser');
      parser = await initMobiFile(input, tempDir);
    }

    const spine = parser.getSpine?.() || [];
    const labels = tocLabels(parser);
    const chapters = [];
    for (const item of spine) {
      let chapter = null;
      try {
        chapter = await parser.loadChapter(item.id);
      } catch {
        continue;
      }
      const text = htmlToText(chapter?.html || '');
      if (!text) continue;
      const title = labels.get(item.id) || firstLineTitle(text);
      chapters.push({ title: title || `第 ${chapters.length + 1} 章`, text: text.slice(0, 20000) });
    }
    // 封面、版权页等没有正文的 spine 项不参与阅读。
    return chapters.filter((chapter) => chapter.text.trim().length > 0);
  } catch (error) {
    console.warn('[ebook] 解析失败:', fileType, error.message);
    return [];
  } finally {
    try { parser?.destroy?.(); } catch { /* ignore */ }
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
