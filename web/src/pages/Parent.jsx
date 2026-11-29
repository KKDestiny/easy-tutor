import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth, setSchoolScope } from '../api.js';
import { ConfirmDialog, ErrBox, LearnerAvatar, Loading, Meter, Modal, PageHead, Select, ThemeToggle, useToast } from '../components.jsx';
import ProviderLogo from '../ProviderLogo.jsx';
import { fmtInt, shortTokens } from '../usageFormat.js';
import {
  IconArrowRight, IconArrowUpRight, IconAudit, IconBookMarked, IconCalendar, IconCheck, IconCheckCircle, IconChevronDown,
  IconChevronRight, IconDashboard, IconEye, IconEyeOff, IconKey, IconLamp, IconLibrary, IconLogout, IconMessages, IconModel,
  IconDownload, IconMonitor, IconNotebook, IconPlus, IconReport, IconSchool, IconSettings, IconSparkles, IconTarget, IconTeacher, IconTrash, IconUpload, IconUsage, IconUsers, SubjectIcon,
} from '../icons.jsx';
import ModelSettings from './ModelSettings.jsx';
import Usage from './Usage.jsx';
import ReadingLib from './ReadingLib.jsx';
import Specials from './Specials.jsx';
import AIApps from './AIApps.jsx';
import Staff from './Staff.jsx';
import Evaluation from './Evaluation.jsx';
import SchoolSettings from './SchoolSettings.jsx';
import SchoolOverview from './SchoolOverview.jsx';

const CONTENT_SECTIONS = [
  { key: 'content', label: '教材管理', icon: IconBookMarked, group: '内容' },
  { key: 'readinglib', label: '课外书管理', icon: IconLibrary, group: '内容' },
  { key: 'specials', label: '专项训练', icon: IconTarget, group: '内容' },
  { key: 'aiapps', label: 'AI 应用', icon: IconSparkles, group: '内容' },
];
const SYSTEM_SECTIONS = [
  { key: 'settings', label: '大模型设置', icon: IconModel, group: '系统' },
  { key: 'usage', label: 'AI 用量', icon: IconUsage, group: '系统' },
  { key: 'audit', label: '审计日志', icon: IconAudit, group: '系统' },
  { key: 'system', label: '系统设置', icon: IconSettings, group: '系统' },
];

const MODES = {
  family: {
    key: 'family',
    label: '家庭',
    modeLabel: '家庭模式',
    brandSub: '家庭管理',
    identity: '家长管理员',
    kidLabel: '孩子端',
    noun: '孩子',
    homeKey: 'dash',
    sections: [
      { key: 'dash', label: '概览', icon: IconDashboard },
      { key: 'learners', label: '孩子', icon: IconUsers },
      { key: 'prep', label: '备课', icon: IconNotebook, group: '教学' },
      { key: 'qa', label: '问答记录', icon: IconMessages, group: '教学' },
      { key: 'reports', label: '教学报告', icon: IconReport, group: '教学' },
      ...CONTENT_SECTIONS,
      ...SYSTEM_SECTIONS,
    ],
    groups: ['教学', '内容', '系统'],
  },
  school: {
    key: 'school',
    label: '学校',
    modeLabel: '学校模式',
    brandSub: '学校管理',
    identity: '学校管理员',
    kidLabel: '学生端',
    noun: '学生',
    homeKey: 'schooldash',
    sections: [
      { key: 'schooldash', label: '学校概览', icon: IconDashboard },
      { key: 'learners', label: '学生', icon: IconUsers, group: '教学管理' },
      { key: 'staff', label: '教师', icon: IconTeacher, group: '教学管理' },
      { key: 'evaluation', label: '评价中心', icon: IconCheckCircle, group: '教学管理' },
      ...CONTENT_SECTIONS,
      { key: 'school', label: '学校设置', icon: IconSchool, group: '系统' },
      ...SYSTEM_SECTIONS,
    ],
    groups: ['教学管理', '内容', '系统'],
  },
};

const GRADE_OPTIONS = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级', '初一', '初二', '初三', '高一', '高二', '高三']
  .map((g) => ({ value: g, label: g }));
const TERM_OPTIONS = [{ value: '上', label: '上学期' }, { value: '下', label: '下学期' }];
const EDITION_OPTIONS = ['人教版', '北师大版', '苏教版'].map((v) => ({ value: v, label: v }));

