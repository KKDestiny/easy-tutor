import { Router } from 'express';
import multer from 'multer';
import { auth } from '../auth.js';
import { db, logEvent } from '../db.js';
import { extOf, READER_EXTS, resolveKbPath } from '../files.js';
import { uploadFileName } from '../textEncoding.js';
import {
  archiveCard, addCardRef, cardStats, createCard, getCard, listCards, listCardVersions,
  publishCard, removeCardRef, revalidateCardRefs, submitCard, updateCard,
} from '../kb/cards.js';
import {
  coverageReport, createEvalCase, deleteEvalCase, listEvalCases, listEvalRuns, reviewQueue, runEvaluation,
} from '../kb/quality.js';
import {
  canManageDocument, canManageSource, canReadDocument, canReadSource, canUploadToScope,
  createDocument, expandAudience, getDocument, getSourceDetail, kbSearchDebug, kbStats,
  listChunks, listDocuments, listSourceFiles, listSources, removeDocument,
  removeSource, reindexSource, resolveKbViewer, syncAllSources, syncSourceByRef,
  audienceText, viewerGrade,
} from '../kb/index.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth);

const KB_ROLES = new Set(['parent', 'learner', 'guardian']);
function requireKbRole(req, res, next) {
  if (!KB_ROLES.has(req.session?.role)) {
    return res.status(403).json({ error: 'kb_forbidden', message: '当前账号没有知识库权限' });
  }
  next();
}
function adminOnly(req, res, next) {
  if (req.session?.role !== 'parent') {
    return res.status(403).json({ error: 'parent_only', message: '只有管理员可以执行这个操作' });
  }
  next();
}

r.use(requireKbRole);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024, files: 1 },
});

const DOC_MIME = {
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  xhtml: 'application/xhtml+xml',
  epub: 'application/epub+zip',
  mobi: 'application/x-mobipocket-ebook',
  azw: 'application/vnd.amazon.ebook',
  azw3: 'application/vnd.amazon.ebook',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  fb2: 'application/x-fictionbook+xml',
};

function actor(req) {
  return req.staff?.username || req.session?.username || req.session?.role || 'admin';
}

function handle(res, fn) {
  try {
    return res.json(fn());
  } catch (e) {
    const status = e.code === 'card_not_found' || e.code === 'chunk_not_found' || e.code === 'ref_not_found'
      ? 404
      : e.code === 'card_not_editable' || e.code === 'invalid_transition' || e.code === 'ref_duplicate'
        ? 409
        : 400;
    return res.status(status).json({ error: e.code || 'kb_card_error', message: e.message, ...e });
  }
}

function parseAudience(body = {}) {
  let grades = body.audienceGrades ?? body.audience_grades ?? [];
  let bands = body.audienceBands ?? [];
  if (typeof grades === 'string') {
    try {
      const parsed = JSON.parse(grades);
      grades = Array.isArray(parsed) ? parsed : String(grades).split(',');
    } catch {
      grades = String(grades).split(',');
    }
  }
  if (typeof bands === 'string') {
    try {
      const parsed = JSON.parse(bands);
      bands = Array.isArray(parsed) ? parsed : String(bands).split(',');
    } catch {
      bands = String(bands).split(',');
    }
  }
  return audienceText(expandAudience(
    Array.isArray(grades) ? grades : [],
    Array.isArray(bands) ? bands : [],
  ));
}

function sourceRow(id) {
  return db.prepare('SELECT * FROM kb_sources WHERE id=?').get(String(id || '')) || null;
}

function learnerOr404(id) {
  return db.prepare('SELECT * FROM learners WHERE id=?').get(String(id || '')) || null;
}

function canAccessLearnerRecord(req, learner) {
  if (!learner) return false;
  if (req.session?.role === 'parent') {
    return String(learner.tenant_id || 'default') === tenantOf(req);
  }
  if (req.session?.role === 'learner') return req.session.learner_id === learner.id;
  if (req.session?.role === 'guardian') return req.session.learner_id === learner.id;
  return false;
}

