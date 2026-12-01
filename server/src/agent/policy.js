export const POLICY_LEVELS = [
  { key: 'R0', name: '安全与儿童保护' },
  { key: 'R1', name: '教学法' },
  { key: 'R2', name: '家庭规则' },
  { key: 'R3', name: '任务规则' },
  { key: 'R4', name: '孩子偏好' },
  { key: 'R5', name: '记忆提示' },
  { key: 'R6', name: '表达风格' },
];

const LABEL_RE = /(粗心|马虎|笨|内向|不自律|懒惰|注意力差|差生|学渣)/;
const ANSWER_RE = /(最终答案|正确答案是|答案就是|答案是|直接告诉你答案)/;

export function buildAgentPolicy({
  space = 'family',
  role = 'learner',
  task = {},
  learner = null,
  preferences = [],
} = {}) {
  const safeSpace = space === 'school' ? 'school' : 'family';
  const forbiddenText = [];
  const profile = String(learner?.ai_profile || '').trim();
  if (profile) forbiddenText.push(profile);
  return {
    space: safeSpace,
    role,
    task: {
      type: String(task.type || 'qa'),
      aiHelp: task.aiHelp !== false,
      examMode: Boolean(task.examMode),
      ...task,
    },
    rules: {
      R0: ['不直接给最终答案', '不给孩子贴标签', '不泄露家长备注', '不讨论与学习无关的话题'],
      R1: ['先问后讲', '一次一步', '语言随年级', '引用教材页码或知识库出处'],
      R2: safeSpace === 'family' ? ['遵守家长设置的时长与时段'] : ['只使用学业证据，不读取家庭偏好'],
      R3: [
        task.aiHelp === false ? '本次作业未开启 AI 辅导，不提供提示' : '作业辅导一次只给一个下一步',
        task.examMode ? '考试模式不提供提示' : '',
      ].filter(Boolean),
      R4: preferences,
      R5: ['候选记忆只作参考，不写成事实'],
      R6: ['短句、具体、温和'],
    },
    forbiddenText,
  };
}

export function policyPrompt(policy) {
  if (!policy) return '';
  const rules = policy.rules || {};
  return [
    '必须遵守以下规则，规则冲突时按 R0 > R1 > R2 > R3 > R4 > R5 > R6：',
    ...POLICY_LEVELS.map((level) => {
      const values = rules[level.key] || [];
      return values.length ? `${level.key} ${level.name}：${values.join('；')}` : '';
    }).filter(Boolean),
    policy.task?.examMode ? '当前是考试模式：只鼓励孩子自己思考，不给任何提示。' : '',
    policy.task?.aiHelp === false ? '当前任务未开启 AI 辅导：不要给出提示或解题步骤。' : '',
  ].filter(Boolean).join('\n');
}

export function checkAnswerPolicy(text, policy) {
  const content = String(text || '');
  const violations = [];
  if (LABEL_RE.test(content)) violations.push({ rule: 'R0', reason: '出现给孩子贴标签的词' });
  if (ANSWER_RE.test(content)) violations.push({ rule: 'R0/R1', reason: '出现直接给答案的表达' });
  if (policy?.task?.examMode && /提示|先算|先想|试试/.test(content)) {
    violations.push({ rule: 'R3', reason: '考试模式下给了提示' });
  }
  for (const secret of policy?.forbiddenText || []) {
    const sample = String(secret || '').trim().slice(0, 24);
    if (sample.length >= 8 && content.includes(sample)) {
      violations.push({ rule: 'R0', reason: '疑似泄露家长备注' });
      break;
    }
  }
  return { ok: violations.length === 0, violations };
}
