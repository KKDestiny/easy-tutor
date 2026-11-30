import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { BrandIcon, BrandLockup } from '../brand/BrandLogo.jsx';
import PixelLampBackground from '../components/PixelLampBackground.jsx';
import {
  IconArrowRight, IconAsk, IconBookOpen, IconCheckCircle, IconChevronDown,
  IconEye, IconHome, IconHomework, IconImage, IconKey, IconLibrary,
  IconMedal, IconMessages, IconModel, IconMonitor, IconMusic, IconNotebook,
  IconPencil, IconReport, IconSchool, IconShield, IconSparkles, IconTarget,
  IconTeacher, IconToc, IconUsage, IconUsers,
} from '../icons.jsx';
import './home-landing.css';

const FAMILY_FEATURES = [
  { icon: IconBookOpen, title: '课本同步学习', desc: '按教材目录逐课学习，AI 讲解、圈选提问与随堂练习连在一起，学习记录自动留存。' },
  { icon: IconHomework, title: '作业拍照辅导', desc: '拍照或上传 PDF 自动识别拆题；家长批改打分，孩子打开 AI 辅导后逐题提问。' },
  { icon: IconTeacher, tone: 'warn', title: '学科 AI 老师', desc: '数学、语文、英语、科学等学科老师各有可编辑提示词，支持自建、克隆与导入 Skill。' },
  { icon: IconLibrary, title: '阅读与影音', desc: '教材、课外书、音乐和视频收进同一个书架，阅读进度与观看记录集中留存。' },
  { icon: IconTarget, title: '专项训练与 AI 应用', desc: '按知识点做专项练习，也能使用内置 AI 应用；练习与问答记录一并进入教学报告。' },
  { icon: IconReport, title: '家长后台与教学报告', desc: '孩子、教材、备课、作业、问答记录、AI 用量与教学报告，一处管理和查看。' },
];

const SCHOOL_FEATURES = [
  { icon: IconUsers, title: '班级学情', desc: '教师只看自己任课的班级与学生，查看学习指标、异常提醒，并记录每次干预。' },
  { icon: IconCheckCircle, title: '学期评语', desc: '班主任、学科与综合评语在线起草、提交、审核、发布，学生可在学习台查看。' },
  { icon: IconMessages, title: '学生评教', desc: '教师发起匿名评教，达到最小样本后查看汇总；评教原文按权限保护。' },
  { icon: IconTarget, tone: 'warn', title: '教研协作', desc: '集体备课、听评课、主题研讨与资源沉淀，形成完整的教研闭环。' },
  { icon: IconSchool, title: '学校与任课管理', desc: '支持多所学校；管理员维护学期、班级、学生、教师账号与任课关系。' },
  { icon: IconLibrary, title: '学校教材与资源', desc: '学校教材库、课外书、音乐、视频与专项训练统一维护，学生配对后即可使用。' },
];