async function receiveDocument(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? '资料文件不能超过 40MB' : '资料上传失败';
      return res.status(400).json({ error: 'upload_failed', message });
    }
    next();
  });
}

/* ---------- 概览与作用域 ---------- */
r.get('/overview', adminOnly, (req, res) => {
  res.json({
    ...kbStats({ scopeType: 'global' }),
    ...cardStats(),
  });
});

r.get('/scopes', (req, res) => {
  const viewer = resolveKbViewer(req);
  const items = [];
  const globalStats = kbStats({ scopeType: 'global' });
  const visibleGlobal = viewer.isLearner
    ? listSources({ scopeType: 'global', audienceGrade: viewer.grade, limit: 500 })
    : null;
  items.push({
    type: 'global',
    id: '',
    label: '家庭知识库',
    sources: visibleGlobal ? visibleGlobal.length : globalStats.sourcesTotal,
    chunks: visibleGlobal
      ? visibleGlobal.reduce((sum, source) => sum + (Number(source.chunkCount) || 0), 0)
      : globalStats.chunks,
    canManage: Boolean(viewer.canManageGlobal),
  });
  if (viewer.isLearner) {
    const studentStats = kbStats({ scopeType: 'student', scopeId: viewer.learnerId });
    const docs = listDocuments({
      tenantId: viewer.tenantId,
      scopeType: 'student',
      scopeId: viewer.learnerId,
    });
    items.push({
      type: 'student',
      id: viewer.learnerId,
      label: '我的知识库',
      sources: studentStats.sourcesTotal,
      chunks: studentStats.chunks,
      docs: docs.length,
      canManage: true,
    });
  }
  if (viewer.isGuardian) {
    const docs = listDocuments({
      tenantId: viewer.tenantId,
      scopeType: 'student',
      scopeId: viewer.learnerId,
    }).filter((doc) => doc.createdByRole === 'guardian' || doc.createdByRole === 'parent');
    items.push({
      type: 'student',
      id: viewer.learnerId,
      label: '我上传的资料',
      docs: docs.length,
      canManage: false,
    });
  }
  res.json({ items });
});

/* ---------- 来源（家庭共享库 / 孩子私库） ---------- */
r.get('/sources', (req, res) => {
  const viewer = resolveKbViewer(req);
  const requestedStudent = req.query.scopeType === 'student';
  if (requestedStudent && !viewer.isLearner) {
    return res.status(403).json({ error: 'student_private', message: '孩子的私有知识库不对其他身份开放' });
  }
  const scopeType = requestedStudent ? 'student' : 'global';
  const scopeId = requestedStudent ? viewer.learnerId : '';
  res.json({
    items: listSources({
      kind: req.query.kind,
      subject: req.query.subject,
      grade: req.query.grade,
      limit: req.query.limit,
      scopeType,
      scopeId,
      audienceGrade: scopeType === 'global' ? viewerGrade(viewer) : '',
    }),
  });
});

/** 原始文件清单：家庭共享库；孩子私库只列自己的文档。 */
r.get('/files', (req, res) => {
  const viewer = resolveKbViewer(req);
  const studentScope = req.query.scopeType === 'student';
  if (studentScope && !viewer.isLearner) {
    return res.status(403).json({ error: 'student_private', message: '孩子的私有知识库不对其他身份开放' });
  }
  res.json(listSourceFiles({
    tenantId: viewer.tenantId,
    scopeType: studentScope ? 'student' : 'global',
    scopeId: studentScope ? viewer.learnerId : '',
  }));
});

