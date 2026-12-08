import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { Modal, useConfirm, useToast } from './components.jsx';
import { readingAccessApi } from './readingAccessApi.js';
import { IconAlert, IconCheck, IconKey } from './icons.jsx';
import './readingAccess.css';

/**
 * 课外书/文件夹授权。
 * 文件夹修改授权时提供两种传播方式：
 * - propagate：内部全部改成同一范围（覆盖内部单独授权）
 * - preserve：只改当前文件夹，内部按当前实际可见范围固化
 */
export default function ReadingAccessModal({ source, onClose, onDone }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [details, setDetails] = useState(null);
  const [learners, setLearners] = useState([]);
  const [scope, setScope] = useState('default');
  const [learnerIds, setLearnerIds] = useState([]);
  const [classIds, setClassIds] = useState([]);
  const [mode, setMode] = useState('preserve');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      readingAccessApi.get(source.type, source.id),
      api.learners().catch(() => []),
    ]).then(([detail, list]) => {
      if (!alive) return;
      setDetails(detail);
      setLearners(Array.isArray(list) ? list.filter((item) => !item.disabled) : []);
      const explicit = detail?.explicitAcl;
      const effective = detail?.effective;
      const current = explicit || effective;
      setScope(current ? (current.defaultOpen ? 'default' : 'restricted') : 'default');
      setLearnerIds(current?.learnerIds || []);
      setClassIds(current?.classIds || []);
      setMode('preserve');
    }).catch((e) => {
      toast(e.message || '读取授权信息失败');
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => { alive = false; };
  }, [source.type, source.id, toast]);

  const allLearnerIds = useMemo(() => learners.map((item) => item.id), [learners]);
  const currentText = useMemo(() => {
    if (!details) return '';
    if (details.explicit && details.explicitAcl?.defaultOpen) {
      return '当前已单独设置为按学段默认可见。';
    }
    if (details.explicit) return '当前已单独设置授权。';
    if (details.effective) {
      return `当前继承自${details.effective.sourceType === 'group' ? '文件夹' : '书籍'}「${details.effective.name || '上级'}」；保存后会成为单独授权。`;
    }
    return '当前未单独设置，按学段默认：该学段所有孩子都能看到。';
  }, [details]);

  function chooseRestricted() {
    setScope('restricted');
    if (!learnerIds.length) setLearnerIds(allLearnerIds);
  }

  function toggleLearner(id) {
    setLearnerIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  }

  async function save(nextScope = scope) {
    if (busy) return;
    if (nextScope === 'restricted' && !learnerIds.length && !classIds.length) {
      if (!(await confirm({
        title: '未选择可见对象',
        message: '当前没有选中任何孩子或班级，保存后所有孩子都看不到这个范围。继续？',
        confirmText: '继续',
      }))) return;
    }
    if (source.type === 'group' && nextScope !== 'inherit' && mode === 'propagate') {
      if (!(await confirm({
        title: '覆盖内部授权',
        message: '这会把文件夹内所有子文件夹和书都改成与当前文件夹相同的授权范围，并覆盖内部原有的单独设置。继续？',
        confirmText: '继续',
        danger: true,
      }))) return;
    }
    setBusy(true);
    try {
      const out = await readingAccessApi.save({
        sourceType: source.type,
        sourceId: source.id,
        scope: nextScope,
        learnerIds: nextScope === 'restricted' ? learnerIds : [],
        classIds: nextScope === 'restricted' ? classIds : [],
        mode: source.type === 'group' ? mode : undefined,
      });
      const affected = Number(out.affected) || 0;
      if (nextScope === 'inherit') toast('已恢复继承上级范围');
      else if (source.type === 'group' && mode === 'propagate') toast(`已更新并同步 ${affected} 个文件夹/文件`);
      else if (source.type === 'group') toast(`已只更新当前文件夹，内部授权保持不变（${affected} 项已固化）`);
      else toast('授权已保存');
      onDone?.();
      onClose?.();
    } catch (e) {
      toast(e.message || '保存授权失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`授权 · ${source.name}`}
      onClose={onClose}
      wide
      sheetClassName="reading-access-sheet"
      footer={(
        <div className="modal-actions">
          {details?.explicit ? (
            <button type="button" className="btn ghost mini danger-text" disabled={busy}
              onClick={() => save('inherit')}>恢复继承</button>
          ) : null}
          <span className="grow" />
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" onClick={() => save(scope)} disabled={busy || loading}>
            {busy ? '保存中…' : '保存授权'}
          </button>
        </div>
      )}
    >
      {loading ? <p className="muted">正在读取授权信息…</p> : (
        <div className="ra-modal">
          <div className="ra-current">
            <IconKey size={16} />
            <span>{currentText}</span>
          </div>

          <div className="ra-scope-grid">
            <button type="button" className={`ra-scope${scope === 'default' ? ' on' : ''}`}
              onClick={() => setScope('default')}>
              <span className="ra-radio">{scope === 'default' ? <IconCheck size={12} /> : null}</span>
              <b>按学段默认可见</b>
              <span>当前学段的所有孩子可见；以后新加入同年级孩子也自动可见。</span>
            </button>
            <button type="button" className={`ra-scope${scope === 'restricted' ? ' on' : ''}`}
              onClick={chooseRestricted}>
              <span className="ra-radio">{scope === 'restricted' ? <IconCheck size={12} /> : null}</span>
              <b>只让指定孩子可见</b>
              <span>可以单独勾选孩子；未被勾选的孩子看不到{source.type === 'group' ? '这个文件夹内的书' : '这本书'}。</span>
            </button>
          </div>

          {scope === 'restricted' ? (
            <div className="ra-learners">
              <div className="ra-learners-head">
                <span>授权给孩子</span>
                <button type="button" className="btn ghost mini" onClick={() => setLearnerIds(allLearnerIds)}>全选</button>
                <button type="button" className="btn ghost mini" onClick={() => setLearnerIds([])}>清空</button>
              </div>
              <div className="check-list">
                {learners.map((learner) => {
                  const on = learnerIds.includes(learner.id);
                  return (
                    <button key={learner.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                      onClick={() => toggleLearner(learner.id)}>
                      {learner.name}{learner.grade ? ` · ${learner.grade}` : ''}
                    </button>
                  );
                })}
                {!learners.length ? <span className="muted">还没有孩子档案。</span> : null}
              </div>
              {classIds.length ? <p className="ra-note">另有 {classIds.length} 个班级授权会被保留。</p> : null}
            </div>
          ) : null}

          {source.type === 'group' && scope !== 'inherit' ? (
            <div className="ra-propagate">
              <div className="ra-propagate-head">
                <IconAlert size={15} />
                <b>这个文件夹内部怎么处理？</b>
              </div>
              <button type="button" className={`ra-mode${mode === 'propagate' ? ' on' : ''}`}
                onClick={() => setMode('propagate')}>
                <span className="ra-radio">{mode === 'propagate' ? <IconCheck size={12} /> : null}</span>
                <span>
                  <b>同步到内部所有文件夹和书</b>
                  <em>内部所有子文件夹、书籍都会改成与当前文件夹相同。内部原来的单独授权会被覆盖，无法保留。</em>
                </span>
              </button>
              <button type="button" className={`ra-mode${mode === 'preserve' ? ' on' : ''}`}
                onClick={() => setMode('preserve')}>
                <span className="ra-radio">{mode === 'preserve' ? <IconCheck size={12} /> : null}</span>
                <span>
                  <b>只改当前文件夹，内部保持原样</b>
                  <em>内部文件夹和书保持现在各自能看的孩子；之后新加入这个文件夹的书，才会继承新的授权范围。</em>
                </span>
              </button>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
