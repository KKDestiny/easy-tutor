import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { ConfirmDialog, Modal, PageHead, Select, useToast } from '../components.jsx';
import ProviderLogo from '../ProviderLogo.jsx';
import { IconArrowUpRight, IconCheck, IconClose, IconGrip, IconModel, IconPlus } from '../icons.jsx';
import {
  HEADER_VARS_HINT, PROTOCOL_OPTIONS, PROVIDER_GROUPS, PROVIDER_PRESETS,
  fmtCtx, getPreset,
} from '../modelPresets.js';

/** 服务端掩码视图 → 本地可编辑草稿 */
function toDraft(p) {
  return {
    ...p,
    presetKey: p.presetKey || '',
    apiKeyDraft: '',
    models: (p.models || []).map((m) => ({
      id: String(m.id || ''),
      contextWindow: m.contextWindow ?? null,
      maxTokens: m.maxTokens ?? null,
    })),
    currentModel: p.currentModel || '',
    headers: (p.headers || []).map((h) => ({ name: h.name || '', value: h.value || '' })),
    enabled: p.enabled !== false,
    lastTest: p.lastTest === 'ok' || p.lastTest === 'fail' ? p.lastTest : '',
  };
}

function normalizeConfig(cfg) {
  return {
    currentId: cfg?.currentId || null,
    providers: (cfg?.providers || []).map(toDraft),
  };
}

function fromPreset(preset) {
  const id = `prov_${Math.random().toString(36).slice(2, 10)}`;
  return {
    id,
    presetKey: preset.key,
    name: preset.name,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    hasKey: false,
    apiKeyMasked: '',
    apiKeyDraft: '',
    models: (preset.models || []).map((m) => ({ ...m })),
    currentModel: preset.models?.[0]?.id || '',
    headers: (preset.headers || []).map((h) => ({ ...h })),
    enabled: true,
    lastTest: '',
  };
}

function activeOf(cfg) {
  if (!cfg) return null;
  const enabled = cfg.providers.filter((p) => p.enabled);
  const p = enabled.find((x) => x.id === cfg.currentId) || enabled[0] || null;
  if (!p) return null;
  const model = p.models.some((m) => m.id === p.currentModel)
    ? p.currentModel
    : (p.models[0]?.id || '');
  const hasKey = p.hasKey || Boolean(p.apiKeyDraft);
  return { providerId: p.id, providerName: p.name, model, hasKey, usable: Boolean(hasKey && p.baseUrl && model) };
}

function serialize(cfg) {
  return {
    currentId: cfg.currentId,
    providers: cfg.providers.map((p) => ({
      id: p.id,
      presetKey: p.presetKey,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      ...(p.apiKeyDraft.trim() ? { apiKey: p.apiKeyDraft.trim() } : {}),
      models: p.models.map((m) => ({
        id: m.id.trim(),
        contextWindow: m.contextWindow,
        maxTokens: m.maxTokens,
      })),
      currentModel: p.currentModel || p.models[0]?.id || '',
      headers: p.headers.filter((h) => h.name.trim()),
      enabled: p.enabled,
      lastTest: p.lastTest || '',
    })),
  };
}

function Logo({ provider, size = 30 }) {
  return <ProviderLogo provider={provider} size={size} />;
}

