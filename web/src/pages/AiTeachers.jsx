import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import LearnerAssignModal from '../components/LearnerAssignModal.jsx';
import AssignedLearnerChip from '../components/AssignedLearnerChip.jsx';
import AIAvatar from '../components/AIAvatar.jsx';
import AvatarCrop from '../components/AvatarCrop.jsx';
import { AI_TEACHER_STAGES, stageLabel, stageLabelOfGrade } from '../aiStages.js';
import {
  Checkbox, ConfirmDialog, ErrBox, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import {
  IconArrowUpRight, IconBookOpen, IconChevronDown, IconChevronLeft, IconCopy, IconMessages, IconPencil, IconPlus, IconRefresh,
  IconSettings, IconTeacher, IconTrash, IconUpload,
} from '../icons.jsx';

const SOURCE_LABEL = { builtin: '内置', custom: '自定义', imported: '外部导入' };
const SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治', '思想政治', '历史', '地理', '物理', '化学', '生物', '心理健康教育', '健康', '语言', '社会', '科学探究', '艺术', '其他'];

export default function AiTeachers({ initialLearnerId = '', onManageAll = null, onExitManage = null }) {
  const toast = useToast();
  const embedded = Boolean(initialLearnerId);
  const [teachers, setTeachers] = useState(null);
  const [error, setError] = useState('');
  const [subject, setSubject] = useUiState('aiteachers:subject', '');
  const [stageFilter, setStageFilter] = useUiState('aiteachers:stage', '', {
    validate: (value) => !value || AI_TEACHER_STAGES.some((stage) => stage.key === value),
  });
  const [editTarget, setEditTarget] = useState(null); // null | {create:true, subject?, stage?} | row
  const [importOpen, setImportOpen] = useState(false);
  const [importPrefill, setImportPrefill] = useState({ subject: '', stage: '' });
  const [resetTarget, setResetTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [expertiseTarget, setExpertiseTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [learners, setLearners] = useState([]);
  const [learnerId, setLearnerId] = useState(initialLearnerId || '');
  const [assignmentData, setAssignmentData] = useState(null);
  const [assignmentDraft, setAssignmentDraft] = useState({});
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const manageRef = useRef(null);

  useEffect(() => {
    if (!manageOpen) return undefined;
    const onPointerDown = (event) => {
      if (!manageRef.current?.contains(event.target)) setManageOpen(false);
    };
    const onKeyDown = (event) => { if (event.key === 'Escape') setManageOpen(false); };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [manageOpen]);

  const load = useCallback(async () => {
    setError('');
    const out = await api.aiTeachers();
    setTeachers(out.teachers || []);
  }, []);

  useEffect(() => {
    let alive = true;
    load().catch((e) => { if (alive) setError(e.message); });
    api.learners().then((rows) => {
      if (!alive) return;
      setLearners(rows || []);
      setLearnerId((cur) => cur || initialLearnerId || rows?.[0]?.id || '');
    }).catch(() => {});
    return () => { alive = false; };
  }, [load, initialLearnerId]);

  useEffect(() => {
    if (initialLearnerId) setLearnerId(initialLearnerId);
  }, [initialLearnerId]);

  const loadAssignments = useCallback(async () => {
    if (!learnerId) { setAssignmentData(null); setAssignmentDraft({}); return; }
    setAssignmentBusy(true);
    try {
      const out = await api.learnerAiTeachers(learnerId);
      setAssignmentData(out);
      setAssignmentDraft(Object.fromEntries((out.subjects || []).map((item) => [
        item.subject, (item.teachers || []).map((teacher) => teacher.id),
      ])));
    } catch (e) {
      toast(e.message);
    } finally {
      setAssignmentBusy(false);
    }
  }, [learnerId, toast]);

  useEffect(() => { loadAssignments(); }, [loadAssignments]);

  function toggleAssignment(subject, teacherId) {
    setAssignmentDraft((cur) => {
      const selected = new Set(cur[subject] || []);
      if (selected.has(teacherId)) selected.delete(teacherId);
      else selected.add(teacherId);
      return { ...cur, [subject]: [...selected] };
    });
  }

  async function saveAssignments() {
    if (!learnerId || !assignmentData) return;
    const missing = (assignmentData.subjects || []).filter((item) => !(assignmentDraft[item.subject] || []).length);
    if (missing.length) {
      toast(`每个学科至少保留一位老师：${missing.map((item) => item.subject).join('、')}`);
      return;
    }
    setAssignmentBusy(true);
    try {
      await api.saveLearnerAiTeachers(learnerId, assignmentData.subjects.map((item) => ({
        subject: item.subject,
        teacherIds: assignmentDraft[item.subject] || [],
      })));
      await loadAssignments();
      toast('孩子可用的 AI 老师已更新');
    } catch (e) {
      toast(e.message);
    } finally {
      setAssignmentBusy(false);
    }
  }

  async function applyTeacherLearners(teacher, learnerIds) {
    setAssignBusy(true);
    try {
      await api.aiTeacherAssignLearners(teacher.id, learnerIds);
      toast('AI 老师的孩子分配已更新');
      setAssignTarget(null);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setAssignBusy(false);
    }
  }

  const subjects = useMemo(() => [...new Set((teachers || []).map((t) => t.subject).filter(Boolean))], [teachers]);
  const shown = (teachers || []).filter((t) => (!subject || t.subject === subject)
    && (!stageFilter || (t.stage || 'all') === stageFilter));
  const assignmentLearner = learners.find((item) => item.id === learnerId);
  const assignmentStageLabel = assignmentLearner?.grade
    ? stageLabelOfGrade(assignmentLearner.grade)
    : (assignmentData ? stageLabel(assignmentData.stage) : '');
  const teacherById = useMemo(() => new Map((teachers || []).map((item) => [item.id, item])), [teachers]);

  async function clone(row) {
    setBusy(true);
    try {
      await api.cloneAiTeacher(row.id);
      toast('AI 老师已克隆');
      await load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function reset() {
    if (!resetTarget) return;
    setBusy(true);
    try {
      await api.resetAiTeacher(resetTarget.id);
      toast('已恢复内置提示词');
      setResetTarget(null);
      await load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteAiTeacher(deleteTarget.id);
      toast('AI 老师已删除');
      setDeleteTarget(null);
      await load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  const builtinCount = (teachers || []).filter((teacher) => teacher.source === 'builtin').length || 37;

  return (
    <>
      <PageHead
        icon={IconTeacher}
        title="AI 老师"
        desc={embedded
          ? '为当前孩子设置每个学科可用的 AI 老师；导入 Skill、新建老师或查看全部老师，请从右上角「管理」进入。'
          : `${builtinCount} 位内置老师覆盖学前到高中各学段学科，各有独立姓名与专业教研档案：知识领域、学科方法、常见错误和回答自检。系统按孩子年级自动匹配学段，并优先结合家庭已导入的教材页面。`}
      >
        {embedded ? (
          <div className="ai-teacher-manage" ref={manageRef}>
            {onExitManage ? (
              <button type="button" className="btn ghost mini ai-teacher-back" onClick={onExitManage}>
                <IconChevronLeft size={14} />返回老师协作
              </button>
            ) : null}
            <button type="button" className="btn ghost mini" aria-haspopup="menu" aria-expanded={manageOpen}
              onClick={() => setManageOpen((open) => !open)}>
              <IconSettings size={14} />管理<IconChevronDown size={13} />
            </button>
            {manageOpen ? (
              <div className="ai-teacher-manage-menu" role="menu" aria-label="AI 老师管理">
                <button type="button" role="menuitem" onClick={() => {
                  setManageOpen(false);
                  setImportPrefill({ subject: '', stage: stageFilter || 'all' });
                  setImportOpen(true);
                }}>
                  <IconUpload size={15} />导入 Skill
                </button>
                <button type="button" role="menuitem" onClick={() => { setManageOpen(false); setEditTarget({ create: true, stage: 'all' }); }}>
                  <IconPlus size={15} />新建 AI 老师
                </button>
                <button type="button" role="menuitem" onClick={() => { setManageOpen(false); onManageAll?.(); }}>
                  <IconArrowUpRight size={15} />查看所有 AI 老师
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            <button type="button" className="btn ghost mini" onClick={() => {
              setImportPrefill({ subject: '', stage: stageFilter || 'all' });
              setImportOpen(true);
            }}>
              <IconUpload size={14} />导入 Skill
            </button>
            <button type="button" className="btn pri mini" onClick={() => setEditTarget({ create: true, stage: stageFilter || 'all' })}>
              <IconPlus size={14} />新建 AI 老师
            </button>
          </>
        )}
      </PageHead>

      {embedded ? (
      <div className="card" style={{ marginTop: 0 }}>
        <div className="card-head">
          <div>
            <h3>当前孩子的 AI 老师</h3>
            <p className="muted" style={{ margin: '2px 0 0' }}>每个学科至少保留 1 位，可多选；孩子提问时只会在已授权老师中匹配。</p>
          </div>
          {assignmentData ? <span className="pill pen">{assignmentStageLabel}</span> : null}
        </div>
        <div className="teacher-toolbar" style={{ marginBottom: 8 }}>
          <button type="button" className="btn ghost mini" onClick={loadAssignments} disabled={assignmentBusy || !learnerId}>刷新</button>
          <button type="button" className="btn pri mini" onClick={saveAssignments} disabled={assignmentBusy || !assignmentData}>保存授权</button>
        </div>
        {assignmentBusy && !assignmentData ? <Loading text="正在读取孩子授权…" /> : null}
        {assignmentData ? (
          <div className="grid2">
            {(assignmentData.subjects || []).map((item) => (
              <div key={item.subject} className="card" style={{ margin: 0, boxShadow: 'none' }}>
                <div className="row" style={{ paddingTop: 0 }}>
                  <b className="grow">{item.subject}</b>
                  <span className={`pill ${item.satisfied ? 'ok' : 'mark'}`}>{(assignmentDraft[item.subject] || []).length} 位</span>
                </div>
                {!item.available.length ? (
                  <>
                    <p className="muted">这个学科还没有启用的 AI 老师，可以直接新建或导入一位。</p>
                    <div className="ai-teacher-empty-actions">
                      <button type="button" className="btn pri mini"
                        onClick={() => setEditTarget({
                          create: true,
                          stage: assignmentData.stage || 'all',
                          subject: item.subject,
                        })}>
                        <IconPlus size={13} />新建老师
                      </button>
                      <button type="button" className="btn ghost mini"
                        onClick={() => {
                          setImportPrefill({ subject: item.subject, stage: assignmentData.stage || 'all' });
                          setImportOpen(true);
                        }}>
                        <IconUpload size={13} />导入 Skill
                      </button>
                    </div>
                  </>
                ) : null}
                {item.available.map((teacher) => (
                  <div className="ai-teacher-pick-row" key={teacher.id}>
                    <AIAvatar name={teacher.name} subject={teacher.subject} stage={teacher.stage}
                      avatar={teacherById.get(teacher.id)?.avatar} size="xs" />
                    <Checkbox
                      className="ai-teacher-pick"
                      checked={(assignmentDraft[item.subject] || []).includes(teacher.id)}
                      onChange={() => toggleAssignment(item.subject, teacher.id)}
                      ariaLabel={`授权 ${teacher.name}`}
                    >
                      <span className="grow">
                        <b style={{ fontSize: '.82rem' }}>{teacher.name}</b>
                        <span className="muted" style={{ display: 'block', fontSize: '.7rem' }}>
                          {stageLabel(teacher.stage)}
                          {teacher.stageMatch ? ' · 当前学段' : teacher.allStages ? ' · 全学段' : ' · 跨学段'}
                        </span>
                      </span>
                    </Checkbox>
                    <button type="button" className="btn ghost mini ai-teacher-view"
                      onClick={() => setExpertiseTarget(teacherById.get(teacher.id) || teacher)}>
                      <IconBookOpen size={13} />查看
                    </button>
                  </div>
                ))}
                {!(assignmentDraft[item.subject] || []).length ? <p className="hint">至少勾选一位老师后才能保存。</p> : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      ) : null}

      {!embedded ? (
        <>
          <div className="ai-stage-filter">
            <span className="qa-filter-label">学段</span>
            <div className="chips">
              <button className={!stageFilter ? 'on' : ''} onClick={() => setStageFilter('')}>全部学段</button>
              {AI_TEACHER_STAGES.map((item) => (
                <button key={item.key} className={stageFilter === item.key ? 'on' : ''}
                  onClick={() => setStageFilter(item.key)}>{item.label}</button>
              ))}
            </div>
          </div>
          <div className="ai-stage-filter">
            <span className="qa-filter-label">学科</span>
            <div className="chips">
              <button className={!subject ? 'on' : ''} onClick={() => setSubject('')}>全部学科</button>
              {subjects.map((s) => <button key={s} className={subject === s ? 'on' : ''} onClick={() => setSubject(s)}>{s}</button>)}
            </div>
            <span className="muted">{shown.length} / {(teachers || []).length} 个教师 Skill</span>
          </div>

          {error ? <ErrBox error={error} onRetry={load} /> : null}
          {teachers === null && !error ? <Loading text="正在读取 AI 老师…" /> : null}

          {teachers && !shown.length ? (
            <div className="card empty-state">
              <span className="empty-icon"><IconTeacher size={22} /></span>
              <b>还没有 AI 老师</b>
              <p className="muted">可以新建一个，或从 URL / SKILL.md / ZIP 导入。</p>
            </div>
          ) : null}

          <div className="ai-teacher-grid">
            {shown.map((t) => (
              <article className={`card ai-teacher-card${t.enabled ? '' : ' disabled'}`} key={t.id}>
                <div className="ai-teacher-head">
                  <AIAvatar name={t.name} subject={t.subject} stage={t.stage} avatar={t.avatar} />
                  <div className="grow">
                    <div className="ai-teacher-title">
                      <b>{t.name}</b>
                      <span className="pill pen">{t.subject || '其他'}</span>
                      <span className="pill">{stageLabel(t.stage)}</span>
                      <span className={`pill ${t.source === 'builtin' ? '' : 'ok'}`}>{SOURCE_LABEL[t.source] || t.source}</span>
                      {!t.enabled ? <span className="pill warn">已禁用</span> : null}
                    </div>
                    <p className="ai-teacher-profession">{t.profession || 'AI 辅导教师'}</p>
                  </div>
                </div>
                <p className="ai-teacher-desc">{t.description || '还没有填写说明。'}</p>
                {t.expertise?.domains?.length || t.expertise?.methods?.length ? (
                  <div className="ai-teacher-specialty">
                    {t.expertise.domains?.length ? <div><b>覆盖</b><span>{t.expertise.domains.slice(0, 3).join('、')}</span></div> : null}
                    {t.expertise.methods?.length ? <div><b>方法</b><span>{t.expertise.methods.slice(0, 3).join('、')}</span></div> : null}
                    {t.expertise.errorPatterns?.length ? <div><b>易错</b><span>{t.expertise.errorPatterns.slice(0, 2).join('、')}</span></div> : null}
                  </div>
                ) : (
                  <div className="ai-teacher-prompt-preview">{t.systemPrompt.slice(0, 180)}{t.systemPrompt.length > 180 ? '…' : ''}</div>
                )}
                <div className="ai-teacher-assigned-row">
                  <span className="ai-teacher-assigned-label">已分配孩子</span>
                  <span className="ai-teacher-assigned-list">
                    {t.assignedLearners?.length ? (
                      <>
                        {t.assignedLearners.slice(0, 5).map((learner) => (
                          <AssignedLearnerChip learner={learner} key={learner.id} />
                        ))}
                        {t.assignedLearners.length > 5 ? <span className="muted">+{t.assignedLearners.length - 5}</span> : null}
                      </>
                    ) : <span className="muted" style={{ fontSize: '.68rem' }}>还没有分配</span>}
                  </span>
                  <button type="button" className="btn ghost mini" onClick={() => setAssignTarget(t)} disabled={assignBusy}>
                    管理分配
                  </button>
                </div>
                <div className="ai-teacher-actions">
                  <button type="button" className="btn ghost mini" onClick={() => setExpertiseTarget(t)}><IconBookOpen size={13} />专业档案</button>
                  <button type="button" className="btn ghost mini" onClick={() => setEditTarget(t)}><IconPencil size={13} />编辑</button>
                  <button type="button" className="btn ghost mini" disabled={busy} onClick={() => clone(t)}><IconCopy size={13} />克隆</button>
                  {t.source === 'builtin' ? (
                    <button type="button" className="btn ghost mini" onClick={() => setResetTarget(t)}><IconRefresh size={13} />重置</button>
                  ) : (
                    <button type="button" className="btn ghost danger mini" onClick={() => setDeleteTarget(t)}><IconTrash size={13} />删除</button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      ) : null}

      {expertiseTarget ? (
        <TeacherExpertiseModal teacher={expertiseTarget} onClose={() => setExpertiseTarget(null)} />
      ) : null}

      {editTarget ? (
        <TeacherEditModal target={editTarget.create ? null : editTarget}
          defaultStage={editTarget.create ? (editTarget.stage || 'all') : ''}
          defaultSubject={editTarget.create ? (editTarget.subject || '') : ''}
          onClose={() => setEditTarget(null)}
          onDone={() => { setEditTarget(null); load(); loadAssignments(); }} />
      ) : null}

      {importOpen ? (
        <TeacherImportModal
          defaultStage={importPrefill.stage || stageFilter || 'all'}
          defaultSubject={importPrefill.subject}
          onClose={() => { setImportOpen(false); setImportPrefill({ subject: '', stage: '' }); }}
          onDone={() => {
            setImportOpen(false);
            setImportPrefill({ subject: '', stage: '' });
            load();
            loadAssignments();
          }} />
      ) : null}

      {resetTarget ? (
        <ConfirmDialog title="重置 AI 老师"
          message={`把「${resetTarget.name}」恢复为系统内置的名称和提示词？你当前的自定义修改会丢失。`}
          confirmText="恢复内置" danger busy={busy}
          onCancel={() => setResetTarget(null)} onConfirm={reset} />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog title="删除 AI 老师"
          message={`删除「${deleteTarget.name}」？已使用它布置的作业不会删除，但之后无法再选择这个老师。`}
          confirmText="删除" danger busy={busy}
          onCancel={() => setDeleteTarget(null)} onConfirm={remove} />
      ) : null}

      {assignTarget ? (
        <LearnerAssignModal
          title={`分配「${assignTarget.name}」`}
          learners={learners}
          selectedIds={(assignTarget.assignedLearners || []).map((item) => item.id)}
          note={`这个老师教「${assignTarget.subject}」。取消某孩子最后一位同科老师时会被拒绝。`}
          busy={assignBusy}
          onClose={() => { if (!assignBusy) setAssignTarget(null); }}
          onSave={(learnerIds) => applyTeacherLearners(assignTarget, learnerIds)}
        />
      ) : null}
    </>
  );
}

export function TeacherExpertiseModal({ teacher, onClose, onEdit, onChat = null }) {
  const expertise = teacher.expertise || {};
  const groups = [
    ['覆盖知识领域', expertise.domains],
    ['学科教研方法', expertise.methods],
    ['常见错误与诊断', expertise.errorPatterns],
    ['回答前自检', expertise.qualityChecks],
  ];
  return (
    <Modal title={`${teacher.name} · 专业档案`} onClose={onClose} wide
      footer={<div className="modal-actions">{onChat ? <button type="button" className="btn pri mini" onClick={() => onChat(teacher)}><IconMessages size={13} />与{teacher.name}对话</button> : null}{onEdit ? <button type="button" className="btn ghost mini" onClick={onEdit}><IconPencil size={13} />编辑</button> : null}<button type="button" className={`btn ${onChat ? 'ghost' : 'pri'} mini`} onClick={onClose}>关闭</button></div>}>
      <div className="expertise-head">
        <AIAvatar name={teacher.name} subject={teacher.subject} stage={teacher.stage} avatar={teacher.avatar} />
        <div className="grow">
          <div className="pill-row">
            <span className="pill pen">{teacher.subject}</span>
            <span className="pill">{stageLabel(teacher.stage)}</span>
            <span className={`pill ${teacher.source === 'builtin' ? '' : 'ok'}`}>{SOURCE_LABEL[teacher.source] || teacher.source}</span>
          </div>
          <p>{teacher.description || teacher.profession || 'AI 辅导教师'}</p>
        </div>
      </div>
      {groups.some(([, list]) => Array.isArray(list) && list.length) ? (
        <div className="expertise-groups">
          {groups.map(([title, list]) => (Array.isArray(list) && list.length ? (
            <section className="expertise-group" key={title}>
              <h4>{title}</h4>
              <ul>{list.map((item, i) => <li key={i}>{item}</li>)}</ul>
            </section>
          ) : null))}
        </div>
      ) : (
        <p className="muted">这是一位自定义或导入的老师，没有内置结构化教研档案；实际辅导以编辑器中保存的提示词为准。</p>
      )}
      {expertise.standards ? (
        <div className="expertise-standard"><b>教研依据</b><span>{expertise.standards}</span></div>
      ) : null}
      <div className="privacy-note">
        <b>专业边界</b>
        <span>AI 会优先依据本家庭已导入的教材页面和以上教研档案作答；超出学科范围或教材未覆盖时，应明确说明不确定，不编造页码、出处或结论。</span>
      </div>
      <details className="expertise-prompt">
        <summary>查看系统提示词</summary>
        <pre>{teacher.systemPrompt}</pre>
      </details>
    </Modal>
  );
}

export function TeacherEditModal({ target, defaultStage = 'all', defaultSubject = '', onClose, onDone }) {
  const toast = useToast();
  const [subject, setSubject] = useState(target?.subject || defaultSubject || '数学');
  const [stage, setStage] = useState(target?.stage || defaultStage || 'all');
  const [name, setName] = useState(target?.name || '');
  const [profession, setProfession] = useState(target?.profession || '');
  const [description, setDescription] = useState(target?.description || '');
  const [prompt, setPrompt] = useState(target?.systemPrompt || '');
  const [avatar, setAvatar] = useState(target?.avatar || '');
  const [cropOpen, setCropOpen] = useState(false);
  const [enabled, setEnabled] = useState(target ? target.enabled : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!name.trim() || !prompt.trim()) { setError('名称和提示词不能为空'); return; }
    setBusy(true); setError('');
    try {
      const body = {
        subject, stage, name: name.trim(), profession: profession.trim(), description: description.trim(),
        systemPrompt: prompt, enabled, avatar,
      };
      if (target) await api.patchAiTeacher(target.id, body);
      else await api.createAiTeacher(body);
      toast(target ? 'AI 老师已更新' : 'AI 老师已创建');
      onDone();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={target ? `编辑 · ${target.name}` : '新建 AI 老师'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
      </div>}>
      <div className="ai-avatar-edit">
        <AIAvatar name={name || 'AI 老师'} subject={subject} stage={stage} avatar={avatar} />
        <div className="grow">
          <div className="row" style={{ padding: 0, gap: 6 }}>
            <button type="button" className="btn ghost mini" onClick={() => setCropOpen(true)}>
              <IconUpload size={13} />{avatar ? '更换头像' : '上传头像'}
            </button>
            {avatar ? (
              <button type="button" className="btn ghost danger mini" onClick={() => setAvatar('')}>
                <IconTrash size={13} />恢复默认图标
              </button>
            ) : null}
          </div>
          <p className="hint" style={{ margin: '5px 0 0' }}>不上传时使用学科默认图标；上传图会裁剪为方形头像。</p>
        </div>
      </div>
      <div className="form-grid two">
        <label className="f"><span>学科</span>
          <Select value={subject} onChange={setSubject} ariaLabel="学科" disabled={target?.source === 'builtin'}
            options={SUBJECTS.map((s) => ({ value: s, label: s }))} />
        </label>
        <label className="f"><span>适用学段</span>
          <Select value={stage} onChange={setStage} ariaLabel="适用学段" disabled={target?.source === 'builtin'}
            options={AI_TEACHER_STAGES.map((item) => ({ value: item.key, label: `${item.label} · ${item.grades}` }))} />
        </label>
        <label className="f"><span>名称</span>
          <input className="i" value={name} maxLength={80} placeholder="例如：方圆老师" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="f"><span>身份/风格</span>
          <input className="i" value={profession} maxLength={60} placeholder="例如：小学数学思维教练" onChange={(e) => setProfession(e.target.value)} />
        </label>
        <label className="f"><span>状态</span>
          <Select value={enabled ? 'on' : 'off'} onChange={(v) => setEnabled(v === 'on')} ariaLabel="AI 老师状态"
            options={[{ value: 'on', label: '启用' }, { value: 'off', label: '禁用' }]} />
        </label>
      </div>
      <label className="f"><span>简介</span>
        <input className="i" value={description} maxLength={300} placeholder="一句话说明这个老师擅长什么"
          onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="f"><span>辅导提示词</span>
        <textarea className="i ai-teacher-prompt" rows={16} value={prompt} maxLength={30000}
          placeholder="写清这个老师的身份、辅导方法、语气和边界。辅导作业时会作为系统提示词。"
          onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <p className="hint">内置老师的学科与学段由专业档案固定；需要跨学科改造请先克隆。辅导时会优先选择与孩子年级匹配的学段；「全学段」作为没有专属老师时的通用后备。提示词会与孩子的「AI 辅导偏好」、近期学习进度、作业完成情况一起提供给模型。</p>
      {error ? <div className="err" role="alert">{error}</div> : null}
      {cropOpen ? (
        <AvatarCrop
          onClose={() => setCropOpen(false)}
          onCropped={(value) => { setAvatar(value); setCropOpen(false); }}
        />
      ) : null}
    </Modal>
  );
}

function TeacherImportModal({ defaultStage = 'all', defaultSubject = '', onClose, onDone }) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [file, setFile] = useState(null);
  const [subject, setSubject] = useState(defaultSubject || '其他');
  const [stage, setStage] = useState(defaultStage);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    if (!url.trim() && !file) { setError('请上传 Skill 文件或填写下载地址'); return; }
    setBusy(true); setError('');
    try {
      if (file) {
        const form = new FormData();
        form.append('file', file);
        form.append('subject', subject);
        form.append('stage', stage);
        if (name.trim()) form.append('name', name.trim());
        await api.importAiTeacher(form);
      } else {
        await api.importAiTeacherUrl({ url: url.trim(), subject, stage, name: name.trim() });
      }
      toast('Skill 已导入');
      onDone();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="导入 AI 老师 Skill" onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>{busy ? '导入中…' : '导入'}</button>
      </div>}>
      <p className="hint">支持直接上传 SKILL.md、Markdown 或包含 SKILL.md 的 ZIP，也可以填写 Skill 文件的直接下载地址。导入后会作为自定义 AI 老师，可继续编辑。</p>
      <label className="f"><span>Skill 文件</span>
        <input className="i" type="file" accept=".md,.markdown,.txt,.zip,application/zip"
          onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </label>
      <label className="f"><span>或下载地址</span>
        <input className="i" value={url} maxLength={2000} placeholder="https://.../SKILL.md 或 .zip"
          onChange={(e) => setUrl(e.target.value)} />
      </label>
      <div className="form-grid two">
        <label className="f"><span>学科</span>
          <Select value={subject} onChange={setSubject} ariaLabel="学科"
            options={SUBJECTS.map((s) => ({ value: s, label: s }))} />
        </label>
        <label className="f"><span>适用学段</span>
          <Select value={stage} onChange={setStage} ariaLabel="适用学段"
            options={AI_TEACHER_STAGES.map((item) => ({ value: item.key, label: `${item.label} · ${item.grades}` }))} />
        </label>
        <label className="f"><span>覆盖名称（可选）</span>
          <input className="i" value={name} maxLength={80} placeholder="留空读取 Skill 名称"
            onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      {error ? <div className="err" role="alert">{error}</div> : null}
    </Modal>
  );
}
