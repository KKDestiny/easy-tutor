/**
 * SPDX-License-Identifier: Apache-2.0
 * Payload validators for the visualization catalog.
 *
 * Adapted from HKUDS/DeepTutor (Apache-2.0):
 * https://github.com/HKUDS/DeepTutor
 * Sources: deeptutor/agents/visualize/utils.py,
 *          deeptutor/visualizers/builtin.py
 *
 * Validation is deliberately deterministic and local: it catches the failures
 * a repair pass can fix, without spending another model call to discover them.
 */

import { XMLValidator } from 'fast-xml-parser';

const MERMAID_KEYWORDS = [
  'graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'stateDiagram-v2',
  'stateDiagram', 'erDiagram', 'gantt', 'mindmap', 'pie', 'journey', 'gitGraph',
  'timeline', 'quadrantChart', 'requirementDiagram', 'sankey-beta', 'xychart-beta',
  'block-beta', 'C4Context',
];

const CHART_TYPES = new Set([
  'bar', 'bubble', 'doughnut', 'line', 'pie', 'polarArea', 'radar', 'scatter',
]);

const GEOGEBRA_APPS = new Set(['geometry', 'graphing', '3d', 'classic']);

function fail(error) {
  return { ok: false, data: null, error };
}

/** Drop one wrapping Markdown fence, if the model added one anyway. */
export function stripCodeFence(text) {
  const trimmed = String(text || '').trim();
  const match = trimmed.match(/^```[A-Za-z]*\s*\n?([\s\S]*?)\n?```$/);
  return match ? match[1].trim() : trimmed;
}

function validateSvg(text) {
  if (!/<svg\b/i.test(text)) return fail('SVG 必须包含根元素 <svg>。');
  const wellFormed = XMLValidator.validate(text);
  if (wellFormed !== true) {
    const message = wellFormed?.err?.msg || 'XML 结构不合法';
    return fail(`SVG 不是合法的 XML：${message}。`);
  }
  const prologStripped = text
    .replace(/^<\?xml[\s\S]*?\?>/i, '')
    .replace(/^<!--[\s\S]*?-->/g, '')
    .trim();
  const rootMatch = prologStripped.match(/^<([A-Za-z_][\w:.-]*)/);
  const rootName = rootMatch?.[1]?.split(':').pop()?.toLowerCase();
  if (rootName !== 'svg') {
    return fail(`根元素必须是 <svg>，当前是 <${rootName || '未知'}>。`);
  }
  if (!/\bviewBox\s*=/.test(prologStripped.slice(0, prologStripped.indexOf('>') + 1))) {
    return fail('SVG 根元素缺少 camelCase 的 viewBox 属性（浏览器只认 viewBox，不认 viewbox）。');
  }
  if (!/<title\b/i.test(text) || !/<desc\b/i.test(text)) {
    return fail('SVG 必须包含 <title> 和 <desc> 无障碍元素。');
  }
  return { ok: true, data: text, error: '' };
}

function validateChartJs(text) {
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    return fail('Chart.js 配置必须是严格 JSON：双引号键名，不能有函数、注释或尾逗号。');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return fail('Chart.js 配置必须是 JSON 对象。');
  }
  if (!CHART_TYPES.has(config.type)) {
    return fail(`不支持的 Chart.js 图表类型：${config.type}。可用：${[...CHART_TYPES].join('、')}。`);
  }
  const data = config.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.datasets) || !data.datasets.length) {
    return fail('Chart.js 的 data.datasets 必须是非空数组。');
  }
  for (let index = 0; index < data.datasets.length; index += 1) {
    const dataset = data.datasets[index];
    if (!dataset || typeof dataset !== 'object' || Array.isArray(dataset)) {
      return fail(`Chart.js 第 ${index + 1} 个 dataset 必须是对象。`);
    }
    if (!String(dataset.label || '').trim()) {
      return fail(`Chart.js 第 ${index + 1} 个 dataset 缺少 label。`);
    }
    if (!Array.isArray(dataset.data) || !dataset.data.length) {
      return fail(`Chart.js 第 ${index + 1} 个 dataset 的 data 必须是非空数组。`);
    }
  }
  if (config.options !== undefined && (typeof config.options !== 'object' || Array.isArray(config.options))) {
    return fail('Chart.js 的 options 必须是对象。');
  }
  return { ok: true, data: config, error: '' };
}

