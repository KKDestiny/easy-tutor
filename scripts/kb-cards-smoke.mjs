import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-kb-cards-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { db } = await import('../server/src/db.js');
const {
  addCardRef, archiveCard, cardStats, createCard, getCard, listCardVersions, listCards,
  markCardStale, publishCard, removeCardRef, retrieveCards, submitCard, updateCard,
} = await import('../server/src/kb/index.js');
const { syncAllSources } = await import('../server/src/kb/index.js');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

function throwsCode(fn, code, label) {
  try {
    fn();
  } catch (e) {
    ok(e.code === code, label, `${e.code}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_card', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 1, '[]',
    JSON.stringify({
      P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6，9+1=10，10+6=16。',
      P7: '练习：8+6，先想 8 加几等于 10，再把另一个数拆开。',
    }),
    'test', 'ready', now,
  );
  db.prepare(
    'INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)',
  ).run('ls_card_1', 'tb_card', '第一单元', '1', '9加几', 'P6', 'P7', 1);
  const synced = syncAllSources();
  ok(synced.chunks >= 2, '教材块已生成', String(synced.chunks));
  const chunk = db.prepare("SELECT * FROM kb_chunks WHERE source_id IN (SELECT id FROM kb_sources WHERE ref_id='tb_card') ORDER BY seq LIMIT 1").get();
  ok(Boolean(chunk), '找到可引用的教材块');

  throwsCode(() => createCard({ title: '', body: 'x' }), 'title_required', '缺少标题不能创建');
  const draft = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_card_1',
    type: 'method', title: '凑十法', body: '先把 9 凑成 10，再加剩下的数。',
  }, 'teacher_lin');
  ok(draft.status === 'draft', '新卡默认草稿');
  ok(draft.version === 0 && draft.owner === 'teacher_lin', '草稿版本与作者正确');
  ok(listCards({ subject: '数学', status: 'draft' }).some((item) => item.id === draft.id), '草稿可筛选');

  const goodRef = addCardRef(draft.id, { chunkId: chunk.id, quote: '把 7 分成 1 和 6' });
  ok(goodRef.verified === 1, '引用原文校验通过');
  const badRef = addCardRef(draft.id, { chunkId: chunk.id, quote: '这句话教材里没有' });
  ok(badRef.verified === 2 && badRef.reason === 'quote_not_in_chunk', '不存在的引用被标记失败');

  throwsCode(() => submitCard(draft.id, 'teacher_lin'), 'card_ref_unverified', '引用未通过不能提交审核');
  removeCardRef(draft.id, badRef.id);
  const review = submitCard(draft.id, 'teacher_lin');
  ok(review.status === 'review', '提交后进入审核中');

  const published = publishCard(draft.id, 'admin_lin');
  ok(published.status === 'published', '审核通过后发布');
  ok(published.version === 1, '首次发布版本为 1');
  ok(published.reviewer === 'admin_lin' && Boolean(published.reviewDueAt), '记录审核人与复审日期');
  ok(cardStats().cardsByStatus.published === 1, '统计包含已发布卡');

  const hit = retrieveCards('凑十法 9 加几', {
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_card_1',
  });
  ok(hit.items.length === 1 && hit.items[0].id === draft.id, '已发布知识卡可检索');
  ok(hit.items[0].score > 0 && hit.items[0].verifiedRefs === 1, '检索结果带分数与已验证引用');
  ok(hit.context.includes('凑十法') && hit.context.includes('9 凑成 10'), '知识卡进入上下文');
  ok(hit.citations.some((item) => item.chunkId === chunk.id && item.kind === 'card'), '知识卡引用指回教材块');

  throwsCode(() => updateCard(draft.id, { title: '改标题' }), 'card_not_editable', '已发布卡不能直接编辑');

  const stale = markCardStale(draft.id);
  ok(stale.status === 'stale', '教材更新后可标记待更新');
  ok(retrieveCards('凑十法', { lessonId: 'ls_card_1' }).items.length === 0, '待更新卡不再参与检索');
  const edited = updateCard(draft.id, { body: '先把 9 凑成 10，再加剩下的数；这是修订后的讲法。' });
  ok(edited.status === 'draft' && edited.version === 1, '修订后回到草稿并保留旧版本号');
  const review2 = submitCard(draft.id, 'teacher_lin');
  ok(review2.status === 'review', '修订后可再次提交');
  const published2 = publishCard(draft.id, 'admin_lin');
  ok(published2.version === 2, '再次发布版本递增');
  const versions = listCardVersions(draft.id);
  ok(versions.length === 2 && versions[0].version === 2, '版本快照按倒序保留');
  ok(versions[1].card.body.includes('把 9 凑成 10'), '旧版本快照内容可回查');

  archiveCard(draft.id);
  ok(getCard(draft.id).status === 'archived', '归档状态可查询');
  ok(retrieveCards('凑十法', { lessonId: 'ls_card_1' }).items.length === 0, '归档卡不再参与检索');

  throwsCode(() => getCard('missing_card'), 'card_not_found', '不存在的知识卡报错');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
