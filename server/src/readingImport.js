import { extractPages, splitChapters } from './ingest.js';
import { htmlToText } from './htmlText.js';
import { decodeTextBuffer } from './textEncoding.js';
import { extractEbookChapters } from './ebookText.js';

/** 原版电子书：保留原文件，由前端排版阅读，同时抽取章节文本。 */
export const EBOOK_FILE_TYPES = new Set(['epub', 'mobi', 'azw', 'azw3']);
/** 纯文本类：服务端直接解码成 UTF-8 再分章。 */
export const TEXT_FILE_TYPES = new Set(['txt', 'md', 'markdown', 'text', 'log', 'csv', 'html', 'htm', 'xhtml', 'fb2']);
const MARKUP_FILE_TYPES = new Set(['html', 'htm', 'xhtml', 'fb2']);

function parseError(message, hint) {
  return Object.assign(new Error('unsupported_format'), { hint: hint || message });
}

/** 把原文按正确的字符编码解成纯文本（供阅读页取原文/重新分章共用）。 */
export function decodeReadingText(buffer, fileType) {
  const type = String(fileType || '').toLowerCase();
  const { text, encoding } = decodeTextBuffer(buffer);
  return {
    text: MARKUP_FILE_TYPES.has(type) ? htmlToText(text) : text,
    encoding,
  };
}

/**
 * 课外书统一解析入口：文本类按编码解码后分章；EPUB/MOBI/AZW3 先抽 spine 文本，
 * 再按章节标题拆分。解析不出章节时保留原文件，前端仍可原版阅读。
 */
export async function parseReadingFile(buffer, filename, fileType) {
  const type = String(fileType || '').toLowerCase();

  if (EBOOK_FILE_TYPES.has(type)) {
    const spineChapters = await extractEbookChapters(buffer, type);
    if (spineChapters.length > 1) {
      return { chapters: spineChapters, method: 'ebook-spine', ebook: true, encoding: 'utf-8' };
    }
    if (spineChapters.length === 1) {
      const parsed = splitChapters(spineChapters[0].text);
      if (parsed.chapters.length > 1) {
        return { chapters: parsed.chapters, method: `ebook-${parsed.method}`, ebook: true, encoding: 'utf-8' };
      }
    }
    return { chapters: spineChapters, method: 'ebook-original', ebook: true, encoding: '' };
  }

  let pages;
  try {
    pages = await extractPages(buffer, filename);
  } catch (e) {
    if (type === 'doc') {
      throw parseError('doc_unsupported', '旧版 DOC 暂不支持，请用 Word 另存为 DOCX 后重新上传');
    }
    throw e;
  }
  if (!pages.pages.some((page) => String(page || '').trim())) {
    return { chapters: [], method: `${pages.method}+original`, ebook: false, encoding: pages.encoding || '' };
  }
  const parsed = splitChapters(pages.pages.join('\n\n'));
  return {
    chapters: parsed.chapters,
    method: `${pages.method}+${parsed.method}`,
    ebook: false,
    encoding: pages.encoding || '',
  };
}
