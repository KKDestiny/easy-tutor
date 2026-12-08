import React, { useMemo } from 'react';
import { GRADES } from '../subjects.js';
import { READING_BANDS, gradesForBand } from '../readingBands.js';

/**
 * 知识库适用年级选择：选学段会展开成对应年级；不选表示全年级可用。
 * 只约束孩子/学生；家长、教师、管理员不受限制。
 */
export default function GradeAudiencePicker({ value = [], onChange, disabled = false }) {
  const selected = useMemo(() => new Set(Array.isArray(value) ? value : []), [value]);

  function emit(next) {
    onChange?.(GRADES.map((grade) => grade.key).filter((key) => next.has(key)));
  }

  function toggleGrade(key) {
    if (disabled) return;
    const next = new Set(selected);
    if (next.has(key)) next.delete(key); else next.add(key);
    emit(next);
  }

  function toggleBand(band) {
    if (disabled) return;
    const keys = gradesForBand(band);
    const all = keys.length > 0 && keys.every((key) => selected.has(key));
    const next = new Set(selected);
    for (const key of keys) {
      if (all) next.delete(key); else next.add(key);
    }
    emit(next);
  }

  return (
    <div className="kb-audience">
      <div className="kb-filter-row">
        {READING_BANDS.map((band) => {
          const keys = gradesForBand(band);
          const all = keys.length > 0 && keys.every((key) => selected.has(key));
          return (
            <button type="button" key={band} disabled={disabled}
              className={all ? 'on' : ''} onClick={() => toggleBand(band)}>
              {band}
            </button>
          );
        })}
      </div>
      <div className="kb-filter-row kb-audience-grades">
        {GRADES.map((grade) => (
          <button type="button" key={grade.key} disabled={disabled}
            className={selected.has(grade.key) ? 'on' : ''}
            onClick={() => toggleGrade(grade.key)}>
            {grade.key}
          </button>
        ))}
      </div>
      <p className="hint" style={{ margin: '0 0 8px' }}>
        {selected.size ? `仅这些年级的孩子可用：${GRADES.filter((g) => selected.has(g.key)).map((g) => g.key).join('、')}` : '不选 = 全年级可用'}
        ；家长、教师、管理员不受年级限制。
      </p>
    </div>
  );
}
