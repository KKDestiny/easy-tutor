import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { useUiState } from '../uiState.js';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import {
  ConfirmDialog, ErrBox, LearnerAvatar, Loading, Meter, Modal, PageHead, Select, ThemeToggle, useToast,
} from '../components.jsx';
import {
  IconArrowRight, IconBookOpen, IconCalendar, IconCheckCircle, IconChevronRight, IconClock,
  IconDashboard, IconDownload, IconFile, IconLink, IconLogout, IconMessages,
  IconPlus, IconSparkles, IconTarget, IconTeacher, IconTrash, IconUsers,
} from '../icons.jsx';

const SECTIONS = [
  { key: 'overview', label: '总览', icon: IconDashboard },
  { key: 'classes', label: '我的班级', icon: IconUsers },
  { key: 'comments', label: '学期评语', icon: IconCheckCircle },
  { key: 'feedback', label: '学生评教', icon: IconMessages },
  { key: 'research', label: '教研协作', icon: IconTarget },
];

const COMMENT_STATUS = {
  draft: { label: '草稿', tone: 'warn' },
  submitted: { label: '待审核', tone: 'pen' },
  approved: { label: '已通过', tone: 'ok' },
  published: { label: '已发布', tone: 'ok' },
  returned: { label: '已退回', tone: 'mark' },
};

const COMMENT_TYPES = [
  { value: 'homeroom', label: '班主任评语' },
  { value: 'subject', label: '学科评语' },
  { value: 'comprehensive', label: '综合评语' },
];

const ACTIVITY_TYPES = [
  { value: 'prep', label: '集体备课' },
  { value: 'observation', label: '听评课' },
  { value: 'seminar', label: '主题研讨' },
  { value: 'resource', label: '资源沉淀' },
];

const fmt = (date) => (date ? new Date(date).toLocaleString('zh-CN', { hour12: false }) : '暂无');
const fmtDay = (date) => (date ? new Date(date).toLocaleDateString('zh-CN') : '暂无');

function statusPill(status) {
  const meta = COMMENT_STATUS[status] || { label: status, tone: '' };
  return <span className={`pill ${meta.tone}`}>{meta.label}</span>;
}

function Stat({ label, value, note }) {
  return <div className="stat"><span>{label}</span><b>{value}</b><span>{note}</span></div>;
}

function TeacherOverview({ data, loading, error, onRefresh, onOpenClass, onOpenStudent }) {
  if (loading && !data) return <Loading text="正在读取教师工作台…" />;
  if (error) return <ErrBox error={error} onRetry={onRefresh} />;
  if (!data) return null;
  const comments = data.comments || {};
  const pending = (comments.draft || 0) + (comments.returned || 0) + (comments.submitted || 0);
  return (
    <>
      <PageHead
        icon={IconDashboard}
        title="教师工作台"
        desc="查看任课班级、需要关注的学生、学期评语与教研任务。所有数据只展示你有权限的班级。"
      >
        <button className="btn ghost mini" onClick={onRefresh}><IconSparkles size={14} />刷新</button>
      </PageHead>

      <section className="card teacher-hero">
        <div className="grow">
          <span className="teacher-eyebrow">{data.school.name} · {data.term.name}</span>
          <h2>{data.teacher.name}，今天先看这三件事</h2>
          <p>需要关注的学生、待处理的评语、本周教研任务。复杂分析放在二级页面，不在首页堆图表。</p>
        </div>
        <div className="teacher-hero-actions">
          <button className="btn pri mini" onClick={() => onOpenClass(data.classes[0]?.id)} disabled={!data.classes.length}>查看我的班级 <IconArrowRight size={14} /></button>
        </div>
      </section>

      <div className="overview-strip report-stats">
        <Stat label="任课班级" value={data.classes.length} note="当前学期" />
        <Stat label="学生" value={data.metrics.students} note="去重后的学生数" />
        <Stat label="待处理评语" value={pending} note="草稿 / 退回 / 待审核" />
        <Stat label="需要关注" value={data.alerts.length} note="有学习或记录异常" />
      </div>

      <div className="teacher-grid-2">
        <section className="card">
          <div className="card-head">
            <h3>需要关注</h3>
            <span className="muted">{data.alerts.length} 人</span>
          </div>
          {data.alerts.length ? (
            <div className="teacher-alert-list">
              {data.alerts.slice(0, 8).map((alert) => (
                <button key={`${alert.classId}-${alert.studentId}`} type="button" className="teacher-alert"
                  onClick={() => onOpenStudent(alert.studentId, alert.classId)}>
                  <span className="teacher-alert-name">{alert.studentName}<small>{alert.className}</small></span>
                  <span className="teacher-alert-tags">
                    {alert.flags.slice(0, 2).map((f) => <span key={f.key} className={`pill ${f.tone === 'mark' ? 'mark' : 'warn'}`}>{f.label}</span>)}
                  </span>
                  <IconChevronRight size={14} />
                </button>
              ))}
            </div>
          ) : <p className="muted">当前没有需要特别关注的学生。</p>}
        </section>

        <section className="card">
          <div className="card-head">
            <h3>本周概览</h3>
            <span className="muted">按当前学期汇总</span>
          </div>
          <div className="teacher-mini-metrics">
            <div><span>完成课时</span><b>{data.metrics.lessonsDone}</b></div>
            <div><span>练习正确率</span><b>{data.metrics.accuracy == null ? '暂无' : `${data.metrics.accuracy}%`}</b></div>
            <div><span>课外阅读</span><b>{data.metrics.readingChapters} 章</b></div>
            <div><span>主动提问</span><b>{data.metrics.questionsAsked} 次</b></div>
            <div><span>待消化错题</span><b>{data.metrics.mistakesOpen}</b></div>
            <div><span>评教活动</span><b>{data.feedbackCount}</b></div>
          </div>
          <div className="teacher-quick-actions">
            <button className="btn ghost mini" onClick={() => onOpenClass(data.classes[0]?.id)} disabled={!data.classes.length}>班级学生</button>
            <button className="btn ghost mini" onClick={() => onOpenClass(null, 'feedback')} disabled={!data.classes.length}>发起评教</button>
          </div>
        </section>
      </div>

      <h3 className="teacher-section-title">我的班级</h3>
      <div className="learner-grid">
        {data.classes.map((group) => (
          <article className="card learner-card teacher-class-card" key={group.id}>
            <div className="learner-card-top">
              <span className="teacher-class-icon"><IconUsers size={20} /></span>
              <div className="grow learner-id">
                <h3>{group.name}</h3>
                <span>{group.grade || '未设置年级'} · {group.isHomeroom ? '班主任' : '任课教师'}</span>
              </div>
              <span className="pill pen">{group.studentCount} 人</span>
            </div>
            <div className="pill-row">
              {(group.subjects.length ? group.subjects : ['班级管理']).map((s) => <span className="tag" key={s}>{s}</span>)}
            </div>
            <div className="teacher-class-stats">
              <div><span>完成课时</span><b>{group.lessonsDone}</b></div>
              <div><span>正确率</span><b>{group.accuracy == null ? '暂无' : `${group.accuracy}%`}</b></div>
              <div><span>需关注</span><b className={group.needsAttention ? 'bad' : ''}>{group.needsAttention}</b></div>
            </div>
            <div className="action-row">
              <button className="btn pri mini" onClick={() => onOpenClass(group.id)}>查看学生</button>
            </div>
          </article>
        ))}
        {!data.classes.length ? (
          <div className="card empty-state">
            <span className="empty-icon"><IconUsers size={22} /></span>
            <b>还没有任课班级</b>
            <p className="muted">请联系管理员在「教师」页面为你分配班级和学科。</p>
          </div>
        ) : null}
      </div>
    </>
  );
}

