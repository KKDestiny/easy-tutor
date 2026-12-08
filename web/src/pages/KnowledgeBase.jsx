import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, Modal, PageHead, useToast } from '../components.jsx';
import GradeAudiencePicker from '../components/GradeAudiencePicker.jsx';
import KnowledgeMaterials from '../components/KnowledgeMaterials.jsx';
import { IconBookMarked, IconRefresh, IconSparkles, IconUpload } from '../icons.jsx';
import { useUiState } from '../uiState.js';
import './knowledgeBase.css';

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

const SOURCE_LABELS = {
  textbook: '教材',
  standard: '课标',
  reading: '课外书',
  special: '专项',
};

const KB_TABS = [
  { key: 'basis', label: 'AI 依据', hint: 'AI 现在能检索哪些资料' },
  { key: 'search', label: '试问一个问题', hint: '检查能不能找到教材依据' },
  { key: 'cards', label: '教学卡', hint: '把需要反复讲的内容写下来' },
];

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

function DocumentUploadModal({ onClose, onUploaded }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [audience, setAudience] = useState([]);
  const [busy, setBusy] = useState(false);

  async function upload() {
    if (!file) { toast('请选择要上传的资料'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      if (title.trim()) form.append('title', title.trim());
      if (subject.trim()) form.append('subject', subject.trim());
      form.append('audienceGrades', JSON.stringify(audience));
      const out = await api.kbUploadDocument(form);
      toast(`资料已上传并建立索引：${out.chunkCount || 0} 个块`);
      onUploaded?.(out);
    } catch (e) {
      toast(e.message || '上传失败');
      setBusy(false);
    }
  }

  return (
    <Modal title="上传家庭资料" onClose={() => { if (!busy) onClose(); }}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="btn pri mini" disabled={busy} onClick={upload}>
            {busy ? '解析中…' : '上传并建索引'}
          </button>
        </div>
      )}>
      <label className="f"><span>原文件</span>
        <input className="i" type="file" disabled={busy}
          accept=".pdf,.docx,.doc,.txt,.md,.markdown,.epub,.mobi,.azw,.azw3,.html,.htm,.xhtml,.fb2"
          onChange={(e) => {
            const next = e.target.files?.[0] || null;
            setFile(next);
            if (next && !title) setTitle(next.name.replace(/\.[^.]+$/, ''));
          }} />
      </label>
      <div className="field-pair">
        <label className="f"><span>资料名称</span>
          <input className="i" value={title} maxLength={120} placeholder="例如：三年级数学易错题"
            onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="f"><span>学科（选填）</span>
          <input className="i" value={subject} maxLength={30} placeholder="例如：数学"
            onChange={(e) => setSubject(e.target.value)} />
        </label>
      </div>
      <label className="f"><span>适用年级</span>
        <GradeAudiencePicker value={audience} onChange={setAudience} disabled={busy} />
      </label>
      <p className="hint">支持 PDF / DOCX / TXT / MD / EPUB / MOBI / HTML。上传后会立即切块并进入家庭知识库。</p>
    </Modal>
  );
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
  const [materialsOpen, setMaterialsOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [tab, setTab] = useUiState('kb:tab', 'basis', {
    validate: (value) => KB_TABS.some((item) => item.key === value),
  });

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
      toast('教学卡已创建为草稿，添加教材引用后才能发布');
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
      toast('先在「教学卡」里点「详情」，选中要补引用的卡');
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

  return (
    <>
      <PageHead icon={IconBookMarked} title="知识库" desc="先确认 AI 能检索哪些资料，再用真实问题试一问；需要反复讲的内容做成教学卡，并引用教材原文。">

        <button className="btn ghost mini" onClick={() => setUploadOpen(true)}>
          <IconUpload size={14} />上传资料
        </button>
        <button className="btn ghost mini" onClick={() => setMaterialsOpen(true)}>
          <IconBookMarked size={14} />资料与原始数据
        </button>
        <button className="btn ghost mini" onClick={load} disabled={loading}><IconRefresh size={14} />刷新</button>
        <button className="btn pri mini" onClick={rebuild} disabled={busy}>{busy ? '重建中…' : '重建索引'}</button>
      </PageHead>

      {loading ? <Loading /> : (
        <>
          <div className="overview-strip">
            <Stat label="资料来源" value={data?.sourcesTotal ?? 0} note="教材/课标/课外书/专项" />
            <Stat label="可检索片段" value={data?.chunks ?? 0} note="AI 回答时从这里找原文" />
            <Stat label="教学卡" value={data?.cards ?? cards.length} note={`已发布 ${data?.cardsByStatus?.published || 0}`} />
            <Stat label="检索次数" value={data?.queries ?? 0} note={data?.lastQuery ? '最近已有检索记录' : '尚无记录'} />
          </div>

          <nav className="kb-parent-tabs" aria-label="知识库使用步骤">
            {KB_TABS.map((item, index) => (
              <button type="button" key={item.key}
                className={tab === item.key ? 'on' : ''}
                onClick={() => setTab(item.key)}>
                <b>{index + 1}. {item.label}</b>
                <span>{item.hint}</span>
              </button>
            ))}
          </nav>

          {tab === 'basis' ? (
            <div className="card kb-basis-card">
              <div className="card-head">
                <div>
                  <h3>AI 现在依据什么回答</h3>
                  <p className="muted">AI 会从下面这些资料里找教材原文。导入教材或课外书后，需要重建索引才会生效。</p>
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn ghost mini" onClick={() => setMaterialsOpen(true)}>
                    查看全部资料
                  </button>
                  <button type="button" className="btn pri mini" onClick={rebuild} disabled={busy}>
                    {busy ? '重建中…' : '重建索引'}
                  </button>
                </div>
              </div>
              <div className="kb-source-types">
                {(data?.sources || []).map((item) => (
                  <div className="kb-source-type" key={item.kind}>
                    <span>{SOURCE_LABELS[item.kind] || item.kind}</span>
                    <b>{item.count}</b>
                    <em>个来源</em>
                  </div>
                ))}
                {!data?.sources?.length ? <p className="muted">还没有可检索资料，请先去「教材」或「课外阅读」导入。</p> : null}
              </div>
              <p className="hint">如果 AI 答错或找不到教材，先来这里确认资料是否已索引；也可以用「试问一个问题」检查具体问题能不能命中。</p>
            </div>
          ) : null}

          {tab === 'search' ? (
          <div className="card">
            <div className="card-head"><h3>试问一个问题</h3><span className="muted">输入孩子作业或课堂里的真实问题，看 AI 能不能找到教材依据</span></div>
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
            {!selectedCard ? <p className="hint">如果要给教学卡补引用，先在「教学卡」里点一张卡的「详情」。</p> : null}
          </div>
          ) : null}

          {tab === 'cards' ? (
          <div className="card">
            <div className="card-head">
              <h3>教学卡</h3>
              <span className="muted">{cards.length} 张 · 草稿需引用教材原文并通过审核才能发布</span>
            </div>
            <div className="teacher-toolbar" style={{ marginBottom: 8, alignItems: 'flex-start' }}>
              <input className="i" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="教学卡标题" style={{ flex: 1, minWidth: 180 }} />
              <input className="i" value={form.lessonId} onChange={(e) => setForm({ ...form, lessonId: e.target.value })} placeholder="关联课时 ID（可留空）" style={{ width: 180 }} />
              <button className="btn pri mini" onClick={createCard} disabled={cardBusy}>新建教学卡</button>
            </div>
            <div className="kb-card-type-chips" role="group" aria-label="教学卡类型">
              {CARD_TYPES.map(([value, label]) => (
                <button type="button" key={value}
                  className={form.type === value ? 'on' : ''}
                  onClick={() => setForm({ ...form, type: value })}>
                  {label}
                </button>
              ))}
            </div>
            <textarea
              className="i"
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="这张卡要讲什么？写成可以直接用于讲解的短段落，再到「试问一个问题」里检索教材原文并补引用。"
              rows={3}
              style={{ width: '100%', margin: '8px 0 10px' }}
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
                  {!cards.length ? <tr><td className="ug-empty" colSpan={6}>还没有教学卡。先写一张草稿，再到「试问一个问题」里补教材引用。</td></tr> : null}
                </tbody>
              </table>
            </div>

            {selectedCard ? (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--rule)' }}>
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
                {!selectedCard.refs?.length ? <p className="muted">还没有引用。到「试问一个问题」里检索，再点「引用」。</p> : null}
              </div>
            ) : null}
          </div>
          ) : null}

          <details className="kb-advanced">
            <summary>
              <b>高级：覆盖率、审核与评测</b>
              <span>教研和质量维护使用，日常使用不需要看</span>
            </summary>
          <div className="card kb-advanced-card">
            <div className="card-head"><h3>质量与评测</h3><span className="muted">覆盖率看缺口，审核队列看风险，黄金集看检索是否真的能命中</span></div>
            {quality ? (
              <>
                <div className="row" style={{ gap: 18, flexWrap: 'wrap', marginBottom: 10 }}>
                  <span><b>{quality.chunkCoverage}%</b> <span className="muted">课时有检索块</span></span>
                  <span><b>{quality.cardCoverage}%</b> <span className="muted">课时有已发布教学卡</span></span>
                  <span><b>{quality.gaps?.length || 0}</b> <span className="muted">个课时缺块</span></span>
                  <span><b>{quality.cards?.review || 0}</b> <span className="muted">张待审核</span></span>
                  <span><b>{evalRun ? `${Math.round((evalRun.recallAt5 || 0) * 100)}%` : '—'}</b> <span className="muted">最近 recall@5</span></span>
                </div>
                {quality.gaps?.length ? (
                  <p className="hint">优先补块：{quality.gaps.slice(0, 5).map((item) => `${item.subject}·${item.title}`).join('、')}</p>
                ) : <p className="hint">所有课时都已有检索块。</p>}
                {reviewItems.length ? (
                  <div style={{ marginTop: 8 }}>
                    <div className="muted" style={{ fontSize: '.72rem', marginBottom: 4 }}>待处理教学卡</div>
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

            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed var(--rule)' }}>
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
          </details>

          <p className="hint">
            <IconSparkles size={13} /> 教学卡发布后会用于备课和练习；教材片段会用于问答、作业辅导和深度研究。
          </p>
        </>
      )}

      <KnowledgeMaterials open={materialsOpen} onClose={() => setMaterialsOpen(false)} />
      {uploadOpen ? (
        <DocumentUploadModal
          onClose={() => setUploadOpen(false)}
          onUploaded={async () => {
            setUploadOpen(false);
            await load();
          }} />
      ) : null}
    </>
  );
}
