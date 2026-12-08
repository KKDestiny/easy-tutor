import { GRADES, READING_BANDS, bandForGrade, gradeOf } from '../subjects.js';

/**
 * 知识库适用年级：空串表示全年级可用；否则存成 ",一年级,二年级,"。
 * 学生侧检索/列表/打开文件都按这个字段做硬过滤，家长与教师不做限制。
 */

export function gradesForBand(band) {
  const key = String(band || '').trim();
  if (!key) return [];
  if (!READING_BANDS.includes(key)) return [];
  return GRADES.filter((grade) => bandForGrade(grade.key) === key).map((grade) => grade.key);
}

/** 把“年级多选 + 学段多选”展开成去重后的年级 key，保持 GRADES 顺序。 */
export function expandAudience(grades = [], bands = []) {
  const set = new Set();
  for (const value of Array.isArray(grades) ? grades : []) {
    const key = String(value || '').trim();
    if (gradeOf(key)) set.add(key);
  }
  for (const value of Array.isArray(bands) ? bands : []) {
    for (const key of gradesForBand(value)) set.add(key);
  }
  return GRADES.filter((grade) => set.has(grade.key)).map((grade) => grade.key);
}

export function audienceText(grades = []) {
  const list = expandAudience(grades);
  return list.length ? `,${list.join(',')},` : '';
}

export function audienceGradeKeys(value) {
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

/** 学生是否可以使用这份资料；空串=全年级。 */
export function audienceIncludes(value, grade) {
  const text = String(value || '');
  if (!text) return true;
  const key = String(grade || '').trim();
  return Boolean(key) && text.includes(`,${key},`);
}

/** 给前端显示：全选某个学段时显示学段名，否则显示具体年级。 */
export function audienceLabel(value) {
  const keys = audienceGradeKeys(value);
  if (!keys.length) return '全年级';
  const labels = [];
  for (const band of READING_BANDS) {
    const all = gradesForBand(band);
    const hit = all.filter((key) => keys.includes(key));
    if (!hit.length) continue;
    if (hit.length === all.length) labels.push(band);
    else labels.push(...hit);
  }
  return labels.join('、') || '全年级';
}

/**
 * 老库升级：按教材/课外书/专项/文档的既有年级与学段回填 kb_sources.audience_grades。
 * 只填充空值，不覆盖管理员后来手动选择的范围。
 */
export function backfillKbAudiences(conn) {
  if (!conn) return 0;
  const update = conn.prepare(
    "UPDATE kb_sources SET audience_grades=? WHERE kind=? AND ref_id=? AND audience_grades=''",
  );
  let changed = 0;
  const run = (rows, kind, audienceOf) => {
    for (const row of rows) {
      const value = audienceText(audienceOf(row));
      if (!value) continue;
      changed += Number(update.run(value, kind, row.id).changes) || 0;
    }
  };
  try {
    run(conn.prepare('SELECT id,grade FROM textbooks').all(), 'textbook', (row) => [row.grade]);
    run(
      conn.prepare('SELECT id,band FROM reading_library').all(),
      'reading',
      (row) => gradesForBand(row.band),
    );
    run(
      conn.prepare('SELECT id,band FROM special_modules').all(),
      'special',
      (row) => gradesForBand(row.band),
    );
    run(
      conn.prepare('SELECT id,audience_grades FROM kb_documents').all(),
      'document',
      (row) => audienceGradeKeys(row.audience_grades),
    );
  } catch (e) {
    console.warn('[kb] 适用年级回填失败:', e.message);
  }
  return changed;
}
