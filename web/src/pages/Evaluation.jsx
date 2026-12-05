import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import {
  IconCheckCircle, IconMessages, IconTarget,
} from '../icons.jsx';

const STATUS = {
  draft: { label: '草稿', tone: 'warn' },
  submitted: { label: '待审核', tone: 'pen' },
  approved: { label: '已通过', tone: 'ok' },
  published: { label: '已发布', tone: 'ok' },
  returned: { label: '已退回', tone: 'mark' },
};

const fmt = (d) => (d ? new Date(d).toLocaleString('zh-CN', { hour12: false }) : '暂无');

function CommentReview({ item, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(item.status);
  async function review(next) {
    setBusy(true);
    try {
      await api.adminReviewComment(item.id, next);
      setStatus(next);
      toast(next === 'published' ? '评语已发布' : next === 'approved' ? '评语已通过，可直接发布' : '评语已退回');
      onDone();
      // 通过后留在弹窗里，紧接着就能点「发布」；发布/退回则关闭。
      if (next !== 'approved') onClose();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }
  return (
    <Modal wide title={`评语 · ${item.learnerName}`} onClose={onClose}
      footer={<div className="modal-actions">
        <button className="btn ghost mini" onClick={onClose} disabled={busy}>关闭</button>
        {['draft', 'submitted', 'returned'].includes(status) ? <button className="btn ghost danger mini" onClick={() => review('returned')} disabled={busy}>退回修改</button> : null}
        {status === 'submitted' ? <button className="btn pri mini" onClick={() => review('approved')} disabled={busy}>通过</button> : null}
        {status === 'approved' ? <button className="btn pri mini" onClick={() => review('published')} disabled={busy}>发布</button> : null}
      </div>}>
      <div className="teacher-comment-target">
        <b>{item.learnerName}</b><span>{item.groupName} · {item.type === 'subject' ? item.subject : '班主任评语'} · {item.authorName || '教师'}</span>
        <span className={`pill ${STATUS[status]?.tone || ''}`}>{STATUS[status]?.label || status}</span>
      </div>
      <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.9 }}>{item.content || '还没有内容'}</p>
      {item.evidence?.length ? (
        <div className="teacher-evidence" style={{ marginTop: 12 }}>
          <h4>证据引用</h4>
          {item.evidence.map((e, i) => <span className="tag" key={i}>{typeof e === 'string' ? e : e.label || '证据'}</span>)}
        </div>
      ) : null}
      <p className="muted" style={{ marginTop: 12 }}>最近修改：{fmt(item.updatedAt)}{item.publishedAt ? ` · 发布于 ${fmt(item.publishedAt)}` : ''}</p>
    </Modal>
  );
}