const MODE_META = {
  family: {
    label: '家庭模式',
    eyebrow: '家庭私有化 AI 家教',
    headline: ['把一整座学习台', '安放在自己家里'],
    lede: '课本、作业、阅读、影音和 AI 老师放在同一台电脑上。孩子用浏览器打开就能学，家长在后台看得见每一步，数据始终留在自己手中。',
    fineprint: '无需安装 App，平板、电脑、手机浏览器都能用。',
    idea: {
      title: '不是又一个聊天框',
      desc: '通用 AI 什么都能答，但它不知道孩子今天学到第几课。易启学把回答系在课本上，把数据留在家里，把过程留给家长。',
      points: [
        { icon: IconToc, title: '跟课本走', desc: '先定位教材目录与页码，再讲解；引用不到就明说，不编。' },
        { icon: IconShield, title: '留在家里', desc: '教材、作业、问答与报告都在自己电脑上；只有调用模型时才出网。' },
        { icon: IconEye, title: '看得见过程', desc: '每次提问、练习、作业和阅读都有记录，家长看到的是过程，不是一句「学完了」。' },
      ],
    },
    study: {
      title: '孩子的一天，是一条闭合的回路',
      desc: '从课本目录选一课，问不懂的，做错的，再回到阅读和影音。每一步都留在学习台上。',
      steps: [
        { icon: IconBookOpen, title: '选课本', desc: '按教材目录或课标选课，教材页、课外书、音视频都在同一个书架。' },
        { icon: IconAsk, title: '问 AI 老师', desc: '圈选一段、拍一张，追问到懂；答案标注引用页码。' },
        { icon: IconTarget, title: '随堂练', desc: '按课时生成练习，做错的题回到对应知识点。' },
        { icon: IconHomework, title: '做作业', desc: '拍照或 PDF 拆题，家长批改后孩子再逐题问 AI。' },
        { icon: IconLibrary, title: '读与看', desc: '课外书、音乐、视频，阅读与观看进度自动记录。' },
      ],
    },
    practice: {
      kicker: '作业与 AI 老师',
      title: '作业不是丢给 AI 就完事',
      desc: '拍照或 PDF 先拆题；家长批改、打分、写评语；孩子再打开 AI 辅导逐题问。AI 对作业的评价只给家长看，孩子看到的是家长的话。',
      points: [
        { icon: IconImage, title: '拍照 / PDF 拆题', desc: '视觉模型识别题目，按题拆分，原图一起留存。' },
        { icon: IconPencil, title: '家长批改', desc: '家长打分、写评语，决定孩子能看到什么。' },
        { icon: IconTeacher, title: '学科 AI 老师', desc: '数学、语文、英语、科学各有提示词；可自建、克隆、导入 Skill。' },
        { icon: IconEye, title: '只给家长看的评价', desc: 'AI 先给家长一份作业分析，不直接对孩子下结论。' },
      ],
    },
    teaching: {
      kicker: '备课与报告',
      title: '家长不备课，也能看懂这一课',
      desc: '备课卡按课时给出教学目标、重难点、教学流程和引用；问答记录、练习、作业与阅读汇总成教学报告，每天的学习不再是一句「学完了」。',
      points: [
        { icon: IconNotebook, title: '备课卡', desc: '按课时生成，引用教材页面，可编辑保存。' },
        { icon: IconMessages, title: '问答记录', desc: '孩子问过什么、卡在哪里，按时间和学科回看。' },
        { icon: IconReport, title: '教学报告', desc: '练习、作业、阅读和提问汇成一份可读的报告。' },
        { icon: IconUsage, title: 'AI 用量', desc: '每次调用记入用量，模型与工具花在哪一目了然。' },
      ],
    },
    features: FAMILY_FEATURES,
    rolesDesc: '家庭模式只提供孩子与家长两个入口；教师与家长查看会在切换到学校模式后出现。',
    roles: [
      { to: '/pair', icon: IconBookOpen, tone: 'pen', title: '孩子', pill: '配对码', desc: '输入家长给的 6 位配对码，进入自己的学习台。', cta: '进入学习台' },
      { to: '/parent/login', icon: IconUsers, tone: 'ok', title: '家长 / 管理员', pill: '账号密码', desc: '管理孩子、教材、作业、教学报告与 AI 设置。', cta: '进入管理后台' },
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
    fineprint: '数据留在学校自己的电脑上，按学校与任课关系隔离。',
    idea: {
      title: '学校自己的教学工作台',
      desc: '不是把聊天机器人塞进教室，而是把学生学情、学期评语、学生评教与教研协作放进一套留在学校的系统里。',
      points: [
        { icon: IconToc, title: '跟教材走', desc: '学校教材库统一维护，学生配对后按目录学习。' },
        { icon: IconShield, title: '按校隔离', desc: '教师只能访问自己任课的班级和学生，学校之间的数据互相隔离。' },
        { icon: IconCheckCircle, title: '评价有闭环', desc: '评语起草、审核、发布；评教匿名发起、汇总与权限保护。' },
      ],
    },
    study: {
      title: '学生的学习和学校的评价，用同一份数据',
      desc: '学生用配对码进入学习台；教师看到的学情，来自学生真实发生的提问、练习与阅读。',
      steps: [
        { icon: IconBookOpen, title: '选课本', desc: '学校教材库统一维护，学生配对后直接使用。' },
        { icon: IconAsk, title: '问 AI', desc: '课本内的提问与追问，保留引用与记录。' },
        { icon: IconTarget, title: '随堂练', desc: '专项训练按知识点组织，结果进入学情。' },
        { icon: IconLibrary, title: '读与看', desc: '课外书、音乐、视频进入学校资源。' },
        { icon: IconMedal, title: '看评语', desc: '学期评语发布后，学生在学习台查看。' },
      ],
    },
    practice: {
      kicker: '班级与评价',
      title: '一个班的学习状态，一张桌子看完',
      desc: '教师只看自己任课的班级和学生；异常提醒、干预记录、学期评语与匿名评教都在同一套数据里。',
      points: [
        { icon: IconUsers, title: '班级学情', desc: '学习指标、异常提醒，按班级和学生展开。' },
        { icon: IconReport, title: '干预记录', desc: '每次沟通与处理留痕，避免「说过但没记」。' },
        { icon: IconCheckCircle, title: '学期评语', desc: '班主任 / 学科 / 综合评语起草、提交、审核、发布。' },
        { icon: IconMessages, title: '学生评教', desc: '匿名发起，最小样本后汇总；原文按权限保护。' },
      ],
    },
    teaching: {
      kicker: '评语、评教与教研',
      title: '学校自己的评价与教研闭环',
      desc: '评语在线起草、审核、发布；学生匿名评教；共备、听评课、主题研讨与资源沉淀，全部留在学校。',
      points: [
        { icon: IconCheckCircle, title: '学期评语', desc: '班主任、学科、综合三类评语，按流程流转。' },
        { icon: IconMessages, title: '学生评教', desc: '匿名问卷，达到最小样本后查看汇总。' },
        { icon: IconUsers, title: '教研协作', desc: '集体备课、听评课、主题研讨与复盘。' },
        { icon: IconMedal, title: '评价中心', desc: '管理员统一查看评语与评教进度。' },
      ],
    },
    features: SCHOOL_FEATURES,
    rolesDesc: '学校模式提供学生、教师、管理员与家长查看入口；教研员与督导从教师入口登录。',
    roles: [
      { to: '/pair', icon: IconBookOpen, tone: 'pen', title: '学生', pill: '配对码', desc: '用配对码进入学习台，查看已发布评语并匿名评价老师。', cta: '进入学习台' },
      { to: '/teacher/login', icon: IconTeacher, tone: 'warn', title: '教师', pill: '学校账号', desc: '查看任课班级学情、记录干预、起草评语、发起学生评教。', cta: '进入教师工作台', note: '教研员 / 督导也从此入口登录' },
      { to: '/parent/login', icon: IconUsers, tone: 'ok', title: '管理员', pill: '账号密码', desc: '维护学校、班级、学生、教师、任课关系与评价中心。', cta: '进入管理后台' },
      { to: '/guardian/login', icon: IconEye, tone: 'neutral', title: '家长查看', pill: '查看码', desc: '用 6 位家长查看码，只读查看自己孩子的学习情况。', cta: '查看孩子学习' },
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

const AI_POINTS = [
  { icon: IconModel, title: '多供应商、多模型', desc: 'OpenAI 兼容接口、视觉模型、嵌入模型分别配置，随时切换。' },
  { icon: IconKey, title: 'MCP 工具', desc: '填写 MCP 地址与 AppId / AppKey，把允许的工具接给 AI；凭证只在本机。' },
  { icon: IconSparkles, title: 'AI 应用', desc: '内置应用与自定义应用，按角色和空间开放。' },
  { icon: IconUsage, title: '用量与审计', desc: '调用量、模型、耗时与错误可查，异常有日志。' },
];

const DEPLOY_STEPS = [
  { title: '一台电脑', desc: 'Windows / macOS / Linux，装好 Docker。' },
  { title: '起服务', desc: '拉取镜像，docker compose up -d。' },
  { title: '初始化', desc: '设置管理员与运行模式，生成配对码。' },
  { title: '开始用', desc: '局域网设备打开地址，孩子配对，家长登录。' },
];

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
function FamilyHeroMock() {
  return (
    <div className="hl-hero-visual">
      <div className="hl-hero-glow" aria-hidden="true" />
      <div className="hl-app hl-app--kid" aria-hidden="true">
        <div className="hl-app-bar">
          <BrandLockup size={19} sub="学习台" />
          <span className="hl-app-user"><span className="hl-avatar">林</span>小林</span>
        </div>
        <div className="hl-app-body">
          <div className="hl-app-rail">
            {[[IconBookOpen, '课本'], [IconHomework, '作业'], [IconLibrary, '阅读'], [IconMusic, '影音']].map(([Icon, name], i) => (
              <span className={i === 0 ? 'on' : ''} key={name}><Icon size={15} /><em>{name}</em></span>
            ))}
          </div>
          <div className="hl-app-main">
            <div className="hl-app-title"><b>数学 · 认识钟表</b><span className="hl-chip">第 3 单元</span></div>
            <div className="hl-book">
              <div className="hl-book-page">
                <span className="hl-book-page-num">P78</span>
                <div className="hl-clock"><span className="hl-clock-hand h" /><span className="hl-clock-hand m" /><i /></div>
                <div className="hl-book-lines"><i /><i /><i /></div>
              </div>
              <div className="hl-book-side">
                <div className="hl-q">为什么分针走一圈，时针才走一大格？</div>
                <div className="hl-a">
                  <span className="hl-a-avatar"><IconTeacher size={12} /></span>
                  <div>
                    <p>钟面分成 12 大格。分针走一圈是 60 分钟，时针正好走 1 大格，也就是 1 小时。</p>
                    <span className="hl-cite"><IconBookOpen size={10} />人教版 数学 二上 · P78</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="hl-app-foot">
          <span className="hl-foot-chip"><IconTarget size={12} />随堂练习 3/5</span>
          <span className="hl-foot-chip hl-foot-chip--warm"><IconSparkles size={12} />问问数学老师</span>
        </div>
      </div>
      <div className="hl-float" aria-hidden="true">
        <IconShield size={15} />
        <span><b>数据留在本机</b><small>教材 · 作业 · 问答都在自己电脑上</small></span>
      </div>
    </div>
  );
}

function SchoolHeroMock() {
  return (
    <div className="hl-hero-visual">
      <div className="hl-hero-glow" aria-hidden="true" />
      <div className="hl-app hl-app--teacher" aria-hidden="true">
        <div className="hl-app-bar">
          <BrandLockup size={19} sub="教师工作台" />
          <span className="hl-app-user"><span className="hl-avatar hl-avatar--warm">周</span>周老师</span>
        </div>
        <div className="hl-tabs">
          <span className="on">班级学情</span><span>学期评语</span><span>学生评教</span>
        </div>
        <div className="hl-class">
          <div className="hl-class-head"><b>三年级 2 班 · 数学</b><span className="hl-chip">42 人</span></div>
          <div className="hl-class-metric">
            <span>本周学习活跃</span><b>86%</b>
            <div className="hl-bar"><i style={{ width: '86%' }} /></div>
          </div>
          <div className="hl-stu">
            <span className="hl-avatar">陈</span>
            <span className="hl-stu-copy"><b>陈一诺</b><small>提问 8 · 练习 12</small></span>
            <span className="pill warn">需关注</span>
          </div>
          <div className="hl-stu">
            <span className="hl-avatar">林</span>
            <span className="hl-stu-copy"><b>林小满</b><small>提问 4 · 练习 15</small></span>
            <span className="pill ok">稳定</span>
          </div>
        </div>
        <div className="hl-app-foot">
          <span className="hl-foot-chip"><IconCheckCircle size={12} />评语 32/42</span>
          <span className="hl-foot-chip hl-foot-chip--warm"><IconMessages size={12} />评教 78 份</span>
        </div>
      </div>
      <div className="hl-float" aria-hidden="true">
        <IconShield size={15} />
        <span><b>按校隔离</b><small>教师只看任课班级，管理员统一维护</small></span>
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
          <div className="hl-report-head"><b>本周教学报告</b><span>第 8 周</span></div>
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
        <small>家里的一台电脑 · Docker</small>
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

export default function Home({ mode }) {
  const currentMode = mode === 'school' || mode === 'family'
    ? mode
    : (auth.mode === 'school' ? 'school' : 'family');
  const [viewMode, setViewMode] = useState(currentMode);

  useEffect(() => { setViewMode(currentMode); }, [currentMode]);

  const current = MODE_META[currentMode];
  const view = MODE_META[viewMode];
  const session = currentSession(currentMode);
  const year = new Date().getFullYear();
  const school = viewMode === 'school';

  const navLinks = [
    { id: 'idea', label: '理念' },
    { id: 'study', label: '学习' },
    { id: 'practice', label: school ? '班级' : '作业' },
    { id: 'teaching', label: school ? '教研' : '备课' },
    { id: 'ai', label: 'AI' },
    { id: 'modes', label: '模式' },
    { id: 'deploy', label: '部署' },
  ];

  return (
    <div className="hl-page">
      <header className="hl-nav">
        <div className="hl-wrap hl-nav-inner">
          <Link className="hl-brand" to="/" aria-label="易启学首页">
            <BrandLockup tone="ink" size={34} showEnglish />
          </Link>
          <nav className="hl-links" aria-label="首页导航">
            {navLinks.map((l) => <a key={l.id} href={`#${l.id}`}>{l.label}</a>)}
          </nav>
          <div className="hl-actions">
            <span className="hl-mode-chip" title={`当前系统运行在${current.label}`}>
              <span className="hl-mode-dot" />{current.label}
              {viewMode !== currentMode && <em><IconEye size={11} />预览</em>}
            </span>
            <RoleMenu current={current} session={session} />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main>
        <section className="hl-hero">
          <PixelLampBackground />
          <div className="hl-wrap hl-hero-inner">
            <div className="hl-hero-copy">
              <span className="hl-eyebrow">
                <IconShield size={13} />{view.label} · {view.eyebrow}
                {viewMode !== currentMode && (
                  <em className="hl-eyebrow-preview"><IconEye size={10} />预览</em>
                )}
              </span>
              <h1>{view.headline[0]}<br /><em>{view.headline[1]}</em></h1>
              <p className="hl-hero-lede">{view.lede}</p>
              <div className="hl-ctas">
                <a className="hl-btn hl-btn--pri" href="#study">
                  {school ? '看看学生怎么学' : '看看孩子怎么学'}<IconArrowRight size={16} />
                </a>
                <a className="hl-btn hl-btn--ghost" href="#deploy">怎么部署</a>
              </div>
              <p className="hl-fineprint">{view.fineprint}</p>
            </div>
            {school ? <SchoolHeroMock /> : <FamilyHeroMock />}
          </div>
          <a className="hl-scroll" href="#idea">
            <span>向下看 · 7 个模块</span>
            <IconChevronDown size={14} />
          </a>
        </section>

        <section className="hl-sec" id="idea">
          <div className="hl-wrap">
            {viewMode !== currentMode && (
              <div className="hl-preview-note" role="status">
                <IconEye size={14} />
                <p>正在预览{view.label}的内容。当前系统运行在{current.label}；切换请到管理后台「系统设置 → 运行模式」。</p>
                <button type="button" onClick={() => setViewMode(currentMode)}>回到{current.label}</button>
              </div>
            )}
            <SectionHead
              no="01"
              kicker="理念"
              title={view.idea.title}
              desc={view.idea.desc}
            />
            <div className="hl-idea-grid">
              {view.idea.points.map((p) => (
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
            <SectionHead no="02" kicker="学习闭环" title={view.study.title} desc={view.study.desc} />
            <div className="hl-split">
              <ol className="hl-steps">
                {view.study.steps.map((s, i) => (
                  <li key={s.title}>
                    <span className="hl-step-no">{String(i + 1).padStart(2, '0')}</span>
                    <span className="hl-step-ic"><s.icon size={17} /></span>
                    <div><b>{s.title}</b><p>{s.desc}</p></div>
                  </li>
                ))}
              </ol>
              <StudyVisual mode={viewMode} />
            </div>
          </div>
        </section>

        <section className="hl-sec" id="practice">
          <div className="hl-wrap">
            <SectionHead no="03" kicker={view.practice.kicker} title={view.practice.title} desc={view.practice.desc} />
            <div className="hl-split hl-split--reverse">
              <div className="hl-points">
                {view.practice.points.map((p) => (
                  <article className="hl-point" key={p.title}>
                    <span className="hl-point-ic"><p.icon size={17} /></span>
                    <h3>{p.title}</h3>
                    <p>{p.desc}</p>
                  </article>
                ))}
              </div>
              {school ? <ClassVisual /> : <HomeworkVisual />}
            </div>
          </div>
        </section>

        <section className="hl-sec hl-sec--alt" id="teaching">
          <div className="hl-wrap">
            <SectionHead no="04" kicker={view.teaching.kicker} title={view.teaching.title} desc={view.teaching.desc} />
            <div className="hl-split">
              <div className="hl-points">
                {view.teaching.points.map((p) => (
                  <article className="hl-point" key={p.title}>
                    <span className="hl-point-ic"><p.icon size={17} /></span>
                    <h3>{p.title}</h3>
                    <p>{p.desc}</p>
                  </article>
                ))}
              </div>
              {school ? <TeachingVisual /> : <PrepVisual />}
            </div>
          </div>
        </section>

        <section className="hl-sec" id="ai">
          <div className="hl-wrap">
            <SectionHead
              no="05"
              kicker="AI 与 MCP"
              title="模型可换，工具可接，用量可见"
              desc="易启学不绑定一家模型。多供应商、多模型可切换；作业照片和扫描 PDF 交给视觉模型；MCP 把外部工具接进来；所有调用都记入 AI 用量与审计日志。"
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

        <section className="hl-sec hl-sec--alt" id="modes">
          <div className="hl-wrap">
            <SectionHead
              no="06"
              kicker="双模式"
              title="家庭与学校，两套空间"
              desc="同一台设备可以切换家庭 / 学校空间，数据互不干扰；不同空间提供不同的角色入口。"
            />
            <div className="hl-modes">
              {['family', 'school'].map((key) => {
                const m = MODE_META[key];
                return (
                  <button
                    type="button"
                    key={key}
                    className={`hl-mode-card${viewMode === key ? ' is-on' : ''}`}
                    aria-pressed={viewMode === key}
                    onClick={() => setViewMode(key)}
                  >
                    <span className="hl-mode-card-top">
                      <span className="hl-mode-ic">{key === 'school' ? <IconSchool size={19} /> : <IconHome size={19} />}</span>
                      {key === currentMode && <span className="pill ok">当前空间</span>}
                      {viewMode === key && key !== currentMode && <span className="pill">预览中</span>}
                    </span>
                    <h3>{m.label}</h3>
                    <p>{key === 'family'
                      ? '孩子在自己的学习台学课本、做作业；家长在后台看记录、批改与报告。作业与 AI 老师只属于家庭空间。'
                      : '学生用配对码学习；教师看任课班级的学情、写评语、发起评教；管理员维护学校与任课；家长查看只读。'}</p>
                    <span className="hl-mode-roles">
                      {m.roles.map((r) => <span key={r.title}><r.icon size={13} />{r.title}</span>)}
                    </span>
                    <span className="hl-mode-subs">{m.features.slice(0, 3).map((f) => f.title).join(' · ')}</span>
                    <span className="hl-mode-preview">{viewMode === key ? '正在查看这个空间' : '预览这个空间'}<IconEye size={13} /></span>
                  </button>
                );
              })}
            </div>
            <p className="hl-modes-note">
              <IconShield size={14} />
              角色入口只放在顶部「选择入口」菜单里，按当前空间显示：家庭模式为孩子 / 家长，学校模式为学生 / 教师 / 管理员 / 家长查看，不混在一起。
            </p>
          </div>
        </section>

        <section className="hl-sec" id="deploy">
          <div className="hl-wrap">
            <SectionHead
              no="07"
              kicker="私有部署"
              title="一台电脑，装下整座学习台"
              desc="Docker 单容器：Express + SQLite；教材、作业、课外书、音视频与数据库都在本机；家里的平板、电脑、手机用浏览器打开就能用。"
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
                <div><h3>{view.privacyTitle}</h3><p>{view.privacyDesc}</p></div>
              </div>
              <ul className="hl-privacy-points">
                {view.privacyPoints.map((p) => <li key={p.title}><b>{p.title}</b><span>{p.desc}</span></li>)}
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="hl-foot">
        <div className="hl-wrap hl-foot-inner">
          <BrandLockup size={24} showEnglish />
          <p>课本学习 · 作业辅导 · 家校协同 · 数据私有</p>
          <span>© {year} 易启学 EasyTutor</span>
        </div>
      </footer>
    </div>
  );
}
