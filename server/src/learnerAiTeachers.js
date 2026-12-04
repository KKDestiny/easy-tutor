import { db as activeDb, nowIso } from './db.js';
import { stageOfGrade } from './aiTeachers.js';

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

export function learnerEnabledSubjects(learner) {
  const subjects = parseJson(learner?.subjects, [])
    .filter((item) => item && item.on !== false)
    .map((item) => String(item.key || item.label || '').trim())
    .filter(Boolean);
  return [...new Set(subjects)];
}

export function availableTeachers(learner, subject, conn = activeDb) {
  const stage = stageOfGrade(learner?.grade);
  return conn.prepare(
    `SELECT *, CASE WHEN stage=? THEN 0 WHEN stage='all' THEN 1 ELSE 2 END AS stage_rank
       FROM ai_teacher_skills
      WHERE subject=? AND enabled=1
      ORDER BY stage_rank, source, created_at`,
  ).all(stage, String(subject || '')).map((row) => ({
    id: row.id,
    subject: row.subject,
    stage: row.stage || 'all',
    name: row.name,
    profession: row.profession || '',
    description: row.description || '',
    source: row.source,
    avatar: row.avatar || '',
    enabled: Boolean(row.enabled),
    stageMatch: row.stage === stage,
    allStages: row.stage === 'all',
  }));
}

function defaultTeacher(learner, subject, conn = activeDb) {
  const rows = availableTeachers(learner, subject, conn);
  return rows.find((row) => row.stageMatch) || rows.find((row) => row.allStages) || null;
}

function rowsFor(learnerId, subject, conn = activeDb) {
  return conn.prepare(
    `SELECT t.*, a.source AS assign_source, a.sort AS assign_sort
       FROM learner_ai_teachers a
       JOIN ai_teacher_skills t ON t.id=a.teacher_id
      WHERE a.learner_id=? AND a.subject=? AND t.enabled=1
      ORDER BY a.sort, t.created_at`,
  ).all(learnerId, String(subject || '')).map((row) => ({
    id: row.id,
    subject: row.subject,
    stage: row.stage || 'all',
    name: row.name,
    profession: row.profession || '',
    description: row.description || '',
    source: row.source,
    avatar: row.avatar || '',
    enabled: Boolean(row.enabled),
    assignSource: row.assign_source,
    systemPrompt: row.system_prompt || '',
    system_prompt: row.system_prompt || '',
    expertise: row.expertise || '{}',
  }));
}

function putOne(learnerId, subject, teacher, source, conn = activeDb) {
  const now = nowIso();
  conn.prepare(
    `INSERT INTO learner_ai_teachers(learner_id,subject,teacher_id,source,sort,created_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(learner_id,subject,teacher_id) DO UPDATE SET source=excluded.source`,
  ).run(learnerId, subject, teacher.id, source, 0, now);
}

/** 没有授权记录时，按孩子当前学段自动补一位；不覆盖家长已做的选择。 */
export function ensureLearnerAiTeachers(learner, conn = activeDb) {
  if (!learner?.id) return [];
  const subjects = learnerEnabledSubjects(learner);
  for (const subject of subjects) {
    if (rowsFor(learner.id, subject, conn).length) continue;
    const teacher = defaultTeacher(learner, subject, conn);
    if (teacher) putOne(learner.id, subject, teacher, 'auto', conn);
  }
  return listLearnerAiTeachers(learner, conn);
}

export function listLearnerAiTeachers(learner, conn = activeDb) {
  const subjects = learnerEnabledSubjects(learner);
  return {
    learnerId: learner.id,
    stage: stageOfGrade(learner.grade),
    grade: learner.grade,
    subjects: subjects.map((subject) => {
      const teachers = rowsFor(learner.id, subject, conn);
      return {
        subject,
        teachers,
        available: availableTeachers(learner, subject, conn),
        minimum: 1,
        satisfied: teachers.length >= 1,
      };
    }),
  };
}

