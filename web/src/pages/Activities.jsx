import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { ErrBox, Loading, Modal, PageHead, Select, useConfirm, useToast } from '../components.jsx';
import AvatarCrop from '../components/AvatarCrop.jsx';
import '../activities.css';
import {
  IconRoute, IconTrain, IconHotel, IconMeal, IconTrees, IconPin, IconTicket,
  IconPlus, IconTrash, IconPencil, IconVideo, IconSparkles, IconCheck,
  IconChevronRight, IconChevronLeft, IconCamera, IconRefresh, IconCalendar, IconSchool, IconImage, IconUpload,
} from '../icons.jsx';

/* ---------------- 常量与工具 ---------------- */

const TYPE_LABEL = { travel: '旅游', outdoor: '户外活动', school: '学校活动', other: '其他' };
const STATUS_LABEL = { planning: '规划中', ongoing: '进行中', done: '已完成' };
const STATUS_TONE = { planning: 'quiet', ongoing: 'live', done: 'done' };
const CATEGORY = {
  transport: { label: '交通', Icon: IconTrain },
  hotel: { label: '住宿', Icon: IconHotel },
  spot: { label: '景点·活动', Icon: IconPin },
  meal: { label: '餐饮', Icon: IconMeal },
  free: { label: '自由安排', Icon: IconTrees },
  other: { label: '其他', Icon: IconTicket },
};
const TYPE_ICON = { travel: IconRoute, outdoor: IconTrees, school: IconSchool, other: IconTicket };

const CAPTION_STYLE = {
  moments: { label: '朋友圈', hint: '轻松有温度，200 字内' },
  journal: { label: '游记长文', hint: '按时间线叙述，400-600 字' },
  diary: { label: '孩子日记', hint: '孩子口吻，150-250 字' },
};
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

const RANGE_PRESETS = [
  { key: 'all', label: '全部' },
  { key: '30', label: '近 30 天' },
  { key: '90', label: '近 90 天' },
  { key: 'year', label: '今年' },
];

function isoDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 快捷区间换算成闭区间 [from, to]；all 返回 null。 */
function rangeBounds(range) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (range.key === '30' || range.key === '90') {
    const days = Number(range.key);
    const from = new Date(today);
    from.setDate(from.getDate() - (days - 1));
    return { from: isoDay(from), to: isoDay(today) };
  }
  if (range.key === 'year') {
    return { from: `${today.getFullYear()}-01-01`, to: `${today.getFullYear()}-12-31` };
  }
  if (range.key === 'custom') {
    if (!range.from && !range.to) return null;
    return { from: range.from || '0000-01-01', to: range.to || '9999-12-31' };
  }
  return null;
}

/** 活动时段与筛选区间有重叠就算命中；没有日期的工作用创建日期。 */
function inRange(activity, bounds) {
  if (!bounds) return true;
  const start = activity.startDate || activity.endDate || String(activity.createdAt || '').slice(0, 10);
  const end = activity.endDate || activity.startDate || start;
  if (!start) return false;
  return start <= bounds.to && end >= bounds.from;
}

function describeRange(range) {
  if (range.key === 'all') return '全部时间';
  if (range.key === '30') return '近 30 天';
  if (range.key === '90') return '近 90 天';
  if (range.key === 'year') return `${new Date().getFullYear()} 年`;
  if (range.key === 'custom') {
    if (range.from && range.to) return `${range.from} 至 ${range.to}`;
    if (range.from) return `${range.from} 之后`;
    if (range.to) return `${range.to} 之前`;
  }
  return '全部时间';
}

function statsText(a) {
  const parts = [];
  if (a.dayCount) parts.push(`${a.dayCount} 天记录`);
  if (a.mediaCount) parts.push(`${a.mediaCount} 张照片视频`);
  if (a.logCount) parts.push(`${a.logCount} 条文字`);
  return parts.length ? parts.join('，') : '还没有内容';
}


function parseDate(value) {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}
function md(value) {
  const d = parseDate(value);
  return d ? `${d.getMonth() + 1}月${d.getDate()}日` : '';
}
function dateRange(start, end) {
  if (!start && !end) return '日期待定';
  if (!end || end === start) return md(start) || md(end);
  return `${md(start)} - ${md(end)}`;
}
function dayCount(start, end) {
  const a = parseDate(start);
  const b = parseDate(end) || a;
  if (!a || !b) return 0;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}
function monthKey(a) {
  const d = parseDate(a.startDate) || parseDate(a.createdAt);
  return d ? `${d.getFullYear()}年${d.getMonth() + 1}月` : '未定日期';
}
function weekday(value) {
  const d = parseDate(value);
  return d ? `周${WEEK[d.getDay()]}` : '';
}
function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/* 参与者统一成 admin / learner / guest 三类，兼容旧的 parent 数据。 */
function normalizeParticipants(list = [], admins = [], learners = []) {
  const adminById = new Map(admins.map((a) => [a.id, a]));
  const learnerById = new Map(learners.map((l) => [l.id, l]));
  return list.map((p) => {
    const id = p.id || '';
    if (p.kind === 'learner') {
      const l = learnerById.get(id);
      return { kind: 'learner', id, name: p.name || l?.name || '孩子', avatar: p.avatar || l?.avatar || '' };
    }
    if (p.kind === 'admin' || p.kind === 'parent') {
      const a = adminById.get(id);
      if (a || p.kind === 'admin') {
        return { kind: 'admin', id, name: p.name || a?.name || '家长', avatar: p.avatar || a?.avatar || '' };
      }
      return { kind: 'guest', name: p.name || '同行者' };
    }
    return { kind: 'guest', name: p.name || '同行者' };
  });
}

function PersonAvatar({ person, size = 24 }) {
  return (
    <span className={`act-av act-av-${person.kind}`} style={{ width: size, height: size, fontSize: size * 0.4 }}
      title={person.kind === 'guest' ? `${person.name}（同行）` : person.name}>
      {person.avatar
        ? <img src={person.avatar} alt="" />
        : (person.name || '?').trim().slice(0, 1)}
    </span>
  );
}

/** 头像 + 完整姓名，不用缩写；多人时自动换行。 */
function PeopleList({ people, size = 22, empty = '未填参与者' }) {
  if (!people.length) return <span className="act-av-none">{empty}</span>;
  return (
    <span className="act-people">
      {people.map((p, i) => (
        <span className="act-person" key={`${p.kind}-${p.id || p.name}-${i}`}>
          <PersonAvatar person={p} size={size} />
          <span>{p.name}</span>
        </span>
      ))}
    </span>
  );
}

function StatusPill({ status }) {
  return <span className={`act-status act-status-${STATUS_TONE[status] || 'quiet'}`}>{STATUS_LABEL[status] || status}</span>;
}

/* ---------------- 列表 ---------------- */

