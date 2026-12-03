import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { PageHead, Select, useToast } from '../components.jsx';
import { IconReport, IconSparkles } from '../icons.jsx';
import { renderMarkdown } from '../markdown.js';

function ReportDetail({ detail }) {
  if (!detail) return null;
  const citations = detail.citations || [];
  return (
    <div className="dr-report-body">
      <div className="dr-report-meta">
        <span className="pill ok">{detail.generatedBy === 'llm' ? 'AI 综合' : '本地证据简报'}</span>
        <span className="muted">{citations.length} 条引用</span>
        {detail.createdAt ? <span className="muted">· {new Date(detail.createdAt).toLocaleString()}</span> : null}
      </div>
      <div className="md-body" dangerouslySetInnerHTML={{ __html: renderMarkdown(detail.report) }} />
      {citations.length ? (
        <div className="dr-citations">
          <b>引用来源</b>
          {citations.slice(0, 12).map((item, index) => (
            <div className="row" key={`${item.chunkId}-${index}`} style={{ alignItems: 'flex-start', marginTop: 6 }}>
              <span className="pill pen">{item.locator?.page || item.locator?.ref || item.kind}</span>
              <div className="grow">
                <div style={{ fontSize: '.76rem' }}>{item.sourceTitle || item.kind}</div>
                <div className="muted" style={{ fontSize: '.72rem', lineHeight: 1.6 }}>{String(item.quote || '').slice(0, 180)}</div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function DeepResearch({ initialLearnerId = '' }) {
  const toast = useToast();
  const [learners, setLearners] = useState([]);
  const [learnerId, setLearnerId] = useState(initialLearnerId || '');
  const [query, setQuery] = useState('');
  const [reports, setReports] = useState([]);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await api.researchList();
      setReports(out.items || []);
    } catch (e) {
      toast(e.message);
    }
  }, [toast]);

  useEffect(() => {
    api.learners().then((rows) => setLearners(rows || [])).catch(() => setLearners([]));
    load();
  }, [load]);

  useEffect(() => {
    if (initialLearnerId) setLearnerId(initialLearnerId);
  }, [initialLearnerId]);

  async function create() {
    const value = query.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      const out = await api.researchCreate({ query: value, learnerId });
      setDetail(out);
      setQuery('');
      await load();
      toast(out.status === 'done' ? '研究简报已生成' : '已生成证据简报');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openReport(id) {
    try {
      setDetail(await api.researchGet(id));
    } catch (e) {
      toast(e.message);
    }
  }

  return (
    <>
      <PageHead
        icon={IconReport}
        title="深度研究"
        desc="把一个教学问题拆成多个检索角度，合并教材/课标证据后生成可回查的研究简报。"
      />
      <div className="card">
        <div className="teacher-toolbar" style={{ marginBottom: 10 }}>
          <input
            className="i"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="例如：一年级凑十法怎么教，常见错误有哪些"
            style={{ flex: 1, minWidth: 260 }}
            onKeyDown={(e) => { if (e.key === 'Enter') create(); }}
          />
          <Select
            value={learnerId}
            onChange={setLearnerId}
            options={[{ value: '', label: '不绑定孩子' }, ...learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))]}
            ariaLabel="研究绑定的孩子"
            className="ug-select"
          />
          <button className="btn pri mini" onClick={create} disabled={busy || !query.trim()}>
            {busy ? '研究中…' : '开始研究'}
          </button>
        </div>
        <p className="hint"><IconSparkles size={13} /> 研究只使用知识库里的教材/课标证据；没有证据时会明确写出缺口，不编造结论。</p>
      </div>

      <div className="dr-columns">
        <aside className="card dr-history">
          <div className="card-head"><h3>历史简报</h3><span className="muted">{reports.length} 份</span></div>
          <div className="dr-history-list">
            {reports.map((item) => (
              <button
                type="button"
                key={item.id}
                className={`side-link${detail?.id === item.id ? ' on' : ''}`}
                onClick={() => openReport(item.id)}
              >
                <b>{item.query}</b>
                <span className="muted">
                  {item.grade || '通用'} · {item.citationCount} 条引用 · {new Date(item.createdAt).toLocaleDateString()}
                </span>
              </button>
            ))}
            {!reports.length ? <p className="muted">还没有研究简报。</p> : null}
          </div>
        </aside>
        <section className="card dr-report">
          <div className="card-head">
            <h3>{detail?.query || '研究报告'}</h3>
            {detail?.learner?.name ? <span className="muted">{detail.learner.name}</span> : null}
          </div>
          {detail ? (
            <ReportDetail detail={detail} />
          ) : (
            <div className="dr-empty">
              <IconReport size={26} />
              <p>输入一个教学问题，或从左侧打开一份历史简报。</p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
