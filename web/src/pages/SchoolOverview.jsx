import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { ErrBox, Loading, PageHead, Select, useToast } from '../components.jsx';
import {
  IconCheckCircle, IconMessages, IconSchool, IconTeacher,
} from '../icons.jsx';
import McpSummaryCard from './McpSummaryCard.jsx';
import AppCredentialSummaryCard from './AppCredentialSummaryCard.jsx';
import ResourceSummaryCard from './ResourceSummaryCard.jsx';

const pct = (v) => (v == null ? '暂无' : `${v}%`);

export default function SchoolOverview({ onOpenEvaluation, onOpenStaff, onOpenMcp, onOpenAppCredential, onOpenSection }) {
  const toast = useToast();
  const [schools, setSchools] = useState([]);
  const [schoolId, setSchoolId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (id) => {
    setLoading(true);
    setError('');
    try {
      setData(await api.adminOverview(id ? { schoolId: id } : {}));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    api.school().then((out) => {
      if (!alive) return;
      const list = out.schools || [];
      setSchools(list);
      setSchoolId((cur) => (cur && list.some((s) => s.id === cur) ? cur : (list[0]?.id || '')));
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => { load(schoolId); }, [schoolId, load]);

  if (loading && !data) return <Loading text="正在读取学校数据…" />;

  const m = data?.learning || {};
  const comments = data?.comments || {};
  const feedback = data?.feedback || {};
  const research = data?.research || {};

  return (
    <>
      <PageHead icon={IconSchool} title="学校概览" desc={`${data?.school?.name || '当前学校'} · ${data?.term?.name || '当前学期'}。这里只汇总所选学校的班级、教师与评价教研状态。`}>
        {schools.length > 1 ? (
          <Select
            value={schoolId} onChange={setSchoolId} ariaLabel="选择学校"
            options={schools.map((s) => ({ value: s.id, label: s.name }))}
          />
        ) : null}
        <button className="btn ghost mini" onClick={() => load(schoolId)} disabled={loading}>刷新</button>
      </PageHead>

      {error ? <ErrBox error={error} onRetry={load} /> : null}

      {data ? (
        <>
          <div className="overview-strip">
            <div className="stat"><span>班级</span><b>{data.counts.classes}</b><span>所选学校</span></div>
            <div className="stat"><span>学生</span><b>{data.counts.students}</b><span>在校人数</span></div>
            <div className="stat"><span>教师</span><b>{data.counts.teachers}</b><span>在职账号</span></div>
            <div className="stat"><span>待审核评语</span><b>{comments.submitted || 0}</b><span>需要管理员处理</span></div>
          </div>

          <div className="overview-strip report-stats">
            <div className="stat"><span>完成课时</span><b>{m.lessonsDone}</b><span>本学期累计</span></div>
            <div className="stat"><span>练习</span><b>{m.practiceTotal} 题</b><span>{pct(m.accuracy) === '暂无' ? '暂无正确率' : `正确率 ${pct(m.accuracy)}`}</span></div>
            <div className="stat"><span>课外阅读</span><b>{m.readingChapters} 章</b><span>提问 {m.questionsAsked} 次</span></div>
            <div className="stat"><span>待消化错题</span><b>{m.mistakesOpen}</b><span>全校合计</span></div>
          </div>

          <ResourceSummaryCard onOpen={onOpenSection} showTeaching={false} />

          <McpSummaryCard onOpen={onOpenMcp} />

          <AppCredentialSummaryCard onOpen={onOpenAppCredential} />

          <div className="grid2 school-overview-grid">
            <section className="card">
              <div className="card-head"><h3>学期评语</h3><span className="muted">{data.term?.name || '当前学期'}</span></div>
              <div className="pill-row">
                <span className="pill">草稿 {comments.draft || 0}</span>
                <span className="pill pen">待审核 {comments.submitted || 0}</span>
                <span className="pill ok">已通过 {comments.approved || 0}</span>
                <span className="pill ok">已发布 {comments.published || 0}</span>
                <span className="pill warn">已退回 {comments.returned || 0}</span>
              </div>
              <p className="hint">评语由教师起草，管理员审核通过后才能发布给学生和家长。</p>
              <div className="form-actions">
                <button className="btn pri mini" onClick={onOpenEvaluation}><IconCheckCircle size={14} />去评价中心</button>
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h3>学生评教</h3><span className="muted">匿名反馈</span></div>
              <div className="report-stats slim">
                <div className="stat"><span>进行中</span><b>{feedback.open || 0}</b><span>开放中的活动</span></div>
                <div className="stat"><span>活动总数</span><b>{feedback.total || 0}</b><span>本学期</span></div>
                <div className="stat"><span>收到反馈</span><b>{feedback.responses || 0}</b><span>匿名提交</span></div>
              </div>
              <p className="hint">达到教师设置的最小样本后，教师和管理员才能看到汇总。</p>
              <div className="form-actions">
                <button className="btn ghost mini" onClick={onOpenEvaluation}><IconMessages size={14} />查看评教汇总</button>
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h3>教研协作</h3><span className="muted">共备 · 观课 · 复盘 · 沉淀</span></div>
              <div className="report-stats slim">
                <div className="stat"><span>教研项目</span><b>{research.projects || 0}</b><span>进行中 {research.active || 0}</span></div>
                <div className="stat"><span>教研活动</span><b>{research.activities || 0}</b><span>累计记录</span></div>
                <div className="stat"><span>资源沉淀</span><b>{research.resources || 0}</b><span>链接 / 文件 / 记录</span></div>
              </div>
            </section>

            <section className="card">
              <div className="card-head"><h3>班级与教师</h3><span className="muted">教学管理</span></div>
              <div className="report-stats slim">
                <div className="stat"><span>班级</span><b>{data.counts.classes}</b><span>教学班</span></div>
                <div className="stat"><span>学生</span><b>{data.counts.students}</b><span>分班管理</span></div>
                <div className="stat"><span>教师</span><b>{data.counts.teachers}</b><span>任课账号</span></div>
              </div>
              <div className="form-actions">
                <button className="btn ghost mini" onClick={onOpenStaff}><IconTeacher size={14} />管理教师任课</button>
              </div>
            </section>
          </div>
        </>
      ) : null}
    </>
  );
}
