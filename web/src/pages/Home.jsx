import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import BrandMark from '../BrandMark.jsx';
import {
  IconArrowRight, IconBookOpen, IconCheckCircle, IconEye, IconHomework,
  IconLibrary, IconMessages, IconReport, IconSchool, IconShield, IconSparkles,
  IconTarget, IconTeacher, IconUsers,
} from '../icons.jsx';

const FAMILY_FEATURES = [
  {
    icon: IconBookOpen,
    title: '课本同步学习',
    desc: '按教材目录逐课学习，AI 讲解、圈选提问与随堂练习连在一起，学习记录自动留存。',
  },
  {
    icon: IconHomework,
    title: '作业拍照辅导',
    desc: '拍照或上传 PDF 自动识别拆题；家长批改打分，孩子打开 AI 辅导后逐题提问。',
  },
  {
    icon: IconTeacher,
    tone: 'warn',
    title: '学科 AI 老师',
    desc: '数学、语文、英语、科学等学科老师各有可编辑提示词，支持自建、克隆与导入 Skill。',
  },
  {
    icon: IconLibrary,
    title: '阅读与影音',
    desc: '教材、课外书、音乐和视频收进同一个书架，阅读进度与观看记录集中留存。',
  },
  {
    icon: IconTarget,
    title: '专项训练与 AI 应用',
    desc: '按知识点做专项练习，也能使用内置 AI 应用；练习与问答记录一并进入教学报告。',
  },
  {
    icon: IconReport,
    title: '家长后台与教学报告',
    desc: '孩子、教材、备课、作业、问答记录、AI 用量与教学报告，一处管理和查看。',
  },
];

const SCHOOL_FEATURES = [
  {
    icon: IconUsers,
    title: '班级学情',
    desc: '教师只看自己任课的班级与学生，查看学习指标、异常提醒，并记录每次干预。',
  },
  {
    icon: IconCheckCircle,
    title: '学期评语',
    desc: '班主任、学科与综合评语在线起草、提交、审核、发布，学生可在学习台查看。',
  },
  {
    icon: IconMessages,
    title: '学生评教',
    desc: '教师发起匿名评教，达到最小样本后查看汇总；评教原文按权限保护。',
  },
  {
    icon: IconTarget,
    tone: 'warn',
    title: '教研协作',
    desc: '集体备课、听评课、主题研讨与资源沉淀，形成完整的教研闭环。',
  },
  {
    icon: IconSchool,
    title: '学校与任课管理',
    desc: '支持多所学校；管理员维护学期、班级、学生、教师账号与任课关系。',
  },
  {
    icon: IconLibrary,
    title: '学校教材与资源',
    desc: '学校教材库、课外书、音乐、视频与专项训练统一维护，学生配对后即可使用。',
  },
];