function validateMermaid(text) {
  const firstLine = text.split('\n').map((line) => line.trim()).find(Boolean) || '';
  if (
    MERMAID_KEYWORDS.some((keyword) => firstLine.startsWith(keyword))
    || firstLine.startsWith('%%')
    || firstLine.startsWith('---')
  ) {
    return { ok: true, data: text, error: '' };
  }
  return fail(`Mermaid 必须以合法图类型关键字开头（${MERMAID_KEYWORDS.join('、')}）。`);
}

function validateMindmap(text) {
  const lines = text
    .split('\n')
    .filter((line) => line.trim() && !line.trimStart().startsWith('%%'))
    .map((line) => ({ text: line.trim(), indent: line.length - line.trimStart().length }));
  if (!lines.length || lines[0].text !== 'mindmap') {
    return fail('思维导图必须以 mindmap 关键字开头。');
  }
  if (lines.length < 2) {
    return fail('思维导图必须包含一个非空的根节点。');
  }
  const rootIndent = lines[1].indent;
  const children = lines.slice(2);
  if (children.some((line) => line.indent <= rootIndent)) {
    return fail('思维导图只能有一个根节点，所有子分支都必须缩进在根节点之下。');
  }
  if (!children.some((line) => line.indent > rootIndent)) {
    return fail('思维导图至少需要一个子分支。');
  }
  return { ok: true, data: text, error: '' };
}

function validateHtml(text) {
  const lowered = text.toLowerCase();
  const missing = ['<!doctype', '<html', '<body', '<script'].filter((token) => !lowered.includes(token));
  if (missing.length) {
    return fail(`交互 HTML 必须是完整文档，缺少：${missing.join('、')}。`);
  }
  if (!lowered.includes('name="viewport"') && !lowered.includes("name='viewport'")) {
    return fail('交互 HTML 必须包含 viewport meta 标签。');
  }
  if (!['<button', '<input', '<select'].some((token) => lowered.includes(token))) {
    return fail('交互 HTML 必须包含至少一个可操作控件（button/input/select）。');
  }
  if (!lowered.includes('reset')) {
    return fail('交互 HTML 必须包含 reset 重置控件。');
  }
  if (!lowered.includes('aria-label') && !lowered.includes('<label')) {
    return fail('交互控件必须带有 label 或 aria-label。');
  }
  return { ok: true, data: text, error: '' };
}

function validateGeogebra(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return fail('GeoGebra payload 必须是严格 JSON。');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return fail('GeoGebra payload 必须是 JSON 对象。');
  }
  if (!Array.isArray(payload.commands)) {
    return fail('GeoGebra payload.commands 必须是数组。');
  }
  const commands = payload.commands.map((item) => String(item || '').trim()).filter(Boolean);
  if (commands.length < 2) return fail('GeoGebra 构造至少需要两条命令。');
  if (commands.length > 100) return fail('GeoGebra 构造最多 100 条命令。');
  const appName = String(payload.app_name || 'geometry').trim().toLowerCase();
  if (!GEOGEBRA_APPS.has(appName)) {
    return fail(`不支持的 GeoGebra app_name：${appName}。`);
  }
  const view = payload.view && typeof payload.view === 'object' ? payload.view : null;
  if (!view) return fail('GeoGebra payload 必须包含 view 坐标范围。');
  const bounds = {};
  for (const key of ['x_min', 'x_max', 'y_min', 'y_max']) {
    const value = Number(view[key]);
    if (!Number.isFinite(value)) return fail(`GeoGebra view.${key} 必须是数字。`);
    bounds[key] = value;
  }
  if (bounds.x_min >= bounds.x_max) return fail('GeoGebra x_min 必须小于 x_max。');
  if (bounds.y_min >= bounds.y_max) return fail('GeoGebra y_min 必须小于 y_max。');
  return {
    ok: true,
    data: { app_name: appName, commands, view: bounds },
    error: '',
  };
}

/**
 * Validate one payload and return the normalized data used by the renderer.
 * Text types keep a string; JSON types keep the parsed object.
 */
export function validatePayload(type, raw) {
  const text = stripCodeFence(raw);
  if (!text) return fail('payload 是空的。');
  switch (type) {
    case 'svg': return validateSvg(text);
    case 'chartjs': return validateChartJs(text);
    case 'mermaid': return validateMermaid(text);
    case 'mindmap': return validateMindmap(text);
    case 'html': return validateHtml(text);
    case 'geogebra': return validateGeogebra(text);
    default: return fail(`没有为 ${type} 注册校验器。`);
  }
}
