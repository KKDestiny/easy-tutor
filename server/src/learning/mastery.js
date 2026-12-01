import { OUTCOME_VALUE, evidenceWeight } from './models.js';

export function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

/**
 * 掌握度是“证据加权 EMA”，不是正确率：
 * - 考试/练习权重高于作业；
 * - 独立性低（提示后做对）时证据打折；
 * - 新知识点第一次作答直接作为初始值，避免从 0 慢慢爬。
 */
export function estimateMastery({
  prior = 0,
  outcome = 'wrong',
  evidenceType = 'practice',
  confidence = 0.7,
  independence = true,
  isNew = false,
} = {}) {
  const weight = evidenceWeight(evidenceType);
  const value = OUTCOME_VALUE[outcome] ?? 0;
  const independenceFactor = independence ? 1 : 0.5;
  const confidenceFactor = 0.6 + 0.4 * clamp(confidence, 0, 1);
  const alpha = clamp(Math.min(0.6, Math.max(0.15, weight * 0.35)) * independenceFactor * confidenceFactor, 0.05, 0.7);
  const mastery = isNew ? value : clamp(Number(prior) + alpha * (value - Number(prior)));
  return {
    mastery,
    alpha,
    weight,
    confidence: isNew ? clamp(weight * 0.35 * confidenceFactor) : null,
  };
}

/** 掌握度变化只用于展示趋势，不反向改历史证据。 */
export function masteryDelta(before, after) {
  const delta = Number(after) - Number(before);
  return Math.round(delta * 1000) / 1000;
}
