import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { BrandIcon, BrandLockup } from '../brand/BrandLogo.jsx';
import PixelLampBackground from '../components/PixelLampBackground.jsx';
import {
  IconArrowRight, IconAsk, IconBookOpen, IconCheckCircle, IconChevronDown,
  IconEye, IconHome, IconHomework, IconImage, IconKey, IconLibrary,
  IconMedal, IconMessages, IconModel, IconMonitor, IconNotebook,
  IconPencil, IconReport, IconSchool, IconShield, IconSparkles, IconTarget,
  IconTeacher, IconToc, IconUsage, IconUsers,
} from '../icons.jsx';
import './home-landing.css';

const FAMILY_FEATURES = [
  { icon: IconBookOpen, title: '课本学习', desc: '按教材目录逐课学习，AI 讲解、圈选提问与随堂练习连在一起，学习记录自动留存。' },
  { icon: IconHomework, title: '作业与批改', desc: '拍照或上传 PDF 自动识别拆题；家长批改打分，孩子打开 AI 辅导后逐题提问。' },
  { icon: IconTeacher, tone: 'warn', title: '学科 AI 老师', desc: '数学、语文、英语、科学等学科老师各有可编辑提示词，支持自建、克隆与导入 Skill。' },
  { icon: IconLibrary, title: '阅读与影音', desc: '教材、课外书、音乐和视频收进同一个书架，阅读进度与观看记录集中留存。' },
  { icon: IconTarget, title: '专项训练与 AI 应用', desc: '按知识点做专项练习，也能使用内置 AI 应用；练习与问答记录一并进入统计报告。' },
  { icon: IconReport, title: '家长后台与报告', desc: '孩子、教材、备课、作业、问答记录、AI 用量与统计报告，一处管理和查看。' },
];

const SCHOOL_FEATURES = [
  { icon: IconUsers, title: '班级学情', desc: '教师只看自己任课的班级与学生，查看学习指标、异常提醒，并记录每次干预。' },
  { icon: IconCheckCircle, title: '学期评语', desc: '班主任、学科与综合评语在线起草、提交、审核、发布，学生可在学习台查看。' },
  { icon: IconMessages, title: '学生评教', desc: '教师发起匿名评教，达到最小样本后查看汇总；评教原文按权限保护。' },
  { icon: IconTarget, tone: 'warn', title: '教研协作', desc: '集体备课、听评课、主题研讨与资源沉淀，形成完整的教研闭环。' },
  { icon: IconSchool, title: '学校与任课', desc: '支持多所学校；管理员维护学期、班级、学生、教师账号与任课关系。' },
  { icon: IconLibrary, title: '学校教材', desc: '学校教材库、课外书、音乐、视频与专项训练统一维护，学生配对后即可使用。' },
];

