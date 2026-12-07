import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrBox, Loading, Modal, PageHead, Select, useToast } from '../components.jsx';
import {
  IconSun, IconPlus, IconTrash, IconPencil, IconVideo, IconSparkles,
  IconUpload, IconRefresh, IconCheck,
} from '../icons.jsx';

const TYPE_LABEL = { travel: '旅游', outdoor: '户外活动', school: '学校活动', other: '其他' };
const STATUS_LABEL = { planning: '规划中', ongoing: '进行中', done: '已完成' };
const STATUS_CLASS = { planning: '', ongoing: 'pen', done: 'ok' };
const CATEGORY_LABEL = { transport: '交通', hotel: '住宿', spot: '景点·活动', meal: '餐饮', free: '自由', other: '其他' };
const CATEGORY_EMOJI = { transport: '🚄', hotel: '🏨', spot: '📍', meal: '🍜', free: '🌳', other: '📌' };
const CAPTION_STYLE_LABEL = { moments: '朋友圈文案', journal: '游记长文', diary: '孩子视角日记' };

function fmtDay(date) {
  if (!date) return '';
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/* ================= 列表 ================= */
export default function Activities() {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState('');
  const [formModal, setFormModal] = useState(null); // { id? } 创建/编辑

  const load = useCallback(() => {
    api.activities().then((d) => setList(d.activities || [])).catch((e) => setError(e));
  }, []);
  useEffect(load, [load]);

  if (error) return <ErrBox error={error} onRetry={load} />;
  if (!list) return <Loading />;

  if (openId) {
    return <ActivityDetail id={openId} onBack={() => { setOpenId(''); load(); }} />;
  }

  return (
    <>
      <PageHead icon={IconSun} title="活动" desc="记录家庭的户外活动、旅游、学校活动：规划行程，按天记录照片视频与感想，AI 帮你写文案、剪视频。">
        <button type="button" className="btn pri mini" onClick={() => setFormModal({ id: '' })}>
          <IconPlus size={14} />新建活动
        </button>
      </PageHead>
      {list.length ? (
        <div className="act-list">
          {list.map((a) => (
            <button type="button" key={a.id} className="act-card" onClick={() => setOpenId(a.id)}>
              <span className={`pill ${STATUS_CLASS[a.status] || ''}`}>{STATUS_LABEL[a.status] || a.status}</span>
              <b className="act-card-title">{a.title}</b>
              <span className="act-card-meta">{TYPE_LABEL[a.type] || a.type}{a.location ? ` · ${a.location}` : ''}</span>
              <span className="act-card-meta muted">{a.startDate ? `${fmtDay(a.startDate)}${a.endDate && a.endDate !== a.startDate ? ` – ${fmtDay(a.endDate)}` : ''}` : '日期未定'}</span>
              <span className="act-card-stats">
                {a.dayCount ? `${a.dayCount} 天 · ` : ''}{a.mediaCount ? `${a.mediaCount} 个照片视频 · ` : ''}{a.logCount ? `${a.logCount} 条记录` : ''}
                {!a.dayCount && !a.mediaCount && !a.logCount ? '还没有内容' : ''}
              </span>
              {a.participants?.length ? (
                <span className="act-card-people">{a.participants.map((p) => p.name).filter(Boolean).slice(0, 4).join(' · ')}</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : (
        <div className="media-empty">
          <span className="empty-icon"><IconSun size={22} /></span>
          <b>还没有活动记录</b>
          <p className="muted">创建一个活动来规划行程、按天记录照片视频，结束后让 AI 生成游记文案和活动视频。</p>
        </div>
      )}
      {formModal ? (
        <ActivityFormModal id={formModal.id}
          onClose={() => setFormModal(null)}
          onDone={(created) => { setFormModal(null); load(); if (created?.id) setOpenId(created.id); }} />
      ) : null}
    </>
  );
}

/* ================= 新建/编辑表单 ================= */
function ActivityFormModal({ id, onClose, onDone }) {
  const toast = useToast();
  const editing = Boolean(id);
  const [title, setTitle] = useState('');
  const [type, setType] = useState('travel');
  const [status, setStatus] = useState('planning');
  const [location, setLocation] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [description, setDescription] = useState('');
  const [participants, setParticipants] = useState([]); // [{kind,id?,name}]
  const [others, setOthers] = useState('');
  const [learners, setLearners] = useState([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(editing);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.learners().catch(() => []),
      editing ? api.activityFull(id).catch(() => null) : Promise.resolve(null),
    ]).then(([kids, full]) => {
      if (!alive) return;
      setLearners(kids || []);
      if (full?.activity) {
        const a = full.activity;
        setTitle(a.title); setType(a.type); setStatus(a.status);
        setLocation(a.location); setStartDate(a.startDate); setEndDate(a.endDate);
        setDescription(a.description);
        setParticipants(a.participants.filter((p) => p.kind === 'learner'));
        setOthers(a.participants.filter((p) => p.kind !== 'learner').map((p) => p.name).join('、'));
      }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, editing]);

  const toggleLearner = (kid) => {
    setParticipants((cur) => (cur.some((p) => p.id === kid.id)
      ? cur.filter((p) => p.id !== kid.id)
      : [...cur, { kind: 'learner', id: kid.id, name: kid.name }]));
  };

  async function submit() {
    if (!title.trim()) { toast('活动名称不能为空'); return; }
    setBusy(true);
    const otherNames = others.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean);
    const body = {
      title: title.trim(), type, status, location: location.trim(),
      startDate, endDate, description: description.trim(),
      participants: [...participants, ...otherNames.map((name) => ({ kind: 'parent', name }))],
    };
    try {
      const out = editing ? await api.updateActivity(id, body) : await api.createActivity(body);
      toast(editing ? '已保存' : '活动已创建');
      onDone(out);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={editing ? '编辑活动' : '新建活动'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy || loading} onClick={submit}>
          {busy ? '保存中…' : (editing ? '保存' : '创建')}
        </button>
      </div>}>
      {loading ? <Loading /> : (
        <>
          <label className="f"><span>活动名称 *</span>
            <input className="i" value={title} maxLength={120} placeholder="如：五一郊野公园露营"
              onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label className="f"><span>类型</span>
              <Select value={type} onChange={setType} ariaLabel="活动类型"
                options={Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))} />
            </label>
            <label className="f"><span>状态</span>
              <Select value={status} onChange={setStatus} ariaLabel="活动状态"
                options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label className="f"><span>开始日期</span>
              <input className="i" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label className="f"><span>结束日期</span>
              <input className="i" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
          </div>
          <label className="f"><span>地点 / 目的地</span>
            <input className="i" value={location} maxLength={120} placeholder="如：杭州·千岛湖"
              onChange={(e) => setLocation(e.target.value)} />
          </label>
          <label className="f"><span>活动简介</span>
            <textarea className="i" value={description} maxLength={2000} rows={2}
              placeholder="简单记录这次活动的由来或安排"
              onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="f">
            <span>参加的孩子</span>
            <div className="check-list">
              {learners.map((kid) => (
                <button key={kid.id} type="button"
                  className={`check-chip${participants.some((p) => p.id === kid.id) ? ' on' : ''}`}
                  onClick={() => toggleLearner(kid)}>{kid.name}</button>
              ))}
              {!learners.length ? <span className="muted">还没有孩子档案。</span> : null}
            </div>
          </div>
          <label className="f"><span>其他同行家人</span>
            <input className="i" value={others} maxLength={120} placeholder="用顿号分隔，如：妈妈、外公"
              onChange={(e) => setOthers(e.target.value)} />
          </label>
        </>
      )}
    </Modal>
  );
}

/* ================= 详情 ================= */
const TABS = [
  { key: 'itinerary', label: '行程规划' },
  { key: 'records', label: '活动记录' },
  { key: 'gallery', label: '相册' },
  { key: 'ai', label: 'AI 工具' },
];

function ActivityDetail({ id, onBack }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('itinerary');
  const [editModal, setEditModal] = useState(false);

  const load = useCallback(() => {
    api.activityFull(id).then(setData).catch((e) => setError(e));
  }, [id]);
  useEffect(load, [load]);

  if (error) return <ErrBox error={error} onRetry={load} />;
  if (!data) return <Loading />;
  const a = data.activity;

  const setStatus = async (status) => {
    try {
      await api.updateActivity(id, { status });
      load();
    } catch (e) { toast(e.message); }
  };

  return (
    <>
      <PageHead icon={IconSun} title={a.title}
        desc={`${TYPE_LABEL[a.type] || a.type}${a.location ? ` · ${a.location}` : ''}${a.startDate ? ` · ${fmtDay(a.startDate)}${a.endDate && a.endDate !== a.startDate ? ` – ${fmtDay(a.endDate)}` : ''}` : ''}`}>
        <Select value={a.status} onChange={setStatus} ariaLabel="活动状态" className="act-status"
          options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
        <button type="button" className="btn ghost mini" onClick={() => setEditModal(true)}>
          <IconPencil size={14} />编辑
        </button>
        <button type="button" className="btn ghost mini" onClick={onBack}>返回列表</button>
      </PageHead>
      {a.description ? <p className="muted" style={{ margin: '0 0 12px', fontSize: '.84rem' }}>{a.description}</p> : null}
      {a.participants?.length ? (
        <p className="muted" style={{ margin: '0 0 12px', fontSize: '.78rem' }}>
          参与者：{a.participants.map((p) => p.name).join(' · ')}
        </p>
      ) : null}

      <div className="act-tabs">
        {TABS.map((t) => (
          <button key={t.key} type="button"
            className={`act-tab${tab === t.key ? ' on' : ''}`}
            onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {tab === 'itinerary' ? (
        <ItineraryTab data={data} reload={load} />
      ) : tab === 'records' ? (
        <RecordsTab data={data} reload={load} />
      ) : tab === 'gallery' ? (
        <GalleryTab data={data} reload={load} />
      ) : (
        <AiTab data={data} reload={load} />
      )}

      {editModal ? (
        <ActivityFormModal id={id} onClose={() => setEditModal(false)} onDone={() => { setEditModal(false); load(); }} />
      ) : null}
    </>
  );
}

/* ================= 行程规划 ================= */
function ItineraryTab({ data, reload }) {
  const toast = useToast();
  const a = data.activity;
  const days = data.days;
  const itemsByDay = useMemo(() => {
    const m = new Map();
    for (const it of data.items) {
      const key = it.dayId || '__none__';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(it);
    }
    return m;
  }, [data.items]);
  const [itemModal, setItemModal] = useState(null); // { dayId, item? }
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPrefs, setAiPrefs] = useState('');
  const [aiOut, setAiOut] = useState(null);

  const ensureDays = async (n) => {
    // 补足前 n 天的卡片
    let cur = days;
    const created = [];
    while (cur.length < n) {
      const d = await api.createActivityDay(a.id, { dayIndex: cur.length + 1 });
      created.push(d);
      cur = [...cur, d];
    }
    return { cur, created };
  };

  async function runAi() {
    setAiBusy(true);
    try {
      const out = await api.aiActivityItinerary(a.id, { preferences: aiPrefs.trim() });
      setAiOut(out);
      // 应用草稿：按 dayIndex 补天 + 追加条目
      const list = Array.isArray(out.days) ? out.days : [];
      if (!list.length) { toast('AI 没有返回可用的行程'); return; }
      const { cur: dayList } = await ensureDays(Math.max(...list.map((d) => d.dayIndex || 0), days.length));
      const byIndex = new Map(dayList.map((d) => [d.dayIndex, d]));
      for (const d of list) {
        const day = byIndex.get(d.dayIndex);
        if (!day) continue;
        if (d.title && !day.title) await api.updateActivityDay(a.id, day.id, { title: d.title });
        for (const it of (d.items || [])) {
          await api.createActivityItem(a.id, {
            dayId: day.id,
            category: it.category, title: it.title,
            vehicleNo: it.vehicleNo || '', place: it.place || '',
            startTime: it.startTime || '', endTime: it.endTime || '',
            notes: it.notes || '',
          });
        }
      }
      toast(out.source === 'ai' ? 'AI 行程已加入，可逐条调整' : '已按模板生成行程草稿（未配置 AI 时使用）');
      reload();
    } catch (e) { toast(e.message); } finally { setAiBusy(false); }
  }

  async function addDaysByDates() {
    try {
      if (!a.startDate) { toast('先在活动信息里填开始日期'); return; }
      const start = new Date(`${a.startDate}T00:00:00`);
      const end = a.endDate && a.endDate >= a.startDate ? new Date(`${a.endDate}T00:00:00`) : start;
      const n = Math.min(Math.round((end - start) / 86400000) + 1, 30);
      await ensureDays(Math.max(days.length, n));
      toast(`已生成 ${n} 天卡片`);
      reload();
    } catch (e) { toast(e.message); }
  }

  async function removeDay(day) {
    if (!window.confirm(`删除「第${day.dayIndex}天」？里面的行程条目会一并删除，照片和记录保留。`)) return;
    try {
      await api.deleteActivityDay(a.id, day.id);
      reload();
    } catch (e) { toast(e.message); }
  }

  return (
    <div className="act-itinerary">
      <div className="act-toolbar">
        <button type="button" className="btn ghost mini" onClick={addDaysByDates}><IconPlus size={13} />按日期生成每天卡片</button>
        <button type="button" className="btn ghost mini" onClick={() => { setItemModal({ dayId: days[0]?.id || '', item: null }); }}><IconPlus size={13} />添加条目</button>
        <span style={{ flex: 1 }} />
        {aiBusy ? <span className="muted" style={{ fontSize: '.78rem' }}>AI 规划中…</span> : null}
        <button type="button" className="btn pri mini" disabled={aiBusy} onClick={runAi}>
          <IconSparkles size={13} />AI 生成行程
        </button>
      </div>
      <div className="f" style={{ marginTop: 8 }}>
        <input className="i" value={aiPrefs} maxLength={400} placeholder="给 AI 的偏好（可选）：如 孩子喜欢动物、行程轻松、有老人同行"
          onChange={(e) => setAiPrefs(e.target.value)} />
      </div>

      {days.length ? (
        <div className="act-days">
          {days.map((day) => (
            <section key={day.id} className="act-day">
              <header className="act-day-head">
                <b>第{day.dayIndex}天</b>
                <span className="muted">{day.date ? fmtDay(day.date) : '日期未定'}{day.location ? ` · ${day.location}` : ''}{day.weather ? ` · ${day.weather}` : ''}</span>
                {day.title ? <b className="act-day-title">{day.title}</b> : null}
                <span style={{ flex: 1 }} />
                <button type="button" className="btn ghost mini"
                  onClick={() => setItemModal({ dayId: day.id, item: null })}><IconPlus size={12} />加条目</button>
                <button type="button" className="btn ghost mini" title="删除这一天"
                  onClick={() => removeDay(day)}><IconTrash size={12} /></button>
              </header>
              {(itemsByDay.get(day.id) || []).length ? (
                <div className="act-items">
                  {(itemsByDay.get(day.id) || []).map((it) => (
                    <div key={it.id} className={`act-item${it.done ? ' done' : ''}`}>
                      <span className="act-item-icon" title={CATEGORY_LABEL[it.category]}>{CATEGORY_EMOJI[it.category] || '📌'}</span>
                      <span className="act-item-main">
                        <b>{it.title}</b>
                        <small className="muted">
                          {it.category === 'transport' && it.vehicleNo ? `${it.vehicleNo} · ` : ''}
                          {it.departTime && it.arriveTime ? `${it.departTime}–${it.arriveTime} · ` : (it.startTime ? `${it.startTime}${it.endTime ? `–${it.endTime}` : ''} · ` : '')}
                          {it.departPlace ? `${it.departPlace}→${it.arrivePlace} · ` : ''}
                          {it.place ? `${it.place} · ` : ''}
                          {it.bookingNo ? `预订号 ${it.bookingNo} · ` : ''}
                          {it.notes || ''}
                        </small>
                      </span>
                      <button type="button" className={`btn mini ${it.done ? 'ok' : 'ghost'}`} title={it.done ? '已完成' : '标记完成'}
                        onClick={async () => { try { await api.updateActivityItem(a.id, it.id, { done: !it.done }); reload(); } catch (e) { toast(e.message); } }}>
                        <IconCheck size={12} />
                      </button>
                      <button type="button" className="btn ghost mini" title="编辑"
                        onClick={() => setItemModal({ dayId: day.id, item: it })}><IconPencil size={12} /></button>
                      <button type="button" className="btn ghost mini" title="删除"
                        onClick={async () => { try { await api.deleteActivityItem(a.id, it.id); reload(); } catch (e) { toast(e.message); } }}><IconTrash size={12} /></button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted act-day-empty">这一天还没有安排。</p>
              )}
            </section>
          ))}
        </div>
      ) : (
        <p className="muted">还没有行程卡片：点「按日期生成每天卡片」，或直接「AI 生成行程」。</p>
      )}
      {aiOut ? (
        <p className="muted" style={{ fontSize: '.74rem', margin: '8px 0 0' }}>
          上次生成来源：{aiOut.source === 'ai' ? 'AI 模型' : '本地模板（可在系统设置配置 AI 供应商）'}
        </p>
      ) : null}

      {itemModal ? (
        <ItemFormModal activityId={a.id} dayId={itemModal.dayId} item={itemModal.item} days={days}
          onClose={() => setItemModal(null)} onDone={() => { setItemModal(null); reload(); }} />
      ) : null}
    </div>
  );
}

const ITEM_FIELDS = {
  transport: [
    { key: 'vehicleNo', label: '车次 / 航班号' },
    { key: 'departPlace', label: '出发地' },
    { key: 'arrivePlace', label: '到达地' },
    { key: 'departTime', label: '出发时间', type: 'time' },
    { key: 'arriveTime', label: '到达时间', type: 'time' },
    { key: 'seat', label: '座位 / 舱位' },
    { key: 'bookingNo', label: '预订号 / 确认码' },
  ],
  hotel: [
    { key: 'place', label: '酒店 / 住宿名称' },
    { key: 'startTime', label: '入住（日期/时间）' },
    { key: 'endTime', label: '退房（日期/时间）' },
    { key: 'bookingNo', label: '预订号' },
  ],
  spot: [
    { key: 'place', label: '地点' },
    { key: 'startTime', label: '开始', type: 'time' },
    { key: 'endTime', label: '结束', type: 'time' },
    { key: 'bookingNo', label: '门票 / 预约号' },
  ],
  meal: [
    { key: 'place', label: '餐厅 / 地点' },
    { key: 'startTime', label: '时间', type: 'time' },
  ],
  free: [
    { key: 'place', label: '地点' },
    { key: 'startTime', label: '开始', type: 'time' },
    { key: 'endTime', label: '结束', type: 'time' },
  ],
  other: [
    { key: 'place', label: '地点' },
  ],
};

function ItemFormModal({ activityId, dayId, item, days, onClose, onDone }) {
  const toast = useToast();
  const editing = Boolean(item);
  const [category, setCategory] = useState(item?.category || 'spot');
  const [day, setDay] = useState(item?.dayId || dayId || '');
  const [title, setTitle] = useState(item?.title || '');
  const [fields, setFields] = useState(() => {
    const init = {};
    for (const key of ['vehicleNo', 'departPlace', 'arrivePlace', 'departTime', 'arriveTime', 'seat', 'bookingNo', 'place', 'startTime', 'endTime']) {
      init[key] = item?.[key] || '';
    }
    return init;
  });
  const [notes, setNotes] = useState(item?.notes || '');
  const [busy, setBusy] = useState(false);

  const dayOptions = useMemo(() => [
    { value: '', label: '不指定（通用安排）' },
    ...days.map((d) => ({ value: d.id, label: `第${d.dayIndex}天${d.date ? ` · ${fmtDay(d.date)}` : ''}${d.title ? ` · ${d.title}` : ''}` })),
  ], [days]);

  async function submit() {
    if (!title.trim()) { toast('条目标题不能为空'); return; }
    setBusy(true);
    const body = { dayId: day, category, title: title.trim(), notes: notes.trim(), ...fields };
    try {
      if (editing) await api.updateActivityItem(activityId, item.id, body);
      else await api.createActivityItem(activityId, body);
      onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={editing ? '编辑条目' : '添加行程条目'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={submit}>{busy ? '保存中…' : '保存'}</button>
      </div>}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <label className="f"><span>类别</span>
          <Select value={category} onChange={setCategory} ariaLabel="条目类别"
            options={Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label: `${CATEGORY_EMOJI[value]} ${label}` }))} />
        </label>
        <label className="f"><span>所属天</span>
          <Select value={day} onChange={setDay} ariaLabel="所属天" options={dayOptions} />
        </label>
      </div>
      <label className="f"><span>标题 *</span>
        <input className="i" value={title} maxLength={120}
          placeholder={category === 'transport' ? '如：G102 高铁 杭州东→北京南' : '如：海洋公园'}
          onChange={(e) => setTitle(e.target.value)} />
      </label>
      {(ITEM_FIELDS[category] || []).map((f) => (
        <label className="f" key={f.key}><span>{f.label}</span>
          <input className="i" type={f.type === 'time' ? 'text' : 'text'} value={fields[f.key] || ''}
            placeholder={f.type === 'time' ? 'HH:mm 或完整时间' : ''}
            onChange={(e) => setFields((cur) => ({ ...cur, [f.key]: e.target.value }))} />
        </label>
      ))}
      <label className="f"><span>备注</span>
        <textarea className="i" value={notes} maxLength={500} rows={2} onChange={(e) => setNotes(e.target.value)} />
      </label>
    </Modal>
  );
}

/* ================= 活动记录（按天：文字 + 照片视频 + 感想） ================= */
function RecordsTab({ data, reload }) {
  const toast = useToast();
  const a = data.activity;
  const days = data.days;
  const [uploadingDay, setUploadingDay] = useState('');
  const [composer, setComposer] = useState(''); // `${dayKey}:${kind}` 当前展开的输入框
  const [drafts, setDrafts] = useState({}); // { [`${dayKey}:${kind}`]: 文本 }
  const fileRefs = useRef(new Map());

  const upload = async (dayId, files) => {
    if (!files?.length) return;
    setUploadingDay(dayId || '__act__');
    try {
      const form = new FormData();
      for (const f of files) form.append('files', f);
      if (dayId) form.append('dayId', dayId);
      await api.uploadActivityMedia(a.id, form);
      toast(`已上传 ${files.length} 个文件`);
      reload();
    } catch (e) { toast(e.message); } finally { setUploadingDay(''); }
  };

  const saveNotes = async (day, text) => {
    if (text === day.notes) return;
    try {
      await api.updateActivityDay(a.id, day.id, { notes: text });
      toast(`第${day.dayIndex}天记录已保存`);
      reload();
    } catch (e) { toast(e.message); }
  };

  async function submitLog(dayId, kind) {
    const key = `${dayId || '__act__'}:${kind}`;
    const text = (drafts[key] || '').trim();
    if (!text) { toast('先写点内容'); return; }
    try {
      await api.createActivityLog(a.id, { dayId, kind, text, authorKind: 'parent', authorName: '家长' });
      setDrafts((cur) => ({ ...cur, [key]: '' }));
      setComposer('');
      reload();
    } catch (e) { toast(e.message); }
  }

  async function removeLog(log) {
    if (!window.confirm('删除这条记录？')) return;
    try { await api.deleteActivityLog(a.id, log.id); reload(); } catch (e) { toast(e.message); }
  }

  const logsByDay = useMemo(() => {
    const m = new Map();
    for (const l of data.logs) {
      const key = l.dayId || '__act__';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(l);
    }
    return m;
  }, [data.logs]);
  const mediaByDay = useMemo(() => {
    const m = new Map();
    for (const md of data.media) {
      const key = md.dayId || '__act__';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(md);
    }
    return m;
  }, [data.media]);

  const LogComposer = ({ dayId }) => {
    const dayKey = dayId || '__act__';
    return ['log', 'reflection'].map((kind) => {
      const key = `${dayKey}:${kind}`;
      if (composer !== key) return null;
      return (
        <div key={key} className="act-composer">
          <input className="i" autoFocus value={drafts[key] || ''} maxLength={4000}
            placeholder={kind === 'reflection' ? '写一句感想…' : '补充一条记录…'}
            onChange={(e) => setDrafts((cur) => ({ ...cur, [key]: e.target.value }))}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitLog(dayId, kind); } }} />
          <button type="button" className="btn pri mini" onClick={() => submitLog(dayId, kind)}>发布</button>
          <button type="button" className="btn ghost mini" onClick={() => setComposer('')}>取消</button>
        </div>
      );
    });
  };

  const MediaStrip = ({ dayId }) => {
    const list = mediaByDay.get(dayId || '__act__') || [];
    if (!list.length) return null;
    return (
      <div className="act-media-grid">
        {list.map((m) => (
          <span key={m.id} className="act-media-cell">
            {m.kind === 'photo'
              ? <img src={api.activityMediaUrl(a.id, m.id)} alt="" loading="lazy" />
              : <video src={api.activityMediaUrl(a.id, m.id)} preload="metadata" controls />}
          </span>
        ))}
      </div>
    );
  };

  const LogList = ({ dayId }) => {
    const list = (logsByDay.get(dayId || '__act__') || []).filter((l) => l.kind === 'log' || l.kind === 'reflection');
    if (!list.length) return null;
    return (
      <div className="act-logs">
        {list.map((l) => (
          <div key={l.id} className="act-log">
            <span className="act-log-mood">{l.mood || (l.kind === 'reflection' ? '💭' : '📝')}</span>
            <span className="act-log-body">
              <small className="muted">{l.authorName || '家人'} · {new Date(l.createdAt).toLocaleDateString('zh-CN')}</small>
              {l.text}
            </span>
            <button type="button" className="btn ghost mini" title="删除" onClick={() => removeLog(l)}><IconTrash size={11} /></button>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="act-records">
      {days.length ? days.map((day) => (
        <section key={day.id} className="act-day">
          <header className="act-day-head">
            <b>第{day.dayIndex}天</b>
            <span className="muted">{day.date ? fmtDay(day.date) : ''}{day.title ? ` · ${day.title}` : ''}</span>
          </header>
          <textarea className="i act-note" defaultValue={day.notes} maxLength={4000} rows={3}
            placeholder={`第${day.dayIndex}天发生了什么？随手记录，AI 会在生成文案时参考。`}
            onBlur={(e) => saveNotes(day, e.target.value)} />
          <div className="act-day-actions">
            <button type="button" className="btn ghost mini" disabled={uploadingDay === day.id}
              onClick={() => fileRefs.current.get(day.id)?.click()}>
              <IconUpload size={12} />{uploadingDay === day.id ? '上传中…' : '传照片/视频'}
            </button>
            <button type="button" className="btn ghost mini"
              onClick={() => setComposer(`${day.id}:log`)}>加记录</button>
            <button type="button" className="btn ghost mini"
              onClick={() => setComposer(`${day.id}:reflection`)}>写感想</button>
            <input type="file" multiple accept="image/*,video/*" style={{ display: 'none' }}
              ref={(el) => fileRefs.current.set(day.id, el)}
              onChange={(e) => { upload(day.id, e.target.files); e.target.value = ''; }} />
          </div>
          <LogComposer dayId={day.id} />
          <MediaStrip dayId={day.id} />
          <LogList dayId={day.id} />
        </section>
      )) : <p className="muted">先在「行程规划」里生成每天卡片，就能按天记录了。</p>}

      <section className="act-day">
        <header className="act-day-head"><b>活动整体</b><span className="muted">不属于某一天的照片与记录</span></header>
        <div className="act-day-actions">
          <button type="button" className="btn ghost mini" disabled={uploadingDay === '__act__'}
            onClick={() => fileRefs.current.get('__act__')?.click()}>
            <IconUpload size={12} />{uploadingDay === '__act__' ? '上传中…' : '传照片/视频'}
          </button>
          <button type="button" className="btn ghost mini"
            onClick={() => setComposer('__act__:reflection')}>写整体感想</button>
          <input type="file" multiple accept="image/*,video/*" style={{ display: 'none' }}
            ref={(el) => fileRefs.current.set('__act__', el)}
            onChange={(e) => { upload('', e.target.files); e.target.value = ''; }} />
        </div>
        <LogComposer dayId="" />
        <MediaStrip dayId="" />
        <LogList dayId="" />
      </section>
    </div>
  );
}

/* ================= 相册 ================= */
function GalleryTab({ data, reload }) {
  const toast = useToast();
  const a = data.activity;
  const [preview, setPreview] = useState(null); // media row
  const [filterDay, setFilterDay] = useState('');
  const list = data.media.filter((m) => (filterDay ? m.dayId === filterDay : true));
  const dayName = (dayId) => {
    const d = data.days.find((x) => x.id === dayId);
    return d ? `第${d.dayIndex}天` : '活动整体';
  };
  return (
    <div>
      <div className="act-toolbar">
        <Select value={filterDay} onChange={setFilterDay} ariaLabel="按天筛选"
          options={[{ value: '', label: `全部（${data.media.length}）` },
            ...data.days.map((d) => ({ value: d.id, label: `第${d.dayIndex}天${d.date ? ` · ${fmtDay(d.date)}` : ''}` })),
            { value: '__none__', label: '活动整体' }]} />
        <span className="muted" style={{ fontSize: '.78rem' }}>{list.length} 个文件 · 点击查看大图</span>
      </div>
      {list.length ? (
        <div className="act-gallery">
          {list.map((m) => (
            <button type="button" key={m.id} className="act-gallery-cell" onClick={() => setPreview(m)}>
              {m.kind === 'photo'
                ? <img src={api.activityMediaUrl(a.id, m.id)} alt="" loading="lazy" />
                : (
                  <span className="act-gallery-video">
                    <IconVideo size={22} />
                    <small>视频</small>
                  </span>
                )}
              <small className="muted">{dayName(m.dayId === '' ? '__none__' : m.dayId)}</small>
            </button>
          ))}
        </div>
      ) : <p className="muted">还没有照片视频。去「活动记录」里按天上传。</p>}

      {preview ? (
        <Modal wide title={preview.kind === 'photo' ? '照片' : '视频'} onClose={() => setPreview(null)}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini"
              onClick={async () => { try { await api.deleteActivityMedia(a.id, preview.id); setPreview(null); reload(); } catch (e) { toast(e.message); } }}>
              <IconTrash size={12} />删除
            </button>
            <button type="button" className="btn pri mini" onClick={() => setPreview(null)}>关闭</button>
          </div>}>
          <div style={{ display: 'grid', gap: 10 }}>
            {preview.kind === 'photo'
              ? <img src={api.activityMediaUrl(a.id, preview.id)} alt="" style={{ width: '100%', borderRadius: 8 }} />
              : <video src={api.activityMediaUrl(a.id, preview.id)} controls style={{ width: '100%', borderRadius: 8 }} />}
            <label className="f"><span>说明</span>
              <input className="i" defaultValue={preview.caption} maxLength={120}
                onBlur={async (e) => { try { await api.updateActivityMedia(a.id, preview.id, { caption: e.target.value }); toast('已保存'); } catch (err) { toast(err.message); } }} />
            </label>
            <p className="muted" style={{ margin: 0, fontSize: '.76rem' }}>{dayName(preview.dayId === '' ? '__none__' : preview.dayId)} · {preview.fileSize ? `${Math.round(preview.fileSize / 1024)} KB` : ''}</p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/* ================= AI 工具 ================= */
function AiTab({ data, reload }) {
  const toast = useToast();
  const a = data.activity;
  const photos = data.media.filter((m) => m.kind === 'photo');
  const [style, setStyle] = useState('moments');
  const [captionBusy, setCaptionBusy] = useState(false);
  const [caption, setCaption] = useState(null); // { source, text }
  const [videoCaption, setVideoCaption] = useState('');
  const [videoBusy, setVideoBusy] = useState('');
  const [videos, setVideos] = useState(data.videos || []);

  useEffect(() => { setVideos(data.videos || []); }, [data.videos]);

  useEffect(() => {
    const pending = videos.filter((v) => v.status === 'queued' || v.status === 'running');
    if (!pending.length) return undefined;
    const timer = setInterval(async () => {
      for (const v of pending) {
        try {
          const st = await api.activityVideoStatus(a.id, v.id);
          setVideos((cur) => cur.map((x) => (x.id === v.id ? { ...x, ...st } : x)));
        } catch { /* ignore */ }
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [videos, a.id]);

  async function genCaption() {
    setCaptionBusy(true);
    try {
      const out = await api.aiActivityCaption(a.id, { style });
      setCaption(out);
    } catch (e) { toast(e.message); } finally { setCaptionBusy(false); }
  }

  async function genVideo() {
    setVideoBusy('new');
    try {
      const out = await api.createActivityVideo(a.id, { caption: videoCaption.trim() || a.title, style: 'warm' });
      setVideos((cur) => [{ id: out.id, status: 'queued', title: a.title, photoCount: photos.length, createdAt: new Date().toISOString() }, ...cur]);
      toast('视频生成任务已开始，照片越多耗时越久');
    } catch (e) { toast(e.message); } finally { setVideoBusy(''); }
  }

  return (
    <div className="act-ai">
      <section className="act-day">
        <header className="act-day-head"><b><IconSparkles size={14} /> 文案生成</b>
          <span className="muted">基于行程、记录和感想，生成可直接分享的文案</span>
        </header>
        <div className="act-toolbar">
          <Select value={style} onChange={setStyle} ariaLabel="文案风格"
            options={Object.entries(CAPTION_STYLE_LABEL).map(([value, label]) => ({ value, label }))} />
          <button type="button" className="btn pri mini" disabled={captionBusy} onClick={genCaption}>
            {captionBusy ? '生成中…' : '生成文案'}
          </button>
          {caption ? (
            <button type="button" className="btn ghost mini"
              onClick={async () => {
                try { await navigator.clipboard.writeText(caption.text); toast('已复制'); } catch { toast('复制失败，请手动选择复制'); }
              }}>复制</button>
          ) : null}
        </div>
        {caption ? (
          <>
            <textarea className="i act-note" value={caption.text} rows={6} maxLength={2000}
              onChange={(e) => setCaption({ ...caption, text: e.target.value })} />
            <p className="muted" style={{ fontSize: '.74rem', margin: '6px 0 0' }}>
              来源：{caption.source === 'ai' ? 'AI 模型' : '本地模板（未配置 AI 供应商时自动回退）'} · 可直接编辑
            </p>
          </>
        ) : null}
      </section>

      <section className="act-day">
        <header className="act-day-head"><b><IconVideo size={14} /> 活动视频</b>
          <span className="muted">{photos.length ? `用 ${photos.length} 张照片自动剪一支幻灯片视频（含转场与片头字幕）` : '先上传照片后才能生成'}</span>
        </header>
        <div className="act-toolbar">
          <input className="i" style={{ flex: 1 }} value={videoCaption} maxLength={160}
            placeholder="片头字幕（默认用活动名）" onChange={(e) => setVideoCaption(e.target.value)} />
          <button type="button" className="btn pri mini" disabled={videoBusy === 'new' || !photos.length} onClick={genVideo}>
            {videoBusy === 'new' ? '提交中…' : '生成视频'}
          </button>
        </div>
        {videos.length ? (
          <div className="act-videos">
            {videos.map((v) => (
              <div key={v.id} className="act-video-row">
                {v.status === 'done' ? (
                  <video controls preload="metadata" src={api.activityVideoUrl(a.id, v.id)} />
                ) : v.status === 'failed' ? (
                  <span className="muted">生成失败：{v.message || '未知原因'}</span>
                ) : (
                  <span className="muted"><IconRefresh size={12} /> 生成中（{v.photoCount || photos.length} 张照片），请稍候…</span>
                )}
                <span className="muted" style={{ fontSize: '.72rem' }}>
                  {new Date(v.createdAt).toLocaleString('zh-CN', { hour12: false })}
                  {v.duration ? ` · 约 ${Math.round(v.duration)} 秒` : ''}
                </span>
                <button type="button" className="btn ghost mini" title="删除"
                  onClick={async () => { try { await api.deleteActivityVideo(a.id, v.id); setVideos((cur) => cur.filter((x) => x.id !== v.id)); } catch (e) { toast(e.message); } }}>
                  <IconTrash size={11} />
                </button>
              </div>
            ))}
          </div>
        ) : <p className="muted" style={{ fontSize: '.78rem' }}>还没有生成过视频。</p>}
      </section>
    </div>
  );
}
