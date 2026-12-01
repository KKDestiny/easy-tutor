import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-hybrid-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

const { db } = await import('../server/src/db.js');
const { cosine, embedText } = await import('../server/src/kb/embeddings.js');
const { kbRetrieve, kbSearchDebug, kbStats, syncAllSources } = await import('../server/src/kb/index.js');

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_hybrid', '二年级', '上', '数学', '人教版', '二年级数学（上）', '2026', 2, '[]',
    JSON.stringify({
      P10: '认识乘法：相同加数连加可以用乘法表示。例如 3+3+3+3 可以写成 3×4。',
      P11: '乘法口诀：三四十二，表示 3 个 4 相加是 12。',
      P12: '认识方向：早晨面向太阳，前面是东，后面是西，左面是北，右面是南。',
    }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_hybrid_1', 'tb_hybrid', '第一单元', '1', '认识乘法', 'P10', 'P11', 1);
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_hybrid_2', 'tb_hybrid', '第二单元', '2', '认识方向', 'P12', 'P12', 2);
  const sync = syncAllSources();
  ok(sync.chunks >= 3, '教材块已生成', String(sync.chunks));
  const stats = kbStats();
  ok(stats.embeddings === stats.chunks, '每个教材块都有 embedding', `${stats.embeddings}/${stats.chunks}`);

  const a = embedText('相同加数连加可以用乘法表示');
  const b = embedText('相同加数连加可以用乘法表示');
  const c = embedText('早晨面向太阳前面是东');
  const d = embedText('完全无关的外星植物');
  ok(a.length === 256 && a.every((value) => Number.isFinite(value)), 'embedding 为 256 维有限数');
  ok(Math.abs(cosine(a, b) - 1) < 1e-9, '同一文本 embedding 完全一致');
  ok(cosine(a, c) < cosine(a, b), '相关文本相似度高于无关文本');
  ok(cosine(a, d) < 0.3, '无关文本相似度低', String(cosine(a, d)));

  const chunk = db.prepare("SELECT * FROM kb_chunks WHERE lesson_id='ls_hybrid_1' AND text LIKE '%3×4%' LIMIT 1").get();
  ok(Boolean(chunk), '找到乘法块');
  db.prepare('DELETE FROM kb_postings WHERE chunk_id=?').run(chunk.id);

  const hit = kbRetrieve('3+3+3+3 可以写成 3×4', {
    subject: '数学', grade: '二年级', term: '上', edition: '人教版',
  }, { usedIn: 'kb.hybrid', limit: 5 });
  ok(hit.items.some((item) => item.chunkId === chunk.id), '倒排缺失时仍能靠向量召回');
  const vectorOnly = hit.items.find((item) => item.chunkId === chunk.id);
  ok(vectorOnly.bm25Score === 0 && vectorOnly.vectorScore > 0.2, '向量召回路径生效', JSON.stringify({ b: vectorOnly.bm25Score, v: vectorOnly.vectorScore }));
  ok(hit.citations.some((item) => item.chunkId === chunk.id), '混合检索仍输出可回查引用');

  const debug = kbSearchDebug('乘法口诀 三四十二', { subject: '数学', grade: '二年级' }, { limit: 5 });
  ok(debug.items.some((item) => item.vectorScore > 0), '调试结果带向量分数');
  ok(debug.items.some((item) => item.bm25Score > 0), '调试结果带 BM25 分数', JSON.stringify(debug.items.map((i) => ({ id: i.chunkId, b: i.bm25Score, v: i.vectorScore, s: i.score }))));

  const unrelated = kbRetrieve('外星植物光合作用', { subject: '数学', grade: '二年级' }, { limit: 5 });
  ok(unrelated.items.length === 0, '向量阈值过滤无关查询');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
