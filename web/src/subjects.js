import { isPreschoolGrade } from './aiStages.js';

/** 年级顺序与后台/孩子端选择器保持一致；只需要 key。 */
export const GRADES = [
  '小班', '中班', '大班',
  '一年级', '二年级', '三年级', '四年级', '五年级', '六年级',
  '初一', '初二', '初三', '高一', '高二', '高三',
].map((key) => ({ key }));

/** 学前五大领域，对应《3-6岁儿童学习与发展指南》。 */
export const PRESCHOOL_SUBJECTS = ['健康', '语言', '社会', '科学探究', '艺术'];

export const PRIMARY_SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治', '心理健康教育'];
export const JUNIOR_SUBJECTS = ['语文', '数学', '英语', '道德与法治', '历史', '地理', '物理', '化学', '生物', '心理健康教育'];
export const SENIOR_SUBJECTS = ['语文', '数学', '英语', '思想政治', '历史', '地理', '物理', '化学', '生物', '心理健康教育'];
export const SECONDARY_SUBJECTS = [...new Set([...JUNIOR_SUBJECTS, ...SENIOR_SUBJECTS])];

export const ALL_SUBJECTS = [
  ...new Set([
    ...PRESCHOOL_SUBJECTS,
    ...PRIMARY_SUBJECTS,
    ...JUNIOR_SUBJECTS,
    ...SENIOR_SUBJECTS,
    '其他',
  ]),
];

const JUNIOR_GRADE_NUMBER = {
  初一: 7, 初二: 8, 初三: 9,
  七年级: 7, 八年级: 8, 九年级: 9,
};

export function subjectsForGrade(grade) {
  if (isPreschoolGrade(grade)) return PRESCHOOL_SUBJECTS;
  const key = String(grade || '').trim();
  if (/^(初[一二三]|[七八九]年级)/.test(key)) {
    const n = JUNIOR_GRADE_NUMBER[key] || 7;
    return JUNIOR_SUBJECTS.filter((subject) => {
      if (subject === '物理') return n >= 8;
      if (subject === '化学') return n >= 9;
      return true;
    });
  }
  if (/^(高[一二三]|十[一二三]?年级)/.test(key)) return SENIOR_SUBJECTS;
  return PRIMARY_SUBJECTS;
}

/**
 * 换年级时按新年级课程表整理科目：
 * 保留仍适用科目的开关状态，补上缺失科目，移除不属于新年级的科目。
 */
export function mergeSubjectsForGrade(current, grade) {
  const saved = new Map((Array.isArray(current) ? current : [])
    .map((item) => [String(item?.key || item?.label || '').trim(), item])
    .filter(([key]) => key));
  return subjectsForGrade(grade).map((key) => {
    const hit = saved.get(key);
    return {
      key,
      label: key,
      icon: typeof hit?.icon === 'string' ? hit.icon : '',
      on: hit ? hit.on !== false : true,
    };
  });
}
