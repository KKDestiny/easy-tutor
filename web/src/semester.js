export const SEMESTER_GRADES = [
  '小班', '中班', '大班',
  '一年级', '二年级', '三年级', '四年级', '五年级', '六年级',
  '初一', '初二', '初三', '高一', '高二', '高三',
];

export const SEMESTER_TERMS = [
  { value: '上', label: '上学期' },
  { value: '下', label: '下学期' },
];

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