export default function Parent() {
  const nav = useNavigate();
  const toast = useToast();
  // 部署模式由服务端在初始化时确定，前端只跟随，不允许浏览器侧切换。
  const [mode, setMode] = useState('family');
  const [modeLoaded, setModeLoaded] = useState(false);
  const [section, setSection] = useState('dash');
  const [learners, setLearners] = useState([]);
  const [groups, setGroups] = useState([]);
  const [lid, setLid] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [aiDash, setAiDash] = useState({ loading: true, total: null, entities: [], models: null, apps: null });

  const loadLearners = useCallback(async () => {
    try {
      const [list, groupData] = await Promise.all([api.learners(), api.learnerGroups()]);
      setLearners(list);
      setGroups(groupData?.groups || []);
      setLid((cur) => (list.some((l) => l.id === cur) ? cur : (list[0]?.id || null)));
    } catch (e) {
      if (e.status === 401) { auth.clear(); nav('/parent/login', { replace: true }); return; }
      setError(e);
    } finally { setLoading(false); }
  }, [nav]);

  useEffect(() => {
    let alive = true;
    api.me().then((me) => {
      if (!alive) return;
      const next = me?.mode === 'school' ? 'school' : 'family';
      setMode(next);
      setSection((cur) => (MODES[next].sections.some((s) => s.key === cur) ? cur : MODES[next].homeKey));
    }).catch(() => { /* 未登录时由下面的数据加载统一跳转登录页 */ })
      .finally(() => { if (alive) setModeLoaded(true); });
    return () => { alive = false; };
  }, []);

  // 家庭模式固定绑定家庭空间；学校模式跟随管理端当前学校。
  useEffect(() => {
    setSchoolScope(mode === 'family' ? 'school_default' : '');
  }, [mode]);

  // 模式确认后再拉数据，避免学校部署先按家庭上下文误取一次。
  useEffect(() => {
    if (!modeLoaded) return;
    loadLearners();
  }, [modeLoaded, loadLearners]);

  useEffect(() => {
    if (section !== 'dash') return undefined;
    let alive = true;
    setAiDash((cur) => ({ ...cur, loading: true }));
    Promise.all([
      api.usageOverview().catch(() => null),
      api.usageEntities({ scope: 'learner' }).catch(() => null),
      api.models().catch(() => null),
      api.aiApps().catch(() => null),
    ]).then(([usage, entityData, models, appData]) => {
      if (!alive) return;
      setAiDash({
        loading: false,
        total: usage?.total || null,
        entities: entityData?.entities || [],
        models,
        apps: appData?.apps || null,
      });
    });
    return () => { alive = false; };
  }, [section]);

  function logout() { auth.clear(); nav('/parent/login', { replace: true }); }

  async function impersonate(learnerId) {
    try {
      const out = await api.switchLearner(learnerId);
      auth.set({ token: out.token, role: 'learner', learner: out.learner });
      nav('/kid');
    } catch (e) { toast(e.message); }
  }

  async function switchModel(providerId, modelId) {
    const cfg = aiDash.models;
    if (!cfg) return;
    const body = {
      currentId: providerId,
      providers: (cfg.providers || []).map((p) => ({
        id: p.id,
        presetKey: p.presetKey || '',
        name: p.name,
        protocol: p.protocol,
        baseUrl: p.baseUrl,
        models: (p.models || []).map((m) => ({
          id: m.id,
          contextWindow: m.contextWindow ?? null,
          maxTokens: m.maxTokens ?? null,
        })),
        currentModel: p.id === providerId ? modelId : (p.currentModel || p.models?.[0]?.id || ''),
        headers: (p.headers || []).map((h) => ({ name: h.name, value: h.value || '' })),
        enabled: p.enabled !== false,
        lastTest: p.lastTest || '',
      })),
    };
    try {
      const saved = await api.saveModels(body);
      setAiDash((cur) => ({ ...cur, models: saved }));
      toast(saved?.active
        ? `当前模型：${saved.active.providerName} · ${saved.active.model}`
        : `当前模型：${modelId}`);
    } catch (e) {
      toast(e.message);
      throw e;
    }
  }

  const learner = learners.find((l) => l.id === lid);
  const currentMode = MODES[mode];
  const sections = currentMode.sections;
  const active = sections.find((s) => s.key === section) || sections[0];

  if (loading || !modeLoaded) return <div className="center"><Loading text="正在读取本机数据…" /></div>;

  const renderSideButton = (s) => {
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
  };

  return (
    <div className="admin" data-mode={mode}>
      <aside className="pside">
        <div className="side-brand">
          <span className="brandmark">
            {mode === 'family' ? <IconLampMark /> : <IconSchool size={21} />}
          </span>
          <span className="side-brand-text"><b>小灯学习台</b><small>{currentMode.brandSub}</small></span>
        </div>

        <nav className="side-nav" aria-label={`${currentMode.modeLabel}导航`}>
          <div className="side-group side-group-top">
            {sections.filter((s) => !s.group).map(renderSideButton)}
          </div>
          {currentMode.groups.map((group) => (
            <div className="side-group" key={group}>
              <span className="side-group-label">{group}</span>
              {sections.filter((s) => s.group === group).map(renderSideButton)}
            </div>
          ))}
        </nav>

      </aside>

      <div className="admin-main">
        <header className="admin-top">
          <div className="crumb">
            <span>{currentMode.modeLabel}</span>
            <IconChevronRight size={13} />
            <b>{active.label}</b>
          </div>
          <div className="spacer" />
          <button className="btn ghost mini kidlink" aria-label={`进入${currentMode.kidLabel}`} onClick={() => {
            const target = learners.find((l) => l.id === lid) || learners.find((l) => !l.disabled);
            if (target && !target.disabled) impersonate(target.id);
            else if (target?.disabled) toast(`当前${currentMode.noun}已禁用，请先在「${currentMode.noun === '孩子' ? '孩子' : '学生'}」中启用`);
            else if (learners.length) toast(`没有可用的${currentMode.noun}，请先启用账号`);
            else nav('/pair');
          }}>
            <IconMonitor size={15} />
            <span>{currentMode.kidLabel}</span>
            <IconArrowUpRight size={14} />
          </button>
          <span className="admin-user">
            <span className="avatar sm">管</span>
            <span>{currentMode.identity}</span>
          </span>
          <ThemeToggle />
          <button className="iconbtn" onClick={logout} aria-label="退出管理后台" title="退出">
            <IconLogout size={17} />
          </button>
        </header>

        <main className="admin-content">
          {error ? <ErrBox error={error} onRetry={loadLearners} /> : null}

          {mode === 'family' && section === 'dash' && (
            <Dash learners={learners} ai={aiDash} onPair={async (id) => {
              try { const out = await api.pairCode(id); toast(`配对码 ${out.code}(10 分钟内有效)`); } catch (e) { toast(e.message); }
            }} onImpersonate={impersonate} onPick={(id) => { setLid(id); setSection('prep'); }}
              onOpenUsage={() => setSection('usage')} onOpenSettings={() => setSection('settings')}
              onOpenApps={() => setSection('aiapps')} onSwitchModel={switchModel} />
          )}
          {mode === 'school' && section === 'schooldash' && (
            <SchoolOverview onOpenEvaluation={() => setSection('evaluation')} onOpenStaff={() => setSection('staff')} />
          )}
          {section === 'learners' && learner && (
            <Learners mode={mode} learners={learners} groups={groups} learner={learner} lid={lid} setLid={setLid}
              onSaved={loadLearners} onGroupsChanged={loadLearners} onAdd={async (body) => {
                try { await api.createLearner(body); await loadLearners(); toast(`${currentMode.noun}已创建`); }
                catch (e) { toast(e.message); }
              }} />
          )}
          {section === 'content' && <Content learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {section === 'readinglib' && <ReadingLib />}
          {section === 'specials' && <Specials />}
          {section === 'aiapps' && <AIApps />}
          {mode === 'family' && section === 'prep' && learner && <Prep learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {mode === 'family' && section === 'qa' && learner && <QA key={learner.id} learner={learner} learners={learners} lid={lid} setLid={setLid} />}
          {mode === 'family' && section === 'reports' && learner && <Reports learner={learner} learners={learners} groups={groups} lid={lid} setLid={setLid} />}
          {mode === 'school' && section === 'staff' && <Staff />}
          {mode === 'school' && section === 'evaluation' && <Evaluation />}
          {section === 'usage' && <Usage />}
          {section === 'settings' && <ModelSettings />}
          {section === 'audit' && <Audit />}
          {mode === 'school' && section === 'school' && <SchoolSettings onSchoolChanged={loadLearners} />}
          {section === 'system' && <SystemSettings />}
        </main>
      </div>
    </div>
  );
}

function IconLampMark() {
  return <IconLamp size={21} />;
}

/* ---------------- 概览 ---------------- */
function Dash({ learners, ai, onPair, onImpersonate, onPick, onOpenUsage, onOpenSettings, onOpenApps, onSwitchModel }) {
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [switchingModel, setSwitchingModel] = useState(false);
  const modelSwitchRef = useRef(null);
  const totalMinutes = learners.reduce((sum, l) => sum + (Number(l.dailyLimit) || 0), 0);
  const subjectCount = new Set(
    learners.flatMap((l) => (l.subjects || []).filter((s) => s.on !== false).map((s) => s.key)),
  ).size;
  const total = ai?.total;
  const model = ai?.models?.active;
  const activeProvider = ai?.models?.providers?.find((p) => p.id === model?.providerId);
  const switchProviders = (ai?.models?.providers || []).filter(
    (p) => p.enabled !== false && p.hasKey && (p.models || []).length > 0,
  );
  const usageByLearner = new Map((ai?.entities || []).map((x) => [x.refId, x]));
  const appCount = ai?.apps ? ai.apps.length : 0;
  const onlineAppCount = ai?.apps ? ai.apps.filter((a) => a.status === 'online').length : 0;
  const usageLoading = ai?.loading;
  const usageUnavailable = !usageLoading && !total;
  const metric = (value) => (usageLoading ? '读取中' : total ? `${fmtInt(value)} 次` : '暂无');

  useEffect(() => {
    if (!modelMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (modelSwitchRef.current && !modelSwitchRef.current.contains(e.target)) setModelMenuOpen(false);
    };
    const onKeyDown = (e) => { if (e.key === 'Escape') setModelMenuOpen(false); };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [modelMenuOpen]);

  async function pickModel(providerId, modelId) {
    if (switchingModel) return;
    if (providerId === model?.providerId && modelId === model?.model) {
      setModelMenuOpen(false);
      return;
    }
    setSwitchingModel(true);
    try {
      await onSwitchModel(providerId, modelId);
      setModelMenuOpen(false);
    } catch {
      // 错误提示由上层统一处理，菜单保留以便重试
    } finally {
      setSwitchingModel(false);
    }
  }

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
        <button type="button" className="stat stat-link" onClick={onOpenApps} title="打开 AI 应用">
          <span>AI 应用</span>
          <b>{ai?.loading ? '…' : ai?.apps ? appCount : '暂无'}</b>
          <span>{ai?.loading ? '正在读取' : ai?.apps ? `${onlineAppCount} 个已上线 · 点击管理` : '点击进入管理'}</span>
          <i className="stat-go" aria-hidden="true"><IconArrowRight size={14} /></i>
        </button>
      </div>

      <section className="ai-status" aria-label="AI 运行状态">
        <div className="ai-status-model">
          <button
            type="button"
            className="ai-model-main"
            onClick={onOpenSettings}
            title="打开大模型设置"
            aria-label="打开大模型设置"
          >
            <ProviderLogo provider={activeProvider || { name: model?.providerName }} size={38} />
            <span className="ai-status-copy">
              <span className="ai-status-label">当前大模型</span>
              <b title={model ? model.model : ''}>
                {usageLoading
                  ? '正在读取模型配置…'
                  : model ? model.model : '尚未配置可用模型'}
              </b>
              <small>
                {usageLoading
                  ? '稍候会显示当前调用的供应商与模型'
                  : model
                    ? `${model.providerName}${model.usable ? '' : ' · 请检查 Key 与地址'}`
                    : '完成配置后，问答与备课才会调用模型'}
              </small>
            </span>
            {!usageLoading ? (
              <span className={`pill ${model?.usable ? 'ok' : 'warn'}`}>
                {model ? (model.usable ? '可用' : '待完善') : '未配置'}
              </span>
            ) : null}
            <IconChevronRight size={14} className="ai-model-open" />
          </button>

          <div className="model-switch" ref={modelSwitchRef}>
            <button
              type="button"
              className="btn ghost mini"
              onClick={() => setModelMenuOpen((open) => !open)}
              disabled={switchingModel}
              aria-haspopup="menu"
              aria-expanded={modelMenuOpen}
              aria-label="切换使用的大模型"
            >
              {switchingModel ? '切换中…' : '切换模型'} <IconChevronDown size={13} className={modelMenuOpen ? 'rot' : ''} />
            </button>
            {modelMenuOpen ? (
              <div className="model-menu" role="menu" aria-label="切换使用的大模型">
                <div className="model-menu-head">切换使用的大模型</div>
                {switchProviders.length === 0 ? (
                  <div className="model-menu-empty">还没有可用模型，请先完成 API Key 与模型配置。</div>
                ) : switchProviders.map((p) => (
                  <div className="model-group" key={p.id} role="group" aria-label={p.name}>
                    <div className="model-group-name">
                      <ProviderLogo provider={p} size={16} />
                      <span>{p.name}</span>
                    </div>
                    {p.models.map((m) => {
                      const isCurrent = p.id === model?.providerId && m.id === model?.model;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          className={`model-option${isCurrent ? ' on' : ''}`}
                          disabled={switchingModel}
                          onClick={() => pickModel(p.id, m.id)}
                        >
                          <span className="model-option-check">{isCurrent ? <IconCheck size={14} /> : null}</span>
                          <span className="model-option-name">{m.id}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
                <button
                  type="button"
                  className="model-menu-settings"
                  onClick={() => { setModelMenuOpen(false); onOpenSettings(); }}
                >
                  <IconSettings size={14} />打开大模型设置
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="ai-status-usage">
          <div className="ai-metrics">
            <div>
              <span>累计 Token</span>
              <b title={total ? `${fmtInt(total.totalTokens)} tokens` : ''}>
                {usageLoading ? '读取中' : total ? shortTokens(total.totalTokens) : '暂无'}
              </b>
            </div>
            <div><span>模型调用</span><b>{metric(total?.calls || 0)}</b></div>
            <div><span>失败</span><b className={total?.errors ? 'bad' : ''}>{metric(total?.errors || 0)}</b></div>
          </div>
          <button className="btn ghost mini" onClick={onOpenUsage}>查看用量 <IconArrowRight size={13} /></button>
        </div>
      </section>

      <div className="learner-grid">
        {learners.map((l) => {
          const enabled = (l.subjects || []).filter((s) => s.on !== false);
          const usage = usageByLearner.get(l.id);
          return (
            <article className="card learner-card" key={l.id}>
              <div className="learner-card-top">
                <LearnerAvatar learner={l} className="lg" />
                <div className="grow learner-id">
                  <h3>{l.name}</h3>
                  <span>{[l.grade, `${l.term}学期`, l.edition].filter(Boolean).join(' · ')}</span>
                </div>
                <span className={`pill ${l.disabled ? 'warn' : 'pen'}`}>
                  {l.disabled ? '已禁用' : `${enabled.length} 科`}
                </span>
              </div>
              <div className="kvline">
                <span>每日使用限额</span>
                <b>{l.dailyLimit} 分钟</b>
              </div>
              <div className="learner-token">
                <span className="learner-token-ic"><IconSparkles size={15} /></span>
                <div className="learner-token-copy">
                  <span>累计 Token</span>
                  <small>
                    {usageLoading
                      ? '正在读取'
                      : usageUnavailable
                        ? '用量读取失败'
                        : usage
                          ? `${fmtInt(usage.calls)} 次调用${usage.errors ? `，${fmtInt(usage.errors)} 次失败` : ''}`
                          : '还没有模型调用'}
                  </small>
                </div>
                <b title={usage ? `${fmtInt(usage.totalTokens)} tokens` : ''}>
                  {usageLoading
                    ? '读取中'
                    : usageUnavailable
                      ? '暂无'
                      : shortTokens(usage?.totalTokens || 0)}
                </b>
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
                <button className="btn ghost mini" disabled={l.disabled} title={l.disabled ? '账号已禁用' : ''} onClick={() => onImpersonate(l.id)}>孩子视角</button>
                <button className="btn ghost mini" disabled={l.disabled} title={l.disabled ? '账号已禁用' : ''} onClick={() => onPair(l.id)}>生成配对码</button>
              </div>
            </article>
          );
        })}
      </div>

      {learners.length === 0 ? (
        <div className="card empty-state">
          <span className="empty-icon"><IconUsers size={22} /></span>
          <b>还没有学习者</b>
          <p className="muted">先到「用户」添加一个孩子，再为这个年级导入教材。</p>
        </div>
      ) : null}
    </>
  );
}

function LearnerGroupList({ learners, groups, lid, setLid, activeGroupId = null, onPickGroup = null }) {
  function renderLearner(l) {
    const on = l.id === lid && !activeGroupId;
    return (
      <button
        key={l.id}
        type="button"
        className={`learner-list-item${on ? ' on' : ''}`}
        aria-current={on ? 'true' : undefined}
        onClick={() => setLid(l.id)}
      >
        <LearnerAvatar learner={l} className="lg" />
        <span className="learner-list-copy">
          <b>{l.name}</b>
          <small>{[l.grade, `${l.term}学期`].filter(Boolean).join(' · ')}</small>
        </span>
        {l.disabled ? <span className="pill warn">禁用</span> : <IconChevronRight size={15} />}
      </button>
    );
  }

  if (!groups.length) {
    return <div className="learner-list">{learners.map(renderLearner)}</div>;
  }

  const groupIds = new Set(groups.map((g) => g.id));
  const assigned = new Map(groups.map((g) => [g.id, []]));
  const ungrouped = [];
  for (const learner of learners) {
    if (learner.groupId && groupIds.has(learner.groupId)) assigned.get(learner.groupId).push(learner);
    else ungrouped.push(learner);
  }

  return (
    <div className="learner-groups">
      {groups.map((group) => {
        const list = assigned.get(group.id) || [];
        const on = activeGroupId === group.id;
        return (
          <section className="learner-group" key={group.id}>
            {onPickGroup ? (
              <button
                type="button"
                className={`learner-group-head learner-group-pick${on ? ' on' : ''}`}
                aria-current={on ? 'true' : undefined}
                onClick={() => onPickGroup(group.id)}
              >
                <b>{group.name}</b>
                <span>{list.length} 人</span>
                <IconChevronRight size={14} />
              </button>
            ) : (
              <div className="learner-group-head"><b>{group.name}</b><span>{list.length} 人</span></div>
            )}
            <div className="learner-list">
              {list.length ? list.map(renderLearner) : <div className="learner-group-empty">暂无学生</div>}
            </div>
          </section>
        );
      })}
      {ungrouped.length ? (
        <section className="learner-group">
          <div className="learner-group-head"><b>未分组</b><span>{ungrouped.length} 人</span></div>
          <div className="learner-list">{ungrouped.map(renderLearner)}</div>
        </section>
      ) : null}
    </div>
  );
}

function GroupManager({ groups, onClose, onChanged }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [grade, setGrade] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [schools, setSchools] = useState([]);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const gradeOptions = [{ value: '', label: '不指定年级' }, ...GRADE_OPTIONS];

  useEffect(() => {
    api.school().then((out) => setSchools(out.schools || [])).catch(() => {});
  }, []);

  async function createGroup() {
    if (!name.trim()) { toast('请填写班级名称'); return; }
    setBusy(true);
    try {
      await api.createLearnerGroup({ name: name.trim(), grade, schoolId: schoolId || undefined });
      setName('');
      setGrade('');
      await onChanged();
      toast('班级已创建');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!editing?.name.trim()) { toast('请填写班级名称'); return; }
    setBusy(true);
    try {
      await api.patchLearnerGroup(editing.id, { name: editing.name.trim(), grade: editing.grade });
      setEditing(null);
      await onChanged();
      toast('班级已更新');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeGroup() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const out = await api.deleteLearnerGroup(deleteTarget.id);
      setDeleteTarget(null);
      await onChanged();
      toast(out.ungroupedLearners ? `班级已删除，${out.ungroupedLearners} 位学习者已移到未分组` : '班级已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        title="管理班级"
        onClose={() => { if (!busy) onClose(); }}
        footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose} disabled={busy}>关闭</button></div>}
      >
        <p className="hint">班级即用户分组。一个班级可以放多个学生，学习者可在「用户」设置里切换班级。</p>
        <div className="group-create">
          {schools.length > 1 ? (
            <label className="f" style={{ marginBottom: 8 }}><span>所属学校</span>
              <Select value={schoolId} onChange={setSchoolId} ariaLabel="班级所属学校"
                options={[{ value: '', label: '选择学校' }, ...schools.map((s) => ({ value: s.id, label: s.name }))]} />
            </label>
          ) : null}
          <div className="field-pair">
            <label className="f"><span>班级名称</span>
              <input className="i" value={name} onChange={(e) => setName(e.target.value)} placeholder="如：一年级 1 班" maxLength={40} />
            </label>
            <label className="f"><span>年级</span>
              <Select value={grade} onChange={setGrade} options={gradeOptions} ariaLabel="班级年级" />
            </label>
          </div>
          <button type="button" className="btn pri mini" onClick={createGroup} disabled={busy}>
            <IconPlus size={14} />添加班级
          </button>
        </div>

        <div className="group-manage-list">
          {groups.map((group) => (
            <div className="group-manage-row" key={group.id}>
              {editing?.id === group.id ? (
                <>
                  <input className="i" value={editing.name} maxLength={40}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  <Select value={editing.grade} onChange={(v) => setEditing({ ...editing, grade: v })}
                    options={gradeOptions} ariaLabel="班级年级" />
                  <button className="btn pri mini" onClick={saveEdit} disabled={busy}>保存</button>
                  <button className="btn ghost mini" onClick={() => setEditing(null)} disabled={busy}>取消</button>
                </>
              ) : (
                <>
                  <div className="group-manage-copy">
                    <b>{group.name}</b>
                    <span>{group.schoolName ? `${group.schoolName} · ` : ''}{group.grade || '不指定年级'} · {group.learnerCount || 0} 位学生</span>
                  </div>
                  <button className="btn ghost mini" onClick={() => setEditing({ id: group.id, name: group.name, grade: group.grade || '' })} disabled={busy}>编辑</button>
                  <button className="btn ghost danger mini" onClick={() => setDeleteTarget(group)} disabled={busy}>
                    <IconTrash size={13} />删除
                  </button>
                </>
              )}
            </div>
          ))}
          {!groups.length ? <p className="muted">还没有班级，先创建一个。</p> : null}
        </div>
      </Modal>

      {deleteTarget ? (
        <ConfirmDialog
          title="删除班级"
          message={`删除「${deleteTarget.name}」？班级里的 ${deleteTarget.learnerCount || 0} 位学生会移到未分组，学习记录不会删除。`}
          confirmText="删除"
          danger
          busy={busy}
          onCancel={() => { if (!busy) setDeleteTarget(null); }}
          onConfirm={removeGroup}
        />
      ) : null}
    </>
  );
}

/* ---------------- 用户管理 ---------------- */
function Learners({ learners, groups, learner, lid, setLid, onSaved, onGroupsChanged, onAdd, mode = 'family' }) {
  const toast = useToast();
  const isFamily = mode !== 'school';
  const [schools, setSchools] = useState([]);
  const [schoolFilter, setSchoolFilter] = useState('');
  const [limit, setLimit] = useState(learner.dailyLimit);
  const [subjects, setSubjects] = useState(learner.subjects);
  const [grade, setGrade] = useState(learner.grade);
  const [term, setTerm] = useState(learner.term);
  const [edition, setEdition] = useState(learner.edition);
  const [schoolId, setSchoolId] = useState(learner.schoolId || '');
  const [groupId, setGroupId] = useState(learner.groupId || '');
  const [avatar, setAvatar] = useState(learner.avatar || '');
  const [aiProfile, setAiProfile] = useState(learner.aiProfile || '');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const avatarInputRef = useRef(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showGroups, setShowGroups] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const [confirmAccount, setConfirmAccount] = useState(null);
  const [form, setForm] = useState({ name: '', grade: '一年级', term: '上', edition: '人教版', dailyLimit: 30, groupId: '', schoolId: '' });

  useEffect(() => {
    if (isFamily) return;
    api.school().then((out) => setSchools(out.schools || [])).catch(() => {});
  }, [isFamily]);

  const shownSchools = isFamily ? [] : schools;
  const shownGroups = isFamily ? [] : groups;
  const visibleLearners = (!isFamily && schoolFilter)
    ? learners.filter((l) => l.schoolId === schoolFilter)
    : learners;
  const visibleGroups = (!isFamily && schoolFilter)
    ? shownGroups.filter((g) => g.schoolId === schoolFilter)
    : shownGroups;
  const groupOptions = [
    { value: '', label: '未分组' },
    ...visibleGroups
      .filter((g) => !schoolId || g.schoolId === schoolId)
      .map((g) => ({ value: g.id, label: g.grade ? `${g.grade} · ${g.name}` : g.name })),
  ];
  const schoolOptions = [
    { value: '', label: isFamily ? '' : '选择学校' },
    ...shownSchools.map((s) => ({ value: s.id, label: s.name })),
  ];

  useEffect(() => {
    setLimit(learner.dailyLimit); setSubjects(learner.subjects);
    setGrade(learner.grade); setTerm(learner.term); setEdition(learner.edition);
    setSchoolId(learner.schoolId || '');
    setGroupId(learner.groupId || '');
    setAvatar(learner.avatar || ''); setAiProfile(learner.aiProfile || '');
  }, [learner.id, learner.dailyLimit, learner.subjects, learner.grade, learner.term, learner.edition, learner.groupId, learner.avatar, learner.aiProfile, learner.schoolId]);

  async function save() {
    try {
      await api.patchLearner(learner.id, {
        dailyLimit: Number(limit), subjects, grade, term, edition, groupId,
        ...(isFamily ? {} : { schoolId: schoolId || learner.schoolId }),
      });
      toast('已保存(写入审计日志)');
      onSaved();
    } catch (e) { toast(e.message); }
  }

  async function pickAvatar(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      toast('请选择 PNG、JPG、WebP 或 GIF 图片');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('图片不能超过 8 MB');
      return;
    }
    setAvatarBusy(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = dataUrl;
      });
      const side = Math.min(360, Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = side; canvas.height = side;
      const ctx = canvas.getContext('2d');
      const sx = (img.width - side) / 2; const sy = (img.height - side) / 2;
      ctx.drawImage(img, sx, sy, side, side, 0, 0, side, side);
      const compressed = canvas.toDataURL('image/webp', 0.86);
      setAvatar(compressed);
      await api.patchLearner(learner.id, { avatar: compressed });
      await onSaved();
      toast('头像已更新');
    } catch (e) {
      toast(e.message || '头像处理失败');
    } finally {
      setAvatarBusy(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  }

  async function removeAvatar() {
    setAvatarBusy(true);
    try {
      setAvatar('');
      await api.patchLearner(learner.id, { avatar: '' });
      await onSaved();
      toast('已恢复为姓名首字头像');
    } catch (e) { toast(e.message); }
    finally { setAvatarBusy(false); }
  }

  async function saveProfile() {
    setProfileBusy(true);
    try {
      await api.patchLearner(learner.id, { aiProfile });
      await onSaved();
      toast('辅导提示词已保存');
    } catch (e) { toast(e.message); }
    finally { setProfileBusy(false); }
  }

  async function applyDisabled(next) {
    setAccountBusy(true);
    try {
      await api.patchLearner(learner.id, { disabled: next });
      setConfirmAccount(null);
      await onSaved();
      toast(next ? '孩子端账号已禁用' : '孩子端账号已启用');
    } catch (e) {
      toast(e.message);
    } finally {
      setAccountBusy(false);
    }
  }

  function toggleDisabled() {
    if (learner.disabled) applyDisabled(false);
    else setConfirmAccount('disable');
  }

  async function removeLearner() {
    if (learners.length <= 1) {
      setConfirmAccount(null);
      toast('至少保留一个学习者');
      return;
    }
    setAccountBusy(true);
    try {
      await api.deleteLearner(learner.id);
      setConfirmAccount(null);
      const next = learners.find((l) => l.id !== learner.id);
      if (next) setLid(next.id);
      await onSaved();
      toast('学习者已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setAccountBusy(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconUsers}
        title={isFamily ? '孩子' : '学生'}
        desc={isFamily
          ? '按孩子设置年级、学期、教材版本、每日使用时长与科目开关。改动即时生效并写入审计日志。'
          : '按班级管理学生学籍、学期、教材版本与科目开关，供教师任课、评语与评教使用。'}
      />

      <div className="learner-workspace">
        <aside className="card learner-rail" aria-label={isFamily ? '孩子列表' : '学生列表'}>
          <div className="learner-rail-head">
            <div><b>{isFamily ? '孩子' : '学生'}</b><span>{visibleLearners.length} 位</span></div>
            <div className="learner-rail-actions">
              {!isFamily ? (
                <button type="button" className="btn ghost mini" onClick={() => setShowGroups(true)}>
                  <IconUsers size={14} />班级
                </button>
              ) : null}
              <button type="button" className="iconbtn" title={isFamily ? '添加孩子' : '添加学生'} aria-label={isFamily ? '添加孩子' : '添加学生'}
                onClick={() => setShowAdd(true)}>
                <IconPlus size={16} />
              </button>
            </div>
          </div>
          {!isFamily && schools.length > 1 ? (
            <div style={{ padding: '0 10px 6px' }}>
              <Select value={schoolFilter} onChange={setSchoolFilter} ariaLabel="按学校过滤"
                options={[{ value: '', label: '全部学校' }, ...schools.map((s) => ({ value: s.id, label: s.name }))]} />
            </div>
          ) : null}
          <LearnerGroupList learners={visibleLearners} groups={visibleGroups} lid={lid} setLid={setLid} />
          <button type="button" className="btn ghost learner-add" onClick={() => setShowAdd(true)}>
            <IconPlus size={15} />{isFamily ? '添加孩子' : '添加学生'}
          </button>
        </aside>

        <div className="learner-main">
          <section className="card learner-main-head">
            <LearnerAvatar learner={{ ...learner, avatar }} className="xl" />
            <div className="grow learner-main-copy">
              <div className="learner-main-title">
                <h3>{learner.name}</h3>
                <span className={`pill ${learner.disabled ? 'warn' : 'ok'}`}>
                  {learner.disabled ? '账号已禁用' : '使用中'}
                </span>
              </div>
              <p>{[
                learner.grade,
                `${learner.term}学期`,
                learner.edition,
                shownSchools.find((s) => s.id === learner.schoolId)?.name,
                shownGroups.find((g) => g.id === learner.groupId)?.name,
              ].filter(Boolean).join(' · ')}</p>
              <p className="hint">头像支持 PNG、JPG、WebP、GIF，自动裁成正方形，孩子端会同步更新。</p>
              <div className="action-row avatar-actions">
                <button type="button" className="btn ghost mini" disabled={avatarBusy}
                  onClick={() => avatarInputRef.current?.click()}>
                  <IconUpload size={14} />{avatarBusy ? '处理中…' : avatar ? '更换头像' : '上传头像'}
                </button>
                {avatar ? (
                  <button type="button" className="btn ghost danger mini" disabled={avatarBusy} onClick={removeAvatar}>
                    <IconTrash size={14} />移除
                  </button>
                ) : null}
                <input ref={avatarInputRef} type="file" hidden
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => pickAvatar(e.target.files?.[0])} />
              </div>
            </div>
          </section>

          <div className="profile-grid">
        <section className="card">
          <div className="card-head">
            <h3>学籍与使用时长</h3>
            <span className="muted">{learner.name}</span>
          </div>
          {!isFamily ? (
            <>
              <label className="f"><span>学校</span>
                <Select value={schoolId} onChange={(v) => { setSchoolId(v); setGroupId(''); }}
                  options={schoolOptions} ariaLabel="所属学校" />
              </label>
              <label className="f"><span>班级</span>
                <Select value={groupId} onChange={setGroupId} options={groupOptions} ariaLabel="班级" />
              </label>
              {!groups.length ? <p className="hint">还没有班级。可点击左侧「班级」创建，然后在这里分配。</p> : null}
            </>
          ) : null}
          <label className="f"><span>年级</span>
            <Select value={grade} onChange={setGrade} options={GRADE_OPTIONS} ariaLabel="年级" />
          </label>
          <div className="field-pair">
            <label className="f"><span>学期</span>
              <Select value={term} onChange={setTerm} options={TERM_OPTIONS} ariaLabel="学期" />
            </label>
            <label className="f"><span>教材版本</span>
              <Select value={edition} onChange={setEdition} options={EDITION_OPTIONS} ariaLabel="教材版本" />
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

      <section className="card tutor-profile-card">
        <div className="card-head">
          <h3>AI 辅导提示词</h3>
          <span className="muted">{aiProfile.length} / 4000</span>
        </div>
        <p className="hint">写下孩子的情况、学习习惯、薄弱点或希望老师采用的讲解方式。孩子每次提问时，这段内容会作为背景一起告诉大模型，让回答更有针对性。</p>
        <textarea
          className="i profile-textarea"
          rows={6}
          maxLength={4000}
          value={aiProfile}
          onChange={(e) => setAiProfile(e.target.value)}
          placeholder="例如：孩子读三年级，做应用题时容易漏看条件，请多用画图和生活例子引导；计算比较粗心，可以先让他复述题意。性格慢热，答错时先肯定愿意尝试的部分。"
        />
        <div className="privacy-note">
          <b>仅家长可见</b>
          <span>这段提示词不会显示在孩子端，也不会被孩子的问题覆盖。它只作背景参考，不改变“先反问、不直接给答案”等教学规则。</span>
        </div>
        <div className="form-actions">
          <button className="btn pri" disabled={profileBusy} onClick={saveProfile}>
            {profileBusy ? '保存中…' : '保存提示词'}
          </button>
        </div>
      </section>

      <section className="card account-card">
        <div className="account-card-main">
          <div className="grow">
            <div className="account-title">
              <h3>孩子端账号</h3>
              <span className={`pill ${learner.disabled ? 'warn' : 'ok'}`}>
                {learner.disabled ? '已禁用' : '使用中'}
              </span>
            </div>
            <p className="hint">
              {learner.disabled
                ? '孩子端账号已停用，无法配对或登录。学习记录仍然保留，可随时重新启用。'
                : '禁用后孩子端会立即退出，已有配对码失效。删除会同时移除这个孩子的学习记录。'}
            </p>
          </div>
          <div className="account-actions">
            <button
              type="button"
              className="btn ghost mini"
              onClick={async () => {
                try {
                  const out = await api.pairCode(learner.id, 'guardian');
                  toast(`家长查看码 ${out.code}（10 分钟内有效）`);
                } catch (e) { toast(e.message); }
              }}
            >
              家长码
            </button>
            <span className="muted">{learner.disabled ? '启用账号' : '禁用账号'}</span>
            <button
              type="button"
              className={`switch${learner.disabled ? '' : ' on'}`}
              role="switch"
              aria-checked={!learner.disabled}
              aria-label={learner.disabled ? '启用孩子端账号' : '禁用孩子端账号'}
              disabled={accountBusy}
              onClick={toggleDisabled}
            ><span /></button>
            <button
              type="button"
              className="btn ghost danger mini"
              disabled={accountBusy || learners.length <= 1}
              title={learners.length <= 1 ? '至少保留一个学习者' : '删除学习者'}
              onClick={() => setConfirmAccount('delete')}
            >
              <IconTrash size={14} />删除
            </button>
          </div>
        </div>
      </section>
        </div>
      </div>

      {confirmAccount ? (
        <ConfirmDialog
          title={confirmAccount === 'delete' ? '删除学习者' : '禁用孩子端账号'}
          message={confirmAccount === 'delete'
            ? `删除「${learner.name}」？学习记录、练习、问答与阅读进度会一并删除，且无法恢复。`
            : `禁用「${learner.name}」后，孩子端会立即退出并且无法再用配对码登录。学习记录会保留。`}
          confirmText={confirmAccount === 'delete' ? '删除' : '禁用'}
          danger
          busy={accountBusy}
          onCancel={() => { if (!accountBusy) setConfirmAccount(null); }}
          onConfirm={confirmAccount === 'delete' ? removeLearner : () => applyDisabled(true)}
        />
      ) : null}

      {showGroups ? (
        <GroupManager groups={groups} onClose={() => setShowGroups(false)} onChanged={onGroupsChanged} />
      ) : null}

      {showAdd && (
        <Modal title={isFamily ? '添加孩子' : '添加学生'} onClose={() => setShowAdd(false)}
          footer={<div className="modal-actions">
            <button className="btn ghost mini" onClick={() => setShowAdd(false)}>取消</button>
            <button className="btn pri mini" onClick={async () => { await onAdd(form); setShowAdd(false); }}>创建</button>
          </div>}>
          <label className="f"><span>姓名</span><input className="i" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="孩子的名字或昵称" /></label>
          <div className="field-pair">
            <label className="f"><span>年级</span>
              <Select value={form.grade} onChange={(v) => setForm({ ...form, grade: v })} options={GRADE_OPTIONS} ariaLabel="年级" />
            </label>
            <label className="f"><span>学期</span>
              <Select value={form.term} onChange={(v) => setForm({ ...form, term: v })} options={TERM_OPTIONS} ariaLabel="学期" />
            </label>
          </div>
          <label className="f"><span>教材版本</span>
            <Select value={form.edition} onChange={(v) => setForm({ ...form, edition: v })} options={EDITION_OPTIONS} ariaLabel="教材版本" />
          </label>
          {!isFamily ? (
            <>
              <label className="f"><span>学校</span>
                <Select value={form.schoolId} onChange={(v) => setForm({ ...form, schoolId: v, groupId: '' })}
                  options={schoolOptions} ariaLabel="所属学校" />
              </label>
              <label className="f"><span>班级</span>
                <Select value={form.groupId} onChange={(v) => setForm({ ...form, groupId: v })}
                  options={[
                    { value: '', label: '未分组' },
                    ...shownGroups
                      .filter((g) => !form.schoolId || g.schoolId === form.schoolId)
                      .map((g) => ({ value: g.id, label: g.grade ? `${g.grade} · ${g.name}` : g.name })),
                  ]}
                  ariaLabel="班级" />
              </label>
            </>
          ) : null}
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
function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function plainAnswer(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function dayOptionLabel(value, count, today) {
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  const yesterday = dayKey(new Date(Date.now() - 86400000));
  const base = value === today ? '今天' : value === yesterday ? '昨天' : d.toLocaleDateString('zh-CN', {
    ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
    month: 'long',
    day: 'numeric',
  });
  return count ? `${base} · ${count} 条` : base;
}

function QA({ learner, learners, lid, setLid }) {
  const [rows, setRows] = useState([]);
  const [dates, setDates] = useState([]);
  const [date, setDate] = useState(dayKey());
  const [subject, setSubject] = useState('');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tick, setTick] = useState(0);
  const today = dayKey();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api.qaList(learner.id, date)
      .then((out) => {
        if (!alive) return;
        setRows(out.items || []);
        setDates(out.dates || []);
      })
      .catch((e) => {
        if (!alive) return;
        setRows([]);
        setDates([]);
        setError(e);
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [learner.id, date, tick]);

  const dateOptions = [];
  if (!dates.some((d) => d.date === today)) dateOptions.push({ value: today, label: '今天' });
  for (const d of dates) dateOptions.push({ value: d.date, label: dayOptionLabel(d.date, d.count, today) });
  dateOptions.push({ value: '', label: '全部日期' });

  const subjects = [...new Set(rows.map((r) => r.subject).filter(Boolean))];
  const shown = subject ? rows.filter((r) => r.subject === subject) : rows;
  const emptyTitle = date === ''
    ? '还没有提问记录'
    : date === today
      ? '今天还没有提问'
      : '这一天没有提问记录';

  return (
    <>
      <PageHead
        icon={IconMessages}
        title="问答记录"
        desc="默认查看今天，可按日期筛选。点击任意记录查看孩子的问题与老师的完整答复。"
      />

      <div className="chips" style={{ marginBottom: 8 }}>
        {learners.map((l) => <button key={l.id} className={l.id === lid ? 'on' : ''} onClick={() => setLid(l.id)}>{l.name}</button>)}
      </div>

      <div className="qa-filterbar">
        <div className="qa-date-field">
          <span className="qa-filter-label"><IconCalendar size={14} />日期</span>
          <Select
            className="qa-date-select"
            value={date}
            onChange={(v) => { setDate(v); setSubject(''); }}
            options={dateOptions}
            ariaLabel="筛选日期"
            menuWidth={250}
          />
        </div>
        <div className="chips">
          <button className={!subject ? 'on' : ''} onClick={() => setSubject('')}>全部科目</button>
          {subjects.map((s) => (
            <button key={s} className={subject === s ? 'on' : ''} onClick={() => setSubject(s)}>{s}</button>
          ))}
        </div>
        <span className="spacer" />
        <span className="pill pen">{shown.length} 条</span>
      </div>

      {error ? <ErrBox error={error} onRetry={() => setTick((x) => x + 1)} /> : null}
      {loading ? <Loading text="正在读取问答记录…" /> : null}

      {!loading && !error && shown.length === 0 ? (
        <div className="card empty-state">
          <span className="empty-icon"><IconMessages size={22} /></span>
          <b>{emptyTitle}</b>
          <p className="muted">可以切换日期，或等孩子在「问老师」里提问后再查看。</p>
        </div>
      ) : null}

      {!loading && !error && shown.length > 0 ? (
        <div className="qa-list">
          {shown.map((q) => (
            <button type="button" className="qa-card" key={q.id} onClick={() => setDetail(q)}>
              <span className="qa-card-body">
                <span className="qa-card-question">
                  <span className="qa-qmark">问</span>
                  <b>{q.question}</b>
                </span>
                <span className="qa-card-preview">{plainAnswer(q.answer?.html)}</span>
                <span className="qa-card-meta">
                  {q.subject ? <span className="pill pen">{q.subject}</span> : null}
                  <span>{new Date(q.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
                  <span>{q.lessonTitle ? `课时 · ${q.lessonTitle}` : '自由提问'}</span>
                </span>
              </span>
              <IconChevronRight size={16} className="qa-card-arrow" />
            </button>
          ))}
        </div>
      ) : null}

      {detail ? (
        <Modal
          title="问答详情"
          onClose={() => setDetail(null)}
          wide
          footer={<div className="modal-actions"><button className="btn ghost mini" onClick={() => setDetail(null)}>关闭</button></div>}
        >
          <div className="qa-detail-meta">
            <span className="pill pen">{learner.name}</span>
            {detail.subject ? <span className="pill">{detail.subject}</span> : null}
            <span className="muted">{detail.lessonTitle ? `课时 · ${detail.lessonTitle}` : '自由提问'}</span>
            <span className="muted">{new Date(detail.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
          </div>
          <div className="qa-turn question">
            <div className="qa-turn-head"><span className="qa-role">孩子问</span></div>
            <p className="qa-question-full">{detail.question}</p>
          </div>
          <div className="qa-turn answer">
            <div className="qa-turn-head"><span className="qa-role">老师答</span></div>
            <div className="qa-answer-body" dangerouslySetInnerHTML={{ __html: detail.answer?.html || '' }} />
            {detail.answer?.cite ? <span className="cite">引用：{detail.answer.cite}</span> : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/* ---------------- 教学报告 ---------------- */
function Reports({ learner, learners, groups, lid, setLid }) {
  const [period, setPeriod] = useState('week');
  const [groupTarget, setGroupTarget] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const selectedGroup = groups.find((g) => g.id === groupTarget) || null;

  useEffect(() => {
    if (groupTarget && !groups.some((g) => g.id === groupTarget)) setGroupTarget(null);
  }, [groups, groupTarget]);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError(false);
    const request = groupTarget
      ? api.groupReport(groupTarget, period)
      : api.report(learner.id, period);
    request
      .then((out) => { if (alive) setData(out); })
      .catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [learner.id, period, groupTarget]);

  const metrics = data?.metrics;
  return (
    <>
      <PageHead
        icon={IconReport}
        title="教学报告"
        desc="按天、周、月或学期汇总课时、练习、错题与课外阅读情况。"
      />

      <div className="learner-workspace">
        <aside className="card learner-rail" aria-label="学习者列表">
          <div className="learner-rail-head">
            <div><b>学习者</b><span>{learners.length} 位</span></div>
          </div>
          <LearnerGroupList
            learners={learners}
            groups={groups}
            lid={groupTarget ? null : lid}
            setLid={(id) => { setGroupTarget(null); setLid(id); }}
            activeGroupId={groupTarget}
            onPickGroup={setGroupTarget}
          />
        </aside>

        <div className="learner-main">
          <section className="card report-head">
            <div className="grow">
              <div className="learner-main-title">
                <h3>{selectedGroup ? `${selectedGroup.name} 的班级报告` : `${learner.name} 的教学报告`}</h3>
                <span className="pill pen">
                  {selectedGroup
                    ? `${selectedGroup.learnerCount || learners.filter((l) => l.groupId === selectedGroup.id).length} 人`
                    : learner.grade}
                </span>
              </div>
              <p>
                {selectedGroup
                  ? '汇总这个班级的课时、练习、错题与课外阅读情况，并列出每位学生的明细。'
                  : '按天、周、月或学期汇总这个孩子的课时、练习、错题与课外阅读情况。'}
              </p>
            </div>
            <div className="chips report-period">
              {[['day', '每天'], ['week', '每周'], ['month', '每月'], ['term', '近一学期']].map(([k, label]) => (
                <button key={k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{label}</button>
              ))}
            </div>
          </section>

          {!data && !error && <div className="card muted">正在汇总报告…</div>}
          {error && <div className="card muted">报告读取失败，请稍后重试。</div>}
          {data && metrics ? (
            <>
              <div className="overview-strip report-stats">
                <div className="stat"><span>完成课时</span><b>{metrics.lessonsDone}</b><span>{selectedGroup ? '全班合计' : '按目录推进'}</span></div>
                <div className="stat"><span>练习</span><b>{metrics.practiceTotal} 题</b><span>{metrics.accuracy == null ? '本期暂无数据' : `正确率 ${metrics.accuracy}%`}</span></div>
                <div className="stat"><span>错题</span><b>{metrics.mistakesOpen}</b><span>累计待消化 · 本期新增 {metrics.wrongNew}</span></div>
                <div className="stat"><span>课外阅读</span><b>{metrics.readingChapters} 章</b><span>提问 {metrics.questionsAsked} 次</span></div>
              </div>

              {selectedGroup ? (
                <>
                  <section className="card">
                    <div className="card-head">
                      <h3>学生明细</h3>
                      <span className="muted">{data.memberCount} 人</span>
                    </div>
                    <div style={{ overflowX: 'auto' }}>
                      <table className="tb report-class-table">
                        <thead>
                          <tr><th>学生</th><th>完成课时</th><th>练习</th><th>正确率</th><th>错题</th><th>课外阅读</th><th>提问</th></tr>
                        </thead>
                        <tbody>
                          {(data.students || []).map((student) => (
                            <tr key={student.id}>
                              <td className="strong">{student.name}{student.disabled ? <span className="pill warn" style={{ marginLeft: 6 }}>禁用</span> : null}</td>
                              <td>{student.lessonsDone}</td>
                              <td>{student.practiceTotal} 题</td>
                              <td>{student.accuracy == null ? '暂无' : `${student.accuracy}%`}</td>
                              <td>{student.mistakesOpen}</td>
                              <td>{student.readingChapters} 章</td>
                              <td>{student.questionsAsked} 次</td>
                            </tr>
                          ))}
                          {!(data.students || []).length ? (
                            <tr><td colSpan={7} className="muted">这个班级还没有学生。</td></tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <section className="card">
                    <div className="card-head"><h3>班级汇总</h3></div>
                    <p>{data.summary}</p>
                    <p className="muted">{data.note}</p>
                    <p className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.72rem' }}>
                      {new Date(data.since).toLocaleString()} → {new Date(data.until).toLocaleString()}
                    </p>
                  </section>
                </>
              ) : (
                <div className="profile-grid report-grid">
                  <section className="card">
                    <div className="card-head"><h3>各科进度</h3></div>
                    {data.books.map((b) => (
                      <div className="row" key={b.subject}>
                        <span style={{ width: 56 }}>{b.subject}</span>
                        <Meter value={(b.done_lessons / Math.max(1, b.total_lessons)) * 100} tone="ok" />
                        <span className="pill pen">{b.done_lessons}/{b.total_lessons}</span>
                      </div>
                    ))}
                  </section>
                  <section className="card">
                    <div className="card-head"><h3>自动汇总</h3></div>
                    <p>{data.summary}</p>
                    <p className="muted">{data.note}</p>
                    <p className="muted" style={{ fontFamily: 'var(--mono)', fontSize: '.72rem' }}>
                      {new Date(data.since).toLocaleString()} → {new Date(data.until).toLocaleString()}
                    </p>
                  </section>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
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

/* ---------------- 系统设置 ---------------- */
function SystemSettings() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(e) {
    e.preventDefault();
    setError('');
    if (!current) { setError('请输入当前密码'); return; }
    if (next.length < 6) { setError('新密码至少需要 6 位'); return; }
    if (next.length > 128) { setError('新密码不能超过 128 位'); return; }
    if (next === current) { setError('新密码不能与当前密码相同'); return; }
    if (next !== confirm) { setError('两次输入的新密码不一致'); return; }
    setBusy(true);
    try {
      const out = await api.changeParentPassword(current, next);
      setCurrent(''); setNext(''); setConfirm(''); setShow(false);
      toast(out.revokedSessions
        ? `管理员密码已更新，其他 ${out.revokedSessions} 个登录会话已退出`
        : '管理员密码已更新');
    } catch (e2) {
      setError(e2.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconSettings}
        title="系统设置"
        desc="管理家长管理员的登录凭证。密码只保存为本机哈希，不会以明文写入数据库。"
      />

      <div className="system-grid">
        <section className="card">
          <div className="card-head">
            <h3>修改管理员密码</h3>
            <button
              type="button"
              className="btn ghost mini"
              aria-pressed={show}
              onClick={() => setShow((v) => !v)}
            >
              {show ? <IconEyeOff size={14} /> : <IconEye size={14} />}
              {show ? '隐藏密码' : '显示密码'}
            </button>
          </div>

          <form className="password-form" onSubmit={save}>
            <label className="f">
              <span>当前密码</span>
              <input
                className="i"
                type={show ? 'text' : 'password'}
                value={current}
                autoComplete="current-password"
                onChange={(e) => setCurrent(e.target.value)}
              />
            </label>
            <label className="f">
              <span>新密码</span>
              <input
                className="i"
                type={show ? 'text' : 'password'}
                value={next}
                autoComplete="new-password"
                minLength={6}
                maxLength={128}
                onChange={(e) => setNext(e.target.value)}
              />
            </label>
            <label className="f">
              <span>确认新密码</span>
              <input
                className="i"
                type={show ? 'text' : 'password'}
                value={confirm}
                autoComplete="new-password"
                minLength={6}
                maxLength={128}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
            <p className="hint">新密码至少 6 位。修改后其他家长登录会话会退出，当前设备保持登录。</p>
            {error ? <div className="err" role="alert">{error}</div> : null}
            <div className="form-actions">
              <button className="btn pri" type="submit" disabled={busy}>
                {busy ? '更新中…' : '更新密码'}
              </button>
            </div>
          </form>
        </section>

        <aside className="card security-note">
          <span className="security-note-icon"><IconKey size={20} /></span>
          <b>密码安全</b>
          <p className="muted">管理员密码用于进入后台，也保护孩子身份切换。建议使用只有家长知道的独立密码。</p>
          <ul className="security-list">
            <li><IconCheck size={14} /><span>只保存 scrypt 哈希，不保存明文。</span></li>
            <li><IconCheck size={14} /><span>修改后其他家长会话退出，当前设备保持登录。</span></li>
            <li><IconCheck size={14} /><span>孩子端配对码、学习记录与阅读进度不受影响。</span></li>
          </ul>
        </aside>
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
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [imp, setImp] = useState(null);         // 导入预填 {grade,term,subject,edition}
  const [exportOpen, setExportOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);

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
    setRemoving(true);
    try {
      await api.deleteTextbook(detail.id);
      setConfirmRemove(false);
      setDetail(null);
      load();
      toast('已从课本库删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setRemoving(false);
    }
  }

  if (!lib) return <Loading text="正在读取课本库…" />;

  return (
    <>
      <PageHead
        icon={IconBookMarked}
        title="教材管理"
        desc="课本按年级、科目、版本和册次存放在公共库，不属于某个孩子。全一册在上下两个学期都可见。"
      >
        <button className="btn ghost mini" onClick={() => setExportOpen(true)}>
          <IconDownload size={15} />导出教材
        </button>
        <button className="btn pri mini" onClick={() => setBulkOpen(true)}>
          <IconUpload size={15} />批量导入
        </button>
      </PageHead>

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

      {exportOpen ? (
        <ExportTextbooks edition={edition} onClose={() => setExportOpen(false)} />
      ) : null}

      {bulkOpen ? (
        <BulkImportTextbooks
          onClose={() => setBulkOpen(false)}
          onDone={() => { load(); }}
        />
      ) : null}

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
            <button className="btn ghost mini danger" onClick={() => setConfirmRemove(true)}><IconTrash size={14} /> 删除这本</button>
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

      {confirmRemove && detail ? (
        <ConfirmDialog
          title="删除教材"
          message={`删除「${detail.title}」？课时与孩子进度会一并删除，且无法恢复。`}
          confirmText="删除"
          danger
          busy={removing}
          onCancel={() => { if (!removing) setConfirmRemove(false); }}
          onConfirm={removeBook}
        />
      ) : null}
    </>
  );
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'easy-tutor-textbooks.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function packageBookLine(book) {
  return [
    `${book.grade}${book.term}册`,
    book.subject,
    book.edition,
    book.totalLessons ? `${book.totalLessons} 课` : '',
    book.hasPdf ? '含 PDF' : '',
  ].filter(Boolean).join(' · ');
}

function PackageBookRow({ book, changes = [], note = '' }) {
  return (
    <div className="pkg-row">
      <div className="pkg-row-main">
        <b title={book.title}>{book.title}</b>
        <small>{packageBookLine(book)}</small>
      </div>
      {(changes.length || note) ? (
        <div className="pkg-tags">
          {changes.map((change) => <span className="pkg-tag" key={change}>{change}</span>)}
          {note ? <span className="pkg-tag warn">{note}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function PackageGroup({ title, items, renderNote }) {
  if (!items.length) return null;
  return (
    <div className="pkg-group">
      <div className="pkg-group-head">{title}<span>{items.length} 本</span></div>
      <div className="pkg-list">
        {items.map((item) => (
          <PackageBookRow
            key={item.key || item.id || `${item.grade}|${item.term}|${item.subject}|${item.edition}`}
            book={item.book || item}
            changes={item.changes || []}
            note={renderNote ? renderNote(item) : ''}
          />
        ))}
      </div>
    </div>
  );
}

function ExportTextbooks({ edition, onClose }) {
  const toast = useToast();
  const [scope, setScope] = useState('current');
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const out = await api.exportTextbooks(scope === 'all' ? 'all' : edition);
      saveBlob(out.blob, out.filename);
      toast('教材包已开始下载');
      onClose();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="导出教材包"
      onClose={() => { if (!busy) onClose(); }}
      footer={(
        <div className="modal-actions">
          <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button className="btn pri mini" onClick={run} disabled={busy}>
            {busy ? '正在打包…' : '导出 ZIP'}
          </button>
        </div>
      )}
    >
      <p className="hint">导出内容包含教材目录、页面文本和已保存的原始 PDF，可在另一套 EasyTutor 中通过「批量导入」直接使用。学习者、问答、学习进度不会包含在教材包中。</p>
      <div className="pkg-modes">
        <button type="button" className={`pkg-mode${scope === 'current' ? ' on' : ''}`} onClick={() => setScope('current')}>
          <b>当前版本</b>
          <span>导出「{edition}」视图中的教材，包含统编科目。</span>
        </button>
        <button type="button" className={`pkg-mode${scope === 'all' ? ' on' : ''}`} onClick={() => setScope('all')}>
          <b>全部版本</b>
          <span>导出当前课本库中的全部教材，适合完整迁移到另一套系统。</span>
        </button>
      </div>
    </Modal>
  );
}

function BulkImportTextbooks({ onClose, onDone }) {
  const toast = useToast();
  const inputRef = useRef(null);
  const [pkg, setPkg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('merge');
  const [removeMissing, setRemoveMissing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function inspect(file) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setError('请选择 .zip 教材包');
      return;
    }
    if (file.size > 300 * 1024 * 1024) {
      setError('教材包不能超过 300 MB');
      return;
    }
    setBusy(true);
    setError('');
    setPkg(null);
    setResult(null);
    setMode('merge');
    setRemoveMissing(false);
    try {
      const out = await api.inspectTextbookPackage(file);
      setPkg(out);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function commit() {
    if (!pkg) return;
    setBusy(true);
    setError('');
    try {
      const out = await api.commitTextbookPackage({
        packageId: pkg.packageId,
        mode,
        removeMissing: mode === 'overwrite' && removeMissing,
      });
      setResult(out);
      await onDone();
      const parts = [
        out.created ? `新增 ${out.created} 本` : '',
        out.updated ? `覆盖 ${out.updated} 本` : '',
        out.resolved ? `解决冲突 ${out.resolved} 本` : '',
        out.deleted ? `删除 ${out.deleted} 本` : '',
      ].filter(Boolean);
      toast(parts.length ? `教材包导入完成：${parts.join('，')}` : '教材包已检查，没有需要变更的内容');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const applyCount = pkg ? (mode === 'merge'
    ? pkg.summary.new
    : pkg.summary.new + pkg.summary.update + pkg.summary.conflict) : 0;
  const deleteCount = pkg && mode === 'overwrite' && removeMissing ? pkg.summary.currentOnly : 0;
  const canApply = Boolean(pkg) && (applyCount > 0 || deleteCount > 0);
  const commitLabel = mode === 'merge'
    ? `导入 ${applyCount} 本新教材`
    : `覆盖导入 ${applyCount} 本${deleteCount ? `并删除 ${deleteCount} 本` : ''}`;

  let footer = (
    <div className="modal-actions">
      <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
    </div>
  );
  if (result) {
    footer = <div className="modal-actions"><button className="btn pri mini" onClick={onClose}>完成</button></div>;
  } else if (pkg) {
    footer = (
      <div className="modal-actions">
        <button className="btn ghost mini" onClick={() => inputRef.current?.click()} disabled={busy}>重新选择</button>
        <span className="grow" />
        <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
        <button className="btn pri mini" onClick={commit} disabled={busy || !canApply}>
          {busy ? '导入中…' : canApply ? commitLabel : '没有需要变更的内容'}
        </button>
      </div>
    );
  }

  return (
    <Modal wide title="批量导入教材" onClose={() => { if (!busy) onClose(); }} footer={footer}>
      <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => inspect(e.target.files?.[0])} />

      {result ? (
        <div className="pkg-result">
          <span className="empty-icon ok"><IconCheck size={22} /></span>
          <b>教材包导入完成</b>
          <p>
            新增 {result.created} 本，覆盖 {result.updated} 本，解决册次冲突 {result.resolved} 本，
            删除 {result.deleted} 本，跳过 {result.skipped} 本，完全一致 {result.unchanged} 本。
          </p>
          {result.warnings?.length ? (
            <p className="pkg-error">{result.warnings.join('；')}</p>
          ) : null}
        </div>
      ) : !pkg ? (
        <>
          <div className="pkg-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); inspect(e.dataTransfer.files?.[0]); }}>
            <span className="pkg-drop-icon"><IconUpload size={24} /></span>
            <b>{busy ? '正在解析教材包…' : '选择或拖入教材包'}</b>
            <p>支持另一套 EasyTutor 导出的 .zip 教材包。导入前会先列出与当前课本库的差异，不会直接写入。</p>
            <button className="btn pri mini" onClick={() => inputRef.current?.click()} disabled={busy}>
              <IconUpload size={15} />{busy ? '正在比对…' : '选择 ZIP 文件'}
            </button>
          </div>
          {error ? <p className="pkg-error">{error}</p> : null}
        </>
      ) : (
        <>
          <div className="pkg-file">
            <span className="pkg-drop-icon"><IconBookMarked size={20} /></span>
            <div className="pkg-file-main">
              <b title={pkg.filename}>{pkg.filename}</b>
              <span>共 {pkg.summary.total} 本 · {pkg.exportedAt ? `导出于 ${new Date(pkg.exportedAt).toLocaleString('zh-CN', { hour12: false })}` : '导出时间未知'}</span>
            </div>
            <button className="btn ghost mini" onClick={() => inputRef.current?.click()} disabled={busy}>重新选择</button>
          </div>

          <div className="pkg-summary">
            <div className="new"><span>新增</span><b>{pkg.summary.new}</b></div>
            <div className="upd"><span>有差异</span><b>{pkg.summary.update}</b></div>
            <div className="conflict"><span>册次冲突</span><b>{pkg.summary.conflict}</b></div>
            <div><span>当前库多出</span><b>{pkg.summary.currentOnly}</b></div>
            <div><span>完全一致</span><b>{pkg.summary.same}</b></div>
          </div>

          <PackageGroup title="新增教材" items={pkg.items?.new || []} />
          <PackageGroup title="需要覆盖的教材" items={pkg.items?.update || []} />
          <PackageGroup
            title="册次冲突"
            items={pkg.items?.conflict || []}
            renderNote={(item) => item.conflictReason || '与当前册次冲突'}
          />
          <PackageGroup title="当前库有、教材包没有" items={pkg.currentOnly || []} />
          {!pkg.items?.new?.length && !pkg.items?.update?.length && !pkg.items?.conflict?.length && !pkg.currentOnly?.length ? (
            <p className="pkg-empty">教材包与当前课本库完全一致，没有需要导入的变化。</p>
          ) : null}

          <div className="pkg-modes">
            <button type="button" className={`pkg-mode${mode === 'merge' ? ' on' : ''}`}
              onClick={() => { setMode('merge'); setRemoveMissing(false); }}>
              <b>增量导入</b>
              <span>只导入包内新增的教材；已有教材、冲突教材和包外教材都保持不动。</span>
            </button>
            <button type="button" className={`pkg-mode${mode === 'overwrite' ? ' on' : ''}`}
              onClick={() => setMode('overwrite')}>
              <b>全量覆盖</b>
              <span>新增缺失教材，替换有差异的教材；册次冲突时用包内版本替换当前版本。</span>
            </button>
          </div>

          {mode === 'overwrite' && pkg.summary.currentOnly > 0 ? (
            <div className="pkg-option">
              <div>
                <b>同时删除包外教材</b>
                <span>当前库里有 {pkg.summary.currentOnly} 本不在包内，开启后会一并删除。</span>
              </div>
              <button
                type="button"
                className={`switch${removeMissing ? ' on' : ''}`}
                role="switch"
                aria-checked={removeMissing}
                aria-label="同时删除包外教材"
                onClick={() => setRemoveMissing((value) => !value)}
              ><span /></button>
            </div>
          ) : null}

          {mode === 'overwrite' ? (
            <div className="pkg-warning">
              覆盖会按包内目录重建课时；序号相同的课时会保留原学习进度。删除教材会同时移除对应课时与学习进度，且无法恢复。
            </div>
          ) : null}
          {error ? <p className="pkg-error">{error}</p> : null}
        </>
      )}
    </Modal>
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