/** 按文件重建索引：文件还没进索引时也能直接补建，不用整库重建。 */
r.post('/files/reindex', (req, res) => {
  const viewer = resolveKbViewer(req);
  const kind = String(req.body?.kind || '').trim();
  const refId = String(req.body?.refId || '').trim();
  if (!kind || !refId) {
    return res.status(400).json({ error: 'file_required', message: '缺少文件类型或文件标识' });
  }
  if (!['textbook', 'reading', 'special', 'standard', 'document', 'mistake'].includes(kind)) {
    return res.status(400).json({ error: 'file_kind_unsupported', message: '不支持这类文件的索引' });
  }
  const source = db.prepare(
    `SELECT * FROM kb_sources WHERE kind=? AND ref_id=? AND scope_type=?
       ${viewer.isLearner ? 'AND scope_id=?' : ''} LIMIT 1`,
  ).get(kind, refId, viewer.isLearner ? 'student' : 'global', ...(viewer.isLearner ? [viewer.learnerId] : []));
  if (source && !canManageSource(viewer, source)) {
    return res.status(403).json({ error: 'kb_forbidden', message: '没有权限重建这份资料' });
  }
  if (!source && !viewer.canManageGlobal) {
    return res.status(403).json({ error: 'kb_forbidden', message: '没有权限重建这份资料' });
  }
  const out = syncSourceByRef(kind, refId, source ? {
    scopeType: source.scope_type,
    scopeId: source.scope_id,
    tenantId: source.tenant_id,
  } : {});
  res.json({ ok: true, ...out });
});

r.get('/sources/:id', (req, res) => {
  const viewer = resolveKbViewer(req);
  const source = sourceRow(req.params.id);
  if (!source) return res.status(404).json({ error: 'source_not_found', message: '资料不存在或尚未建立索引' });
  if (!canReadSource(viewer, source)) {
    return res.status(403).json({ error: 'kb_forbidden', message: '没有权限查看这份资料' });
  }
  const out = getSourceDetail(req.params.id, {
    offset: req.query.offset,
    limit: req.query.limit,
    q: req.query.q,
    audienceGrade: source.scope_type === 'global' ? viewerGrade(viewer) : '',
  });
  if (!out) return res.status(404).json({ error: 'source_not_found', message: '资料不存在或尚未建立索引' });
  res.json(out);
});

/** 只重建这一条来源的块与倒排；资料库改完后不必全量重建。 */
r.post('/sources/:id/reindex', (req, res) => {
  const viewer = resolveKbViewer(req);
  const source = sourceRow(req.params.id);
  if (!source) return res.status(404).json({ error: 'source_not_found', message: '资料不存在或尚未建立索引' });
  if (!canManageSource(viewer, source)) {
    return res.status(403).json({ error: 'kb_forbidden', message: '没有权限更新这份资料' });
  }
  const out = reindexSource(req.params.id);
  if (!out) return res.status(404).json({ error: 'source_not_found', message: '资料不存在或尚未建立索引' });
  if (out.unsupported) {
    return res.status(400).json({ error: 'source_kind_unsupported', message: '这类资料暂不支持单独更新索引' });
  }
  res.json({ ok: true, ...out });
});

/** 移出索引。资料本体由各资料库接口删除，这里只做索引侧清理（可重复调用）。 */
r.delete('/sources/:id', (req, res) => {
  const viewer = resolveKbViewer(req);
  const source = sourceRow(req.params.id);
  if (!source) return res.status(404).json({ error: 'source_not_found', message: '资料索引不存在' });
  if (!canManageSource(viewer, source)) {
    return res.status(403).json({ error: 'kb_forbidden', message: '没有权限移出这份资料' });
  }
  if (!removeSource(source.id)) {
    return res.status(404).json({ error: 'source_not_found', message: '资料索引不存在' });
  }
  logEvent({
    actor: actor(req),
    type: 'kb.source.remove',
    payload: { sourceId: source.id, kind: source.kind, scopeType: source.scope_type, scopeId: source.scope_id },
  });
  res.json({ ok: true });
});

