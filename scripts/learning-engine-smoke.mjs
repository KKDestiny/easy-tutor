import assert from 'node:assert/strict';
import {
  classifyError, estimateMastery, gradeChoice, gradeOpenAnswer, masteryBand,
  normalizeChoice, reviewPriority, scheduleReview,
} from '../server/src/learning/index.js';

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

try {
  ok(masteryBand(0.9).key === 'mastered', '90% 为已掌握');
  ok(masteryBand(0.5).key === 'developing', '50% 为发展中');
  ok(masteryBand(0.1).key === 'unknown', '10% 为未建立');

  const firstWrong = estimateMastery({ outcome: 'wrong', evidenceType: 'practice', isNew: true });
  ok(firstWrong.mastery === 0, '首次答错掌握度为 0');
  const firstRight = estimateMastery({ outcome: 'correct', evidenceType: 'exam', isNew: true });
  ok(firstRight.mastery === 1, '首次考试答对掌握度为 100%');
  ok(firstRight.alpha > 0.3, '高权重证据更新更快');

  const raise = estimateMastery({ prior: 0.2, outcome: 'correct', evidenceType: 'practice' });
  ok(raise.mastery > 0.2 && raise.mastery < 1, '答对后掌握度上升但不跳到 100%', String(raise.mastery));
  const guided = estimateMastery({
    prior: 0.2, outcome: 'correct', evidenceType: 'practice', independence: false,
  });
  ok(guided.mastery < raise.mastery, '提示后做对的证据权重更低', `${guided.mastery} < ${raise.mastery}`);

  const up = scheduleReview({ outcome: 'correct', mastery: 0.4, previousIndex: 0, now: Date.UTC(2026, 0, 1) });
  ok(up.intervalIndex === 1 && up.intervalDays === 3, '答对后进入 3 天间隔');
  ok(up.dueAt.startsWith('2026-01-04'), '复习日期按 3 天计算', up.dueAt);
  const mastered = scheduleReview({ outcome: 'correct', mastery: 0.9, previousIndex: 1, lapses: 0 });
  ok(mastered.intervalIndex === 3 && mastered.intervalDays === 15, '高掌握度且无 lapse 跳级到 15 天');
  const lapse = scheduleReview({ outcome: 'wrong', mastery: 0.8, previousIndex: 4 });
  ok(lapse.intervalIndex === 0 && lapse.intervalDays === 1, '答错回到 1 天');
  const partial = scheduleReview({ outcome: 'partial', mastery: 0.5, previousIndex: 3 });
  ok(partial.intervalDays === 1 && partial.easeDelta < 0, '部分掌握回到 1 天并降低 ease');

  ok(reviewPriority({ mastery: 0.1, lapses: 2 }) > reviewPriority({ mastery: 0.9, lapses: 0 }), '薄弱项复习优先级更高');
  ok(reviewPriority({ mastery: 0.5, nextReviewAt: '2026-01-01T00:00:00Z', now: Date.UTC(2026, 0, 10) })
    > reviewPriority({ mastery: 0.5, nextReviewAt: '2026-01-20T00:00:00Z', now: Date.UTC(2026, 0, 10) }), '逾期项优先级更高');

  ok(normalizeChoice('B', 4) === 1, '字母选项 B 转为下标 1');
  ok(normalizeChoice(2, 4) === 2, '数字 2 按下标 2 处理');
  ok(normalizeChoice('', 4) === -1 && normalizeChoice('Z', 4) === -1, '空/越界选项返回 -1');
  const question = { options: JSON.stringify(['16', '15', '14', '13']), answer_idx: 0, tag: '20以内进位加法' };
  ok(gradeChoice(question, 'A').correct, '字母 A 判对');
  ok(!gradeChoice(question, 2).correct && gradeChoice(question, 2).chosen === 2, '错误选项判错并保留下标');
  ok(gradeChoice(question, '').blank, '空白作答标记 blank');

  ok(classifyError({ question, choice: 1, correct: false }) === 'calculation', '进位加法错因归为计算');
  ok(classifyError({ question: { tag: '应用题审题', options: '[]', answer_idx: 0 }, choice: 1 }) === 'comprehension', '应用题错因归为理解');
  ok(classifyError({ question: { tag: '概念认识', options: '[]', answer_idx: 0 }, choice: 1 }) === 'concept', '概念题错因归为概念');
  ok(classifyError({ question: { tag: '其他', options: '[]', answer_idx: 0 }, choice: 1 }) === 'procedure', '兜底错因为过程');
  ok(classifyError({ question, choice: '', correct: false }) === 'unanswered', '空白错因为未作答');
  ok(classifyError({ question, choice: 1, correct: true }) === '', '答对不产生错因');

  const open = gradeOpenAnswer({
    answer: '把 7 分成 1 和 6，9 加 1 等于 10，再加 6 等于 16。',
    rubric: [
      { label: '凑十', keywords: ['凑成十', '9 加 1', '9+1'], weight: 1 },
      { label: '结果', keywords: ['16'], weight: 1 },
      { label: '表达', keywords: ['因为', '所以'], weight: 0.5 },
    ],
  });
  ok(open.passed && open.score === 0.8, '开放题按 rubric 命中率判分', String(open.score));
  ok(open.details.find((d) => d.label === '表达')?.hit === false, '未命中的 rubric 明确标出');
  const empty = gradeOpenAnswer({ answer: '', rubric: [{ keywords: ['16'], weight: 1 }] });
  ok(empty.outcome === 'wrong' && empty.score === 0, '空答案开放题判错');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
}
