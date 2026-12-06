import { stageLabelOfGrade } from './aiStages.js';

export const SEMESTER_GRADES = [
  '小班', '中班', '大班',
  '一年级', '二年级', '三年级', '四年级', '五年级', '六年级',
  '初一', '初二', '初三', '高一', '高二', '高三',
];

export const SEMESTER_TERMS = [
  { value: '上', label: '上学期' },
  { value: '下', label: '下学期' },
];

/** 按学段分组的年级选项，Select 会在 group 变化处插入分割线。 */
export const GROUPED_GRADE_OPTIONS = SEMESTER_GRADES.map((grade) => ({
  value: grade,
  label: grade,
  group: stageLabelOfGrade(grade),
}));

/** 按学段分组的「年级 + 学期」选项，value 仍是 `年级|学期`。 */
export const GROUPED_SEMESTER_OPTIONS = SEMESTER_GRADES.flatMap((grade) => (
  SEMESTER_TERMS.map((term) => ({
    value: `${grade}|${term.value}`,
    label: `${grade}${term.label}`,
    group: stageLabelOfGrade(grade),
  }))
));

export const EXAM_TYPES = [
  { key: 'quiz', label: '随堂考试' },
  { key: 'midterm', label: '期中考试' },
  { key: 'final', label: '期末考试' },
  { key: 'zhongkao', label: '中考' },
  { key: 'gaokao', label: '高考' },
  { key: 'other', label: '其他考试' },
];

export function examTypeLabel(key) {
  return EXAM_TYPES.find((item) => item.key === key)?.label || '其他考试';
}

export function semesterLabel(grade, term) {
  return `${grade || ''}${term === '下' ? '下学期' : '上学期'}`;
}

export const HOMEWORK_STATUS_LABEL = {
  assigned: '待完成',
  tutoring: '辅导中',
  reviewed: '已批改',
};
