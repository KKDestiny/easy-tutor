import crypto from 'node:crypto';
import { feedbackSalt } from './school.js';

export const DEFAULT_FEEDBACK_QUESTIONS = [
  { key: 'clarity', text: '老师能把新知识讲到我听懂吗？', min: 1, max: 5 },
  { key: 'support', text: '我卡住时，老师会给我提示，而不是直接给答案吗？', min: 1, max: 5 },
  { key: 'fair', text: '老师会公平对待不同水平的学生吗？', min: 1, max: 5 },
  { key: 'pace', text: '课堂节奏和作业量对我来说合适吗？', min: 1, max: 5 },
  { key: 'resource', text: '课程资源和反馈能帮助我复习吗？', min: 1, max: 5 },
];

export function publicQuestions(value) {
  let rows = [];
  try { rows = JSON.parse(value || '[]'); } catch { rows = []; }
  if (!Array.isArray(rows) || !rows.length) return DEFAULT_FEEDBACK_QUESTIONS;
  return rows.slice(0, 12).map((q, i) => ({
    key: String(q?.key || `q${i + 1}`).slice(0, 30),
    text: String(q?.text || '').trim().slice(0, 200),
    min: Math.max(0, Number(q?.min) || 1),
    max: Math.min(10, Math.max(2, Number(q?.max) || 5)),
  })).filter((q) => q.text);
}

export function respondentHash(campaignId, learnerId) {
  return crypto.createHmac('sha256', feedbackSalt())
    .update(`${campaignId}:${learnerId}`)
    .digest('hex');
}

export function parseAnswers(value) {
  try {
    const rows = JSON.parse(value || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/** 汇总评教结果：按题目求平均分，并抽取匿名文字反馈。教师端与管理端共用，只保留这一处算法。 */
export function summarizeFeedback(questions, responseRows) {
  const byKey = {};
  for (const response of responseRows) {
    for (const answer of parseAnswers(response.answers)) {
      if (!answer?.key) continue;
      if (!byKey[answer.key]) byKey[answer.key] = { sum: 0, count: 0 };
      const value = Number(answer.value);
      if (Number.isFinite(value)) { byKey[answer.key].sum += value; byKey[answer.key].count += 1; }
    }
  }
  return {
    summary: questions.map((q) => ({
      key: q.key, text: q.text,
      average: byKey[q.key]?.count ? Math.round((byKey[q.key].sum / byKey[q.key].count) * 10) / 10 : null,
      count: byKey[q.key]?.count || 0,
    })),
    comments: responseRows.map((x) => x.comment).filter(Boolean).slice(0, 50),
  };
}
