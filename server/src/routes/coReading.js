import { Router } from 'express';
import { db, nowIso, uid } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { getAdminUser } from '../adminUsers.js';

const r = Router();
r.use(auth);

const COLORS = new Set(['blue', 'yellow', 'green', 'pink']);

function clean(value, max = 2000) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

function clampInt(value, min, max, fallback = 0) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampRatio(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dateKey(value) {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function dayDiff(fromKey, toKey) {
  const from = new Date(`${fromKey}T12:00:00`);
  const to = new Date(`${toKey}T12:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  return Math.round((to - from) / 86400000);
}

/** 共读频道的日期状态：未开始 / 进行中 / 已结束 / 已归档。 */
function roomSchedule(room) {
  const today = todayKey();
  const start = dateKey(room.start_date);
  const end = dateKey(room.end_date);
  if (room.status === 'archived') {
    return { dateStatus: 'archived', daysLeft: null, daysUntilStart: 0, canWriteNotes: true };
  }
  if (start && today < start) {
    return {
      dateStatus: 'upcoming',
      daysLeft: null,
      daysUntilStart: Math.max(1, dayDiff(today, start)),
      canWriteNotes: false,
    };
  }
  if (end && today > end) {
    return { dateStatus: 'ended', daysLeft: 0, daysUntilStart: 0, canWriteNotes: true };
  }
  return {
    dateStatus: 'active',
    daysLeft: end ? Math.max(0, dayDiff(today, end)) : null,
    daysUntilStart: 0,
    canWriteNotes: true,
  };
}

function roomTitle(room, books = []) {
  const title = clean(room.title, 80);
  if (title) return title;
  return books.length
    ? `${books.map((book) => `《${book.title}》`).join('')}共读`
    : '家庭共读';
}

function isParent(req) {
  return req.session?.role === 'parent';
}

function tenantOf(req) {
  return req.tenantId || 'default';
}

function parentProfile(req, profileId) {
  const id = String(profileId || '');
  if (!id) return null;
  return db.prepare('SELECT * FROM parent_profiles WHERE id=? AND tenant_id=?').get(id, tenantOf(req)) || null;
}

function learnerFor(req, explicit) {
  const id = req.session.role === 'learner' ? req.session.learner_id : String(explicit || '');
  if (!id || !canAccessLearner(req, id)) return null;
  return db.prepare('SELECT * FROM learners WHERE id=?').get(id) || null;
}

function roomAccess(req, roomId) {
  const room = db.prepare('SELECT * FROM reading_co_reads WHERE id=?').get(String(roomId || ''));
  if (!room) return null;
  const participants = roomLearners(room.id);
  if (!participants.length) return null;
  if (req.session.role === 'learner') {
    if (!participants.some((learner) => learner.id === req.session.learner_id)) return null;
    // 未开始的共读不向孩子开放房间和书内笔记；书架里已单独授权的书不受影响。
    return roomSchedule(room).dateStatus === 'upcoming' ? null : room;
  }
  if (req.session.role === 'parent' && participants.every((learner) => canAccessLearner(req, learner.id))) {
    return room;
  }
  return null;
}

function mapNote(row) {
  return {
    id: row.id,
    coReadId: row.co_read_id,
    bookId: row.book_id || '',
    chapterIndex: Number(row.chapter_index) || 0,
    chapterTitle: row.chapter_title || '',
    startOffset: Number(row.start_offset) || 0,
    endOffset: Number(row.end_offset) || 0,
    quote: row.quote || '',
    note: row.note || '',
    thought: row.thought || '',
    color: row.color || 'blue',
    authorKind: row.author_kind || 'parent',
    learnerId: row.learner_id || '',
    parentProfileId: row.parent_profile_id || '',
    authorName: row.author_name || '',
    authorAvatar: row.author_avatar || '',
    pageIndex: Number(row.page_index) || 0,
    scrollRatio: Number(row.scroll_ratio) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function profileView(row) {
  return {
    id: row.id,
    name: row.name,
    avatar: row.avatar || '',
    color: row.color || '',
    adminUserId: row.admin_user_id || '',
  };
}

function listProfiles(req, { selectableOnly = false } = {}) {
  return db.prepare(
    "SELECT * FROM parent_profiles WHERE tenant_id=? AND admin_user_id<>'' ORDER BY created_at, name",
  ).all(tenantOf(req)).map((row) => {
    const admin = getAdminUser(row.admin_user_id);
    if (!admin || (selectableOnly && admin.disabled)) return null;
    return {
      ...profileView(row),
      adminUserId: row.admin_user_id,
      disabled: Boolean(admin.disabled),
    };
  }).filter(Boolean);
}

function roomParents(roomId) {
  return db.prepare(
    `SELECT p.* FROM reading_co_read_parents cp
       JOIN parent_profiles p ON p.id = cp.parent_profile_id
      WHERE cp.co_read_id = ?
      ORDER BY cp.created_at, p.created_at, p.name`,
  ).all(String(roomId || '')).map(profileView);
}

function roomLearners(roomId) {
  return db.prepare(
    `SELECT l.* FROM reading_co_read_learners rl
       JOIN learners l ON l.id = rl.learner_id
      WHERE rl.co_read_id = ?
      ORDER BY rl.created_at, l.created_at, l.name`,
  ).all(String(roomId || ''));
}

function roomBooks(roomId) {
  return db.prepare(
    `SELECT b.* FROM reading_co_read_books rb
       JOIN reading_library b ON b.id = rb.book_id
      WHERE rb.co_read_id = ?
      ORDER BY rb.created_at, b.title`,
  ).all(String(roomId || ''));
}

function bookView(book) {
  if (!book) return null;
  const chapters = JSON.parse(book.chapters || '[]');
  return {
    id: book.id,
    title: book.title,
    author: book.author || '',
    total: Number(book.total) || chapters.length,
    chapterTitles: chapters.map((chapter) => String(chapter?.title || '')),
  };
}

/** 共读用的书只要求已解析出章节，不再要求每个孩子单独授权。 */
function bookForRoom(bookId, tenantId = '') {
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(String(bookId || ''));
  if (!book || (tenantId && (book.tenant_id || 'default') !== tenantId)) return null;
  if (book.status !== 'ready') return null;
  const chapters = JSON.parse(book.chapters || '[]');
  if (!chapters.length) return null;
  return { book, chapters };
}

function learnerView(learner, progress = null) {
  if (!learner) return null;
  return {
    id: learner.id,
    name: learner.name,
    avatar: learner.avatar || '',
    initial: Array.from(learner.name || '')[0] || '学',
    progress,
  };
}

function learnerProgress(learnerId, bookId, total) {
  const progress = db.prepare(
    `SELECT chapter,status,position_chapter FROM reading_progress
      WHERE learner_id=? AND book_id=?`,
  ).get(learnerId, bookId);
  const positionChapter = progress?.position_chapter;
  const chapterIndex = positionChapter !== null && positionChapter !== undefined
    && Number(positionChapter) >= 0
    ? Number(positionChapter)
    : Math.min(Math.max(0, Number(progress?.chapter) || 0), Math.max(0, total - 1));
  return {
    chapterIndex,
    percent: total ? Math.round(((chapterIndex + 1) / total) * 100) : 0,
    status: progress?.status || 'reading',
  };
}

/** 家长在某本书上的阅读进度；没有记录返回 null（还没开始读）。 */
function parentProgress(coReadId, profileId, bookId) {
  const row = db.prepare(
    `SELECT chapter_index, percent, page_index, scroll_ratio, updated_at FROM reading_co_read_parent_progress
      WHERE co_read_id=? AND parent_profile_id=? AND book_id=?`,
  ).get(coReadId, profileId, bookId);
  if (!row) return null;
  return {
    chapterIndex: Number(row.chapter_index) || 0,
    percent: Number(row.percent) || 0,
    pageIndex: Number(row.page_index) || 0,
    scrollRatio: Number(row.scroll_ratio) || 0,
    updatedAt: row.updated_at,
  };
}

function roomPayload(req, room, preferredBookId = '') {
  const participants = roomLearners(room.id);
  const bookRows = roomBooks(room.id);
  if (!participants.length || !bookRows.length) return null;
  const currentRow = bookRows.find((item) => item.id === preferredBookId)
    || bookRows.find((item) => item.id === room.book_id)
    || bookRows[0];
  const current = bookView(currentRow);
  const books = bookRows.map(bookView);
  const notes = db.prepare(
    `SELECT * FROM reading_co_read_notes
      WHERE co_read_id=? AND book_id=? ORDER BY chapter_index, start_offset, created_at`,
  ).all(room.id, currentRow.id).map(mapNote);
  let parents = roomParents(room.id);
  if (!parents.length && room.created_by_profile_id) {
    const creator = db.prepare('SELECT * FROM parent_profiles WHERE id=?').get(room.created_by_profile_id);
    if (creator) parents = [profileView(creator)];
  }
  parents = parents.map((profile) => ({
    ...profile,
    progress: parentProgress(room.id, profile.id, currentRow.id),
    lastBookId: db.prepare(
      `SELECT book_id FROM reading_co_read_parent_progress
        WHERE co_read_id=? AND parent_profile_id=?
        ORDER BY updated_at DESC LIMIT 1`,
    ).get(room.id, profile.id)?.book_id || '',
  }));
  const learners = participants.map((participant) => learnerView(
    participant,
    learnerProgress(participant.id, currentRow.id, current.total),
  ));
  const primary = learners.find((item) => item.id === room.learner_id) || learners[0];
  // 孩子端用它渲染笔记作者；家长端没有“当前孩子”，沿用房间的主孩子。
  const self = req.session?.role === 'learner'
    ? (learners.find((item) => item.id === req.session.learner_id) || null)
    : null;
  const schedule = roomSchedule(room);
  return {
    room: {
      id: room.id,
      title: roomTitle(room, bookRows),
      status: room.status,
      dateStatus: schedule.dateStatus,
      startDate: dateKey(room.start_date),
      endDate: dateKey(room.end_date),
      daysLeft: schedule.daysLeft,
      daysUntilStart: schedule.daysUntilStart,
      canWriteNotes: schedule.canWriteNotes,
      createdByProfileId: room.created_by_profile_id || '',
      createdAt: room.created_at,
      updatedAt: room.updated_at,
    },
    book: current,
    books,
    learner: self || primary,
    learners,
    childProgress: primary.progress,
    profiles: listProfiles(req),
    parents,
    notes,
  };
}

/* ---------- 共读家长身份 ---------- */
r.get('/parent-profiles', (req, res) => {
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  res.json({ items: listProfiles(req, { selectableOnly: true }) });
});

/* ---------- 共读房间 ---------- */
r.get('/co-reads', (req, res) => {
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  const learnerId = String(req.query?.learnerId || '');
  if (learnerId && !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  const status = ['active', 'archived'].includes(String(req.query?.status || ''))
    ? String(req.query.status)
    : '';
  const rows = db.prepare(
    `SELECT r.*, b.title AS book_title, b.author AS book_author, b.total AS book_total,
            b.file_type AS book_file_type,
            l.name AS learner_name, l.avatar AS learner_avatar,
            p.name AS creator_name, p.avatar AS creator_avatar,
            (SELECT COUNT(*) FROM reading_co_read_notes n WHERE n.co_read_id=r.id) AS note_count,
            (SELECT MAX(n.created_at) FROM reading_co_read_notes n WHERE n.co_read_id=r.id) AS last_note_at,
            (SELECT COUNT(*) FROM reading_co_read_parents cp WHERE cp.co_read_id=r.id) AS parent_count,
            (SELECT group_concat(p2.name, '、')
               FROM reading_co_read_parents cp2
               JOIN parent_profiles p2 ON p2.id=cp2.parent_profile_id
              WHERE cp2.co_read_id=r.id) AS parent_names,
            (SELECT COUNT(*) FROM reading_co_read_learners rl WHERE rl.co_read_id=r.id) AS learner_count,
            (SELECT group_concat(l2.name, '、')
               FROM reading_co_read_learners rl2
               JOIN learners l2 ON l2.id=rl2.learner_id
              WHERE rl2.co_read_id=r.id) AS learner_names,
            (SELECT COUNT(*) FROM reading_co_read_books rb WHERE rb.co_read_id=r.id) AS book_count,
            (SELECT group_concat(b2.title, '、')
               FROM reading_co_read_books rb2
               JOIN reading_library b2 ON b2.id=rb2.book_id
              WHERE rb2.co_read_id=r.id) AS book_titles
       FROM reading_co_reads r
       JOIN reading_library b ON b.id=r.book_id
       JOIN learners l ON l.id=r.learner_id
       LEFT JOIN parent_profiles p ON p.id=r.created_by_profile_id
      WHERE r.tenant_id=?
        ${status ? 'AND r.status=?' : ''}
        ${learnerId ? 'AND EXISTS (SELECT 1 FROM reading_co_read_learners rlf WHERE rlf.co_read_id=r.id AND rlf.learner_id=?)' : ''}
      ORDER BY r.status='active' DESC, COALESCE(last_note_at, r.updated_at) DESC`,
  ).all(...[tenantOf(req), ...(status ? [status] : []), ...(learnerId ? [learnerId] : [])]);
  res.json({
    items: rows.map((row) => {
      const schedule = roomSchedule(row);
      return {
        id: row.id,
        title: row.title || row.book_titles || row.book_title || '家庭共读',
        status: row.status || 'active',
        dateStatus: schedule.dateStatus,
        startDate: dateKey(row.start_date),
        endDate: dateKey(row.end_date),
        daysLeft: schedule.daysLeft,
        daysUntilStart: schedule.daysUntilStart,
        canWriteNotes: schedule.canWriteNotes,
        learnerId: row.learner_id,
        learnerName: row.learner_name || '',
        learnerAvatar: row.learner_avatar || '',
        learnerInitial: Array.from(row.learner_name || '')[0] || '学',
        learnerCount: Number(row.learner_count) || 0,
        learnerNames: row.learner_names || row.learner_name || '',
        bookId: row.book_id,
        bookTitle: row.book_title || '',
        bookAuthor: row.book_author || '',
        bookCount: Number(row.book_count) || 0,
        bookTitles: row.book_titles || row.book_title || '',
        total: Number(row.book_total) || 0,
        noteCount: Number(row.note_count) || 0,
        parentCount: Number(row.parent_count) || (row.creator_name ? 1 : 0),
        parentNames: row.parent_names || row.creator_name || '',
        lastNoteAt: row.last_note_at || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        creatorName: row.creator_name || '',
        creatorAvatar: row.creator_avatar || '',
        creatorProfileId: row.created_by_profile_id || '',
      };
    }),
  });
});

r.post('/co-reads', (req, res) => {
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  const rawLearnerIds = Array.isArray(req.body?.learnerIds)
    ? req.body.learnerIds
    : [req.body?.learnerId];
  const learnerIds = [...new Set(rawLearnerIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!learnerIds.length) {
    return res.status(400).json({ error: 'learner_required', message: '请先选择至少一个孩子' });
  }
  const selectedLearners = [];
  for (const id of learnerIds) {
    const learner = learnerFor(req, id);
    if (!learner) {
      return res.status(404).json({ error: 'learner_not_found', message: '孩子不存在或无权访问' });
    }
    selectedLearners.push(learner);
  }
  const rawBookIds = Array.isArray(req.body?.bookIds)
    ? req.body.bookIds
    : [req.body?.bookId];
  const bookIds = [...new Set(rawBookIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!bookIds.length) {
    return res.status(400).json({ error: 'book_required', message: '请先选择至少一本书' });
  }
  const selectedBooks = [];
  for (const id of bookIds) {
    const bookHit = bookForRoom(id, tenantOf(req));
    if (!bookHit) {
      return res.status(404).json({ error: 'book_not_found', message: '这本书还没有解析出可读章节' });
    }
    selectedBooks.push(bookHit);
  }
  const rawIds = Array.isArray(req.body?.parentProfileIds)
    ? req.body.parentProfileIds
    : [req.body?.parentProfileId];
  const parentIds = [...new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!parentIds.length) {
    return res.status(400).json({ error: 'parent_profile_required', message: '请先选择至少一位共读家长' });
  }
  const selectedProfiles = [];
  for (const id of parentIds) {
    const profile = parentProfile(req, id);
    const admin = profile?.admin_user_id ? getAdminUser(profile.admin_user_id) : null;
    if (!profile || !admin || admin.disabled) {
      return res.status(400).json({ error: 'parent_profile_not_found', message: '共读家长账号不存在、已停用或已删除' });
    }
    selectedProfiles.push(profile);
  }
  const owner = selectedLearners[0];
  const primaryBook = selectedBooks[0].book;
  const startDate = dateKey(req.body?.startDate) || todayKey();
  const endDate = dateKey(req.body?.endDate);
  if (endDate && endDate < startDate) {
    return res.status(400).json({ error: 'bad_dates', message: '结束日期不能早于开始日期' });
  }
  const title = clean(req.body?.title, 80) || roomTitle({}, selectedBooks.map((item) => item.book));
  let existing = db.prepare(
    'SELECT * FROM reading_co_reads WHERE learner_id=? AND book_id=?',
  ).get(owner.id, primaryBook.id);
  if (!existing) {
    // 同一批书已经有这位孩子参与过共读时，优先复用那个房间，把新选择的书合并进去。
    const bookPlaceholders = selectedBooks.map(() => '?').join(',');
    existing = db.prepare(
      `SELECT r.* FROM reading_co_reads r
         JOIN reading_co_read_learners rl ON rl.co_read_id=r.id
         JOIN reading_co_read_books rb ON rb.co_read_id=r.id
        WHERE rl.learner_id=? AND rb.book_id IN (${bookPlaceholders})
        ORDER BY r.updated_at DESC LIMIT 1`,
    ).get(owner.id, ...selectedBooks.map((item) => item.book.id));
  }
  const now = nowIso();
  let roomId = existing?.id;
  const addParent = db.prepare(
    'INSERT OR IGNORE INTO reading_co_read_parents(co_read_id,parent_profile_id,created_at) VALUES(?,?,?)',
  );
  const addLearner = db.prepare(
    'INSERT OR IGNORE INTO reading_co_read_learners(co_read_id,learner_id,created_at) VALUES(?,?,?)',
  );
  const addBook = db.prepare(
    'INSERT OR IGNORE INTO reading_co_read_books(co_read_id,book_id,created_at) VALUES(?,?,?)',
  );
  db.exec('BEGIN');
  try {
    if (existing) {
      db.prepare(
        `UPDATE reading_co_reads
            SET status='active', updated_at=?, title=?, start_date=?, end_date=?,
                created_by_profile_id=CASE WHEN created_by_profile_id='' THEN ? ELSE created_by_profile_id END
          WHERE id=?`,
      ).run(now, title, startDate, endDate, selectedProfiles[0].id, existing.id);
      if (existing.learner_id !== owner.id) {
        // 复用了其他孩子发起过的房间时，把主孩子改成本次选择的第一位。
        db.prepare('UPDATE reading_co_reads SET learner_id=? WHERE id=?').run(owner.id, existing.id);
      }
      if (existing.book_id !== primaryBook.id) {
        db.prepare('UPDATE reading_co_reads SET book_id=? WHERE id=?').run(primaryBook.id, existing.id);
      }
      // 重新进入房间时，以本次选择的家长、孩子和书籍名单为准，避免参与成员越积越多。
      db.prepare('DELETE FROM reading_co_read_parents WHERE co_read_id=?').run(existing.id);
      db.prepare('DELETE FROM reading_co_read_learners WHERE co_read_id=?').run(existing.id);
      db.prepare('DELETE FROM reading_co_read_books WHERE co_read_id=?').run(existing.id);
    } else {
      roomId = uid('cr_');
      db.prepare(
        `INSERT INTO reading_co_reads(
           id,tenant_id,learner_id,book_id,title,start_date,end_date,
           created_by_profile_id,status,created_at,updated_at
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        roomId, tenantOf(req), owner.id, primaryBook.id, title, startDate, endDate,
        selectedProfiles[0].id, 'active', now, now,
      );
    }
    for (const profile of selectedProfiles) addParent.run(roomId, profile.id, now);
    for (const learner of selectedLearners) addLearner.run(roomId, learner.id, now);
    for (const item of selectedBooks) addBook.run(roomId, item.book.id, now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  const room = db.prepare('SELECT * FROM reading_co_reads WHERE id=?').get(roomId);
  res.status(existing ? 200 : 201).json({ ...roomPayload(req, room), reused: Boolean(existing) });
});

/** 编辑共读频道：标题、起止日期、家长、孩子和书籍。 */
r.patch('/co-reads/:id', (req, res) => {
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });

  const existingLearnerIds = roomLearners(room.id).map((learner) => learner.id);
  const existingBookIds = roomBooks(room.id).map((book) => book.id);
  const existingParentIds = roomParents(room.id).map((profile) => profile.id);

  const rawLearnerIds = Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : existingLearnerIds;
  const learnerIds = [...new Set(rawLearnerIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!learnerIds.length) {
    return res.status(400).json({ error: 'learner_required', message: '请先选择至少一个孩子' });
  }
  const selectedLearners = [];
  for (const id of learnerIds) {
    const learner = learnerFor(req, id);
    if (!learner) return res.status(404).json({ error: 'learner_not_found', message: '孩子不存在或无权访问' });
    selectedLearners.push(learner);
  }

  const rawBookIds = Array.isArray(req.body?.bookIds) ? req.body.bookIds : existingBookIds;
  const bookIds = [...new Set(rawBookIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!bookIds.length) {
    return res.status(400).json({ error: 'book_required', message: '请先选择至少一本书' });
  }
  const selectedBooks = [];
  for (const id of bookIds) {
    const bookHit = bookForRoom(id, tenantOf(req));
    if (!bookHit) return res.status(404).json({ error: 'book_not_found', message: '这本书还没有解析出可读章节' });
    selectedBooks.push(bookHit);
  }

  const rawParentIds = Array.isArray(req.body?.parentProfileIds) ? req.body.parentProfileIds : existingParentIds;
  const parentIds = [...new Set(rawParentIds.map((id) => String(id || '').trim()).filter(Boolean))];
  if (!parentIds.length) {
    return res.status(400).json({ error: 'parent_profile_required', message: '请先选择至少一位共读家长' });
  }
  const selectedProfiles = [];
  for (const id of parentIds) {
    const profile = parentProfile(req, id);
    const admin = profile?.admin_user_id ? getAdminUser(profile.admin_user_id) : null;
    if (!profile || !admin || admin.disabled) {
      return res.status(400).json({ error: 'parent_profile_not_found', message: '共读家长账号不存在、已停用或已删除' });
    }
    selectedProfiles.push(profile);
  }

  const rawStart = req.body?.startDate;
  const startDate = rawStart !== undefined ? dateKey(rawStart) : (dateKey(room.start_date) || todayKey());
  if (!startDate) {
    return res.status(400).json({ error: 'bad_start_date', message: '开始日期格式不正确' });
  }
  const rawEnd = req.body?.endDate;
  const endDate = rawEnd !== undefined ? dateKey(rawEnd) : dateKey(room.end_date);
  if (rawEnd !== undefined && String(rawEnd || '').trim() && !endDate) {
    return res.status(400).json({ error: 'bad_end_date', message: '结束日期格式不正确' });
  }
  if (endDate && endDate < startDate) {
    return res.status(400).json({ error: 'bad_dates', message: '结束日期不能早于开始日期' });
  }

  const owner = selectedLearners[0];
  const primaryBook = selectedBooks[0].book;
  const title = clean(req.body?.title, 80) || roomTitle({}, selectedBooks.map((item) => item.book));
  const conflict = db.prepare(
    'SELECT 1 FROM reading_co_reads WHERE learner_id=? AND book_id=? AND id<>?',
  ).get(owner.id, primaryBook.id, room.id);
  if (conflict) {
    return res.status(409).json({
      error: 'room_conflict',
      message: '同一本书已经有这个孩子的共读频道，请调整第一个孩子或书籍',
    });
  }

  const now = nowIso();
  const addParent = db.prepare(
    'INSERT OR IGNORE INTO reading_co_read_parents(co_read_id,parent_profile_id,created_at) VALUES(?,?,?)',
  );
  const addLearner = db.prepare(
    'INSERT OR IGNORE INTO reading_co_read_learners(co_read_id,learner_id,created_at) VALUES(?,?,?)',
  );
  const addBook = db.prepare(
    'INSERT OR IGNORE INTO reading_co_read_books(co_read_id,book_id,created_at) VALUES(?,?,?)',
  );
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE reading_co_reads
          SET title=?, start_date=?, end_date=?, learner_id=?, book_id=?, updated_at=?
        WHERE id=?`,
    ).run(title, startDate, endDate, owner.id, primaryBook.id, now, room.id);
    db.prepare('DELETE FROM reading_co_read_parents WHERE co_read_id=?').run(room.id);
    db.prepare('DELETE FROM reading_co_read_learners WHERE co_read_id=?').run(room.id);
    db.prepare('DELETE FROM reading_co_read_books WHERE co_read_id=?').run(room.id);
    for (const profile of selectedProfiles) addParent.run(room.id, profile.id, now);
    for (const learner of selectedLearners) addLearner.run(room.id, learner.id, now);
    for (const item of selectedBooks) addBook.run(room.id, item.book.id, now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  const fresh = db.prepare('SELECT * FROM reading_co_reads WHERE id=?').get(room.id);
  res.json(roomPayload(req, fresh));
});

r.get('/co-reads/by-book/:bookId', (req, res) => {
  let learner = null;
  if (req.session.role === 'learner') {
    learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.session.learner_id);
  } else {
    learner = learnerFor(req, req.query?.learnerId);
  }
  if (!learner) return res.status(403).json({ error: 'forbidden' });
  const bookId = String(req.params.bookId || '');
  const today = todayKey();
  const activeRoom = () => db.prepare(
    `SELECT r.* FROM reading_co_reads r
       JOIN reading_co_read_learners rl ON rl.co_read_id=r.id
       JOIN reading_co_read_books rb ON rb.co_read_id=r.id
      WHERE rl.learner_id=? AND rb.book_id=? AND r.status='active'
        AND (r.start_date='' OR r.start_date<=?)
      ORDER BY r.updated_at DESC LIMIT 1`,
  ).get(learner.id, bookId, today);
  const archivedRoom = () => db.prepare(
    `SELECT r.* FROM reading_co_reads r
       JOIN reading_co_read_learners rl ON rl.co_read_id=r.id
       JOIN reading_co_read_books rb ON rb.co_read_id=r.id
      WHERE rl.learner_id=? AND rb.book_id=? AND r.status='archived'
        AND (r.start_date='' OR r.start_date<=?)
      ORDER BY r.updated_at DESC LIMIT 1`,
  ).get(learner.id, bookId, today);
  const room = activeRoom() || archivedRoom();
  if (!room) return res.json({ room: null });
  res.json(roomPayload(req, room, bookId));
});

/** 孩子端共读列表：本孩子进行中和历史共读。 */
r.get('/co-reads/mine', (req, res) => {
  if (req.session.role !== 'learner' || !req.session.learner_id) {
    return res.status(403).json({ error: 'learner_only' });
  }
  const rows = db.prepare(
    `SELECT r.*, b.title AS book_title,
            (SELECT COUNT(*) FROM reading_co_read_notes n WHERE n.co_read_id=r.id) AS note_count,
            (SELECT COUNT(*) FROM reading_co_read_books rb WHERE rb.co_read_id=r.id) AS book_count,
            (SELECT group_concat(b2.title, '、')
               FROM reading_co_read_books rb2
               JOIN reading_library b2 ON b2.id=rb2.book_id
              WHERE rb2.co_read_id=r.id) AS book_titles
       FROM reading_co_reads r
       JOIN reading_library b ON b.id=r.book_id
       JOIN reading_co_read_learners rl ON rl.co_read_id=r.id
      WHERE rl.learner_id=? AND r.tenant_id=? AND r.status IN ('active','archived')
      ORDER BY r.status='active' DESC, r.updated_at DESC`,
  ).all(req.session.learner_id, tenantOf(req));
  res.json({
    items: rows.map((row) => {
      const schedule = roomSchedule(row);
      return {
        id: row.id,
        title: row.title || row.book_titles || row.book_title || '家庭共读',
        bookId: row.book_id,
        bookTitle: row.book_title || '',
        bookCount: Number(row.book_count) || 0,
        bookTitles: row.book_titles || row.book_title || '',
        books: db.prepare(
          `SELECT b.id, b.title FROM reading_co_read_books rb
             JOIN reading_library b ON b.id=rb.book_id
            WHERE rb.co_read_id=? ORDER BY rb.created_at, b.title`,
        ).all(row.id),
        lastBookId: db.prepare(
          `SELECT s.last_book_id FROM reading_co_read_learner_state s
             JOIN reading_co_read_books rb ON rb.co_read_id=s.co_read_id AND rb.book_id=s.last_book_id
            WHERE s.co_read_id=? AND s.learner_id=?`,
        ).get(row.id, req.session.learner_id)?.last_book_id || '',
        status: row.status || 'active',
        dateStatus: schedule.dateStatus,
        startDate: dateKey(row.start_date),
        endDate: dateKey(row.end_date),
        daysLeft: schedule.daysLeft,
        daysUntilStart: schedule.daysUntilStart,
        canWriteNotes: schedule.canWriteNotes,
        noteCount: Number(row.note_count) || 0,
        updatedAt: row.updated_at,
      };
    }),
  });
});

/** 孩子记录本次共读最后读的书（跨设备），下次从共读入口回到这本。 */
r.post('/co-reads/:id/last-book', (req, res) => {
  if (req.session.role !== 'learner' || !req.session.learner_id) {
    return res.status(403).json({ error: 'learner_only' });
  }
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'not_found' });
  const bookId = String(req.body?.bookId || '');
  const inRoom = db.prepare(
    'SELECT 1 FROM reading_co_read_books WHERE co_read_id=? AND book_id=?',
  ).get(room.id, bookId);
  if (!inRoom) return res.status(400).json({ error: 'book_not_in_room' });
  db.prepare(
    `INSERT INTO reading_co_read_learner_state (co_read_id, learner_id, last_book_id, updated_at)
     VALUES (?,?,?,?)
     ON CONFLICT(co_read_id, learner_id)
     DO UPDATE SET last_book_id=excluded.last_book_id, updated_at=excluded.updated_at`,
  ).run(room.id, req.session.learner_id, bookId, nowIso());
  res.json({ ok: true, bookId });
});

r.get('/co-reads/:id', (req, res) => {
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  const payload = roomPayload(req, room, String(req.query?.bookId || ''));
  if (!payload) return res.status(404).json({ error: 'co_read_not_found' });
  res.json(payload);
});

/** 结束共读：保留房间和笔记，移入历史共读。 */
/** 家长上报阅读进度：按频道 + 家长 + 书记录，供成员列表展示。 */
r.post('/co-reads/:id/progress', (req, res) => {
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'not_found' });
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  const bookId = String(req.body?.bookId || room.book_id || '');
  const inRoom = db.prepare(
    'SELECT 1 FROM reading_co_read_books WHERE co_read_id=? AND book_id=?',
  ).get(room.id, bookId);
  if (!inRoom) return res.status(400).json({ error: 'book_not_in_room', message: '这本书不在本次共读里' });
  const profile = parentProfile(req, req.body?.parentProfileId)
    || db.prepare('SELECT * FROM parent_profiles WHERE admin_user_id=? AND tenant_id=?')
      .get(req.admin?.id || '', tenantOf(req));
  if (!profile) return res.status(400).json({ error: 'parent_profile_required', message: '请先选择本次共读的家长' });
  const participant = db.prepare(
    'SELECT 1 FROM reading_co_read_parents WHERE co_read_id=? AND parent_profile_id=?',
  ).get(room.id, profile.id);
  if (!participant && room.created_by_profile_id !== profile.id) {
    return res.status(400).json({ error: 'parent_not_in_room', message: '这位家长不在本次共读的参与名单里' });
  }
  const hit = bookForRoom(bookId, room.tenant_id || tenantOf(req));
  if (!hit) return res.status(404).json({ error: 'book_not_found' });
  const total = Math.max(1, Number(hit.book.total) || hit.chapters.length);
  const chapterIndex = clampInt(req.body?.chapterIndex, 0, total - 1, 0);
  const percent = Math.round(((chapterIndex + 1) / total) * 100);
  const pageIndex = clampInt(req.body?.pageIndex, 0, 100000, 0);
  const scrollRatio = Math.max(0, Math.min(1, Number(req.body?.scrollRatio) || 0));
  db.prepare(
    `INSERT INTO reading_co_read_parent_progress
       (co_read_id, parent_profile_id, book_id, chapter_index, percent, page_index, scroll_ratio, updated_at)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(co_read_id, parent_profile_id, book_id)
     DO UPDATE SET chapter_index=excluded.chapter_index, percent=excluded.percent,
                   page_index=excluded.page_index, scroll_ratio=excluded.scroll_ratio,
                   updated_at=excluded.updated_at`,
  ).run(room.id, profile.id, bookId, chapterIndex, percent, pageIndex, scrollRatio, nowIso());
  res.json({ chapterIndex, percent, pageIndex, scrollRatio });
});

r.post('/co-reads/:id/archive', (req, res) => {
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  db.prepare("UPDATE reading_co_reads SET status='archived', updated_at=? WHERE id=?").run(nowIso(), room.id);
  res.json({ ok: true, status: 'archived' });
});

/** 删除共读：家长明确删除，家长端和孩子端都不再可见。 */
r.delete('/co-reads/:id', (req, res) => {
  if (!isParent(req)) return res.status(403).json({ error: 'parent_only' });
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM reading_co_read_notes WHERE co_read_id=?').run(room.id);
    db.prepare('DELETE FROM reading_co_read_parents WHERE co_read_id=?').run(room.id);
    db.prepare('DELETE FROM reading_co_reads WHERE id=?').run(room.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  res.json({ ok: true, deleted: true });
});

/* ---------- 共享笔记 ---------- */
r.get('/co-reads/:id/notes', (req, res) => {
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  const items = db.prepare(
    `SELECT * FROM reading_co_read_notes
      WHERE co_read_id=? ORDER BY chapter_index, start_offset, created_at`,
  ).all(room.id).map(mapNote);
  res.json({ items });
});

r.post('/co-reads/:id/notes', (req, res) => {
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  if (!roomSchedule(room).canWriteNotes) {
    return res.status(409).json({ error: 'not_started', message: '共读还没开始，暂时不能写笔记' });
  }
  const noteBookId = String(req.body?.bookId || room.book_id || '');
  const inRoom = db.prepare(
    'SELECT 1 FROM reading_co_read_books WHERE co_read_id=? AND book_id=?',
  ).get(room.id, noteBookId);
  if (!inRoom) {
    return res.status(400).json({ error: 'book_not_in_room', message: '这本书不在本次共读里' });
  }
  const hit = bookForRoom(noteBookId, room.tenant_id || tenantOf(req));
  if (!hit) return res.status(404).json({ error: 'book_not_found' });
  const chapters = hit.chapters;
  const total = Number(hit.book.total) || chapters.length;
  const chapterIndex = clampInt(req.body?.chapterIndex, 0, Math.max(0, total - 1), 0);
  const quote = clean(req.body?.quote, 4000);
  const note = clean(req.body?.note, 8000);
  const thought = clean(req.body?.thought, 8000);
  if (!quote && !note && !thought) {
    return res.status(400).json({ error: 'note_required', message: '请先写点内容或选中一段文字' });
  }
  let startOffset = clampInt(req.body?.startOffset, 0, 50_000_000, 0);
  let endOffset = clampInt(req.body?.endOffset, 0, 50_000_000, 0);
  if (!quote) {
    startOffset = 0;
    endOffset = 0;
  } else if (endOffset <= startOffset) {
    return res.status(400).json({ error: 'invalid_selection', message: '选中的文字范围不正确' });
  }

  let authorKind = 'learner';
  let noteLearnerId = room.learner_id;
  let parentProfileId = '';
  let authorName = '';
  let authorAvatar = '';
  if (req.session.role === 'learner') {
    noteLearnerId = req.session.learner_id;
    const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(noteLearnerId);
    authorName = learner?.name || '孩子';
    authorAvatar = learner?.avatar || '';
  } else if (isParent(req)) {
    const profile = parentProfile(req, req.body?.parentProfileId);
    if (!profile) return res.status(400).json({ error: 'parent_profile_required', message: '请先选择本次共读的家长' });
    const participant = db.prepare(
      'SELECT 1 FROM reading_co_read_parents WHERE co_read_id=? AND parent_profile_id=?',
    ).get(room.id, profile.id);
    if (!participant && room.created_by_profile_id !== profile.id) {
      return res.status(400).json({ error: 'parent_not_in_room', message: '这位家长不在本次共读的参与名单里' });
    }
    authorKind = 'parent';
    parentProfileId = profile.id;
    authorName = profile.name;
    authorAvatar = profile.avatar || '';
  } else {
    return res.status(403).json({ error: 'forbidden' });
  }

  const id = uid('crn_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO reading_co_read_notes(
       id,co_read_id,tenant_id,learner_id,book_id,chapter_index,chapter_title,
       start_offset,end_offset,quote,note,thought,color,author_kind,parent_profile_id,
       author_name,author_avatar,page_index,scroll_ratio,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, room.id, tenantOf(req), noteLearnerId, noteBookId, chapterIndex,
    clean(req.body?.chapterTitle, 160) || String(chapters[chapterIndex]?.title || `第 ${chapterIndex + 1} 章`),
    startOffset, endOffset, quote, note, thought,
    COLORS.has(req.body?.color) ? req.body.color : 'blue',
    authorKind, parentProfileId, authorName, authorAvatar,
    clampInt(req.body?.pageIndex, 0, 100000, 0), clampRatio(req.body?.scrollRatio), now, now,
  );
  res.status(201).json({
    note: mapNote(db.prepare('SELECT * FROM reading_co_read_notes WHERE id=?').get(id)),
  });
});

r.patch('/co-reads/:id/notes/:noteId', (req, res) => {
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  const note = db.prepare(
    'SELECT * FROM reading_co_read_notes WHERE id=? AND co_read_id=?',
  ).get(String(req.params.noteId || ''), room.id);
  if (!note) return res.status(404).json({ error: 'note_not_found' });
  if (req.session.role === 'learner') {
    if (note.author_kind !== 'learner' || note.learner_id !== req.session.learner_id) {
      return res.status(403).json({ error: 'not_author' });
    }
  } else {
    const profile = parentProfile(req, req.body?.parentProfileId);
    if (!profile || note.author_kind !== 'parent' || note.parent_profile_id !== profile.id) {
      return res.status(403).json({ error: 'not_author' });
    }
  }
  const color = COLORS.has(req.body?.color) ? req.body.color : note.color;
  db.prepare(
    'UPDATE reading_co_read_notes SET note=?, thought=?, color=?, updated_at=? WHERE id=?',
  ).run(
    req.body?.note === undefined ? note.note : clean(req.body.note, 8000),
    req.body?.thought === undefined ? note.thought : clean(req.body.thought, 8000),
    color, nowIso(), note.id,
  );
  res.json({
    note: mapNote(db.prepare('SELECT * FROM reading_co_read_notes WHERE id=?').get(note.id)),
  });
});

r.delete('/co-reads/:id/notes/:noteId', (req, res) => {
  const room = roomAccess(req, req.params.id);
  if (!room) return res.status(404).json({ error: 'co_read_not_found' });
  const note = db.prepare(
    'SELECT * FROM reading_co_read_notes WHERE id=? AND co_read_id=?',
  ).get(String(req.params.noteId || ''), room.id);
  if (!note) return res.status(404).json({ error: 'note_not_found' });
  if (req.session.role === 'learner') {
    if (note.author_kind !== 'learner' || note.learner_id !== req.session.learner_id) {
      return res.status(403).json({ error: 'not_author' });
    }
  } else {
    const profile = parentProfile(req, req.query?.parentProfileId);
    if (!profile || note.author_kind !== 'parent' || note.parent_profile_id !== profile.id) {
      return res.status(403).json({ error: 'not_author' });
    }
  }
  db.prepare('DELETE FROM reading_co_read_notes WHERE id=?').run(note.id);
  res.json({ ok: true });
});

export default r;
