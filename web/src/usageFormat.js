/** AI 用量页的展示口径:能力/对象标签与 Token 数字缩写。 */

export const FEATURE_LABELS = {
  qa: '问答',
  prep: '备课',
  prep_guide: '学习建议',
  homework_parse: '作业识别',
  homework_evaluate: '作业评价',
  homework_tutor: '作业辅导',
  textbook_toc: '教材目录解析',
  tts_script: '朗读稿',
  chat: '其他对话',
  app: 'AI 应用',
};

export const SCOPE_LABELS = {
  learner: '孩子',
  app: 'AI 应用',
  system: '系统',
};

export const featureLabel = (f) => FEATURE_LABELS[f] || f || '其他';
export const scopeLabel = (s) => SCOPE_LABELS[s] || s || '其他';

const UNITS = [
  [1000, 'k'],
  [1_000_000, 'M'],
  [1_000_000_000, 'B'],
  [1_000_000_000_000, 'T'],
];

export function shortTokens(n) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  let idx = -1;
  for (let i = 0; i < UNITS.length; i += 1) {
    if (abs >= UNITS[i][0]) idx = i;
  }
  if (idx < 0) return String(Math.round(v));
  let x = v / UNITS[idx][0];
  if (Number(x.toFixed(1)) >= 1000 && idx + 1 < UNITS.length) {
    idx += 1;
    x = v / UNITS[idx][0];
  }
  return `${Number(x.toFixed(1))}${UNITS[idx][1]}`;
}

export function fmtInt(n) {
  return (Number(n) || 0).toLocaleString('en-US');
}

export function fmtDuration(ms) {
  const n = Number(ms) || 0;
  if (!n) return '0ms';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`;
}
