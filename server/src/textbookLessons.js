/** 按目录同步课时：序号相同的课时复用原 ID，从而保留 children 的学习进度。 */
export function syncTextbookLessons(conn, textbookId, toc) {
  const existing = conn.prepare('SELECT id, seq FROM lessons WHERE textbook_id=?').all(textbookId);
  const bySeq = new Map(existing.map((row) => [Number(row.seq), row.id]));
  let seq = 0;
  for (const unit of toc || []) {
    for (const lesson of unit.ls || []) {
      seq += 1;
      const [from, to] = String(lesson.p || '').split('-');
      const pageFrom = from || '';
      const pageTo = to || from || '';
      const existingId = bySeq.get(seq);
      if (existingId) {
        conn.prepare(
          'UPDATE lessons SET unit=?, no=?, title=?, page_from=?, page_to=? WHERE id=?',
        ).run(unit.u, lesson.no, lesson.t, pageFrom, pageTo, existingId);
      } else {
        conn.prepare(
          'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
        ).run(`${textbookId}-${seq}`, textbookId, unit.u, lesson.no, lesson.t, pageFrom, pageTo, seq);
      }
    }
  }
  conn.prepare('DELETE FROM lessons WHERE textbook_id=? AND seq>?').run(textbookId, seq);
  return seq;
}
