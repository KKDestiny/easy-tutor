import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { Modal, PageHead, Select } from '../components.jsx';
import { featureLabel, fmtDuration, fmtInt, scopeLabel, shortTokens } from '../usageFormat.js';
import { IconUsage } from '../icons.jsx';

const RANGES = [
  { key: '7', label: '近 7 天', days: 7 },
  { key: '30', label: '近 30 天', days: 30 },
  { key: '90', label: '近 90 天', days: 90 },
  { key: 'all', label: '全部', days: 0 },
];

const FEATURES = [
  { value: '', label: '全部能力' },
  { value: 'qa', label: '问答' },
  { value: 'prep', label: '备课' },
  { value: 'prep_guide', label: '学习建议' },
  { value: 'homework_parse', label: '作业识别' },
  { value: 'homework_evaluate', label: '作业评价' },
  { value: 'homework_tutor', label: '作业辅导' },
  { value: 'textbook_toc', label: '教材目录解析' },
  { value: 'app', label: 'AI 应用' },
  { value: 'chat', label: '其他对话' },
];

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDay = (iso) => String(iso || '').replaceAll('-', '.');

function rangeQuery(range, feature, modelFilter) {
  const q = {};
  const cfg = RANGES.find((r) => r.key === range);
  if (cfg?.days) q.from = new Date(Date.now() - cfg.days * 86400_000).toISOString();
  if (feature) q.feature = feature;
  if (modelFilter) {
    q.providerId = modelFilter.providerId;
    q.model = modelFilter.model;
  }
  return q;
}

function SortTh({ label, field, sort, onSort, plain = false }) {
  const active = sort.key === field;
  return (
    <th className={plain ? '' : 'num'}>
      <button
        type="button"
        className={`ug-sort${active ? ' on' : ''}`}
        onClick={() => onSort(field)}
        title={`按${label}排序`}
      >
        {label}<span>{active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}</span>
      </button>
    </th>
  );
}

function sortRows(rows, sort, getters) {
  const get = getters[sort.key] || getters.totalTokens;
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    const cmp = typeof va === 'number' && typeof vb === 'number'
      ? va - vb
      : String(va).localeCompare(String(vb));
    if (cmp) return sign * cmp;
    return (b.totalTokens || 0) - (a.totalTokens || 0);
  });
}

