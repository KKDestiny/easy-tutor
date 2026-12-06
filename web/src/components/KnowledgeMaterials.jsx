import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Modal, useToast } from '../components.jsx';
import { IconBookOpen, IconRefresh } from '../icons.jsx';
import './knowledgeMaterials.css';

const KIND_LABEL = {
  textbook: '教材',
  standard: '课标',
  reading: '课外书',
  special: '专项',
};

function kindLabel(kind) {
  return KIND_LABEL[kind] || kind || '资料';
}

function locatorText(locator) {
  if (!locator || typeof locator !== 'object') return '';
  if (locator.page) return `第 ${locator.page} 页`;
  if (locator.chapter) return `第 ${locator.chapter} 章${locator.title ? ` · ${locator.title}` : ''}`;
  if (locator.module) return String(locator.title || locator.module);
  if (locator.ref) return String(locator.ref);
  if (locator.lessonTitle) return String(locator.lessonTitle);
  return '';
}

function when(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { hour12: false });
}

const META_LABEL = {
  version: '版本',
  totalLessons: '课时数',
  author: '作者',
  band: '学段',
  category: '类别',
  level: '难度',
  count: '条数',
};

function metaText(meta) {
  if (!meta || typeof meta !== 'object') return '';
  return Object.entries(meta)
    .filter(([, value]) => value !== '' && value != null)
    .slice(0, 3)
    .map(([key, value]) => `${META_LABEL[key] || key}: ${value}`)
    .join(' · ');
}

