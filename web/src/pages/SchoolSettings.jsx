import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import {
  Loading, Modal, PageHead, useToast,
} from '../components.jsx';
import { IconCalendar, IconCheckCircle, IconPlus, IconSchool } from '../icons.jsx';

const fmt = (d) => (d ? new Date(d).toLocaleDateString('zh-CN') : '未设置');

export default function SchoolSettings() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [termForm, setTermForm] = useState({ name: '', startDate: '', endDate: '', isCurrent: false });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.school();
      setData(out);
      setName(out.school?.name || '');
    } catch (e) { toast(e.message); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  async function saveSchool() {
    if (!name.trim()) { toast('学校名称不能为空'); return; }
    setBusy(true);
    try {
      await api.updateSchool({ name: name.trim() });
      toast('学校名称已保存');
      load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function createTerm() {
    if (!termForm.name.trim()) { toast('请填写学期名称'); return; }
    setBusy(true);
    try {
      await api.createSchoolTerm(termForm);
      toast('学期已创建');
      setTermOpen(false);
      setTermForm({ name: '', startDate: '', endDate: '', isCurrent: false });
      load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function makeCurrent(id) {
    setBusy(true);
    try {
      await api.setCurrentTerm(id);
      toast('当前学期已切换');
      load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading text="正在读取学校设置…" />;

  return (
    <>
      <PageHead icon={IconSchool} title="学校设置" desc="维护学校名称和学期。当前学期用于教师任课、评语、评教和教学报告。">
        <button className="btn ghost mini" onClick={load} disabled={busy}>刷新</button>
      </PageHead>

      <section className="card">
        <div className="card-head"><h3>学校信息</h3></div>
        <label className="f"><span>学校名称</span>
          <input className="i" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </label>
        <div className="form-actions">
          <button className="btn pri" onClick={saveSchool} disabled={busy}>保存学校名称</button>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h3>学期</h3>
          <button className="btn ghost mini" onClick={() => setTermOpen(true)}><IconPlus size={14} />新增学期</button>
        </div>
        <p className="hint">创建新学期后，请把学习者在读班级、教师任课与评价活动归入对应学期。当前学期只保留一个。</p>
        <div className="table-wrap">
          <table className="tb">
            <thead><tr><th>学期</th><th>开始</th><th>结束</th><th>状态</th><th /></tr></thead>
            <tbody>
              {data.terms.map((t) => (
                <tr key={t.id}>
                  <td><b>{t.name}</b></td>
                  <td>{t.startDate || '未设置'}</td>
                  <td>{t.endDate || '未设置'}</td>
                  <td>{t.isCurrent ? <span className="pill ok">当前学期</span> : <span className="muted">历史学期</span>}</td>
                  <td>{!t.isCurrent ? <button className="btn ghost mini" onClick={() => makeCurrent(t.id)} disabled={busy}><IconCalendar size={13} />设为当前</button> : <IconCheckCircle size={15} style={{ color: 'var(--ok)' }} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {termOpen ? (
        <Modal title="新增学期" onClose={() => setTermOpen(false)}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setTermOpen(false)}>取消</button><button className="btn pri mini" onClick={createTerm} disabled={busy}>{busy ? '创建中…' : '创建学期'}</button></div>}>
          <label className="f"><span>学期名称</span><input className="i" value={termForm.name} onChange={(e) => setTermForm({ ...termForm, name: e.target.value })} placeholder="如：2026-2027 学年第二学期" maxLength={80} /></label>
          <div className="field-pair">
            <label className="f"><span>开始日期</span><input className="i" type="date" value={termForm.startDate} onChange={(e) => setTermForm({ ...termForm, startDate: e.target.value })} /></label>
            <label className="f"><span>结束日期</span><input className="i" type="date" value={termForm.endDate} onChange={(e) => setTermForm({ ...termForm, endDate: e.target.value })} /></label>
          </div>
          <div className="pkg-option">
            <div><b>设为当前学期</b><span>开启后，教师工作台和评价活动默认进入这个学期。</span></div>
            <button type="button" className={`switch${termForm.isCurrent ? ' on' : ''}`} role="switch" aria-checked={termForm.isCurrent} aria-label="设为当前学期" onClick={() => setTermForm({ ...termForm, isCurrent: !termForm.isCurrent })}><span /></button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
