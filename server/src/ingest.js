import fs from 'node:fs';
import crypto from 'node:crypto';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { decodeTextBuffer } from './textEncoding.js';
import { htmlToText } from './htmlText.js';

const CN_NUM = '一二三四五六七八九十百零○';

const norm = (s) => String(s || '').normalize('NFKC').replace(/\r/g, '');

const PINYIN_LINE = /^[A-Za-z][A-Za-z\s'’,.!?()\-]*$/;
const CJK_CHAR = /[\u4e00-\u9fff]/g;

/**
 * 低年级教材的 PDF 文本层常把拼音和汉字逐字分行(拼音单独一行、汉字单独一行)。
 * 只有在“汉字足够多 + 拼音行占比高 + 大量单字行”时,才按版面特征重排成正常语句。
 * 普通中文书/英文书不会命中这组条件。
 */
export function cleanPinyinLayout(input) {
  const text = String(input || '');
  const cjkCount = (text.match(CJK_CHAR) || []).length;
  if (cjkCount < 8) return text;

  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 6) return text;
  const latin = lines.filter((l) => PINYIN_LINE.test(l)).length;
  const single = lines.filter((l) => /^[\u4e00-\u9fff]$/.test(l)).length;
  if (latin / lines.length < 0.25 || single < 3) return text;

  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push(buf); buf = ''; } };

  for (const line of lines) {
    if (PINYIN_LINE.test(line)) continue;           // 拼音注音行
    if (/^\d{1,3}$/.test(line)) {                   // 页码:保留,供页码偏移检测
      flush();
      out.push(line);
      continue;
    }
    let t = line.replace(/^\d{1,3}(?=[\u4e00-\u9fff])/, ''); // 行首粘连的页码
    const n = (t.match(CJK_CHAR) || []).length;
    if (n <= 1 && t.length <= 2) {                  // 单字/标点:拼进当前句
      buf += t;
      continue;
    }
    if (n >= 3 || t.length >= 6) {                  // 完整句子/对白:独立成行
      flush();
      out.push(t);
    } else {
      buf += t;
    }
  }
  flush();
  return out.join('\n');
}

/** 把长文本按段落切成“页”,每页约 size 字。 */
export function splitIntoPages(text, size = 2200) {
  const lines = norm(text).split('\n');
  const pages = [];
  let buf = '';
  const push = () => { if (buf.trim()) { pages.push(buf.trim()); buf = ''; } };

  for (const line of lines) {
    if (line.length > size) {
      push();
      for (let i = 0; i < line.length; i += size) pages.push(line.slice(i, i + size).trim());
      continue;
    }
    if ((buf + '\n' + line).length > size) push();
    buf = buf ? `${buf}\n${line}` : line;
  }
  push();
  return pages.length ? pages : [''];
}

/** 从文件缓冲区提取逐页文本。图片暂不支持(无 OCR)。 */
export async function extractPages(buffer, filename) {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const out = await extractText(pdf, { mergePages: false });
    const pages = (out.text || []).map((t) => cleanPinyinLayout(norm(t)));
    return { pages: pages.length ? pages : [''], method: 'pdf-pages' };
  }
  if (ext === 'docx' || ext === 'doc') {
    const { value } = await mammoth.extractRawText({ buffer });
    return { pages: splitIntoPages(value), method: 'docx-chunk' };
  }
  if (['html', 'htm', 'xhtml'].includes(ext)) {
    const { text, encoding } = decodeTextBuffer(buffer);
    return { pages: splitIntoPages(htmlToText(text)), method: 'html-text-chunk', encoding };
  }
  if (['txt', 'md', 'markdown', 'text', 'log', 'csv', 'fb2'].includes(ext)) {
    const { text, encoding } = decodeTextBuffer(buffer);
    const body = ext === 'fb2' ? htmlToText(text) : text;
    return { pages: splitIntoPages(body), method: 'text-chunk', encoding };
  }
  throw Object.assign(new Error('unsupported_format'), {
    hint: '目前支持 PDF / DOCX / TXT / Markdown / EPUB / MOBI / AZW3 / HTML / FB2;图片(扫描件)需要 OCR,暂不支持',
  });
}

const UNIT_RE = new RegExp(`^第\\s*([${CN_NUM}\\d]{1,6})\\s*(单元|章|部分)\\s*[·、.．:：\\-—]?\\s*(.*)$`);
const LESSON_RE = /^\s*(\d{1,2}(?:\.\d{1,2})*)\s*[、.．]?\s*(.{2,40}?)\s*(?:[.·…\u2026]{2,}|\s)\s*(\d{1,3})\s*$/;
const LESSON_RE2 = /^\s*第\s*(\d{1,2})\s*课\s*(.{2,40}?)\s*[.·…\u2026\s]{2,}\s*(\d{1,3})\s*$/;

