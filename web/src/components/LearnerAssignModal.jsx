import React, { useState } from 'react';
import { Checkbox, Modal } from '../components.jsx';

/**
 * 从老师/专家卡片直接调整“分配给哪些孩子”。
 * 只负责收集选择，保存逻辑由调用方决定。
 */
export default function LearnerAssignModal({
  title, learners = [], selectedIds = [], note = '', busy = false, onClose, onSave,
}) {
  const [selected, setSelected] = useState(() => [...selectedIds]);

  function toggle(id) {
    setSelected((cur) => (cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id]));
  }

  return (
    <Modal
      title={title}
      onClose={() => { if (!busy) onClose?.(); }}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" disabled={busy} onClick={onClose}>取消</button>
          <button type="button" className="btn pri mini" disabled={busy} onClick={() => onSave?.(selected)}>
            {busy ? '保存中…' : '保存分配'}
          </button>
        </div>
      )}
    >
      {note ? <p className="hint" style={{ marginTop: 0 }}>{note}</p> : null}
      {!learners.length ? <p className="muted">还没有孩子。</p> : null}
      <div className="assign-learner-list">
        {learners.map((learner) => (
          <div className="ai-teacher-pick-row" key={learner.id}>
            <Checkbox
              className="ai-teacher-pick"
              checked={selected.includes(learner.id)}
              onChange={() => toggle(learner.id)}
              ariaLabel={`分配给 ${learner.name}`}
            >
              <span className="grow">
                <b style={{ fontSize: '.82rem' }}>{learner.name}</b>
                <span className="muted" style={{ display: 'block', fontSize: '.7rem' }}>
                  {learner.grade || '未设置年级'}
                </span>
              </span>
            </Checkbox>
          </div>
        ))}
      </div>
    </Modal>
  );
}