function TokenHeatmap({ days, loading }) {
  const [tip, setTip] = useState(null);
  const { cells, total } = useMemo(() => {
    const byDate = new Map();
    for (const d of days || []) if (d?.date) byDate.set(d.date, d);
    const values = [...byDate.values()].map((d) => Number(d.tokens) || 0).filter((n) => n > 0).sort((a, b) => a - b);
    const at = (p) => (values.length ? values[Math.min(values.length - 1, Math.floor(values.length * p))] : 0);
    const [q1, q2, q3] = [at(0.25), at(0.5), at(0.75)];
    const levelOf = (n) => (!n ? 0 : n <= q1 ? 1 : n <= q2 ? 2 : n <= q3 ? 3 : 4);

    const today = new Date();
    const start = new Date(today);
    start.setDate(start.getDate() - 364);
    start.setDate(start.getDate() - start.getDay());
    const out = [];
    let sum = 0;
    const cursor = new Date(start);
    while (cursor <= today) {
      const date = isoOf(cursor);
      const rec = byDate.get(date);
      const count = Number(rec?.tokens) || 0;
      const calls = Number(rec?.calls) || 0;
      const errors = Number(rec?.errors) || 0;
      sum += count;
      out.push({ date, count, calls, errors, level: levelOf(count) });
      cursor.setDate(cursor.getDate() + 1);
    }
    return { cells: out, total: sum };
  }, [days]);

  function showTip(e, d) {
    const vw = typeof window === 'undefined' ? 1200 : window.innerWidth;
    const left = Math.max(8, Math.min(vw - 230, e.clientX + 12));
    const top = e.clientY > 120 ? e.clientY - 86 : e.clientY + 16;
    setTip({ d, left, top });
  }

  return (
    <div className="ug-heat card">
      <div className="ug-heat-head">
        <div>
          <b>近一年每日消耗</b>
          <span className="ug-muted"> · 每一格是一天，颜色越深 Token 越多，悬停查看当日明细</span>
        </div>
        <div className="ug-heat-total" title={`${fmtInt(total)} tokens`}>{loading ? '读取中…' : `近一年 ${shortTokens(total)} tokens`}</div>
      </div>
      <div className="ug-heat-scroll" onMouseLeave={() => setTip(null)}>
        <div className="ug-heat-grid" role="img" aria-label="近一年每日 Token 消耗热力图">
          {cells.map((d) => (
            <span
              key={d.date}
              className={`ug-cell lv${d.level}`}
              aria-label={`${fmtDay(d.date)} · ${shortTokens(d.count)} tokens · ${d.calls} 次调用`}
              onMouseEnter={(e) => showTip(e, d)}
              onMouseMove={(e) => showTip(e, d)}
              onClick={(e) => showTip(e, d)}
            />
          ))}
        </div>
      </div>
      {tip ? (
        <div className="ug-tip" style={{ left: tip.left, top: tip.top }}>
          <div className="ug-tip-date">{fmtDay(tip.d.date)}</div>
          <div className="ug-tip-main" title={`${fmtInt(tip.d.count)} tokens`}>{shortTokens(tip.d.count)} tokens</div>
          <div className="ug-tip-sub">
            精确 {fmtInt(tip.d.count)} · {fmtInt(tip.d.calls)} 次调用
            {tip.d.errors ? ` · 失败 ${fmtInt(tip.d.errors)}` : ''}
          </div>
        </div>
      ) : null}
      <div className="ug-heat-foot">
        <span>{cells.length ? `${fmtDay(cells[0].date)} ~ ${fmtDay(cells[cells.length - 1].date)}` : '近一年'}</span>
        <span className="ug-legend">少
          <i className="lv0" /><i className="lv1" /><i className="lv2" /><i className="lv3" /><i className="lv4" />
          多</span>
      </div>
    </div>
  );
}

function DailyBars({ daily }) {
  if (!daily?.length) return <p className="ug-empty">最近 30 天没有消耗。</p>;
  const max = Math.max(...daily.map((d) => d.totalTokens), 1);
  return (
    <div className="ug-bars">
      {daily.map((d) => (
        <span key={d.day} className="ug-bar-col" title={`${d.day}：${shortTokens(d.totalTokens)} tokens（${fmtInt(d.totalTokens)}） / ${d.calls} 次`}>
          <i style={{ height: `${Math.max(4, Math.round((d.totalTokens / max) * 64))}px` }} />
          <em>{d.day.slice(5)}</em>
        </span>
      ))}
    </div>
  );
}