const MODE_META = {
  family: {
    label: '家庭模式',
    eyebrow: '家庭私有化 AI 家教',
    headline: ['把一整座学习台', '安放在自己家里'],
    lede: '课本、作业、阅读、影音和 AI 老师，都在一台电脑上。孩子用浏览器打开就能学。家长在后台看得见每一步，数据也留在自己手里。',
    fineprint: '不用装 App。平板、电脑、手机，浏览器打开就能用。',
    idea: {
      title: '不是又一个聊天框',
      desc: '通用 AI 什么都能答，但它不知道孩子今天学到第几课。我不太放心把孩子的学习交给这样的聊天框，于是做了易启学。',
      points: [
        { icon: IconToc, title: '跟课本走', desc: '先找教材目录和第几页，再讲解。引用不到，就直说找不到，不编。' },
        { icon: IconShield, title: '留在家里', desc: '教材、作业、问答和报告都在自己电脑上。只有调用模型时才出网（用哪家模型由你定）。' },
        { icon: IconEye, title: '看得见过程', desc: '孩子问过什么、错在哪、读了多久，都有记录。家长看到的不是一句「学完了」。' },
      ],
    },
    study: {
      title: '从课本到阅读，走完一圈',
      desc: '从课本目录选一课，问不懂的，把错的练会，再读一会儿。每一步都留在学习台上。',
      steps: [
        { icon: IconBookOpen, title: '选课本', desc: '按教材目录选课。教材、课外书、音视频，都在同一个书架。' },
        { icon: IconAsk, title: '问 AI 老师', desc: '圈一段、拍一张，追问到懂。答案带页码，能回到课本。' },
        { icon: IconTarget, title: '随堂练', desc: '按课时出题。做错的，回到对应知识点。' },
        { icon: IconHomework, title: '做作业', desc: '拍照或 PDF 拆题。家长批改后，孩子再逐题问。' },
        { icon: IconLibrary, title: '读与看', desc: '课外书、音乐、视频。读到哪、看到哪，自动记录。' },
      ],
    },
    practice: {
      kicker: '作业与 AI 老师',
      title: '作业不是丢给 AI 就完事',
      desc: '拍照或 PDF 先拆题，家长批改、打分、写评语；孩子再打开 AI 辅导逐题问。AI 的作业分析只给家长看（孩子看到的是家长的话）。',
      points: [
        { icon: IconImage, title: '拍照 / PDF 拆题', desc: '视觉模型把题目拆开，原图留着。' },
        { icon: IconPencil, title: '家长批改', desc: '打分、写评语。孩子能看到什么，家长说了算。' },
        { icon: IconTeacher, title: '学科 AI 老师', desc: '数学、语文、英语、科学各有一套提示词。可以自己改、克隆，或者导入 Skill。' },
        { icon: IconEye, title: '只给家长看的评价', desc: 'AI 先给家长一份作业分析，不直接对孩子下结论。' },
      ],
    },
    teaching: {
      kicker: '备课与报告',
      title: '家长不备课，也能看懂这一课',
      desc: '备课卡按课时给出教学目标、重难点、流程和引用。问答、练习、作业、阅读汇成统计报告，每天的学习不再是一句「学完了」。',
      points: [
        { icon: IconNotebook, title: '备课卡', desc: '按课时生成，引用教材页面。可以改，也可以存。' },
        { icon: IconMessages, title: '问答记录', desc: '孩子问过什么、卡在哪里，按时间或学科回看。' },
        { icon: IconReport, title: '统计报告', desc: '练习、作业、阅读、提问，汇成一份能看懂的报告。' },
        { icon: IconUsage, title: 'AI 用量', desc: '每次调用都记用量。模型和工具花在哪，一目了然。' },
      ],
    },
    features: FAMILY_FEATURES,
    rolesDesc: '家庭模式只有孩子和家长两个入口。教师、家长查看属于学校模式。',
    roles: [
      { to: '/pair', icon: IconBookOpen, tone: 'pen', title: '孩子', pill: '配对码', desc: '输入家长给的 6 位配对码，进自己的学习台。', cta: '进入学习台' },
      { to: '/parent/login', icon: IconUsers, tone: 'ok', title: '家长 / 管理员', pill: '账号密码', desc: '管孩子、教材、作业、报告和 AI 设置。', cta: '进入管理后台' },
    ],
    privacyTitle: '数据留在自己的电脑上',
    privacyDesc: '学习记录、教材、作业原文件，都在本机 SQLite 和 data 目录里。只有调用 AI 时，才会访问你配置的模型服务。备份就把 data 目录复制走，换台机器也能接着用。',
    privacyPoints: [
      { title: '本机存储', desc: 'SQLite + data 目录，复制即备份' },
      { title: '自己的模型', desc: '多供应商、多模型可切换' },
      { title: '局域网可用', desc: '家里的设备都能打开' },
    ],
  },
  school: {
    label: '学校模式',
    eyebrow: '学校老师-学生模式',
    headline: ['把班级、评语与教研', '放进同一座工作台'],
    lede: '学生用配对码进学习台。教师看任课班级的学情、写评语、发起评教。管理员维护学校和任课关系。',
    fineprint: '数据留在学校自己的电脑上。教师只看自己任课的班级。',
    idea: {
      title: '学校自己的教学工作台',
      desc: '学校要的不是一个更会聊天的机器人。学情、评语、评教、教研，得有地方留下来。',
      points: [
        { icon: IconToc, title: '跟教材走', desc: '学校教材库统一维护，学生配对后按目录学习。' },
        { icon: IconShield, title: '按校隔离', desc: '教师只能访问自己任课的班级和学生，学校之间互相隔离。' },
        { icon: IconCheckCircle, title: '评价有闭环', desc: '评语起草、审核、发布；评教匿名发起、汇总，原文按权限保护。' },
      ],
    },
    study: {
      title: '学生学的，和教师看的，是同一份数据',
      desc: '学生用配对码进学习台。教师看到的学情，来自学生真实的提问、练习和阅读。',
      steps: [
        { icon: IconBookOpen, title: '选课本', desc: '学校教材库统一维护，学生配对后直接使用。' },
        { icon: IconAsk, title: '问 AI', desc: '课本内的提问和追问，保留引用和记录。' },
        { icon: IconTarget, title: '随堂练', desc: '专项训练按知识点组织，结果进入学情。' },
        { icon: IconLibrary, title: '读与看', desc: '课外书、音乐、视频，都进学校资源。' },
        { icon: IconMedal, title: '看评语', desc: '学期评语发布后，学生在学习台查看。' },
      ],
    },
    practice: {
      kicker: '班级与评价',
      title: '一个班的学习状态，一张桌子看完',
      desc: '教师只看自己任课的班级和学生。异常、干预、评语、评教，都在同一套数据里。',
      points: [
        { icon: IconUsers, title: '班级学情', desc: '学习指标、异常提醒，按班级和学生展开。' },
        { icon: IconReport, title: '干预记录', desc: '每次沟通和处理都留痕，避免「说过但没记」。' },
        { icon: IconCheckCircle, title: '学期评语', desc: '班主任、学科、综合三类评语，起草、提交、审核、发布。' },
        { icon: IconMessages, title: '学生评教', desc: '匿名发起。够最小样本才汇总，原文按权限保护。' },
      ],
    },
    teaching: {
      kicker: '评语、评教与教研',
      title: '学校自己的评价与教研闭环',
      desc: '评语在线起草、审核、发布；学生匿名评教。共备、听评课、主题研讨和资源沉淀，都留在学校。',
      points: [
        { icon: IconCheckCircle, title: '学期评语', desc: '班主任、学科、综合三类评语，按流程走。' },
        { icon: IconMessages, title: '学生评教', desc: '匿名问卷。够最小样本，才看汇总。' },
        { icon: IconUsers, title: '教研协作', desc: '集体备课、听评课、主题研讨，还有复盘。' },
        { icon: IconMedal, title: '评价中心', desc: '管理员统一看评语和评教进度。' },
      ],
    },
    features: SCHOOL_FEATURES,
    rolesDesc: '学校模式有学生、教师、管理员、家长查看四个入口。教研员和督导从教师入口进。',
    roles: [
      { to: '/pair', icon: IconBookOpen, tone: 'pen', title: '学生', pill: '配对码', desc: '用配对码进学习台。看已发布的评语，也可以匿名评价老师。', cta: '进入学习台' },
      { to: '/teacher/login', icon: IconTeacher, tone: 'warn', title: '教师', pill: '学校账号', desc: '看任课班级的学情，记录干预，写评语，发起评教。', cta: '进入教师工作台', note: '教研员、督导也从这里进。' },
      { to: '/parent/login', icon: IconUsers, tone: 'ok', title: '管理员', pill: '账号密码', desc: '维护学校、班级、学生、教师、任课关系和评价中心。', cta: '进入管理后台' },
      { to: '/guardian/login', icon: IconEye, tone: 'neutral', title: '家长查看', pill: '查看码', desc: '用 6 位查看码，只读看自己孩子的学习情况。', cta: '查看孩子学习' },
    ],
    privacyTitle: '学校数据留在学校自己的电脑上',
    privacyDesc: '学生学情、评语、评教和教研资料，都在本机 SQLite 和 data 目录里。教师只能访问自己任课的班级和学生，学校之间互相隔离。备份就把 data 目录复制走。',
    privacyPoints: [
      { title: '本机存储', desc: 'SQLite + data 目录，复制即备份' },
      { title: '按校隔离', desc: '任课关系决定可见范围' },
      { title: '局域网可用', desc: '学校里的设备都能打开' },
    ],
  },
};

