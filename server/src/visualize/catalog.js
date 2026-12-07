/**
 * SPDX-License-Identifier: Apache-2.0
 * Visualization type catalog.
 *
 * Adapted from HKUDS/DeepTutor (Apache-2.0):
 * https://github.com/HKUDS/DeepTutor
 * Source: deeptutor/visualizers/builtin.py
 *
 * The prompts are the contract between the model and the renderers. Keep them
 * in sync with web/src/components/visualize/ when changing a payload format.
 */

export const GENERAL_RULES = `
Generate the visualization itself, not an essay about it. Keep labels concise,
use a coherent visual hierarchy, and include only elements that help the stated
learning goal. The payload must be complete and directly renderable. Do not put
Markdown fences around the payload.
`.trim();

const VISUALIZERS = [
  {
    id: 'svg',
    displayName: 'SVG',
    description: '精确的解释性插图与自定义示意图。',
    subjects: ['general'],
    intents: ['explain', 'illustrate', 'compare'],
    renderTarget: 'native',
    renderer: 'svg',
    format: 'image/svg+xml',
    languageTag: 'svg',
    priority: 10,
    prompt: `
Return one well-formed raw <svg> element with xmlns and camel-case viewBox.
Use a transparent background and the host classes t/th/ts, box, arr, leader,
and c-gray/c-blue/c-teal/c-coral/c-purple/c-green/c-amber/c-red. Do not hardcode
text colors. Include <title> and <desc>. Calculate positions before drawing;
no labels, boxes or arrows may overlap or leave the viewBox.
`.trim(),
  },
  {
    id: 'mermaid',
    displayName: 'Mermaid',
    description: '流程、时序、状态、类图、ER 图与时间线。',
    subjects: ['general', 'computer_science'],
    intents: ['structure', 'flow', 'sequence'],
    renderTarget: 'native',
    renderer: 'mermaid',
    format: 'text/vnd.mermaid',
    languageTag: 'mermaid',
    priority: 20,
    prompt: `
Return valid Mermaid DSL only. Pick the semantically correct diagram keyword.
Use stable ASCII node IDs, short labels, and avoid reserved words as IDs. Prefer
top-to-bottom layout for explanations and left-to-right for short processes.
`.trim(),
  },
  {
    id: 'mindmap',
    displayName: '思维导图',
    description: '用 Mermaid 渲染的层级主题与关系。',
    subjects: ['general'],
    intents: ['structure', 'outline', 'explain'],
    renderTarget: 'native',
    renderer: 'mermaid',
    format: 'text/vnd.mermaid',
    languageTag: 'mermaid',
    priority: 25,
    prompt: `
Return valid Mermaid mindmap DSL only. The first non-empty line must be
\`mindmap\`, followed by exactly one root node and at least one child branch.
Indent each hierarchy level consistently, keep labels short, and do not use
Markdown fences, arrows, or flowchart node syntax.
`.trim(),
  },
  {
    id: 'chartjs',
    displayName: 'Chart.js',
    description: '由严格 JSON 生成的定量图表。',
    subjects: ['statistics', 'general'],
    intents: ['compare', 'trend', 'distribution'],
    renderTarget: 'native',
    renderer: 'chartjs',
    format: 'application/vnd.chartjs+json',
    languageTag: 'json',
    priority: 30,
    prompt: `
Return one strict JSON Chart.js configuration with type, data and options.
Never include functions, comments, undefined, single-quoted strings or trailing
commas. Choose a chart type that matches the comparison and label every series.
`.trim(),
  },
  {
    id: 'html',
    displayName: '交互 HTML',
    description: '自包含的交互式讲解、分步演示与模拟器。',
    subjects: ['general'],
    intents: ['interact', 'simulate', 'practice'],
    renderTarget: 'native',
    renderer: 'html',
    format: 'text/html',
    languageTag: 'html',
    priority: 40,
    prompt: `
Return one complete single-file HTML document that IS the interactive
visualization, not an essay, tutorial page, or Markdown document. Do not put
Markdown headings, code fences, or long paragraphs inside it. Use a clean
single-column responsive layout with the widget first and at most a two-sentence
caption below it; never use side-by-side text columns that can overlap the
widget. Put CSS and JavaScript inline. It runs in a null-origin sandbox. Use
semantic controls and accessible labels, include an explanatory state and a
reset control. Do not vertically center the whole page or use min-height:100vh;
start at the top and let the host fit the iframe to your document height. You
may call sendPrompt(text) for a meaningful learner follow-up.
Keep the document compact (roughly under 400 lines).
`.trim(),
  },
  {
    id: 'geogebra',
    displayName: 'GeoGebra',
    description: '可交互的几何、函数、微积分、向量与坐标模型。',
    subjects: ['mathematics', 'physics'],
    intents: ['construct', 'explore', 'prove', 'graph'],
    renderTarget: 'native',
    renderer: 'geogebra',
    format: 'application/vnd.geogebra.commands+json',
    languageTag: 'json',
    priority: 50,
    prompt: `
Return strict JSON with this shape:
{"app_name":"geometry","commands":["A=(0,0)","..."],
 "view":{"x_min":-6,"x_max":6,"y_min":-4,"y_max":4}}

Use app_name geometry for constructions, graphing for functions, and 3d only
when three-dimensional manipulation is essential. For decimal rounding, use
the lowercase arithmetic function round(value, digits).
Each command is one English
GeoGebra command with explicit labels. Build dependent objects from independent
draggable points so the construction remains mathematically meaningful when
manipulated. Include the requested givens, constraints, key derived objects,
measurements and concise captions. SetColor takes RGB channels from 0 to 1,
such as SetColor[A,0.12,0.47,0.71], rather than CSS or hex colors. Use SetLineThickness,
SetPointSize, SetLabelVisible and SetLabelMode sparingly to make the teaching
focus obvious. Choose view bounds
that contain the whole construction with margin. Never fake a diagram with
unrelated fixed coordinates when a dependent construction is possible.
Use Text only with Text[<object>, <point>],
Text[<object>, <point>, <boolean>], or
Text[<object>, <point>, <boolean>, <boolean>]. Use the four-argument form
for formulas, such as Text["x^2", (0,1), true, true], and use a single backslash
for each LaTeX command after JSON decoding. A point must be one argument;
for computed coordinates write Text["$x^2$", ((a+b)/2, a+b+0.8)], never
Text["$x^2$", (a+b)/2, a+b+0.8]. Keep LaTeX dollar delimiters balanced and set
the substitution and LaTeX-formula booleans explicitly when using the
four-argument form.
`.trim(),
  },
];

