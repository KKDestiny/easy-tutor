import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, PageHead, useToast } from '../components.jsx';
import { IconBookMarked, IconRefresh, IconSparkles } from '../icons.jsx';

const CARD_TYPES = [
  ['concept', '概念'],
  ['example', '例子'],
  ['misconception', '易错点'],
  ['method', '方法'],
  ['exercise', '练习'],
  ['standard', '课标依据'],
];

const CARD_STATUS = {
  draft: ['草稿', ''],
  review: ['审核中', 'warn'],
  published: ['已发布', 'ok'],
  stale: ['待更新', 'warn'],
  archived: ['已归档', 'mark'],
};

function Stat({ label, value, note }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
      <span>{note}</span>
    </div>
  );
}

function locatorText(locator) {
  if (!locator || typeof locator !== 'object') return '';
  if (locator.page) return String(locator.page);
  if (locator.ref) return String(locator.ref);
  if (locator.chapter) return `第 ${locator.chapter} 章${locator.title ? ` ${locator.title}` : ''}`;
  if (locator.module) return String(locator.title || locator.module);
  return '';
}

function StatusPill({ status }) {
  const [label, tone] = CARD_STATUS[status] || [status, ''];
  return <span className={`pill ${tone}`}>{label}</span>;
}

export default function KnowledgeBase() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [cards, setCards] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [subject, setSubject] = useState('');
  const [grade, setGrade] = useState('');
  const [result, setResult] = useState(null);
  const [searching, setSearching] = useState(false);
  const [selectedCard, setSelectedCard] = useState(null);
  const [cardBusy, setCardBusy] = useState(false);
  const [form, setForm] = useState({ title: '', body: '', type: 'concept', lessonId: '' });
  const [quality, setQuality] = useState(null);
  const [reviewItems, setReviewItems] = useState([]);
  const [evalCases, setEvalCases] = useState([]);
  const [evalRun, setEvalRun] = useState(null);
  const [evalForm, setEvalForm] = useState({ query: '', lessonId: '', expectedPage: '' });
  const [qualityBusy, setQualityBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [overview, cardList, coverage, review, cases, runs] = await Promise.all([
        api.kbOverview(), api.kbCards(), api.kbCoverage(), api.kbReview(), api.kbEvalCases(), api.kbEvalRuns(),
      ]);
      setData(overview);
      setCards(cardList.items || []);
      setQuality(coverage);
      setReviewItems(review.items || []);
      setEvalCases(cases.items || []);
      setEvalRun(runs.items?.[0] || null);
    } catch (e) {
      toast(e.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function rebuild() {
    setBusy(true);
    try {
      const out = await api.kbRebuild();
      toast(`索引已重建：${out.sources} 个来源 / ${out.chunks} 个块`);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function search() {
    const query = q.trim();
    if (!query) return;
    setSearching(true);
    try {
      setResult(await api.kbSearch({ q: query, subject, grade, limit: 8 }));
    } catch (e) {
      toast(e.message);
    } finally {
      setSearching(false);
    }
  }

  async function refreshCards() {
    const out = await api.kbCards();
    setCards(out.items || []);
  }

  async function createCard() {
    if (!form.title.trim() || !form.body.trim()) {
      toast('标题和正文不能为空');
      return;
    }
    setCardBusy(true);
    try {
      const card = await api.kbCardCreate({
        ...form,
        subject,
        grade,
      });
      toast('知识卡已创建为草稿，添加教材引用后才能发布');
      setForm({ title: '', body: '', type: 'concept', lessonId: '' });
      setSelectedCard(card);
      await refreshCards();
    } catch (e) {
      toast(e.message);
    } finally {
      setCardBusy(false);
    }
  }

  async function openCard(id) {
    setCardBusy(true);
    try {
      setSelectedCard(await api.kbCard(id));
    } catch (e) {
      toast(e.message);
    } finally {
      setCardBusy(false);
    }
  }

  async function cardAction(card, action) {
    setCardBusy(true);
    try {
      const out = action === 'submit' ? await api.kbCardSubmit(card.id)
        : action === 'publish' ? await api.kbCardPublish(card.id)
          : await api.kbCardArchive(card.id);
      setSelectedCard(out);
      await refreshCards();
      toast(action === 'submit' ? '已提交审核' : action === 'publish' ? '已发布' : '已归档');
    } catch (e) {
      toast(e.message);
    } finally {
      setCardBusy(false);
    }
  }

  async function addRef(item) {
    if (!selectedCard) {
      toast('先在上方知识卡列表点「详情」，选中要补引用的卡');
      return;
    }
    setCardBusy(true);
    try {
      await api.kbCardAddRef(selectedCard.id, { chunkId: item.chunkId, quote: item.preview });
      setSelectedCard(await api.kbCard(selectedCard.id));
      await refreshCards();
      toast('引用已加入并校验');
    } catch (e) {
      toast(e.message);
    } finally {
      setCardBusy(false);
    }
  }

  async function removeRef(ref) {
    if (!selectedCard) return;
    setCardBusy(true);
    try {
      await api.kbCardRemoveRef(selectedCard.id, ref.id);
      setSelectedCard(await api.kbCard(selectedCard.id));
      await refreshCards();
      toast('引用已移除');
    } catch (e) {
      toast(e.message);
    } finally {
      setCardBusy(false);
    }
  }

  async function createEval() {
    if (!evalForm.query.trim()) { toast('请填写评测问题'); return; }
    if (!evalForm.lessonId.trim() && !evalForm.expectedPage.trim()) { toast('至少填写课时 ID 或期望页码'); return; }
    setQualityBusy(true);
    try {
      await api.kbEvalCreate({
        query: evalForm.query,
        lessonId: evalForm.lessonId,
        expectedPage: evalForm.expectedPage,
      });
      setEvalForm({ query: '', lessonId: '', expectedPage: '' });
      const cases = await api.kbEvalCases();
      setEvalCases(cases.items || []);
      toast('评测用例已加入');
    } catch (e) {
      toast(e.message);
    } finally {
      setQualityBusy(false);
    }
  }

  async function runEval() {
    setQualityBusy(true);
    try {
      const out = await api.kbEvalRun();
      setEvalRun(out);
      toast(`评测完成：recall@5 ${Math.round((out.recallAt5 || 0) * 100)}% · MRR ${out.mrr}`);
    } catch (e) {
      toast(e.message);
    } finally {
      setQualityBusy(false);
    }
  }

  async function deleteEval(id) {
    setQualityBusy(true);
    try {
      await api.kbEvalDelete(id);
      setEvalCases((cur) => cur.filter((item) => item.id !== id));
      toast('评测用例已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setQualityBusy(false);
    }
  }

  const sources = data?.sources || [];

  return (
    <>
      <PageHead icon={IconBookMarked} title="知识库" desc="教材、课标、课外书与专项的统一检索底座；知识卡必须引用可回查原文，审核通过后才参与教学。">
        <button className="btn ghost mini" onClick={load} disabled={loading}><IconRefresh size={14} />刷新</button>
        <button className="btn pri mini" onClick={rebuild} disabled={busy}>{busy ? '重建中…' : '重建索引'}</button>
      </PageHead>

      {loading ? <Loading /> : (
        <>
          <div className="overview-strip">
            <Stat label="来源" value={data?.sourcesTotal ?? 0} note="教材/课标/课外书/专项" />
            <Stat label="检索块" value={data?.chunks ?? 0} note={`按页/章节/模块切块 · 向量 ${data?.embeddings ?? 0} 块`} />
            <Stat label="知识卡" value={data?.cards ?? cards.length} note={`已发布 ${data?.cardsByStatus?.published || 0}`} />
            <Stat label="检索次数" value={data?.queries ?? 0} note={data?.lastQuery ? `最近 ${data.lastQuery.usedIn}` : '尚无记录'} />
          </div>

          <div className="card">
            <div className="card-head"><h3>检索体检</h3><span className="muted">输入课堂里的真实问题，检查是否命中；命中后可把该块引用到知识卡</span></div>
            <div className="teacher-toolbar" style={{ marginBottom: 10 }}>
              <input className="i" value={q} onChange={(e) => setQ(e.target.value)} placeholder="例如：9+7 为什么要进位" style={{ flex: 1, minWidth: 220 }} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} />
              <input className="i" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="学科（可选）" style={{ width: 120 }} />
              <input className="i" value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="年级（可选）" style={{ width: 120 }} />
              <button className="btn pri mini" onClick={search} disabled={searching || !q.trim()}>{searching ? '检索中…' : '检索'}</button>
            </div>
            {result ? (
              <>
                <div className="muted" style={{ marginBottom: 8 }}>
                  命中 {result.items?.length || 0} 条 · {result.latencyMs}ms
                  {selectedCard ? <span> · 正在为「{selectedCard.title}」补引用</span> : null}
                </div>
                {result.items?.map((item) => (
                  <div className="row" key={item.chunkId} style={{ alignItems: 'flex-start' }}>
                    <span className="pill pen">{item.kind}</span>
                    <div className="grow">
                      <div style={{ fontSize: '.84rem' }}>
                        <b>{item.sourceTitle || item.kind}</b>
                        {locatorText(item.locator) ? <span className="muted"> · {locatorText(item.locator)}</span> : null}
                      </div>
                      <div className="muted" style={{ fontSize: '.74rem', lineHeight: 1.65 }}>{item.preview}</div>
                    </div>
                    <span className="pill">{item.score}</span>
                    <button className="btn ghost mini" disabled={cardBusy || !selectedCard} onClick={() => addRef(item)}>引用</button>
                  </div>
                ))}
                {!result.items?.length ? <p className="muted">没有命中。检查来源是否已重建，或换一个更具体的问法。</p> : null}
              </>
            ) : <p className="muted">还没有检索。零结果不是失败，先看是来源缺失还是问法太泛。</p>}
          </div>

          <div className="card">
            <div className="card-head">
              <h3>知识卡</h3>
              <span className="muted">{cards.length} 张 · 草稿需引用教材原文并通过审核才能发布</span>
            </div>
            <div className="teacher-toolbar" style={{ marginBottom: 10, alignItems: 'flex-start' }}>
              <input className="i" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="知识卡标题" style={{ flex: 1, minWidth: 180 }} />
              <select className="i" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} style={{ width: 120 }}>
                {CARD_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <input className="i" value={form.lessonId} onChange={(e) => setForm({ ...form, lessonId: e.target.value })} placeholder="课时 ID（可选）" style={{ width: 160 }} />
              <button className="btn pri mini" onClick={createCard} disabled={cardBusy}>新建草稿</button>
            </div>
            <textarea
              className="i"
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="这张卡要教什么？写成可以直接用于讲解的短段落，再用检索结果补教材引用。"
              rows={3}
              style={{ width: '100%', marginBottom: 10 }}
            />

            <div className="table-wrap">
              <table className="ug-table">
                <thead><tr><th>标题</th><th>类型</th><th>状态</th><th className="num">引用</th><th className="num">版本</th><th>操作</th></tr></thead>
                <tbody>
                  {cards.map((card) => (
                    <tr key={card.id}>
                      <td className="strong">{card.title}</td>
                      <td>{CARD_TYPES.find(([value]) => value === card.type)?.[1] || card.type}</td>
                      <td><StatusPill status={card.status} /></td>
                      <td className="num">{card.verifiedRefs}/{card.refCount}</td>
                      <td className="num">{card.version || '—'}</td>
                      <td>
                        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                          <button className="btn ghost mini" disabled={cardBusy} onClick={() => openCard(card.id)}>详情</button>
                          {card.status === 'draft' || card.status === 'stale' ? <button className="btn ghost mini" disabled={cardBusy} onClick={() => cardAction(card, 'submit')}>提交</button> : null}
                          {card.status === 'review' || card.status === 'stale' ? <button className="btn pri mini" disabled={cardBusy} onClick={() => cardAction(card, 'publish')}>发布</button> : null}
                          {card.status !== 'archived' ? <button className="btn ghost danger mini" disabled={cardBusy} onClick={() => cardAction(card, 'archive')}>归档</button> : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!cards.length ? <tr><td className="ug-empty" colSpan={6}>还没有知识卡。先写一张草稿，再从检索结果里补引用。</td></tr> : null}
                </tbody>
              </table>
            </div>

            {selectedCard ? (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <div><b>{selectedCard.title}</b> <StatusPill status={selectedCard.status} /> <span className="muted">v{selectedCard.version || 0}</span></div>
                    <p className="muted" style={{ lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>{selectedCard.body}</p>
                  </div>
                  <button className="btn ghost mini" onClick={() => setSelectedCard(null)}>收起</button>
                </div>
                <div className="muted" style={{ fontSize: '.72rem', marginBottom: 6 }}>教材引用（{selectedCard.refs?.length || 0}）</div>
                {(selectedCard.refs || []).map((ref) => (
                  <div className="row" key={ref.id} style={{ alignItems: 'flex-start' }}>
                    <span className={`pill ${ref.verified === 1 ? 'ok' : 'mark'}`}>{ref.verified === 1 ? '已校验' : ref.reason || '待校验'}</span>
                    <div className="grow">
                      <div className="muted" style={{ fontSize: '.74rem' }}>{ref.quote}</div>
                      <div className="muted" style={{ fontSize: '.68rem' }}>{ref.sourceTitle || ref.sourceId} · {locatorText(ref.locator) || ref.chunkId}</div>
                    </div>
                    <button className="btn ghost danger mini" disabled={cardBusy} onClick={() => removeRef(ref)}>移除</button>
                  </div>
                ))}
                {!selectedCard.refs?.length ? <p className="muted">还没有引用。到上方检索结果里点「引用」。</p> : null}
              </div>
            ) : null}
          </div>

          <div className="card">
            <div className="card-head"><h3>质量与评测</h3><span className="muted">覆盖率看缺口，审核队列看风险，黄金集看检索是否真的能命中</span></div>
            {quality ? (
              <>
                <div className="row" style={{ gap: 18, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span><b>{quality.chunkCoverage}%</b> <span className="muted">课时有检索块</span></span>
                  <span><b>{quality.cardCoverage}%</b> <span className="muted">课时有已发布知识卡</span></span>
                  <span><b>{quality.gaps?.length || 0}</b> <span className="muted">个课时缺块</span></span>
                  <span><b>{quality.cards?.review || 0}</b> <span className="muted">张待审核</span></span>
                  <span><b>{evalRun ? `${Math.round((evalRun.recallAt5 || 0) * 100)}%` : '—'}</b> <span className="muted">最近 recall@5</span></span>
                </div>
                {quality.gaps?.length ? (
                  <p className="hint">优先补块：{quality.gaps.slice(0, 5).map((item) => `${item.subject}·${item.title}`).join('、')}</p>
                ) : <p className="hint">所有课时都已有检索块。</p>}
                {reviewItems.length ? (
                  <div style={{ marginTop: 8 }}>
                    <div className="muted" style={{ fontSize: '.72rem', marginBottom: 4 }}>待处理知识卡</div>
                    {reviewItems.slice(0, 6).map((item) => (
                      <div className="row" key={item.id}>
                        <StatusPill status={item.status} />
                        <span className="grow">{item.title}</span>
                        <span className="muted" style={{ fontSize: '.7rem' }}>{item.verifiedRefs}/{item.refCount} 条引用</span>
                        <button className="btn ghost mini" onClick={() => openCard(item.id)}>处理</button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            ) : <p className="muted">正在读取覆盖率…</p>}

            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--line)' }}>
              <div className="row" style={{ marginBottom: 6 }}>
                <b style={{ flex: 1 }}>黄金评测集</b>
                <button className="btn pri mini" onClick={runEval} disabled={qualityBusy || !evalCases.length}>运行评测</button>
              </div>
              <div className="teacher-toolbar" style={{ marginBottom: 8 }}>
                <input className="i" value={evalForm.query} onChange={(e) => setEvalForm({ ...evalForm, query: e.target.value })} placeholder="真实课堂问题" style={{ flex: 1, minWidth: 180 }} />
                <input className="i" value={evalForm.lessonId} onChange={(e) => setEvalForm({ ...evalForm, lessonId: e.target.value })} placeholder="期望课时 ID" style={{ width: 150 }} />
                <input className="i" value={evalForm.expectedPage} onChange={(e) => setEvalForm({ ...evalForm, expectedPage: e.target.value })} placeholder="期望页码（可选）" style={{ width: 140 }} />
                <button className="btn ghost mini" onClick={createEval} disabled={qualityBusy}>加入</button>
              </div>
              {evalCases.length ? (
                <div className="table-wrap">
                  <table className="ug-table">
                    <thead><tr><th>问题</th><th>期望</th><th>操作</th></tr></thead>
                    <tbody>
                      {evalCases.map((item) => (
                        <tr key={item.id}>
                          <td>{item.query}</td>
                          <td className="muted">{item.lessonId || item.expectedPage || item.expectedChunkId}</td>
                          <td><button className="btn ghost danger mini" onClick={() => deleteEval(item.id)} disabled={qualityBusy}>删除</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="muted">还没有评测用例。至少加一条，才能量化检索质量。</p>}
              {evalRun ? (
                <div className="hint" style={{ marginTop: 8 }}>
                  最近一次：{evalRun.hitCount}/{evalRun.caseCount} 命中，recall@5 {Math.round((evalRun.recallAt5 || 0) * 100)}%，MRR {evalRun.mrr}
                  {evalRun.details?.some((item) => !item.hit) ? `；未命中：${evalRun.details.filter((item) => !item.hit).slice(0, 3).map((item) => item.query).join('、')}` : ''}
                </div>
              ) : null}
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>来源</h3><span className="muted">{sources.length} 个</span></div>
            <div className="table-wrap">
              <table className="ug-table">
                <thead><tr><th>类型</th><th>标题</th><th>学科</th><th>年级/册次</th><th className="num">块数</th><th>状态</th></tr></thead>
                <tbody>
                  {sources.map((source) => (
                    <tr key={source.id}>
                      <td><span className="pill">{source.kind}</span></td>
                      <td className="strong">{source.title || source.refId}</td>
                      <td>{source.subject || '—'}</td>
                      <td>{[source.grade, source.term, source.edition].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="num">{source.chunkCount}</td>
                      <td><span className={`pill ${source.status === 'published' ? 'ok' : 'warn'}`}>{source.status}</span></td>
                    </tr>
                  ))}
                  {!sources.length ? <tr><td className="ug-empty" colSpan={6}>还没有来源。导入教材后点「重建索引」。</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>

          <p className="hint">
            <IconSparkles size={13} /> 知识卡 P1 已接入检索与审核；混合检索、覆盖率与页内对话在后续 Wave 继续。
          </p>
        </>
      )}
    </>
  );
}