const MODE_META = {
  family: {
    label: '家庭模式',
    eyebrow: '家庭私有化 AI 家教',
    headline: ['把一整座学习台', '安放在自己家里'],
    lede: '课本、作业、阅读、影音和 AI 老师放在同一台电脑上。孩子用浏览器打开就能学，家长在后台看得见每一步，数据始终留在自己手中。',
    primary: { to: '/pair', label: '孩子开始学习' },
    secondary: { to: '/parent/login', label: '家长进入后台' },
    fineprint: '无需安装 App，平板、电脑、手机浏览器都能用。',
    featuresTitle: '陪孩子把每天的学习走扎实',
    featuresDesc: '从课本、作业到阅读和影音，孩子在自己的学习台上完成每天的学习，家长在后台看见全过程。',
    features: FAMILY_FEATURES,
    rolesDesc: '家庭模式提供孩子与家长两个入口；教师与家长查看会在切换到学校模式后出现。',
    roles: [
      {
        to: '/pair',
        icon: IconBookOpen,
        tone: 'pen',
        title: '孩子',
        pill: '配对码',
        desc: '输入家长给的 6 位配对码，进入自己的学习台。',
        cta: '进入学习台',
      },
      {
        to: '/parent/login',
        icon: IconUsers,
        tone: 'ok',
        title: '家长 / 管理员',
        pill: '账号密码',
        desc: '管理孩子、教材、作业、教学报告与 AI 设置。',
        cta: '进入管理后台',
      },
    ],
    privacyTitle: '数据留在自己的电脑上',
    privacyDesc: '学习记录、教材与作业原文件都存在本机 SQLite；只有调用 AI 时才会访问你配置的模型服务。想备份，复制一个文件就够了。',
    privacyPoints: [
      { title: '本机存储', desc: '单文件数据库，随时备份' },
      { title: '自己的模型', desc: '多供应商与模型可切换' },
      { title: '局域网可用', desc: '家里或学校的设备都能打开' },
    ],
  },
  school: {
    label: '学校模式',
    eyebrow: '学校老师-学生模式',
    headline: ['把班级、评语与教研', '放进同一座工作台'],
    lede: '学生用配对码进入学习台，教师查看学情、起草学期评语、发起学生评教，管理员统一维护学校、班级与任课。',
    primary: { to: '/pair', label: '学生进入学习台' },
    secondary: { to: '/teacher/login', label: '教师进入工作台' },
    fineprint: '数据留在学校自己的电脑上，按学校与任课关系隔离。',
    featuresTitle: '让班级、评价与教研形成闭环',
    featuresDesc: '教师和管理员各有自己的工作台：学情、评语、评教与教研在同一套数据里流转。',
    features: SCHOOL_FEATURES,
    rolesDesc: '学校模式提供学生、教师、管理员与家长查看入口；教研员与督导从教师入口登录。',
    roles: [
      {
        to: '/pair',
        icon: IconBookOpen,
        tone: 'pen',
        title: '学生',
        pill: '配对码',
        desc: '用配对码进入学习台，查看已发布评语并匿名评价老师。',
        cta: '进入学习台',
      },
      {
        to: '/teacher/login',
        icon: IconTeacher,
        tone: 'warn',
        title: '教师',
        pill: '学校账号',
        desc: '查看任课班级学情、记录干预、起草评语、发起学生评教。',
        cta: '进入教师工作台',
        note: '教研员 / 督导也从此入口登录',
      },
      {
        to: '/parent/login',
        icon: IconUsers,
        tone: 'ok',
        title: '管理员',
        pill: '账号密码',
        desc: '维护学校、班级、学生、教师、任课关系与评价中心。',
        cta: '进入管理后台',
      },
      {
        to: '/guardian/login',
        icon: IconEye,
        tone: 'neutral',
        title: '家长查看',
        pill: '查看码',
        desc: '用 6 位家长查看码，只读查看自己孩子的学习情况。',
        cta: '查看孩子学习',
      },
    ],
    privacyTitle: '学校数据留在学校自己的电脑上',
    privacyDesc: '学生学情、学期评语、评教与教研资料都存在本机 SQLite；教师只能访问自己任课的班级和学生，数据按学校隔离。',
    privacyPoints: [
      { title: '本机存储', desc: '单文件数据库，随时备份' },
      { title: '按校隔离', desc: '任课关系决定可见范围' },
      { title: '局域网可用', desc: '学校里的设备都能打开' },
    ],
  },
};

function currentSession(mode) {
  if (!auth.token) return null;
  const role = auth.role;
  if (role === 'learner') {
    const name = auth.learner?.name;
    return { label: name ? `学生 · ${name}` : '学生', desc: '学习台会话仍在这台设备上', to: '/kid', cta: '继续学习' };
  }
  if (role === 'parent') {
    return {
      label: mode === 'school' ? '管理员' : '家长 / 管理员',
      desc: '管理后台会话仍在这台设备上',
      to: '/parent',
      cta: '继续管理',
    };
  }
  if (role === 'teacher') {
    const name = auth.staff?.name;
    return { label: name ? `教师 · ${name}` : '教师', desc: '教师工作台会话仍在这台设备上', to: '/teacher', cta: '继续工作' };
  }
  if (['researcher', 'auditor'].includes(role)) {
    const name = auth.staff?.name;
    return { label: name ? `教研员 / 督导 · ${name}` : '教研员 / 督导', desc: '区域视图会话仍在这台设备上', to: '/researcher', cta: '继续查看' };
  }
  if (role === 'guardian') {
    const name = auth.learner?.name;
    return { label: '家长查看', desc: name ? `正在查看 ${name} 的学习情况` : '家长查看会话仍在这台设备上', to: '/guardian', cta: '继续查看' };
  }
  return null;
}

