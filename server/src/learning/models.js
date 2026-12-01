/**
 * 学习引擎的确定性部分：不依赖模型，可单独测试、可回放。
 * 掌握度、间隔复习、判分、错因分类都在这里，路由/记忆层只负责落库。
 */

export const EVIDENCE_WEIGHTS = {
  practice: 1,
  homework: 0.8,
  exam: 1.2,
  quiz: 1,
  explanation: 1,
  qa: 0,
};

export const OUTCOME_VALUE = {
  correct: 1,
  partial: 0.5,
  wrong: 0,
  asked: 0,
  unanswered: 0,
};

export const MASTERY_BANDS = [
  { min: 0.85, key: 'mastered', label: '已掌握' },
  { min: 0.65, key: 'secure', label: '较熟练' },
  { min: 0.45, key: 'developing', label: '发展中' },
  { min: 0.2, key: 'weak', label: '薄弱' },
  { min: 0, key: 'unknown', label: '未建立' },
];

export function masteryBand(mastery) {
  const value = Math.max(0, Math.min(1, Number(mastery) || 0));
  return MASTERY_BANDS.find((band) => value >= band.min) || MASTERY_BANDS[MASTERY_BANDS.length - 1];
}

export function evidenceWeight(type) {
  return EVIDENCE_WEIGHTS[type] ?? 0.5;
}