function StudentPanel({ learnerId, onClose, onComment, onRefreshOverview }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [shareGuardian, setShareGuardian] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.teacherStudent(learnerId).then(setData).catch((e) => setError(e.message));
  }, [learnerId]);
  useEffect(() => { load(); }, [load]);

  async function addIntervention() {
    if (!title.trim()) { toast('请填写干预标题'); return; }
    setBusy(true);
    try {
      await api.teacherCreateIntervention({ learnerId, title: title.trim(), note: note.trim(), visibility: shareGuardian ? 'guardian' : 'internal' });
      setTitle(''); setNote('');
      setShareGuardian(false);
      toast(shareGuardian ? '已记录干预，家长查看页可见' : '已记录干预（仅教师端可见）');
      load();
      onRefreshOverview?.();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal wide title={data ? `${data.learner.name} · 学习状态` : '学习状态'} onClose={onClose}>
      {!data && !error ? <p className="muted">读取中…</p> : null}
      {error ? <p className="err">{error}</p> : null}
      {data ? (
        <div className="teacher-student-panel">
          <div className="teacher-student-head">
            <LearnerAvatar learner={data.learner} className="xl" />
            <div className="grow">
              <b>{data.learner.name}</b>
              <span>{[data.learner.grade, data.learner.groupName, data.learner.term].filter(Boolean).join(' · ')}</span>
              <div className="pill-row">
                {data.flags.map((f) => <span key={f.key} className={`pill ${f.tone === 'mark' ? 'mark' : 'warn'}`}>{f.label}</span>)}
                {!data.flags.length ? <span className="pill ok">状态平稳</span> : null}
              </div>
            </div>
            <button className="btn pri mini" onClick={() => onComment(data.learner)}>写评语</button>
          </div>

          <div className="ug-cards">
            <div className="ug-card"><i>完成课时</i><b>{data.metrics.lessonsDone}</b><em>当前学期</em></div>
            <div className="ug-card"><i>练习正确率</i><b>{data.metrics.accuracy == null ? '暂无' : `${data.metrics.accuracy}%`}</b><em>{data.metrics.practiceTotal} 题</em></div>
            <div className="ug-card"><i>课外阅读</i><b>{data.metrics.readingChapters} 章</b><em>{data.metrics.questionsAsked} 次提问</em></div>
            <div className="ug-card"><i>待消化错题</i><b>{data.metrics.mistakesOpen}</b><em>本期新增 {data.metrics.wrongNew}</em></div>
          </div>

          <div className="teacher-grid-2">
            <section>
              <h4 className="teacher-subhead">学习时间线</h4>
              <div className="teacher-timeline">
                {data.timeline.slice(0, 18).map((item, i) => (
                  <div className="teacher-timeline-item" key={`${item.type}-${i}`}>
                    <span className={`teacher-timeline-dot ${item.type}`} />
                    <div className="grow">
                      <b>{item.title}</b>{item.type === 'intervention' && item.visibility === 'guardian' ? <span className="tag" style={{ marginLeft: 6 }}>家长可见</span> : null}
                      <p>{item.detail || '无补充说明'}</p>
                    </div>
                    <span className="muted">{fmtDay(item.at)}</span>
                  </div>
                ))}
                {!data.timeline.length ? <p className="muted">还没有学习记录。</p> : null}
              </div>
            </section>
            <section>
              <h4 className="teacher-subhead">已发布评语</h4>
              {data.comments.published.length ? data.comments.published.map((c) => (
                <div className="teacher-note" key={c.id}>
                  <div className="pill-row">{statusPill(c.status)}<span className="tag">{c.type === 'subject' ? c.subject : '班主任'}</span><span className="muted">{fmtDay(c.publishedAt)}</span></div>
                  <p>{c.content}</p>
                </div>
              )) : <p className="muted">还没有已发布评语。</p>}
              <h4 className="teacher-subhead">记录一次干预</h4>
              <input className="i" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：单独聊一次作业卡点" />
              <textarea className="i" style={{ marginTop: 8 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="记录你做了什么、准备什么时候回看" />
              <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: '.8rem' }}>
                <input type="checkbox" checked={shareGuardian} onChange={(e) => setShareGuardian(e.target.checked)} />
                同步到家长查看（勾选后家长会在「最近学习记录」里看到这条干预）
              </label>
              <button className="btn ghost mini" style={{ marginTop: 8 }} onClick={addIntervention} disabled={busy}>
                <IconPlus size={14} />{busy ? '保存中…' : '记录干预'}
              </button>
            </section>
          </div>
          <div className="callout note" style={{ marginTop: 14 }}>
            <b>AI 建议草稿</b>
            <p>{data.suggestion}</p>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

function CommentEditor({ comment, classes, learner, onClose, onSaved }) {
  const toast = useToast();
  const readOnly = Boolean(comment && ['submitted', 'approved', 'published'].includes(comment.status));
  const [classId, setClassId] = useState(comment?.groupId || learner?.groupId || classes[0]?.id || '');
  const [learnerId, setLearnerId] = useState(comment?.learnerId || learner?.id || '');
  const [type, setType] = useState(comment?.type || 'homeroom');
  const [subject, setSubject] = useState(comment?.subject || '');
  const [content, setContent] = useState(comment?.content || '');
  const [evidence, setEvidence] = useState(comment?.evidence || []);
  const [students, setStudents] = useState([]);
  const [busy, setBusy] = useState(false);
  const selectedClass = classes.find((g) => g.id === classId);

  useEffect(() => {
    if (!classId) return;
    api.teacherClassStudents(classId).then((out) => {
      setStudents(out.students || []);
      if (!learnerId && out.students?.[0]) setLearnerId(out.students[0].id);
    }).catch(() => setStudents([]));
  }, [classId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (type !== 'subject') setSubject('');
    else if (!subject && selectedClass?.subjects?.[0]) setSubject(selectedClass.subjects[0]);
  }, [type, selectedClass]); // eslint-disable-line react-hooks/exhaustive-deps

  const studentOptions = students.map((s) => ({ value: s.id, label: `${s.name}${s.flags?.length ? ' · 需关注' : ''}` }));
  const subjectOptions = (selectedClass?.subjects || []).map((s) => ({ value: s, label: s }));

  async function makeSuggestion() {
    if (!learnerId) { toast('请先选择学生'); return; }
    try {
      const out = await api.teacherStudent(learnerId);
      if (content.trim()) { toast('已有内容，未覆盖。可先清空再生成'); return; }
      setContent(out.suggestion);
      setEvidence(out.flags.map((f) => f.label));
      toast('已根据学习记录生成建议草稿');
    } catch (e) { toast(e.message); }
  }

  async function save(submit) {
    if (!learnerId || !content.trim()) { toast('请选择学生并填写评语'); return; }
    setBusy(true);
    try {
      const body = { learnerId, type, subject: type === 'subject' ? subject : '', content, evidence };
      const saved = comment
        ? await api.teacherPatchComment(comment.id, body)
        : await api.teacherSaveComment(body);
      if (submit) await api.teacherSubmitComment(saved.id);
      toast(submit ? '评语已提交审核' : '评语草稿已保存');
      onSaved();
      onClose();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal wide title={comment ? '查看 / 编辑评语' : '写学期评语'} onClose={onClose}
      footer={readOnly ? <div className="modal-actions"><button className="btn ghost mini" onClick={onClose}>关闭</button></div> : (
        <div className="modal-actions">
          <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button className="btn ghost mini" onClick={() => save(false)} disabled={busy}>保存草稿</button>
          <button className="btn pri mini" onClick={() => save(true)} disabled={busy}>{busy ? '保存中…' : '提交审核'}</button>
        </div>
      )}>
      <div className="comment-editor-layout">
        <div className="grow">
          {!comment ? (
            <div className="field-pair">
              <label className="f"><span>班级</span>
                <Select value={classId} onChange={(v) => { setClassId(v); setLearnerId(''); }} options={classes.map((g) => ({ value: g.id, label: g.name }))} ariaLabel="班级" />
              </label>
              <label className="f"><span>学生</span>
                <Select value={learnerId} onChange={setLearnerId} options={studentOptions} ariaLabel="学生" />
              </label>
            </div>
          ) : (
            <div className="teacher-comment-target">
              <b>{comment.learnerName}</b>
              <span>{comment.groupName} · {comment.type === 'subject' ? comment.subject : '班主任评语'}</span>
              {statusPill(comment.status)}
            </div>
          )}
          {!comment ? (
            <div className="field-pair">
              <label className="f"><span>评语类型</span>
                <Select value={type} onChange={setType} options={COMMENT_TYPES} ariaLabel="评语类型" />
              </label>
              {type === 'subject' ? (
                <label className="f"><span>学科</span>
                  <Select value={subject} onChange={setSubject} options={subjectOptions} ariaLabel="学科" />
                </label>
              ) : <div />}
            </div>
          ) : null}
          <label className="f"><span>评语内容</span>
            <textarea className="i comment-textarea" value={content} readOnly={readOnly}
              onChange={(e) => setContent(e.target.value)} placeholder="写具体行为、一个可改进点和一个下一步动作。" maxLength={5000} />
          </label>
          <div className="teacher-editor-actions">
            <span className="muted">{content.length} / 5000</span>
            {!readOnly ? <button className="btn ghost mini" onClick={makeSuggestion}><IconSparkles size={14} />用学习记录生成建议</button> : null}
          </div>
        </div>
        <aside className="teacher-evidence">
          <h4>证据与提示</h4>
          {evidence.length ? evidence.map((x, i) => <span className="tag" key={i}>{typeof x === 'string' ? x : x.label || '证据'}</span>) : <p className="muted">可引用课时、练习、阅读、提问或课堂观察。</p>}
          <div className="callout note" style={{ marginTop: 12 }}>
            <b>写作边界</b>
            <p>不贴稳定标签，不用一次考试定义能力，不写未发生的课堂细节。AI 只给草稿，老师负责最终内容。</p>
          </div>
        </aside>
      </div>
    </Modal>
  );
}

function TeacherClasses({ classes, focusClassId, focusStudentId, onClearFocus, onClassChange, onRefreshOverview }) {
  const scope = `teacher:${auth.staff?.id || 'me'}:classes`;
  const [classId, setClassId] = useUiState(`${scope}:class`, focusClassId || '');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [detailId, setDetailId] = useUiState(`${scope}:student`, null);
  const [commentLearner, setCommentLearner] = useState(null);

  useEffect(() => {
    if (focusClassId) setClassId(focusClassId);
  }, [focusClassId, setClassId]);
  useEffect(() => {
    if (!classes.length) return;
    if (!classes.some((g) => g.id === classId)) {
      setClassId(focusClassId || classes[0].id);
    }
  }, [classes, classId, focusClassId, setClassId]);
  useEffect(() => {
    if (!classId) return;
    setError('');
    api.teacherClassStudents(classId).then(setData).catch((e) => setError(e.message));
  }, [classId]);
  useEffect(() => {
    if (focusStudentId && data) {
      setDetailId(focusStudentId);
      onClearFocus?.();
    }
  }, [focusStudentId, data, onClearFocus, setDetailId]);
  useEffect(() => {
    if (!detailId || !data) return;
    if (!(data.students || []).some((s) => s.id === detailId)) setDetailId(null);
  }, [data, detailId, setDetailId]);

  const group = classes.find((g) => g.id === classId);

  if (!classes.length) return <div className="card empty-state"><b>还没有任课班级</b><p className="muted">请联系管理员分配班级。</p></div>;

  return (
    <>
      <PageHead icon={IconUsers} title="我的班级" desc="按班级查看学生、学习状态和需要关注的变化。只展示你有权限的班级。" />
      <div className="learner-workspace">
        <aside className="card learner-rail">
          <div className="learner-rail-head"><div><b>班级</b><span>{classes.length} 个</span></div></div>
          <div className="learner-list">
            {classes.map((g) => (
              <button key={g.id} type="button" className={`learner-list-item${g.id === classId ? ' on' : ''}`} onClick={() => { setClassId(g.id); onClassChange?.(g.id); }}>
                <span className="teacher-class-icon sm"><IconUsers size={17} /></span>
                <span className="learner-list-copy"><b>{g.name}</b><small>{g.grade || '未设置年级'} · {g.studentCount} 人</small></span>
                <IconChevronRight size={14} />
              </button>
            ))}
          </div>
        </aside>
        <div className="learner-main">
          {error ? <ErrBox error={error} onRetry={() => setClassId(classId)} /> : null}
          {!data && !error ? <Loading text="正在读取班级…" /> : null}
          {data ? (
            <>
              <section className="card learner-main-head">
                <span className="teacher-class-icon"><IconUsers size={22} /></span>
                <div className="grow learner-main-copy">
                  <div className="learner-main-title"><h3>{data.group.name}</h3><span className="pill pen">{data.students.length} 人</span></div>
                  <p>{data.group.grade || '未设置年级'} · {group?.subjects?.join(' / ') || '班级管理'}</p>
                  <div className="pill-row">{data.assignments.map((a) => <span className="tag" key={a.id}>{a.role === 'homeroom' ? '班主任' : a.subject}</span>)}</div>
                </div>
              </section>
              <div className="overview-strip report-stats">
                <Stat label="完成课时" value={data.metrics.lessonsDone} note="全班合计" />
                <Stat label="练习正确率" value={data.metrics.accuracy == null ? '暂无' : `${data.metrics.accuracy}%`} note={`${data.metrics.practiceTotal} 题`} />
                <Stat label="待消化错题" value={data.metrics.mistakesOpen} note="全班合计" />
                <Stat label="需关注" value={data.needsAttention.length} note="有状态标记" />
              </div>
              <section className="card">
                <div className="card-head"><h3>学生列表</h3><span className="muted">点击学生查看时间线</span></div>
                <div className="table-wrap">
                  <table className="tb">
                    <thead><tr><th>学生</th><th>完成课时</th><th>练习</th><th>正确率</th><th>错题</th><th>阅读</th><th>状态</th><th /></tr></thead>
                    <tbody>
                      {data.students.map((s) => (
                        <tr key={s.id}>
                          <td><span className="teacher-student-cell"><LearnerAvatar learner={s} className="sm" /><b>{s.name}</b></span></td>
                          <td>{s.lessonsDone}</td>
                          <td>{s.practiceTotal} 题</td>
                          <td>{s.accuracy == null ? '暂无' : `${s.accuracy}%`}</td>
                          <td>{s.mistakesOpen}</td>
                          <td>{s.readingChapters} 章</td>
                          <td>{s.flags.length ? <span className={`pill ${s.flags[0].tone === 'mark' ? 'mark' : 'warn'}`}>{s.flags[0].label}</span> : <span className="pill ok">平稳</span>}</td>
                          <td><button className="btn ghost mini" onClick={() => setDetailId(s.id)}>详情</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          ) : null}
        </div>
      </div>
      {detailId ? <StudentPanel learnerId={detailId} onClose={() => setDetailId(null)} onRefreshOverview={onRefreshOverview}
        onComment={(learner) => { setCommentLearner(learner); setDetailId(null); }} /> : null}
      {commentLearner ? <CommentEditor classes={classes} learner={commentLearner} onClose={() => setCommentLearner(null)}
        onSaved={() => { setCommentLearner(null); onRefreshOverview?.(); }} /> : null}
    </>
  );
}

function TeacherComments({ classes, onRefreshOverview }) {
  const [status, setStatus] = useUiState(`teacher:${auth.staff?.id || 'me'}:comments:status`, '', {
    validate: (value) => !value || Boolean(COMMENT_STATUS[value]),
  });
  const [comments, setComments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(null);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.teacherComments(status ? { status } : {}).then((out) => setComments(out.comments || []))
      .catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, [status]);
  useEffect(() => { load(); }, [load]);

  const statusOptions = [{ value: '', label: '全部状态' }, ...Object.entries(COMMENT_STATUS).map(([value, meta]) => ({ value, label: meta.label }))];

  return (
    <>
      <PageHead icon={IconCheckCircle} title="学期评语" desc="按学生写评语，提交审核后由管理员发布。评语应引用学习证据，不贴稳定标签。">
        <button className="btn pri mini" onClick={() => setEditor({})} disabled={!classes.length}><IconPlus size={14} />写评语</button>
      </PageHead>
      <div className="teacher-toolbar">
        <Select value={status} onChange={setStatus} options={statusOptions} ariaLabel="评语状态" />
        <span className="muted">{comments.length} 条</span>
      </div>
      {error ? <ErrBox error={error} onRetry={load} /> : null}
      {loading ? <Loading text="正在读取评语…" /> : null}
      {!loading && !error ? (
        <div className="card">
          <div className="table-wrap">
            <table className="tb">
              <thead><tr><th>学生</th><th>类型</th><th>状态</th><th>最近修改</th><th>内容</th><th /></tr></thead>
              <tbody>
                {comments.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.learnerName}</b><br /><span className="muted">{c.groupName}</span></td>
                    <td>{c.type === 'subject' ? c.subject : (c.type === 'comprehensive' ? '综合评语' : '班主任评语')}</td>
                    <td>{statusPill(c.status)}</td>
                    <td>{fmtDay(c.updatedAt)}</td>
                    <td><span className="teacher-comment-preview">{c.content || '还没有内容'}</span></td>
                    <td className="table-actions">
                      <button className="btn ghost mini" onClick={() => setEditor({ comment: c })}>{['submitted', 'approved', 'published'].includes(c.status) ? '查看' : '编辑'}</button>
                      {['draft', 'returned'].includes(c.status) ? <button className="btn pri mini" onClick={async () => { try { await api.teacherSubmitComment(c.id); load(); onRefreshOverview?.(); } catch (e) { setError(e.message); } }}>提交</button> : null}
                    </td>
                  </tr>
                ))}
                {!comments.length ? <tr><td colSpan={6} className="muted">当前筛选下没有评语。</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      {editor ? <CommentEditor classes={classes} comment={editor.comment}
        onClose={() => setEditor(null)} onSaved={() => { setEditor(null); load(); onRefreshOverview?.(); }} /> : null}
    </>
  );
}

function FeedbackResults({ campaign, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.teacherFeedbackResults(campaign.id).then(setData).catch((e) => setError(e.message)); }, [campaign.id]);
  return (
    <Modal wide title={`评教结果 · ${campaign.title}`} onClose={onClose}>
      {error ? <p className="err">{error}</p> : null}
      {!data && !error ? <p className="muted">读取中…</p> : null}
      {data ? (
        <div className="teacher-feedback-results">
          <div className="ug-cards">
            <div className="ug-card"><i>收到反馈</i><b>{data.responseCount}</b><em>匿名提交</em></div>
            <div className="ug-card"><i>最少样本</i><b>{campaign.minResponses}</b><em>低于此数只显示数量</em></div>
            <div className="ug-card"><i>状态</i><b>{campaign.status === 'open' ? '进行中' : '已结束'}</b><em>{campaign.groupName} · {campaign.subject}</em></div>
          </div>
          {data.insufficient ? <div className="callout warn"><b>样本不足</b><p>{data.message}</p></div> : (
            <>
              <h4 className="teacher-subhead">各维度平均分</h4>
              {data.summary.map((q) => (
                <div className="teacher-feedback-q" key={q.key}>
                  <span>{q.text}</span>
                  <div className="bar"><i style={{ width: `${((q.average || 0) / 5) * 100}%` }} /></div>
                  <b>{q.average == null ? '暂无' : q.average}</b>
                </div>
              ))}
              <h4 className="teacher-subhead">学生文字反馈</h4>
              {data.comments.length ? data.comments.map((c, i) => <div className="teacher-note" key={i}><p>{c}</p></div>) : <p className="muted">没有文字反馈。</p>}
            </>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

function FeedbackCreate({ classes, onClose, onCreated }) {
  const toast = useToast();
  const valid = classes.filter((g) => g.subjects?.length);
  const [classId, setClassId] = useState(valid[0]?.id || '');
  const [subject, setSubject] = useState(valid[0]?.subjects?.[0] || '');
  const [title, setTitle] = useState('');
  const [minResponses, setMinResponses] = useState(5);
  const [busy, setBusy] = useState(false);
  const cls = classes.find((g) => g.id === classId);

  useEffect(() => {
    if (!cls?.subjects?.includes(subject)) setSubject(cls?.subjects?.[0] || '');
  }, [classId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    if (!classId || !subject) { toast('请选择班级和学科'); return; }
    setBusy(true);
    try {
      await api.teacherCreateFeedback({ groupId: classId, subject, title: title.trim() || undefined, minResponses: Number(minResponses) });
      toast('评教已发起');
      onCreated();
      onClose();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="发起学生评教" onClose={onClose}
      footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose}>取消</button><button className="btn pri mini" onClick={create} disabled={busy}>{busy ? '创建中…' : '发起评教'}</button></div>}>
      <p className="hint">评教匿名进行，达到最少样本后才生成汇总。建议用于改进教学，不直接与绩效绑定。</p>
      <label className="f"><span>班级</span><Select value={classId} onChange={setClassId} options={valid.map((g) => ({ value: g.id, label: g.name }))} ariaLabel="班级" /></label>
      <label className="f"><span>学科</span><Select value={subject} onChange={setSubject} options={(cls?.subjects || []).map((s) => ({ value: s, label: s }))} ariaLabel="学科" /></label>
      <label className="f"><span>活动标题</span><input className="i" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="留空则自动生成" maxLength={80} /></label>
      <label className="f"><span>最少样本</span><input className="i" type="number" min={1} max={100} value={minResponses} onChange={(e) => setMinResponses(e.target.value)} /></label>
    </Modal>
  );
}

function TeacherFeedback({ classes, onRefreshOverview }) {
  const toast = useToast();
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [results, setResults] = useState(null);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.teacherFeedback().then((out) => setCampaigns(out.campaigns || [])).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function toggle(c) {
    try {
      await api.teacherPatchFeedback(c.id, { status: c.status === 'open' ? 'closed' : 'open' });
      load(); onRefreshOverview?.();
    } catch (e) { toast(e.message); }
  }

  return (
    <>
      <PageHead icon={IconMessages} title="学生评教" desc="匿名收集学生对课程与教师的反馈。低于最少样本不展示汇总，不生成教师排名。">
        <button className="btn pri mini" onClick={() => setCreateOpen(true)} disabled={!classes.some((g) => g.subjects?.length)}><IconPlus size={14} />发起评教</button>
      </PageHead>
      {error ? <ErrBox error={error} onRetry={load} /> : null}
      {loading ? <Loading text="正在读取评教活动…" /> : null}
      {!loading && !error ? (
        <div className="special-admin-grid">
          {campaigns.map((c) => (
            <article className="card special-admin-card" key={c.id}>
              <div className="special-admin-head">
                <span className={`special-icon ${c.status === 'open' ? 'ok' : ''}`}><IconMessages size={19} /></span>
                <div className="grow">
                  <h3>{c.title}</h3>
                  <div className="special-meta"><span className="pill pen">{c.groupName}</span><span className="pill">{c.subject}</span><span className={`pill ${c.status === 'open' ? 'ok' : ''}`}>{c.status === 'open' ? '进行中' : '已结束'}</span></div>
                </div>
              </div>
              <p className="special-summary">收到 {c.responseCount} 份匿名反馈，最少需要 {c.minResponses} 份才显示汇总。</p>
              <div className="special-foot">
                <span className="muted">{fmtDay(c.createdAt)}</span>
                <div className="action-row">
                  <button className="btn ghost mini" onClick={() => setResults(c)}>查看结果</button>
                  <button className="btn ghost mini" onClick={() => toggle(c)}>{c.status === 'open' ? '结束' : '重新开放'}</button>
                </div>
              </div>
            </article>
          ))}
          {!campaigns.length ? <div className="card empty-state"><b>还没有评教活动</b><p className="muted">选择任课班级发起一次匿名评教。</p></div> : null}
        </div>
      ) : null}
      {createOpen ? <FeedbackCreate classes={classes} onClose={() => setCreateOpen(false)} onCreated={load} /> : null}
      {results ? <FeedbackResults campaign={results} onClose={() => setResults(null)} /> : null}
    </>
  );
}

function ResearchCreate({ onClose, onCreated }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    if (!title.trim()) { toast('请填写教研主题'); return; }
    setBusy(true);
    try {
      await api.teacherCreateResearchProject({ title: title.trim(), subject: subject.trim(), description: description.trim() });
      toast('教研项目已创建'); onCreated(); onClose();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="新建教研项目" onClose={onClose}
      footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose}>取消</button><button className="btn pri mini" onClick={create} disabled={busy}>{busy ? '创建中…' : '创建'}</button></div>}>
      <label className="f"><span>教研主题</span><input className="i" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：应用题条件提取的单元整体教学" maxLength={100} /></label>
      <label className="f"><span>学科</span><input className="i" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="例如：数学" maxLength={30} /></label>
      <label className="f"><span>背景与目标</span><textarea className="i" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="从班级数据、课堂问题或课标要求出发" /></label>
    </Modal>
  );
}

function ActivityCreate({ project, onClose, onCreated }) {
  const toast = useToast();
  const [type, setType] = useState('prep');
  const [title, setTitle] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  async function create() {
    if (!title.trim()) { toast('请填写活动标题'); return; }
    setBusy(true);
    try {
      await api.teacherCreateResearchActivity(project.id, { type, title: title.trim(), scheduledAt, notes: notes.trim() });
      toast('活动已创建'); onCreated(); onClose();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="新增教研活动" onClose={onClose}
      footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose}>取消</button><button className="btn pri mini" onClick={create} disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>}>
      <label className="f"><span>活动类型</span><Select value={type} onChange={setType} options={ACTIVITY_TYPES} ariaLabel="活动类型" /></label>
      <label className="f"><span>活动标题</span><input className="i" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} /></label>
      <label className="f"><span>时间</span><input className="i" type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} /></label>
      <label className="f"><span>观察重点 / 备注</span><textarea className="i" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="例如：观察学生是否先复述题意" /></label>
    </Modal>
  );
}

const RESOURCE_KINDS = [
  { value: 'link', label: '外部链接' },
  { value: 'file', label: '上传文件' },
  { value: 'note', label: '文字记录' },
];

function ResourceCreate({ project, onClose, onCreated }) {
  const toast = useToast();
  const [kind, setKind] = useState('link');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    if (kind === 'link' && !/^https?:\/\//i.test(url.trim())) { toast('请填写 http 或 https 链接'); return; }
    if (kind === 'file' && !file) { toast('请选择资源文件'); return; }
    if (kind === 'note' && !note.trim()) { toast('请填写资源说明'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('kind', kind);
      form.append('title', title.trim());
      form.append('url', url.trim());
      form.append('note', note.trim());
      if (file) form.append('file', file);
      await api.teacherCreateResearchResource(project.id, form);
      toast('资源已加入教研库'); onCreated(); onClose();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="沉淀教研资源" onClose={onClose}
      footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose}>取消</button><button className="btn pri mini" onClick={create} disabled={busy}>{busy ? '保存中…' : '加入资源库'}</button></div>}>
      <label className="f"><span>资源类型</span><Select value={kind} onChange={setKind} options={RESOURCE_KINDS} ariaLabel="资源类型" /></label>
      <label className="f"><span>资源标题</span><input className="i" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：应用题条件提取共备教案" maxLength={120} /></label>
      {kind === 'link' ? (
        <label className="f"><span>资源链接</span><input className="i" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." maxLength={1000} /></label>
      ) : null}
      {kind === 'file' ? (
        <label className="f"><span>资源文件</span><input className="i" type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
      ) : null}
      <label className="f"><span>{kind === 'note' ? '资源内容' : '补充说明'}</span><textarea className="i" value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'note' ? '记录共备结论、观课发现或复盘要点' : '选填'} /></label>
      <p className="hint">文件上限 25MB。资源只对当前学校的教师可见。</p>
    </Modal>
  );
}

function TeacherResearch() {
  const toast = useToast();
  const [projects, setProjects] = useState([]);
  const [selectedId, setSelectedId] = useUiState(`teacher:${auth.staff?.id || 'me'}:research:selected`, '');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [resourceOpen, setResourceOpen] = useState(false);

  const load = useCallback(() => {
    setLoading(true); setError('');
    api.teacherResearch().then((out) => {
      setProjects(out.projects || []);
      setSelectedId((cur) => (cur && out.projects.some((p) => p.id === cur) ? cur : (out.projects[0]?.id || '')));
    }).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, []);
  const loadDetail = useCallback(() => {
    if (!selectedId) { setDetail(null); return; }
    api.teacherResearchProject(selectedId).then(setDetail).catch((e) => setError(e.message));
  }, [selectedId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadDetail(); }, [loadDetail]);

  async function downloadResource(r) {
    try {
      const { blob, filename } = await api.teacherResearchResourceFile(r.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename || r.fileName || '教研资源';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast(e.message); }
  }

  return (
    <>
      <PageHead icon={IconTarget} title="教研协作" desc="把集体备课、听评课、主题研讨和资源沉淀放进同一条工作流。">
        <button className="btn pri mini" onClick={() => setCreateOpen(true)}><IconPlus size={14} />新建教研</button>
      </PageHead>
      {error ? <ErrBox error={error} onRetry={load} /> : null}
      {loading ? <Loading text="正在读取教研项目…" /> : null}
      {!loading && !error ? (
        <div className="learner-workspace">
          <aside className="card learner-rail">
            <div className="learner-rail-head"><div><b>教研项目</b><span>{projects.length} 个</span></div></div>
            <div className="learner-list">
              {projects.map((p) => (
                <button key={p.id} type="button" className={`learner-list-item${p.id === selectedId ? ' on' : ''}`} onClick={() => setSelectedId(p.id)}>
                  <span className="teacher-class-icon sm"><IconTarget size={17} /></span>
                  <span className="learner-list-copy"><b>{p.title}</b><small>{p.subject || '综合'} · {p.activityCount} 个活动 · {p.resourceCount || 0} 项资源</small></span>
                  <IconChevronRight size={14} />
                </button>
              ))}
            </div>
          </aside>
          <div className="learner-main">
            {detail ? (
              <>
                <section className="card learner-main-head">
                  <span className="teacher-class-icon"><IconTarget size={21} /></span>
                  <div className="grow learner-main-copy">
                    <div className="learner-main-title"><h3>{detail.project.title}</h3><span className="pill pen">{detail.project.status === 'active' ? '进行中' : detail.project.status}</span></div>
                    <p>{detail.project.subject || '综合'} · 由 {detail.project.leadId ? '本组教师' : '教研组'} 发起</p>
                    {detail.project.description ? <p className="muted">{detail.project.description}</p> : null}
                  </div>
                  <button className="btn pri mini" onClick={() => setActivityOpen(true)}><IconPlus size={14} />新增活动</button>
                </section>
                <section className="card">
                  <div className="card-head"><h3>教研活动</h3><span className="muted">{detail.activities.length} 个</span></div>
                  <div className="teacher-activity-list">
                    {detail.activities.map((a) => {
                      const meta = ACTIVITY_TYPES.find((x) => x.value === a.type);
                      return (
                        <div className="teacher-activity" key={a.id}>
                          <span className={`teacher-timeline-dot ${a.type}`} />
                          <div className="grow">
                            <b>{meta?.label || a.type} · {a.title}</b>
                            <p>{a.notes || '暂无备注'}</p>
                            <span className="muted">{a.scheduledAt ? fmt(a.scheduledAt) : fmt(a.createdAt)} · {a.creatorName || '教师'}</span>
                          </div>
                          <button className="iconbtn" title="删除活动" onClick={async () => { try { await api.teacherDeleteResearchActivity(a.id); toast('活动已删除'); loadDetail(); load(); } catch (e) { toast(e.message); } }}>
                            <IconTrash size={15} />
                          </button>
                        </div>
                      );
                    })}
                    {!detail.activities.length ? <p className="muted">还没有教研活动，从一次集体备课或听评课开始。</p> : null}
                  </div>
                </section>
                <section className="card">
                  <div className="card-head">
                    <h3>教研资源库</h3>
                    <button className="btn ghost mini" onClick={() => setResourceOpen(true)}><IconPlus size={13} />沉淀资源</button>
                  </div>
                  <div className="teacher-activity-list">
                    {(detail.resources || []).map((r) => (
                      <div className="teacher-activity" key={r.id}>
                        <span className="subject-ic">{r.kind === 'file' ? <IconFile size={15} /> : r.kind === 'link' ? <IconLink size={15} /> : <IconBookOpen size={15} />}</span>
                        <div className="grow">
                          <b>{r.title}</b>
                          <p>{r.note || (r.kind === 'file' ? `${r.fileName || '资源文件'} · ${Math.max(1, Math.round((r.fileSize || 0) / 1024))} KB` : '暂无补充说明')}</p>
                          <span className="muted">{r.kind === 'file' ? '文件' : r.kind === 'link' ? '外部链接' : '文字记录'} · {r.creatorName || '教师'} · {fmtDay(r.createdAt)}</span>
                        </div>
                        {r.kind === 'link' ? <a className="btn ghost mini" href={r.url} target="_blank" rel="noreferrer">打开</a> : null}
                        {r.kind === 'file' ? <button className="btn ghost mini" onClick={() => downloadResource(r)}><IconDownload size={13} />下载</button> : null}
                        <button className="iconbtn" title="删除资源" onClick={async () => {
                          try { await api.teacherDeleteResearchResource(r.id); toast('资源已删除'); loadDetail(); load(); }
                          catch (e) { toast(e.message); }
                        }}><IconTrash size={15} /></button>
                      </div>
                    ))}
                    {!(detail.resources || []).length ? <p className="muted">还没有资源，把共备教案、观课记录或复盘结论沉淀下来。</p> : null}
                  </div>
                </section>
              </>
            ) : (
              <div className="card empty-state"><span className="empty-icon"><IconTarget size={22} /></span><b>还没有教研项目</b><p className="muted">新建一个主题，把备课、观课与复盘串起来。</p></div>
            )}
          </div>
        </div>
      ) : null}
      {createOpen ? <ResearchCreate onClose={() => setCreateOpen(false)} onCreated={load} /> : null}
      {activityOpen && detail ? <ActivityCreate project={detail.project} onClose={() => setActivityOpen(false)} onCreated={() => { loadDetail(); load(); }} /> : null}
      {resourceOpen && detail ? <ResourceCreate project={detail.project} onClose={() => setResourceOpen(false)} onCreated={() => { loadDetail(); load(); }} /> : null}
    </>
  );
}

export default function Teacher() {
  const nav = useNavigate();
  const toast = useToast();
  const staff = auth.staff;
  const teacherScope = `teacher:${staff?.id || 'me'}`;
  const [section, setSection] = useUiState(`${teacherScope}:section`, 'overview', {
    validate: (value) => SECTIONS.some((item) => item.key === value),
  });
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [focusClassId, setFocusClassId] = useUiState(`${teacherScope}:class`, null);
  const [focusStudentId, setFocusStudentId] = useUiState(`${teacherScope}:student`, null);

  const load = useCallback(() => {
    setError('');
    setLoading(true);
    api.teacherOverview().then(setOverview).catch((e) => setError(e.message)).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  function logout() {
    api.logout().catch(() => {});
    auth.clear();
    nav('/teacher/login', { replace: true });
  }

  function openClass(classId, targetSection = 'classes') {
    setFocusClassId(classId || null);
    setFocusStudentId(null);
    setSection(targetSection);
  }
  function openStudent(studentId, classId) {
    setFocusClassId(classId || null);
    setFocusStudentId(studentId);
    setSection('classes');
  }

  const classes = overview?.classes || [];

  return (
    <div className="admin teacher-admin">
      <aside className="pside">
        <div className="side-brand">
          <BrandLockup size={34} sub={`教师工作台${overview?.school?.name ? ` · ${overview.school.name}` : ''}`} />
        </div>
        <nav className="side-nav" aria-label="教师导航">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            return <button key={s.key} className={section === s.key ? 'on' : ''} onClick={() => { setSection(s.key); if (s.key !== 'classes') { setFocusStudentId(null); setFocusClassId(null); } }}>
              <Icon size={17} /><span>{s.label}</span>
            </button>;
          })}
        </nav>
        <div className="side-meta" style={{ marginTop: 'auto' }}>
          <strong>{staff?.name || '教师'}</strong>
          {overview?.term?.name || '当前学期'}
        </div>
      </aside>
      <div className="admin-main">
        <header className="admin-top">
          <div className="crumb"><span>教师工作台</span><IconChevronRight size={13} /><b>{SECTIONS.find((s) => s.key === section)?.label}</b></div>
          <div className="spacer" />
          <span className="admin-user"><span className="avatar sm">师</span><span>{staff?.name || '教师'}</span></span>
          <ThemeToggle />
          <button className="iconbtn" onClick={logout} aria-label="退出教师工作台" title="退出"><IconLogout size={17} /></button>
        </header>
        <main className="admin-content">
          {section === 'overview' ? <TeacherOverview data={overview} loading={loading} error={error} onRefresh={load} onOpenClass={openClass} onOpenStudent={openStudent} /> : null}
          {section === 'classes' ? <TeacherClasses classes={classes} focusClassId={focusClassId} focusStudentId={focusStudentId} onClearFocus={() => setFocusStudentId(null)} onClassChange={setFocusClassId} onRefreshOverview={load} /> : null}
          {section === 'comments' ? <TeacherComments classes={classes} onRefreshOverview={load} /> : null}
          {section === 'feedback' ? <TeacherFeedback classes={classes} onRefreshOverview={load} /> : null}
          {section === 'research' ? <TeacherResearch /> : null}
        </main>
      </div>
    </div>
  );
}