function UsageDetail({ entity, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api.usageEntity({
      scope: entity.scope,
      refId: entity.refId,
      days: 30,
      ...(entity.scope === 'system' ? { refTitle: entity.refTitle } : {}),
    })
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.message || '读取失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [entity]);

  const t = data?.total || {};

  return (
    <Modal wide title={`用量明细 · ${entity.refTitle}`} onClose={onClose}>
      {loading ? <p className="ug-empty">读取中…</p> : error ? <p className="ug-error">{error}</p> : !data ? null : (
        <div className="ug-detail">
          <div className="ug-cards">
            <div className="ug-card">
              <i>总 Token</i>
              <b title={`${fmtInt(t.totalTokens)} tokens`}>{shortTokens(t.totalTokens)}</b>
              <em>输入 {shortTokens(t.promptTokens)} · 输出 {shortTokens(t.completionTokens)}</em>
            </div>
            <div className="ug-card">
              <i>调用次数</i>
              <b>{fmtInt(t.calls)}</b>
              <em>失败 {fmtInt(t.errors)} 次</em>
            </div>
            <div className="ug-card">
              <i>近 30 天</i>
              <b>{shortTokens((data.daily || []).reduce((s, d) => s + d.totalTokens, 0))}</b>
              <em>{(data.daily || []).length ? `${data.daily.length} 天有消耗` : '无消耗'}</em>
            </div>
          </div>

          <h4 className="ug-sub">按能力拆分</h4>
          {data.features?.length ? (
            <div className="ug-table-wrap">
              <table className="ug-table">
                <thead><tr><th>能力</th><th className="num">输入</th><th className="num">输出</th><th className="num">合计</th><th className="num">次数</th><th className="num">失败</th></tr></thead>
                <tbody>
                  {data.features.map((f) => (
                    <tr key={f.feature}>
                      <td>{featureLabel(f.feature)}</td>
                      <td className="num" title={fmtInt(f.promptTokens)}>{shortTokens(f.promptTokens)}</td>
                      <td className="num" title={fmtInt(f.completionTokens)}>{shortTokens(f.completionTokens)}</td>
                      <td className="num strong" title={fmtInt(f.totalTokens)}>{shortTokens(f.totalTokens)}</td>
                      <td className="num">{fmtInt(f.calls)}</td>
                      <td className={`num${f.errors ? ' bad' : ''}`}>{fmtInt(f.errors)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="ug-empty">还没有记录。</p>}

          <h4 className="ug-sub">近 30 天</h4>
          <DailyBars daily={data.daily} />

          <h4 className="ug-sub">供应商 / 模型</h4>
          {data.models?.length ? (
            <div className="ug-table-wrap">
              <table className="ug-table">
                <thead><tr><th>供应商</th><th>模型</th><th className="num">合计</th><th className="num">次数</th></tr></thead>
                <tbody>
                  {data.models.map((m, i) => (
                    <tr key={`${m.providerId}-${m.model}-${i}`}>
                      <td>{m.providerName}</td>
                      <td className="mono">{m.model}</td>
                      <td className="num strong" title={fmtInt(m.totalTokens)}>{shortTokens(m.totalTokens)}</td>
                      <td className="num">{fmtInt(m.calls)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="ug-empty">还没有记录。</p>}

          <h4 className="ug-sub">最近调用</h4>
          {data.recent?.length ? (
            <div className="ug-table-wrap">
              <table className="ug-table">
                <thead><tr><th>时间</th><th>能力</th><th>模型</th><th className="num">输入</th><th className="num">输出</th><th className="num">耗时</th></tr></thead>
                <tbody>
                  {data.recent.map((r, i) => (
                    <tr key={i}>
                      <td>{new Date(r.createdAt).toLocaleString('zh-CN', { hour12: false })}</td>
                      <td>{featureLabel(r.feature)}{r.ok === false ? <span className="ug-bad"> 失败</span> : null}</td>
                      <td className="mono">{r.model || '未记录'}</td>
                      <td className="num" title={fmtInt(r.promptTokens)}>{shortTokens(r.promptTokens)}</td>
                      <td className="num" title={fmtInt(r.completionTokens)}>{shortTokens(r.completionTokens)}</td>
                      <td className="num">{fmtDuration(r.durationMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="ug-empty">还没有记录。</p>}
        </div>
      )}
    </Modal>
  );
}

export default function Usage() {
  const [range, setRange] = useUiState('usage:range', '30', {
    validate: (value) => RANGES.some((item) => item.key === value),
  });
  const [feature, setFeature] = useUiState('usage:feature', '', {
    validate: (value) => FEATURES.some((item) => item.value === value),
  });
  const [modelFilter, setModelFilter] = useUiState('usage:model', null);
  const [overview, setOverview] = useState(null);
  const [entities, setEntities] = useState([]);
  const [apps, setApps] = useState([]);
  const [systemTasks, setSystemTasks] = useState([]);
  const [options, setOptions] = useState([]);
  const [daily, setDaily] = useState(null);
  const [loading, setLoading] = useState(true);
  const [dailyLoading, setDailyLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [tick, setTick] = useState(0);
  const sortOk = (value) => value && typeof value.key === 'string' && ['asc', 'desc'].includes(value.dir);
  const [modelSort, setModelSort] = useUiState('usage:sort:model', { key: 'totalTokens', dir: 'desc' }, { validate: sortOk });
  const [entitySort, setEntitySort] = useUiState('usage:sort:entity', { key: 'totalTokens', dir: 'desc' }, { validate: sortOk });
  const [appSort, setAppSort] = useUiState('usage:sort:app', { key: 'totalTokens', dir: 'desc' }, { validate: sortOk });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const q = rangeQuery(range, feature, modelFilter);
    Promise.all([api.usageOverview(q), api.usageEntities(q), api.usageApps(q), api.usageSystem(q)])
      .then(([ov, es, as, sys]) => {
        if (!alive) return;
        setOverview(ov);
        setEntities(es?.entities || []);
        setApps(as?.apps || []);
        setSystemTasks(sys?.tasks || []);
      })
      .catch((e) => { if (alive) setError(e.message || '读取失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [range, feature, modelFilter, tick]);

  useEffect(() => {
    let alive = true;
    api.usageOptions()
      .then((out) => { if (alive) setOptions(out?.models || []); })
      .catch(() => { if (alive) setOptions([]); });
    return () => { alive = false; };
  }, [tick]);

  useEffect(() => {
    if (!modelFilter || !options.length) return;
    if (!options.some((m) => m.providerId === modelFilter.providerId && m.model === modelFilter.model)) {
      setModelFilter(null);
    }
  }, [modelFilter, options, setModelFilter]);

  useEffect(() => {
    let alive = true;
    setDailyLoading(true);
    api.usageDaily(365)
      .then((out) => { if (alive) setDaily(out?.days || []); })
      .catch(() => { if (alive) setDaily([]); })
      .finally(() => { if (alive) setDailyLoading(false); });
    return () => { alive = false; };
  }, [tick]);

  const models = overview?.byModel || [];
  const total = overview?.total || { promptTokens: 0, completionTokens: 0, totalTokens: 0, calls: 0, errors: 0 };
  const sortedModels = useMemo(() => sortRows(models, modelSort, {
    provider: (r) => r.providerName,
    model: (r) => r.model,
    promptTokens: (r) => r.promptTokens,
    completionTokens: (r) => r.completionTokens,
    totalTokens: (r) => r.totalTokens,
    calls: (r) => r.calls,
    errors: (r) => r.errors,
  }), [models, modelSort]);
  const sortedEntities = useMemo(() => sortRows(entities, entitySort, {
    name: (r) => r.refTitle,
    totalTokens: (r) => r.totalTokens,
    calls: (r) => r.calls,
    last: (r) => (r.lastAt ? new Date(r.lastAt).getTime() : 0),
  }), [entities, entitySort]);
  const sortedApps = useMemo(() => sortRows(apps, appSort, {
    name: (r) => r.refTitle,
    promptTokens: (r) => r.promptTokens,
    completionTokens: (r) => r.completionTokens,
    totalTokens: (r) => r.totalTokens,
    calls: (r) => r.calls,
    errors: (r) => r.errors,
    last: (r) => (r.lastAt ? new Date(r.lastAt).getTime() : 0),
  }), [apps, appSort]);

  const toggleSort = (setter) => (field) => setter((cur) => (
    cur.key === field ? { key: field, dir: cur.dir === 'desc' ? 'asc' : 'desc' } : { key: field, dir: 'desc' }
  ));

  const selectedModelKey = modelFilter ? `${modelFilter.providerId}|${modelFilter.model}` : '';
  const modelSelectOptions = useMemo(() => [
    { value: '', label: '全部供应商 / 模型' },
    ...options.map((m) => ({
      value: `${m.providerId}|${m.model}`,
      label: `${m.providerName} / ${m.model}`,
    })),
  ], [options]);

  return (
    <>
      <PageHead
        icon={IconUsage}
        title="AI 用量"
        desc="问答、备课、作业识别与评价、教材目录解析等所有实际调用大模型的地方，按厂商返回的 usage 统计输入与输出 Token；系统后台任务单独列出。没有返回 usage 的调用不记录，连接测试不计入。"
      >
        <button className="btn ghost mini" onClick={() => setTick((x) => x + 1)} disabled={loading}>刷新</button>
      </PageHead>

      <TokenHeatmap days={daily} loading={dailyLoading} />

      <div className="ug-filters">
        <div className="ug-seg">
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={range === r.key ? 'on' : ''} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
        <Select
          className="ug-select"
          ariaLabel="能力筛选"
          value={feature}
          onChange={setFeature}
          options={FEATURES}
          menuWidth={200}
        />
        <Select
          className="ug-select"
          ariaLabel="供应商 / 模型筛选"
          value={selectedModelKey}
          disabled={!options.length}
          onChange={(v) => {
            const hit = options.find((m) => `${m.providerId}|${m.model}` === v);
            setModelFilter(hit ? { providerId: hit.providerId, model: hit.model } : null);
          }}
          options={modelSelectOptions}
          menuWidth={420}
        />
        <span className="ug-loading">{loading ? '读取中…' : ''}</span>
      </div>

      {error ? <p className="ug-error">{error}</p> : null}

      <div className="ug-cards">
        <div className="ug-card">
          <i>总 Token</i>
          <b title={`${fmtInt(total.totalTokens)} tokens`}>{shortTokens(total.totalTokens)}</b>
          <em title={`输入 ${fmtInt(total.promptTokens)} · 输出 ${fmtInt(total.completionTokens)}`}>
            输入 {shortTokens(total.promptTokens)} · 输出 {shortTokens(total.completionTokens)}
          </em>
        </div>
        <div className="ug-card">
          <i>调用次数</i>
          <b>{fmtInt(total.calls)}</b>
          <em>实际产生 Token 的调用</em>
        </div>
        <div className="ug-card">
          <i>失败（但计费）</i>
          <b className={total.errors ? 'bad' : ''}>{fmtInt(total.errors)}</b>
          <em>消耗了 Token 但没出结果</em>
        </div>
        <div className="ug-card">
          <i>有消耗的孩子</i>
          <b>{fmtInt(entities.length)}</b>
          <em>当前筛选范围内</em>
        </div>
        <div className="ug-card">
          <i>有消耗的 AI 应用</i>
          <b>{fmtInt(apps.length)}</b>
          <em>当前筛选范围内</em>
        </div>
        <div className="ug-card">
          <i>系统任务</i>
          <b>{fmtInt(systemTasks.length)}</b>
          <em>教材解析、后台备课等</em>
        </div>
      </div>

      <h3 className="ug-sub">按能力</h3>
      <div className="ug-table-wrap">
        <table className="ug-table">
          <thead>
            <tr>
              <th>能力</th><th>统计范围</th>
              <th className="num">输入</th><th className="num">输出</th><th className="num">合计</th>
              <th className="num">次数</th><th className="num">失败</th><th>最近</th>
            </tr>
          </thead>
          <tbody>
            {overview?.byFeature?.length ? overview.byFeature.map((f) => (
              <tr key={`${f.scope}:${f.feature}`}>
                <td className="strong">{featureLabel(f.feature)}</td>
                <td><span className="tag">{scopeLabel(f.scope)}</span></td>
                <td className="num" title={fmtInt(f.promptTokens)}>{shortTokens(f.promptTokens)}</td>
                <td className="num" title={fmtInt(f.completionTokens)}>{shortTokens(f.completionTokens)}</td>
                <td className="num strong" title={fmtInt(f.totalTokens)}>{shortTokens(f.totalTokens)}</td>
                <td className="num">{fmtInt(f.calls)}</td>
                <td className={`num${f.errors ? ' bad' : ''}`}>{fmtInt(f.errors)}</td>
                <td>{f.lastAt ? new Date(f.lastAt).toLocaleDateString('zh-CN') : '暂无'}</td>
              </tr>
            )) : (
              <tr><td colSpan={8} className="ug-empty">{loading ? '读取中…' : '这个范围里还没有 Token 消耗。'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h3 className="ug-sub">供应商 / 模型</h3>
      <div className="ug-table-wrap">
        <table className="ug-table">
          <thead>
            <tr>
              <SortTh label="供应商" field="provider" sort={modelSort} onSort={toggleSort(setModelSort)} plain />
              <SortTh label="模型" field="model" sort={modelSort} onSort={toggleSort(setModelSort)} plain />
              <SortTh label="输入" field="promptTokens" sort={modelSort} onSort={toggleSort(setModelSort)} />
              <SortTh label="输出" field="completionTokens" sort={modelSort} onSort={toggleSort(setModelSort)} />
              <SortTh label="合计" field="totalTokens" sort={modelSort} onSort={toggleSort(setModelSort)} />
              <SortTh label="次数" field="calls" sort={modelSort} onSort={toggleSort(setModelSort)} />
              <SortTh label="失败" field="errors" sort={modelSort} onSort={toggleSort(setModelSort)} />
            </tr>
          </thead>
          <tbody>
            {sortedModels.length ? sortedModels.map((m, i) => (
              <tr key={`${m.providerId}|${m.model}|${i}`}>
                <td>{m.providerName}</td>
                <td className="mono">{m.model}</td>
                <td className="num" title={fmtInt(m.promptTokens)}>{shortTokens(m.promptTokens)}</td>
                <td className="num" title={fmtInt(m.completionTokens)}>{shortTokens(m.completionTokens)}</td>
                <td className="num strong" title={fmtInt(m.totalTokens)}>{shortTokens(m.totalTokens)}</td>
                <td className="num">{fmtInt(m.calls)}</td>
                <td className={`num${m.errors ? ' bad' : ''}`}>{fmtInt(m.errors)}</td>
              </tr>
            )) : (
              <tr><td colSpan={7} className="ug-empty">{loading ? '读取中…' : '这个范围里还没有 Token 消耗。配置模型并问答/备课后，这里会自动出现数据。'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h3 className="ug-sub">按孩子</h3>
      <div className="ug-table-wrap">
        <table className="ug-table">
          <thead>
            <tr>
              <SortTh label="孩子" field="name" sort={entitySort} onSort={toggleSort(setEntitySort)} plain />
              <SortTh label="合计" field="totalTokens" sort={entitySort} onSort={toggleSort(setEntitySort)} />
              <SortTh label="调用" field="calls" sort={entitySort} onSort={toggleSort(setEntitySort)} />
              <th>能力拆分</th>
              <SortTh label="最近使用" field="last" sort={entitySort} onSort={toggleSort(setEntitySort)} plain />
              <th />
            </tr>
          </thead>
          <tbody>
            {sortedEntities.length ? sortedEntities.map((e) => (
              <tr key={`${e.scope}:${e.refId}`}>
                <td className="strong">{e.refTitle}</td>
                <td className="num strong" title={fmtInt(e.totalTokens)}>{shortTokens(e.totalTokens)}</td>
                <td className="num">{fmtInt(e.calls)}</td>
                <td>
                  <div className="ug-feats">
                    {(e.features || []).slice(0, 4).map((f) => (
                      <span key={f.feature} className="ug-feat" title={`${fmtInt(f.totalTokens)} tokens / ${f.calls} 次`}>
                        {featureLabel(f.feature)} {shortTokens(f.totalTokens)}
                      </span>
                    ))}
                  </div>
                </td>
                <td>{e.lastAt ? new Date(e.lastAt).toLocaleDateString('zh-CN') : '暂无'}</td>
                <td className="num"><button className="btn ghost mini" onClick={() => setDetail(e)}>详情</button></td>
              </tr>
            )) : (
              <tr><td colSpan={6} className="ug-empty">{loading ? '读取中…' : '这个范围里还没有消耗。'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h3 className="ug-sub">系统任务</h3>
      <div className="ug-table-wrap">
        <table className="ug-table">
          <thead>
            <tr>
              <th>任务</th>
              <th className="num">合计</th>
              <th className="num">调用</th>
              <th>能力拆分</th>
              <th>最近使用</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {systemTasks.length ? systemTasks.map((t) => (
              <tr key={`${t.refId}:${t.refTitle}`}>
                <td className="strong">{t.refTitle || '系统'}</td>
                <td className="num strong" title={fmtInt(t.totalTokens)}>{shortTokens(t.totalTokens)}</td>
                <td className="num">{fmtInt(t.calls)}</td>
                <td>
                  <div className="ug-feats">
                    {(t.features || []).slice(0, 4).map((f) => (
                      <span key={f.feature} className="ug-feat" title={`${fmtInt(f.totalTokens)} tokens / ${f.calls} 次`}>
                        {featureLabel(f.feature)} {shortTokens(f.totalTokens)}
                      </span>
                    ))}
                  </div>
                </td>
                <td>{t.lastAt ? new Date(t.lastAt).toLocaleDateString('zh-CN') : '暂无'}</td>
                <td className="num"><button className="btn ghost mini" onClick={() => setDetail(t)}>详情</button></td>
              </tr>
            )) : (
              <tr><td colSpan={6} className="ug-empty">{loading ? '读取中…' : '这个范围里还没有系统任务消耗。'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <h3 className="ug-sub">按 AI 应用</h3>
      <div className="ug-table-wrap">
        <table className="ug-table">
          <thead>
            <tr>
              <SortTh label="应用" field="name" sort={appSort} onSort={toggleSort(setAppSort)} plain />
              <SortTh label="输入" field="promptTokens" sort={appSort} onSort={toggleSort(setAppSort)} />
              <SortTh label="输出" field="completionTokens" sort={appSort} onSort={toggleSort(setAppSort)} />
              <SortTh label="合计" field="totalTokens" sort={appSort} onSort={toggleSort(setAppSort)} />
              <SortTh label="调用" field="calls" sort={appSort} onSort={toggleSort(setAppSort)} />
              <SortTh label="失败" field="errors" sort={appSort} onSort={toggleSort(setAppSort)} />
              <SortTh label="最近使用" field="last" sort={appSort} onSort={toggleSort(setAppSort)} plain />
              <th />
            </tr>
          </thead>
          <tbody>
            {sortedApps.length ? sortedApps.map((e) => (
              <tr key={`${e.scope}:${e.refId}`}>
                <td className="strong">{e.refTitle}</td>
                <td className="num" title={fmtInt(e.promptTokens)}>{shortTokens(e.promptTokens)}</td>
                <td className="num" title={fmtInt(e.completionTokens)}>{shortTokens(e.completionTokens)}</td>
                <td className="num strong" title={fmtInt(e.totalTokens)}>{shortTokens(e.totalTokens)}</td>
                <td className="num">{fmtInt(e.calls)}</td>
                <td className={`num${e.errors ? ' bad' : ''}`}>{fmtInt(e.errors)}</td>
                <td>{e.lastAt ? new Date(e.lastAt).toLocaleDateString('zh-CN') : '暂无'}</td>
                <td className="num"><button className="btn ghost mini" onClick={() => setDetail(e)}>详情</button></td>
              </tr>
            )) : (
              <tr><td colSpan={8} className="ug-empty">{loading ? '读取中…' : '这个范围里还没有 AI 应用消耗。生成或修改应用后，这里会自动出现数据。'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {detail ? <UsageDetail entity={detail} onClose={() => setDetail(null)} /> : null}
    </>
  );
}
