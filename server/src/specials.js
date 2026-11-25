import { db } from './db.js';
import { bandForGrade } from './subjects.js';

export const SPECIAL_CATEGORIES = ['英语', '奥数', '写作', '物理', '科学', '综合'];
export const SPECIAL_LEVELS = ['基础', '进阶', '挑战'];

export function publicSpecial(row) {
  if (!row) return null;
  let goals = [];
  try { goals = JSON.parse(row.goals || '[]'); } catch { goals = []; }
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    band: row.band,
    level: row.level,
    summary: row.summary,
    goals: Array.isArray(goals) ? goals : [],
    content: row.content,
    practice: row.practice,
    done: row.progress_status === 'done',
    createdAt: row.created_at,
  };
}

/** 孩子所在学段的专项,附带本人完成状态 */
export function specialsForLearner(learnerId) {
  const learner = db.prepare('SELECT grade FROM learners WHERE id=?').get(learnerId);
  if (!learner) return [];
  return db.prepare(
    `SELECT m.*, p.status AS progress_status
       FROM special_modules m
       LEFT JOIN special_progress p ON p.module_id=m.id AND p.learner_id=?
      WHERE m.band=?
      ORDER BY m.sort, m.category, m.title`,
  ).all(learnerId, bandForGrade(learner.grade)).map(publicSpecial);
}

export function specialForLearner(learnerId, moduleId) {
  const learner = db.prepare('SELECT grade FROM learners WHERE id=?').get(learnerId);
  if (!learner) return null;
  const row = db.prepare(
    `SELECT m.*, p.status AS progress_status
       FROM special_modules m
       LEFT JOIN special_progress p ON p.module_id=m.id AND p.learner_id=?
      WHERE m.id=? AND m.band=?`,
  ).get(learnerId, moduleId, bandForGrade(learner.grade));
  return row ? publicSpecial(row) : null;
}
