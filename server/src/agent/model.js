import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  buildRequestHeaders, getAgentModelConfig, modelStatus, normalizeBaseUrl,
} from '../llm.js';
import { paths } from '../db.js';
import { recordUsage } from '../usage.js';
import { updateRunUsage } from './runs.js';

let piModulePromise = null;
let runtimePromise = null;
let registered = null; // { key, model, providerRegId }

function agentHome() {
  return path.join(paths.DATA_DIR, 'agent-home');
}

function ensureHome() {
  const dir = agentHome();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 动态加载 PI；不把依赖失败变成进程启动失败，交给调用方降级。 */
export async function loadPi() {
  if (!piModulePromise) {
    piModulePromise = import('@earendil-works/pi-coding-agent');
  }
  return piModulePromise;
}

async function getRuntime() {
  if (runtimePromise) return runtimePromise;
  runtimePromise = (async () => {
    const pi = await loadPi();
    const home = ensureHome();
    return pi.ModelRuntime.create({
      authPath: path.join(home, 'auth.json'),
      modelsPath: null,
      modelsStorePath: path.join(home, 'models-store.json'),
      refreshOnCreate: false,
    });
  })();
  return runtimePromise;
}

const REASONING_HINTS = [
  /deepseek-(v3\.[2-9]|v?4|r1|reasoner)/i,
  /glm-(4\.[5-9]|[5-9])/i,
  /qwen3/i,
  /claude-(3\.7|[45])/i,
  /gpt-5/i,
  /(^|[^a-z])o[34](-|$)/i,
  /gemini-(2\.5|3)/i,
  /kimi-k2/i,
  /minimax-m/i,
];

function inferReasoning(modelId) {
  return REASONING_HINTS.some((re) => re.test(String(modelId || '')));
}

function providerIdFor(config) {
  const safe = String(config.providerId || 'provider').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48);
  return `easy-tutor-${safe || 'provider'}`;
}

function configKey(config) {
  return [
    config.providerId,
    config.protocol,
    config.baseUrl,
    config.model,
    crypto.createHash('sha256').update(String(config.apiKey || '')).digest('hex').slice(0, 16),
    JSON.stringify(config.headers || []),
    JSON.stringify(config.models || []),
  ].join('|');
}

function piModels(config) {
  const models = config.models?.length ? config.models : [{ id: config.model, contextWindow: null, maxTokens: null }];
  return models.map((m) => ({
    id: m.id,
    name: m.id,
    reasoning: inferReasoning(m.id),
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: Number(m.contextWindow) || 128_000,
    maxTokens: Number(m.maxTokens) || 32_768,
  }));
}

async function registerProvider(runtime, config) {
  const providerRegId = providerIdFor(config);
  runtime.registerProvider(providerRegId, {
    name: config.providerName || providerRegId,
    baseUrl: normalizeBaseUrl(config.protocol, config.baseUrl),
    apiKey: config.apiKey,
    headers: buildRequestHeaders(config.headers, config.apiKey),
    api: config.protocol,
    models: piModels(config),
  });
  // PI 注册后有异步刷新；立即查会查空，等一拍再取可用清单。
  await new Promise((resolve) => setTimeout(resolve, 400));
  const available = await runtime.getAvailable().catch(() => []);
  const inProvider = available.filter((m) => m.provider === providerRegId);
  const model = inProvider.find((m) => m.id === config.model) || inProvider[0];
  if (!model) {
    const err = new Error(`模型供应商「${config.providerName || config.providerId}」注册后不可用，请检查 baseUrl / 模型 ID`);
    err.code = 'pi_model_unavailable';
    throw err;
  }
  return { providerRegId, model };
}

/**
 * 把 EasyTutor 的当前模型配置注册进 PI ModelRuntime。
 * 配置没变时复用上次注册结果；配置变了重新注册，下轮自然生效。
 */
export async function ensurePiModel({ providerId = '', modelId = '' } = {}) {
  const config = getAgentModelConfig({ providerId, modelId });
  if (!config) {
    const err = new Error('还没有配置可用的大模型，请先在「大模型设置」完成配置');
    err.code = 'agent_model_not_configured';
    throw err;
  }
  const pi = await loadPi();
  const runtime = await getRuntime();
  const key = configKey(config);
  if (registered && registered.key === key) {
    return { pi, runtime, config, model: registered.model, providerRegId: registered.providerRegId };
  }
  const out = await registerProvider(runtime, config);
  registered = { key, model: out.model, providerRegId: out.providerRegId };
  return { pi, runtime, config, model: out.model, providerRegId: out.providerRegId };
}

export function resetPiModelCache() {
  registered = null;
}

/** 前端可见的 Agent 模型摘要；不返回 Key。 */
export function agentModelStatus() {
  const cfg = modelStatus();
  return {
    configured: Boolean(getAgentModelConfig()),
    provider: cfg.provider,
    providerId: cfg.providerId,
    model: cfg.model,
    protocol: cfg.protocol,
    providers: cfg.providers,
  };
}

/** 从 PI AssistantMessage.usage 提取 token。 */
export function usageFromPiMessage(message) {
  const usage = message?.usage || {};
  return {
    promptTokens: Number(usage.input ?? usage.prompt_tokens ?? usage.input_tokens) || 0,
    completionTokens: Number(usage.output ?? usage.completion_tokens ?? usage.output_tokens) || 0,
  };
}

/**
 * PI 一次/一轮调用的用量落库：ai_usage_events + agent_runs。
 * PI 可能分多段返回 usage，调用方应累计后调用一次；或逐次调用由这里累加。
 */
export function recordAgentModelUsage({
  runId = '',
  config = null,
  model = null,
  promptTokens = 0,
  completionTokens = 0,
  durationMs = 0,
  ok = true,
  runtime = 'pi',
  capability = '',
  scope = '',
  refId = '',
  refTitle = '',
  meta = {},
} = {}) {
  const prompt = Number(promptTokens) || 0;
  const completion = Number(completionTokens) || 0;
  const providerId = config?.providerId || '';
  const providerName = config?.providerName || '';
  const modelId = model?.id || config?.model || '';
  if (prompt || completion) {
    recordUsage({
      scope: scope || 'system',
      feature: runtime === 'pi' ? 'pi.agent' : 'agent',
      refId: refId || runId || 'agent',
      refTitle: refTitle || 'Agent',
      providerId,
      providerName,
      model: modelId,
      promptTokens: prompt,
      completionTokens: completion,
      durationMs,
      ok,
      meta: { runId, runtime, capability, ...(meta || {}) },
    });
  }
  if (runId) {
    updateRunUsage(runId, {
      providerId,
      providerName,
      model: modelId,
      promptTokens: prompt,
      completionTokens: completion,
      cost: 0,
    });
  }
  return { promptTokens: prompt, completionTokens: completion, providerId, providerName, model: modelId };
}
