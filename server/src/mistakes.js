import { nowIso, uid } from './db.js';

function bookTitle(subject) {
  return `${subject || '综合'}错题集`;
}

export function ensureMistakeBook(conn, learner, subject) {
  const name = String(subject || '综合').slice(0, 20);
  const grade = String(learner.grade || '');
  const term = String(learner.term || '');
  let row = conn.prepare(
    'SELECT * FROM mistake_books WHERE learner_id=? AND subject=? AND grade=? AND term=?',
  ).get(learner.id, name, grade, term);
  if (row) return row;
  const now = nowIso();
  const id = uid('mb_');
  conn.prepare(
    `INSERT OR IGNORE INTO mistake_books(id,learner_id,subject,grade,term,title,cover,created_at,updated_at)
     VALUES(?,?,?,?,?,?,'',?,?)`,
  ).run(id, learner.id, name, grade, term, bookTitle(name), now, now);
  row = conn.prepare(
    'SELECT * FROM mistake_books WHERE learner_id=? AND subject=? AND grade=? AND term=?',
  ).get(learner.id, name, grade, term);
  return row;
}

/** 答错时自动归入对应学科、当前学期的错题集；同一道题只保留一条并累计次数。 */
export function recordWrongAnswer(conn, learner, question, choice) {
  if (!learner || !question) return null;
  const book = ensureMistakeBook(conn, learner, question.subject);
  if (!book) return null;
  const now = nowIso();
  const existing = conn.prepare(
    'SELECT * FROM mistake_entries WHERE book_id=? AND question_id=?',
  ).get(book.id, question.id);
  if (existing) {
    conn.prepare(
      `UPDATE mistake_entries SET chosen_idx=?, wrong_count=wrong_count+1, mastered=0,
         last_wrong_at=?, updated_at=? WHERE id=?`,
    ).run(Number(choice) || 0, now, now, existing.id);
  } else {
    conn.prepare(
      `INSERT INTO mistake_entries
        (id,book_id,learner_id,question_id,stem,options,answer_idx,chosen_idx,explanation,
         note,wrong_count,mastered,last_wrong_at,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,'',1,0,?,?,?)`,
    ).run(
      uid('me_'), book.id, learner.id, question.id, question.stem || '',
      question.options || '[]', Number(question.answer_idx) || 0,
      Number(choice) || 0, question.explanation || '', now, now, now,
    );
  }
  conn.prepare('UPDATE mistake_books SET updated_at=? WHERE id=?').run(now, book.id);
  return book;
}

/** 旧练习数据没有错题集记录，按当前年级/学期补建一次；已有条目不会覆盖。 */
export function backfillMistakeEntries(conn, learnerId) {
  const learner = conn.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
  if (!learner) return 0;
  const rows = conn.prepare(
    `SELECT q.*,
            (SELECT COUNT(*) FROM attempts a WHERE a.question_id=q.id AND a.correct=0) AS wrong_count,
            (SELECT a.choice FROM attempts a WHERE a.question_id=q.id AND a.correct=0
              ORDER BY a.created_at DESC LIMIT 1) AS last_choice,
            (SELECT a.created_at FROM attempts a WHERE a.question_id=q.id AND a.correct=0
              ORDER BY a.created_at DESC LIMIT 1) AS last_at
       FROM questions q
      WHERE q.learner_id=? AND q.lapses>0`,
  ).all(learnerId);
  let created = 0;
  for (const q of rows) {
    const book = ensureMistakeBook(conn, learner, q.subject);
    if (!book) continue;
    const exists = conn.prepare(
      'SELECT 1 FROM mistake_entries WHERE book_id=? AND question_id=?',
    ).get(book.id, q.id);
    if (exists) continue;
    const now = q.last_at || nowIso();
    conn.prepare(
      `INSERT INTO mistake_entries
        (id,book_id,learner_id,question_id,stem,options,answer_idx,chosen_idx,explanation,
         note,wrong_count,mastered,last_wrong_at,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,'',?,0,?,?,?)`,
    ).run(
      uid('me_'), book.id, learnerId, q.id, q.stem || '', q.options || '[]',
      Number(q.answer_idx) || 0, Number(q.last_choice) || 0, q.explanation || '',
      Math.max(1, Number(q.wrong_count) || 1), now, now, now,
    );
    created += 1;
  }
  return created;
}