export default function Activities() {
  const toast = useToast();
  const confirm = useConfirm();
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState('');
  const [activityMenu, setActivityMenu] = useState(null);
  const [range, setRange] = useState({ key: 'all', from: '', to: '' });
  const [rangeOpen, setRangeOpen] = useState(false);
  const [draft, setDraft] = useState({ from: '', to: '' });

  const load = useCallback(() => {
    api.activities().then((d) => setList(d.activities || [])).catch(setError);
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!activityMenu) return undefined;
    const close = () => setActivityMenu(null);
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [activityMenu]);

  if (error) return <ErrBox error={error} onRetry={load} />;
  if (!list) return <Loading />;
  if (openId) return <ActivityDetail id={openId} onBack={() => { setOpenId(''); load(); }} />;

  const bounds = rangeBounds(range);
  const filtered = list.filter((a) => inRange(a, bounds));

  const groups = [];
  const seen = new Map();
  for (const a of filtered) {
    const key = monthKey(a);
    if (!seen.has(key)) { seen.set(key, []); groups.push([key, seen.get(key)]); }
    seen.get(key).push(a);
  }
  const ongoing = filtered.find((a) => a.status === 'ongoing');
  const rangeText = describeRange(range);
  const narrowed = range.key !== 'all';

  function applyPreset(key) {
    setRangeOpen(false);
    setRange({ key, from: '', to: '' });
  }
  function applyCustom() {
    if (!draft.from && !draft.to) { setRange({ key: 'all', from: '', to: '' }); setRangeOpen(false); return; }
    const from = draft.from && draft.to && draft.from > draft.to ? draft.to : draft.from;
    const to = draft.from && draft.to && draft.from > draft.to ? draft.from : draft.to;
    setRange({ key: 'custom', from, to });
    setRangeOpen(false);
  }
  function openRange() {
    setDraft({ from: range.from, to: range.to });
    setRangeOpen((v) => !v);
  }

  function openActivityMenu(event, activity) {
    event.preventDefault();
    event.stopPropagation();
    setActivityMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 240)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 220)),
      activity,
    });
  }

  function editActivityFromMenu(activity) {
    setActivityMenu(null);
    if (activity?.id) setEditId(activity.id);
  }

  async function setActivityStatus(activity, status) {
    setActivityMenu(null);
    if (!activity?.id) return;
    const done = status === 'done';
    const ok = await confirm({
      title: done ? '结束活动' : '重新打开活动',
      message: done
        ? `结束「${activity.title}」？标记为已完成后，行程、照片和记录仍可查看和编辑。`
        : `把「${activity.title}」重新标记为进行中？`,
      confirmText: done ? '结束活动' : '重新打开',
    });
    if (!ok) return;
    try {
      await api.updateActivity(activity.id, { status });
      load();
      toast(done ? '活动已结束' : '活动已重新打开');
    } catch (e) {
      toast(e.message || '更新活动状态失败');
    }
  }

  async function deleteActivityFromMenu(activity) {
    setActivityMenu(null);
    if (!activity?.id) return;
    const ok = await confirm({
      title: '删除活动',
      message: `删除「${activity.title}」？行程、记录、照片和视频都会一起删除，无法恢复。`,
      confirmText: '删除活动',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteActivity(activity.id);
      load();
      toast('活动已删除');
    } catch (e) {
      toast(e.message || '删除活动失败');
    }
  }

  return (
    <div className="act-page">
      <PageHead icon={IconRoute} title="活动"
        desc="记录旅行与户外：规划行程，按天留下文字和照片，最后让 AI 写文案、剪视频。">
        <button type="button" className="btn pri mini" onClick={() => setFormOpen(true)}>
          <IconPlus size={14} />新建活动
        </button>
      </PageHead>

      <div className="act-filter">
        <div className="act-filter-quick" role="group" aria-label="时间范围">
          {RANGE_PRESETS.map((p) => (
            <button type="button" key={p.key}
              className={`act-filter-pill${range.key === p.key ? ' on' : ''}`}
              aria-pressed={range.key === p.key}
              onClick={() => applyPreset(p.key)}>{p.label}</button>
          ))}
          <button type="button" className={`act-filter-pill${range.key === 'custom' ? ' on' : ''}`}
            aria-expanded={rangeOpen} onClick={openRange}>
            <IconCalendar size={13} />自定义
          </button>
        </div>
        {narrowed ? (
          <span className="act-filter-summary">
            {rangeText}
            <button type="button" className="act-filter-clear" title="清除时间范围" onClick={() => applyPreset('all')}>×</button>
          </span>
        ) : null}
        <span className="act-filter-count">共 {filtered.length} 个活动</span>
      </div>

      {rangeOpen ? (
        <div className="act-range-panel">
          <div className="act-range-row">
            <label className="act-range-field"><span>开始</span>
              <input type="date" value={draft.from} max={draft.to || undefined}
                onChange={(e) => setDraft((cur) => ({ ...cur, from: e.target.value }))} />
            </label>
            <span className="act-range-dash" aria-hidden="true" />
            <label className="act-range-field"><span>结束</span>
              <input type="date" value={draft.to} min={draft.from || undefined}
                onChange={(e) => setDraft((cur) => ({ ...cur, to: e.target.value }))} />
            </label>
          </div>
          <div className="act-range-actions">
            <span className="act-range-hint">按活动日期与范围有重叠即算在内；只填一端表示开放区间。</span>
            <button type="button" className="btn ghost mini" onClick={() => { setDraft({ from: '', to: '' }); }}>清空</button>
            <button type="button" className="btn pri mini" onClick={applyCustom}>应用</button>
          </div>
        </div>
      ) : null}

      {ongoing && filtered.length > 1 ? (
        <button type="button" className="act-now" onClick={() => setOpenId(ongoing.id)}
          onContextMenu={(event) => openActivityMenu(event, ongoing)}>
          <span className="act-now-label"><span className="act-now-dot" />正在进行</span>
          <span className="act-now-main">
            <b>{ongoing.title}</b>
            <small>{[ongoing.location, dateRange(ongoing.startDate, ongoing.endDate)].filter(Boolean).join(' · ')}</small>
          </span>
          <PeopleList people={ongoing.participants || []} size={20} />
          <IconChevronRight size={16} />
        </button>
      ) : null}

      {filtered.length ? (
        <div className="act-index">
          {groups.map(([month, rows]) => (
            <section key={month} className="act-month">
              <h3 className="act-month-label">{month}</h3>
              <div className="act-cards">
                {rows.map((a) => (
                  <button type="button" key={a.id} className="act-card"
                    onClick={() => setOpenId(a.id)}
                    onContextMenu={(event) => openActivityMenu(event, a)}>
                    <span className={`act-card-cover${a.coverMediaId ? ' has' : ''}`}>
                      {(a.coverUrl || a.coverMediaId)
                        ? <img src={a.coverUrl ? api.activityCoverUrl(a.id, a.updatedAt) : api.activityMediaUrl(a.id, a.coverMediaId)} alt="" loading="lazy" />
                        : (() => {
                          const TypeIcon = TYPE_ICON[a.type] || IconRoute;
                          return (
                            <span className="act-card-cover-fallback">
                              <TypeIcon size={26} />
                              <small>{TYPE_LABEL[a.type] || a.type}</small>
                            </span>
                          );
                        })()}
                    </span>
                    <span className="act-card-body">
                      <span className="act-card-head">
                        <b className="act-card-title">{a.title}</b>
                        {a.status !== 'done' ? <StatusPill status={a.status} /> : null}
                      </span>
                      <span className="act-card-sub">
                        {[TYPE_LABEL[a.type] || a.type, a.location].filter(Boolean).join(' · ')}
                      </span>
                      <span className="act-card-date">
                        {dateRange(a.startDate, a.endDate)}
                        {a.startDate && a.endDate && a.endDate !== a.startDate ? ` · ${dayCount(a.startDate, a.endDate)} 天` : ''}
                      </span>
                      <span className="act-card-foot">
                        <PeopleList people={a.participants || []} size={20} />
                        <span className="act-card-stats">{statsText(a)}</span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="act-empty">
          <span className="act-empty-icon"><IconRoute size={26} /></span>
          <b>{narrowed ? '这个时间范围内没有活动' : '还没有活动'}</b>
          <p>{narrowed
            ? `当前筛选：${rangeText}。换个范围，或者清除筛选看看全部活动。`
            : '新建一次旅行或户外活动，先排行程，再按天记录照片和文字，结束后生成文案和视频。'}</p>
          {narrowed ? (
            <button type="button" className="btn ghost mini" onClick={() => applyPreset('all')}>清除筛选</button>
          ) : (
            <button type="button" className="btn pri mini" onClick={() => setFormOpen(true)}>
              <IconPlus size={14} />新建第一个活动
            </button>
          )}
        </div>
      )}

      {formOpen ? (
        <ActivityFormModal
          onClose={() => setFormOpen(false)}
          onDone={(created) => { setFormOpen(false); load(); if (created?.id) setOpenId(created.id); }} />
      ) : null}

      {editId ? (
        <ActivityFormModal
          id={editId}
          onClose={() => setEditId('')}
          onDone={(saved) => { setEditId(''); load(); if (saved?.id) setOpenId(saved.id); }} />
      ) : null}

      {activityMenu ? (() => {
        const activity = activityMenu.activity;
        const done = activity.status === 'done';
        return (
          <div className="media-context-menu" role="menu" aria-label="活动操作"
            style={{ left: activityMenu.x, top: activityMenu.y }}
            onMouseDown={(event) => event.stopPropagation()}
            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
            <div className="media-context-head">
              <IconRoute size={13} />
              <span title={activity.title}>{activity.title}</span>
            </div>
            <button type="button" role="menuitem" onClick={() => editActivityFromMenu(activity)}>
              <IconPencil size={15} />编辑活动
            </button>
            {done ? (
              <button type="button" role="menuitem" onClick={() => setActivityStatus(activity, 'ongoing')}>
                <IconRefresh size={15} />重新打开
              </button>
            ) : (
              <button type="button" role="menuitem" onClick={() => setActivityStatus(activity, 'done')}>
                <IconCheck size={15} />结束活动
              </button>
            )}
            <div className="act-menu-sep" role="separator" />
            <button type="button" role="menuitem" className="danger" onClick={() => deleteActivityFromMenu(activity)}>
              <IconTrash size={15} />删除活动
            </button>
          </div>
        );
      })() : null}
    </div>
  );
}

/* ---------------- 新建 / 编辑表单 ---------------- */

function Chip({ on, onClick, children }) {
  return (
    <button type="button" className={`act-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

function ActivityFormModal({ id, onClose, onDone }) {
  const toast = useToast();
  const editing = Boolean(id);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState('travel');
  const [status, setStatus] = useState('planning');
  const [location, setLocation] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [description, setDescription] = useState('');
  const [admins, setAdmins] = useState([]);
  const [learners, setLearners] = useState([]);
  const [adminIds, setAdminIds] = useState([]);
  const [learnerIds, setLearnerIds] = useState([]);
  const [guests, setGuests] = useState([]);
  const [guestInput, setGuestInput] = useState('');
  const [photos, setPhotos] = useState([]);
  const [coverId, setCoverId] = useState('');
  const [coverMode, setCoverMode] = useState('keep'); // keep | auto | media | upload
  const [uploadedCoverUrl, setUploadedCoverUrl] = useState('');
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverCropOpen, setCoverCropOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.adminAccounts().catch(() => ({ items: [], currentId: '' })),
      api.learners().catch(() => []),
      editing ? api.activityFull(id).catch(() => null) : Promise.resolve(null),
    ]).then(([adminData, kids, full]) => {
      if (!alive) return;
      const adminList = (adminData.items || []).filter((a) => !a.disabled);
      const kidList = kids || [];
      setAdmins(adminList);
      setLearners(kidList);
      if (full?.activity) {
        const a = full.activity;
        setTitle(a.title); setType(a.type); setStatus(a.status);
        setLocation(a.location); setStartDate(a.startDate); setEndDate(a.endDate);
        setDescription(a.description);
        const people = normalizeParticipants(a.participants || [], adminList, kidList);
        setAdminIds(people.filter((p) => p.kind === 'admin').map((p) => p.id).filter(Boolean));
        setLearnerIds(people.filter((p) => p.kind === 'learner').map((p) => p.id));
        setGuests(people.filter((p) => p.kind === 'guest').map((p) => p.name));
        setPhotos((full.media || []).filter((m) => m.kind === 'photo'));
        setCoverId(a.coverIsCustom && a.coverMediaId ? a.coverMediaId : '');
        setUploadedCoverUrl(a.coverUrl ? api.activityCoverUrl(id, a.updatedAt) : '');
        setCoverMode(a.coverUrl ? 'upload' : (a.coverIsCustom && a.coverMediaId ? 'media' : 'auto'));
      } else if (adminData.currentId) {
        // 新建时默认带上当前登录的管理员
        setAdminIds([adminData.currentId]);
      }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [id, editing]);

  const toggle = (list, setList, value) => {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  };

  function addGuests(raw) {
    const parts = String(raw).split(/[、,，;；\n]+/).map((x) => x.trim()).filter(Boolean);
    if (!parts.length) return;
    setGuests((cur) => Array.from(new Set([...cur, ...parts])).slice(0, 20));
    setGuestInput('');
  }

  async function uploadCover(file) {
    if (!file || !editing) return;
    setCoverBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const out = await api.uploadActivityCover(id, form);
      setUploadedCoverUrl(api.activityCoverUrl(id, out.updatedAt || Date.now()));
      setCoverMode('upload');
      setCoverId('');
      toast('封面已上传');
    } catch (e) { toast(e.message); } finally { setCoverBusy(false); }
  }

  async function handleCoverCropped(dataUrl, blob) {
    setCoverCropOpen(false);
    let file = null;
    if (blob) {
      const type = blob.type || 'image/jpeg';
      const ext = type.includes('webp') ? 'webp' : type.includes('png') ? 'png' : 'jpg';
      file = new File([blob], `activity-cover.${ext}`, { type });
    } else if (dataUrl) {
      const res = await fetch(dataUrl);
      const fallback = await res.blob();
      const ext = fallback.type.includes('webp') ? 'webp' : 'jpg';
      file = new File([fallback], `activity-cover.${ext}`, { type: fallback.type });
    }
    if (file) await uploadCover(file);
  }

  async function submit() {
    if (!title.trim()) { toast('先填活动名称'); return; }
    if (endDate && startDate && endDate < startDate) { toast('结束日期不能早于开始日期'); return; }
    setBusy(true);
    const participants = [
      ...adminIds.map((aid) => {
        const a = admins.find((x) => x.id === aid);
        return { kind: 'admin', id: aid, name: a?.name || '', avatar: a?.avatar || '' };
      }),
      ...learnerIds.map((lid) => {
        const l = learners.find((x) => x.id === lid);
        return { kind: 'learner', id: lid, name: l?.name || '', avatar: l?.avatar || '' };
      }),
      ...guests.map((name) => ({ kind: 'guest', name })),
    ];
    try {
      const body = {
        title: title.trim(), type, status, location: location.trim(),
        startDate, endDate, description: description.trim(), participants,
        ...(editing && coverMode === 'media' ? { coverMediaId: coverId } : {}),
        ...(editing && coverMode === 'auto' ? { coverMediaId: '' } : {}),
      };
      const out = editing ? await api.updateActivity(id, body) : await api.createActivity(body);
      toast(editing ? '活动已保存' : '活动已创建');
      onDone(out);
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <>
    <Modal title={editing ? '编辑活动' : '新建活动'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy || loading} onClick={submit}>
          {busy ? '保存中…' : (editing ? '保存' : '创建活动')}
        </button>
      </div>}>
      {loading ? <Loading /> : (
        <div className="act-form act-form-split">
          <section className="act-form-block">
            <h4>活动信息</h4>
            <label className="f"><span>名称</span>
              <input className="i" value={title} maxLength={120} placeholder="如：五一环千岛湖"
                onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="act-form-grid">
              <label className="f"><span>类型</span>
                <Select value={type} onChange={setType} ariaLabel="活动类型"
                  options={Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))} />
              </label>
              <label className="f"><span>状态</span>
                <Select value={status} onChange={setStatus} ariaLabel="活动状态"
                  options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
              </label>
              <label className="f"><span>开始日期</span>
                <input className="i" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </label>
              <label className="f"><span>结束日期</span>
                <input className="i" type="date" value={endDate} min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)} />
              </label>
            </div>
            <label className="f"><span>地点</span>
              <input className="i" value={location} maxLength={120} placeholder="城市或具体地点，如 杭州·千岛湖"
                onChange={(e) => setLocation(e.target.value)} />
            </label>
            {editing ? (
              <div className="f">
                <span>封面</span>
                <div className="act-cover-picker">
                  <button type="button" className={`act-cover-opt${coverMode === 'auto' ? ' on' : ''}`}
                    onClick={() => { setCoverMode('auto'); setCoverId(''); }}>
                    <span className="act-cover-auto">自动</span>
                    <small>用第一张照片</small>
                  </button>
                  {uploadedCoverUrl ? (
                    <button type="button"
                      className={`act-cover-opt img${coverMode === 'upload' ? ' on' : ''}`}
                      aria-label="使用已上传的封面" aria-pressed={coverMode === 'upload'}
                      onClick={() => { setCoverMode('upload'); setCoverId(''); }}>
                      <img src={uploadedCoverUrl} alt="" />
                    </button>
                  ) : null}
                  {photos.slice(0, 12).map((m) => (
                    <button type="button" key={m.id}
                      className={`act-cover-opt img${coverMode === 'media' && coverId === m.id ? ' on' : ''}`}
                      aria-label="设为封面" aria-pressed={coverMode === 'media' && coverId === m.id}
                      onClick={() => { setCoverMode('media'); setCoverId(m.id); }}>
                      <img src={api.activityMediaUrl(id, m.id)} alt="" loading="lazy" />
                    </button>
                  ))}
                  <button type="button" className="act-cover-upload" disabled={coverBusy}
                    onClick={() => setCoverCropOpen(true)}>
                    <IconUpload size={14} />{coverBusy ? '上传中…' : '上传并裁剪封面'}
                  </button>
                  <p className="act-cover-hint">上传后拖动裁剪框选择封面区域，输出 16:10 横图，可拖四角缩放。</p>
                </div>
              </div>
            ) : null}
            <label className="f"><span>简介</span>
              <textarea className="i" value={description} maxLength={2000} rows={2}
                placeholder="一两句话说明这次活动的由来或安排"
                onChange={(e) => setDescription(e.target.value)} />
            </label>
          </section>

          <section className="act-form-block">
            <h4>参与者</h4>

            <div className="f">
              <span>家长</span>
              <div className="act-chips">
                {admins.map((a) => {
                  const on = adminIds.includes(a.id);
                  return (
                    <Chip key={a.id} on={on} onClick={() => toggle(adminIds, setAdminIds, a.id)}>
                      <PersonAvatar person={{ kind: 'admin', name: a.name, avatar: a.avatar }} size={20} />
                      {a.name}
                      {a.isPrimary ? <span className="act-chip-tag">主</span> : null}
                    </Chip>
                  );
                })}
                {!admins.length ? <span className="muted">还没有家长账号。</span> : null}
              </div>
            </div>

            <div className="f">
              <span>孩子</span>
              <div className="act-chips">
                {learners.map((l) => {
                  const on = learnerIds.includes(l.id);
                  return (
                    <Chip key={l.id} on={on} onClick={() => toggle(learnerIds, setLearnerIds, l.id)}>
                      <PersonAvatar person={{ kind: 'learner', name: l.name, avatar: l.avatar }} size={20} />
                      {l.name}
                    </Chip>
                  );
                })}
                {!learners.length ? <span className="muted">还没有孩子档案。</span> : null}
              </div>
            </div>

            <div className="f">
              <span>其他同行人员</span>
              <div className="act-guest-box">
                {guests.map((name) => (
                  <span key={name} className="act-guest">
                    {name}
                    <button type="button" aria-label={`移除 ${name}`}
                      onClick={() => setGuests((cur) => cur.filter((x) => x !== name))}>×</button>
                  </span>
                ))}
                <input className="act-guest-input" value={guestInput} maxLength={40}
                  placeholder={guests.length ? '继续添加…' : '如：外公、同学小康（回车添加）'}
                  onChange={(e) => setGuestInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') { e.preventDefault(); addGuests(guestInput); }
                    if (e.key === 'Backspace' && !guestInput && guests.length) {
                      setGuests((cur) => cur.slice(0, -1));
                    }
                  }}
                  onBlur={() => { if (guestInput.trim()) addGuests(guestInput); }} />
              </div>
              <p className="hint" style={{ margin: '4px 0 0' }}>可以是亲友、同学或老师，不限于家人。</p>
            </div>
          </section>
        </div>
      )}
    </Modal>
    {coverCropOpen ? (
      <AvatarCrop
        title="裁剪活动封面"
        aspect={16 / 10}
        outputMaxPx={1280}
        maxSizeKB={400}
        hint="拖动裁剪框选择封面区域，输出比例 16:10，可拖四角缩放。图片会自动压缩。"
        onClose={() => setCoverCropOpen(false)}
        onCropped={handleCoverCropped}
      />
    ) : null}
    </>
  );
}

/* ---------------- 详情 ---------------- */

const TABS = [
  { key: 'itinerary', label: '行程' },
  { key: 'records', label: '记录' },
  { key: 'gallery', label: '相册' },
  { key: 'ai', label: 'AI 工具' },
];

function ActivityDetail({ id, onBack }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('itinerary');
  const [editOpen, setEditOpen] = useState(false);
  const [coverCropOpen, setCoverCropOpen] = useState(false);

  const load = useCallback(() => {
    api.activityFull(id).then(setData).catch(setError);
  }, [id]);
  useEffect(load, [load]);

  if (error) return <ErrBox error={error} onRetry={load} />;
  if (!data) return <Loading />;

  const a = data.activity;
  const people = normalizeParticipants(a.participants || []);
  const admins = people.filter((p) => p.kind === 'admin');
  const kids = people.filter((p) => p.kind === 'learner');
  const guests = people.filter((p) => p.kind === 'guest');
  const days = dayCount(a.startDate, a.endDate);

  const setStatus = async (status) => {
    try { await api.updateActivity(id, { status }); load(); } catch (e) { toast(e.message); }
  };

  async function uploadDetailCover(file) {
    if (!file) return;
    try {
      const form = new FormData();
      form.append('file', file);
      await api.uploadActivityCover(id, form);
      toast('封面已更新');
      load();
    } catch (e) { toast(e.message); }
  }

  async function handleDetailCoverCropped(dataUrl, blob) {
    setCoverCropOpen(false);
    let file = null;
    if (blob) {
      const type = blob.type || 'image/jpeg';
      const ext = type.includes('webp') ? 'webp' : type.includes('png') ? 'png' : 'jpg';
      file = new File([blob], `activity-cover.${ext}`, { type });
    } else if (dataUrl) {
      const res = await fetch(dataUrl);
      const fallback = await res.blob();
      const ext = fallback.type.includes('webp') ? 'webp' : 'jpg';
      file = new File([fallback], `activity-cover.${ext}`, { type: fallback.type });
    }
    if (file) await uploadDetailCover(file);
  }

  return (
    <div className="act-detail">
      <header className="act-head">
        <button type="button" className="act-back-btn" onClick={onBack}>
          <IconChevronLeft size={15} />活动列表
        </button>
        <div className="act-head-copy">
          <b>{a.title}</b>
          <span>
            {[TYPE_LABEL[a.type] || a.type, a.location, dateRange(a.startDate, a.endDate), days ? `${days} 天` : '']
              .filter(Boolean).join(' · ')}
          </span>
        </div>
        <div className="act-head-people">
          <PeopleList people={[...admins, ...kids]} size={20} />
          {guests.length ? <span className="act-head-guests">同行：{guests.map((g) => g.name).join('、')}</span> : null}
        </div>
        <Select value={a.status} onChange={setStatus} ariaLabel="活动状态" className="act-status-select"
          options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))} />
        <button type="button" className="btn ghost mini" onClick={() => setEditOpen(true)}>
          <IconPencil size={13} />编辑
        </button>
      </header>

      <nav className="act-tabs" role="tablist" aria-label="活动内容">
        {TABS.map((t) => (
          <button type="button" key={t.key} role="tab" aria-selected={tab === t.key}
            className={`act-tab${tab === t.key ? ' on' : ''}`}
            onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </nav>

      <div className="act-body">
        <section className="act-main">
          {tab === 'itinerary' ? <ItineraryTab data={data} reload={load} />
            : tab === 'records' ? <RecordsTab data={data} reload={load} />
              : tab === 'gallery' ? <GalleryTab data={data} reload={load} />
                : <AiTab data={data} reload={load} />}
        </section>
        <ActivityAside data={data} onCoverClick={() => setCoverCropOpen(true)} />
      </div>

      {editOpen ? (
        <ActivityFormModal id={id} onClose={() => setEditOpen(false)}
          onDone={() => { setEditOpen(false); load(); }} />
      ) : null}

      {coverCropOpen ? (
        <AvatarCrop
          title="裁剪活动封面"
          aspect={16 / 10}
          outputMaxPx={1280}
          maxSizeKB={400}
          hint="拖动裁剪框选择封面区域，输出比例 16:10，可拖四角缩放。图片会自动压缩。"
          onClose={() => setCoverCropOpen(false)}
          onCropped={handleDetailCoverCropped}
        />
      ) : null}
    </div>
  );
}

/** 右侧信息栏：与家庭共读频道详情一致的「信息 + 参与者」结构。 */
function ActivityAside({ data, onCoverClick }) {
  const a = data.activity;
  const coverSrc = a.coverUrl
    ? api.activityCoverUrl(a.id, a.updatedAt)
    : (a.coverMediaId ? api.activityMediaUrl(a.id, a.coverMediaId) : '');
  const people = normalizeParticipants(a.participants || []);
  const admins = people.filter((p) => p.kind === 'admin');
  const kids = people.filter((p) => p.kind === 'learner');
  const guests = people.filter((p) => p.kind === 'guest');
  const days = dayCount(a.startDate, a.endDate);

  const PersonLines = ({ list, empty }) => (
    list.length ? (
      <div className="act-aside-people">
        {list.map((p, i) => (
          <span key={`${p.id || p.name}-${i}`} className="act-aside-person">
            <PersonAvatar person={p} size={22} />
            <span>{p.name}</span>
          </span>
        ))}
      </div>
    ) : <p className="act-aside-empty">{empty}</p>
  );

  return (
    <aside className="act-aside" aria-label="活动信息">
      <section className="act-aside-cover">
        {coverSrc ? (
          <button type="button" className="act-aside-cover-card" onClick={onCoverClick}>
            <img src={coverSrc} alt="" />
            <span className="act-aside-cover-edit"><IconCamera size={13} />更换封面</span>
          </button>
        ) : (
          <button type="button" className="act-aside-cover-empty" onClick={onCoverClick}>
            <IconImage size={20} />
            <b>设置活动封面</b>
            <span>点击上传并裁剪，比例 16:10</span>
          </button>
        )}
      </section>
      <section>
        <h4>活动信息</h4>
        <div className="act-aside-rows">
          <div className="act-aside-row"><span>类型</span><b>{TYPE_LABEL[a.type] || a.type}</b></div>
          <div className="act-aside-row"><span>日期</span><b>{dateRange(a.startDate, a.endDate)}</b></div>
          {days ? <div className="act-aside-row"><span>天数</span><b>{days} 天</b></div> : null}
          <div className="act-aside-row"><span>地点</span><b>{a.location || '未填'}</b></div>
          <div className="act-aside-row"><span>状态</span><b>{STATUS_LABEL[a.status] || a.status}</b></div>
        </div>
        {a.description ? <p className="act-aside-desc">{a.description}</p> : null}
      </section>

      <section>
        <h4>参与者</h4>
        <div className="act-aside-group">
          <span className="act-aside-label">家长</span>
          <PersonLines list={admins} empty="未选择家长" />
        </div>
        <div className="act-aside-group">
          <span className="act-aside-label">孩子</span>
          <PersonLines list={kids} empty="未选择孩子" />
        </div>
        <div className="act-aside-group">
          <span className="act-aside-label">其他同行</span>
          {guests.length ? (
            <p className="act-aside-guests">{guests.map((g) => g.name).join('、')}</p>
          ) : <p className="act-aside-empty">没有其他同行人员</p>}
        </div>
      </section>

      <section>
        <h4>内容</h4>
        <div className="act-aside-rows">
          <div className="act-aside-row"><span>行程天数</span><b>{data.days.length} 天</b></div>
          <div className="act-aside-row"><span>照片视频</span><b>{data.media.length} 个</b></div>
          <div className="act-aside-row"><span>文字记录</span><b>{data.logs.length} 条</b></div>
          <div className="act-aside-row"><span>活动视频</span><b>{data.videos.filter((v) => v.status === 'done').length} 支</b></div>
        </div>
      </section>
    </aside>
  );
}

/* ---------------- 行程 ---------------- */

const ITEM_FIELDS = {
  transport: [
    { key: 'vehicleNo', label: '车次 / 航班号', span: 1 },
    { key: 'seat', label: '座位 / 舱位', span: 1 },
    { key: 'departPlace', label: '出发地', span: 1 },
    { key: 'arrivePlace', label: '到达地', span: 1 },
    { key: 'departTime', label: '出发时间', span: 1, placeholder: 'HH:mm' },
    { key: 'arriveTime', label: '到达时间', span: 1, placeholder: 'HH:mm' },
    { key: 'bookingNo', label: '预订号 / 确认码', span: 2 },
  ],
  hotel: [
    { key: 'place', label: '酒店 / 住宿名称', span: 2 },
    { key: 'startTime', label: '入住', span: 1, placeholder: '日期或时间' },
    { key: 'endTime', label: '退房', span: 1, placeholder: '日期或时间' },
    { key: 'bookingNo', label: '预订号', span: 2 },
  ],
  spot: [
    { key: 'place', label: '地点', span: 2 },
    { key: 'startTime', label: '开始', span: 1, placeholder: 'HH:mm' },
    { key: 'endTime', label: '结束', span: 1, placeholder: 'HH:mm' },
    { key: 'bookingNo', label: '门票 / 预约号', span: 2 },
  ],
  meal: [
    { key: 'place', label: '餐厅 / 地点', span: 2 },
    { key: 'startTime', label: '时间', span: 1, placeholder: 'HH:mm' },
    { key: 'endTime', label: '到', span: 1, placeholder: 'HH:mm' },
  ],
  free: [
    { key: 'place', label: '地点', span: 2 },
    { key: 'startTime', label: '开始', span: 1, placeholder: 'HH:mm' },
    { key: 'endTime', label: '结束', span: 1, placeholder: 'HH:mm' },
  ],
  other: [{ key: 'place', label: '地点', span: 2 }],
};

function itemTime(it) {
  const pair = it.category === 'transport' ? [it.departTime, it.arriveTime] : [it.startTime, it.endTime];
  return pair.filter(Boolean).join('\n');
}

function ItineraryTab({ data, reload }) {
  const toast = useToast();
  const confirm = useConfirm();
  const a = data.activity;
  const days = data.days;
  const [itemModal, setItemModal] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPrefs, setAiPrefs] = useState('');
  const [aiNote, setAiNote] = useState('');

  const itemsByDay = useMemo(() => {
    const m = new Map();
    for (const it of data.items) {
      const key = it.dayId || '';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(it);
    }
    return m;
  }, [data.items]);
  const looseItems = itemsByDay.get('') || [];

  async function ensureDays(n) {
    let cur = days;
    while (cur.length < n) {
      const d = await api.createActivityDay(a.id, { dayIndex: cur.length + 1 });
      cur = [...cur, d];
    }
    return cur;
  }

  async function generateDaysFromDates() {
    if (!a.startDate) { toast('先在活动信息里填开始日期'); return; }
    const n = Math.min(dayCount(a.startDate, a.endDate) || 1, 30);
    try {
      const next = await ensureDays(Math.max(days.length, n));
      for (let i = 0; i < next.length; i += 1) {
        if (!next[i].date && a.startDate) {
          const d = new Date(`${a.startDate}T00:00:00`);
          d.setDate(d.getDate() + i);
          await api.updateActivityDay(a.id, next[i].id, { date: d.toISOString().slice(0, 10) });
        }
      }
      toast(`已按日期生成 ${n} 天`);
      reload();
    } catch (e) { toast(e.message); }
  }

  async function runAi() {
    setAiBusy(true);
    try {
      const out = await api.aiActivityItinerary(a.id, { preferences: aiPrefs.trim() });
      const plan = Array.isArray(out.days) ? out.days : [];
      if (!plan.length) { toast('没有生成可用行程，换个偏好再试'); return; }
      const maxIndex = Math.max(...plan.map((d) => d.dayIndex || 0), days.length);
      const list = await ensureDays(maxIndex);
      const byIndex = new Map(list.map((d) => [d.dayIndex, d]));
      for (const d of plan) {
        const day = byIndex.get(d.dayIndex);
        if (!day) continue;
        if (d.title && !day.title) await api.updateActivityDay(a.id, day.id, { title: d.title });
        for (const it of (d.items || [])) {
          await api.createActivityItem(a.id, {
            dayId: day.id, category: it.category || 'spot', title: it.title,
            vehicleNo: it.vehicleNo || '', place: it.place || '',
            startTime: it.startTime || '', endTime: it.endTime || '', notes: it.notes || '',
          });
        }
      }
      setAiNote(out.source === 'ai' ? '已由 AI 生成，可逐条调整。' : '当前未配置大模型，已按内置模板生成，可逐条调整。');
      reload();
    } catch (e) { toast(e.message); } finally { setAiBusy(false); }
  }

  async function removeDay(day) {
    if (!(await confirm({
      title: '删除行程日',
      message: `删除第 ${day.dayIndex} 天？这一天的行程条目会一并删除，照片和记录保留到活动。`,
      confirmText: '删除',
      danger: true,
    }))) return;
    try { await api.deleteActivityDay(a.id, day.id); reload(); } catch (e) { toast(e.message); }
  }

  const renderItem = (it) => {
    const cat = CATEGORY[it.category] || CATEGORY.other;
    const CatIcon = cat.Icon;
    return (
      <article key={it.id} className={`act-stop${it.done ? ' done' : ''}`}>
        <span className="act-stop-time">{itemTime(it) || cat.label}</span>
        <span className="act-stop-rail"><i><CatIcon size={12} /></i></span>
        <div className="act-stop-body">
          {it.category === 'transport' ? (
            <div className="act-ticket">
              <span className="act-ticket-no"><IconTrain size={13} />{it.vehicleNo || '交通'}</span>
              <div className="act-ticket-route">
                <b>{it.departPlace || '出发'}</b>
                <span className="act-ticket-arrow" aria-hidden="true" />
                <b>{it.arrivePlace || '到达'}</b>
              </div>
              <span className="act-ticket-meta">
                {[it.departTime && it.arriveTime ? `${it.departTime} - ${it.arriveTime}` : (it.departTime || it.arriveTime),
                  it.seat, it.bookingNo ? `预订 ${it.bookingNo}` : ''].filter(Boolean).join(' · ')}
              </span>
              {it.notes ? <span className="act-ticket-note">{it.notes}</span> : null}
            </div>
          ) : (
            <div className="act-stop-card">
              <b>{it.title}</b>
              <span className="act-stop-meta">
                {[it.place, it.bookingNo ? `预约 ${it.bookingNo}` : '', it.notes].filter(Boolean).join(' · ')}
              </span>
            </div>
          )}
          <div className="act-stop-actions">
            <button type="button" className="act-icon-btn" title={it.done ? '取消完成' : '标记完成'}
              onClick={async () => { try { await api.updateActivityItem(a.id, it.id, { done: !it.done }); reload(); } catch (e) { toast(e.message); } }}>
              <IconCheck size={13} />
            </button>
            <button type="button" className="act-icon-btn" title="编辑"
              onClick={() => setItemModal({ dayId: it.dayId || '', item: it })}>
              <IconPencil size={13} />
            </button>
            <button type="button" className="act-icon-btn danger" title="删除"
              onClick={async () => { try { await api.deleteActivityItem(a.id, it.id); reload(); } catch (e) { toast(e.message); } }}>
              <IconTrash size={13} />
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="act-itinerary">
      <div className="act-toolbar">
        <div className="act-toolbar-left">
          <button type="button" className="btn ghost mini" onClick={generateDaysFromDates}>
            <IconPlus size={13} />按日期生成每天
          </button>
          <button type="button" className="btn ghost mini" onClick={() => setItemModal({ dayId: days[0]?.id || '', item: null })}>
            <IconPlus size={13} />添加安排
          </button>
        </div>
        <div className="act-ai-inline">
          <input className="i" value={aiPrefs} maxLength={400}
            placeholder="告诉 AI 偏好：孩子几岁、想轻松还是紧凑、有老人同行…"
            onChange={(e) => setAiPrefs(e.target.value)} />
          <button type="button" className="btn pri mini" disabled={aiBusy} onClick={runAi}>
            <IconSparkles size={13} />{aiBusy ? '生成中…' : 'AI 排行程'}
          </button>
        </div>
      </div>
      {aiNote ? <p className="act-inline-note"><IconSparkles size={12} />{aiNote}</p> : null}

      {days.length ? days.map((day) => (
        <section key={day.id} className="act-day-block">
          <header className="act-day-head">
            <span className="act-day-no">Day {day.dayIndex}</span>
            <span className="act-day-when">{day.date ? `${md(day.date)} ${weekday(day.date)}` : '日期未定'}</span>
            {day.title ? <b className="act-day-title">{day.title}</b> : null}
            {day.weather ? <span className="act-day-weather">{day.weather}</span> : null}
            <span className="act-day-spacer" />
            <button type="button" className="act-icon-btn" title="添加安排" onClick={() => setItemModal({ dayId: day.id, item: null })}>
              <IconPlus size={14} />
            </button>
            <button type="button" className="act-icon-btn danger" title="删除这一天" onClick={() => removeDay(day)}>
              <IconTrash size={14} />
            </button>
          </header>
          {(itemsByDay.get(day.id) || []).length ? (
            <div className="act-timeline">
              {(itemsByDay.get(day.id) || []).map(renderItem)}
            </div>
          ) : (
            <p className="act-day-empty">这一天还没有安排。</p>
          )}
        </section>
      )) : (
        <div className="act-blank">
          <p>还没有行程。可以「按日期生成每天」，再逐条添加交通、住宿和景点；也可以让 AI 先排一版。</p>
        </div>
      )}

      {looseItems.length ? (
        <section className="act-day-block">
          <header className="act-day-head">
            <span className="act-day-no">通用</span>
            <span className="act-day-when">未分配到具体某天</span>
            <span className="act-day-spacer" />
          </header>
          <div className="act-timeline">{looseItems.map(renderItem)}</div>
        </section>
      ) : null}

      {itemModal ? (
        <ItemFormModal activityId={a.id} dayId={itemModal.dayId} item={itemModal.item} days={days}
          onClose={() => setItemModal(null)} onDone={() => { setItemModal(null); reload(); }} />
      ) : null}
    </div>
  );
}

function ItemFormModal({ activityId, dayId, item, days, onClose, onDone }) {
  const toast = useToast();
  const editing = Boolean(item);
  const [category, setCategory] = useState(item?.category || 'spot');
  const [day, setDay] = useState(item?.dayId || dayId || '');
  const [title, setTitle] = useState(item?.title || '');
  const [notes, setNotes] = useState(item?.notes || '');
  const [fields, setFields] = useState(() => {
    const init = {};
    for (const key of ['vehicleNo', 'seat', 'departPlace', 'arrivePlace', 'departTime', 'arriveTime', 'bookingNo', 'place', 'startTime', 'endTime']) {
      init[key] = item?.[key] || '';
    }
    return init;
  });
  const [busy, setBusy] = useState(false);

  const dayOptions = [{ value: '', label: '通用（不属于某一天）' },
    ...days.map((d) => ({ value: d.id, label: `Day ${d.dayIndex}${d.date ? ` · ${md(d.date)}` : ''}${d.title ? ` · ${d.title}` : ''}` }))];
  const def = ITEM_FIELDS[category] || ITEM_FIELDS.other;

  async function submit() {
    if (!title.trim()) { toast('给这条安排起个名字'); return; }
    setBusy(true);
    try {
      const body = { dayId: day, category, title: title.trim(), notes: notes.trim(), ...fields };
      if (editing) await api.updateActivityItem(activityId, item.id, body);
      else await api.createActivityItem(activityId, body);
      onDone();
    } catch (e) { toast(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={editing ? '编辑安排' : '添加安排'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" disabled={busy} onClick={submit}>
          {busy ? '保存中…' : '保存'}
        </button>
      </div>}>
      <div className="act-form">
        <div className="act-cat-picker" role="tablist" aria-label="安排类别">
          {Object.entries(CATEGORY).map(([key, cfg]) => {
            const CatIcon = cfg.Icon;
            return (
              <button type="button" key={key} role="tab" aria-selected={category === key}
                className={`act-cat${category === key ? ' on' : ''}`}
                onClick={() => setCategory(key)}>
                <CatIcon size={16} />
                <span>{cfg.label}</span>
              </button>
            );
          })}
        </div>
        <label className="f"><span>标题</span>
          <input className="i" value={title} maxLength={120}
            placeholder={category === 'transport' ? '如：G102 杭州东 → 千岛湖' : category === 'hotel' ? '如：湖畔民宿' : '如：环湖骑行'}
            onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="act-form-grid">
          {def.map((f) => (
            <label className="f" key={f.key} style={{ gridColumn: `span ${f.span || 1}` }}>
              <span>{f.label}</span>
              <input className="i" value={fields[f.key] || ''} placeholder={f.placeholder || ''}
                onChange={(e) => setFields((cur) => ({ ...cur, [f.key]: e.target.value }))} />
            </label>
          ))}
        </div>
        <label className="f"><span>所属天</span>
          <Select value={day} onChange={setDay} ariaLabel="所属天" options={dayOptions} />
        </label>
        <label className="f"><span>备注</span>
          <textarea className="i" rows={2} value={notes} maxLength={500}
            placeholder="注意事项、集合点等" onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

/* ---------------- 记录 ---------------- */

function RecordsTab({ data, reload }) {
  const toast = useToast();
  const confirm = useConfirm();
  const a = data.activity;
  const days = data.days;
  const [uploading, setUploading] = useState('');
  const [composer, setComposer] = useState('');
  const [drafts, setDrafts] = useState({});
  const fileRefs = useRef(new Map());

  const logsBy = useMemo(() => {
    const m = new Map();
    for (const l of data.logs) {
      const key = l.dayId || '';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(l);
    }
    return m;
  }, [data.logs]);
  const mediaBy = useMemo(() => {
    const m = new Map();
    for (const item of data.media) {
      const key = item.dayId || '';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(item);
    }
    return m;
  }, [data.media]);

  async function upload(dayId, files) {
    if (!files?.length) return;
    setUploading(dayId || '__all__');
    try {
      const form = new FormData();
      for (const f of files) form.append('files', f);
      if (dayId) form.append('dayId', dayId);
      await api.uploadActivityMedia(a.id, form);
      toast(`已添加 ${files.length} 个文件`);
      reload();
    } catch (e) { toast(e.message); } finally { setUploading(''); }
  }

  async function saveNotes(day, text) {
    if (text === day.notes) return;
    try { await api.updateActivityDay(a.id, day.id, { notes: text }); reload(); } catch (e) { toast(e.message); }
  }

  async function submitLog(dayId, kind) {
    const key = `${dayId || '__all__'}:${kind}`;
    const text = (drafts[key] || '').trim();
    if (!text) { toast('先说点什么'); return; }
    try {
      await api.createActivityLog(a.id, { dayId, kind, text, authorKind: 'parent', authorName: '家长' });
      setDrafts((cur) => ({ ...cur, [key]: '' }));
      setComposer('');
      reload();
    } catch (e) { toast(e.message); }
  }

  async function removeLog(log) {
    if (!(await confirm({
      title: '删除记录',
      message: '删除这条记录？',
      confirmText: '删除',
      danger: true,
    }))) return;
    try { await api.deleteActivityLog(a.id, log.id); reload(); } catch (e) { toast(e.message); }
  }

  function MediaThumbs({ dayId }) {
    const list = mediaBy.get(dayId || '') || [];
    if (!list.length) return null;
    return (
      <div className="act-thumbs">
        {list.map((m) => (
          <span key={m.id} className={`act-thumb${m.kind === 'video' ? ' is-video' : ''}`}>
            {m.kind === 'photo'
              ? <img src={api.activityMediaUrl(a.id, m.id)} alt="" loading="lazy" />
              : <video src={api.activityMediaUrl(a.id, m.id)} preload="metadata" />}
            {m.kind === 'video' ? <span className="act-thumb-play" aria-hidden="true" /> : null}
          </span>
        ))}
      </div>
    );
  }

  function Logs({ dayId }) {
    const list = logsBy.get(dayId || '') || [];
    if (!list.length) return null;
    return (
      <ul className="act-logs">
        {list.map((l) => (
          <li key={l.id} className={`act-log act-log-${l.kind}`}>
            <span className="act-log-mark" aria-hidden="true">
              {l.kind === 'reflection' ? (l.mood || '感') : '记'}
            </span>
            <span className="act-log-body">
              <span className="act-log-text">{l.text}</span>
              <span className="act-log-meta">{l.authorName || '家人'} · {new Date(l.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span>
            </span>
            <button type="button" className="act-icon-btn danger" title="删除" onClick={() => removeLog(l)}>
              <IconTrash size={12} />
            </button>
          </li>
        ))}
      </ul>
    );
  }

  function Composer({ dayId }) {
    const dayKey = dayId || '__all__';
    return ['log', 'reflection'].map((kind) => {
      const key = `${dayKey}:${kind}`;
      if (composer !== key) return null;
      return (
        <div key={kind} className="act-composer">
          <input className="i" autoFocus value={drafts[key] || ''} maxLength={4000}
            placeholder={kind === 'reflection' ? '写下这次活动里最想记住的一点…' : '补充一条当天的记录…'}
            onChange={(e) => setDrafts((cur) => ({ ...cur, [key]: e.target.value }))}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitLog(dayId, kind); } }} />
          <button type="button" className="btn pri mini" onClick={() => submitLog(dayId, kind)}>保存</button>
          <button type="button" className="btn ghost mini" onClick={() => setComposer('')}>取消</button>
        </div>
      );
    });
  }

  function DayCard({ day, overall }) {
    const dayId = overall ? '' : day.id;
    const refKey = dayId || '__all__';
    return (
      <section className="act-rec">
        <header className="act-rec-head">
          {overall ? <span className="act-day-no">全程</span> : <span className="act-day-no">Day {day.dayIndex}</span>}
          <span className="act-rec-when">
            {overall ? '不属于某一天的照片、记录和整体感想' : [day.date ? `${md(day.date)} ${weekday(day.date)}` : '日期未定', day.title].filter(Boolean).join(' · ')}
          </span>
        </header>
        {!overall ? (
          <textarea className="act-rec-note" defaultValue={day.notes} rows={2} maxLength={4000}
            placeholder={`${md(day.date) || '这一天'}过得怎么样？随手写几句，生成文案时 AI 会参考。`}
            onBlur={(e) => saveNotes(day, e.target.value)} />
        ) : null}
        <div className="act-rec-actions">
          <button type="button" className="btn ghost mini" disabled={uploading === refKey}
            onClick={() => fileRefs.current.get(refKey)?.click()}>
            <IconCamera size={13} />{uploading === refKey ? '上传中…' : '照片 / 视频'}
          </button>
          <button type="button" className="btn ghost mini" onClick={() => setComposer(`${refKey}:log`)}>加记录</button>
          <button type="button" className="btn ghost mini" onClick={() => setComposer(`${refKey}:reflection`)}>写感想</button>
          <input type="file" multiple accept="image/*,video/*" style={{ display: 'none' }}
            ref={(el) => { if (el) fileRefs.current.set(refKey, el); }}
            onChange={(e) => { upload(dayId, e.target.files); e.target.value = ''; }} />
        </div>
        <Composer dayId={dayId} />
        <MediaThumbs dayId={dayId} />
        <Logs dayId={dayId} />
      </section>
    );
  }

  return (
    <div className="act-records">
      {days.length ? days.map((day) => <DayCard key={day.id} day={day} />) : (
        <div className="act-blank">
          <p>先在「行程」里生成每天，就能按天记录。也可以直接在下面写全程记录。</p>
        </div>
      )}
      <DayCard day={null} overall />
    </div>
  );
}

/* ---------------- 相册 ---------------- */

function GalleryTab({ data, reload }) {
  const toast = useToast();
  const a = data.activity;
  const [preview, setPreview] = useState(null);
  const [dayFilter, setDayFilter] = useState('');
  const dayLabel = (dayId) => {
    const d = data.days.find((x) => x.id === dayId);
    return d ? `Day ${d.dayIndex}` : '全程';
  };
  const list = data.media.filter((m) => {
    if (!dayFilter) return true;
    if (dayFilter === '__all__') return !m.dayId;
    return m.dayId === dayFilter;
  });
  return (
    <div>
      <div className="act-toolbar">
        <Select value={dayFilter} onChange={setDayFilter} ariaLabel="按天筛选"
          options={[
            { value: '', label: `全部 ${data.media.length} 个` },
            { value: '__all__', label: '全程' },
            ...data.days.map((d) => ({ value: d.id, label: `Day ${d.dayIndex}${d.date ? ` · ${md(d.date)}` : ''}` })),
          ]} />
        <span className="act-toolbar-hint">点开可看大图、写说明或删除</span>
      </div>
      {list.length ? (
        <div className="act-gal">
          {list.map((m) => (
            <button type="button" key={m.id} className="act-gal-item" onClick={() => setPreview(m)}>
              {m.kind === 'photo'
                ? <img src={api.activityMediaUrl(a.id, m.id)} alt={m.caption || ''} loading="lazy" />
                : <video src={api.activityMediaUrl(a.id, m.id)} preload="metadata" />}
              <span className="act-gal-tag">
                {m.kind === 'video' ? '视频' : dayLabel(m.dayId)}
                {a.coverIsCustom && a.coverMediaId === m.id ? <em className="act-gal-cover">封面</em> : null}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="act-blank"><p>还没有照片和视频。到「记录」里按天上传。</p></div>
      )}

      {preview ? (
        <Modal wide title={preview.kind === 'photo' ? '照片' : '视频'} onClose={() => setPreview(null)}
          footer={<div className="modal-actions">
            <button type="button" className="btn ghost mini danger"
              onClick={async () => {
                try { await api.deleteActivityMedia(a.id, preview.id); setPreview(null); reload(); } catch (e) { toast(e.message); }
              }}><IconTrash size={12} />删除</button>
            {preview.kind === 'photo' ? (
              <button type="button" className="btn ghost mini"
                disabled={a.coverIsCustom && a.coverMediaId === preview.id}
                onClick={async () => {
                  try {
                    await api.updateActivity(a.id, { coverMediaId: preview.id });
                    toast('已设为活动封面');
                    setPreview(null);
                    reload();
                  } catch (e) { toast(e.message); }
                }}>
                <IconImage size={12} />{a.coverIsCustom && a.coverMediaId === preview.id ? '当前封面' : '设为封面'}
              </button>
            ) : null}
            <button type="button" className="btn pri mini" onClick={() => setPreview(null)}>关闭</button>
          </div>}>
          <div className="act-preview">
            {preview.kind === 'photo'
              ? <img src={api.activityMediaUrl(a.id, preview.id)} alt="" />
              : <video src={api.activityMediaUrl(a.id, preview.id)} controls />}
            <label className="f"><span>说明</span>
              <input className="i" defaultValue={preview.caption} maxLength={120} placeholder="给这张照片写一句话"
                onBlur={async (e) => {
                  try { await api.updateActivityMedia(a.id, preview.id, { caption: e.target.value }); toast('说明已保存'); } catch (err) { toast(err.message); }
                }} />
            </label>
            <p className="act-preview-meta">{dayLabel(preview.dayId)}{preview.fileSize ? ` · ${fmtSize(preview.fileSize)}` : ''}</p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/* ---------------- AI 工具 ---------------- */

function AiTab({ data }) {
  const toast = useToast();
  const a = data.activity;
  const photos = data.media.filter((m) => m.kind === 'photo');
  const [style, setStyle] = useState('moments');
  const [caption, setCaption] = useState(null);
  const [captionBusy, setCaptionBusy] = useState(false);
  const [videoCaption, setVideoCaption] = useState('');
  const [videoBusy, setVideoBusy] = useState(false);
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
        } catch { /* 下一轮重试 */ }
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [videos, a.id]);

  async function genCaption() {
    setCaptionBusy(true);
    try { setCaption(await api.aiActivityCaption(a.id, { style })); } catch (e) { toast(e.message); } finally { setCaptionBusy(false); }
  }

  async function genVideo() {
    setVideoBusy(true);
    try {
      const out = await api.createActivityVideo(a.id, { caption: videoCaption.trim() || a.title, style: 'warm' });
      setVideos((cur) => [{ id: out.id, status: 'queued', photoCount: photos.length, createdAt: new Date().toISOString() }, ...cur]);
      toast('开始生成，照片越多耗时越久');
    } catch (e) { toast(e.message); } finally { setVideoBusy(false); }
  }

  const pendingCount = videos.filter((v) => v.status === 'queued' || v.status === 'running').length;

  return (
    <div className="act-ai">
      <section className="act-ai-block">
        <header className="act-ai-head">
          <h4><IconSparkles size={15} />生成分享文案</h4>
          <p>把行程、每天的文字和感想交给 AI，写成可以直接发的文字。</p>
        </header>
        <div className="act-seg" role="tablist" aria-label="文案风格">
          {Object.entries(CAPTION_STYLE).map(([key, cfg]) => (
            <button type="button" key={key} role="tab" aria-selected={style === key}
              className={`act-seg-btn${style === key ? ' on' : ''}`} onClick={() => setStyle(key)}>
              <b>{cfg.label}</b><small>{cfg.hint}</small>
            </button>
          ))}
        </div>
        <div className="act-ai-actions">
          <button type="button" className="btn pri mini" disabled={captionBusy} onClick={genCaption}>
            {captionBusy ? '正在写…' : '生成文案'}
          </button>
          {caption ? (
            <button type="button" className="btn ghost mini"
              onClick={async () => {
                try { await navigator.clipboard.writeText(caption.text); toast('已复制'); } catch { toast('复制失败，请手动选择'); }
              }}>复制</button>
          ) : null}
        </div>
        {caption ? (
          <div className="act-ai-result">
            <textarea className="act-ai-text" rows={6} value={caption.text} maxLength={2000}
              onChange={(e) => setCaption({ ...caption, text: e.target.value })} />
            <span className="act-ai-source">
              {caption.source === 'ai' ? 'AI 生成，可直接改' : '未配置大模型，使用内置模板，可直接改'}
            </span>
          </div>
        ) : <p className="act-ai-hint">生成后可以在这里直接修改再复制。</p>}
      </section>

      <section className="act-ai-block">
        <header className="act-ai-head">
          <h4><IconVideo size={15} />活动视频</h4>
          <p>{photos.length
            ? `用 ${photos.length} 张照片自动剪一支短片：1280×720，照片带转场，开头一行字幕。`
            : '先在「记录」里上传照片，再来生成视频。'}</p>
        </header>
        <div className="act-ai-actions">
          <input className="i" value={videoCaption} maxLength={160} placeholder="片头字幕，默认用活动名"
            onChange={(e) => setVideoCaption(e.target.value)} />
          <button type="button" className="btn pri mini" disabled={videoBusy || !photos.length} onClick={genVideo}>
            {videoBusy ? '提交中…' : '生成视频'}
          </button>
        </div>
        {videos.length ? (
          <ul className="act-videos">
            {videos.map((v) => (
              <li key={v.id} className={`act-video act-video-${v.status}`}>
                {v.status === 'done' ? (
                  <video controls preload="metadata" src={api.activityVideoUrl(a.id, v.id)} />
                ) : (
                  <div className="act-video-wait">
                    {v.status === 'failed' ? (
                      <>生成失败：{v.message || '未知原因'}</>
                    ) : (
                      <><IconRefresh size={13} className="act-spin" />{v.status === 'running' ? '生成中' : '排队中'}，{v.photoCount || photos.length} 张照片</>
                    )}
                  </div>
                )}
                <div className="act-video-meta">
                  <span>{v.createdAt ? new Date(v.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : ''}{v.duration ? ` · ${Math.round(v.duration)} 秒` : ''}</span>
                  <button type="button" className="act-icon-btn danger" title="删除视频"
                    onClick={async () => {
                      try { await api.deleteActivityVideo(a.id, v.id); setVideos((cur) => cur.filter((x) => x.id !== v.id)); } catch (e) { toast(e.message); }
                    }}><IconTrash size={12} /></button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {pendingCount ? <p className="act-ai-hint">生成中，离开页面也没关系，回来会继续显示结果。</p> : null}
      </section>
    </div>
  );
}
