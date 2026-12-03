import crypto from 'node:crypto';
import { db, nowIso, uid } from '../db.js';
import { classifyError, estimateMastery, masteryBand, reviewPriority, scheduleReview } from '../learning/index.js';

function jsonText(value, max = 100_000) {
  if (value == null) return '{}';
  let text;
  try { text = JSON.stringify(value); } catch { text = '{}'; }
  return text.length > max ? JSON.stringify({ truncated: true, preview: text.slice(0, max) }) : text;
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

export function recordLearningEvent({
  learnerId,
  type,
  subject = '',
  lessonId = '',
  objectType = '',
  objectId = '',
  payload = {},
  occurredAt = '',
} = {}) {
  if (!learnerId || !type) return null;
  const id = uid('le_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO learning_events(id,learner_id,type,subject,lesson_id,object_type,object_id,payload,occurred_at,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, learnerId, clean(type, 60), clean(subject, 40), clean(lessonId, 80),
    clean(objectType, 40), clean(objectId, 120), jsonText(payload), occurredAt || now, now,
  );
  return id;
}

const EVIDENCE_WEIGHTS = {
  practice: 1,
  homework: 0.8,
  exam: 1.2,
  quiz: 1,
  explanation: 1,
  qa: 0,
};

function nextReview(outcome, mastery) {  return scheduleReview({ outcome, mastery }).dueAt;
}

function updateSkillState({
  learnerId, skill, subject, outcome, errorType, evidenceType, independence = true, confidence = 0.7,
}) {
  const key = clean(skill, 120);
  if (!key) return null;
  const current = db.prepare('SELECT * FROM learner_skill_state WHERE learner_id=? AND skill=?').get(learnerId, key);
  const weight = EVIDENCE_WEIGHTS[evidenceType] ?? 0.5;
  const now = nowIso();
  if (!current) {
    const estimated = estimateMastery({
      outcome, evidenceType, independence, confidence, isNew: true,
    });
    const mastery = estimated.mastery;
    const patterns = errorType ? [clean(errorType, 60)] : [];
    db.prepare(
      `INSERT INTO learner_skill_state(
         learner_id,skill,subject,mastery,confidence,evidence_count,correct_count,error_patterns,
         last_practiced_at,next_review_at,updated_at
       ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      learnerId, key, clean(subject, 40), mastery, Math.min(1, weight * 0.35),
      1, outcome === 'correct' ? 1 : 0, JSON.stringify(patterns),
      now, nextReview(outcome, mastery), now,
    );
    return db.prepare('SELECT * FROM learner_skill_state WHERE learner_id=? AND skill=?').get(learnerId, key);
  }
  const estimated = estimateMastery({
    prior: current.mastery, outcome, evidenceType, independence, confidence, isNew: false,
  });
  const mastery = estimated.mastery;
  const patterns = parseJson(current.error_patterns, []);
  if (errorType && !patterns.includes(clean(errorType, 60))) patterns.push(clean(errorType, 60));
  const count = Number(current.evidence_count) + 1;
  db.prepare(
    `UPDATE learner_skill_state SET subject=?, mastery=?, confidence=?, evidence_count=?, correct_count=?,
       error_patterns=?, last_practiced_at=?, next_review_at=?, updated_at=? WHERE learner_id=? AND skill=?`,
  ).run(
    clean(subject, 40) || current.subject,
    mastery,
    Math.min(1, count / 5),
    count,
    Number(current.correct_count) + (outcome === 'correct' ? 1 : 0),
    JSON.stringify(patterns.slice(-10)),
    now,
    nextReview(outcome, mastery),
    now,
    learnerId,
    key,
  );
  return db.prepare('SELECT * FROM learner_skill_state WHERE learner_id=? AND skill=?').get(learnerId, key);
}

export function recordLearningEvidence({
  learnerId,
  type = 'practice',
  sourceId = '',
  skill = '',
  lessonId = '',
  subject = '',
  outcome = '',
  score = null,
  errorType = '',
  independence = true,
  confidence = 0.5,
  meta = {},
  occurredAt = '',
} = {}) {
  if (!learnerId) return null;
  const id = uid('lev_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO learning_evidence(
       id,learner_id,type,source_id,skill,lesson_id,subject,outcome,score,error_type,independence,confidence,meta,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, learnerId, clean(type, 40), clean(sourceId, 120), clean(skill, 120), clean(lessonId, 80),
    clean(subject, 40), clean(outcome, 20), score == null ? null : Number(score),
    clean(errorType, 60), independence ? 1 : 0, Math.max(0, Math.min(1, Number(confidence) || 0.5)),
    jsonText(meta), occurredAt || now,
  );
  if (skill) {
    updateSkillState({
      learnerId, skill, subject, outcome, errorType, evidenceType: type, independence, confidence,
    });
  }
  return id;
}

/** 练习提交时的便捷入口：写事件 + 证据 + 更新知识点状态。 */
export function recordPracticeEvidence({
  learnerId, question, correct, choice = null, errorType = '', occurredAt = '',
} = {}) {
  if (!learnerId || !question) return { eventId: null, evidenceId: null };
  const classified = correct ? '' : (errorType || classifyError({ question, choice, correct }));
  const eventId = recordLearningEvent({
    learnerId,
    type: 'practice.attempt',
    subject: question.subject || '',
    objectType: 'question',
    objectId: question.id || '',
    payload: { correct: Boolean(correct), choice, tag: question.tag || '', errorType: classified },
    occurredAt,
  });
  const evidenceId = recordLearningEvidence({
    learnerId,
    type: 'practice',
    sourceId: question.id || '',
    skill: question.tag || '',
    subject: question.subject || '',
    outcome: correct ? 'correct' : 'wrong',
    errorType: classified,
    independence: true,
    confidence: 0.7,
    meta: { choice, stem: String(question.stem || '').slice(0, 300) },
    occurredAt,
  });
  return { eventId, evidenceId, errorType: classified };
}

export function listFacts(learnerId, { status = '', domain = '' } = {}) {
  const clauses = ['learner_id=?'];
  const params = [learnerId];
  if (status) { clauses.push('status=?'); params.push(status); }
  if (domain) { clauses.push('domain=?'); params.push(domain); }
  return db.prepare(
    `SELECT * FROM learner_facts WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT 100`,
  ).all(...params).map((row) => ({
    id: row.id,
    domain: row.domain,
    key: row.key,
    value: row.value,
    confidence: Number(row.confidence) || 0,
    status: row.status,
    source: row.source,
    evidenceIds: parseJson(row.evidence_ids, []),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    updatedAt: row.updated_at,
  }));
}

export function upsertFact({
  learnerId, domain = 'preference', key, value = '', confidence = 0.5, status = 'candidate',
  source = '', evidenceIds = [],
} = {}) {
  if (!learnerId || !key) return null;
  const now = nowIso();
  const existing = db.prepare('SELECT * FROM learner_facts WHERE learner_id=? AND domain=? AND key=?')
    .get(learnerId, clean(domain, 40), clean(key, 80));
  if (existing) {
    db.prepare(
      `UPDATE learner_facts SET value=?, confidence=?, status=?, source=?, evidence_ids=?, last_seen_at=?, updated_at=?
       WHERE id=?`,
    ).run(
      clean(value, 1000), Math.max(0, Math.min(1, Number(confidence) || 0.5)),
      ['candidate', 'confirmed', 'retired'].includes(status) ? status : existing.status,
      clean(source, 60), JSON.stringify(evidenceIds || []), now, now, existing.id,
    );
    return existing.id;
  }
  const id = uid('lf_');
  db.prepare(
    `INSERT INTO learner_facts(
       id,learner_id,domain,key,value,confidence,status,source,evidence_ids,first_seen_at,last_seen_at,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, learnerId, clean(domain, 40), clean(key, 80), clean(value, 1000),
    Math.max(0, Math.min(1, Number(confidence) || 0.5)),
    ['candidate', 'confirmed', 'retired'].includes(status) ? status : 'candidate',
    clean(source, 60), JSON.stringify(evidenceIds || []), now, now, now, now,
  );
  return id;
}

export function setFactStatus(learnerId, factId, status) {
  if (!['candidate', 'confirmed', 'retired'].includes(status)) return false;
  return db.prepare(
    'UPDATE learner_facts SET status=?, updated_at=? WHERE id=? AND learner_id=?',
  ).run(status, nowIso(), factId, learnerId).changes > 0;
}

export function learnerContext(learner, task = {}) {
  if (!learner?.id) return null;
  const facts = listFacts(learner.id, { status: 'confirmed' });
  const skills = db.prepare(
    'SELECT * FROM learner_skill_state WHERE learner_id=? ORDER BY mastery ASC, updated_at DESC LIMIT 20',
  ).all(learner.id).map((row) => ({
    skill: row.skill,
    subject: row.subject,
    mastery: Number(row.mastery) || 0,
    band: masteryBand(row.mastery),
    confidence: Number(row.confidence) || 0,
    evidenceCount: Number(row.evidence_count) || 0,
    errorPatterns: parseJson(row.error_patterns, []),
    nextReviewAt: row.next_review_at,
    reviewPriority: reviewPriority({
      mastery: row.mastery, nextReviewAt: row.next_review_at,
    }),
  }));
  const events = db.prepare(
    'SELECT * FROM learning_events WHERE learner_id=? ORDER BY occurred_at DESC LIMIT 12',
  ).all(learner.id).map((row) => ({
    type: row.type,
    subject: row.subject,
    lessonId: row.lesson_id,
    payload: parseJson(row.payload, {}),
    occurredAt: row.occurred_at,
  }));
  const evidence = db.prepare(
    'SELECT * FROM learning_evidence WHERE learner_id=? ORDER BY created_at DESC LIMIT 12',
  ).all(learner.id).map((row) => ({
    id: row.id,
    type: row.type,
    skill: row.skill,
    subject: row.subject,
    outcome: row.outcome,
    errorType: row.error_type,
    createdAt: row.created_at,
  }));
  const progress = db.prepare(
    `SELECT p.updated_at, l.title, t.subject FROM progress p
       JOIN lessons l ON l.id=p.lesson_id JOIN textbooks t ON t.id=l.textbook_id
      WHERE p.learner_id=? ORDER BY p.updated_at DESC LIMIT 6`,
  ).all(learner.id);
  const weak = skills.filter((s) => s.mastery < 0.55).slice(0, 5);
  return {
    learner: {
      id: learner.id,
      name: learner.name,
      grade: learner.grade,
      term: learner.term,
      edition: learner.edition,
      aiProfile: learner.ai_profile || '',
    },
    task,
    facts,
    skills,
    weakSkills: weak,
    events,
    evidence,
    progress: progress.map((row) => ({ subject: row.subject, lesson: row.title, at: row.updated_at })),
  };
}

export function saveContextPack(learnerId, taskType, taskId, content) {
  if (!learnerId) return null;
  const text = jsonText(content);
  const hash = crypto.createHash('sha1').update(text).digest('hex');
  const id = uid('cp_');
  const now = nowIso();
  const expires = new Date(Date.now() + 86400_000).toISOString();
  db.prepare(
    `INSERT INTO context_packs(id,learner_id,task_type,task_id,hash,content,token_count,created_at,expires_at)
     VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run(id, learnerId, clean(taskType, 40), clean(taskId, 120), hash, text, Math.round(text.length / 4), now, expires);
  return { id, hash, tokenCount: Math.round(text.length / 4) };
}
