import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, PageHead, useToast } from '../components.jsx';
import { IconBookMarked, IconRefresh, IconSparkles } from '../icons.jsx';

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

export default function KnowledgeBase() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [subject, setSubject] = useState('');
  const [grade, setGrade] = useState('');
  const [result, setResult] = useState(null);
  const [searching, setSearching] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.kbOverview());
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

  const sources = data?.sources || [];

  return (
    <>
      <PageHead icon={IconBookMarked} title="知识库" desc="教材、课标、课外书与专项的统一检索底座；引用可回查，只检索已发布内容。">
        <button className="btn ghost mini" onClick={load} disabled={loading}><IconRefresh size={14} />刷新</button>
        <button className="btn pri mini" onClick={rebuild} disabled={busy}>{busy ? '重建中…' : '重建索引'}</button>
      </PageHead>

      {loading ? <Loading /> : (
        <>
          <div className="overview-strip">
            <Stat label="来源" value={data?.sourcesTotal ?? 0} note="教材/课标/课外书/专项" />
            <Stat label="检索块" value={data?.chunks ?? 0} note="按页/章节/模块切块" />
            <Stat label="倒排词条" value={data?.postings ?? 0} note="纯 JS BM25" />
            <Stat label="检索次数" value={data?.queries ?? 0} note={data?.lastQuery ? `最近 ${data.lastQuery.usedIn}` : '尚无记录'} />
          </div>

          <div className="card">
            <div className="card-head"><h3>检索体检</h3><span className="muted">输入课堂里的真实问题，检查是否命中、命中哪一页</span></div>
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
                  </div>
                ))}
                {!result.items?.length ? <p className="muted">没有命中。检查来源是否已重建，或换一个更具体的问法。</p> : null}
              </>
            ) : <p className="muted">还没有检索。零结果不是失败，先看是来源缺失还是问法太泛。</p>}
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
            <IconSparkles size={13} /> 知识库 P0 先做检索底座；知识卡、审核、页内对话与覆盖率在 P1。
          </p>
        </>
      )}
    </>
  );
}