const BY_ID = new Map(VISUALIZERS.map((item) => [item.id, item]));

export function getVisualizer(id) {
  return BY_ID.get(String(id || '').trim().toLowerCase()) || null;
}

export function visualizerIds() {
  return VISUALIZERS.map((item) => item.id);
}

/** Public catalog shape for the lab's type selector (no prompt text). */
export function publicCatalog() {
  return VISUALIZERS.map(({ prompt, ...rest }) => ({ ...rest }));
}

/** Prompt block for one fixed type, or the whole catalog for auto mode. */
export function promptCatalog(requested = 'auto') {
  const mode = String(requested || 'auto').trim().toLowerCase();
  const plugins = mode === 'auto' ? VISUALIZERS : [getVisualizer(mode)].filter(Boolean);
  if (!plugins.length) {
    throw Object.assign(new Error(`未知的可视化类型：${requested}`), {
      code: 'visualizer_not_found',
      status: 400,
    });
  }
  const blocks = [`General rules for every type:\n${GENERAL_RULES}`];
  for (const item of plugins) {
    blocks.push(
      [
        `### ${item.id} — ${item.displayName}`,
        `Use for: ${item.description}`,
        `Payload format: ${item.format}`,
        `Rules:\n${item.prompt}`,
      ].join('\n'),
    );
  }
  return blocks.join('\n\n');
}
