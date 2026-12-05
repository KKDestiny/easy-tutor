import fs from 'node:fs';
import { db } from './db.js';
import { resolveReadingPath } from './files.js';
import { parseReadingFile } from './readingImport.js';
import { looksGarbled } from './textEncoding.js';

/**
 * 旧书正文修复：
 * 1. GBK 中文 TXT 曾被按 UTF-8 读取，留下 U+FFFD 乱码章节，按原文件重新解码分章。
 * 2. 扫描版 PDF 没有文字层，但旧版导入会生成一个空章节，清掉空章节让阅读器回退原文件。
 * 只处理有原文件的书，失败时保留原状，不阻塞服务启动。
 */
export async function repairGarbledReadingBooks() {
  let rows = [];
  try {
    rows = db.prepare(
      "SELECT id,title,chapters,file_path,file_type,file_name FROM reading_library WHERE file_path<>''",
    ).all();
  } catch {
    return { checked: 0, repaired: 0, skipped: 0 };
  }

  let checked = 0;
  let repaired = 0;
  let skipped = 0;
  for (const row of rows) {
    let chapters = [];
    try { chapters = JSON.parse(row.chapters || '[]'); } catch { chapters = []; }
    const emptyChapters = chapters.length > 0
      && chapters.every((chapter) => !String(chapter?.text || '').trim());
    const sample = String(chapters[0]?.text || '');

    if (emptyChapters) {
      checked += 1;
      db.prepare(
        "UPDATE reading_library SET chapters='[]', total=0, status='ready', excerpt='' WHERE id=?",
      ).run(row.id);
      db.prepare('UPDATE reading_progress SET chapter=0 WHERE book_id=?').run(row.id);
      repaired += 1;
      console.log(`[reading] 已清理空章节：${row.title}（回退原文件阅读）`);
      continue;
    }

    if (!looksGarbled(sample)) continue;
    checked += 1;
    const file = resolveReadingPath(row.file_path);
    if (!file) { skipped += 1; continue; }
    try {
      const parsed = await parseReadingFile(
        fs.readFileSync(file),
        row.file_name || file,
        row.file_type || '',
      );
      if (!parsed.chapters.length) { skipped += 1; continue; }
      const total = parsed.chapters.length;
      db.prepare(
        "UPDATE reading_library SET chapters=?, total=?, status='ready', excerpt=? WHERE id=?",
      ).run(
        JSON.stringify(parsed.chapters), total,
        String(parsed.chapters[0]?.text || '').slice(0, 300), row.id,
      );
      db.prepare(
        'UPDATE reading_progress SET chapter=MAX(0,MIN(chapter,?)) WHERE book_id=?',
      ).run(Math.max(0, total - 1), row.id);
      repaired += 1;
      console.log(`[reading] 已修复乱码正文：${row.title} → ${total} 章（${parsed.encoding || parsed.method}）`);
    } catch (e) {
      skipped += 1;
      console.warn(`[reading] 修复乱码正文失败「${row.title}」: ${e.message}`);
    }
  }
  if (checked) console.log(`[reading] 课外书正文检查 ${checked} 本，修复 ${repaired} 本，跳过 ${skipped} 本`);
  return { checked, repaired, skipped };
}
