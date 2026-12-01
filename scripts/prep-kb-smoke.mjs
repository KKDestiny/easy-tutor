import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-prepkb-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { db } = await import('../server/src/db.js');
const { syncAllSources } = await import('../server/src/kb/index.js');
const { augmentPrepContext, generatePrepByGrade, getLessonContextByGrade } = await import('../server/src/prep.js');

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

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_prep', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 2, '[]',
    JSON.stringify({
      P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6，9+1=10，10+6=16。',
      P7: '练习：8+6，先想 8 加几等于 10，再把另一个数拆开。',
      P8: '9加几练习：先凑十再算，注意进位。把 7 分成 1 和 6，先算 9+1=10。',
    }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_prep_1', 'tb_prep', '第一单元', '1', '9加几', 'P6', 'P7', 1);
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_prep_2', 'tb_prep', '第一单元', '2', '9加几练习', 'P8', 'P8', 2);
  db.prepare('INSERT INTO standards(id,ref,quote) VALUES(?,?,?)')
    .run('std_prep', '第一学段 数与代数', '能熟练口算20以内加减法，经历凑十的过程。');

  syncAllSources();
  const ctx = getLessonContextByGrade('一年级', '上', '人教版', 'ls_prep_1');
  ok(Boolean(ctx), '取到课时上下文');
  ok(ctx.pages.P6 && ctx.pages.P7, '课时原有页存在');
  ok(!ctx.pages.P8, '补充前不包含 P8');

  const augmented = augmentPrepContext(ctx);
  ok(augmented.pages.P8, 'KB 补充了同主题 P8');
  ok(Number(augmented.kbSupplement?.added) >= 1, '记录补充页数量', JSON.stringify(augmented.kbSupplement));
  ok(augmented.pages.P6 && augmented.pages.P7, '原有页未被覆盖');
  ok(augmented.pages.P8.includes('凑十'), '补充页原文正确');

  const noKb = augmentPrepContext({ lesson: { title: '完全无关主题', unit: '', book_subject: '数学', grade: '一年级', term: '上', edition: '人教版' }, pages: {} });
  ok(!noKb.kbSupplement || noKb.kbSupplement.added === 0, '无命中时不强行补充');

  const generated = await generatePrepByGrade({
    grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_prep_1',
  });
  ok(Boolean(generated?.card), '本地模板也能走补充后的上下文');
  ok(generated.card.citations.some((c) => c.page === 'P8'), '生成卡引用补充页 P8', JSON.stringify(generated.card.citations));

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
