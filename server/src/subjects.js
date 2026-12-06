export const GRADES = [
  { key: '小班', n: 0, stage: '学龄前' }, { key: '中班', n: 0, stage: '学龄前' }, { key: '大班', n: 0, stage: '学龄前' },
  { key: '一年级', n: 1, stage: '小学' }, { key: '二年级', n: 2, stage: '小学' },
  { key: '三年级', n: 3, stage: '小学' }, { key: '四年级', n: 4, stage: '小学' },
  { key: '五年级', n: 5, stage: '小学' }, { key: '六年级', n: 6, stage: '小学' },
  { key: '初一', n: 7, stage: '初中' }, { key: '初二', n: 8, stage: '初中' }, { key: '初三', n: 9, stage: '初中' },
  { key: '高一', n: 10, stage: '高中' }, { key: '高二', n: 11, stage: '高中' }, { key: '高三', n: 12, stage: '高中' },
];

export const SUBJECTS = [
  { key: '健康', label: '健康', from: 0, to: 0, preschool: true },
  { key: '语言', label: '语言', from: 0, to: 0, preschool: true },
  { key: '社会', label: '社会', from: 0, to: 0, preschool: true },
  { key: '科学探究', label: '科学', from: 0, to: 0, preschool: true },
  { key: '艺术', label: '艺术', from: 0, to: 0, preschool: true },
  { key: '语文', label: '语文', from: 1 },
  { key: '数学', label: '数学', from: 1 },
  { key: '英语', label: '英语', from: 3 },
  { key: '科学', label: '科学', from: 1, to: 6 },
  { key: '道德与法治', label: '道德与法治', from: 1, to: 9 },
  { key: '思想政治', label: '思想政治', from: 10 },
  { key: '历史', label: '历史', from: 7 },
  { key: '地理', label: '地理', from: 7 },
  { key: '物理', label: '物理', from: 8 },
  { key: '化学', label: '化学', from: 9 },
  { key: '生物', label: '生物', from: 7 },
  { key: '心理健康教育', label: '心理健康教育', from: 1 },
];

/** 学前五大领域：健康、语言、社会、科学、艺术。 */
export const PRESCHOOL_SUBJECTS = new Set(['健康', '语言', '社会', '科学探究', '艺术']);

/** 没有全国统一教材、按通用版管理的科目。 */
export const OPEN_EDITION_SUBJECTS = new Set(['心理健康教育']);

/** 全国统一使用统编版的科目 */
export const UNIFIED = new Set(['语文', '道德与法治', '思想政治', '历史']);

/** 课外书按学段公共管理,不绑定某个孩子 */
export const READING_BANDS = ['学龄前', '1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];

export function bandForGrade(grade) {
  const g = gradeOf(grade);
  if (!g) return READING_BANDS[1];
  if (g.n === 0) return '学龄前';
  if (g.n <= 2) return '1-2 年级';
  if (g.n <= 4) return '3-4 年级';
  if (g.n <= 6) return '5-6 年级';
  if (g.n <= 9) return '初中';
  return '高中';
}

export const gradeOf = (key) => GRADES.find((g) => g.key === key) || null;
export const applies = (subject, n) =>
  (subject.from == null || n >= subject.from) && (subject.to == null || n <= subject.to);

/**
 * 按年级整理孩子已保存的科目：
 * - 保留仍适用的科目及其 on/off 状态；
 * - 补上当前课程表里缺失的科目（默认开启）；
 * - 移除不属于当前学段的科目（例如高中不再有科学、道德与法治）。
 * 学龄前五大领域不使用这套课程表，调用方需自行跳过。
 */
export function normalizeSubjectsForGrade(raw, n) {
  let list = raw;
  if (!Array.isArray(list)) {
    try { list = JSON.parse(raw || '[]'); } catch { list = []; }
  }
  if (!Array.isArray(list)) list = [];
  const saved = new Map();
  for (const item of list) {
    const key = typeof item === 'string' ? item : item?.key || item?.label;
    if (key) saved.set(String(key).trim(), item);
  }
  return SUBJECTS
    .filter((subject) => !subject.preschool && applies(subject, n))
    .map((subject) => {
      const hit = saved.get(subject.key);
      return {
        key: subject.key,
        label: subject.label,
        icon: typeof hit?.icon === 'string' ? hit.icon : '',
        on: hit ? hit.on !== false : true,
      };
    });
}

/** 某科目实际使用的版本:统编科目固定统编版,学前领域使用通用版,其余用学习者/库选择的版本 */
export const editionFor = (subject, edition) => {
  if (PRESCHOOL_SUBJECTS.has(subject)) return '通用';
  if (OPEN_EDITION_SUBJECTS.has(subject)) return '通用';
  return UNIFIED.has(subject) ? '统编版' : edition || '人教版';
};

/** 判断某教材是否属于该学习者当前可用(年级一致、册次匹配或全一册、版本匹配) */
export function textbookVisibleTo(textbook, learner) {
  if (!textbook || !learner) return false;
  if (textbook.grade !== learner.grade) return false;
  if (!['上', '下', '全'].includes(textbook.term)) return false;
  if (textbook.term !== '全' && textbook.term !== learner.term) return false;
  const want = editionFor(textbook.subject, learner.edition);
  return textbook.edition === want;
}

/** 该学习者当前可用的科目列表(用于今日任务排序) */
export function learnerSubjects(learner) {
  const raw = learner?.subjects;
  if (Array.isArray(raw)) return raw;
  try { return JSON.parse(raw || '[]'); } catch { return []; }
}

export function enabledSubjects(learner) {
  return learnerSubjects(learner).filter((s) => s.on !== false).map((s) => s.key);
}
