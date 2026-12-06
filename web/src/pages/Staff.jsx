import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  ConfirmDialog, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import { IconCheckCircle, IconPlus, IconTeacher, IconTrash, IconUsers } from '../icons.jsx';

const ROLE_LABEL = { teacher: '教师', researcher: '教研员', auditor: '督导' };
const ROLE_OPTIONS = [
  { value: 'teacher', label: '教师' },
  { value: 'researcher', label: '教研员' },
  { value: 'auditor', label: '督导 / 观察员' },
];
const ASSIGN_ROLE_OPTIONS = [
  { value: 'subject', label: '学科教师' },
  { value: 'homeroom', label: '班主任' },
];
const SUBJECTS = ['语文', '数学', '英语', '科学', '道德与法治', '思想政治', '历史', '地理', '物理', '化学', '生物', '心理健康教育', '健康', '语言', '社会', '科学探究', '艺术'];

export default function Staff() {
  const toast = useToast();
  const [staff, setStaff] = useState([]);
  const [groups, setGroups] = useState([]);
  const [schools, setSchools] = useState([]);
  const [terms, setTerms] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [schoolFilter, setSchoolFilter] = useUiState('staff:school', '');
  const [selectedId, setSelectedId] = useUiState('staff:selected', '');
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: '', name: '', password: '', role: 'teacher', schoolId: '', schoolIds: [] });
  const [edit, setEdit] = useState({ name: '', role: 'teacher', disabled: false, password: '', schoolIds: [] });
  const [assign, setAssign] = useState({ groupId: '', role: 'subject', subject: '语文' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [staffOut, groupsOut, info, assignmentOut] = await Promise.all([
        api.staff(), api.learnerGroups(), api.school(), api.assignments(),
      ]);
      setStaff(staffOut.staff || []);
      setGroups(groupsOut.groups || []);
      setSchools(info.schools || []);
      setTerms(info.terms || []);
      setAssignments(assignmentOut.assignments || []);
      const first = (staffOut.staff || [])[0];
      setSelectedId((cur) => (cur && staffOut.staff.some((s) => s.id === cur) ? cur : (first?.id || '')));
    } catch (e) {
      toast(e.message);
    } finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (schoolFilter && schools.length && !schools.some((s) => s.id === schoolFilter)) {
      setSchoolFilter('');
    }
  }, [schoolFilter, schools, setSchoolFilter]);

  const visibleStaff = schoolFilter ? staff.filter((s) => s.schoolId === schoolFilter) : staff;
  const selected = staff.find((s) => s.id === selectedId);
  const selectedSchool = schools.find((s) => s.id === selected?.schoolId) || null;
  const selectedTerm = terms.find((t) => t.schoolId === selected?.schoolId && t.isCurrent) || null;
  const teacherGroupsForSchool = groups.filter((g) => !selected?.schoolId || g.schoolId === selected?.schoolId);

  useEffect(() => {
    if (!selected) return;
    setEdit({
      name: selected.name, role: selected.role, disabled: selected.disabled, password: '',
      schoolIds: selected.schoolIds || [],
    });
  }, [selectedId, selected?.name, selected?.role, selected?.disabled, selected?.schoolIds]);

  async function createStaff() {
    if (!form.username.trim() || !form.name.trim() || form.password.length < 6) {
      toast('请填写账号、姓名和至少 6 位密码');
      return;
    }
    if (!form.schoolId) { toast('请选择所属学校'); return; }
    setBusy(true);
    try {
      const out = await api.createStaff(form);
      toast('教师账号已创建');
      setAddOpen(false);
      setForm({ username: '', name: '', password: '', role: 'teacher', schoolId: '', schoolIds: [] });
      await load();
      setSelectedId(out.id);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function saveStaff() {
    if (!selected) return;
    setBusy(true);
    try {
      await api.patchStaff(selected.id, {
        name: edit.name, role: edit.role, disabled: edit.disabled,
        ...(['researcher', 'auditor'].includes(edit.role) ? { schoolIds: edit.schoolIds } : {}),
        ...(edit.password ? { password: edit.password } : {}),
      });
      toast('教师信息已更新');
      setEditOpen(false);
      await load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeStaff() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteStaff(deleteTarget.id);
      toast('教师账号已删除');
      setDeleteTarget(null);
      setSelectedId('');
      await load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function addAssignment() {
    if (!selected || !assign.groupId) { toast('请选择班级'); return; }
    if (assign.role === 'subject' && !assign.subject) { toast('请选择学科'); return; }
    setBusy(true);
    try {
      // 学期由服务端按班级所在学校的当前学期解析，教师与班级必须同校。
      await api.createAssignment({
        teacherId: selected.id, groupId: assign.groupId, role: assign.role,
        subject: assign.role === 'subject' ? assign.subject : '',
      });
      toast('任课关系已添加');
      const out = await api.assignments();
      setAssignments(out.assignments || []);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeAssignment(id) {
    try {
      await api.deleteAssignment(id);
      toast('任课关系已移除');
      const out = await api.assignments();
      setAssignments(out.assignments || []);
    } catch (e) { toast(e.message); }
  }

  const mine = assignments.filter((a) => a.teacherId === selectedId);

  if (loading) return <Loading text="正在读取教师账号…" />;

  return (
    <>
      <PageHead icon={IconTeacher} title="教师" desc="创建教师、教研员与督导账号，并按学期分配班级和学科。教师登录后只看到自己的班级。">
        <button className="btn pri mini" onClick={() => setAddOpen(true)}><IconPlus size={15} />新增教师账号</button>
      </PageHead>

      <div className="learner-workspace">
        <aside className="card learner-rail">
          <div className="learner-rail-head">
            <div><b>教师账号</b><span>{visibleStaff.length} 位</span></div>
          </div>
          {schools.length > 1 ? (
            <div style={{ padding: '0 10px 6px' }}>
              <Select value={schoolFilter} onChange={setSchoolFilter} ariaLabel="按学校过滤"
                options={[{ value: '', label: '全部学校' }, ...schools.map((s) => ({ value: s.id, label: s.name }))]} />
            </div>
          ) : null}
          <div className="learner-list">
            {visibleStaff.map((s) => (
              <button key={s.id} type="button" className={`learner-list-item${s.id === selectedId ? ' on' : ''}`} onClick={() => setSelectedId(s.id)}>
                <span className="avatar lg">{Array.from(s.name)[0] || '师'}</span>
                <span className="learner-list-copy">
                  <b>{s.name}</b>
                  <small>{schools.find((x) => x.id === s.schoolId)?.name || '未设置学校'} · {ROLE_LABEL[s.role] || s.role}{s.disabled ? ' · 已停用' : ''}</small>
                </span>
                {s.disabled ? <span className="pill warn">停用</span> : <IconCheckCircle size={15} />}
              </button>
            ))}
            {!visibleStaff.length ? <p className="muted" style={{ padding: 10 }}>还没有教师账号。</p> : null}
          </div>
        </aside>

        <div className="learner-main">
          {selected ? (
            <>
              <section className="card learner-main-head">
                <span className="avatar xl">{Array.from(selected.name)[0] || '师'}</span>
                <div className="grow learner-main-copy">
                  <div className="learner-main-title">
                    <h3>{selected.name}</h3>
                    <span className={`pill ${selected.disabled ? 'warn' : 'ok'}`}>{selected.disabled ? '已停用' : '使用中'}</span>
                  </div>
                  <p>{selectedSchool?.name || '未设置学校'} · {ROLE_LABEL[selected.role] || selected.role} · @{selected.username}</p>
                  <div className="action-row" style={{ marginTop: 8 }}>
                    <button className="btn ghost mini" onClick={() => setEditOpen(true)}>编辑账号</button>
                    <button className="btn ghost danger mini" onClick={() => setDeleteTarget(selected)}><IconTrash size={13} />删除</button>
                  </div>
                </div>
              </section>

              <section className="card">
                <div className="card-head">
                  <h3>任课安排</h3>
                  <span className="muted">{selectedSchool?.name || ''}{selectedTerm?.name ? ` · ${selectedTerm.name}` : ''} · {mine.length} 条</span>
                </div>
                {selected.role !== 'teacher' ? (
                  <p className="muted">教研员与督导不参与任课，只在被授权的学校查看聚合数据。</p>
                ) : (
                <>
                <div className="table-wrap">
                  <table className="tb">
                    <thead><tr><th>班级</th><th>角色</th><th>学科</th><th /></tr></thead>
                    <tbody>
                      {mine.map((a) => (
                        <tr key={a.id}>
                          <td><b>{a.groupName}</b><br /><span className="muted">{a.groupGrade || '未设置年级'}</span></td>
                          <td>{a.role === 'homeroom' ? '班主任' : '学科教师'}</td>
                          <td>{a.subject || '班级管理'}</td>
                          <td><button className="btn ghost danger mini" onClick={() => removeAssignment(a.id)}>移除</button></td>
                        </tr>
                      ))}
                      {!mine.length ? <tr><td colSpan={4} className="muted">还没有任课安排。</td></tr> : null}
                    </tbody>
                  </table>
                </div>
                <div className="staff-assign-form">
                  <Select value={assign.groupId} onChange={(v) => setAssign({ ...assign, groupId: v })}
                    options={[{ value: '', label: '选择班级' }, ...teacherGroupsForSchool.map((g) => ({ value: g.id, label: `${g.grade ? `${g.grade} · ` : ''}${g.name}` }))]} ariaLabel="班级" />
                  <Select value={assign.role} onChange={(v) => setAssign({ ...assign, role: v })} options={ASSIGN_ROLE_OPTIONS} ariaLabel="任课角色" />
                  {assign.role === 'subject' ? (
                    <Select value={assign.subject} onChange={(v) => setAssign({ ...assign, subject: v })} options={SUBJECTS.map((s) => ({ value: s, label: s }))} ariaLabel="学科" />
                  ) : null}
                  <button className="btn pri mini" onClick={addAssignment} disabled={busy}><IconPlus size={14} />添加任课</button>
                </div>
                </>
                )}
              </section>
            </>
          ) : (
            <div className="card empty-state">
              <span className="empty-icon"><IconUsers size={22} /></span>
              <b>还没有选择教师</b>
              <p className="muted">先在左侧创建或选择一位教师。</p>
            </div>
          )}
        </div>
      </div>

      {addOpen ? (
        <Modal title="新增教师账号" onClose={() => setAddOpen(false)}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setAddOpen(false)}>取消</button><button className="btn pri mini" onClick={createStaff} disabled={busy}>{busy ? '创建中…' : '创建账号'}</button></div>}>
          <label className="f"><span>所属学校</span>
            <Select value={form.schoolId} onChange={(v) => setForm({ ...form, schoolId: v })} ariaLabel="教师所属学校"
              options={[{ value: '', label: '选择学校' }, ...schools.map((s) => ({ value: s.id, label: s.name }))]} />
          </label>
          <label className="f"><span>姓名</span><input className="i" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="教师姓名" maxLength={40} /></label>
          <label className="f"><span>登录账号</span><input className="i" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="字母、数字、点、下划线" maxLength={40} /></label>
          <label className="f"><span>初始密码</span><input className="i" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="至少 6 位" /></label>
          <label className="f"><span>角色</span><Select value={form.role} onChange={(v) => setForm({ ...form, role: v, schoolIds: v === 'teacher' ? [] : (form.schoolIds.length ? form.schoolIds : (form.schoolId ? [form.schoolId] : [])) })} options={ROLE_OPTIONS} ariaLabel="角色" /></label>
          {['researcher', 'auditor'].includes(form.role) ? (
            <div className="f">
              <span>授权学校</span>
              <div className="check-list">
                {schools.map((s) => {
                  const on = form.schoolIds.includes(s.id);
                  return (
                    <button key={s.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                      onClick={() => setForm({ ...form, schoolIds: on ? form.schoolIds.filter((id) => id !== s.id) : [...form.schoolIds, s.id] })}>
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <p className="hint">教师账号用于教师工作台；管理员仍使用家长密码登录。教研员和督导登录后进入区域只读视图，只能看到勾选学校。</p>
        </Modal>
      ) : null}

      {editOpen && selected ? (
        <Modal title="编辑教师账号" onClose={() => setEditOpen(false)}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setEditOpen(false)}>取消</button><button className="btn pri mini" onClick={saveStaff} disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>}>
          <label className="f"><span>所属学校</span>
            <Select value={selected?.schoolId || ''} disabled ariaLabel="教师所属学校"
              options={[{ value: selected?.schoolId || '', label: selectedSchool?.name || '未设置学校' }]} />
          </label>
          <label className="f"><span>姓名</span><input className="i" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label className="f"><span>角色</span><Select value={edit.role} onChange={(v) => setEdit({ ...edit, role: v, schoolIds: v === 'teacher' ? [] : (edit.schoolIds.length ? edit.schoolIds : (selected?.schoolId ? [selected.schoolId] : [])) })} options={ROLE_OPTIONS} ariaLabel="角色" /></label>
          {['researcher', 'auditor'].includes(edit.role) ? (
            <div className="f">
              <span>授权学校</span>
              <div className="check-list">
                {schools.map((s) => {
                  const on = edit.schoolIds.includes(s.id);
                  return (
                    <button key={s.id} type="button" className={`check-chip${on ? ' on' : ''}`}
                      onClick={() => setEdit({ ...edit, schoolIds: on ? edit.schoolIds.filter((id) => id !== s.id) : [...edit.schoolIds, s.id] })}>
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          <label className="f"><span>新密码</span><input className="i" type="password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} placeholder="留空则不修改" /></label>
          <div className="pkg-option" style={{ marginTop: 10 }}>
            <div><b>停用账号</b><span>停用后教师立即退出，任课安排保留。</span></div>
            <button type="button" className={`switch${edit.disabled ? ' on' : ''}`} role="switch" aria-checked={edit.disabled} aria-label="停用教师账号"
              onClick={() => setEdit({ ...edit, disabled: !edit.disabled })}><span /></button>
          </div>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog title="删除教师账号" message={`删除「${deleteTarget.name}」？该教师的任课安排会一并移除，历史评语和教研记录保留。`}
          confirmText="删除" danger busy={busy} onCancel={() => setDeleteTarget(null)} onConfirm={removeStaff} />
      ) : null}
    </>
  );
}
