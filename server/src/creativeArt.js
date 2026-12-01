import { db, nowIso } from './db.js';
import { chat, modelStatus } from './llm.js';

function clean(value, max = 2000) {
  return String(value ?? '').trim().slice(0, max);
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || '[]'); } catch { return fallback; }
}

function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function sanitizeSvg(raw) {
  const text = String(raw || '').trim();
  const start = text.indexOf('<svg');
  const end = text.lastIndexOf('</svg>');
  if (start < 0 || end <= start) return '';
  let svg = text.slice(start, end + 6);
  if (svg.length > 30_000) return '';
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/\s(href|xlink:href)\s*=\s*("[^"]*"|'[^']*')/gi, '');
  if (!/viewBox\s*=\s*["'][^"']+["']/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg viewBox="0 0 800 450"');
  }
  return svg;
}

export function fallbackSvg(scene = {}) {
  const title = escapeXml(clean(scene.title, 60) || '分镜插图');
  const visual = escapeXml(clean(scene.visual || scene.narration, 140));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
  <rect width="800" height="450" rx="24" fill="#f6f1e7"/>
  <circle cx="120" cy="110" r="54" fill="#f5b544" opacity="0.9"/>
  <rect x="80" y="250" width="640" height="110" rx="20" fill="#ffffff" stroke="#2b5ca8" stroke-width="2"/>
  <text x="400" y="200" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="700" fill="#1f2937">${title}</text>
  <text x="400" y="310" text-anchor="middle" font-family="sans-serif" font-size="20" fill="#475569">${visual}</text>
</svg>`;
}

export function buildArtPrompt(scene = {}) {
  const system = `你是儿童教育插画师。只输出一个完整的 SVG，不要 Markdown，不要解释。
要求：viewBox="0 0 800 450"；扁平、温暖、留白；只画场景，不写长段文字；不要脚本、外链、事件属性或 foreignObject。`;
  const user = `分镜：${scene.title || ''}\n旁白：${scene.narration || ''}\n画面提示：${scene.visual || ''}\n请画成一张可用于微课的插图。`;
  return { system, user };
}

export async function generateSceneArt(projectId, sceneIndex) {
  const row = db.prepare('SELECT * FROM creative_projects WHERE id=?').get(String(projectId || ''));
  if (!row) throw fail('project_not_found', '创作项目不存在');
  const scenes = parseJson(row.scenes, []);
  const index = Number(sceneIndex);
  if (!Number.isInteger(index) || index < 0 || index >= scenes.length) {
    throw fail('scene_not_found', '分镜不存在');
  }
  const scene = scenes[index];
  let svg = '';
  let generatedBy = 'template';
  if (modelStatus().usable) {
    try {
      const prompt = buildArtPrompt(scene);
      const raw = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.5,
        timeoutMs: 90000,
        trace: {
          feature: 'creative_art',
          learnerId: row.learner_id || null,
          refId: row.id,
          refTitle: row.title,
          meta: { sceneIndex: index, sceneTitle: scene.title },
        },
      });
      svg = sanitizeSvg(raw);
      if (svg) generatedBy = 'llm';
    } catch {
      svg = '';
    }
  }
  if (!svg) svg = fallbackSvg(scene);
  const updated = scenes.map((item, i) => (i === index ? { ...item, svg, svgGeneratedBy: generatedBy } : item));
  db.prepare('UPDATE creative_projects SET scenes=?, updated_at=? WHERE id=?').run(JSON.stringify(updated), nowIso(), row.id);
  return {
    sceneIndex: index,
    svg,
    dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`,
    generatedBy,
  };
}
