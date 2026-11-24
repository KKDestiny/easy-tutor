import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { ErrBox, Loading, Meter, Modal, PageHead, ThemeToggle, useToast } from '../components.jsx';
import {
  IconArrowUpRight, IconAudit, IconBookMarked, IconChevronRight,
  IconDashboard, IconLamp, IconLibrary, IconLogout, IconMessages, IconModel,
  IconMonitor, IconNotebook, IconPlus, IconReport, IconTrash, IconUsage, IconUsers, SubjectIcon,
} from '../icons.jsx';
import ModelSettings from './ModelSettings.jsx';
import Usage from './Usage.jsx';
import ReadingLib from './ReadingLib.jsx';

const SECTIONS = [
  { key: 'dash', label: '概览', icon: IconDashboard, group: '教学' },
  { key: 'learners', label: '用户管理', icon: IconUsers, group: '教学' },
  { key: 'prep', label: '备课', icon: IconNotebook, group: '教学' },
  { key: 'qa', label: '问答记录', icon: IconMessages, group: '教学' },
  { key: 'reports', label: '周期报告', icon: IconReport, group: '教学' },
  { key: 'content', label: '教材管理', icon: IconBookMarked, group: '内容' },
  { key: 'readinglib', label: '课外书管理', icon: IconLibrary, group: '内容' },
  { key: 'usage', label: 'AI 用量', icon: IconUsage, group: '内容' },
  { key: 'settings', label: '大模型设置', icon: IconModel, group: '系统' },
  { key: 'audit', label: '审计日志', icon: IconAudit, group: '系统' },
];
const NAV_GROUPS = ['教学', '内容', '系统'];

