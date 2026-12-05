import fs from 'node:fs';
import { db } from './db.js';
import { resolveReadingPath } from './files.js';
import { parseReadingFile } from './readingImport.js';
import { looksGarbled } from './textEncoding.js';

/**
 * 旧版本把中文 TXT 一律按 UTF-8 读取，GBK 书会留下 U+FFFD 乱码章节。
 * 原文件仍在 data/reading 下，启动后在后台按正确编码重解析一次即可修复。
 * 只处理检测到乱码且保存了原文件的书，失败时保留原状，不阻塞服务启动。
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
    const sample = String(chapters[0]?.text || '');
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
  if (checked) console.log(`[reading] 乱码正文检查 ${checked} 本，修复 ${repaired} 本，跳过 ${skipped} 本`);
  return { checked, repaired, skipped };
}
