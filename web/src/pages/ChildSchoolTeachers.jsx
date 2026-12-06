import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import {
  ConfirmDialog, ErrBox, LearnerGenderMark, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import { subjectsForGrade } from '../subjects.js';
import { IconMessages, IconPencil, IconPlus, IconSchool, IconTrash } from '../icons.jsx';
import './schoolTeachers.css';

const CHANNELS = ['微信', '电话', '家长会', '面谈', '其他'];

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyTeacherForm(subject) {
  return {
    subject: subject || '语文',
    name: '',
    gender: '',
    teachYears: '',
    traits: '',
    contact: '',
    comment: '',
    advice: '',
  };
}

function teacherForm(teacher) {
  return {
    subject: teacher.subject || '',
    name: teacher.name || '',
    gender: teacher.gender || '',
    teachYears: teacher.teachYears ? String(teacher.teachYears) : '',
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

export default function ChildSchoolTeachers({ learner }) {
  const toast = useToast();
  const [teachers, setTeachers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState(null);
  const [noteEditor, setNoteEditor] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const subjectOptions = useMemo(() => {
    const names = new Set();
    for (const item of learner.subjects || []) {
      if (item.on !== false) names.add(item.label || item.key);
    }
    for (const item of subjectsForGrade(learner.grade)) names.add(item);
    if (!names.size) ['语文', '数学', '英语', '科学', '道德与法治'].forEach((item) => names.add(item));
    return [...names].filter(Boolean).map((value) => ({ value, label: value }));
  }, [learner.subjects, learner.grade]);

  const defaultSubject = subjectOptions[0]?.value || '语文';

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const out = await api.learnerSchoolTeachers(learner.id);
      setTeachers(out?.items || []);
    } catch (e) {
      if (silent) toast(e.message);
      else setError(e.message || '科任老师读取失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [learner.id, toast]);

  useEffect(() => { load(); }, [load]);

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
    setEditor({ mode: 'edit', id: teacher.id, form: teacherForm(teacher) });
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
    const payload = {
      subject: form.subject.trim(),
      name: form.name.trim(),
      gender: form.gender,
      teachYears: Number(form.teachYears) || 0,
      traits: form.traits.trim(),
      contact: form.contact.trim(),
      comment: form.comment.trim(),
      advice: form.advice.trim(),
    };
    if (!payload.subject) { toast('请选择学科'); return; }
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

  const editorSubjectOptions = useMemo(() => {
    const current = editor?.form?.subject;
    if (!current || subjectOptions.some((item) => item.value === current)) return subjectOptions;
    return [...subjectOptions, { value: current, label: current }];
  }, [editor?.form?.subject, subjectOptions]);

  return (
    <>
      <PageHead icon={IconSchool} title="科任老师" desc="记录学校里的真实任课老师、评语建议和家校沟通；与 AI 老师分开管理。">
        <button className="btn pri mini" type="button" onClick={openCreateTeacher}>
          <IconPlus size={14} />添加老师
        </button>
      </PageHead>

      {loading ? <Loading text="正在读取科任老师…" /> : null}
      {!loading && error ? <ErrBox error={error} onRetry={() => load()} /> : null}
      {!loading && !error && !teachers.length ? (
        <div className="card st-empty">
          <span className="empty-icon"><IconSchool size={22} /></span>
          <b>还没有科任老师</b>
          <p className="muted">先录入孩子在学校里的真实任课老师，之后可以持续补充评语、建议和每次沟通记录。</p>
          <button className="btn pri mini" type="button" onClick={openCreateTeacher}>
            <IconPlus size={14} />添加第一位老师
          </button>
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
          title={editor.mode === 'create' ? '添加科任老师' : '编辑科任老师'}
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
            <div className="grid2">
              <label className="f">
                <span>学科</span>
                <Select value={editor.form.subject} onChange={(value) => patchForm({ subject: value })}
                  options={editorSubjectOptions} ariaLabel="学科" />
              </label>
              <label className="f">
                <span>姓名</span>
                <input className="i" value={editor.form.name} maxLength={40}
                  placeholder="如：张老师"
                  onChange={(event) => patchForm({ name: event.target.value })} />
              </label>
            </div>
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
