export const REVIEW_INTERVALS = [1, 3, 7, 15, 30, 60];

function clampIndex(value) {
  return Math.max(0, Math.min(REVIEW_INTERVALS.length - 1, Number(value) || 0));
}

/**
 * 间隔复习：答错回到 1 天；答对按既有间隔前进。
 * 掌握度高且没有 lapse 时允许跳一级，避免已经熟练的知识点被过度复习。
 */
export function scheduleReview({
  outcome = 'correct',
  mastery = 0,
  lapses = 0,
  previousIndex = 0,
  now = Date.now(),
} = {}) {
  const prior = clampIndex(previousIndex);
  const value = Math.max(0, Math.min(1, Number(mastery) || 0));
  let index = prior;
  let easeDelta = 0;

  if (outcome === 'correct') {
    index = prior + 1;
    if (value >= 0.8 && Number(lapses) === 0) index += 1;
    easeDelta = 0.05;
  } else if (outcome === 'partial') {
    index = 0;
    easeDelta = -0.05;
  } else {
    index = 0;
    easeDelta = -0.2;
  }

  index = clampIndex(index);
  const intervalDays = REVIEW_INTERVALS[index];
  const dueAt = new Date(Number(now) + intervalDays * 86400_000).toISOString();
  return {
    intervalDays,
    intervalIndex: index,
    dueAt,
    easeDelta,
    reason: outcome === 'correct' ? 'advance' : outcome === 'partial' ? 'partial_reset' : 'lapse_reset',
  };
}

/** 复习队列优先级：越薄弱、越逾期、错得越多，越靠前。 */
export function reviewPriority({ mastery = 0, nextReviewAt = '', lapses = 0, now = Date.now() } = {}) {
  const weak = 1 - Math.max(0, Math.min(1, Number(mastery) || 0));
  let overdue = 0;
  if (nextReviewAt) {
    const due = Date.parse(nextReviewAt);
    if (Number.isFinite(due)) overdue = Math.max(0, Math.min(30, (Number(now) - due) / 86400_000));
  }
  return Math.round((weak * 60 + overdue * 1.2 + Math.min(20, Number(lapses) * 4)) * 10) / 10;
}