function MockRow({ icon: Icon, tone = '', title, sub, pill, pillTone = '' }) {
  return (
    <div className="home-mock-row">
      <span className={`home-mock-ic ${tone}`.trim()}><Icon size={17} /></span>
      <span className="home-mock-body"><b>{title}</b><span>{sub}</span></span>
      <span className={`pill ${pillTone}`.trim()}>{pill}</span>
    </div>
  );
}

function HeroMock({ mode }) {
  const school = mode === 'school';
  return (
    <div className="home-hero-visual">
      <div className="home-glow" aria-hidden="true" />
      <div className="home-mock" aria-hidden="true">
        <div className="home-mock-top">
          <span className="home-mock-brand">
            <BrandMark /><b>易启学</b><small>{school ? '学校工作台' : '学习台'}</small>
          </span>
          <span className="pill ok"><span className="home-dot" />在线</span>
        </div>
        <div className="home-mock-title">
          <b>{school ? '本周教学' : '今天的学习'}</b>
          <span>{school ? '按班级查看' : '按自己的节奏来'}</span>
        </div>
        <div className="home-mock-list">
          {school ? (
            <>
              <MockRow
                icon={IconUsers} tone="warn"
                title="三年级 2 班 · 数学" sub="42 人 · 3 人需关注"
                pill="需关注" pillTone="warn"
              />
              <MockRow
                icon={IconCheckCircle}
                title="学期评语" sub="待提交 5 份"
                pill="去处理" pillTone="pen"
              />
              <MockRow
                icon={IconMessages} tone="ok"
                title="学生评教" sub="已收 78 份"
                pill="进行中" pillTone="ok"
              />
            </>
          ) : (
            <>
              <MockRow
                icon={IconBookOpen}
                title="数学 · 认识钟表" sub="课本第 3 单元"
                pill="继续学习" pillTone="pen"
              />
              <MockRow
                icon={IconHomework}
                title="口算练习 · 20 题" sub="今天的作业"
                pill="待完成"
              />
              <MockRow
                icon={IconLibrary} tone="ok"
                title="课外书《小王子》" sub="读到第 3 章"
                pill="已读 12 分钟" pillTone="ok"
              />
            </>
          )}
        </div>
        <div className="home-mock-ai">
          <span className="home-mock-ai-avatar">
            {school ? <IconTarget size={17} /> : <IconTeacher size={17} />}
          </span>
          <div>
            <b>{school ? '教研协作' : 'AI 数学老师'}</b>
            <p>{school ? '集体备课《分数的初步认识》' : '先别急着算，说说你卡在哪一步？'}</p>
          </div>
          <IconSparkles size={15} className="home-mock-star" />
        </div>
      </div>
      <div className="home-float" aria-hidden="true">
        <span className="home-float-ic"><IconShield size={16} /></span>
        <span>
          <b>{school ? '数据按学校隔离' : '数据留在本机'}</b>
          <small>{school ? '教师只看任课班级，管理员统一维护' : '教材、作业、学习记录都在自己电脑上'}</small>
        </span>
      </div>
    </div>
  );
}