const AI_POINTS = [
  { icon: IconModel, title: '多供应商、多模型', desc: 'OpenAI 兼容接口、视觉模型、嵌入模型，分开配置，随时切换。' },
  { icon: IconKey, title: 'MCP 工具', desc: '填 MCP 地址和 AppId / AppKey，把允许的工具接给 AI。凭证只存本机。' },
  { icon: IconSparkles, title: 'AI 应用', desc: '内置应用和自定义应用，按角色、按空间开放。' },
  { icon: IconUsage, title: '用量与审计', desc: '调用量、模型、耗时、错误都能查。异常有日志。' },
];

const DEPLOY_STEPS = [
  { title: '一台电脑', desc: 'Windows / macOS / Linux 都行。先装好 Docker。' },
  { title: '起服务', desc: '拉镜像，docker compose up -d。' },
  { title: '初始化', desc: '设置管理员和运行模式，生成配对码。' },
  { title: '开始用', desc: '局域网设备打开地址，按角色登录。' },
];

const GENERAL_IDEA = {
  title: '不是又一个聊天框',
  desc: '通用 AI 什么都能答，但它不知道孩子今天学到第几课。我不太放心把学习交给这样的聊天框，于是做了易启学。',
  points: [
    { icon: IconToc, title: '跟课本走', desc: '先找教材目录和第几页，再讲解。引用不到，就直说找不到，不编。' },
    { icon: IconShield, title: '留在自己电脑上', desc: '教材、练习、问答和报告都在自己电脑上。只有调用模型时才出网（用哪家模型由你定）。' },
    { icon: IconEye, title: '看得见过程', desc: '孩子问过什么、错在哪、读了多久，都有记录。家长和教师看到的不是一句「学完了」。' },
  ],
};

const GENERAL_STUDY = {
  title: '从课本到阅读，走完一圈',
  desc: '从课本目录选一课，问不懂的，把错的练会，再读一会儿。家庭和学校，都是这条路径。',
  steps: [
    { icon: IconBookOpen, title: '选课本', desc: '按教材目录选课。教材、课外书、音视频，都在同一个书架。' },
    { icon: IconAsk, title: '问 AI 老师', desc: '圈一段、拍一张，追问到懂。答案带页码，能回到课本。' },
    { icon: IconTarget, title: '随堂练', desc: '按课时出题。做错的，回到对应知识点。' },
    { icon: IconLibrary, title: '读与看', desc: '课外书、音乐、视频。读到哪、看到哪，自动记录。' },
  ],
};

