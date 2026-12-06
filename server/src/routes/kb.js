import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import {
  archiveCard, addCardRef, cardStats, createCard, getCard, listCards, listCardVersions,
  publishCard, removeCardRef, revalidateCardRefs, submitCard, updateCard,
} from '../kb/cards.js';
import {
  coverageReport, createEvalCase, deleteEvalCase, listEvalCases, listEvalRuns, reviewQueue, runEvaluation,
} from '../kb/quality.js';
import {
  getSourceDetail, kbSearchDebug, kbStats, listChunks, listSources, removeSource, reindexSource, syncAllSources,
} from '../kb/index.js';

const r = Router();
r.use(auth, requireParent);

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

r.get('/overview', (req, res) => {
  res.json({
    ...kbStats(),
    ...cardStats(),
  });
});

r.get('/sources', (req, res) => {
  res.json({
    items: listSources({
      kind: req.query.kind,
      subject: req.query.subject,
      grade: req.query.grade,
      limit: req.query.limit,
    }),
  });
});

r.get('/sources/:id', (req, res) => {
  const out = getSourceDetail(req.params.id, {
    offset: req.query.offset,
    limit: req.query.limit,
    q: req.query.q,
  });
  if (!out) return res.status(404).json({ error: 'source_not_found', message: '资料不存在或尚未建立索引' });
  res.json(out);
});

/** 只重建这一条来源的块与倒排；资料库改完后不必全量重建。 */
r.post('/sources/:id/reindex', (req, res) => {
  const out = reindexSource(req.params.id);
  if (!out) return res.status(404).json({ error: 'source_not_found', message: '资料不存在或尚未建立索引' });
  if (out.unsupported) {
    return res.status(400).json({ error: 'source_kind_unsupported', message: '这类资料暂不支持单独更新索引' });
  }
  res.json({ ok: true, ...out });
});

/** 移出索引。资料本体由各资料库接口删除，这里只做索引侧清理（可重复调用）。 */
r.delete('/sources/:id', (req, res) => {
  if (!removeSource(req.params.id)) {
    return res.status(404).json({ error: 'source_not_found', message: '资料索引不存在' });
  }
  res.json({ ok: true });
});

r.get('/chunks', (req, res) => {
  res.json(listChunks({
    sourceId: req.query.sourceId,
    kind: req.query.kind,
    q: req.query.q,
    offset: req.query.offset,
    limit: req.query.limit,
  }));
});

r.post('/rebuild', (req, res) => {
  const out = syncAllSources();
  res.json({ ok: true, ...out, ...kbStats() });
});

r.get('/search', (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) return res.status(400).json({ error: 'query_required', message: '请输入检索词' });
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
  });
  res.json(out);
});

r.get('/coverage', (req, res) => {
  res.json(coverageReport());
});

r.get('/review', (req, res) => {
  res.json({ items: reviewQueue({ limit: req.query.limit }) });
});

r.get('/eval/cases', (req, res) => {
  res.json({ items: listEvalCases({ active: req.query.active == null ? null : req.query.active !== '0' }) });
});

r.post('/eval/cases', (req, res) => handle(res, () => createEvalCase(req.body || {})));

r.delete('/eval/cases/:id', (req, res) => handle(res, () => {
  if (!deleteEvalCase(req.params.id)) {
    const err = new Error('评测用例不存在');
    err.code = 'eval_case_not_found';
    throw err;
  }
  return { ok: true };
}));

r.post('/eval/run', (req, res) => handle(res, () => runEvaluation()));

r.get('/eval/runs', (req, res) => {
  res.json({ items: listEvalRuns({ limit: req.query.limit }) });
});

r.get('/cards', (req, res) => {  res.json({
    items: listCards({
      status: req.query.status,
      subject: req.query.subject,
      grade: req.query.grade,
      lessonId: req.query.lessonId,
      type: req.query.type,
      q: req.query.q,
      limit: req.query.limit,
    }),
  });
});

r.post('/cards', (req, res) => handle(res, () => createCard(req.body || {}, actor(req))));

r.get('/cards/:id', (req, res) => handle(res, () => getCard(req.params.id, { includeVersions: true })));

r.patch('/cards/:id', (req, res) => handle(res, () => updateCard(req.params.id, req.body || {})));

r.post('/cards/:id/refs', (req, res) => handle(res, () => addCardRef(req.params.id, req.body || {})));

r.delete('/cards/:id/refs/:refId', (req, res) => handle(res, () => removeCardRef(req.params.id, req.params.refId)));

r.post('/cards/:id/revalidate', (req, res) => handle(res, () => revalidateCardRefs(req.params.id)));

r.post('/cards/:id/submit', (req, res) => handle(res, () => submitCard(req.params.id, actor(req))));

r.post('/cards/:id/publish', (req, res) => handle(res, () => publishCard(req.params.id, actor(req))));

r.post('/cards/:id/archive', (req, res) => handle(res, () => archiveCard(req.params.id)));

r.get('/cards/:id/versions', (req, res) => handle(res, () => ({ items: listCardVersions(req.params.id) })));

export default r;
