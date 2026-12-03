import { isPreschoolGrade } from './aiStages.js';

/** 学前五大领域，对应《3-6岁儿童学习与发展指南》。 */
export const PRESCHOOL_SUBJECTS = ['健康', '语言', '社会', '科学探究', '艺术'];

export const PRIMARY_SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治'];
export const SECONDARY_SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治', '思想政治', '历史', '地理', '物理', '化学', '生物'];

export const ALL_SUBJECTS = [
  ...PRESCHOOL_SUBJECTS,
  ...SECONDARY_SUBJECTS,
  '其他',
];

export function subjectsForGrade(grade) {
  if (isPreschoolGrade(grade)) return PRESCHOOL_SUBJECTS;
  if (/^(初[一二三]|[七八九]年级|高[一二三]|十[一二三]?年级)/.test(String(grade || '').trim())) return SECONDARY_SUBJECTS;
  return PRIMARY_SUBJECTS;
}
