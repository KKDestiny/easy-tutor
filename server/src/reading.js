import { db } from './db.js';
import { loadReadingAccessContext, canLearnerAccessBook } from './readingAccess.js';

/** 孩子作为共读成员可以读的书；共读本身即授权，不再要求单独的书本授权。 */
function coReadBookIds(learnerId) {
  try {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return new Set(db.prepare(
      `SELECT DISTINCT rb.book_id
         FROM reading_co_reads r
         JOIN reading_co_read_learners rl ON rl.co_read_id=r.id
         JOIN reading_co_read_books rb ON rb.co_read_id=r.id
        WHERE rl.learner_id=? AND r.status IN ('active','archived')
          AND (r.start_date='' OR r.start_date<=?)`,
    ).all(String(learnerId || ''), today).map((row) => row.book_id));
  } catch {
    return new Set();
  }
}

/** 某个孩子所在学段的公共书库 + 共读书目 + 这个孩子的独立进度 */
export function readingBooksForLearner(learnerId) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
  if (!learner) return [];
  const tenantId = learner.tenant_id || 'default';
  const ctx = loadReadingAccessContext(tenantId);
  const coReadIds = coReadBookIds(learnerId);
  return db.prepare(
    `SELECT b.*, COALESCE(p.chapter,0) AS progress_chapter, p.status AS progress_status,
            p.position_chapter AS position_chapter, p.page_index AS position_page,
            p.scroll_ratio AS position_ratio
       FROM reading_library b
       LEFT JOIN reading_progress p ON p.book_id=b.id AND p.learner_id=?
      WHERE b.tenant_id=?
      ORDER BY b.band, b.sort, b.title`,
  ).all(learnerId, tenantId).filter((book) => (
    coReadIds.has(book.id) || canLearnerAccessBook(learner, book, ctx)
  ));
}

export function publicReadingBook(b) {
  const chapters = JSON.parse(b.chapters || '[]');
  const total = Number(b.total) || chapters.length;
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    band: b.band,
    mode: b.mode,
    groupId: b.group_id || '',
    total,
    chapter: Number(b.progress_chapter) || 0,
    readingStatus: b.progress_status || 'reading',
    status: b.status,
    color: b.color,
    excerpt: b.excerpt,
    question: b.question,
    hasChapters: chapters.length > 0,
    chapterTitles: chapters.map((c) => c.title),
    fileType: b.file_type || '',
    fileName: b.file_name || '',
    hasFile: Boolean(b.file_path),
    // 自动保存的最后停留位置；与“已完成章数” chapter 分开。
    position: b.position_chapter !== null && b.position_chapter !== undefined
      && Number(b.position_chapter) >= 0 ? {
        chapter: Number(b.position_chapter),
        pageIndex: Number(b.position_page) || 0,
        scrollRatio: Number(b.position_ratio) || 0,
      } : null,
  };
}

/** 取书并校验是否属于孩子当前学段；共读成员可绕过单独授权。 */
export function readingBookForLearner(learnerId, bookId) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
  if (!learner) return null;
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(bookId);
  if (!book) return null;
  if ((book.tenant_id || 'default') !== (learner.tenant_id || 'default')) return null;
  if (!canLearnerAccessBook(learner, book) && !coReadBookIds(learnerId).has(book.id)) return null;
  return { learner, book };
}

/** 今日阅读任务:优先未读完的 ready 书;全部读完则不排阅读任务 */
export function nextReadingBook(learnerId) {
  const rows = readingBooksForLearner(learnerId);
  const ready = rows.filter((b) => b.status === 'ready');
  return ready.find((b) => (Number(b.progress_chapter) || 0) < (Number(b.total) || 0))
    || ready[0]
    || null;
}