/**
 * 目录里的页码是印刷页码,PDF 前面常有封面/版权/目录。
 * 用页脚数字统计“PDF 页序 - 印刷页码”的差值,取多数票作为偏移。
 */
function detectPageOffset(pages) {
  const votes = new Map();
  for (let i = 0; i < pages.length; i += 1) {
    const lines = String(pages[i] || '').split('\n').map((l) => l.trim()).filter(Boolean);
    for (let k = lines.length - 1; k >= Math.max(0, lines.length - 3); k -= 1) {
      if (!/^\d{1,3}$/.test(lines[k])) continue;
      const printed = Number(lines[k]);
      if (printed < 1 || printed > 999) break;
      const diff = (i + 1) - printed;
      if (diff < 0 || diff > 30) break;
      votes.set(diff, (votes.get(diff) || 0) + 1);
      break;
    }
  }
  let best = 0;
  let count = 0;
  for (const [d, c] of votes) if (c > count) { best = d; count = c; }
  return count >= 3 ? best : 0;
}

/** 把目录里的 单元/课时 页码换算成起止页 */
export function finalizeToc(units, total, method, pages) {
  const offset = pages && pages.length === total ? detectPageOffset(pages) : 0;
  const flat = units.flatMap((u) => u.ls);
  for (const l of flat) l.page = Math.max(1, Math.min(total, l.page + offset));
  const maxRef = Math.max(...flat.map((l) => l.page));
  if (maxRef > total) {
    // 印刷页码常比 PDF 实际页数多出封面/前言,整体平移到 1..total
    const offset = maxRef - total;
    for (const l of flat) l.page = Math.max(1, Math.min(total, l.page - offset));
  }
  flat.sort((a, b) => a.page - b.page);
  for (let i = 0; i < flat.length; i += 1) {
    const from = flat[i].page;
    const to = i + 1 < flat.length ? Math.max(from, flat[i + 1].page - 1) : total;
    flat[i].p = `P${from}-${to}`;
    delete flat[i].page;
  }
  return {
    toc: units.filter((u) => u.ls.length).map((u) => ({ u: u.u, ls: u.ls })),
    method,
    total,
  };
}

/**
 * 低年级教材的目录常把拼音和汉字逐字换行(如 第/一/单/元 … / 1),
 * 按行匹配会全军覆没。这里丢掉纯拼音行,把剩余字符拼成整段再匹配。
 */