export default function KnowledgeMaterials({ open = false, onClose }) {
  const toast = useToast();
  const [sources, setSources] = useState([]);
  const [sourcesBusy, setSourcesBusy] = useState(false);
  const [reindexingId, setReindexingId] = useState('');
  const [tab, setTab] = useState('sources');
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailQuery, setDetailQuery] = useState('');
  const [rawSourceId, setRawSourceId] = useState('');
  const [rawKind, setRawKind] = useState('');
  const [rawQuery, setRawQuery] = useState('');
  const [rawParams, setRawParams] = useState({ sourceId: '', kind: '', q: '', offset: 0 });
  const [rawData, setRawData] = useState({ items: [], total: 0, offset: 0, limit: 30 });
  const [rawBusy, setRawBusy] = useState(false);

  const loadSources = useCallback(async () => {
    setSourcesBusy(true);
    try {
      const out = await api.kbSources({ limit: 500 });
      setSources(Array.isArray(out.items) ? out.items : []);
    } catch (e) {
      toast(e.message || '读取资料失败');
    } finally {
      setSourcesBusy(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!open) { setDetail(null); return; }
    loadSources();
  }, [open, loadSources]);

  async function reindexSource(source) {
    setReindexingId(source.id);
    try {
      const out = await api.kbSourceReindex(source.id);
      toast(out.removed ? '原资料已不在资料库，已移出知识库' : `已更新索引：${out.chunks} 个块`);
      await loadSources();
    } catch (e) {
      toast(e.message || '更新索引失败');
    } finally {
      setReindexingId('');
    }
  }

  const kindOptions = useMemo(() => {
    const counts = new Map();
    for (const source of sources) counts.set(source.kind, (counts.get(source.kind) || 0) + 1);
    return [...counts.entries()].map(([value, count]) => ({
      value,
      count,
      label: kindLabel(value),
    }));
  }, [sources]);

  const filteredSources = useMemo(() => {
    const text = query.trim().toLowerCase();
    return sources.filter((source) => {
      if (kind && source.kind !== kind) return false;
      if (!text) return true;
      return `${source.title || ''} ${source.subject || ''} ${source.grade || ''} ${source.refId || ''}`
        .toLowerCase().includes(text);
    });
  }, [sources, kind, query]);

  const rawSourceChoices = useMemo(
    () => sources.filter((source) => !rawKind || source.kind === rawKind),
    [sources, rawKind],
  );

  useEffect(() => {
    if (!open || tab !== 'raw') return undefined;
    let alive = true;
    setRawBusy(true);
    api.kbChunks({ ...rawParams, limit: 30 })
      .then((out) => { if (alive) setRawData(out); })
      .catch((e) => { if (alive) toast(e.message || '读取原始数据失败'); })
      .finally(() => { if (alive) setRawBusy(false); });
    return () => { alive = false; };
  }, [open, tab, rawParams, toast]);

  async function openSource(source, options = {}) {
    setDetailBusy(true);
    try {
      const out = await api.kbSource(source.id, {
        q: options.q || '',
        offset: 0,
        limit: 40,
      });
      setDetail({ ...out, q: options.q || '' });
      setDetailQuery(options.q || '');
    } catch (e) {
      toast(e.message || '读取资料原始数据失败');
    } finally {
      setDetailBusy(false);
    }
  }

  async function loadMoreDetail() {
    if (!detail || detail.chunks.length >= detail.total) return;
    setDetailBusy(true);
    try {
      const out = await api.kbSource(detail.source.id, {
        q: detail.q || '',
        offset: detail.chunks.length,
        limit: 40,
      });
      setDetail((cur) => ({ ...out, chunks: [...cur.chunks, ...out.chunks] }));
    } catch (e) {
      toast(e.message || '继续读取失败');
    } finally {
      setDetailBusy(false);
    }
  }

  async function searchDetail() {
    if (!detail) return;
    setDetailBusy(true);
    try {
      const q = detailQuery.trim();
      const out = await api.kbSource(detail.source.id, { q, offset: 0, limit: 40 });
      setDetail({ ...out, q });
    } catch (e) {
      toast(e.message || '搜索原始数据失败');
    } finally {
      setDetailBusy(false);
    }
  }

  function searchRaw() {
    setRawParams((cur) => ({ ...cur, q: rawQuery.trim(), offset: 0 }));
  }

  function chooseRawKind(value) {
    const selected = sources.find((source) => source.id === rawSourceId);
    const nextSourceId = selected && (!value || selected.kind === value) ? rawSourceId : '';
    setRawKind(value);
    setRawSourceId(nextSourceId);
    setRawParams((cur) => ({ ...cur, kind: value, sourceId: nextSourceId, offset: 0 }));
  }

  function chooseRawSource(value) {
    setRawSourceId(value);
    setRawParams((cur) => ({ ...cur, sourceId: value, offset: 0 }));
  }

  const rawPage = Math.floor(rawData.offset / (rawData.limit || 30)) + 1;
  const rawPages = Math.max(1, Math.ceil(rawData.total / (rawData.limit || 30)));

  if (!open) return null;

  return (
    <>
      <Modal
        title="资料与原始数据"
        onClose={onClose}
        wide
        bodyClassName="kb-materials-body"
        sheetStyle={{ height: 'min(86vh, 820px)' }}
        bodyStyle={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}
        footer={(
          <div className="modal-actions">
            <span className="muted" style={{ marginRight: 'auto' }}>
              {tab === 'sources' ? `${sources.length} 个已索引来源` : `${rawData.total} 个原始分块`}
            </span>
            <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
          </div>
        )}
      >
        <div className="kb-materials">
          <div className="kb-material-tabs">
            <button type="button" className={tab === 'sources' ? 'on' : ''} onClick={() => setTab('sources')}>全部资料</button>
            <button type="button" className={tab === 'raw' ? 'on' : ''} onClick={() => setTab('raw')}>原始数据</button>
          </div>

          {tab === 'sources' ? (
            <>
              <div className="kb-filter-row">
                <button type="button" className={!kind ? 'on' : ''} onClick={() => setKind('')}>
                  全部<em>{sources.length}</em>
                </button>
                {kindOptions.map((item) => (
                  <button type="button" key={item.value}
                    className={kind === item.value ? 'on' : ''}
                    onClick={() => setKind(item.value)}>
                    {item.label}<em>{item.count}</em>
                  </button>
                ))}
              </div>
              <div className="teacher-toolbar kb-material-toolbar">
                <input className="i" value={query} onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索资料标题、学科或年级" style={{ flex: 1, minWidth: 220 }} />
                <span className="muted">{filteredSources.length} / {sources.length} 个来源</span>
              </div>
              <p className="hint" style={{ margin: '0 0 8px' }}>
                资料本体在「教材」「课外阅读」「专项训练」里：新增、修改、删除都去对应资料库；改完在这里点「更新索引」，全量刷新用页面上的「重建索引」。
              </p>
              {sourcesBusy ? <p className="muted">正在读取资料…</p> : null}
              <div className="table-wrap">
                <table className="ug-table">
                  <thead><tr><th>类型</th><th className="kb-col-title">标题</th><th>学科</th><th>年级/册次</th><th className="num">块数</th><th>更新时间</th><th>操作</th></tr></thead>
                  <tbody>
                    {filteredSources.map((source) => (
                      <tr key={source.id}>
                        <td><span className="pill">{kindLabel(source.kind)}</span></td>
                        <td className="kb-col-title">
                          <div className="kb-source-title">{source.title || source.refId}</div>
                        </td>
                        <td>{source.subject || '—'}</td>
                        <td>{[source.grade, source.term, source.edition].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="num">{source.chunkCount}</td>
                        <td className="kb-muted-time">{when(source.updatedAt)}</td>
                        <td>
                          <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                            <button type="button" className="btn ghost mini" onClick={() => openSource(source)}>
                              查看原文
                            </button>
                            {source.kind === 'textbook' ? (
                              <a className="btn ghost mini" href={`/textbook/${encodeURIComponent(source.refId)}`} target="_blank" rel="noreferrer">
                                原文件
                              </a>
                            ) : null}
                            {source.kind === 'reading' ? (
                              <a className="btn ghost mini" href={`/read-book/${encodeURIComponent(source.refId)}`} target="_blank" rel="noreferrer">
                                原文件
                              </a>
                            ) : null}
                            <button type="button" className="btn ghost mini"
                              disabled={reindexingId === source.id}
                              onClick={() => reindexSource(source)}>
                              {reindexingId === source.id ? '更新中…' : '更新索引'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {!filteredSources.length && !sourcesBusy ? (
                      <tr><td className="ug-empty" colSpan={7}>没有符合条件的资料。导入教材或课外书后点「重建索引」。</td></tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div className="kb-filter-row">
                <button type="button" className={!rawKind ? 'on' : ''} onClick={() => chooseRawKind('')}>
                  全部类型<em>{sources.length}</em>
                </button>
                {kindOptions.map((item) => (
                  <button type="button" key={item.value}
                    className={rawKind === item.value ? 'on' : ''}
                    onClick={() => chooseRawKind(item.value)}>
                    {item.label}<em>{item.count}</em>
                  </button>
                ))}
              </div>
              <div className="kb-filter-row kb-filter-scroll">
                <button type="button" className={!rawSourceId ? 'on' : ''} onClick={() => chooseRawSource('')}>
                  全部来源
                </button>
                {rawSourceChoices.map((source) => (
                  <button type="button" key={source.id}
                    className={rawSourceId === source.id ? 'on' : ''}
                    title={source.title || source.refId}
                    onClick={() => chooseRawSource(source.id)}>
                    {source.title || source.refId}
                  </button>
                ))}
              </div>
              <div className="teacher-toolbar kb-material-toolbar">
                <input className="i" value={rawQuery} onChange={(event) => setRawQuery(event.target.value)}
                  placeholder="搜索原始文本" style={{ flex: 1, minWidth: 180 }}
                  onKeyDown={(event) => { if (event.key === 'Enter') searchRaw(); }} />
                <button type="button" className="btn pri mini" onClick={searchRaw}>查询</button>
                <span className="muted">共 {rawData.total} 块</span>
              </div>

              <div className="kb-raw-list">
                {rawData.items.map((chunk) => (
                  <article className="kb-raw-chunk" key={chunk.id}>
                    <div className="kb-raw-chunk-head">
                      <span className="pill">{kindLabel(chunk.sourceKind)}</span>
                      <b>{chunk.sourceTitle}</b>
                      <span className="muted">{locatorText(chunk.locator) || `块 ${chunk.seq}`}</span>
                      <button type="button" className="btn ghost mini"
                        onClick={() => openSource({ id: chunk.sourceId, kind: chunk.sourceKind, title: chunk.sourceTitle })}>
                        查看来源
                      </button>
                    </div>
                    <pre className="kb-raw-text">{chunk.text}</pre>
                  </article>
                ))}
                {!rawData.items.length && !rawBusy ? <p className="muted">没有符合条件的原始数据。</p> : null}
                {rawBusy ? <p className="muted">正在读取原始数据…</p> : null}
              </div>

              <div className="kb-pager">
                <button type="button" className="btn ghost mini" disabled={rawBusy || rawPage <= 1}
                  onClick={() => setRawParams((cur) => ({ ...cur, offset: Math.max(0, cur.offset - 30) }))}>上一页</button>
                <span className="muted">第 {rawPage} / {rawPages} 页</span>
                <button type="button" className="btn ghost mini" disabled={rawBusy || rawPage >= rawPages}
                  onClick={() => setRawParams((cur) => ({ ...cur, offset: cur.offset + 30 }))}>下一页</button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {detail ? (
        <Modal
          title={`${detail.source.title || detail.source.refId} · 原始数据`}
          onClose={() => setDetail(null)}
          wide
          footer={(
            <div className="modal-actions">
              <span className="muted" style={{ marginRight: 'auto' }}>
                已加载 {detail.chunks.length} / {detail.total} 块
              </span>
              <button type="button" className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button>
            </div>
          )}
        >
          <div className="kb-source-meta">
            <span className="pill">{kindLabel(detail.source.kind)}</span>
            <span>{[detail.source.subject, detail.source.grade, detail.source.term, detail.source.edition].filter(Boolean).join(' · ') || '未标注学科年级'}</span>
            {metaText(detail.source.meta) ? <span className="muted">{metaText(detail.source.meta)}</span> : null}
            {detail.source.kind === 'textbook' ? (
              <a className="btn ghost mini" href={`/textbook/${encodeURIComponent(detail.source.refId)}`} target="_blank" rel="noreferrer">
                <IconBookOpen size={13} />打开教材原文件
              </a>
            ) : null}
            {detail.source.kind === 'reading' ? (
              <a className="btn ghost mini" href={`/read-book/${encodeURIComponent(detail.source.refId)}`} target="_blank" rel="noreferrer">
                <IconBookOpen size={13} />打开课外书原文件
              </a>
            ) : null}
          </div>

          <div className="teacher-toolbar kb-material-toolbar">
            <input className="i" value={detailQuery} onChange={(event) => setDetailQuery(event.target.value)}
              placeholder="在这份资料里搜索原文" style={{ flex: 1, minWidth: 200 }}
              onKeyDown={(event) => { if (event.key === 'Enter') searchDetail(); }} />
            <button type="button" className="btn ghost mini" onClick={searchDetail} disabled={detailBusy}>
              <IconRefresh size={13} />搜索
            </button>
            <span className="muted">{detail.total} 块</span>
          </div>

          <div className="kb-raw-list">
            {detail.chunks.map((chunk) => (
              <article className="kb-raw-chunk" key={chunk.id}>
                <div className="kb-raw-chunk-head">
                  <span className="pill">块 {chunk.seq}</span>
                  <span className="muted">{locatorText(chunk.locator) || '未标注位置'}</span>
                </div>
                <pre className="kb-raw-text">{chunk.text}</pre>
              </article>
            ))}
            {!detail.chunks.length && !detailBusy ? <p className="muted">没有匹配的原始数据。</p> : null}
            {detailBusy ? <p className="muted">正在读取…</p> : null}
          </div>
          {detail.chunks.length < detail.total ? (
            <div className="kb-pager">
              <button type="button" className="btn ghost mini" onClick={loadMoreDetail} disabled={detailBusy}>
                加载更多（剩余 {detail.total - detail.chunks.length} 块）
              </button>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