function AdminFeedbackResults({ campaign, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.adminFeedbackResults(campaign.id).then(setData).catch((e) => setError(e.message)); }, [campaign.id]);
  return (
    <Modal wide title={`评教结果 · ${campaign.title}`} onClose={onClose}>
      {error ? <p className="err">{error}</p> : null}
      {!data && !error ? <p className="muted">读取中…</p> : null}
      {data ? (
        <div>
          <div className="ug-cards">
            <div className="ug-card"><i>收到反馈</i><b>{data.responseCount}</b><em>匿名提交</em></div>
            <div className="ug-card"><i>最少样本</i><b>{campaign.minResponses}</b><em>低于此数不展示汇总</em></div>
            <div className="ug-card"><i>状态</i><b>{campaign.status === 'open' ? '进行中' : '已结束'}</b><em>{campaign.groupName} · {campaign.subject}</em></div>
          </div>
          {data.insufficient ? <div className="callout warn"><b>样本不足</b><p>{data.message}</p></div> : (
            <>
              {data.summary.map((q) => (
                <div className="teacher-feedback-q" key={q.key}>
                  <span>{q.text}</span><div className="bar"><i style={{ width: `${((q.average || 0) / 5) * 100}%` }} /></div><b>{q.average == null ? '暂无' : q.average}</b>
                </div>
              ))}
              <h4 className="teacher-subhead">文字反馈</h4>
              {data.comments.length ? data.comments.map((c, i) => <div className="teacher-note" key={i}><p>{c}</p></div>) : <p className="muted">没有文字反馈。</p>}
            </>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

export default function Evaluation() {
  const toast = useToast();
  const [tab, setTab] = useUiState('evaluation:tab', 'comments', {
    validate: (value) => ['comments', 'feedback', 'research'].includes(value),
  });
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useUiState('evaluation:school', '');
  const [comments, setComments] = useState([]);
  const [counts, setCounts] = useState({});
  const [feedback, setFeedback] = useState([]);
  const [research, setResearch] = useState([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useUiState('evaluation:status', 'submitted', {
    validate: (value) => !value || Boolean(STATUS[value]),
  });
  const [review, setReview] = useState(null);
  const [results, setResults] = useState(null);

  useEffect(() => {
    api.school().then((out) => {
      const list = out.schools || [];
      setSchools(list);
      setSchoolId((cur) => (cur && list.some((s) => s.id === cur) ? cur : (list[0]?.id || '')));
    }).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = schoolId ? { schoolId } : {};
      const [c, f, r] = await Promise.all([
        api.adminComments({ status, ...q }).catch((e) => { throw e; }),
        api.adminFeedback(q),
        api.adminResearch(q),
      ]);
      setComments(c.comments || []);
      setCounts(c.counts || {});
      setFeedback(f.campaigns || []);
      setResearch(r.projects || []);
    } catch (e) { toast(e.message); }
    finally { setLoading(false); }
  }, [status, schoolId, toast]);

  useEffect(() => { load(); }, [load]);

  const statusOptions = [{ value: '', label: '全部状态' }, ...Object.entries(STATUS).map(([value, meta]) => ({ value, label: meta.label }))];

  return (
    <>
      <PageHead icon={IconCheckCircle} title="评价中心" desc="审核教师提交的学期评语，查看学生评教汇总与教研项目。评语发布后学生和家长才能看到。">
        {schools.length > 1 ? (
          <Select
            value={schoolId} onChange={setSchoolId} ariaLabel="选择学校"
            options={schools.map((s) => ({ value: s.id, label: s.name }))}
          />
        ) : null}
        <button className="btn ghost mini" onClick={load} disabled={loading}>刷新</button>
      </PageHead>

      <div className="chips" style={{ marginBottom: 14 }}>
        <button className={tab === 'comments' ? 'on' : ''} onClick={() => setTab('comments')}><IconCheckCircle size={15} />评语审核</button>
        <button className={tab === 'feedback' ? 'on' : ''} onClick={() => setTab('feedback')}><IconMessages size={15} />学生评教</button>
        <button className={tab === 'research' ? 'on' : ''} onClick={() => setTab('research')}><IconTarget size={15} />教研项目</button>
      </div>

      {loading ? <Loading text="正在读取评价数据…" /> : null}

      {!loading && tab === 'comments' ? (
        <>
          <div className="teacher-toolbar">
            <Select value={status} onChange={setStatus} options={statusOptions} ariaLabel="评语状态" />
            <span className="muted">待审核 {counts.submitted || 0} · 已通过 {counts.approved || 0} · 已发布 {counts.published || 0} · 已退回 {counts.returned || 0}</span>
          </div>
          <div className="card">
            <div className="table-wrap">
              <table className="tb">
                <thead><tr><th>学生</th><th>班级</th><th>类型</th><th>教师</th><th>状态</th><th>最近修改</th><th /></tr></thead>
                <tbody>
                  {comments.map((c) => (
                    <tr key={c.id}>
                      <td><b>{c.learnerName}</b></td>
                      <td>{c.groupName}</td>
                      <td>{c.type === 'subject' ? c.subject : c.type === 'comprehensive' ? '综合评语' : '班主任评语'}</td>
                      <td>{c.authorName || '教师'}</td>
                      <td><span className={`pill ${STATUS[c.status]?.tone || ''}`}>{STATUS[c.status]?.label || c.status}</span></td>
                      <td>{fmt(c.updatedAt)}</td>
                      <td><button className="btn ghost mini" onClick={() => setReview(c)}>审核 / 查看</button></td>
                    </tr>
                  ))}
                  {!comments.length ? <tr><td colSpan={7} className="muted">当前筛选下没有评语。</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {!loading && tab === 'feedback' ? (
        <div className="special-admin-grid">
          {feedback.map((c) => (
            <article className="card special-admin-card" key={c.id}>
              <div className="special-admin-head">
                <span className={`special-icon ${c.status === 'open' ? 'ok' : ''}`}><IconMessages size={19} /></span>
                <div className="grow">
                  <h3>{c.title}</h3>
                  <div className="special-meta"><span className="pill pen">{c.groupName}</span><span className="pill">{c.subject}</span><span className={`pill ${c.status === 'open' ? 'ok' : ''}`}>{c.status === 'open' ? '进行中' : '已结束'}</span></div>
                </div>
              </div>
              <p className="special-summary">教师：{c.teacherName || '未知'} · 收到 {c.responseCount} 份匿名反馈 · 最少 {c.minResponses} 份展示汇总。</p>
              <div className="special-foot">
                <span className="muted">{fmt(c.createdAt)}</span>
                <button className="btn ghost mini" onClick={() => setResults(c)}>查看汇总</button>
              </div>
            </article>
          ))}
          {!feedback.length ? <div className="card empty-state"><b>还没有评教活动</b><p className="muted">教师在教师工作台发起后，这里会出现汇总入口。</p></div> : null}
        </div>
      ) : null}

      {!loading && tab === 'research' ? (
        <div className="card">
          <div className="table-wrap">
            <table className="tb">
              <thead><tr><th>教研主题</th><th>学科</th><th>负责人</th><th>活动</th><th>资源</th><th>状态</th><th>创建时间</th></tr></thead>
              <tbody>
                {research.map((p) => (
                  <tr key={p.id}>
                    <td><b>{p.title}</b><br /><span className="muted">{p.description || '暂无简介'}</span></td>
                    <td>{p.subject || '综合'}</td>
                    <td>{p.leadName || '教师'}</td>
                    <td>{p.activityCount}</td>
                    <td>{p.resourceCount || 0}</td>
                    <td><span className={`pill ${p.status === 'active' ? 'ok' : ''}`}>{p.status === 'active' ? '进行中' : p.status}</span></td>
                    <td>{fmt(p.createdAt)}</td>
                  </tr>
                ))}
                {!research.length ? <tr><td colSpan={7} className="muted">还没有教研项目。</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {review ? <CommentReview item={review} onClose={() => setReview(null)} onDone={load} /> : null}
      {results ? <AdminFeedbackResults campaign={results} onClose={() => setResults(null)} /> : null}
    </>
  );
}