export default function Parent() {
  const nav = useNavigate();
  const toast = useToast();
  const [section, setSection] = useState('dash');
  const [learners, setLearners] = useState([]);
  const [lid, setLid] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadLearners = useCallback(async () => {
    try {
      const list = await api.learners();
      setLearners(list);
      setLid((cur) => cur || list[0]?.id || null);
    } catch (e) {
      if (e.status === 401) { auth.clear(); nav('/parent/login', { replace: true }); return; }
      setError(e);
    } finally { setLoading(false); }
  }, [nav]);

  useEffect(() => { loadLearners(); }, [loadLearners]);

  function logout() { auth.clear(); nav('/parent/login', { replace: true }); }

  async function impersonate(learnerId) {
    try {
      const out = await api.switchLearner(learnerId);
      auth.set({ token: out.token, role: 'learner', learner: out.learner });
      nav('/kid');
    } catch (e) { toast(e.message); }
  }

  const learner = learners.find((l) => l.id === lid);
  const active = SECTIONS.find((s) => s.key === section) || SECTIONS[0];

  if (loading) return <div className="center"><Loading text="正在读取本机数据…" /></div>;

  return (
    <div className="admin">
      <aside className="pside">
        <div className="side-brand">
          <span className="brandmark"><IconLampMark /></span>
          <span className="side-brand-text"><b>小灯学习台</b><small>管理后台</small></span>
        </div>

        <nav className="side-nav" aria-label="后台导航">
          {NAV_GROUPS.map((group) => (
            <div className="side-group" key={group}>
              <span className="side-group-label">{group}</span>
              {SECTIONS.filter((s) => s.group === group).map((s) => {
                const Icon = s.icon;
                return (
                  <button
                    key={s.key}
                    className={section === s.key ? 'on' : ''}
                    aria-current={section === s.key ? 'page' : undefined}
                    onClick={() => setSection(s.key)}
                    title={s.label}
                  >
                    <Icon size={17} />
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="side-foot">
          <span className="side-note">数据仅存本机</span>
          <span className="side-rule" />
          <span className="side-note">家庭私有部署</span>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-top">
          <div className="crumb">
            <span>管理后台</span>
            <IconChevronRight size={13} />
            <b>{active.label}</b>
          </div>
          <div className="spacer" />
          <button className="btn ghost mini kidlink" aria-label="进入孩子端" onClick={() => {
            const id = lid || learners[0]?.id;
            if (id) impersonate(id); else nav('/pair');
          }}>
            <IconMonitor size={15} />
            <span>孩子端</span>
            <IconArrowUpRight size={14} />
          </button>
          <span className="admin-user">
            <span className="avatar sm">管</span>
            <span>家长管理员</span>
          </span>
          <ThemeToggle />
          <button className="iconbtn" onClick={logout} aria-label="退出管理后台" title="退出">
            <IconLogout size={17} />
          </button>
        </header>

        <main className="admin-content">
          {error ? <ErrBox error={error} onRetry={loadLearners} /> : null}

          {section === 'dash' && (
            <Dash learners={learners} onPair={async (id) => {
              try { const out = await api.pairCode(id); toast(`配对码 ${out.code}(10 分钟内有效)`); } catch (e) { toast(e.message); }
            }} onImpersonate={impersonate} onPick={(id) => { setLid(id); setSection('prep'); }} />
          )}
          {section === 'learners' && learner && (
            <Learners learners={learners} learner={learner} lid={lid} setLid={setLid}
              onSaved={loadLearners} onAdd={async (body) => {
                try { await api.createLearner(body); await loadLearners(); toast('学习者已创建'); }
                catch (e) { toast(e.message); }
              }} />
          )}
          {section === 'content' && learner && <Content learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {section === 'readinglib' && <ReadingLib />}
          {section === 'prep' && learner && <Prep learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {section === 'qa' && learner && <QA learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {section === 'reports' && learner && <Reports learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {section === 'usage' && <Usage />}
          {section === 'settings' && <ModelSettings />}
          {section === 'audit' && <Audit />}
        </main>
      </div>
    </div>
  );
}

function IconLampMark() {
  return <IconLamp size={21} />;
}

/* ---------------- 概览 ---------------- */
function Dash({ learners, onPair, onImpersonate, onPick }) {
  const totalMinutes = learners.reduce((sum, l) => sum + (Number(l.dailyLimit) || 0), 0);
  const subjectCount = new Set(
    learners.flatMap((l) => (l.subjects || []).filter((s) => s.on !== false).map((s) => s.key)),
  ).size;

  return (
    <>
      <PageHead
        icon={IconDashboard}
        title="概览"
        desc="查看每个孩子的学习设置，快速进入备课、孩子端或配对流程。所有数据仅保存在本机。"
      />

      <div className="overview-strip">
        <div className="stat"><span>学习者</span><b>{learners.length}</b><span>本机账号</span></div>
        <div className="stat"><span>每日总时长</span><b>{totalMinutes} 分钟</b><span>所有孩子合计</span></div>
        <div className="stat"><span>已启用科目</span><b>{subjectCount}</b><span>跨年级去重</span></div>
      </div>

      <div className="learner-grid">
        {learners.map((l) => {
          const enabled = (l.subjects || []).filter((s) => s.on !== false);
          return (
            <article className="card learner-card" key={l.id}>
              <div className="learner-card-top">
                <span className="avatar lg">{l.initial}</span>
                <div className="grow learner-id">
                  <h3>{l.name}</h3>
                  <span>{[l.grade, `${l.term}册`, l.edition].filter(Boolean).join(' · ')}</span>
                </div>
                <span className="pill pen">{enabled.length} 科</span>
              </div>
              <div className="kvline">
                <span>每日使用限额</span>
                <b>{l.dailyLimit} 分钟</b>
              </div>
              <div className="subject-dots" aria-label="已启用科目">
                {enabled.slice(0, 6).map((s) => (
                  <span className="subject-dot" key={s.key} title={s.label}>
                    <SubjectIcon name={s.key} size={14} />
                    {s.label}
                  </span>
                ))}
              </div>
              <div className="action-row">
                <button className="btn pri mini" onClick={() => onPick(l.id)}>查看备课</button>
                <button className="btn ghost mini" onClick={() => onImpersonate(l.id)}>孩子视角</button>
                <button className="btn ghost mini" onClick={() => onPair(l.id)}>生成配对码</button>
              </div>
            </article>
          );
        })}
      </div>

      {learners.length === 0 ? (
        <div className="card empty-state">
          <span className="empty-icon"><IconUsers size={22} /></span>
          <b>还没有学习者</b>
          <p className="muted">先到「用户管理」添加一个孩子，再为这个年级导入教材。</p>
        </div>
      ) : null}
    </>
  );
}

/* ---------------- 用户管理 ---------------- */
function Learners({ learners, learner, lid, setLid, onSaved, onAdd }) {
  const toast = useToast();
  const [limit, setLimit] = useState(learner.dailyLimit);
  const [subjects, setSubjects] = useState(learner.subjects);
  const [grade, setGrade] = useState(learner.grade);
  const [term, setTerm] = useState(learner.term);
  const [edition, setEdition] = useState(learner.edition);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ name: '', grade: '一年级', term: '上', edition: '人教版', dailyLimit: 30 });

  useEffect(() => {
    setLimit(learner.dailyLimit); setSubjects(learner.subjects);
    setGrade(learner.grade); setTerm(learner.term); setEdition(learner.edition);
  }, [learner.id, learner.dailyLimit, learner.subjects, learner.grade, learner.term, learner.edition]);

  async function save() {
    try {
      await api.patchLearner(learner.id, {
        dailyLimit: Number(limit), subjects, grade, term, edition,
      });
      toast('已保存(写入审计日志)');
      onSaved();
    } catch (e) { toast(e.message); }
  }

  return (
    <>
      <PageHead
        icon={IconUsers}
        title="用户管理"
        desc="按孩子设置年级、学期、教材版本、每日使用时长与科目开关。改动即时生效并写入审计日志。"
      >
        <button className="btn pri mini" onClick={() => setShowAdd(true)}>
          <IconPlus size={15} /> 添加学习者
        </button>
      </PageHead>

      <div className="learner-tabs" role="tablist" aria-label="选择学习者">
        {learners.map((l) => (
          <button
            key={l.id}
            role="tab"
            aria-selected={l.id === lid}
            className={l.id === lid ? 'on' : ''}
            onClick={() => setLid(l.id)}
          >
            <span className="avatar xs">{l.initial}</span>
            <span><b>{l.name}</b><small>{l.grade}</small></span>
          </button>
        ))}
      </div>

      <div className="profile-grid">
        <section className="card">
          <div className="card-head">
            <h3>学籍与使用时长</h3>
            <span className="muted">{learner.name}</span>
          </div>
          <label className="f"><span>年级</span>
            <select className="i" value={grade} onChange={(e) => setGrade(e.target.value)}>
              {['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三', '高一', '高二', '高三'].map((g) => <option key={g}>{g}</option>)}
            </select>
          </label>
          <div className="field-pair">
            <label className="f"><span>学期</span>
              <select className="i" value={term} onChange={(e) => setTerm(e.target.value)}>
                <option value="上">上册</option><option value="下">下册</option>
              </select>
            </label>
            <label className="f"><span>教材版本</span>
              <select className="i" value={edition} onChange={(e) => setEdition(e.target.value)}>
                {['人教版', '北师大版', '苏教版'].map((v) => <option key={v}>{v}</option>)}
              </select>
            </label>
          </div>
          <p className="hint">统编科目（语文、道德与法治、思想政治、历史）固定使用统编版；教材本身在「教材管理」的公共课本库中维护。</p>
          <label className="f"><span>每日使用限额</span>
            <span className="input-suffix">
              <input className="i" type="number" min={5} max={240} value={limit}
                onChange={(e) => setLimit(e.target.value)} />
              <em>分钟 / 日</em>
            </span>
          </label>
          <p className="hint">按学习台的实际使用时长累计，每分钟记一次，达到上限会提醒孩子休息。</p>
          <div className="form-actions">
            <button className="btn pri" onClick={save}>保存设置</button>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h3>科目与教材</h3>
            <span className="muted">{subjects.filter((s) => s.on !== false).length} / {subjects.length} 已开启</span>
          </div>
          <div className="subject-list">
            {subjects.map((s, i) => (
              <div className="subject-row" key={s.key}>
                <span className="subject-ic"><SubjectIcon name={s.key} size={17} /></span>
                <div className="grow">
                  <b>{s.label}</b>
                  <span className="muted">{s.on !== false ? '教材与练习可见' : '已从孩子端隐藏'}</span>
                </div>
                <button
                  className={`switch${s.on !== false ? ' on' : ''}`}
                  role="switch"
                  aria-checked={s.on !== false}
                  aria-label={`${s.on !== false ? '关闭' : '开启'}${s.label}`}
                  onClick={() => {
                    const next = [...subjects];
                    next[i] = { ...s, on: !(s.on !== false) };
                    setSubjects(next);
                  }}
                ><span /></button>
              </div>
            ))}
          </div>
          <p className="hint">新增孩子默认开启语文、数学。其他科目可在这里打开，导入对应教材后即可学习。</p>
        </section>
      </div>

      {showAdd && (
        <Modal title="添加学习者" onClose={() => setShowAdd(false)}
          footer={<div className="modal-actions">
            <button className="btn ghost mini" onClick={() => setShowAdd(false)}>取消</button>
            <button className="btn pri mini" onClick={async () => { await onAdd(form); setShowAdd(false); }}>创建</button>
          </div>}>
          <label className="f"><span>姓名</span><input className="i" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="孩子的名字或昵称" /></label>
          <div className="field-pair">
            <label className="f"><span>年级</span>
              <select className="i" value={form.grade} onChange={(e) => setForm({ ...form, grade: e.target.value })}>
                {['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三', '高一', '高二', '高三'].map((g) => <option key={g}>{g}</option>)}
              </select>
            </label>
            <label className="f"><span>学期</span>
              <select className="i" value={form.term} onChange={(e) => setForm({ ...form, term: e.target.value })}>
                <option value="上">上册</option><option value="下">下册</option>
              </select>
            </label>
          </div>
          <label className="f"><span>教材版本</span>
            <select className="i" value={form.edition} onChange={(e) => setForm({ ...form, edition: e.target.value })}>
              {['人教版', '北师大版', '苏教版'].map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
          <p className="hint">统编科目固定使用统编版；教材本身在「教材管理」的公共课本库中维护。</p>
          <label className="f"><span>每日使用限额</span>
            <span className="input-suffix">
              <input className="i" type="number" min={5} max={240} value={form.dailyLimit}
                onChange={(e) => setForm({ ...form, dailyLimit: e.target.value })} />
              <em>分钟 / 日</em>
            </span>
          </label>
          <p className="hint">这里限的是使用时长，不是 Token 数量。系统每分钟累计一次，达到上限会提醒休息。</p>
        </Modal>
      )}
    </>
  );
}

/* ---------------- 备课 ---------------- */
function Prep({ learner, learners, lid, setLid }) {
  const toast = useToast();
  const [lessons, setLessons] = useState([]);
  const [subject, setSubject] = useState('');
  const [selected, setSelected] = useState(null);
  const [card, setCard] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const list = await api.prepLessons(learner.id);
      setLessons(list);
      const first = list.find((x) => x.subject === subject) || list[0];
      if (!selected && first) setSelected(first.id);
    } catch (e) { toast(e.message); }
  }, [learner.id, subject, toast, selected]);

  useEffect(() => { setSelected(null); setCard(null); }, [learner.id]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!selected) { setCard(null); return; }
    api.prepCard(learner.id, selected).then((c) => { setCard(c); setNote(c.note || ''); })
      .catch(() => { setCard(null); setNote(''); });
  }, [selected, learner.id]);

  const subjects = [...new Set(lessons.map((l) => l.subject))];
  const shown = lessons.filter((l) => !subject || l.subject === subject);

  async function generate() {
    setBusy(true);
    try {
      const out = await api.prepGenerate(learner.id, selected);
      const fresh = await api.prepCard(learner.id, selected);
      setCard(fresh); setNote(fresh.note || '');
      toast(out.warning
        ? `模型生成失败，已回退本地模板：${out.warning}`.slice(0, 180)
        : `备课卡已生成(${out.generatedBy === 'llm' ? '模型' : '本地模板'}),引用 ${out.validation.verified.length} 条已核对`);
      await load();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function saveNote() {
    try { await api.prepNote(learner.id, selected, note); toast('备注已保存'); }
    catch (e) { toast(e.message); }
  }

  const c = card?.card;

  return (
    <>
      <PageHead
        icon={IconNotebook}
        title="备课"
        desc="按学习者、学科、单元和课时查看教学目标、重难点、教学流程与讲解分寸。引用内容会逐条核对。"
      />
      <div className="chips" style={{ marginBottom: 8 }}>
        {learners.map((l) => <button key={l.id} className={l.id === lid ? 'on' : ''} onClick={() => setLid(l.id)}>{l.name}</button>)}
      </div>
      <div className="chips" style={{ marginBottom: 10 }}>
        <button className={!subject ? 'on' : ''} onClick={() => setSubject('')}>全部学科</button>
        {subjects.map((s) => <button key={s} className={subject === s ? 'on' : ''} onClick={() => setSubject(s)}>{s}</button>)}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px,260px) minmax(0,1fr)', gap: 14, alignItems: 'start' }}
        className="prep-grid">
        <div className="card" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
          <div className="card-head"><h3>本册目录</h3><span className="muted">{shown.filter((x) => x.status !== 'none').length}/{shown.length} 已备</span></div>
          {[...new Set(shown.map((x) => `${x.book} · ${x.unit}`))].map((group) => {
            const list = shown.filter((x) => `${x.book} · ${x.unit}` === group);
            return (
            <div key={group}>
              <div className="muted" style={{ padding: '8px 0 2px', fontWeight: 700 }}>{group}</div>
              {list.map((l) => (
                <button key={l.id} className={`tocrow${selected === l.id ? ' on' : ''}`}
                  style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 8, border: 'none', background: selected === l.id ? 'var(--pen-tint)' : 'none', color: selected === l.id ? 'var(--pen-deep)' : 'var(--ink)', padding: '7px 8px', borderRadius: 8, textAlign: 'left', fontSize: '.86rem' }}
                  onClick={() => setSelected(l.id)}>
                  <span>{l.no} {l.title}</span>
                  <span className={`pill ${l.status === 'verified' ? 'ok' : l.status === 'draft' ? 'warn' : ''}`}>
                    {l.status === 'verified' ? '已备' : l.status === 'draft' ? '待核对' : '未备'}
                  </span>
                </button>
              ))}
            </div>
          );})}
        </div>

        <div>
          {!selected && <div className="card muted">选择左侧一节课。</div>}
          {selected && !c && (
            <div className="card">
              <p>这节课还没有备课卡。</p>
              <button className="btn pri" onClick={generate} disabled={busy}>{busy ? '生成中…' : '生成备课卡'}</button>
            </div>
          )}
          {c && (
            <>
              <div className="card">
                <div className="card-head">
                  <h3>{c.meta.subject} · {c.meta.lesson}</h3>
                  <span className="pill pen">{c.meta.pages}</span>
                </div>
                <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.72rem' }}>
                  生成方式:{card.generatedBy === 'llm' ? '模型' : '本地模板'} · {new Date(card.generatedAt).toLocaleString()}
                </div>
                <div className="ai" style={{ marginTop: 10 }}><b>目标(一句话)</b><br />{c.objective}</div>
                {c.personalized && (
                  <div className="card" style={{ background: 'var(--ok-tint)', margin: 0 }}>
                    <b>按孩子备课</b>
                    <div className="muted" style={{ marginTop: 4 }}>可能卡在:{c.personalized.likely_block}</div>
                    <div className="muted">要回扣:{(c.personalized.review_back || []).join(';')}</div>
                  </div>
                )}
                <div style={{ marginTop: 12 }}>
                  {[['知识', c.goals.knowledge], ['能力', c.goals.ability], ['素养', c.goals.literacy]].map(([k, v]) => (
                    <div className="goal" key={k}><span className="k">{k}</span><span>{v}</span></div>
                  ))}
                  <div className="goal"><span className="k">重点</span><span>{c.key_point}</span></div>
                  <div className="goal"><span className="k">难点</span><span>{c.difficulty}</span></div>
                </div>
              </div>

              <div className="card">
                <div className="card-head"><h3>建议教学方式</h3><span className="muted">共 {c.total_minutes} 分钟 · 讲引导不讲答案</span></div>
                <div className="flowline">
                  {c.flow.map((f) => (
                    <span key={f.stage}><b>{f.stage}</b><em>{f.minutes} 分钟</em>{f.how}</span>
                  ))}
                </div>
                {[['讲解分寸', c.tone_rules], ['常见误区', c.mistakes], ['家长自检', c.parent_selfcheck]].map(([title, arr]) => (
                  <div key={title} style={{ marginTop: 10 }}>
                    <b style={{ fontSize: '.86rem' }}>{title}</b>
                    {(arr || []).map((x, i) => <div className="muted" key={i}>· {x}</div>)}
                  </div>
                ))}
              </div>

              <div className="card">
                <div className="card-head">
                  <h3>引用核对</h3>
                  <span className={`pill ${card.status === 'verified' ? 'ok' : 'warn'}`}>
                    {card.status === 'verified' ? '全部已核对' : '有引用待核对'}
                  </span>
                </div>
                {card.citations.map((cite, i) => (
                  <div className="row" key={i}>
                    <span className="grow">
                      <span className="pill pen" style={{ marginRight: 6 }}>{cite.kind === 'textbook' ? cite.page : cite.ref}</span>
                      <span className="muted">{cite.quote}</span>
                    </span>
                    <span className={`pill ${cite.reason?.includes('找不到') || cite.reason?.includes('没有') ? 'warn' : 'ok'}`}>
                      {cite.reason?.includes('找不到') || cite.reason?.includes('没有') ? '待核对' : '已核对'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="card">
                <div className="card-head"><h3>我的备注</h3></div>
                <textarea className="i" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如:孩子昨天在「末尾补零」上卡住,明天重点看这一步…" />
                <div className="chips" style={{ marginTop: 10 }}>
                  <button className="btn pri mini" onClick={saveNote}>保存备注</button>
                  <button className="btn ghost mini" onClick={generate} disabled={busy}>{busy ? '生成中…' : '重新生成'}</button>
                  <button className="btn ghost mini" onClick={() => window.print()}>打印</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------------- 问答记录 ---------------- */
function QA({ learner, learners, lid, setLid }) {
  const [rows, setRows] = useState([]);
  const [subject, setSubject] = useState('');
  useEffect(() => {
    api.qaList(learner.id).then(setRows).catch(() => setRows([]));
  }, [learner.id]);
  const shown = rows.filter((r) => !subject || r.subject === subject);
  return (
    <>
      <PageHead
        icon={IconMessages}
        title="问答记录"
        desc="查看孩子问过的问题和老师的答复。记录只保存在这台设备上。"
      />
      <div className="chips" style={{ marginBottom: 8 }}>
        {learners.map((l) => <button key={l.id} className={l.id === lid ? 'on' : ''} onClick={() => setLid(l.id)}>{l.name}</button>)}
        <span style={{ width: 12 }} />
        <button className={!subject ? 'on' : ''} onClick={() => setSubject('')}>全部科目</button>
        {[...new Set(rows.map((r) => r.subject).filter(Boolean))].map((s) => (
          <button key={s} className={subject === s ? 'on' : ''} onClick={() => setSubject(s)}>{s}</button>
        ))}
      </div>
      {shown.length === 0 && (
        <div className="card empty-state">
          <span className="empty-icon"><IconMessages size={22} /></span>
          <b>还没有提问记录</b>
          <p className="muted">孩子在「问老师」里提问后，问题与答复会出现在这里。</p>
        </div>
      )}
      {shown.map((q) => (
        <div className="card" key={q.id}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <b>{learner.name} 问:</b><span>{q.question}</span>
            {q.subject ? <span className="pill pen">{q.subject}</span> : null}
          </div>
          <div className="ai" style={{ marginTop: 8 }}>
            <b>老师:</b> <span dangerouslySetInnerHTML={{ __html: q.answer.html }} />
            {q.answer.cite ? <span className="cite">引用:{q.answer.cite}</span> : null}
          </div>
          <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.72rem' }}>
            {new Date(q.createdAt).toLocaleString()} · {q.lessonTitle ? `课时 · ${q.lessonTitle}` : '自由提问'}
          </div>
        </div>
      ))}
    </>
  );
}

/* ---------------- 周期报告 ---------------- */
function Reports({ learner, learners, lid, setLid }) {
  const [period, setPeriod] = useState('week');
  const [data, setData] = useState(null);
  useEffect(() => {
    api.report(learner.id, period).then(setData).catch(() => setData(null));
  }, [learner.id, period]);
  return (
    <>
      <PageHead
        icon={IconReport}
        title="周期报告"
        desc="按天、周、月或学期汇总课时、练习、错题与课外阅读情况。"
      />
      <div className="chips" style={{ marginBottom: 10 }}>
        {learners.map((l) => <button key={l.id} className={l.id === lid ? 'on' : ''} onClick={() => setLid(l.id)}>{l.name}</button>)}
        <span style={{ width: 12 }} />
        {[['day', '每天'], ['week', '每周'], ['month', '每月'], ['term', '近一学期']].map(([k, label]) => (
          <button key={k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{label}</button>
        ))}
      </div>
      {!data && <div className="card muted">生成中…</div>}
      {data && (
        <>
          <div className="overview-strip report-stats">
            <div className="stat"><span>完成课时</span><b>{data.metrics.lessonsDone}</b><span>按目录推进</span></div>
            <div className="stat"><span>练习</span><b>{data.metrics.practiceTotal} 题</b><span>{data.metrics.accuracy == null ? '本期暂无数据' : `正确率 ${data.metrics.accuracy}%`}</span></div>
            <div className="stat"><span>错题</span><b>{data.metrics.mistakesOpen}</b><span>累计待消化 · 本期新增 {data.metrics.wrongNew}</span></div>
            <div className="stat"><span>课外阅读</span><b>{data.metrics.readingChapters} 章</b><span>提问 {data.metrics.questionsAsked} 次</span></div>
          </div>
          <div className="card">
            <div className="card-head"><h3>各科进度</h3></div>
            {data.books.map((b) => (
              <div className="row" key={b.subject}>
                <span style={{ width: 56 }}>{b.subject}</span>
                <Meter value={(b.done_lessons / Math.max(1, b.total_lessons)) * 100} tone="ok" />
                <span className="pill pen">{b.done_lessons}/{b.total_lessons}</span>
              </div>
            ))}
          </div>
          <div className="card">
            <b>自动汇总</b>
            <p>{data.summary}</p>
            <p className="muted">{data.note}</p>
            <p className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.72rem' }}>
              {new Date(data.since).toLocaleString()} → {new Date(data.until).toLocaleString()}
            </p>
          </div>
        </>
      )}
    </>
  );
}

/* ---------------- 审计 ---------------- */
function Audit() {
  const [rows, setRows] = useState([]);
  useEffect(() => { api.audit().then(setRows).catch(() => setRows([])); }, []);
  return (
    <>
      <PageHead
        icon={IconAudit}
        title="审计日志"
        desc="授权变更、学习动作与系统事件按时间倒序排列。"
      />
      <div className="card table-card">
        <table className="tb">
          <thead><tr><th>时间</th><th>谁</th><th>学习者</th><th>事件</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap', fontFamily: 'var(--mono)', fontSize: '.72rem' }}>{new Date(e.createdAt).toLocaleString()}</td>
                <td>{e.actor}</td>
                <td>{e.learnerName || '无'}</td>
                <td><span className="event-type">{e.type}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------------- 教材管理(公共课本库) ---------------- */
const LIB_VERSIONS = ['人教版', '统编版', '北师大版', '苏教版'];
const VERSION_SUBJECTS = {
  '统编版': new Set(['语文', '道德与法治', '思想政治', '历史']),
  '北师大版': new Set(['数学']),
  '苏教版': new Set(['数学', '科学']),
};
const libOffered = (subject, edition) => {
  if (subject.unified) return true;
  const set = VERSION_SUBJECTS[edition];
  return !set || set.has(subject.key);
};

function Content() {
  const toast = useToast();
  const [edition, setEdition] = useState('人教版');
  const [lib, setLib] = useState(null);
  const [detail, setDetail] = useState(null);   // 已导入的教材详情
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [imp, setImp] = useState(null);         // 导入预填 {grade,term,subject,edition}

  const load = useCallback(() => {
    api.library(edition).then(setLib).catch((e) => toast(e.message));
  }, [edition, toast]);
  useEffect(() => { load(); }, [load]);

  async function openBook(book, grade, subject) {
    try {
      const full = await api.textbookDetail(book.id);
      setDetail({ ...full, grade, subject });
      setRenaming(false);
      setNameDraft('');
    } catch (e) { toast(e.message); }
  }

  async function renameBook() {
    if (!detail) return;
    const title = nameDraft.trim();
    if (!title) { toast('教材名称不能为空'); return; }
    setSavingName(true);
    try {
      const out = await api.renameTextbook(detail.id, title);
      setDetail((d) => (d ? { ...d, title: out.title } : d));
      setRenaming(false);
      toast('教材名称已更新');
      load();
    } catch (e) {
      toast(e.message);
    } finally {
      setSavingName(false);
    }
  }

  async function removeBook() {
    if (!detail) return;
    if (!window.confirm(`删除「${detail.title}」?课时与孩子进度会一并删除。`)) return;
    try {
      await api.deleteTextbook(detail.id);
      setDetail(null); load(); toast('已从课本库删除');
    } catch (e) { toast(e.message); }
  }

  if (!lib) return <Loading text="正在读取课本库…" />;

  return (
    <>
      <PageHead
        icon={IconBookMarked}
        title="教材管理"
        desc="课本按年级、科目、版本和册次存放在公共库，不属于某个孩子。全一册在上下两个学期都可见。"
      />

      <div className="mxbar">
        <div className="seg">
          {LIB_VERSIONS.map((v) => (
            <button key={v} className={v === edition ? 'on' : ''} onClick={() => setEdition(v)}>{v}</button>
          ))}
        </div>
        <span className="pill pen">每格：上 / 下 / 全</span>
        <div className="spacer" style={{ flex: 1 }} />
        <div className="coverage">
          <span className="cov">覆盖 <b>{lib.coverage.covered}/{lib.coverage.applicable}</b> 个年级科目</span>
          <div className="covbar"><i style={{ width: `${Math.round((lib.coverage.covered / Math.max(1, lib.coverage.applicable)) * 100)}%` }} /></div>
        </div>
        <a className="btn ghost mini" style={{ textDecoration: 'none' }}
          href="https://basic.smartedu.cn/tchMaterial" target="_blank" rel="noopener noreferrer">
          教材来源：智慧教育平台 <IconArrowUpRight size={13} />
        </a>
      </div>

      <div className="mxwrap">
        <table className="lmx">
          <thead>
            <tr>
              <th>年级 / 册次</th>
              {lib.subjects.map((s) => (
                <th key={s.key} title={s.unified ? '统编科目,全国统一使用统编版' : ''}>{s.key}{s.unified ? <span className="unib">统编</span> : null}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lib.grades.map((g, gi) => {
              const stageStart = gi === 0 || lib.grades[gi - 1].stage !== g.stage;
              return (
                <tr key={g.key} className={stageStart ? 'stage-start' : ''}>
                  <th>{g.key}<small>{g.stage}</small></th>
                  {lib.subjects.map((s) => {
                    if ((s.from && g.n < s.from) || (s.to && g.n > s.to) || !libOffered(s, edition)) {
                      return <td key={s.key}><span className="slot3 na">无</span></td>;
                    }
                    const cell = lib.cells[`${g.key}|${s.key}`] || {};
                    const terms = cell['全'] ? ['全'] : (cell['上'] || cell['下'] ? ['上', '下'] : ['上', '下', '全']);
                    return (
                      <td key={s.key} className="cellwrap">
                        {terms.map((term) => {
                          const b = cell[term];
                          const cls = b ? (b.status === 'ready' ? 'ok' : 'pending') : 'missing';
                          return (
                            <button
                              key={term}
                              className={`slot3 ${cls}`}
                              title={`${g.key}${term}册 · ${s.key}`}
                              onClick={() => (b
                                ? openBook(b, g.key, s.key)
                                : setImp({ grade: g.key, term, subject: s.key, edition: s.unified ? '统编版' : edition, unified: s.unified }))}
                            >
                              <span className="tm">{term}</span>
                              <span className="st">{b ? `${b.totalLessons}课` : <IconPlus size={12} />}</span>
                            </button>
                          );
                        })}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ marginTop: 8 }}>
        规则:已有“全”则只显示全;已有上或下则不再显示全;两者不可并存。统编科目(语文/道法/思政/历史)固定使用统编版。
      </p>

      {imp && (
        <ImportBook
          prefill={imp}
          onClose={() => setImp(null)}
          onDone={() => { setImp(null); load(); }}
        />
      )}

      {detail && (
        <Modal title={`${detail.grade}${detail.term}册 · ${detail.subject}`} onClose={() => setDetail(null)}
          footer={<div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <a className="btn pri mini" style={{ textDecoration: 'none' }} href={`/read/${detail.id}`} target="_blank" rel="noopener noreferrer">
              阅读教材 <IconArrowUpRight size={14} />
            </a>
            <span className="grow" />
            <button className="btn ghost mini danger" onClick={removeBook}><IconTrash size={14} /> 删除这本</button>
            <button className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button>
          </div>}>
          <div className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.74rem' }}>{detail.edition} · {detail.grade}{detail.term}册 · {detail.subject}</div>
          <div className="row">
            <span className="muted">教材名称</span><span className="grow" />
            {renaming ? (
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', maxWidth: '72%' }}>
                <input
                  className="i"
                  style={{ width: 'min(260px, 42vw)' }}
                  value={nameDraft}
                  autoFocus
                  maxLength={120}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') renameBook();
                    if (e.key === 'Escape') setRenaming(false);
                  }}
                />
                <button className="btn pri mini" style={{ flex: 'none', whiteSpace: 'nowrap' }} onClick={renameBook} disabled={savingName}>{savingName ? '保存中…' : '保存'}</button>
                <button className="btn ghost mini" style={{ flex: 'none', whiteSpace: 'nowrap' }} onClick={() => setRenaming(false)}>取消</button>
              </span>
            ) : (
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', maxWidth: '70%', minWidth: 0 }}>
                <span style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={detail.title}>{detail.title}</span>
                <button
                  className="btn ghost mini"
                  style={{ flex: 'none', whiteSpace: 'nowrap' }}
                  onClick={() => { setNameDraft(detail.title); setRenaming(true); }}
                >
                  修改
                </button>
              </span>
            )}
          </div>
          <div className="row"><span className="muted">课时</span><span className="grow" /><b>{detail.totalLessons}</b></div>
          <div className="row"><span className="muted">来源</span><span className="grow" /><span>{detail.source === 'seed' ? '内置示例' : detail.source === 'smartedu' ? '智慧教育平台' : detail.source === 'url' ? 'PDF 直链' : '上传'}</span></div>
          <div className="row">
            <span className="muted">原始链接</span><span className="grow" />
            <span style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {detail.sourceUrl ? (
                <a href={detail.sourceUrl} target="_blank" rel="noopener noreferrer" title={detail.sourceUrl}>{detail.sourceUrl}</a>
              ) : detail.pdfUrl ? (
                <a href={detail.pdfUrl} target="_blank" rel="noopener noreferrer" title={detail.pdfUrl}>{detail.pdfUrl}</a>
              ) : <span className="muted">本地文件上传（无链接）</span>}
            </span>
          </div>
          {detail.pdfUrl && detail.pdfUrl !== detail.sourceUrl ? (
            <div className="row">
              <span className="muted">PDF 地址</span><span className="grow" />
              <span style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <a href={detail.pdfUrl} target="_blank" rel="noopener noreferrer" title={detail.pdfUrl}>{detail.pdfUrl}</a>
              </span>
            </div>
          ) : null}
          <div className="row"><span className="muted">导入时间</span><span className="grow" /><span>{new Date(detail.importedAt).toLocaleString()}</span></div>
          <div style={{ marginTop: 8, fontWeight: 700 }}>目录</div>
          <div style={{ maxHeight: 260, overflow: 'auto', border: '1px solid var(--rule)', borderRadius: 8, padding: 8, marginTop: 6 }}>
            {detail.toc.map((u) => (
              <div key={u.u} style={{ marginBottom: 6 }}>
                <b style={{ fontSize: '.84rem' }}>{u.u}</b>
                {u.ls.map((l) => (
                  <div key={l.no + l.t} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '.78rem', color: 'var(--ink2)', paddingLeft: 8 }}>
                    <span>{l.no} {l.t}</span><span>{l.p}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

function ImportBook({ prefill, onClose, onDone }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [pageUrl, setPageUrl] = useState('');
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  async function doPreview() {
    if (!file && !url.trim() && !pageUrl.trim()) {
      toast('请选择文件,或填平台页面链接 / PDF 直链'); return;
    }
    setBusy(true); setPreview(null);
    try {
      let out;
      if (file) {
        const fd = new FormData();
        fd.append('kind', 'textbook');
        fd.append('file', file);
        out = await api.previewFile(fd);
      } else if (pageUrl.trim()) {
        out = await api.previewUrl({ kind: 'textbook', pageUrl: pageUrl.trim() });
      } else {
        out = await api.previewUrl({ kind: 'textbook', url: url.trim() });
      }
      setPreview(out);
      if (!title.trim()) {
        const guess = out.resolved?.title || out.filename?.replace(/\.[^.]+$/, '');
        if (guess) setTitle(guess);
      }
      const n = (out.toc || []).reduce((a, u) => a + u.ls.length, 0);
      toast(out.resolved
        ? `已从平台解析:${out.resolved.title}(${out.totalPages} 页 · ${n} 节课)`
        : `解析完成:${out.totalPages} 页 · ${n} 节课`);
    } catch (e) { toast(e.data?.hint || e.message); }
    finally { setBusy(false); }
  }

  async function commit() {
    setBusy(true);
    try {
      const out = await api.commitImport({
        jobId: preview.jobId,
        grade: prefill.grade, term: prefill.term, subject: prefill.subject, edition: prefill.edition,
        title: title.trim() || undefined, version: prefill.edition,
      });
      toast(`已入库:${out.grade}${out.term}册 · ${out.subject}(${out.totalLessons} 课)`);
      onDone();
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally { setBusy(false); }
  }

  return (
    <Modal title={`导入 ${prefill.grade}${prefill.term}册 · ${prefill.subject}${prefill.unified ? '(统编版)' : ''}`} onClose={onClose}
      footer={<div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost mini" onClick={onClose}>取消</button>
        <button className="btn pri mini" onClick={doPreview} disabled={busy}>{busy ? '解析中…' : '解析预览'}</button>
        {preview ? <button className="btn ok mini" onClick={commit} disabled={busy}>确认入库</button> : null}
      </div>}>
      <div className="row"><span className="muted">版本</span><span className="grow" />
        <b>{prefill.edition}</b>
        {prefill.unified ? <span className="pill pen">统编科目 · 全国统一</span> : null}
      </div>
      <div className="row"><span className="muted">册次</span><span className="grow" />
        <span>{prefill.term === '全' ? '全一册(上下学期都可见)' : `${prefill.term}册`}</span>
      </div>
      {prefill.unified ? (
        <p className="muted" style={{ margin: '2px 0 8px' }}>
          语文 / 道德与法治 / 思想政治 / 历史 全国统一使用统编版,不受上方版本选择影响。
        </p>
      ) : null}
      <label className="f"><span>书名</span><input className="i" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="留空自动使用平台书名/文件名" /></label>
      <label className="f"><span>平台链接</span>
        <input className="i" value={pageUrl}
          onChange={(e) => { setPageUrl(e.target.value); if (e.target.value) { setFile(null); setUrl(''); } }}
          placeholder="https://basic.smartedu.cn/tchMaterial/detail?…contentId=…" />
      </label>
      <p className="muted" style={{ margin: '2px 0 6px' }}>
        粘贴平台教材详情页链接,系统会自动找到真实 PDF 并下载解析(无需登录)。
      </p>
      <label className="f"><span>PDF 直链</span>
        <input className="i" value={url}
          onChange={(e) => { setUrl(e.target.value); if (e.target.value) { setFile(null); setPageUrl(''); } }}
          placeholder="https://…/book.pdf(文件直链,仍可用)" />
      </label>
      <label className="f"><span>本地文件</span>
        <input className="i" type="file" accept=".pdf,.docx,.doc,.txt,.md"
          onChange={(e) => { setFile(e.target.files?.[0] || null); if (e.target.files?.[0]) { setUrl(''); setPageUrl(''); } }} />
      </label>
      {preview?.resolved ? (
        <div className="row"><span className="muted">已解析</span><span className="grow" />
          <b>{preview.resolved.title}</b><span className="pill ok">PDF 已找到</span>
        </div>
      ) : null}
      <p className="muted">教材可在<a href="https://basic.smartedu.cn/tchMaterial" target="_blank" rel="noopener noreferrer">国家中小学智慧教育平台</a>查找;页面链接会自动解析成 PDF,也可以直接上传文件或填 PDF 直链。</p>
      {preview && (
        <div style={{ marginTop: 8 }}>
          <div className="muted">共 {preview.totalPages} 页 · {preview.method}</div>
          <div style={{ maxHeight: 180, overflow: 'auto', border: '1px solid var(--rule)', borderRadius: 8, padding: 8, marginTop: 6 }}>
            {preview.toc.map((u) => (
              <div key={u.u} style={{ marginBottom: 4 }}>
                <b style={{ fontSize: '.82rem' }}>{u.u}</b>
                {u.ls.map((l) => (
                  <div key={l.no + l.t} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '.76rem', color: 'var(--ink2)', paddingLeft: 8 }}>
                    <span>{l.no} {l.t}</span><span>{l.p}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