r.get('/chunks', (req, res) => {
  const viewer = resolveKbViewer(req);
  const sourceId = String(req.query.sourceId || '').trim();
  if (!sourceId) {
    if (!viewer.canManageGlobal) {
      return res.status(403).json({ error: 'kb_forbidden', message: '请指定要查看的资料' });
    }
    return res.json(listChunks({
      kind: req.query.kind,
      q: req.query.q,
      offset: req.query.offset,
      limit: req.query.limit,
      scopeType: 'global',
    }));
  }
  const source = sourceRow(sourceId);
  if (!source || !canReadSource(viewer, source)) {
    return res.status(403).json({ error: 'kb_forbidden', message: '没有权限查看这份资料' });
  }
  res.json(listChunks({
    sourceId,
    kind: req.query.kind,
    q: req.query.q,
    offset: req.query.offset,
    limit: req.query.limit,
    audienceGrade: source.scope_type === 'global' ? viewerGrade(viewer) : '',
  }));
});

r.post('/rebuild', adminOnly, (req, res) => {
  const out = syncAllSources();
  res.json({ ok: true, ...out, ...kbStats({ scopeType: 'global' }) });
});

r.get('/search', adminOnly, (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) return res.status(400).json({ error: 'query_required', message: '请输入检索词' });
  const viewer = resolveKbViewer(req);
  const out = kbSearchDebug(query, {
    subject: String(req.query.subject || ''),
    grade: String(req.query.grade || ''),
    term: String(req.query.term || ''),
    edition: String(req.query.edition || ''),
    lessonId: String(req.query.lessonId || ''),
    kind: String(req.query.kind || ''),
  }, {
    limit: req.query.limit,
    usedIn: 'kb.admin.search',
    scope: viewer,
  });
  res.json(out);
});

/* ---------- 文档上传（家庭共享库 / 孩子私库） ---------- */
r.post('/documents', receiveDocument, async (req, res, next) => {
  try {
    const viewer = resolveKbViewer(req);
    if (!req.file) return res.status(400).json({ error: 'file_required', message: '请选择要上传的资料' });
    const fileName = uploadFileName(req.file.originalname, '资料');
    const fileType = extOf(fileName);
    if (!READER_EXTS.has(fileType)) {
      return res.status(400).json({ error: 'file_type_unsupported', message: '支持 PDF / DOCX / TXT / MD / EPUB / MOBI / HTML 等文档' });
    }
    const requestedStudent = req.body?.scopeType === 'student';
    if (requestedStudent && !viewer.isLearner) {
      return res.status(403).json({ error: 'student_private', message: '请使用家长代传入口' });
    }
    const scopeType = requestedStudent ? 'student' : 'global';
    const scopeId = requestedStudent ? viewer.learnerId : '';
    if (!canUploadToScope(viewer, { scopeType, scopeId })) {
      return res.status(403).json({ error: 'kb_forbidden', message: '没有权限上传到这个知识库' });
    }
    const doc = await createDocument({
      tenantId: viewer.tenantId,
      scopeType,
      scopeId,
      ownerId: viewer.isLearner ? viewer.learnerId : '',
      createdBy: actor(req),
      createdByRole: viewer.isLearner ? 'learner' : 'parent',
      title: String(req.body?.title || '').trim(),
      subject: String(req.body?.subject || '').trim(),
      grade: String(req.body?.grade || viewer.grade || '').trim(),
      term: String(req.body?.term || '').trim(),
      edition: String(req.body?.edition || '').trim(),
      audienceGrades: parseAudience(req.body),
      buffer: req.file.buffer,
      fileName,
      fileType,
    });
    logEvent({
      actor: actor(req),
      type: 'kb.document.create',
      payload: { docId: doc.id, scopeType, scopeId, title: doc.title, fileType, createdByRole: doc.createdByRole },
    });
    res.status(201).json(doc);
  } catch (e) {
    const status = e.code === 'empty_document' ? 422 : 400;
    res.status(status).json({ error: e.code || 'document_failed', message: e.message || '资料解析失败' });
  }
});