export default function Home({ mode }) {
  const currentMode = mode === 'school' || mode === 'family'
    ? mode
    : (auth.mode === 'school' ? 'school' : 'family');
  const [viewMode, setViewMode] = useState(currentMode);

  useEffect(() => { setViewMode(currentMode); }, [currentMode]);

  const current = MODE_META[currentMode];
  const view = MODE_META[viewMode];
  const session = currentSession(currentMode);

  return (
    <div className="home">
      <header className="home-nav">
        <div className="home-inner home-nav-inner">
          <Link className="home-brand" to="/" aria-label="易启学首页">
            <BrandMark />
            <span className="home-brand-text"><b>易启学</b><small>EasyTutor</small></span>
          </Link>
          <nav className="home-links" aria-label="首页导航">
            <a href="#features">功能介绍</a>
            <a href="#privacy">数据私有</a>
            <a href="#roles">角色入口</a>
          </nav>
          <div className="home-nav-actions">
            <span className="home-mode-badge" title={`当前系统运行在${current.label}`}>{current.label}</span>
            <a className="btn ghost mini home-nav-enter" href="#roles">选择入口</a>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main>
        <section className="home-hero home-inner">
          <div className="home-hero-copy">
            <span className="home-eyebrow"><IconShield size={14} />{current.eyebrow}</span>
            <h1>{current.headline[0]}<br /><em>{current.headline[1]}</em></h1>
            <p className="home-hero-lede">{current.lede}</p>
            <div className="home-cta">
              <Link className="btn pri home-cta-main" to={current.primary.to}>
                {current.primary.label}<IconArrowRight size={16} />
              </Link>
              <Link className="btn ghost" to={current.secondary.to}>{current.secondary.label}</Link>
            </div>
            <p className="home-fineprint">{current.fineprint}</p>
          </div>
          <HeroMock mode={currentMode} />
        </section>

        <section className="home-section home-inner" id="features">
          <div className="home-section-head home-section-head-row">
            <div className="home-section-head-copy">
              <span className="home-kicker">功能介绍</span>
              <h2>{view.featuresTitle}</h2>
              <p>{view.featuresDesc}</p>
            </div>
            <div className="home-mode-switch" role="group" aria-label="查看不同模式的功能">
              {['family', 'school'].map((key) => (
                <button
                  key={key}
                  type="button"
                  className="home-mode-tab"
                  aria-pressed={viewMode === key}
                  onClick={() => setViewMode(key)}
                >
                  {MODE_META[key].label}
                  {key === currentMode
                    ? <span className="home-mode-tab-note">当前</span>
                    : <IconEye size={13} />}
                </button>
              ))}
            </div>
          </div>

          {viewMode !== currentMode && (
            <div className="home-mode-preview" role="status">
              <IconEye size={15} />
              <p>正在查看{view.label}的全部功能。当前系统运行在{current.label}，如需切换请到管理后台「系统设置 → 运行模式」。</p>
            </div>
          )}

          <div className="home-features">
            {view.features.map((f) => (
              <article className={`home-feature ${f.tone || ''}`.trim()} key={f.title}>
                <span className="home-feature-icon"><f.icon size={19} /></span>
                <h3>{f.title}</h3>
                <p>{f.desc}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="home-inner" id="privacy">
          <div className="home-privacy">
            <div className="home-privacy-main">
              <span className="home-privacy-icon"><IconShield size={22} /></span>
              <div>
                <h2>{current.privacyTitle}</h2>
                <p>{current.privacyDesc}</p>
              </div>
            </div>
            <ul className="home-privacy-points">
              {current.privacyPoints.map((p) => (
                <li key={p.title}><b>{p.title}</b><span>{p.desc}</span></li>
              ))}
            </ul>
          </div>
        </section>

        <section className="home-section home-inner home-roles" id="roles">
          <div className="home-section-head">
            <span className="home-kicker">角色入口 · {current.label}</span>
            <h2>选择你的入口</h2>
            <p>{current.rolesDesc}</p>
          </div>

          {session && (
            <div className="home-resume">
              <span className="pill ok">已登录</span>
              <span className="home-resume-copy">
                <b>{session.label}</b>
                <small>{session.desc}</small>
              </span>
              <Link className="btn pri" to={session.to}>{session.cta}<IconArrowRight size={15} /></Link>
            </div>
          )}

          <div className="home-role-grid">
            {current.roles.map((r) => (
              <Link className={`home-role tone-${r.tone}`} to={r.to} key={r.title}>
                <div className="home-role-top">
                  <span className="home-role-icon"><r.icon size={20} /></span>
                  <span className="pill">{r.pill}</span>
                </div>
                <h3>{r.title}</h3>
                <p>{r.desc}</p>
                {r.note && <span className="home-role-note">{r.note}</span>}
                <span className="home-role-cta">{r.cta}<IconArrowRight size={15} /></span>
              </Link>
            ))}
          </div>
        </section>
      </main>

      <footer className="home-foot">
        <div className="home-inner home-foot-inner">
          <span className="home-foot-brand"><BrandMark /><b>易启学</b><small>EasyTutor</small></span>
          <span className="home-foot-motto home-foot-note">
            <span className="home-foot-heart" aria-hidden="true">♥</span>用心做好产品
          </span>
          <a
            className="home-foot-copy home-foot-domain"
            href="https://linxiaozhou.com"
            target="_blank"
            rel="noopener noreferrer"
          >
            linxiaozhou.com
          </a>
        </div>
      </footer>
    </div>
  );
}
