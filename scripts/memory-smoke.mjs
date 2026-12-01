import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-memory-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { db } = await import('../server/src/db.js');
const {
  learnerContext, listFacts, recordPracticeEvidence, saveContextPack, setFactStatus, upsertFact,
} = await import('../server/src/learner/memory.js');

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
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_mem', '小明', '小', '一年级', '上', '人教版', now);

  const wrong = recordPracticeEvidence({
    learnerId: 'lrn_mem',
    question: { id: 'q_1', subject: '数学', tag: '20以内进位加法', stem: '9+7=?' },
    correct: false,
    choice: 1,
  });
  ok(Boolean(wrong.eventId && wrong.evidenceId), '错误作答写入事件与证据');
  ok(wrong.errorType === 'calculation', '练习题错因分类为计算', wrong.errorType);
  ok(db.prepare('SELECT COUNT(*) AS c FROM learning_events WHERE learner_id=?').get('lrn_mem').c === 1, 'learning_events 1 条');
  ok(db.prepare('SELECT COUNT(*) AS c FROM learning_evidence WHERE learner_id=?').get('lrn_mem').c === 1, 'learning_evidence 1 条');

  let state = db.prepare('SELECT * FROM learner_skill_state WHERE learner_id=? AND skill=?')
    .get('lrn_mem', '20以内进位加法');
  ok(Boolean(state), '生成知识点状态');
  ok(Number(state.mastery) === 0, '首次答错 mastery=0');
  ok(JSON.parse(state.error_patterns).includes('calculation'), '记录错因');
  ok(Boolean(state.next_review_at), '安排下次复习');

  recordPracticeEvidence({
    learnerId: 'lrn_mem',
    question: { id: 'q_2', subject: '数学', tag: '20以内进位加法', stem: '8+6=?' },
    correct: true,
    choice: 0,
  });
  state = db.prepare('SELECT * FROM learner_skill_state WHERE learner_id=? AND skill=?')
    .get('lrn_mem', '20以内进位加法');
  ok(Number(state.mastery) > 0, '答对后 mastery 上升', String(state.mastery));
  ok(Number(state.evidence_count) === 2 && Number(state.correct_count) === 1, '证据/正确计数正确');

  const factCandidate = upsertFact({
    learnerId: 'lrn_mem', domain: 'preference', key: 'explanation_style',
    value: '先看例子再做题', confidence: 0.6, status: 'candidate', source: 'llm',
  });
  const factConfirmed = upsertFact({
    learnerId: 'lrn_mem', domain: 'habit', key: 'attention_span',
    value: '连续 15-20 分钟需要换活动', confidence: 0.8, status: 'confirmed', source: 'parent',
  });
  ok(Boolean(factCandidate && factConfirmed), '写入候选/已确认事实');
  const all = listFacts('lrn_mem');
  ok(all.length === 2, '事实列表 2 条');
  ok(listFacts('lrn_mem', { status: 'confirmed' }).length === 1, '可按状态过滤');

  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_mem');
  const ctx = learnerContext(learner, { type: 'tutoring' });
  ok(ctx.weakSkills.some((s) => s.skill === '20以内进位加法'), '上下文包含薄弱知识点');
  ok(ctx.skills.some((s) => s.band?.key === 'weak'), '知识点带掌握度分档');
  ok(ctx.skills.some((s) => Number(s.reviewPriority) > 0), '知识点带复习优先级');
  ok(ctx.facts.length === 1 && ctx.facts[0].key === 'attention_span', '上下文只使用已确认事实');
  ok(ctx.events.length === 2 && ctx.evidence.length === 2, '上下文包含事件与证据');

  ok(setFactStatus('lrn_mem', factCandidate, 'retired'), '可退休候选事实');
  ok(listFacts('lrn_mem', { status: 'retired' }).length === 1, '退休状态可查');

  const pack = saveContextPack('lrn_mem', 'tutoring', 'lesson_1', ctx);
  ok(Boolean(pack?.id && pack.hash && pack.tokenCount > 0), '上下文包可保存');
  ok(db.prepare('SELECT COUNT(*) AS c FROM context_packs WHERE learner_id=?').get('lrn_mem').c === 1, 'context_packs 落库');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