const COMMON_PRIVACY = {
  title: '数据留在自己的电脑上',
  desc: '家庭的学习记录、教材、作业，学校的学情、评语、评教和教研资料，都在本机 SQLite 和 data 目录里。只有调用 AI 时，才会访问你配置的模型服务。备份就把 data 目录复制走。',
  points: [
    { title: '本机存储', desc: 'SQLite + data 目录，复制即备份' },
    { title: '空间隔离', desc: '家庭与学校的数据分开' },
    { title: '局域网可用', desc: '自己那台电脑上的设备都能打开' },
  ],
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

/* ---------- 顶部：唯一的角色入口下拉 ---------- */
function RoleMenu({ current, session }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="hl-enter-wrap" ref={boxRef}>
      <button
        type="button"
        className="hl-enter"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        选择入口
        <IconChevronDown size={14} className={open ? 'is-open' : ''} />
      </button>
      {open && (
        <div className="hl-menu" role="menu" aria-label={`${current.label}角色入口`}>
          <div className="hl-menu-head">
            <span className="hl-menu-kicker">{current.label}</span>
            <b>选择你的入口</b>
            <small>{current.rolesDesc}</small>
          </div>
          {session && (
            <Link className="hl-menu-resume" to={session.to} role="menuitem" onClick={() => setOpen(false)}>
              <span className="pill ok">已登录</span>
              <span className="hl-menu-resume-copy"><b>{session.label}</b><small>{session.desc}</small></span>
              <span className="hl-menu-go">{session.cta}<IconArrowRight size={12} /></span>
            </Link>
          )}
          <div className="hl-menu-list">
            {current.roles.map((r) => (
              <Link className="hl-menu-item" to={r.to} key={r.title} role="menuitem" onClick={() => setOpen(false)}>
                <span className={`hl-menu-ic tone-${r.tone}`}><r.icon size={17} /></span>
                <span className="hl-menu-copy">
                  <b>{r.title}</b>
                  <small>{r.desc}</small>
                  {r.note && <em>{r.note}</em>}
                </span>
                <span className="hl-menu-pill">{r.pill}</span>
              </Link>
            ))}
          </div>
          <div className="hl-menu-foot"><IconShield size={12} />只显示{current.label}的角色入口</div>
        </div>
      )}
    </div>
  );
}

/* ---------- 首屏应用示意 ---------- */
function MockRow({ icon: Icon, tone = '', title, sub, pill, pillTone = '' }) {
  return (
    <div className="home-mock-row">
      <span className={`home-mock-ic ${tone}`.trim()}><Icon size={19} /></span>
      <span className="home-mock-body"><b>{title}</b><span>{sub}</span></span>
      <span className={`pill ${pillTone}`.trim()}>{pill}</span>
    </div>
  );
}

