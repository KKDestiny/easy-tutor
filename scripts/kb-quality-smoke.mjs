import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-kb-quality-'));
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

function throwsCode(fn, code, label) {
  try { fn(); } catch (e) {
    ok(e.code === code, label, `${e.code}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

const { db } = await import('../server/src/db.js');
const {
  addCardRef, createCard, markCardStale, publishCard, submitCard, syncAllSources,
} = await import('../server/src/kb/index.js');
const {
  coverageReport, createEvalCase, deleteEvalCase, listEvalCases, listEvalRuns, reviewQueue, runEvaluation,
} = await import('../server/src/kb/index.js');

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_quality', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 2, '[]',
    JSON.stringify({
      P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6。',
      P7: '练习：8+6，先想 8 加几等于 10，再把另一个数拆开。',
    }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_q1', 'tb_quality', '第一单元', '1', '9加几', 'P6', 'P6', 1);
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_q2', 'tb_quality', '第一单元', '2', '8加几', 'P7', 'P7', 2);
  syncAllSources();
  const chunks = db.prepare('SELECT * FROM kb_chunks ORDER BY lesson_id').all();
  ok(chunks.length >= 2, '教材块已生成');

  const coverage = coverageReport();
  ok(coverage.lessons >= 2, '覆盖率统计包含课时');
  ok(coverage.chunked >= 2 && coverage.chunkCoverage > 0, '统计有块的课时');
  ok(coverage.carded === 0 && coverage.cardGaps.length >= 2, '初始没有知识卡');
  ok(coverage.bySubject.some((row) => row.subject === '数学' && row.chunkCoverage > 0), '按学科统计覆盖');

  const card1 = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_q1',
    type: 'method', title: '凑十法', body: '先把 9 凑成 10。',
  }, 'teacher');
  addCardRef(card1.id, { chunkId: chunks.find((c) => c.lesson_id === 'ls_q1').id, quote: '先凑成十' });
  submitCard(card1.id, 'teacher');
  publishCard(card1.id, 'admin');
  const afterCard = coverageReport();
  ok(afterCard.carded >= 1 && afterCard.cards.published === 1, '发布知识卡后覆盖率更新');
  ok(afterCard.cardGaps.length < coverage.cardGaps.length, '卡片缺口减少');

  const reviewCard = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_q2',
    type: 'example', title: '8加6拆分', body: '把 6 分成 2 和 4。',
  }, 'teacher');
  addCardRef(reviewCard.id, { chunkId: chunks.find((c) => c.lesson_id === 'ls_q2').id, quote: '先想 8 加几等于 10' });
  submitCard(reviewCard.id, 'teacher');

  const staleCard = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_q1',
    type: 'exercise', title: '9加7练习', body: '9+7=16。',
  }, 'teacher');
  addCardRef(staleCard.id, { chunkId: chunks.find((c) => c.lesson_id === 'ls_q1').id, quote: '例如 9+7' });
  submitCard(staleCard.id, 'teacher');
  publishCard(staleCard.id, 'admin');
  markCardStale(staleCard.id);

  const dueCard = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_q1',
    type: 'concept', title: '凑十复习', body: '凑十法复习。',
  }, 'teacher');
  addCardRef(dueCard.id, { chunkId: chunks.find((c) => c.lesson_id === 'ls_q1').id, quote: '先凑成十' });
  submitCard(dueCard.id, 'teacher');
  publishCard(dueCard.id, 'admin');
  db.prepare("UPDATE kb_cards SET review_due_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(dueCard.id);

  const queue = reviewQueue();
  ok(queue.some((item) => item.id === reviewCard.id && item.status === 'review'), '审核中卡进入队列');
  ok(queue.some((item) => item.id === staleCard.id && item.status === 'stale'), '待更新卡进入队列');
  ok(queue.some((item) => item.id === dueCard.id && item.status === 'published'), '到期复审卡进入队列');
  ok(queue.every((item) => item.refCount > 0), '队列带引用计数');

  const chunk1 = chunks.find((c) => c.lesson_id === 'ls_q1');
  const good = createEvalCase({
    query: '9+7 怎么凑十', subject: '数学', grade: '一年级', expectedChunkId: chunk1.id, expectedPage: 'P6',
  });
  const lessonCase = createEvalCase({
    query: '9加7 进位', subject: '数学', grade: '一年级', lessonId: 'ls_q1',
  });
  const miss = createEvalCase({
    query: '9+7 怎么凑十', subject: '数学', grade: '一年级', expectedChunkId: 'missing_chunk',
  });
  ok(listEvalCases().length === 3, '评测用例可列出');
  throwsCode(() => createEvalCase({ query: '没有问题' }), 'expectation_required', '评测用例必须有期望');
  throwsCode(() => createEvalCase({ query: '' }), 'query_required', '评测问题不能为空');

  const run = runEvaluation();
  ok(run.caseCount === 3, '评测运行覆盖全部启用用例');
  ok(run.hitCount >= 2, '命中至少两条', `${run.hitCount}/${run.caseCount}`);
  ok(run.recallAt5 >= 0.66, 'recall@5 计算正确', String(run.recallAt5));
  ok(run.mrr > 0, 'MRR 计算正确', String(run.mrr));
  ok(run.details.some((item) => item.caseId === good.id && item.hit), '单条命中明细正确');
  ok(run.details.some((item) => item.caseId === miss.id && !item.hit), '未命中明细正确');
  const runs = listEvalRuns();
  ok(runs.length === 1 && runs[0].details.length === 3, '评测结果落库');

  ok(deleteEvalCase(miss.id), '可删除评测用例');
  ok(listEvalCases().length === 2, '删除后列表更新');
  ok(deleteEvalCase('missing') === false, '删除不存在用例返回 false');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