r.get('/documents/:id/file', (req, res) => {
  const viewer = resolveKbViewer(req);
  const doc = getDocument(req.params.id);
  if (!doc || !canReadDocument(viewer, doc)) {
    return res.status(404).json({ error: 'document_not_found', message: '资料不存在' });
  }
  const file = resolveKbPath(doc.file_path);
  if (!file) return res.status(404).json({ error: 'file_not_saved', message: '原文件已不存在' });
  const type = String(doc.file_type || extOf(doc.file_name || file)).toLowerCase();
  res.setHeader('Content-Type', DOC_MIME[type] || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.file_name || `${doc.title}.${type || 'bin'}`)}`);
  res.sendFile(file);
});

r.delete('/documents/:id', (req, res) => {
  const viewer = resolveKbViewer(req);
  const doc = getDocument(req.params.id);
  if (!doc || !canManageDocument(viewer, doc)) {
    return res.status(404).json({ error: 'document_not_found', message: '资料不存在' });
  }
  removeDocument(doc.id);
  logEvent({
    actor: actor(req),
    type: 'kb.document.remove',
    payload: { docId: doc.id, scopeType: doc.scope_type, scopeId: doc.scope_id, title: doc.title },
  });
  res.json({ ok: true });
});

/* ---------- 孩子私库：孩子自己 / 家长代传 ---------- */
r.get('/my/documents', (req, res) => {
  const viewer = resolveKbViewer(req);
  if (!viewer.isLearner) {
    return res.status(403).json({ error: 'learner_only', message: '只有孩子本人可以查看自己的知识库' });
  }
  const docs = listDocuments({
    tenantId: viewer.tenantId,
    scopeType: 'student',
    scopeId: viewer.learnerId,
  });
  res.json({ items: docs });
});

r.get('/my/family-sources', (req, res) => {
  const viewer = resolveKbViewer(req);
  if (!viewer.isLearner) {
    return res.status(403).json({ error: 'learner_only', message: '只有孩子本人可以查看家庭资料' });
  }
  res.json({
    items: listSources({
      subject: req.query.subject,
      grade: req.query.grade,
      limit: req.query.limit,
      scopeType: 'global',
      audienceGrade: viewer.grade,
    }),
  });
});

/** 家长/监护人替孩子上传；只能看到自己这一侧上传的清单。 */
r.get('/student-documents', (req, res) => {
  const viewer = resolveKbViewer(req);
  const learner = learnerOr404(req.query.learnerId || viewer.learnerId);
  if (!canAccessLearnerRecord(req, learner) || viewer.isLearner) {
    return res.status(403).json({ error: 'forbidden', message: '没有权限查看这个孩子的资料' });
  }
  const docs = listDocuments({
    tenantId: viewer.tenantId,
    scopeType: 'student',
    scopeId: learner.id,
  }).filter((doc) => doc.createdByRole === 'parent' || doc.createdByRole === 'guardian');
  res.json({ items: docs });
});

r.post('/student-documents', receiveDocument, async (req, res, next) => {
  try {
    const viewer = resolveKbViewer(req);
    const learner = learnerOr404(req.body?.learnerId || viewer.learnerId);
    if (!learner || !canAccessLearnerRecord(req, learner) || viewer.isLearner) {
      return res.status(403).json({ error: 'forbidden', message: '没有权限给这个孩子上传资料' });
    }
    if (!req.file) return res.status(400).json({ error: 'file_required', message: '请选择要上传的资料' });
    const fileName = uploadFileName(req.file.originalname, '资料');
    const fileType = extOf(fileName);
    if (!READER_EXTS.has(fileType)) {
      return res.status(400).json({ error: 'file_type_unsupported', message: '支持 PDF / DOCX / TXT / MD / EPUB / MOBI / HTML 等文档' });
    }
    if (!canUploadToScope(viewer, { scopeType: 'student', scopeId: learner.id })) {
      return res.status(403).json({ error: 'kb_forbidden', message: '没有权限上传到这个孩子的知识库' });
    }
    const doc = await createDocument({
      tenantId: learner.tenant_id || viewer.tenantId,
      scopeType: 'student',
      scopeId: learner.id,
      ownerId: learner.id,
      createdBy: actor(req),
      createdByRole: viewer.isGuardian ? 'guardian' : 'parent',
      title: String(req.body?.title || '').trim(),
      subject: String(req.body?.subject || '').trim(),
      grade: String(req.body?.grade || learner.grade || '').trim(),
      term: String(req.body?.term || learner.term || '').trim(),
      edition: String(req.body?.edition || learner.edition || '').trim(),
      audienceGrades: '',
      buffer: req.file.buffer,
      fileName,
      fileType,
    });
    logEvent({
      actor: actor(req),
      type: 'kb.student_document.create',
      payload: { docId: doc.id, learnerId: learner.id, title: doc.title, createdByRole: doc.createdByRole },
    });
    res.status(201).json(doc);
  } catch (e) {
    const status = e.code === 'empty_document' ? 422 : 400;
    res.status(status).json({ error: e.code || 'document_failed', message: e.message || '资料解析失败' });
  }
});

/* ---------- 质量与评测（管理员） ---------- */
r.get('/coverage', adminOnly, (req, res) => {
  res.json(coverageReport());
});

r.get('/review', adminOnly, (req, res) => {
  res.json({ items: reviewQueue({ limit: req.query.limit }) });
});

r.get('/eval/cases', adminOnly, (req, res) => {
  res.json({ items: listEvalCases({ active: req.query.active == null ? null : req.query.active !== '0' }) });
});

r.post('/eval/cases', adminOnly, (req, res) => handle(res, () => createEvalCase(req.body || {})));

r.delete('/eval/cases/:id', adminOnly, (req, res) => handle(res, () => {
  if (!deleteEvalCase(req.params.id)) {
    const err = new Error('评测用例不存在');
    err.code = 'eval_case_not_found';
    throw err;
  }
  return { ok: true };
}));

r.post('/eval/run', adminOnly, (req, res) => handle(res, () => runEvaluation()));

r.get('/eval/runs', adminOnly, (req, res) => {
  res.json({ items: listEvalRuns({ limit: req.query.limit }) });
});

/* ---------- 教学卡（管理员；家庭共享库） ---------- */
r.get('/cards', adminOnly, (req, res) => {
  res.json({
    items: listCards({
      status: req.query.status,
      subject: req.query.subject,
      grade: req.query.grade,
      lessonId: req.query.lessonId,
      type: req.query.type,
      q: req.query.q,
      limit: req.query.limit,
      scopeType: 'global',
    }),
  });
});

r.post('/cards', adminOnly, (req, res) => handle(res, () => createCard({ ...(req.body || {}), scopeType: 'global' }, actor(req))));

r.get('/cards/:id', adminOnly, (req, res) => handle(res, () => getCard(req.params.id, { includeVersions: true })));

r.patch('/cards/:id', adminOnly, (req, res) => handle(res, () => updateCard(req.params.id, req.body || {})));

r.post('/cards/:id/refs', adminOnly, (req, res) => handle(res, () => addCardRef(req.params.id, req.body || {})));

r.delete('/cards/:id/refs/:refId', adminOnly, (req, res) => handle(res, () => removeCardRef(req.params.id, req.params.refId)));

r.post('/cards/:id/revalidate', adminOnly, (req, res) => handle(res, () => revalidateCardRefs(req.params.id)));

r.post('/cards/:id/submit', adminOnly, (req, res) => handle(res, () => submitCard(req.params.id, actor(req))));

r.post('/cards/:id/publish', adminOnly, (req, res) => handle(res, () => publishCard(req.params.id, actor(req))));

r.post('/cards/:id/archive', adminOnly, (req, res) => handle(res, () => archiveCard(req.params.id)));

r.get('/cards/:id/versions', adminOnly, (req, res) => handle(res, () => ({ items: listCardVersions(req.params.id) })));

export default r;