export function setLearnerSubjectTeachers(learnerId, subject, teacherIds, conn = activeDb) {
  const learner = conn.prepare('SELECT * FROM learners WHERE id=?').get(String(learnerId || ''));
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const normalizedSubject = String(subject || '').trim();
  if (!normalizedSubject) throw fail('subject_required', '缺少学科');
  if (!learnerEnabledSubjects(learner).includes(normalizedSubject)) {
    throw fail('subject_not_enabled', '这个学科没有为孩子开启');
  }
  const ids = [...new Set((Array.isArray(teacherIds) ? teacherIds : []).map(String).filter(Boolean))];
  if (!ids.length) throw fail('teacher_required', '每个学科至少保留一位 AI 老师');
  const teachers = [];
  for (const id of ids) {
    const row = conn.prepare('SELECT * FROM ai_teacher_skills WHERE id=? AND enabled=1').get(id);
    if (!row) throw fail('teacher_not_found', 'AI 老师不存在或未启用');
    if (row.subject !== normalizedSubject) throw fail('teacher_subject_mismatch', 'AI 老师与学科不匹配');
    teachers.push(row);
  }
  conn.exec('BEGIN');
  try {
    conn.prepare('DELETE FROM learner_ai_teachers WHERE learner_id=? AND subject=?').run(learner.id, normalizedSubject);
    teachers.forEach((teacher, index) => {
      const now = nowIso();
      conn.prepare(
        `INSERT INTO learner_ai_teachers(learner_id,subject,teacher_id,source,sort,created_at)
         VALUES(?,?,?,?,?,?)`,
      ).run(learner.id, normalizedSubject, teacher.id, 'manual', index, now);
    });
    conn.exec('COMMIT');
  } catch (e) {
    try { conn.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  return listLearnerAiTeachers(learn(learnerId, conn), conn);
}

export function saveLearnerAssignments(learnerId, assignments = [], conn = activeDb) {
  const learner = conn.prepare('SELECT * FROM learners WHERE id=?').get(String(learnerId || ''));
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const list = Array.isArray(assignments) ? assignments : [];
  if (!list.length) throw fail('assignments_required', '缺少老师授权');
  const enabled = new Set(learnerEnabledSubjects(learner));
  const normalized = [];
  for (const item of list) {
    const subject = String(item?.subject || '').trim();
    if (!subject) throw fail('subject_required', '缺少学科');
    if (!enabled.has(subject)) throw fail('subject_not_enabled', '这个学科没有为孩子开启');
    const ids = [...new Set((Array.isArray(item?.teacherIds) ? item.teacherIds : []).map(String).filter(Boolean))];
    if (!ids.length) throw fail('teacher_required', '每个学科至少保留一位 AI 老师');
    const teachers = ids.map((id) => {
      const row = conn.prepare('SELECT * FROM ai_teacher_skills WHERE id=? AND enabled=1').get(id);
      if (!row) throw fail('teacher_not_found', 'AI 老师不存在或未启用');
      if (row.subject !== subject) throw fail('teacher_subject_mismatch', 'AI 老师与学科不匹配');
      return row;
    });
    normalized.push({ subject, teachers });
  }
  conn.exec('BEGIN');
  try {
    for (const item of normalized) {
      conn.prepare('DELETE FROM learner_ai_teachers WHERE learner_id=? AND subject=?').run(learner.id, item.subject);
      item.teachers.forEach((teacher, index) => {
        conn.prepare(
          `INSERT INTO learner_ai_teachers(learner_id,subject,teacher_id,source,sort,created_at)
           VALUES(?,?,?,?,?,?)`,
        ).run(learner.id, item.subject, teacher.id, 'manual', index, nowIso());
      });
    }
    conn.exec('COMMIT');
  } catch (e) {
    try { conn.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  return listLearnerAiTeachers(learn(learnerId, conn), conn);
}

function learn(learnerId, conn = activeDb) {
  return conn.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
}

export function isTeacherAuthorized(learnerId, subject, teacherId, conn = activeDb) {
  if (!teacherId) return false;
  return Boolean(conn.prepare(
    `SELECT 1 FROM learner_ai_teachers a JOIN ai_teacher_skills t ON t.id=a.teacher_id
      WHERE a.learner_id=? AND a.subject=? AND a.teacher_id=? AND t.enabled=1`,
  ).get(String(learnerId || ''), String(subject || ''), String(teacherId)));
}

export function pickAuthorizedTeacher(learner, subject, requestedId = '', conn = activeDb) {
  ensureLearnerAiTeachers(learner, conn);
  const rows = rowsFor(learner?.id, subject, conn);
  if (requestedId) {
    const hit = rows.find((row) => row.id === requestedId);
    return hit || null;
  }
  return rows[0] || null;
}

/**
 * 只检查“学段是否真的需要换老师”：
 * - 孩子学段没变 -> null
 * - 当前授权的老师仍覆盖新学段（例如全是 all） -> null
 * - 否则返回每个学科的建议替换目标，由家长确认。
 */
export function stageChangeFor(learner, newGrade, conn = activeDb) {
  const fromStage = stageOfGrade(learner?.grade);
  const toStage = stageOfGrade(newGrade);
  if (fromStage === toStage) return null;
  const changes = [];
  for (const subject of learnerEnabledSubjects(learner)) {
    const current = rowsFor(learner.id, subject, conn);
    if (!current.length) continue;
    const stale = current.filter((row) => row.stage !== toStage && row.stage !== 'all');
    if (!stale.length) continue;
    const available = availableTeachers({ ...learner, grade: newGrade }, subject, conn);
    const target = available.find((row) => row.stageMatch) || available.find((row) => row.allStages);
    if (!target) continue;
    const keepAll = current.filter((row) => row.stage === 'all');
    const next = [target, ...keepAll].filter((row, index, list) => list.findIndex((x) => x.id === row.id) === index);
    if (next.length === current.length && next.every((row, index) => row.id === current[index].id)) continue;
    changes.push({
      subject,
      from: current.map((row) => ({ id: row.id, name: row.name, stage: row.stage })),
      to: next.map((row) => ({ id: row.id, name: row.name, stage: row.stage })),
    });
  }
  if (!changes.length) return null;
  return {
    fromStage,
    toStage,
    fromGrade: learner.grade,
    toGrade: newGrade,
    changes,
    defaultAction: 'switch',
    canKeep: true,
  };
}

export function applyStageSwitch(learner, action = 'switch', conn = activeDb) {
  if (action !== 'switch') return listLearnerAiTeachers(learner, conn);
  const toStage = stageOfGrade(learner.grade);
  for (const subject of learnerEnabledSubjects(learner)) {
    const current = rowsFor(learner.id, subject, conn);
    if (!current.length) continue;
    const stale = current.filter((row) => row.stage !== toStage && row.stage !== 'all');
    if (!stale.length) continue;
    const available = availableTeachers(learner, subject, conn);
    const target = available.find((row) => row.stageMatch) || available.find((row) => row.allStages);
    if (!target) continue;
    const keepAll = current.filter((row) => row.stage === 'all');
    const next = [target, ...keepAll].filter((row, index, list) => list.findIndex((x) => x.id === row.id) === index);
    conn.exec('BEGIN');
    try {
      conn.prepare('DELETE FROM learner_ai_teachers WHERE learner_id=? AND subject=?').run(learner.id, subject);
      next.forEach((teacher, index) => {
        const now = nowIso();
        conn.prepare(
          `INSERT INTO learner_ai_teachers(learner_id,subject,teacher_id,source,sort,created_at)
           VALUES(?,?,?,?,?,?)`,
        ).run(learner.id, subject, teacher.id, 'stage_switch', index, now);
      });
      conn.exec('COMMIT');
    } catch (e) {
      try { conn.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  }
  return listLearnerAiTeachers(learner, conn);
}


/** 从老师卡片直接调整这个老师分配给哪些孩子。 */
export function setTeacherLearners({
  teacherId, learnerIds = [], tenantId = 'default', conn = activeDb,
} = {}) {
  const teacher = conn.prepare('SELECT * FROM ai_teacher_skills WHERE id=? AND enabled=1')
    .get(String(teacherId || ''));
  if (!teacher) throw fail('teacher_not_found', 'AI 老师不存在或未启用');
  const selected = new Set((Array.isArray(learnerIds) ? learnerIds : []).map(String).filter(Boolean));
  const learners = conn.prepare('SELECT * FROM learners WHERE tenant_id=? ORDER BY sort, created_at')
    .all(tenantId);
  const byId = new Map(learners.map((learner) => [learner.id, learner]));
  for (const id of selected) {
    if (!byId.has(id)) throw fail('learner_not_found', '孩子不存在');
  }
  const now = nowIso();
  conn.exec('BEGIN');
  try {
    for (const learner of learners) {
      const subjectEnabled = learnerEnabledSubjects(learner).includes(teacher.subject);
      const current = rowsFor(learner.id, teacher.subject, conn);
      const has = current.some((row) => row.id === teacher.id);
      const shouldHave = selected.has(learner.id);
      if (shouldHave && !subjectEnabled) {
        throw fail('subject_not_enabled', `${learner.name} 没有开启「${teacher.subject}」`);
      }
      if (shouldHave && !has) {
        conn.prepare(
          `INSERT INTO learner_ai_teachers(learner_id,subject,teacher_id,source,sort,created_at)
           VALUES(?,?,?,?,?,?)
           ON CONFLICT(learner_id,subject,teacher_id) DO UPDATE SET source=excluded.source`,
        ).run(learner.id, teacher.subject, teacher.id, 'manual', current.length, now);
      }
      if (!shouldHave && has) {
        if (current.length <= 1) {
          throw fail('teacher_required', `${learner.name} 的「${teacher.subject}」至少保留一位 AI 老师`);
        }
        conn.prepare(
          'DELETE FROM learner_ai_teachers WHERE learner_id=? AND subject=? AND teacher_id=?',
        ).run(learner.id, teacher.subject, teacher.id);
      }
    }
    conn.exec('COMMIT');
  } catch (e) {
    try { conn.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  const assignedLearners = conn.prepare(
    `SELECT a.learner_id AS id,l.name,l.grade,l.term,l.edition,l.disabled,l.initial,l.avatar,a.subject
       FROM learner_ai_teachers a JOIN learners l ON l.id=a.learner_id
      WHERE a.teacher_id=? AND l.tenant_id=?
      ORDER BY l.sort, l.created_at`,
  ).all(teacher.id, tenantId);
  const merged = [];
  for (const row of assignedLearners) {
    const hit = merged.find((item) => item.id === row.id);
    if (hit) hit.subjects.push(row.subject);
    else merged.push({
      id: row.id, name: row.name, grade: row.grade, term: row.term || '',
      edition: row.edition || '', disabled: Boolean(row.disabled),
      initial: row.initial || '', avatar: row.avatar || '', subjects: [row.subject],
    });
  }
  return { teacherId: teacher.id, assignedLearners: merged };
}

export function backfillLearnerAiTeachers(conn = activeDb) {
  const learners = conn.prepare('SELECT * FROM learners').all();
  for (const learner of learners) ensureLearnerAiTeachers(learner, conn);
  return learners.length;
}
