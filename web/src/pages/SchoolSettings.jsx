import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import { IconCalendar, IconCheckCircle, IconPlus, IconSchool } from '../icons.jsx';

export default function SchoolSettings({ onSchoolChanged }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  // 页面级选择：正在查看哪一所学校。没有全局“切换学校”状态。
  const [selectedId, setSelectedId] = useUiState('schoolsettings:selected', '');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [termForm, setTermForm] = useState({ name: '', startDate: '', endDate: '', isCurrent: false });
  const [schoolOpen, setSchoolOpen] = useState(false);
  const [schoolForm, setSchoolForm] = useState({ name: '', code: '', termName: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.school();
      setData(out);
      setSelectedId((cur) => (cur && out.schools?.some((s) => s.id === cur) ? cur : (out.schools?.[0]?.id || '')));
    } catch (e) { toast(e.message); }
    finally { setLoading(false); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const selected = data?.schools?.find((s) => s.id === selectedId) || data?.schools?.[0] || null;
  const schoolTerms = (data?.terms || []).filter((t) => t.schoolId === selected?.id);

  useEffect(() => {
    setName(selected?.name || '');
    setCode(selected?.code || '');
  }, [selected?.id, selected?.name, selected?.code]);

  async function saveSchool() {
    if (!selected) return;
    if (!name.trim()) { toast('学校名称不能为空'); return; }
    setBusy(true);
    try {
      await api.updateSchool({ schoolId: selected.id, name: name.trim(), code: code.trim() });
      toast('学校信息已保存');
      await load();
      onSchoolChanged?.();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function createTerm() {
    if (!termForm.name.trim()) { toast('请填写学期名称'); return; }
    setBusy(true);
    try {
      await api.createSchoolTerm({ ...termForm, schoolId: selected?.id });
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

  async function createSchool() {
    if (!schoolForm.name.trim()) { toast('请填写学校名称'); return; }
    setBusy(true);
    try {
      await api.createSchool({
        name: schoolForm.name.trim(),
        code: schoolForm.code.trim(),
        termName: schoolForm.termName.trim(),
      });
      toast('学校已创建');
      setSchoolOpen(false);
      setSchoolForm({ name: '', code: '', termName: '' });
      await load();
      onSchoolChanged?.();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  if (loading) return <Loading text="正在读取学校设置…" />;

  return (
    <>
      <PageHead icon={IconSchool} title="学校设置" desc="维护学校列表与各校学期。学生、教师在创建时指定所属学校；各校的评语、评教与教研数据相互独立。">
        <button className="btn ghost mini" onClick={load} disabled={busy}>刷新</button>
      </PageHead>

      <section className="card">
        <div className="card-head">
          <h3>学校列表</h3>
          <button className="btn ghost mini" onClick={() => setSchoolOpen(true)} disabled={busy}><IconPlus size={14} />新增学校</button>
        </div>
        <div className="school-list">
          {data.schools.map((s) => (
            <button
              key={s.id} type="button"
              className={`school-row${s.id === selected?.id ? ' on' : ''}`}
              onClick={() => setSelectedId(s.id)}
            >
              <span className="subject-ic"><IconSchool size={16} /></span>
              <span className="grow">
                <b>{s.name}</b>
                <small>{s.code || '未设置编码'} · {s.classCount} 个班级 · {s.studentCount} 名学生 · {s.teacherCount} 位教师</small>
              </span>
              {s.id === selected?.id ? <span className="pill ok"><IconCheckCircle size={13} />正在查看</span> : null}
            </button>
          ))}
          {!data.schools.length ? <p className="muted">还没有学校。</p> : null}
        </div>
      </section>

      {selected ? (
        <>
          <section className="card">
            <div className="card-head"><h3>学校信息</h3><span className="muted">{selected.name}</span></div>
            <label className="f"><span>学校名称</span>
              <input className="i" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            </label>
            <label className="f"><span>学校编码</span>
              <input className="i" value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} placeholder="选填，用于区域报表识别" />
            </label>
            <div className="form-actions">
              <button className="btn pri" onClick={saveSchool} disabled={busy}>保存学校信息</button>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h3>学期</h3>
              <button className="btn ghost mini" onClick={() => setTermOpen(true)}><IconPlus size={14} />新增学期</button>
            </div>
            <p className="hint">当前查看：{selected.name}。每个学校有自己的当前学期；教师任课、评语与评教都按所属学校的学期进行。</p>
            <div className="table-wrap">
              <table className="tb">
                <thead><tr><th>学期</th><th>开始</th><th>结束</th><th>状态</th><th /></tr></thead>
                <tbody>
                  {schoolTerms.map((t) => (
                    <tr key={t.id}>
                      <td><b>{t.name}</b></td>
                      <td>{t.startDate || '未设置'}</td>
                      <td>{t.endDate || '未设置'}</td>
                      <td>{t.isCurrent ? <span className="pill ok">当前学期</span> : <span className="muted">历史学期</span>}</td>
                      <td>{!t.isCurrent ? <button className="btn ghost mini" onClick={() => makeCurrent(t.id)} disabled={busy}><IconCalendar size={13} />设为当前</button> : <IconCheckCircle size={15} style={{ color: 'var(--ok)' }} />}</td>
                    </tr>
                  ))}
                  {!schoolTerms.length ? <tr><td colSpan={5} className="muted">这所学校还没有学期。</td></tr> : null}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      {schoolOpen ? (
        <Modal title="新增学校" onClose={() => setSchoolOpen(false)}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setSchoolOpen(false)}>取消</button><button className="btn pri mini" onClick={createSchool} disabled={busy}>{busy ? '创建中…' : '创建学校'}</button></div>}>
          <label className="f"><span>学校名称</span><input className="i" value={schoolForm.name} onChange={(e) => setSchoolForm({ ...schoolForm, name: e.target.value })} placeholder="如：梅州市实验小学" maxLength={80} /></label>
          <label className="f"><span>学校编码</span><input className="i" value={schoolForm.code} onChange={(e) => setSchoolForm({ ...schoolForm, code: e.target.value })} placeholder="选填，用于区域报表识别" maxLength={40} /></label>
          <label className="f"><span>首个学期</span><input className="i" value={schoolForm.termName} onChange={(e) => setSchoolForm({ ...schoolForm, termName: e.target.value })} placeholder="留空则按当前学年自动创建" maxLength={80} /></label>
          <p className="hint">新学校会创建自己的当前学期。学生和教师创建时指定所属学校，各校数据互不混入。</p>
        </Modal>
      ) : null}

      {termOpen ? (
        <Modal title={`新增学期 · ${selected?.name || ''}`} onClose={() => setTermOpen(false)}
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setTermOpen(false)}>取消</button><button className="btn pri mini" onClick={createTerm} disabled={busy}>{busy ? '创建中…' : '创建学期'}</button></div>}>
          <label className="f"><span>学期名称</span><input className="i" value={termForm.name} onChange={(e) => setTermForm({ ...termForm, name: e.target.value })} placeholder="如：2026-2027 学年第二学期" maxLength={80} /></label>
          <div className="field-pair">
            <label className="f"><span>开始日期</span><input className="i" type="date" value={termForm.startDate} onChange={(e) => setTermForm({ ...termForm, startDate: e.target.value })} /></label>
            <label className="f"><span>结束日期</span><input className="i" type="date" value={termForm.endDate} onChange={(e) => setTermForm({ ...termForm, endDate: e.target.value })} /></label>
          </div>
          <div className="pkg-option">
            <div><b>设为当前学期</b><span>开启后，这所学校的教师工作台和评价活动默认进入这个学期。</span></div>
            <button type="button" className={`switch${termForm.isCurrent ? ' on' : ''}`} role="switch" aria-checked={termForm.isCurrent} aria-label="设为当前学期" onClick={() => setTermForm({ ...termForm, isCurrent: !termForm.isCurrent })}><span /></button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