function parseCompactToc(pages) {
  const parts = [];
  for (const page of pages.slice(0, Math.min(8, pages.length))) {
    for (const line of String(page || '').normalize('NFKC').split('\n')) {
      const t = line.trim();
      if (!t) continue;
      if (/^[A-Za-z\s'’,.!?()\-]+$/.test(t)) continue; // 纯拼音/注音行
      parts.push(t);
    }
  }
  const text = parts.join('').replace(/\s+/g, '');

  const units = [];
  const unitByName = new Map();
  const seen = new Set();
  let cur = null;
  const re = /第([一二三四五六七八九十百零○\d]{1,4})(单元|章|部分|课)([^第/]{0,40}?)\/(\d{1,3})/g;
  let m;
  while ((m = re.exec(text))) {
    const page = Number(m[4]);
    if (!Number.isFinite(page) || page < 1 || page > 1000) continue;
    if (m[2] === '课') {
      const title = m[3].replace(/[.·…]+$/g, '').trim();
      if (!title) continue;
      if (!cur) {
        if (!unitByName.has('目录')) {
          cur = { u: '目录', ls: [] };
          unitByName.set('目录', cur);
          units.push(cur);
        } else cur = unitByName.get('目录');
      }
      const key = `${cur.u}|${m[1]}|${title}|${page}`;
      if (seen.has(key)) continue;
      seen.add(key);
      cur.ls.push({ no: String(m[1]), t: title, page });
    } else {
      const name = `第${m[1]}${m[2]}${m[3] ? ' ' + m[3].trim() : ''}`;
      if (!unitByName.has(name)) {
        cur = { u: name, ls: [] };
        unitByName.set(name, cur);
        units.push(cur);
      } else cur = unitByName.get(name);
    }
  }
  const lessons = units.reduce((a, u) => a + u.ls.length, 0);
  return lessons >= 3 ? finalizeToc(units, pages.length, 'toc-compact', pages) : null;
}

/** 从页文本里找“目录”,生成 单元/课时/起止页。找不到就自动分节。 */
export function parseTextbookToc(pages) {
  const total = pages.length;
  const scan = pages.slice(0, Math.min(8, total)).join('\n').split('\n');

  const units = [];
  const unitByName = new Map();
  const seenLessons = new Set();
  let cur = null;
  let lessons = 0;
  let scanned = 0;

  for (const raw of scan) {
    scanned += 1;
    if (scanned > 300 || lessons >= 200) break;
    const line = raw.replace(/\s+$/g, '');
    if (!line.trim()) continue;
    if (/^目\s*录$/.test(line.trim())) continue;

    const u = line.match(UNIT_RE);
    if (u && !/[.·…]{2,}\s*\d+\s*$/.test(line)) {
      const name = `第${u[1]}${u[2]}${u[3] ? ' ' + u[3].trim() : ''}`;
      if (!unitByName.has(name)) {
        cur = { u: name, ls: [] };
        unitByName.set(name, cur);
        units.push(cur);
      } else {
        cur = unitByName.get(name);
      }
      continue;
    }
    const lessonLine = line.replace(/^(?:阅读|讲读|自读|课文)\s+/, '');
    const m = lessonLine.match(LESSON_RE) || lessonLine.match(LESSON_RE2);
    if (m) {
      const page = Number(m[3]);
      if (!Number.isFinite(page) || page < 1 || page > total) continue;
      const title = m[2].replace(/[.·…\u2026]+$/g, '').trim();
      if (!title) continue;
      if (!cur) {
        if (!unitByName.has('目录')) {
          cur = { u: '目录', ls: [] };
          unitByName.set('目录', cur);
          units.push(cur);
        } else {
          cur = unitByName.get('目录');
        }
      }
      const key = `${cur.u}|${m[1]}|${title}|${page}`;
      if (seenLessons.has(key)) continue;
      seenLessons.add(key);
      cur.ls.push({ no: String(m[1]), t: title, page });
      lessons += 1;
    }
  }

  if (lessons >= 3) {
    return finalizeToc(units, total, 'toc', pages);
  }

  const compact = parseCompactToc(pages);
  if (compact) return compact;

  // 自动分节：按页数均匀切成 3-12 节

  // 自动分节：按页数均匀切成 3-12 节
  const n = Math.max(3, Math.min(12, Math.ceil(total / 6)));
  const per = Math.ceil(total / n);
  const ls = [];
  for (let i = 0; i < n; i += 1) {
    const from = i * per + 1;
    const to = Math.min(total, (i + 1) * per);
    if (from > total) break;
    ls.push({ no: String(i + 1), t: `第 ${i + 1} 节(P${from}-P${to})`, p: `P${from}-${to}` });
  }
  return { toc: [{ u: '自动分节', ls }], method: 'auto', total };
}

const CHAPTER_RE = new RegExp(`^第\\s*([${CN_NUM}\\d]{1,6})\\s*([章节回])\\s*[、.．:：]?\\s*(.*)$`);

/** 课外书:按“第X章”切分;找不到就按 3000 字左右分节。 */
export function splitChapters(text) {
  const lines = norm(text).split('\n');
  const heads = [];
  lines.forEach((line, idx) => {
    const t = line.trim();
    if (!t || t.length > 40) return;
    if (CHAPTER_RE.test(t)) heads.push({ idx, title: t });
  });

  if (heads.length >= 2) {
    const chapters = [];
    for (let i = 0; i < heads.length; i += 1) {
      const start = heads[i].idx + 1;
      const end = i + 1 < heads.length ? heads[i + 1].idx : lines.length;
      chapters.push({ title: heads[i].title, text: lines.slice(start, end).join('\n').trim().slice(0, 20000) });
    }
    const kept = chapters.filter((c) => c.text.length > 0);
    if (kept.length >= 2) return { chapters: kept, method: 'chapters' };
  }

  const size = 3000;
  const body = norm(text).trim();
  const chapters = [];
  for (let i = 0, n = 1; i < body.length; i += size, n += 1) {
    chapters.push({ title: `第 ${n} 节`, text: body.slice(i, i + size).trim() });
  }
  return { chapters, method: 'chunk' };
}

export function jobId() {
  return 'job_' + crypto.randomBytes(8).toString('hex');
}

export function saveUploadTemp(buffer, filename) {
  const dir = process.env.DATA_DIR ? `${process.env.DATA_DIR}/tmp` : '/tmp';
  fs.mkdirSync(dir, { recursive: true });
  const p = `${dir}/${crypto.randomBytes(6).toString('hex')}-${filename.replace(/[^\w.\u4e00-\u9fff-]+/g, '_')}`;
  fs.writeFileSync(p, buffer);
  return p;
}
