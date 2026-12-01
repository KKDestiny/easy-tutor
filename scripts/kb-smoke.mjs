import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-kb-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { db } = await import('../server/src/db.js');
const { kbRetrieve, kbStats, syncAllSources } = await import('../server/src/kb/index.js');
const { homeworkTutorContext, textbookGrounding } = await import('../server/src/homework.js');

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
    'tb_test', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 2, '[]',
    JSON.stringify({
      P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6，9+1=10，10+6=16。',
      P7: '练习：8+6，先想 8 加几等于 10，再把另一个数拆开。',
      P8: '认识钟表：钟面上有 12 个数字，分针走一圈是 60 分钟。',
    }),
    'test', 'ready', now,
  );
  db.prepare(
    'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
  ).run('ls_test_1', 'tb_test', '第一单元', '1', '9加几', 'P6', 'P7', 1);
  db.prepare(
    'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
  ).run('ls_test_2', 'tb_test', '第二单元', '2', '认识钟表', 'P8', 'P8', 2);
  db.prepare('INSERT INTO standards(id,ref,quote) VALUES(?,?,?)').run(
    'std_test', '第一学段 数与代数', '能熟练口算20以内加减法，经历凑十的过程。',
  );
  db.prepare(
    `INSERT INTO special_modules(id,title,category,band,level,summary,goals,content,practice,sort,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'sp_test', '英语自然拼读：短元音', '英语', '1-2 年级', '基础',
    '用短元音 a、e、i、o、u 拼读 CVC 单词。',
    JSON.stringify(['认识五个短元音', '能拆分辅音-元音-辅音']),
    '把单词拆成辅音 + 元音 + 辅音：c-a-t，b-e-d，p-i-g。先分开读，再连起来读。',
    '找出 5 个 CVC 单词，读给老师听。', 1, now,
  );

  const first = syncAllSources();
  ok(first.textbooks === 1, '同步 1 本教材');
  ok(first.chunks >= 3, '生成教材块', String(first.chunks));

  const stats = kbStats();
  ok(stats.sourcesTotal >= 2, '来源包含教材与课标', String(stats.sourcesTotal));
  ok(stats.chunks >= 3, '知识块已入库', String(stats.chunks));
  ok(stats.postings > 0, '倒排表已建立', String(stats.postings));

  const hit = kbRetrieve('9加7 怎么凑十 进位', {
    subject: '数学', grade: '一年级', term: '上', edition: '人教版',
  }, { usedIn: 'kb.smoke', limit: 5, budgetChars: 2000 });
  ok(hit.items.length > 0, '命中教材内容', String(hit.items.length));
  ok(hit.context.includes('9+7') || hit.context.includes('凑成十'), '上下文包含教材原文');
  ok(hit.citations.some((c) => c.locator?.page === 'P6'), '引用带页码 P6');
  ok(hit.citations.some((c) => c.lessonId === 'ls_test_1'), '引用带课时');

  const clock = kbRetrieve('分针走一圈是多少分钟', {
    subject: '数学', grade: '一年级', term: '上', edition: '人教版',
  }, { usedIn: 'kb.smoke', limit: 5 });
  ok(clock.items.length > 0, '第二个知识点可检索');
  ok(clock.context.includes('分针') || clock.context.includes('钟表'), '第二个知识点上下文正确');

  const special = kbRetrieve('自然拼读 短元音 CVC 单词', {
    subject: '英语', grade: '一年级', term: '上', edition: '人教版',
  }, { usedIn: 'kb.smoke', limit: 5 });
  ok(special.items.some((item) => item.kind === 'special'), '专项训练来源可检索');
  ok(special.context.includes('短元音') || special.context.includes('CVC'), '专项内容进入上下文');

  const miss = kbRetrieve('完全不存在的外星植物光合作用', {
    subject: '数学', grade: '一年级', term: '上', edition: '人教版',
  }, { usedIn: 'kb.smoke', limit: 5 });
  ok(miss.items.length === 0, '不相关查询返回空');
  ok(miss.context === '', '不相关查询上下文为空');

  const before = kbStats().chunks;
  const second = syncAllSources();
  ok(second.chunks === before, '重复同步不产生重复块', `${before} -> ${second.chunks}`);

  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_kb', '小明', '小', '一年级', '上', '人教版', now);
  db.prepare(
    `INSERT INTO homework_assignments(id,learner_id,subject,title,due_date,week_start,due_end,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run('hw_kb', 'lrn_kb', '数学', '9加几练习', '2026-12-01', '2026-12-01', '2026-12-01', now, now);
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_kb');
  const assignment = db.prepare('SELECT * FROM homework_assignments WHERE id=?').get('hw_kb');

  const grounding = textbookGrounding(db, learner, assignment, '9+7怎么算');
  ok(grounding.includes('凑成十') || grounding.includes('9+7'), '作业取料走 KB');
  const tutorContext = homeworkTutorContext(db, learner, assignment, '9+7怎么算');
  ok(tutorContext.includes('教材依据'), '作业辅导上下文包含教材依据');
  ok(tutorContext.includes('凑成十') || tutorContext.includes('9+7'), '作业辅导上下文包含教材原文');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