function HeroMock({ mode }) {
  const school = mode === 'school';
  return (
    <div className="hl-hero-visual">
      <div className="hl-hero-glow" aria-hidden="true" />
      <div className="home-mock" aria-hidden="true">
        <div className="home-mock-top">
          <span className="home-mock-brand">
            <BrandLockup size={24} sub={school ? '学校工作台' : '学习台'} />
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

function StudyVisual({ mode }) {
  const school = mode === 'school';
  return (
    <div className="hl-visual hl-visual--study">
      <div className="hl-visual-top">
        <span className="hl-visual-dots"><i /><i /><i /></span>
        <span>{school ? '学校学习台 · 课本第 3 单元' : '学习台 · 课本第 3 单元'}</span>
        <span className="hl-chip">留痕</span>
      </div>
      <div className="hl-visual-body hl-study-body">
        <div className="hl-textbook">
          <div className="hl-textbook-page">
            <span className="hl-textbook-unit">第三单元 · 认识钟表</span>
            <div className="hl-clock hl-clock--lg"><span className="hl-clock-hand h" /><span className="hl-clock-hand m" /><i /></div>
            <div className="hl-textbook-cap">分针走一圈，时针走一大格。</div>
            <div className="hl-textbook-lines"><i /><i /><i /><i /></div>
            <span className="hl-textbook-p">78</span>
          </div>
          <div className="hl-textbook-marks"><span>圈选提问</span></div>
        </div>
        <div className="hl-qa-card">
          <div className="hl-qa-q">“为什么分针走一圈，时针才走一大格？”</div>
          <div className="hl-qa-a">
            <span className="hl-qa-avatar"><IconTeacher size={13} /></span>
            <div>
              <b>数学老师</b>
              <p>钟面有 12 大格，分针一圈 60 分钟，时针正好 1 大格，也就是 1 小时。</p>
              <span className="hl-cite"><IconBookOpen size={10} />引用教材 P78</span>
            </div>
          </div>
          <div className="hl-qa-follow"><IconAsk size={12} />追问：那一大格是多少小格？</div>
          <div className="hl-qa-note"><IconCheckCircle size={12} />已记入问答记录</div>
        </div>
      </div>
      <div className="hl-visual-foot"><span>数学</span><span>认识钟表</span><span>第 3 页 / 共 6 页</span></div>
    </div>
  );
}

function HomeworkVisual() {
  return (
    <div className="hl-visual hl-visual--hw">
      <div className="hl-visual-top">
        <span>作业本 · 第 8 周</span>
        <span className="hl-chip">家长已批改</span>
      </div>
      <div className="hl-visual-body hl-hw-body">
        <div className="hl-hw-sheet">
          <div className="hl-hw-photo"><IconHomework size={16} /><span>口算 · 20 题</span></div>
          <div className="hl-hw-q"><span>1</span> 24 + 18 = <b className="hl-ok">42</b></div>
          <div className="hl-hw-q"><span>2</span> 56 − 27 = <b className="hl-mark">29</b><em>再看一遍退位</em></div>
          <div className="hl-hw-q"><span>3</span> 7 × 8 = <b className="hl-ok">56</b></div>
          <div className="hl-hw-score"><b>8</b><span>/ 10</span><small>家长批改 · 已写评语</small></div>
        </div>
        <div className="hl-ai-report">
          <div className="hl-ai-report-head">
            <span className="hl-avatar hl-avatar--warm"><IconTeacher size={13} /></span>
            <div><b>数学老师 · 作业分析</b><small>仅家长可见</small></div>
          </div>
          <p>第 2 题退位减法出错，建议回到「20 以内退位减法」再练 3 题。</p>
          <div className="hl-ai-report-chips"><span>退位减法</span><span>建议 3 题</span></div>
          <div className="hl-ai-report-foot"><IconEye size={11} />孩子看不到这份分析</div>
        </div>
      </div>
    </div>
  );
}

function ClassVisual() {
  return (
    <div className="hl-visual hl-visual--class">
      <div className="hl-visual-top">
        <span>三年级 2 班 · 学情</span>
        <span className="hl-chip">教师视角</span>
      </div>
      <div className="hl-visual-body hl-class-body">
        <div className="hl-class-list">
          {[
            ['陈一诺', '提问 8 · 练习 12', 62, '需关注', 'warn'],
            ['林小满', '提问 4 · 练习 15', 92, '稳定', 'ok'],
            ['赵可', '提问 6 · 练习 9', 74, '跟进', ''],
          ].map(([name, sub, pct, pill, tone]) => (
            <div className="hl-class-row" key={name}>
              <span className="hl-avatar">{name.slice(0, 1)}</span>
              <span className="hl-class-copy"><b>{name}</b><small>{sub}</small></span>
              <span className="hl-class-bar"><i style={{ width: `${pct}%` }} /></span>
              <span className={`pill ${tone}`.trim()}>{pill}</span>
            </div>
          ))}
        </div>
        <div className="hl-eval">
          <div className="hl-ring" style={{ background: 'conic-gradient(var(--pen) 76%, var(--rule) 0)' }}>
            <span><b>76%</b><small>评语进度</small></span>
          </div>
          <div className="hl-eval-rows">
            <div><b>32 / 42</b><span>评语已提交</span></div>
            <div><b>78 份</b><span>匿名评教</span></div>
            <div className="hl-eval-tags"><span>最小样本 10</span><span>原文受保护</span></div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PrepVisual() {
  return (
    <div className="hl-visual hl-visual--prep">
      <div className="hl-visual-top"><span>备课卡 · 认识钟表</span><span className="hl-chip">引用教材</span></div>
      <div className="hl-visual-body hl-prep-body">
        <div className="hl-prep">
          <div className="hl-prep-row"><span>教学目标</span><p>认识钟面，会读整时与半时。</p></div>
          <div className="hl-prep-row"><span>重难点</span><p>分针与时针的关系。</p></div>
          <div className="hl-prep-row"><span>教学流程</span><p>观察 → 拨钟 → 练习 → 复述。</p></div>
          <div className="hl-prep-cites"><span>教材 P78</span><span>课标 1.2</span><span>可编辑</span></div>
        </div>
        <div className="hl-report">
          <div className="hl-report-head"><b>本周统计报告</b><span>第 8 周</span></div>
          {[['提问', 72, '18 次'], ['练习', 86, '42 题'], ['作业', 64, '8 / 10'], ['阅读', 54, '46 分钟']].map(([name, pct, val]) => (
            <div className="hl-report-row" key={name}>
              <span>{name}</span>
              <div className="hl-bar"><i style={{ width: `${pct}%` }} /></div>
              <b>{val}</b>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function TeachingVisual() {
  return (
    <div className="hl-visual hl-visual--eval">
      <div className="hl-visual-top"><span>评价中心 · 本学期</span><span className="hl-chip">学校视角</span></div>
      <div className="hl-visual-body hl-eval-body">
        <div className="hl-eval-cards">
          <div><span className="hl-eval-ic"><IconCheckCircle size={17} /></span><b>32 / 42</b><span>学期评语</span><small>待审核 6</small></div>
          <div><span className="hl-eval-ic"><IconMessages size={17} /></span><b>78</b><span>学生评教</span><small>匿名汇总</small></div>
          <div><span className="hl-eval-ic"><IconUsers size={17} /></span><b>6</b><span>教研活动</span><small>共备 / 听评课</small></div>
        </div>
        <div className="hl-eval-flow">
          <span>起草</span><i /><span>提交</span><i /><span>审核</span><i /><span>发布</span>
        </div>
        <div className="hl-eval-note"><IconShield size={12} />评语与评教原文按学校与角色权限保护</div>
      </div>
    </div>
  );
}

function AiVisual() {
  return (
    <div className="hl-ai-wrap">
      <div className="hl-ai-map">
        <div className="hl-ai-side">
          <div className="hl-ai-node"><span className="hl-ai-ic"><IconModel size={15} /></span><span><b>模型供应商</b><small>OpenAI 兼容</small></span></div>
          <div className="hl-ai-node"><span className="hl-ai-ic"><IconImage size={15} /></span><span><b>视觉模型</b><small>拍照 / 扫描 PDF</small></span></div>
          <div className="hl-ai-node"><span className="hl-ai-ic"><IconUsage size={15} /></span><span><b>AI 用量</b><small>调用与耗时</small></span></div>
        </div>
        <div className="hl-ai-core"><BrandIcon size={40} /><b>易启学</b><small>AI 调度</small></div>
        <div className="hl-ai-side">
          <div className="hl-ai-node"><span className="hl-ai-ic"><IconKey size={15} /></span><span><b>MCP 工具</b><small>地址 + AppId</small></span></div>
          <div className="hl-ai-node"><span className="hl-ai-ic"><IconSparkles size={15} /></span><span><b>AI 应用</b><small>按角色开放</small></span></div>
          <div className="hl-ai-node"><span className="hl-ai-ic"><IconShield size={15} /></span><span><b>审计日志</b><small>异常可查</small></span></div>
        </div>
      </div>
      <div className="hl-mcp">
        <div className="hl-mcp-head"><b>MCP 连接</b><span className="pill ok">已连接 3 个工具</span></div>
        <div className="hl-mcp-row"><span>服务器</span><code>http://127.0.0.1:3001/mcp</code></div>
        <div className="hl-mcp-row"><span>AppId / AppKey</span><code>•••••••• 仅本机保存</code></div>
        <div className="hl-mcp-tools"><span>课表查询</span><span>题库检索</span><span>文件读取</span></div>
      </div>
    </div>
  );
}

function DeployVisual() {
  return (
    <div className="hl-deploy">
      <div className="hl-deploy-machine">
        <div className="hl-deploy-screen">
          <BrandLockup size={22} sub="学习台" />
          <div className="hl-deploy-pills"><span>SQLite</span><span>教材</span><span>作业</span><span>影音</span></div>
        </div>
        <div className="hl-deploy-stand" />
        <small>一台电脑 · Docker</small>
      </div>
      <div className="hl-deploy-link" aria-hidden="true"><i /><i /><i /></div>
      <div className="hl-deploy-devices">
        <span><IconMonitor size={15} />电脑</span>
        <span><IconBookOpen size={15} />平板</span>
        <span><IconHome size={15} />手机</span>
      </div>
      <div className="hl-deploy-lock"><IconShield size={14} />数据不出门</div>
    </div>
  );
}

function SectionHead({ no, kicker, title, desc }) {
  return (
    <div className="hl-sec-head">
      <span className="hl-kicker"><em>{no}</em>{kicker}</span>
      <h2>{title}</h2>
      <p>{desc}</p>
    </div>
  );
}

function PartHead({ no, kicker, meta, modeKey, currentMode }) {
  const isCurrent = currentMode === modeKey;
  return (
    <div className="hl-part-head">
      <span className="hl-kicker"><em>{no}</em>{kicker}</span>
      <h2>{meta.label}</h2>
      <p className="hl-part-eyebrow">{meta.eyebrow}</p>
      <p className="hl-part-lede">{meta.lede}</p>
      <div className="hl-part-roles">
        {meta.roles.map((r) => (
          <span className="hl-role-chip" key={r.title}>
            <r.icon size={14} />
            <b>{r.title}</b>
            <small>{r.pill}</small>
          </span>
        ))}
      </div>
      <p className="hl-part-note">
        <IconShield size={13} />
        <span>
          {meta.rolesDesc}
          入口在顶部「选择入口」；{isCurrent ? '当前运行在这个空间。' : `在管理后台切到${meta.label}后出现。`}
        </span>
      </p>
    </div>
  );
}

function ModeBlock({ no, kicker, data, visual, reverse = false }) {
  return (
    <div className="hl-subblock">
      <div className="hl-subhead">
        <span className="hl-kicker"><em>{no}</em>{kicker}</span>
        <h3>{data.title}</h3>
        <p>{data.desc}</p>
      </div>
      <div className={`hl-split${reverse ? ' hl-split--reverse' : ''}`}>
        <div className="hl-points">
          {data.points.map((p) => (
            <article className="hl-point" key={p.title}>
              <span className="hl-point-ic"><p.icon size={17} /></span>
              <h3>{p.title}</h3>
              <p>{p.desc}</p>
            </article>
          ))}
        </div>
        {visual}
      </div>
    </div>
  );
}

export default function Home({ mode }) {
  const currentMode = mode === 'school' || mode === 'family'
    ? mode
    : (auth.mode === 'school' ? 'school' : 'family');
  const current = MODE_META[currentMode];
  const family = MODE_META.family;
  const schoolMeta = MODE_META.school;
  const session = currentSession(currentMode);
  const year = new Date().getFullYear();
  const [showBackTop, setShowBackTop] = useState(false);
  const [theme, setTheme] = useState(() => {
    if (typeof window === 'undefined') return 'light';
    return window.localStorage.getItem('et-theme') || document.documentElement.getAttribute('data-theme') || 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setTheme(root.getAttribute('data-theme') || 'light');
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onScroll = () => setShowBackTop(window.scrollY > 600);
    onScroll();
    const raf = window.requestAnimationFrame(onScroll);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const navLinks = [
    { id: 'idea', label: '理念' },
    { id: 'study', label: '学习' },
    { id: 'family', label: '家庭' },
    { id: 'school', label: '学校' },
    { id: 'ai', label: 'AI' },
    { id: 'deploy', label: '部署' },
  ];

  return (
    <div className="hl-page">
      <header className="hl-nav">
        <div className="hl-wrap hl-nav-inner">
          <Link className="hl-brand" to="/" aria-label="易启学首页">
            <BrandLockup tone={theme === 'dark' ? 'ink' : 'paper'} size={34} showEnglish />
          </Link>
          <nav className="hl-links" aria-label="首页导航">
            {navLinks.map((l) => <a key={l.id} href={`#${l.id}`}>{l.label}</a>)}
          </nav>
          <div className="hl-actions">
            <span className="hl-mode-chip" title={`当前系统运行在${current.label}`}>
              <span className="hl-mode-dot" />{current.label}
            </span>
            <RoleMenu current={current} session={session} />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main>
        <section className="hl-hero" id="top">
          <PixelLampBackground theme={theme} />
          <div className="hl-wrap hl-hero-inner">
            <div className="hl-hero-copy">
              <span className="hl-eyebrow"><IconShield size={13} />本机部署的 AI 书院</span>
              <h1>把整座书院，<br /><em>安放在自己手里。</em></h1>
              <p className="hl-hero-lede">课本、练习、问答和记录，都在一台电脑上。孩子用浏览器打开就能学；家长和教师看到的是过程。数据留在自己手里。</p>
              <div className="hl-ctas">
                <a className="hl-btn hl-btn--pri" href="#family">看家庭模式<IconArrowRight size={16} /></a>
                <a className="hl-btn hl-btn--ghost" href="#school">看学校模式</a>
              </div>
              <p className="hl-fineprint">不用装 App。平板、电脑、手机，浏览器打开就能用。</p>
            </div>
            <HeroMock mode="family" />
          </div>
          <a className="hl-scroll" href="#idea">
            <span>往下看，还有 6 个模块</span>
            <IconChevronDown size={18} />
          </a>
        </section>

        <section className="hl-sec" id="idea">
          <div className="hl-wrap">
            <SectionHead no="01" kicker="理念" title={GENERAL_IDEA.title} desc={GENERAL_IDEA.desc} />
            <div className="hl-idea-grid">
              {GENERAL_IDEA.points.map((p) => (
                <article className="hl-idea-card" key={p.title}>
                  <span className="hl-idea-ic"><p.icon size={19} /></span>
                  <h3>{p.title}</h3>
                  <p>{p.desc}</p>
                </article>
              ))}
            </div>
            <div className="hl-compare">
              <div className="hl-compare-col">
                <span className="hl-compare-label">通用聊天</span>
                <ul>
                  <li>什么都能答，但不知道孩子学到第几课</li>
                  <li>答得漂亮，却无法核对</li>
                  <li>数据在别人的服务器上</li>
                </ul>
              </div>
              <div className="hl-compare-col hl-compare-col--on">
                <span className="hl-compare-label">易启学</span>
                <ul>
                  <li>先定位教材第几页，再讲解</li>
                  <li>每个答案带引用，能回到课本</li>
                  <li>数据留在自己电脑上</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="hl-sec hl-sec--alt" id="study">
          <div className="hl-wrap">
            <SectionHead no="02" kicker="学习闭环" title={GENERAL_STUDY.title} desc={GENERAL_STUDY.desc} />
            <div className="hl-split">
              <ol className="hl-steps">
                {GENERAL_STUDY.steps.map((s, i) => (
                  <li key={s.title}>
                    <span className="hl-step-no">{String(i + 1).padStart(2, '0')}</span>
                    <span className="hl-step-ic"><s.icon size={17} /></span>
                    <div><b>{s.title}</b><p>{s.desc}</p></div>
                  </li>
                ))}
              </ol>
              <StudyVisual />
            </div>
            <div className="hl-mode-addons">
              <article>
                <span className="hl-addon-kicker">家庭多一步</span>
                <h3>做作业</h3>
                <p>拍照或 PDF 拆题。家长批改后，孩子再逐题问。</p>
                <a href="#family">看家庭模式<IconArrowRight size={14} /></a>
              </article>
              <article>
                <span className="hl-addon-kicker">学校多一步</span>
                <h3>看评语</h3>
                <p>学期评语发布后，学生在学习台查看。</p>
                <a href="#school">看学校模式<IconArrowRight size={14} /></a>
              </article>
            </div>
          </div>
        </section>

        <section className="hl-sec hl-part" id="family">
          <div className="hl-wrap">
            <PartHead no="03" kicker="家庭空间" meta={family} modeKey="family" currentMode={currentMode} />
            <ModeBlock no="03.1" kicker="作业与 AI 老师" data={family.practice} visual={<HomeworkVisual />} reverse />
            <ModeBlock no="03.2" kicker="备课与报告" data={family.teaching} visual={<PrepVisual />} />
          </div>
        </section>

        <section className="hl-sec hl-sec--alt hl-part" id="school">
          <div className="hl-wrap">
            <PartHead no="04" kicker="学校空间" meta={schoolMeta} modeKey="school" currentMode={currentMode} />
            <ModeBlock no="04.1" kicker="班级与评价" data={schoolMeta.practice} visual={<ClassVisual />} reverse />
            <ModeBlock no="04.2" kicker="评语、评教与教研" data={schoolMeta.teaching} visual={<TeachingVisual />} />
          </div>
        </section>

        <section className="hl-sec" id="ai">
          <div className="hl-wrap">
            <SectionHead
              no="05"
              kicker="AI 与 MCP"
              title="模型可换，工具可接，用量可见"
              desc="易启学不绑定一家模型。多供应商、多模型可切换；拍照或扫描的内容交给视觉模型；MCP 把外部工具接进来。所有调用都记入 AI 用量和审计日志。"
            />
            <div className="hl-split">
              <div className="hl-ai-points">
                {AI_POINTS.map((p) => (
                  <article className="hl-point" key={p.title}>
                    <span className="hl-point-ic"><p.icon size={17} /></span>
                    <h3>{p.title}</h3>
                    <p>{p.desc}</p>
                  </article>
                ))}
              </div>
              <AiVisual />
            </div>
          </div>
        </section>

        <section className="hl-sec hl-sec--alt" id="deploy">
          <div className="hl-wrap">
            <SectionHead
              no="06"
              kicker="本机部署"
              title="一台电脑，装下整座书院"
              desc="Docker 单容器，Express + SQLite。教材、作业、课外书、音视频和数据库都在本机；浏览器打开就能用。"
            />
            <div className="hl-split hl-split--reverse">
              <div className="hl-deploy-steps">
                {DEPLOY_STEPS.map((s, i) => (
                  <article key={s.title}>
                    <span className="hl-deploy-no">{String(i + 1).padStart(2, '0')}</span>
                    <div><b>{s.title}</b><p>{s.desc}</p></div>
                  </article>
                ))}
              </div>
              <DeployVisual />
            </div>
            <div className="hl-privacy">
              <div className="hl-privacy-copy">
                <span className="hl-privacy-ic"><IconShield size={20} /></span>
                <div><h3>{COMMON_PRIVACY.title}</h3><p>{COMMON_PRIVACY.desc}</p></div>
              </div>
              <ul className="hl-privacy-points">
                {COMMON_PRIVACY.points.map((p) => <li key={p.title}><b>{p.title}</b><span>{p.desc}</span></li>)}
              </ul>
            </div>
          </div>
        </section>
      </main>

      <section className="hl-closing" aria-labelledby="hl-closing-title">
        <div className="hl-wrap hl-closing-inner">
          <BrandLockup tone={theme === 'dark' ? 'ink' : 'paper'} size={38} showEnglish />
          <div className="hl-closing-copy">
            <h2 id="hl-closing-title">把整座书院，安放在自己手里。</h2>
            <p>一台电脑，一个浏览器，就能开始。</p>
          </div>
        </div>
      </section>

      <footer className="hl-foot">
        <div className="hl-wrap hl-foot-inner">
          <span className="hl-foot-copy">© {year} 易启学 EasyTutor</span>
          <div className="hl-foot-meta">
            <span className="hl-foot-motto">
              <span className="hl-foot-heart" aria-hidden="true">♥</span>用心做好产品
            </span>
            <a
              className="hl-foot-domain"
              href="https://linxiaozhou.com"
              target="_blank"
              rel="noopener noreferrer"
            >
              linxiaozhou.com
            </a>
          </div>
        </div>
      </footer>

      <button
        type="button"
        className={`hl-backtop${showBackTop ? ' is-visible' : ''}`}
        aria-label="回到顶部"
        title="回到顶部"
        onClick={() => {
          setShowBackTop(false);
          window.scrollTo(0, 0);
        }}
      >
        <IconArrowRight size={18} />
      </button>
    </div>
  );
}
