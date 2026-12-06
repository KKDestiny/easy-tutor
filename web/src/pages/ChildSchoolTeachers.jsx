import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import {
  Checkbox, ConfirmDialog, ErrBox, LearnerGenderMark, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import { subjectsForGrade } from '../subjects.js';
import { isPreschoolGrade } from '../aiStages.js';
import { semesterLabel } from '../semester.js';
import { IconMessages, IconPencil, IconPlus, IconSchool, IconTrash } from '../icons.jsx';
import './schoolTeachers.css';

const CHANNELS = ['微信', '电话', '家长会', '面谈', '其他'];
const PRESCHOOL_HEAD_ROLES = new Set(['主班教师', '班主任']);
const PRESCHOOL_TEACHER_ROLE_OPTIONS = [
  { value: '主班教师', label: '主班教师（班主任）', group: '班级教师' },
  { value: '配班教师', label: '配班教师', group: '班级教师' },
  { value: '保育员', label: '保育员', group: '班级教师' },
  { value: '助教', label: '助教 / 实习教师', group: '班级教师' },
  { value: '园长', label: '园长', group: '园所其他岗位' },
  { value: '副园长', label: '副园长', group: '园所其他岗位' },
  { value: '保教主任', label: '保教主任 / 教研组长', group: '园所其他岗位' },
  { value: '保健医', label: '保健医 / 保健员', group: '园所其他岗位' },
  { value: '其他', label: '其他岗位', group: '园所其他岗位' },
];

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyTeacherForm(subject) {
  return {
    subject: subject || '语文',
    customSubject: '',
    name: '',
    gender: '',
    teachYears: '',
    isHeadTeacher: false,
    traits: '',
    contact: '',
    comment: '',
    advice: '',
  };
}

function teacherForm(teacher, isPreschool = false) {
  const isCustomRole = isPreschool
    && Boolean(teacher.subject)
    && !PRESCHOOL_TEACHER_ROLE_OPTIONS.some((option) => option.value === teacher.subject);
  return {
    subject: isCustomRole ? '其他' : (teacher.subject || ''),
    customSubject: isCustomRole ? teacher.subject : '',
    name: teacher.name || '',
    gender: teacher.gender || '',
    teachYears: teacher.teachYears ? String(teacher.teachYears) : '',
    isHeadTeacher: Boolean(teacher.isHeadTeacher),
    traits: teacher.traits || '',
    contact: teacher.contact || '',
    comment: teacher.comment || '',
    advice: teacher.advice || '',
  };
}

function emptyNoteForm() {
  return { happenedAt: todayLocal(), channel: '微信', content: '' };
}

function noteForm(note) {
  return {
    happenedAt: note?.happenedAt || todayLocal(),
    channel: note?.channel || '微信',
    content: note?.content || '',
  };
}

function NoteRow({ note, onEdit, onDelete }) {
  return (
    <div className="st-note">
      <div className="st-note-meta">
        <span>{note.happenedAt || note.createdAt?.slice(0, 10) || '未填日期'}</span>
        {note.channel ? <span className="pill">{note.channel}</span> : null}
        <span className="st-note-actions">
          <button type="button" className="iconbtn" title="编辑沟通记录" aria-label="编辑沟通记录" onClick={() => onEdit(note)}>
            <IconPencil size={13} />
          </button>
          <button type="button" className="iconbtn" title="删除沟通记录" aria-label="删除沟通记录" onClick={() => onDelete(note)}>
            <IconTrash size={13} />
          </button>
        </span>
      </div>
      <p>{note.content}</p>
    </div>
  );
}

export default function ChildSchoolTeachers({ learner, grade = '', term = '' }) {
  const toast = useToast();
  const targetGrade = grade || learner.grade;
  const targetTerm = term || learner.term || '上';
  const currentSemesterLabel = semesterLabel(targetGrade, targetTerm);
  const isPreschool = isPreschoolGrade(targetGrade);
  const [teachers, setTeachers] = useState([]);
  const [previous, setPrevious] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState(null);
  const [noteEditor, setNoteEditor] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [importAsk, setImportAsk] = useState(false);

  const subjectOptions = useMemo(() => {
    if (isPreschool) return PRESCHOOL_TEACHER_ROLE_OPTIONS;
    const names = subjectsForGrade(targetGrade);
    if (!names.length) return ['语文', '数学', '英语', '科学', '道德与法治'].map((value) => ({ value, label: value }));
    return names.map((value) => ({ value, label: value }));
  }, [isPreschool, targetGrade]);

  const defaultSubject = isPreschool ? '主班教师' : (subjectOptions[0]?.value || '语文');

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const out = await api.learnerSchoolTeachers(learner.id, { grade: targetGrade, term: targetTerm });
      setTeachers(out?.items || []);
      setPrevious(out?.previous || null);
    } catch (e) {
      if (silent) toast(e.message);
      else setError(e.message || '科任老师读取失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [learner.id, targetGrade, targetTerm, toast]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    setEditor(null);
    setNoteEditor(null);
    setConfirm(null);
    setImportAsk(false);
  }, [targetGrade, targetTerm]);

  function patchForm(patch) {
    setEditor((cur) => (cur ? { ...cur, form: { ...cur.form, ...patch } } : cur));
  }

  function patchNoteForm(patch) {
    setNoteEditor((cur) => (cur ? { ...cur, form: { ...cur.form, ...patch } } : cur));
  }

  function openCreateTeacher() {
    setEditor({ mode: 'create', form: emptyTeacherForm(defaultSubject) });
  }

  function openEditTeacher(teacher) {
    setEditor({ mode: 'edit', id: teacher.id, form: teacherForm(teacher, isPreschool) });
  }

  function openAddNote(teacher) {
    setNoteEditor({ teacher, note: null, form: emptyNoteForm() });
  }

  function openEditNote(teacher, note) {
    setNoteEditor({ teacher, note, form: noteForm(note) });
  }

  async function saveTeacher() {
    if (!editor) return;
    const form = editor.form;
    const customRole = isPreschool && form.subject === '其他';
    const subject = customRole ? form.customSubject.trim() : form.subject.trim();
    if (!subject) {
      toast(customRole ? '请填写具体岗位名称' : '请选择学科');
      return;
    }
    const payload = {
      grade: targetGrade,
      term: targetTerm,
      subject,
      name: form.name.trim(),
      gender: form.gender,
      teachYears: Number(form.teachYears) || 0,
      isHeadTeacher: isPreschool ? PRESCHOOL_HEAD_ROLES.has(subject) : Boolean(form.isHeadTeacher),
      traits: form.traits.trim(),
      contact: form.contact.trim(),
      comment: form.comment.trim(),
      advice: form.advice.trim(),
    };
    if (!payload.name) { toast('请填写老师姓名'); return; }
    setBusy(true);
    try {
      if (editor.mode === 'create') await api.createSchoolTeacher(learner.id, payload);
      else await api.updateSchoolTeacher(editor.id, payload);
      await load({ silent: true });
      setEditor(null);
      toast(editor.mode === 'create' ? '已添加科任老师' : '已保存老师信息');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function saveNote() {
    if (!noteEditor) return;
    const content = noteEditor.form.content.trim();
    if (!content) { toast('请填写沟通内容'); return; }
    const payload = {
      happenedAt: noteEditor.form.happenedAt,
      channel: noteEditor.form.channel,
      content,
    };
    setBusy(true);
    try {
      if (noteEditor.note) await api.updateSchoolTeacherNote(noteEditor.note.id, payload);
      else await api.createSchoolTeacherNote(noteEditor.teacher.id, payload);
      await load({ silent: true });
      setNoteEditor(null);
      toast(noteEditor.note ? '沟通记录已保存' : '已添加沟通记录');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeTarget() {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.type === 'teacher') {
        await api.deleteSchoolTeacher(confirm.teacher.id);
        toast('已删除老师及其沟通记录');
      } else {
        await api.deleteSchoolTeacherNote(confirm.note.id);
        toast('已删除沟通记录');
      }
      await load({ silent: true });
      setConfirm(null);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function importPrevious() {
    if (!previous) return;
    setBusy(true);
    try {
      const out = await api.importSchoolTeachers(learner.id, { grade: targetGrade, term: targetTerm });
      await load({ silent: true });
      setImportAsk(false);
      toast(`已导入 ${out.imported} 位老师（不含沟通记录）`);
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  const editorSubjectOptions = useMemo(() => {
    if (isPreschool) return subjectOptions;
    const current = editor?.form?.subject;
    if (!current || subjectOptions.some((item) => item.value === current)) return subjectOptions;
    return [...subjectOptions, { value: current, label: current }];
  }, [isPreschool, editor?.form?.subject, subjectOptions]);

  return (
    <>
      <PageHead icon={IconSchool} title={isPreschool ? '班级老师' : '科任老师'} desc={isPreschool
        ? '按学期记录幼儿园的主班教师、配班教师、保育员及园所其他岗位，以及评语建议和家校沟通。'
        : '按学期记录学校里的真实任课老师、评语建议和家校沟通；与 AI 老师分开管理。'}>
        <span className="pill">{currentSemesterLabel}</span>
        <button className="btn pri mini" type="button" onClick={openCreateTeacher}>
          <IconPlus size={14} />添加老师
        </button>
      </PageHead>

      {loading ? <Loading text="正在读取科任老师…" /> : null}
      {!loading && error ? <ErrBox error={error} onRetry={() => load()} /> : null}
      {!loading && !error && !teachers.length ? (
        <div className="card st-empty">
          <span className="empty-icon"><IconSchool size={22} /></span>
          <b>{currentSemesterLabel}还没有{isPreschool ? '班级老师' : '科任老师'}</b>
          <p className="muted">
            {isPreschool
              ? '幼儿园班级通常按「两教一保」配置：主班教师（班主任）、配班教师、保育员；园所其他岗位也可录入。'
              : '先录入孩子在这个学期的真实任课老师，之后可以持续补充评语、建议和每次沟通记录。'}
          </p>
          {previous?.count ? (
            <p className="hint" style={{ margin: 0 }}>
              {semesterLabel(previous.grade, previous.term)}有 {previous.count} 位老师，可以导入基本资料；评语、建议和沟通记录不会一起导入。
            </p>
          ) : null}
          <div className="st-empty-actions">
            {previous?.count ? (
              <button className="btn ghost mini" type="button" onClick={() => setImportAsk(true)}>
                从{semesterLabel(previous.grade, previous.term)}导入
              </button>
            ) : null}
            <button className="btn pri mini" type="button" onClick={openCreateTeacher}>
              <IconPlus size={14} />添加第一位老师
            </button>
          </div>
        </div>
      ) : null}
      {!loading && !error && teachers.length ? (
        <div className="st-list">
          {teachers.map((teacher) => {
            const latest = teacher.notes?.[0] || null;
            const earlier = (teacher.notes || []).slice(1);
            return (
              <article className="card st-card" key={teacher.id}>
                <header className="st-head">
                  <span className="st-subject">{teacher.subject}</span>
                  <div className="st-name">
                    <b>{teacher.name}</b>
                    <LearnerGenderMark gender={teacher.gender} />
                    {teacher.teachYears ? <span className="st-years">任教 {teacher.teachYears} 年</span> : null}
                    {teacher.isHeadTeacher && !isPreschool ? <span className="pill ok st-homeroom">班主任</span> : null}
                  </div>
                  <div className="st-actions">
                    <button type="button" className="iconbtn" title="编辑老师" aria-label="编辑老师" onClick={() => openEditTeacher(teacher)}>
                      <IconPencil size={15} />
                    </button>
                    <button type="button" className="iconbtn" title="删除老师" aria-label="删除老师" onClick={() => setConfirm({ type: 'teacher', teacher })}>
                      <IconTrash size={15} />
                    </button>
                  </div>
                </header>

                {teacher.traits ? <p className="st-traits">{teacher.traits}</p> : null}

                <div className="st-fields">
                  <div className="st-field">
                    <span>对孩子的评语</span>
                    <p>{teacher.comment || '暂无'}</p>
                  </div>
                  <div className="st-field">
                    <span>建议</span>
                    <p>{teacher.advice || '暂无'}</p>
                  </div>
                </div>

                {teacher.contact ? (
                  <div className="st-contact">
                    <IconMessages size={13} />
                    <span>{teacher.contact}</span>
                  </div>
                ) : null}

                <section className="st-notes">
                  <div className="st-notes-head">
                    <div>
                      <b>家校沟通</b>
                      <span className="muted">{teacher.notes?.length || 0} 条</span>
                    </div>
                    <button className="btn ghost mini" type="button" onClick={() => openAddNote(teacher)}>
                      <IconPlus size={12} />添加记录
                    </button>
                  </div>
                  {latest ? (
                    <NoteRow note={latest} onEdit={(note) => openEditNote(teacher, note)}
                      onDelete={(note) => setConfirm({ type: 'note', teacher, note })} />
                  ) : (
                    <p className="muted st-empty-note">还没有沟通记录。</p>
                  )}
                  {earlier.length ? (
                    <details className="st-note-more">
                      <summary>查看更早的 {earlier.length} 条</summary>
                      <div className="st-note-list">
                        {earlier.map((note) => (
                          <NoteRow key={note.id} note={note}
                            onEdit={(item) => openEditNote(teacher, item)}
                            onDelete={(item) => setConfirm({ type: 'note', teacher, note: item })} />
                        ))}
                      </div>
                    </details>
                  ) : null}
                </section>
              </article>
            );
          })}
        </div>
      ) : null}

      {editor ? (
        <Modal
          title={`${editor.mode === 'create' ? '添加' : '编辑'}科任老师 · ${learner.name} · ${currentSemesterLabel}`}
          onClose={() => { if (!busy) setEditor(null); }}
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" type="button" onClick={() => setEditor(null)} disabled={busy}>取消</button>
              <button className="btn pri mini" type="button" onClick={saveTeacher} disabled={busy}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          )}
        >
          <div className="st-form">
            <p className="hint" style={{ marginTop: 0 }}>
              当前孩子：{learner.name} · 当前学期：{currentSemesterLabel}
              {isPreschool ? '，岗位按幼儿园班级配置提供。' : '，学科清单按该学期学段提供。'}
            </p>
            <div className="grid2">
              <label className="f">
                <span>{isPreschool ? '岗位' : '学科'}</span>
                <Select value={editor.form.subject}
                  onChange={(value) => patchForm({ subject: value, customSubject: value === '其他' ? editor.form.customSubject : '' })}
                  options={editorSubjectOptions} ariaLabel={isPreschool ? '岗位' : '学科'} />
              </label>
              <label className="f">
                <span>姓名</span>
                <input className="i" value={editor.form.name} maxLength={40}
                  placeholder="如：张老师"
                  onChange={(event) => patchForm({ name: event.target.value })} />
              </label>
            </div>
            {isPreschool && editor.form.subject === '其他' ? (
              <label className="f">
                <span>具体岗位名称</span>
                <input className="i" value={editor.form.customSubject} maxLength={40}
                  placeholder="如：保安、炊事员、图书管理员"
                  onChange={(event) => patchForm({ customSubject: event.target.value })} />
              </label>
            ) : null}
            <div className="grid2">
              <label className="f">
                <span>性别</span>
                <Select value={editor.form.gender} onChange={(value) => patchForm({ gender: value })}
                  options={[{ value: '', label: '未填写' }, { value: '男', label: '男' }, { value: '女', label: '女' }]}
                  ariaLabel="性别" />
              </label>
              <label className="f">
                <span>任教年限</span>
                <input className="i" type="number" min={0} max={60} value={editor.form.teachYears}
                  placeholder="如：8"
                  onChange={(event) => patchForm({ teachYears: event.target.value })} />
              </label>
            </div>
            {isPreschool ? (
              <p className="hint" style={{ margin: 0 }}>
                幼儿园班级通常按「两教一保」配置：主班教师（班主任）、配班教师、保育员；园长、保健医等园所其他岗位也可录入。选择「主班教师」即设为本学期班主任。
              </p>
            ) : (
              <div className="st-head-toggle">
                <Checkbox checked={editor.form.isHeadTeacher} onChange={(value) => patchForm({ isHeadTeacher: value })}>
                  设为班主任
                </Checkbox>
                <span className="hint">每学期只保留一位班主任，通常是其中一位科任老师。</span>
              </div>
            )}
            <label className="f">
              <span>特点</span>
              <textarea className="i" rows={2} value={editor.form.traits} maxLength={1000}
                placeholder="教学风格、性格特点、擅长的方向等"
                onChange={(event) => patchForm({ traits: event.target.value })} />
            </label>
            <label className="f">
              <span>联系方式</span>
              <input className="i" value={editor.form.contact} maxLength={120}
                placeholder="电话 / 微信，选填"
                onChange={(event) => patchForm({ contact: event.target.value })} />
            </label>
            <label className="f">
              <span>对孩子的评语</span>
              <textarea className="i" rows={3} value={editor.form.comment} maxLength={3000}
                placeholder="老师对孩子的整体评价、课堂表现等"
                onChange={(event) => patchForm({ comment: event.target.value })} />
            </label>
            <label className="f">
              <span>给家长的建议</span>
              <textarea className="i" rows={3} value={editor.form.advice} maxLength={3000}
                placeholder="老师给出的家庭配合建议、需要关注的方向等"
                onChange={(event) => patchForm({ advice: event.target.value })} />
            </label>
          </div>
        </Modal>
      ) : null}

      {noteEditor ? (
        <Modal
          title={noteEditor.note ? '编辑沟通记录' : '添加沟通记录'}
          onClose={() => { if (!busy) setNoteEditor(null); }}
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" type="button" onClick={() => setNoteEditor(null)} disabled={busy}>取消</button>
              <button className="btn pri mini" type="button" onClick={saveNote} disabled={busy}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          )}
        >
          <p className="hint" style={{ marginTop: 0 }}>
            {noteEditor.teacher.name} · {noteEditor.teacher.subject}
          </p>
          <div className="st-form">
            <div className="grid2">
              <label className="f">
                <span>日期</span>
                <input className="i" type="date" value={noteEditor.form.happenedAt}
                  onChange={(event) => patchNoteForm({ happenedAt: event.target.value })} />
              </label>
              <label className="f">
                <span>沟通方式</span>
                <Select value={noteEditor.form.channel} onChange={(value) => patchNoteForm({ channel: value })}
                  options={CHANNELS.map((value) => ({ value, label: value }))} ariaLabel="沟通方式" />
              </label>
            </div>
            <label className="f">
              <span>沟通内容</span>
              <textarea className="i" rows={6} value={noteEditor.form.content} maxLength={4000}
                placeholder="记录老师反馈、需要家长配合的事项、后续跟进计划等"
                onChange={(event) => patchNoteForm({ content: event.target.value })} />
            </label>
          </div>
        </Modal>
      ) : null}

      {importAsk && previous ? (
        <ConfirmDialog
          title="从上一学期导入"
          message={`把${semesterLabel(previous.grade, previous.term)}的 ${previous.count} 位科任老师复制到${currentSemesterLabel}？老师资料与特点会复制，评语、建议和沟通记录不会导入。`}
          confirmText="导入"
          busy={busy}
          onCancel={() => { if (!busy) setImportAsk(false); }}
          onConfirm={importPrevious}
        />
      ) : null}

      {confirm ? (
        <ConfirmDialog
          title={confirm.type === 'teacher' ? '删除科任老师' : '删除沟通记录'}
          message={confirm.type === 'teacher'
            ? `删除「${confirm.teacher.name}」？这位老师的所有评语与沟通记录会一并删除。`
            : '删除这条沟通记录？删除后无法恢复。'}
          confirmText="删除"
          danger
          busy={busy}
          onCancel={() => { if (!busy) setConfirm(null); }}
          onConfirm={removeTarget}
        />
      ) : null}
    </>
  );
}