function ModelDialog({ initial, existingIds, onSave, onClose }) {
  const editing = Boolean(initial);
  const [id, setId] = useState(initial?.id || '');
  const [ctx, setCtx] = useState(initial?.contextWindow ? String(initial.contextWindow) : '128000');
  const [max, setMax] = useState(initial?.maxTokens ? String(initial.maxTokens) : '8192');
  const [error, setError] = useState('');

  function submit() {
    const mid = id.trim();
    if (!mid) return setError('模型 ID 必填');
    if (!editing && existingIds.includes(mid)) return setError('这个模型已经加过了');
    const c = Number(ctx);
    const o = Number(max);
    if (!Number.isFinite(c) || c <= 0) return setError('上下文窗口要是正数');
    if (!Number.isFinite(o) || o <= 0) return setError('最大输出要是正数');
    onSave({ id: mid, contextWindow: Math.round(c), maxTokens: Math.round(o) });
  }

  return (
    <Modal
      title={editing ? '编辑模型' : '添加模型'}
      onClose={onClose}
      footer={(
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn ghost mini" onClick={onClose}>取消</button>
          <button className="btn pri mini" onClick={submit}>保存</button>
        </div>
      )}
    >
      <label className="mp-field">
        <span>模型 ID(厂商文档里的 model 名)</span>
        <input
          className="i"
          value={id}
          autoFocus
          placeholder="deepseek-chat / glm-4.6 / gpt-4.1"
          onChange={(e) => setId(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        />
      </label>
      <div className="mp-pair">
        <label className="mp-field">
          <span>上下文窗口(tokens)</span>
          <input className="i" type="number" min="1" value={ctx} onChange={(e) => setCtx(e.target.value)} />
        </label>
        <label className="mp-field">
          <span>最大输出(tokens)</span>
          <input className="i" type="number" min="1" value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
      </div>
      {error ? <p className="mp-error">{error}</p> : null}
    </Modal>
  );
}

export default function ModelSettings({ embedded = false }) {
  const toast = useToast();
  const [cfg, setCfgState] = useState(null);
  const cfgRef = useRef(null);
  const [selId, setSelId] = useUiState('modelsettings:provider', null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [gallery, setGallery] = useState(false);
  const [modelDialog, setModelDialog] = useState(null); // { index: number|null }
  const [testing, setTesting] = useState(null);
  const [testResult, setTestResult] = useState(null);
  const [confirmProvider, setConfirmProvider] = useState(null);
  const [removingProvider, setRemovingProvider] = useState(false);
  const [dragProvider, setDragProvider] = useState(null);
  const [dropProvider, setDropProvider] = useState(null);
  const [dragModel, setDragModel] = useState(null);
  const [dropModel, setDropModel] = useState(null);

  function commit(next) {
    cfgRef.current = next;
    setCfgState(next);
  }

  useEffect(() => {
    let alive = true;
    api.models()
      .then((out) => {
        if (!alive) return;
        const next = normalizeConfig(out);
        cfgRef.current = next;
        setCfgState(next);
        setSelId((cur) => (
          cur && next.providers.some((p) => p.id === cur)
            ? cur
            : (next.currentId || next.providers[0]?.id || null)
        ));
      })
      .catch((e) => { if (alive) setLoadError(e.message || '载入模型配置失败'); });
    return () => { alive = false; };
  }, []);

  async function persist(next) {
    if (!next) return;
    setSaving(true);
    try {
      const saved = await api.saveModels(serialize(next));
      const smap = new Map((saved.providers || []).map((p) => [p.id, p]));
      const cur = cfgRef.current;
      const merged = {
        ...cur,
        currentId: Object.prototype.hasOwnProperty.call(saved, 'currentId') ? saved.currentId : cur.currentId,
        providers: cur.providers.map((p) => {
          const s = smap.get(p.id);
          if (!s) return p;
          return {
            ...p,
            hasKey: s.hasKey,
            apiKeyMasked: s.apiKeyMasked,
            apiKeyDraft: p.apiKeyDraft && !s.hasKey ? p.apiKeyDraft : '',
          };
        }),
      };
      commit(merged);
    } catch (e) {
      toast(e.message || '保存失败');
    } finally {
      setSaving(false);
    }
  }

  const saveNow = () => persist(cfgRef.current);

  function patchProvider(id, fn) {
    const cur = cfgRef.current;
    commit({ ...cur, providers: cur.providers.map((p) => (p.id === id ? fn(p) : p)) });
  }

  function patchSelected(fn) {
    if (selId) patchProvider(selId, fn);
  }

  function pickPreset(preset) {
    const cur = cfgRef.current;
    const draft = fromPreset(preset);
    const dup = cur.providers.filter((p) => p.name === draft.name).length;
    if (dup) draft.name = `${draft.name} ${dup + 1}`;
    const next = {
      ...cur,
      currentId: cur.currentId || draft.id,
      providers: [...cur.providers, draft],
    };
    commit(next);
    setSelId(draft.id);
    setGallery(false);
    persist(next);
  }

  async function removeProvider() {
    if (!confirmProvider) return;
    const p = confirmProvider;
    setRemovingProvider(true);
    const cur = cfgRef.current;
    const providers = cur.providers.filter((x) => x.id !== p.id);
    const currentId = cur.currentId === p.id
      ? (providers.find((x) => x.enabled)?.id || providers[0]?.id || null)
      : cur.currentId;
    const next = { ...cur, currentId, providers };
    commit(next);
    setSelId((id) => (id === p.id ? currentId || providers[0]?.id || null : id));
    await persist(next);
    setRemovingProvider(false);
    setConfirmProvider(null);
  }

  function moveProvider(fromId, toId, after) {
    if (!fromId || !toId || fromId === toId) return;
    const cur = cfgRef.current;
    const from = cur.providers.findIndex((p) => p.id === fromId);
    if (from < 0) return;
    const providers = [...cur.providers];
    const [item] = providers.splice(from, 1);
    const at = providers.findIndex((p) => p.id === toId);
    if (at < 0) return;
    providers.splice(after ? at + 1 : at, 0, item);
    const next = { ...cur, providers };
    commit(next);
    persist(next);
  }

  function moveModel(from, to, after) {
    if (!selected || from === to) return;
    const cur = cfgRef.current;
    const next = {
      ...cur,
      providers: cur.providers.map((p) => {
        if (p.id !== selected.id) return p;
        const models = [...p.models];
        const [moved] = models.splice(from, 1);
        const at = to > from ? to - 1 : to;
        models.splice(after ? at + 1 : at, 0, moved);
        return { ...p, models };
      }),
    };
    commit(next);
    persist(next);
  }

  function toggleEnabled(p) {
    const cur = cfgRef.current;
    const enabling = !p.enabled;
    let currentId = cur.currentId;
    if (!enabling && currentId === p.id) {
      currentId = cur.providers.find((x) => x.id !== p.id && x.enabled)?.id || null;
    }
    if (enabling && !currentId) currentId = p.id;
    const next = {
      ...cur,
      currentId,
      providers: cur.providers.map((x) => (x.id === p.id ? { ...x, enabled: enabling } : x)),
    };
    commit(next);
    persist(next);
  }

  function setCurrent(p) {
    const cur = cfgRef.current;
    const next = {
      ...cur,
      currentId: p.id,
      providers: cur.providers.map((x) => (x.id === p.id ? { ...x, enabled: true } : x)),
    };
    commit(next);
    persist(next);
  }

  function setDefaultModel(p, modelId) {
    const cur = cfgRef.current;
    const next = {
      ...cur,
      currentId: p.id,
      providers: cur.providers.map((x) => (x.id === p.id
        ? { ...x, currentModel: modelId, enabled: true }
        : x)),
    };
    commit(next);
    persist(next);
  }

  function saveModel(entry) {
    if (!modelDialog || !selId) return;
    const cur = cfgRef.current;
    const p = cur.providers.find((x) => x.id === selId);
    if (!p) return;
    const models = [...p.models];
    const old = modelDialog.index === null ? null : models[modelDialog.index];
    if (modelDialog.index === null) models.push(entry);
    else models[modelDialog.index] = entry;
    const wasDefault = !p.currentModel || p.currentModel === old?.id;
    const currentModel = wasDefault ? entry.id : (models.some((m) => m.id === p.currentModel) ? p.currentModel : models[0]?.id || '');
    const next = {
      ...cur,
      providers: cur.providers.map((x) => (x.id === p.id ? { ...x, models, currentModel } : x)),
    };
    commit(next);
    setModelDialog(null);
    persist(next);
  }

  function removeModel(index) {
    if (!selId) return;
    const cur = cfgRef.current;
    const p = cur.providers.find((x) => x.id === selId);
    if (!p) return;
    const removed = p.models[index];
    const models = p.models.filter((_, i) => i !== index);
    const currentModel = p.currentModel === removed?.id ? (models[0]?.id || '') : p.currentModel;
    const next = {
      ...cur,
      providers: cur.providers.map((x) => (x.id === p.id ? { ...x, models, currentModel } : x)),
    };
    commit(next);
    persist(next);
  }

  async function test(modelId) {
    const p = cfgRef.current?.providers.find((x) => x.id === selId);
    if (!p || testing) return;
    const target = modelId || p.models[0]?.id || '';
    setTesting(target || '*');
    setTestResult(null);
    try {
      const result = await api.testModel({
        provider: {
          id: p.id,
          name: p.name,
          protocol: p.protocol,
          baseUrl: p.baseUrl,
          apiKey: p.apiKeyDraft.trim() || undefined,
          models: p.models,
          headers: p.headers.filter((h) => h.name.trim()),
        },
        modelId: target || undefined,
      });
      const ok = Boolean(result?.ok);
      const message = result?.message || (ok ? '连接成功' : '连接失败');
      setTestResult({ ok, message });
      const next = {
        ...cfgRef.current,
        providers: cfgRef.current.providers.map((x) => (x.id === p.id ? { ...x, lastTest: ok ? 'ok' : 'fail' } : x)),
      };
      commit(next);
      // 测试成功才落盘:连同新 Key 一起保存;失败不把坏 Key 写进去
      if (ok) persist(next);
    } catch (e) {
      setTestResult({ ok: false, message: e.message || '连接失败' });
      patchProvider(p.id, (x) => ({ ...x, lastTest: 'fail' }));
    } finally {
      setTesting(null);
    }
  }

  if (!cfg) {
    return (
      <>
        {embedded ? null : <h2>大模型设置</h2>}
        {loadError ? <p className="mp-error">{loadError}</p> : <p className="muted">载入配置…</p>}
      </>
    );
  }

  const active = activeOf(cfg);
  const selected = cfg.providers.find((p) => p.id === selId) || null;
  const preset = selected ? getPreset(selected.presetKey) : null;
  const defaultModelId = selected
    ? (selected.models.some((m) => m.id === selected.currentModel)
      ? selected.currentModel
      : (selected.models[0]?.id || ''))
    : '';

  const dotCls = (p) => {
    if (!p.models.length) return '';
    if (p.lastTest === 'ok') return ' ok';
    if (p.lastTest === 'fail') return ' fail';
    return '';
  };

  const statusPill = (
    <span className={`pill ${active?.usable ? 'ok' : 'warn'}`}>
      {active
        ? `当前：${active.providerName}${active.model ? ` · ${active.model}` : ' · 未选模型'}${active.usable ? '' : '（未配置完整）'}`
        : '未配置模型'}
    </span>
  );

  return (
    <>
      {embedded ? (
        <div className="settings-panel-head model-settings-head">
          <div>
            <h3><IconModel size={18} />大模型设置</h3>
            <p>支持多个供应商，每个供应商可配置多个模型。改动自动保存，API Key 只存本机 SQLite，接口只回传掩码。</p>
          </div>
          {statusPill}
        </div>
      ) : (
        <PageHead
          icon={IconModel}
          title="大模型设置"
          desc="支持多个供应商，每个供应商可配置多个模型。改动自动保存，API Key 只存本机 SQLite，接口只回传掩码。"
        >
          {statusPill}
        </PageHead>
      )}

      {!cfg.providers.length ? (
        <div className="card mp-empty">
          <b>还没有供应商</b>
          <p className="muted">添加一个供应商并填入 API Key 后,备课与提问会调用它;不配置则一直使用本地模板与规则回复。</p>
          <button className="btn pri" onClick={() => setGallery(true)}><IconPlus size={14} /> 添加供应商</button>
        </div>
      ) : (
        <div className="mp">
          <aside className="mp-list" aria-label="模型供应商">
            {cfg.providers.map((p) => {
              const isCurrent = p.id === cfg.currentId;
              return (
                <button
                  key={p.id}
                  type="button"
                  draggable={cfg.providers.length > 1}
                  title={cfg.providers.length > 1 ? '拖动调整顺序，松手自动保存' : undefined}
                  className={`mp-item${p.id === selId ? ' on' : ''}`
                    + `${dragProvider === p.id ? ' is-dragging' : ''}`
                    + `${dropProvider?.id === p.id && dragProvider !== p.id ? (dropProvider.after ? ' drop-after' : ' drop-before') : ''}`}
                  onClick={() => {
                    setSelId(p.id);
                    setTestResult(null);
                    setDragModel(null);
                    setDropModel(null);
                  }}
                  onDragStart={(e) => {
                    setDragProvider(p.id);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', p.id);
                  }}
                  onDragOver={(e) => {
                    if (!dragProvider || dragProvider === p.id) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const r = e.currentTarget.getBoundingClientRect();
                    setDropProvider({ id: p.id, after: e.clientY > r.top + r.height / 2 });
                  }}
                  onDragLeave={() => setDropProvider((cur) => (cur?.id === p.id ? null : cur))}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragProvider && dropProvider) moveProvider(dragProvider, p.id, dropProvider.after);
                    setDragProvider(null);
                    setDropProvider(null);
                  }}
                  onDragEnd={() => {
                    setDragProvider(null);
                    setDropProvider(null);
                  }}
                >
                  <Logo provider={p} />
                  <span className="mp-item-main">
                    <span className="mp-item-name">{p.name}</span>
                    <span className="mp-item-sub">
                      {p.models.length} 个模型{isCurrent ? ' · 当前' : ''}{p.enabled ? '' : ' · 已禁用'}
                    </span>
                  </span>
                  <span
                    className={`mp-dot${dotCls(p)}`}
                    title={!p.models.length
                      ? '还没有模型'
                      : p.lastTest === 'ok'
                        ? '最近一次连接测试成功'
                        : p.lastTest === 'fail'
                          ? '最近一次连接测试失败'
                          : '还没有连接测试过'}
                  />
                  {cfg.providers.length > 1 ? <IconGrip size={14} className="mp-drag-handle" /> : null}
                </button>
              );
            })}
            <button type="button" className="mp-add" onClick={() => setGallery(true)}><IconPlus size={14} /> 添加供应商</button>
          </aside>

          <section className="mp-editor card">
            {!selected ? <p className="muted">还没有选中供应商。</p> : (
              <>
                <div className="mp-title">
                  <Logo provider={selected} size={34} />
                  <div className="mp-title-main">
                    <b>{selected.name}</b>
                    <div className="mp-title-sub">
                      {selected.enabled ? '已启用' : '已禁用'}
                      {saving ? ' · 保存中…' : ' · 改动自动保存'}
                    </div>
                  </div>
                  {selected.id === cfg.currentId ? <span className="mp-tag">当前</span> : null}
                  <span className="grow" />
                  {selected.id !== cfg.currentId ? (
                    <button className="btn ghost mini" onClick={() => setCurrent(selected)}>设为当前</button>
                  ) : null}
                  <button className="btn ghost mini" onClick={() => toggleEnabled(selected)}>
                    {selected.enabled ? '禁用' : '启用'}
                  </button>
                  <button className="btn ghost mini danger" onClick={() => setConfirmProvider(selected)}>删除</button>
                </div>

                <div className="mp-sec">基础配置</div>
                <label className="mp-field">
                  <span>名称</span>
                  <input
                    className="i"
                    value={selected.name}
                    onChange={(e) => patchSelected((p) => ({ ...p, name: e.target.value }))}
                    onBlur={saveNow}
                  />
                </label>
                <label className="mp-field">
                  <span>
                    Base URL
                    {preset?.doc ? (
                      <a className="mp-doc" href={preset.doc} target="_blank" rel="noopener noreferrer">获取 Key <IconArrowUpRight size={11} /></a>
                    ) : null}
                  </span>
                  <input
                    className="i"
                    value={selected.baseUrl}
                    placeholder="https://…/v1"
                    onChange={(e) => patchSelected((p) => ({ ...p, baseUrl: e.target.value }))}
                    onBlur={saveNow}
                  />
                </label>
                <label className="mp-field">
                  <span>API 格式</span>
                  <Select
                    value={selected.protocol}
                    onChange={(v) => {
                      const next = {
                        ...cfgRef.current,
                        providers: cfgRef.current.providers.map((p) => (p.id === selected.id ? { ...p, protocol: v } : p)),
                      };
                      commit(next);
                      persist(next);
                    }}
                    options={PROTOCOL_OPTIONS}
                    ariaLabel="API 格式"
                    menuWidth={380}
                  />
                </label>
                <label className="mp-field">
                  <span>
                    API Key
                    {selected.hasKey ? <em className="mp-masked">{selected.apiKeyMasked}</em> : null}
                  </span>
                  <input
                    className="i"
                    type="password"
                    autoComplete="new-password"
                    value={selected.apiKeyDraft}
                    placeholder={selected.hasKey ? '已保存,留空表示不修改' : '填入 API Key'}
                    onChange={(e) => patchSelected((p) => ({ ...p, apiKeyDraft: e.target.value }))}
                    onBlur={saveNow}
                  />
                </label>

                <div className="mp-sec">
                  自定义请求头
                  <span className="mp-sec-hint">变量：{HEADER_VARS_HINT}</span>
                </div>
                {selected.headers.map((h, i) => (
                  <div className="mp-header-row" key={`h-${i}`}>
                    <input
                      className="i"
                      value={h.name}
                      placeholder="Header 名(如 x-opencode-session)"
                      onChange={(e) => patchSelected((p) => ({
                        ...p,
                        headers: p.headers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                      }))}
                      onBlur={saveNow}
                    />
                    <input
                      className="i"
                      value={h.value}
                      placeholder="值(支持 ${session_id} 等变量)"
                      onChange={(e) => patchSelected((p) => ({
                        ...p,
                        headers: p.headers.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)),
                      }))}
                      onBlur={saveNow}
                    />
                    <button
                      type="button"
                      className="mp-rowact"
                      aria-label="删除这条请求头"
                      onClick={() => {
                        const next = {
                          ...cfgRef.current,
                          providers: cfgRef.current.providers.map((p) => (p.id === selected.id
                            ? { ...p, headers: p.headers.filter((_, j) => j !== i) }
                            : p)),
                        };
                        commit(next);
                        persist(next);
                      }}
                    ><IconClose size={14} /></button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn ghost mini"
                  onClick={() => {
                    const next = {
                      ...cfgRef.current,
                      providers: cfgRef.current.providers.map((p) => (p.id === selected.id
                        ? { ...p, headers: [...p.headers, { name: '', value: '' }] }
                        : p)),
                    };
                    commit(next);
                    persist(next);
                  }}
                ><IconPlus size={14} /> 添加请求头</button>

                <div className="mp-sec">
                  模型列表
                  <span className="mp-sec-hint">拖动排序，松手自动保存；点「设为默认」决定实际调用的大模型</span>
                </div>
                <div className="mp-models">
                  {selected.models.map((m, i) => {
                    const isDefault = m.id === defaultModelId;
                    const isGlobal = isDefault && selected.id === cfg.currentId;
                    return (
                      <div
                        className={`mp-model-row${isGlobal ? ' is-default' : ''}`
                          + `${dragModel === i ? ' is-dragging' : ''}`
                          + `${dropModel?.index === i && dragModel !== i ? (dropModel.after ? ' drop-after' : ' drop-before') : ''}`}
                        key={`${m.id}-${i}`}
                        draggable={selected.models.length > 1}
                        title={selected.models.length > 1 ? '拖动调整顺序，松手自动保存' : undefined}
                        onDragStart={(e) => {
                          setDragModel(i);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', m.id);
                        }}
                        onDragOver={(e) => {
                          if (dragModel === null || dragModel === i) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          const r = e.currentTarget.getBoundingClientRect();
                          setDropModel({ index: i, after: e.clientY > r.top + r.height / 2 });
                        }}
                        onDragLeave={() => setDropModel((cur) => (cur?.index === i ? null : cur))}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragModel !== null && dropModel) moveModel(dragModel, dropModel.index, dropModel.after);
                          setDragModel(null);
                          setDropModel(null);
                        }}
                        onDragEnd={() => {
                          setDragModel(null);
                          setDropModel(null);
                        }}
                      >
                        {selected.models.length > 1 ? <IconGrip size={14} className="mp-drag-handle" /> : null}
                        <code className="mp-model-id">{m.id}</code>
                        {m.contextWindow ? <span className="mp-badge">{fmtCtx(m.contextWindow)} 上下文</span> : null}
                        {m.maxTokens ? <span className="mp-badge">{fmtCtx(m.maxTokens)} 输出</span> : null}
                        {isGlobal ? <span className="mp-tag ok">默认使用中</span> : null}
                        <span className="grow" />
                        <button
                          type="button"
                          className="mp-rowact"
                          disabled={!selected.enabled}
                          title={selected.enabled ? '设为当前使用的大模型' : '先启用这个供应商'}
                          onClick={() => setDefaultModel(selected, m.id)}
                        >
                          {isGlobal ? '默认' : '设为默认'}
                        </button>
                        <button
                          type="button"
                          className="mp-rowact"
                          disabled={Boolean(testing)}
                          onClick={() => test(m.id)}
                        >
                          {testing === m.id ? '测…' : '测试'}
                        </button>
                        <button
                          type="button"
                          className="mp-rowact"
                          onClick={() => setModelDialog({ index: i })}
                        >改</button>
                        <button
                          type="button"
                          className="mp-rowact danger"
                          onClick={() => removeModel(i)}
                        >删</button>
                      </div>
                    );
                  })}
                  {!selected.models.length ? <p className="muted">暂无模型,请添加。</p> : null}
                </div>
                <div className="mp-models-ops">
                  {preset?.models?.length ? (
                    <button
                      type="button"
                      className="btn ghost mini"
                      onClick={() => {
                        const models = preset.models.map((m) => ({ ...m }));
                        const next = {
                          ...cfgRef.current,
                          providers: cfgRef.current.providers.map((p) => (p.id === selected.id
                            ? { ...p, models, currentModel: models[0]?.id || '' }
                            : p)),
                        };
                        commit(next);
                        persist(next);
                      }}
                    >
                      一键填写推荐模型（{preset.models.length}）
                    </button>
                  ) : null}
                  <button type="button" className="btn ghost mini" onClick={() => setModelDialog({ index: null })}><IconPlus size={14} /> 添加模型</button>
                  <button
                    type="button"
                    className="btn ghost mini"
                    disabled={Boolean(testing) || !selected.models.length}
                    onClick={() => test(null)}
                  >
                    {testing === '*' ? '测试中…' : '测试整条供应商'}
                  </button>
                </div>

                {testResult ? (
                  <div className={`mp-test ${testResult.ok ? 'ok' : 'fail'}`}>
                    {testResult.ok ? <IconCheck size={15} /> : <IconClose size={15} />} {testResult.message}
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      )}

      {gallery ? (
        <Modal title="添加供应商" onClose={() => setGallery(false)}>
          <p className="muted" style={{ marginTop: 0 }}>
            选一个预设,自动带出接口地址、API 格式和推荐模型;之后仍可修改。
          </p>
          {PROVIDER_GROUPS.map((group) => {
            const list = PROVIDER_PRESETS.filter((p) => p.group === group.key);
            if (!list.length) return null;
            return (
              <div key={group.key} className="mp-gallery-group">
                <h4>{group.name}</h4>
                <div className="mp-gallery">
                  {list.map((p) => (
                    <button key={p.key} type="button" className="mp-gallery-card" onClick={() => pickPreset(p)}>
                      <Logo provider={p} size={26} />
                      <span className="mp-gallery-name">{p.name}</span>
                      <span className="mp-gallery-meta">
                        {p.models.length ? `${p.models.length} 个模型` : '空白'}{p.models[0] ? ` · ${fmtCtx(p.models[0].contextWindow)}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </Modal>
      ) : null}

      {modelDialog && selected ? (
        <ModelDialog
          initial={modelDialog.index === null ? null : selected.models[modelDialog.index]}
          existingIds={selected.models.map((m) => m.id)}
          onSave={saveModel}
          onClose={() => setModelDialog(null)}
        />
      ) : null}

      {confirmProvider ? (
        <ConfirmDialog
          title="删除供应商"
          message={`删除供应商「${confirmProvider.name}」？已保存的 API Key、模型与请求头会一起删除。`}
          confirmText="删除"
          danger
          busy={removingProvider}
          onCancel={() => { if (!removingProvider) setConfirmProvider(null); }}
          onConfirm={removeProvider}
        />
      ) : null}
    </>
  );
}
