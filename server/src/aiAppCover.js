import { chat } from './llm.js';

const HEX = /^#[0-9a-fA-F]{6}$/;
const LAYOUTS = ['left', 'center', 'right'];
const PATTERNS = ['none', 'grid', 'dots', 'wave', 'rays'];

const SYSTEM = `你是网页应用的封面设计师。只输出一个 JSON 对象，不要任何解释或代码围栏。
字段：
- "title": 封面主标题，≤10 个汉字（或 ≤18 个字符），是这个应用的名字，不要句子
- "subtitle": 一句话说明，≤20 个汉字
- "bgFrom"/"bgTo": 背景渐变的起止色，#rrggbb，两端要有明暗/色相差异，深色系为主
- "accent": 强调色 #rrggbb，与背景形成对比
- "titleColor": 标题颜色 #rrggbb，必须在背景上清晰可读
- "glyph": 一个与主题相关的 emoji（如投票 🗳️、记账 💰、健康 🫀），没有就给空字符串
- "layout": 文案块位置，只能是 "left" / "center" / "right"
- "pattern": 背景纹理，只能是 "none" / "grid" / "dots" / "wave" / "rays"
- "decor": 0-3 个点缀 emoji 的数组
风格：克制、现代、像产品官网的首图；不要廉价渐变大字报。
用户的额外要求是硬约束：它决定文案、配色、位置与装饰。`;

const LOGO_SYSTEM = `你是应用图标（Logo）设计师。只输出一个 JSON 对象，不要解释或代码围栏。
字段：
- "glyph": 一个与主题相关的 emoji，没有就给空字符串
- "initials": 当 glyph 为空时用的 1-2 个字符
- "bgFrom"/"bgTo": 方形背景渐变起止色，#rrggbb
- "accent": 强调色 #rrggbb
- "titleColor": 图形颜色 #rrggbb
- "pattern": 只能是 "none" / "grid" / "dots" / "wave" / "rays"
- "decor": 默认 []
风格：正方形构图、主体居中、无文字排版、克制现代。`;

const SHARE_SYSTEM = `你是分享海报的背景图设计师。只输出一个 JSON 对象，不要解释或代码围栏。
字段：
- "bgFrom"/"bgTo": 竖版背景渐变两端（1080×1440），#rrggbb
- "accent": 强调色 #rrggbb
- "glyph": 一个与主题相关的 emoji，会成为右上角水印
- "titleColor": 前景色 #rrggbb
- "pattern": 只能是 "none" / "grid" / "dots" / "wave" / "rays"
- "decor": 0-3 个点缀 emoji
要求：纯背景，不要文字、不要二维码、不要边框；底部 40% 保持干净。`;

const RANDOM_STYLES = ['极简几何', '柔和渐变', '高对比色块', '纸感质感', '暗色霓虹', '自然色调'];

function textOf(value, fallback, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  return (text || fallback).slice(0, max);
}

function colorOf(value, fallback) {
  return typeof value === 'string' && HEX.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function anchorOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {
    bgFrom: colorOf(raw.bgFrom, ''),
    bgTo: colorOf(raw.bgTo, ''),
    accent: colorOf(raw.accent, ''),
    titleColor: colorOf(raw.titleColor, ''),
  };
  return Object.values(out).some(Boolean) ? out : null;
}

export function sanitizeCoverDesign(raw, appName) {
  const glyph = textOf(raw?.glyph, '', 4);
  const decor = (Array.isArray(raw?.decor) ? raw.decor : [])
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter((value) => value && value !== glyph)
    .slice(0, 3)
    .map((value) => value.slice(0, 4));
  return {
    title: textOf(raw?.title, appName || '新应用', 18),
    subtitle: textOf(raw?.subtitle, '', 40),
    bgFrom: colorOf(raw?.bgFrom, '#141821'),
    bgTo: colorOf(raw?.bgTo, '#2b3446'),
    accent: colorOf(raw?.accent, '#6d85ff'),
    titleColor: colorOf(raw?.titleColor, '#f5f7fb'),
    glyph,
    initials: textOf(raw?.initials, '', 2),
    layout: LAYOUTS.includes(raw?.layout) ? raw.layout : 'left',
    pattern: PATTERNS.includes(raw?.pattern) ? raw.pattern : 'none',
    decor,
  };
}

/** 让模型输出封面/Logo/分享背景设计 JSON；不调用图像生成 API，前端 canvas 出图。 */
export async function generateCoverDesign(app, { kind = 'cover', prompt = '', palette = null } = {}) {
  const name = String(app?.name || '').slice(0, 60);
  const desc = String(app?.description || '').slice(0, 200);
  const extra = prompt
    ? `用户额外要求（必须满足，layout/pattern/decor/配色/文案都要体现）：${String(prompt).slice(0, 300)}`
    : `没有指定具体方向：请随机使用「${RANDOM_STYLES[Math.floor(Math.random() * RANDOM_STYLES.length)]}」这一风格。`;
  const system = kind === 'logo' ? LOGO_SYSTEM : kind === 'share' ? SHARE_SYSTEM : SYSTEM;
  const ask = kind === 'logo' ? 'Logo' : kind === 'share' ? '分享背景' : '封面';
  const anchor = kind === 'share' ? anchorOf(palette) : null;
  const styleLock = anchor
    ? `\n色彩必须与封面一致，直接使用：bgFrom=${anchor.bgFrom || '沿用封面'}，bgTo=${anchor.bgTo || '沿用封面'}，accent=${anchor.accent || '沿用封面'}，titleColor=${anchor.titleColor || '沿用封面'}。`
    : '';
  const raw = await chat({
    system,
    user: `应用名称：${name}\n应用简介：${desc || '（无）'}\n${extra}${styleLock}\n请给出${ask}设计 JSON。`,
    temperature: 0.7,
    timeoutMs: 45000,
    providerId: app?.provider_id || '',
    modelId: app?.model || '',
    trace: {
      feature: 'app_cover',
      scope: 'app',
      refId: app?.id || '',
      refTitle: name,
      meta: { kind, appId: app?.id || '' },
    },
  });
  if (!raw) throw Object.assign(new Error('尚未配置可用的模型供应商'), { status: 503 });
  const cleaned = String(raw).replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw Object.assign(new Error('模型没有返回可用的设计 JSON'), { status: 502 });
  let parsed;
  try { parsed = JSON.parse(cleaned.slice(start, end + 1)); }
  catch { throw Object.assign(new Error('模型返回的设计 JSON 解析失败'), { status: 502 }); }
  const design = sanitizeCoverDesign(parsed, name);
  if (anchor) {
    if (anchor.bgFrom) design.bgFrom = anchor.bgFrom;
    if (anchor.bgTo) design.bgTo = anchor.bgTo;
    if (anchor.accent) design.accent = anchor.accent;
    if (anchor.titleColor) design.titleColor = anchor.titleColor;
  }
  return design;
}
