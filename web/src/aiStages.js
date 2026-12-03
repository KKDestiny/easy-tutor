export const AI_STAGES = [
  { key: 'pre_k', label: '学龄前', grades: '小班至大班' },
  { key: 'primary_low', label: '小学低年级', grades: '一至二年级' },
  { key: 'primary_high', label: '小学中高年级', grades: '三至六年级' },
  { key: 'junior', label: '初中', grades: '初一至初三' },
  { key: 'senior', label: '高中', grades: '高一至高三' },
];

export const AI_TEACHER_STAGES = [
  ...AI_STAGES,
  { key: 'all', label: '全学段', grades: '通用' },
];

export function stageLabel(key) {
  return AI_TEACHER_STAGES.find((stage) => stage.key === key)?.label || '全学段';
}

export function isPreschoolGrade(grade) {
  return /^(小班|中班|大班)$/.test(String(grade || '').trim()) || /学前/.test(String(grade || ''));
}

/** 与后端 stageOfGrade 保持一致，用于作业表单提前筛出同学段老师。 */
export function stageOfGrade(grade) {
  const g = String(grade || '').trim();
  if (isPreschoolGrade(g)) return 'pre_k';
  if (/^(一|二)年级$/.test(g) || /小学低年级|低年级/.test(g)) return 'primary_low';
  if (/^[三四五六]年级$/.test(g) || /小学/.test(g)) return 'primary_high';
  if (/^初[一二三]$/.test(g) || /^[七八九]年级$/.test(g) || /初中/.test(g)) return 'junior';
  if (/^高[一二三]$/.test(g) || /^十[一二三]?年级$/.test(g) || /高中/.test(g)) return 'senior';
  return 'primary_high';
}

/** 展示用学段名：学前独立显示。 */
export function stageLabelOfGrade(grade) {
  return stageLabel(stageOfGrade(grade));
}
