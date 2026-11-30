/**
 * 供应商预设:新增时一键带出 Base URL / API 格式 / 推荐模型 / 必需请求头。
 * 图标在 assets/brands/providers;分组只有「常用」与「全部」两组。
 *
 * 模型 ID 与上下文/输出上限是常用默认值,以厂商当前文档为准,添加后仍可改。
 */

export const PROTOCOL_OPTIONS = [
  { value: 'openai-completions', label: 'OpenAI Completions（/chat/completions）' },
  { value: 'anthropic-messages', label: 'Anthropic Messages（/v1/messages）' },
  { value: 'openai-responses', label: 'OpenAI Responses（/responses）' },
];

export const HEADER_VARS_HINT = '${api_key} / ${session_id} / $环境变量 / $$ 转义';

const m = (id, contextWindow, maxTokens) => ({ id, contextWindow, maxTokens });

/** OpenCode 系必须带稳定会话头。 */
export const OPENCODE_HEADERS = [{ name: 'x-opencode-session', value: '${session_id}' }];

export const PROVIDER_GROUPS = [
  { key: 'common', name: '常用' },
  { key: 'all', name: '全部' },
];

export const PROVIDER_PRESETS = [
  /* ───────── 常用 ───────── */
  {
    key: 'deepseek',
    group: 'common',
    name: 'DeepSeek',
    doc: 'https://platform.deepseek.com/api_keys',
    protocol: 'openai-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      m('deepseek-flash', 1000000, 393216),
      m('deepseek-v4-pro', 1000000, 393216),
    ],
  },
  {
    key: 'bigmodel-api',
    group: 'common',
    name: '智谱 GLM',
    doc: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    protocol: 'openai-completions',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: [
      m('glm-5.3-flash', 1000000, 131072),
      m('glm-5v-turbo', 200000, 131072),
      m('glm-4.6v', 128000, 32768),
      m('glm-4.6v-flash', 128000, 32768),
      m('glm-5.3', 1000000, 131072),
    ],
  },
  {
    key: 'aliyun-cn',
    group: 'common',
    name: '阿里云百炼（中国）',
    doc: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
    protocol: 'anthropic-messages',
    baseUrl: 'https://dashscope.aliyuncs.com/apps/anthropic',
    models: [
      m('qwen3.8-max', 1000000, 131072),
      m('qwen3.8-flash', 1000000, 131072),
      m('qwen3.7-plus', 1000000, 64000),
      m('qwen3-vl-plus', 262144, 32768),
      m('qwen3.5-plus', 1000000, 65536),
    ],
  },
  {
    key: 'kimi',
    group: 'common',
    name: 'Kimi',
    doc: 'https://platform.kimi.com/console/api-keys',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    models: [
      m('kimi-k3', 1048576, 1048576),
      m('kimi-k2.6', 262144, 262144),
      m('kimi-k2.7-code', 262144, 262144),
    ],
  },
  {
    key: 'volcengine',
    group: 'common',
    name: '火山引擎方舟',
    doc: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    protocol: 'openai-completions',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: [
      m('doubao-seed-evolving-latest-version', 256000, 256000),
      m('doubao-seed-2-1-pro-260628', 256000, 256000),
      m('doubao-seed-2-1-turbo-260628', 256000, 256000),
    ],
  },
  {
    key: 'openai',
    group: 'common',
    name: 'OpenAI',
    doc: 'https://platform.openai.com/api-keys',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      m('gpt-6-astra', 1050000, 128000),
      m('gpt-5.6-sol', 1050000, 128000),
      m('gpt-5.6', 1050000, 128000),
      m('gpt-5.4-mini', 400000, 128000),
    ],
  },
  {
    key: 'anthropic',
    group: 'common',
    name: 'Anthropic Claude',
    doc: 'https://console.anthropic.com/settings/keys',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    models: [
      m('claude-opus-5', 1000000, 128000),
      m('claude-sonnet-5', 1000000, 128000),
      m('claude-fable-5-1', 1000000, 128000),
      m('claude-haiku-4-5-20251001', 200000, 64000),
    ],
  },
  {
    key: 'custom',
    group: 'common',
    name: '自定义供应商',
    doc: '',
    protocol: 'openai-completions',
    baseUrl: '',
    models: [],
  },

  /* ───────── 全部（常用之外的供应商） ───────── */
  {
    key: 'bigmodel-coding-plan',
    group: 'all',
    name: 'BigModel Coding Plan',
    doc: 'https://bigmodel.cn/coding-plan/personal/overview',
    protocol: 'anthropic-messages',
    baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    models: [m('glm-5.3-flash', 1000000, 131072), m('glm-5.3', 1000000, 131072)],
  },
  {
    key: 'zai-coding-plan',
    group: 'all',
    name: 'Z.ai Coding Plan',
    doc: 'https://z.ai/manage-apikey/apikey-list',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.z.ai/api/anthropic',
    models: [m('glm-5.3-flash', 1000000, 131072), m('glm-5.3', 1000000, 131072)],
  },
  {
    key: 'zai-api',
    group: 'all',
    name: 'Z.ai API',
    doc: 'https://z.ai/manage-apikey/apikey-list',
    protocol: 'openai-completions',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    models: [
      m('glm-5.3-flash', 1000000, 131072),
      m('glm-5v-turbo', 200000, 131072),
      m('glm-4.6v', 128000, 32768),
      m('glm-4.6v-flash', 128000, 32768),
      m('glm-5.3', 1000000, 131072),
    ],
  },
  {
    key: 'minimax',
    group: 'all',
    name: 'MiniMax',
    doc: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.minimaxi.com/anthropic',
    models: [
      m('MiniMax-M3', 1000000, 512000),
      m('MiniMax-M2.7', 204800, 131072),
      m('MiniMax-M2.7-highspeed', 204800, 131072),
    ],
  },
  {
    key: 'aliyun-intl',
    group: 'all',
    name: '阿里云百炼（国际）',
    doc: 'https://bailian.console.aliyun.com/',
    protocol: 'openai-completions',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    models: [
      m('qwen3.8-max', 1000000, 131072),
      m('qwen3.8-flash', 1000000, 131072),
      m('qwen3.8-omni-flash', 1000000, 131072),
      m('qwen3.7-plus', 1000000, 131072),
      m('qwen3-vl-plus', 262144, 32768),
    ],
  },
  {
    key: 'xiaomi-mimo',
    group: 'all',
    name: 'Xiaomi MiMo',
    doc: 'https://platform.xiaomimimo.com/',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.xiaomimimo.com/anthropic',
    models: [m('mimo-v2.5', 1048576, 131072), m('mimo-v2.5-pro', 1048576, 131072)],
  },
  {
    key: 'xai',
    group: 'all',
    name: 'xAI Grok',
    doc: 'https://console.x.ai/',
    protocol: 'openai-responses',
    baseUrl: 'https://api.x.ai/v1',
    models: [m('grok-4.6', 500000, 500000), m('grok-4.3', 1000000, 30000)],
  },
  {
    key: 'openrouter',
    group: 'all',
    name: 'OpenRouter',
    doc: 'https://openrouter.ai/keys',
    protocol: 'anthropic-messages',
    baseUrl: 'https://openrouter.ai/api',
    models: [
      m('anthropic/claude-opus-5', 1000000, 128000),
      m('openai/gpt-5.6-sol', 1050000, 128000),
      m('qwen/qwen3.8-max', 1000000, 131072),
      m('z-ai/glm-5.3', 1000000, 131072),
      m('deepseek/deepseek-v4-pro', 1000000, 393216),
      m('moonshotai/kimi-k3', 1048576, 1048576),
    ],
  },
  {
    key: 'opencode-go-chat',
    group: 'all',
    name: 'OpenCode Go（Chat）',
    doc: 'https://opencode.ai/',
    protocol: 'openai-completions',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    headers: OPENCODE_HEADERS,
    models: [
      m('deepseek-v4.1-flash', 1000000, 384000),
      m('glm-5.3-flash', 1000000, 131072),
      m('kimi-k3', 1048576, 131072),
      m('deepseek-v4-flash-vision-exp', 1000000, 384000),
      m('glm-5.3', 1000000, 131072),
    ],
  },
  {
    key: 'opencode-go-anthropic',
    group: 'all',
    name: 'OpenCode Go（Anthropic）',
    doc: 'https://opencode.ai/',
    protocol: 'anthropic-messages',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    headers: OPENCODE_HEADERS,
    models: [
      m('deepseek-v4.1-flash', 1000000, 384000),
      m('qwen3.8-max', 1000000, 131072),
      m('qwen3.8-flash', 1000000, 131072),
      m('minimax-m3', 1000000, 131072),
      m('minimax-m2.7', 204800, 131072),
    ],
  },
  {
    key: 'opencode-go-responses',
    group: 'all',
    name: 'OpenCode Go（Responses）',
    doc: 'https://opencode.ai/',
    protocol: 'openai-responses',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    headers: OPENCODE_HEADERS,
    models: [m('gpt-5.6-luna', 1050000, 128000), m('grok-4.6', 500000, 500000)],
  },
  {
    key: 'opencode-zen-chat',
    group: 'all',
    name: 'OpenCode Zen（Chat）',
    doc: 'https://opencode.ai/',
    protocol: 'openai-completions',
    baseUrl: 'https://opencode.ai/zen/v1',
    headers: OPENCODE_HEADERS,
    models: [
      m('deepseek-v4.1-flash', 1000000, 384000),
      m('kimi-k3', 1048576, 131072),
      m('minimax-m3', 512000, 128000),
      m('deepseek-v4-pro', 1000000, 384000),
      m('deepseek-v4-flash', 1000000, 384000),
    ],
  },
  {
    key: 'opencode-zen-anthropic',
    group: 'all',
    name: 'OpenCode Zen（Anthropic）',
    doc: 'https://opencode.ai/',
    protocol: 'anthropic-messages',
    baseUrl: 'https://opencode.ai/zen/v1',
    headers: OPENCODE_HEADERS,
    models: [
      m('deepseek-v4.1-flash', 1000000, 384000),
      m('claude-opus-5', 1000000, 128000),
      m('claude-sonnet-5', 1000000, 128000),
      m('claude-fable-5-1', 1000000, 128000),
      m('qwen3.7-max', 1000000, 65536),
    ],
  },
  {
    key: 'opencode-zen-responses',
    group: 'all',
    name: 'OpenCode Zen（Responses）',
    doc: 'https://opencode.ai/',
    protocol: 'openai-responses',
    baseUrl: 'https://opencode.ai/zen/v1',
    headers: OPENCODE_HEADERS,
    models: [
      m('gpt-6-astra', 1050000, 128000),
      m('gpt-5.6-sol', 1050000, 128000),
      m('gpt-5.6', 1050000, 128000),
      m('gpt-5.4', 1050000, 128000),
    ],
  },
  {
    key: 'siliconflow',
    group: 'all',
    name: '硅基流动',
    doc: 'https://cloud.siliconflow.cn/account/ak',
    protocol: 'openai-completions',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: [
      m('deepseek-ai/DeepSeek-V4-Flash-Vision-Exp', 1000000, 384000),
      m('zai-org/GLM-5.3-Flash', 1049000, 262000),
      m('moonshotai/Kimi-K3', 1048576, 262000),
    ],
  },
];

export const PRESET_MAP = Object.fromEntries(PROVIDER_PRESETS.map((p) => [p.key, p]));

export function getPreset(key) {
  return PRESET_MAP[key] || null;
}

export function fmtCtx(v) {
  const n = Number(v) || 0;
  if (!n) return '';
  if (n >= 1000000) {
    const x = n / 1000000;
    return `${Number.isInteger(x) ? x : x.toFixed(1)}M`;
  }
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}
