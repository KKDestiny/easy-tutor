import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { Loading, Modal, PageHead, ThemeToggle } from '../components.jsx';
import { IconBookOpen, IconLogout, IconSchool, IconUsers } from '../icons.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';

export default function Researcher() {
  const nav = useNavigate();
  const staff = auth.staff;
  const [data, setData] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.researcherOverview().then(setData).catch((e) => {
      if (e.status === 401) { auth.clear(); nav('/teacher/login', { replace: true }); return; }
      setError(e.message);
    });
  }, [nav]);

  async function openSchool(id) {
    try { setDetail(await api.researcherSchool(id)); }
    catch (e) { setError(e.message); }
  }

  function logout() {
    api.logout().catch(() => {});
    auth.clear();
    nav('/teacher/login', { replace: true });
  }

  if (!data && !error) return <div className="center"><Loading text="正在读取区域数据…" /></div>;

  return (
    <div className="wrap researcher-wrap">
      <header className="kid-top">
        <div className="logo"><BrandLockup size={34} /></div>
        <span className="grade"><IconSchool size={14} />区域教研</span>
        <div className="spacer" />
        <ThemeToggle />
        <span className="muted">{staff?.name || '教研员'}</span>
        <button className="iconbtn" onClick={logout} aria-label="退出区域教研" title="退出"><IconLogout size={17} /></button>
      </header>

      <PageHead icon={IconSchool} title="区域教研" desc={data?.note || '只展示授权学校的聚合数据，不包含学生个人信息与评教原始回答。'} />

      {error ? <div className="card"><p className="err">{error}</p></div> : null}
      {data ? (
        <>
          <div className="overview-strip report-stats">
            <div className="stat"><span>学校</span><b>{data.totals.schools}</b><span>授权范围</span></div>
            <div className="stat"><span>学生</span><b>{data.totals.students}</b><span>聚合人数</span></div>
            <div className="stat"><span>教师</span><b>{data.totals.teachers}</b><span>在职账号</span></div>
            <div className="stat"><span>已发布评语</span><b>{data.totals.publishedComments}</b><span>当前学期与历史累计</span></div>
          </div>

          <section className="card">
            <div className="card-head"><h3>学校概览</h3><span className="muted">点击学校查看班级与学科结构</span></div>
            <div className="table-wrap">
              <table className="tb">
                <thead><tr><th>学校</th><th>班级</th><th>学生</th><th>教师</th><th>已发布评语</th><th>评教反馈</th><th>教研项目</th><th /></tr></thead>
                <tbody>
                  {data.schools.map((s) => (
                    <tr key={s.id}>
                      <td><b>{s.name}</b><br /><span className="muted">{s.code || s.id}</span></td>
                      <td>{s.classCount}</td>
                      <td>{s.studentCount}</td>
                      <td>{s.teacherCount}</td>
                      <td>{s.publishedComments}</td>
                      <td>{s.feedbackResponses}</td>
                      <td>{s.researchProjects}</td>
                      <td><button className="btn ghost mini" onClick={() => openSchool(s.id)}>查看</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="privacy-note">
            <b>区域视角边界</b>
            <span>教研员与督导默认只看到学校、班级、学科与聚合数量。进入课堂观察需要学校明确授权，不能查看学生姓名、评语正文或评教原始回答。</span>
          </div>
        </>
      ) : null}

      {detail ? (
        <Modal wide title={detail.school.name} onClose={() => setDetail(null)}>
          <div className="grid2">
            <section className="card" style={{ margin: 0 }}>
              <div className="card-head"><h3>班级结构</h3><span className="muted">{detail.classes.length} 个</span></div>
              {detail.classes.map((g) => (
                <div className="row" key={g.id}>
                  <span className="subject-ic"><IconUsers size={15} /></span>
                  <span className="grow"><b>{g.name}</b><br /><span className="muted">{g.grade || '未设置年级'}</span></span>
                  <span className="pill">{g.studentCount} 人</span>
                </div>
              ))}
              {!detail.classes.length ? <p className="muted">还没有班级。</p> : null}
            </section>
            <section className="card" style={{ margin: 0 }}>
              <div className="card-head"><h3>学科任课</h3><span className="muted">{detail.subjects.length} 个学科</span></div>
              {detail.subjects.map((s) => (
                <div className="row" key={s.subject}>
                  <span className="subject-ic"><IconBookOpen size={15} /></span>
                  <span className="grow"><b>{s.subject || '未设置学科'}</b></span>
                  <span className="pill pen">{s.teachers} 条任课</span>
                </div>
              ))}
              {!detail.subjects.length ? <p className="muted">还没有任课安排。</p> : null}
            </section>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
