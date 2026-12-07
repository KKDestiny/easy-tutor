import crypto from 'node:crypto';
import { getSetting, setSetting } from './db.js';
import { recordUsage, usageOfResponse } from './usage.js';
import { beginAiActivity } from './aiActivity.js';

/**
 * 多供应商模型配置。
 *
 * settings.llm = {
 *   currentId,
 *   providers: [{
 *     id, presetKey, name, protocol, baseUrl, apiKey,
 *     models: [{ id, contextWindow, maxTokens }],
 *     currentModel, headers: [{ name, value }], enabled, lastTest
 *   }]
 * }
 *
 * 两条铁律:
 *  1. 对外只回掩码(hasKey + apiKeyMasked),明文 Key 不出本模块;
 *  2. 前端回传时没带 apiKey = 不修改;只有显式 null 才清空。
 */

export const PROTOCOLS = ['openai-completions', 'anthropic-messages', 'openai-responses'];

const SETTINGS_KEY = 'llm';
const SESSION_ID = crypto.randomUUID();
const MAX_MODELS = 100;
const MAX_HEADERS = 10;

function bad(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 3)}••••${key.slice(-4)}`;
}

function normalizeModel(input) {
  const id = String(input?.id ?? '').trim();
  if (!id) throw bad('模型 ID 不能为空');
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  };
  return {
    id: id.slice(0, 200),
    contextWindow: num(input?.contextWindow),
    maxTokens: num(input?.maxTokens),
  };
}

function normalizeProvider(input, prevById) {
  if (!input || typeof input !== 'object') throw bad('供应商格式不对');
  const id = String(input.id || '').trim() || `prov_${crypto.randomBytes(5).toString('hex')}`;
  if (id.length > 64) throw bad('供应商 id 过长');
  const name = String(input.name ?? '').trim();
  if (!name) throw bad('供应商名称不能为空');
  if (name.length > 60) throw bad('供应商名称不能超过 60 字');
  const protocol = PROTOCOLS.includes(input.protocol) ? input.protocol : 'openai-completions';
  const baseUrl = String(input.baseUrl ?? '').trim();
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) throw bad('Base URL 必须以 http(s):// 开头');
  if (!Array.isArray(input.models)) throw bad('models 必须是数组');
  const seen = new Set();
  const models = [];
  for (const m of input.models.slice(0, MAX_MODELS)) {
    const item = normalizeModel(m);
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    models.push(item);
  }
  const headers = Array.isArray(input.headers)
    ? input.headers
      .filter((h) => h && String(h.name ?? '').trim())
      .slice(0, MAX_HEADERS)
      .map((h) => ({ name: String(h.name).trim().slice(0, 80), value: String(h.value ?? '').slice(0, 2000) }))
    : [];
  const currentModelRaw = String(input.currentModel ?? '').trim();
  const currentModel = currentModelRaw && seen.has(currentModelRaw) ? currentModelRaw : '';

  const prev = prevById.get(id);
  let apiKey = prev?.apiKey || '';
  if (typeof input.apiKey === 'string' && input.apiKey.trim()) apiKey = input.apiKey.trim();
  else if (input.apiKey === null) apiKey = '';

  const lastTest = input.lastTest === 'ok' || input.lastTest === 'fail' ? input.lastTest : '';
  return {
    id,
    presetKey: String(input.presetKey || '').slice(0, 80),
    name,
    protocol,
    baseUrl,
    apiKey,
    models,
    currentModel,
    headers,
    enabled: input.enabled !== false,
    lastTest,
  };
}

function maskProvider(p) {
  return {
    id: p.id,
    presetKey: p.presetKey || '',
    name: p.name,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    hasKey: Boolean(p.apiKey),
    apiKeyMasked: maskKey(p.apiKey || ''),
    models: (p.models || []).map((m) => ({
      id: m.id,
      contextWindow: m.contextWindow ?? null,
      maxTokens: m.maxTokens ?? null,
    })),
    currentModel: p.currentModel || '',
    headers: (p.headers || []).map((h) => ({ name: h.name, value: h.value || '' })),
    enabled: p.enabled !== false,
    lastTest: p.lastTest === 'ok' || p.lastTest === 'fail' ? p.lastTest : '',
  };
}

function readConfig() {
  const cfg = getSetting(SETTINGS_KEY, null);
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.providers)) {
    return { currentId: null, providers: [] };
  }
  return cfg;
}

export function getLlmSettings() {
  const cfg = readConfig();
  return {
    source: cfg.providers.length ? 'settings' : 'none',
    currentId: cfg.currentId || null,
    providers: cfg.providers.map(maskProvider),
    active: activeSummary(cfg),
  };
}

export function saveLlmSettings(patch) {
  if (!patch || typeof patch !== 'object') throw bad('请求体格式不对');
  const prev = readConfig();
  const prevById = new Map(prev.providers.map((p) => [p.id, p]));
  if (!Array.isArray(patch.providers)) throw bad('providers 必须是数组');
  const providers = patch.providers.map((p) => normalizeProvider(p, prevById));

  let currentId = null;
  const requested = providers.find((p) => p.id === patch.currentId && p.enabled);
  if (requested) currentId = requested.id;
  else {
    const prevCurrent = providers.find((p) => p.id === prev.currentId && p.enabled);
    if (prevCurrent) currentId = prevCurrent.id;
  }
  if (!currentId) currentId = providers.find((p) => p.enabled)?.id || null;

  setSetting(SETTINGS_KEY, { currentId, providers });
  return getLlmSettings();
}

/** 当前供应商:优先 currentId,失效/禁用了就落到第一个启用的。 */
function pickActive(cfg = readConfig()) {
  const enabled = cfg.providers.filter((p) => p.enabled !== false);
  return enabled.find((p) => p.id === cfg.currentId) || enabled[0] || null;
}

function activeProvider() {
  return pickActive(readConfig());
}

function modelOf(p) {
  if (!p) return '';
  const models = p.models || [];
  if (p.currentModel && models.some((m) => m.id === p.currentModel)) return p.currentModel;
  return models[0]?.id || '';
}

function activeSummary(cfg) {
  const p = pickActive(cfg);
  if (!p) return null;
  return {
    providerId: p.id,
    providerName: p.name,
    protocol: p.protocol,
    model: modelOf(p),
    hasKey: Boolean(p.apiKey),
    usable: Boolean(p.apiKey && p.baseUrl && modelOf(p)),
  };
}

/** 供连接测试使用:前端没重新填 Key 时,拿已保存的旧 Key。 */
function storedProvider(id) {
  if (!id) return null;
  return readConfig().providers.find((p) => p.id === id) || null;
}

/** anthropic 适配器自己拼 /v1/messages,baseUrl 尾部的 /v1 要去掉。 */
export function normalizeBaseUrl(protocol, baseUrl) {
  const trimmed = String(baseUrl || '').replace(/\/+$/, '');
  return protocol === 'anthropic-messages' ? trimmed.replace(/\/v1$/i, '') : trimmed;
}

/**
 * 自定义请求头占位符:
 * ${api_key} / ${session_id} / $ENV_NAME / $$(转义成 $)
 */
export function buildRequestHeaders(headers, apiKey) {
  const out = {};
  for (const h of headers || []) {
    const name = String(h?.name || '').trim();
    if (!name) continue;
    out[name] = String(h?.value ?? '').replace(
      /\$\$|\$\{api_key\}|\$\{session_id\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
      (m, env) => {
        if (m === '$$') return '$';
        if (m === '${api_key}') return apiKey || '';
        if (m === '${session_id}') return SESSION_ID;
        return env ? (process.env[env] ?? '') : m;
      },
    );
  }
  return out;
}

function parseText(protocol, data) {
  if (protocol === 'anthropic-messages') {
    return (data?.content || [])
      .filter((x) => x?.type === 'text')
      .map((x) => x.text || '')
      .join('');
  }
  if (protocol === 'openai-responses') {
    if (typeof data?.output_text === 'string') return data.output_text;
    return (data?.output || [])
      .flatMap((x) => x?.content || [])
      .filter((x) => x?.type === 'output_text' || typeof x?.text === 'string')
      .map((x) => x.text || '')
      .join('');
  }
  const content = data?.choices?.[0]?.message?.content;
  if (Array.isArray(content)) {
    return content.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('');
  }
  return content || '';
}

/**
 * 调用当前启用的供应商。未配置/未填 Key 时返回 null,让上层回退本地模板。
 * 三种 API 格式共用同一份供应商/模型/请求头配置。
 *
 * trace 用于 AI 用量统计:feature(qa/prep/...)、learnerId、learnerName、meta。
 */
export async function chat({ system, user, images = [], temperature = 0.3, timeoutMs = 60000, trace = null, providerId = '', modelId = '', maxTokens = 0 }) {
  const started = Date.now();
  const cfg = readConfig();
  const enabled = cfg.providers.filter((x) => x.enabled !== false);
  const p = enabled.find((x) => x.id === providerId) || pickActive(cfg);
  const model = modelId && p?.models?.some((m) => m.id === modelId) ? modelId : modelOf(p);
  if (!p?.apiKey || !p.baseUrl || !model) return null;

  const base = normalizeBaseUrl(p.protocol, p.baseUrl);
  const custom = buildRequestHeaders(p.headers, p.apiKey);
  const modelConf = (p.models || []).find((m) => m.id === model);
  const maxOut = Math.min(Math.max(256, Number(modelConf?.maxTokens) || 8192), maxTokens ? Math.max(256, Number(maxTokens) || 8192) : 8192, 32768);
  const imageUrls = (Array.isArray(images) ? images : []).filter((url) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(url || '')));
  let url;
  let headers;
  let body;
  if (p.protocol === 'anthropic-messages') {
    url = `${base}/v1/messages`;
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': p.apiKey,
      'anthropic-version': '2023-06-01',
      ...custom,
    };
    const content = imageUrls.length ? [
      { type: 'text', text: user },
      ...imageUrls.map((url) => {
        const match = url.match(/^data:([^;]+);base64,(.*)$/s);
        return { type: 'image', source: { type: 'base64', media_type: match?.[1] || 'image/jpeg', data: match?.[2] || '' } };
      }),
    ] : user;
    body = {
      model,
      max_tokens: maxOut,
      temperature,
      system,
      messages: [{ role: 'user', content }],
    };
  } else if (p.protocol === 'openai-responses') {
    url = `${base}/responses`;
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}`, ...custom };
    body = {
      model,
      instructions: system,
      input: imageUrls.length ? [{
        role: 'user',
        content: [
          { type: 'input_text', text: user },
          ...imageUrls.map((url) => ({ type: 'input_image', image_url: url })),
        ],
      }] : user,
      max_output_tokens: maxOut,
    };
  } else {
    url = `${base}/chat/completions`;
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}`, ...custom };
    body = {
      model,
      temperature,
      max_tokens: maxOut,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: imageUrls.length ? [
            { type: 'text', text: user },
            ...imageUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
          ] : user,
        },
      ],
    };
  }

  const finishAiActivity = beginAiActivity({
    feature: trace?.feature || 'chat',
    modules: trace?.aiModules,
    learnerId: trace?.learnerId || '',
    tenantId: trace?.tenantId || trace?.meta?.tenantId || '',
  });
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`LLM ${res.status}: ${detail.slice(0, 200)}`);
    }
    const data = await res.json();
    const { promptTokens, completionTokens } = usageOfResponse(data);
    const text = parseText(p.protocol, data);

    recordUsage({
      scope: trace?.scope || (trace?.learnerId ? 'learner' : 'system'),
      feature: trace?.feature || 'chat',
      refId: trace?.refId || trace?.learnerId || 'system',
      refTitle: trace?.refTitle || trace?.learnerName || '系统',
      providerId: p.id,
      providerName: p.name,
      model,
      promptTokens,
      completionTokens,
      durationMs: Date.now() - started,
      ok: Boolean(text),
      meta: trace?.meta || (trace?.lessonId ? { lessonId: trace.lessonId } : {}),
    });

    if (!text) {
      const stop = data?.stop_reason || data?.choices?.[0]?.finish_reason || data?.status || '';
      console.warn('[llm] 空内容', {
        provider: p.name, protocol: p.protocol, model, stop,
        usage: data?.usage || null,
        contentTypes: Array.isArray(data?.content) ? data.content.map((x) => x?.type) : undefined,
      });
      throw new Error(`LLM 返回了空内容${stop ? `（stop=${stop}）` : ''}`);
    }
    return text;
  } finally {
    finishAiActivity();
  }
}

/**
 * 流式调用：OpenAI 兼容与 Anthropic 协议边收边回调 onDelta(text, full)。
 * openai-responses 暂不支持增量，退回一次 chat() 并整段回调。
 */
export async function chatStream({
  system, user, images = [], temperature = 0.3, timeoutMs = 90000,
  trace = null, providerId = '', modelId = '', onDelta = null,
}) {
  const started = Date.now();
  const cfg = readConfig();
  const enabled = cfg.providers.filter((x) => x.enabled !== false);
  const p = enabled.find((x) => x.id === providerId) || pickActive(cfg);
  const model = modelId && p?.models?.some((m) => m.id === modelId) ? modelId : modelOf(p);
  if (!p?.apiKey || !p.baseUrl || !model) return null;

  const base = normalizeBaseUrl(p.protocol, p.baseUrl);
  const custom = buildRequestHeaders(p.headers, p.apiKey);
  const modelConf = (p.models || []).find((m) => m.id === model);
  const maxOut = Math.min(8192, Math.max(256, Number(modelConf?.maxTokens) || 8192));
  const imageUrls = (Array.isArray(images) ? images : []).filter((url) => /^data:image\/[a-z0-9.+-]+;base64,/i.test(String(url || '')));
  let url;
  let headers;
  let body;
  if (p.protocol === 'openai-responses') {
    url = `${base}/responses`;
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}`, ...custom };
    body = {
      model,
      instructions: system,
      input: imageUrls.length ? [{
        role: 'user',
        content: [
          { type: 'input_text', text: user },
          ...imageUrls.map((u) => ({ type: 'input_image', image_url: u })),
        ],
      }] : user,
      max_output_tokens: maxOut,
      stream: true,
    };
  } else if (p.protocol === 'anthropic-messages') {
    url = `${base}/v1/messages`;
    headers = {
      'Content-Type': 'application/json',
      'x-api-key': p.apiKey,
      'anthropic-version': '2023-06-01',
      ...custom,
    };
    const content = imageUrls.length ? [
      { type: 'text', text: user },
      ...imageUrls.map((u) => {
        const match = u.match(/^data:([^;]+);base64,(.*)$/s);
        return { type: 'image', source: { type: 'base64', media_type: match?.[1] || 'image/jpeg', data: match?.[2] || '' } };
      }),
    ] : user;
    body = { model, max_tokens: maxOut, temperature, system, stream: true, messages: [{ role: 'user', content }] };
  } else {
    url = `${base}/chat/completions`;
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${p.apiKey}`, ...custom };
    body = {
      model,
      temperature,
      max_tokens: maxOut,
      stream: true,
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: imageUrls.length ? [
            { type: 'text', text: user },
            ...imageUrls.map((u) => ({ type: 'image_url', image_url: { url: u } })),
          ] : user,
        },
      ],
    };
  }

  const finishAiActivity = beginAiActivity({
    feature: trace?.feature || 'chat',
    modules: trace?.aiModules,
    learnerId: trace?.learnerId || '',
    tenantId: trace?.tenantId || trace?.meta?.tenantId || '',
  });
  let full = '';
  let promptTokens = 0;
  let completionTokens = 0;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`LLM ${res.status}: ${detail.slice(0, 200)}`);
    }
    if (!res.body) throw new Error('LLM 没有返回流');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (payload) => {
      if (!payload || payload === '[DONE]') return;
      let data;
      try { data = JSON.parse(payload); } catch { return; }
      if (p.protocol === 'openai-responses') {
        if (data.type === 'response.output_text.delta' && data.delta) {
          full += data.delta;
          try { onDelta?.(data.delta, full); } catch { /* 断流忽略 */ }
        } else if (data.type === 'response.completed') {
          promptTokens = Number(data.response?.usage?.input_tokens) || promptTokens;
          completionTokens = Number(data.response?.usage?.output_tokens) || completionTokens;
        }
      } else if (p.protocol === 'anthropic-messages') {
        if (data.type === 'message_start') {
          promptTokens = Number(data.message?.usage?.input_tokens) || promptTokens;
        } else if (data.type === 'content_block_delta' && data.delta?.text) {
          full += data.delta.text;
          try { onDelta?.(data.delta.text, full); } catch { /* 断流忽略 */ }
        } else if (data.type === 'message_delta') {
          completionTokens = Number(data.usage?.output_tokens) || completionTokens;
        }
      } else {
        const delta = data.choices?.[0]?.delta?.content;
        const text = Array.isArray(delta)
          ? delta.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('')
          : (delta || '');
        if (text) {
          full += text;
          try { onDelta?.(text, full); } catch { /* 断流忽略 */ }
        }
        if (data.usage) {
          promptTokens = Number(data.usage.prompt_tokens) || promptTokens;
          completionTokens = Number(data.usage.completion_tokens) || completionTokens;
        }
      }
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 2);
        for (const line of block.split('\n')) {
          if (line.startsWith('data:')) handle(line.slice(5).trim());
        }
        index = buffer.indexOf('\n\n');
      }
    }

    if (!promptTokens) promptTokens = Math.ceil((String(system || '').length + String(user || '').length) / 2.5);
    if (!completionTokens) completionTokens = Math.ceil(full.length / 2.5);
    recordUsage({
      scope: trace?.scope || (trace?.learnerId ? 'learner' : 'system'),
      feature: trace?.feature || 'chat',
      refId: trace?.refId || trace?.learnerId || 'system',
      refTitle: trace?.refTitle || trace?.learnerName || '系统',
      providerId: p.id,
      providerName: p.name,
      model,
      promptTokens,
      completionTokens,
      durationMs: Date.now() - started,
      ok: Boolean(full),
      meta: trace?.meta || (trace?.lessonId ? { lessonId: trace.lessonId } : {}),
    });
    return full;
  } finally {
    finishAiActivity();
  }
}

export function modelStatus() {
  const cfg = readConfig();
  const p = pickActive(cfg);
  return {
    source: cfg.providers.length ? 'settings' : 'none',
    providerId: p?.id || '',
    provider: p?.name || '',
    baseUrl: p?.baseUrl || '',
    model: modelOf(p),
    hasKey: Boolean(p?.apiKey),
    usable: Boolean(p?.apiKey && p.baseUrl && modelOf(p)),
    protocol: p?.protocol || '',
    currentId: cfg.currentId || null,
    providers: cfg.providers.length,
  };
}

/**
 * 仅供服务端 Agent 运行时使用：返回含明文 Key 的当前供应商配置。
 * 禁止经任何 API 返回给前端；前端只能用 getLlmSettings()/modelStatus()。
 */
export function getAgentModelConfig({ providerId = '', modelId = '' } = {}) {
  const cfg = readConfig();
  const p = providerId
    ? cfg.providers.find((x) => x.id === providerId && x.enabled !== false)
    : pickActive(cfg);
  if (!p) return null;
  const model = modelId && (p.models || []).some((m) => m.id === modelId) ? modelId : modelOf(p);
  if (!p.apiKey || !p.baseUrl || !model) return null;
  return {
    providerId: p.id,
    providerName: p.name,
    protocol: p.protocol || 'openai-completions',
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
    model,
    models: (p.models || []).map((m) => ({
      id: m.id,
      contextWindow: m.contextWindow ?? null,
      maxTokens: m.maxTokens ?? null,
    })),
    headers: Array.isArray(p.headers) ? p.headers : [],
    enabled: p.enabled !== false,
  };
}

async function listModelCount(resp) {
  try {
    const json = await resp.json();
    return Array.isArray(json?.data) ? json.data.length : 0;
  } catch {
    return 0;
  }
}

/** 连接测试:界面上的编辑值优先,Key 留空则用已存旧 Key。 */
export async function testLlmProvider({ provider, modelId } = {}) {
  const p = provider && typeof provider === 'object' ? provider : {};
  const protocol = PROTOCOLS.includes(p.protocol) ? p.protocol : 'openai-completions';
  const baseUrl = String(p.baseUrl || '').trim();
  if (!/^https?:\/\//i.test(baseUrl)) throw bad('Base URL 必须以 http(s):// 开头');
  const stored = storedProvider(String(p.id || ''));
  const apiKey = String(p.apiKey || '').trim() || stored?.apiKey || '';
  if (!apiKey) throw bad('请先填写 API Key(已保存的供应商可留空用旧 Key)');
  const headerList = Array.isArray(p.headers) ? p.headers : stored?.headers || [];
  const models = (Array.isArray(p.models) ? p.models : [])
    .map((m) => (typeof m === 'string' ? m : String(m?.id || '')))
    .filter(Boolean);
  const requested = String(modelId || '').trim();
  const model = requested || models[0] || '';

  const base = normalizeBaseUrl(protocol, baseUrl);
  const custom = buildRequestHeaders(headerList, apiKey);
  const timeout = 8000;
  try {
    if (protocol === 'anthropic-messages') {
      const headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', ...custom };
      const list = await fetch(`${base}/v1/models`, { headers, signal: AbortSignal.timeout(timeout) });
      if (list.ok) {
        const n = await listModelCount(list);
        return { ok: true, message: n ? `连接成功，发现 ${n} 个模型` : '连接成功' };
      }
      if (!model) return { ok: false, message: `模型列表返回 ${list.status}，且没有模型 id 可探测` };
      const probe = await fetch(`${base}/v1/messages`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
        signal: AbortSignal.timeout(timeout),
      });
      return probe.ok
        ? { ok: true, message: '连接成功（1-token 探测通过）' }
        : { ok: false, message: `探测失败：模型接口返回 ${probe.status}` };
    }

    const headers = { Authorization: `Bearer ${apiKey}`, ...custom };
    const list = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(timeout) });
    if (list.ok) {
      const n = await listModelCount(list);
      return { ok: true, message: n ? `连接成功，发现 ${n} 个模型` : '连接成功' };
    }
    if (!model) return { ok: false, message: `模型列表返回 ${list.status}，且没有模型 id 可探测` };
    const path = protocol === 'openai-responses' ? '/responses' : '/chat/completions';
    const body = protocol === 'openai-responses'
      ? { model, input: 'hi', max_output_tokens: 16 }
      : { model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] };
    const probe = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    if (probe.ok) return { ok: true, message: '连接成功（1-token 探测通过）' };
    const detail = await probe.text().catch(() => '');
    return { ok: false, message: `探测失败：模型接口返回 ${probe.status}${detail ? `（${detail.slice(0, 120)}）` : ''}` };
  } catch (e) {
    return { ok: false, message: `连接失败：${e?.message || e}` };
  }
}
