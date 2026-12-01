function normalizeText(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

export function parseOptions(options) {
  if (Array.isArray(options)) return options;
  try {
    const parsed = JSON.parse(options || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 接受 0-based 下标、1-based 数字、A-D 字母；越界返回 -1。 */
export function normalizeChoice(value, optionCount = 0) {
  if (value === null || value === undefined || value === '') return -1;
  if (typeof value === 'string') {
    const text = value.trim().toUpperCase();
    if (/^[A-Z]$/.test(text)) {
      const index = text.charCodeAt(0) - 65;
      return optionCount && index >= optionCount ? -1 : index;
    }
  }
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number)) return -1;
  if (optionCount && number === optionCount) return number - 1;
  if (optionCount && (number < 0 || number >= optionCount)) return -1;
  return number >= 0 ? number : -1;
}

export function gradeChoice(question, choice) {
  const options = parseOptions(question?.options);
  const chosen = normalizeChoice(choice, options.length);
  const answer = Number(question?.answer_idx);
  return {
    correct: chosen >= 0 && chosen === answer,
    chosen,
    answer,
    blank: chosen < 0,
  };
}

const ERROR_RULES = [
  { key: 'calculation', pattern: /计算|口算|竖式|运算|加减|乘除|凑十|进位|退位/ },
  { key: 'comprehension', pattern: /应用|解决|阅读|理解|题意|审题/ },
  { key: 'concept', pattern: /概念|认识|性质|定义|判断/ },
];

/**
 * 错因分类是可解释的规则，不调用模型：
 * - 空白作答单独标记；
 * - 计算类知识点优先于概念类；
 * - 选项与正确答案是相邻数字时，优先视为计算失误。
 */
export function classifyError({ question = {}, choice = null, correct = false } = {}) {
  if (correct) return '';
  const options = parseOptions(question.options);
  const chosen = normalizeChoice(choice, options.length);
  if (chosen < 0) return 'unanswered';
  const tag = String(question.tag || '');
  for (const rule of ERROR_RULES) {
    if (rule.pattern.test(tag)) return rule.key;
  }
  const answer = Number(question.answer_idx);
  const chosenText = normalizeText(options[chosen]);
  const answerText = normalizeText(options[answer]);
  if (chosenText && answerText && /^\d+$/.test(chosenText) && /^\d+$/.test(answerText)) {
    if (Math.abs(Number(chosenText) - Number(answerText)) <= 2) return 'calculation';
  }
  return 'procedure';
}

/**
 * 开放题判分：rubric 是 [{keywords:["凑十","10"], weight:1, label:"..."}]。
 * 命中关键词得分，返回每个 rubric 的命中情况，便于给反馈而不是只给分数。
 */
export function gradeOpenAnswer({ answer = '', rubric = [], passScore = 0.6 } = {}) {
  const text = normalizeText(answer);
  const details = [];
  let total = 0;
  let earned = 0;
  for (const item of Array.isArray(rubric) ? rubric : []) {
    const weight = Math.max(0, Number(item?.weight) || 1);
    total += weight;
    const keywords = Array.isArray(item?.keywords) ? item.keywords : [];
    const hit = keywords.length === 0 ? false : keywords.some((keyword) => text.includes(normalizeText(keyword)));
    if (hit) earned += weight;
    details.push({ label: item?.label || '', hit, weight });
  }
  const score = total ? earned / total : 0;
  return {
    score: Math.round(score * 1000) / 1000,
    passed: score >= Number(passScore || 0),
    details,
    outcome: score >= Number(passScore || 0) ? 'correct' : score > 0 ? 'partial' : 'wrong',
  };
}
