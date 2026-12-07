import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { auth } from '../api.js';
import { ThemeToggle, useToast } from '../components.jsx';
import { BrandIcon } from '../brand/BrandLogo.jsx';
import {
  IconArrowRight, IconArrowUp, IconArrowUpRight, IconBookOpen, IconCheck,
  IconChevronDown, IconClose, IconCopy, IconDatabase, IconEye,
  IconLibrary, IconLock, IconMonitor, IconShield, IconTeacher, IconUsers,
} from '../icons.jsx';
import './home-landing.css';

const FAMILY_ROLES = [
  {
    to: '/pair',
    icon: IconBookOpen,
    tone: 'pen',
    title: '孩子',
    pill: '配对码',
    desc: '输入家长给的 6 位配对码，进自己的学习台。',
    cta: '进入学习台',
  },
  {
    to: '/parent/login',
    icon: IconUsers,
    tone: 'ok',
    title: '家长 / 管理员',
    pill: '账号密码',
    desc: '管孩子的学习、教材、作业、报告和 AI 设置。',
    cta: '进入管理后台',
  },
];

const SCHOOL_ROLES = [
  {
    to: '/pair',
    icon: IconBookOpen,
    tone: 'pen',
    title: '学生',
    pill: '配对码',
    desc: '用配对码进学习台。看已发布的评语，也可以匿名评价老师。',
    cta: '进入学习台',
  },
  {
    to: '/teacher/login',
    icon: IconTeacher,
    tone: 'warn',
    title: '教师',
    pill: '学校账号',
    desc: '看自己教的班，记录辅导情况，写学期评语，发起学生评教。',
    cta: '进入教师工作台',
    note: '教研员、督导也从这里进。',
  },
  {
    to: '/parent/login',
    icon: IconUsers,
    tone: 'ok',
    title: '管理员',
    pill: '账号密码',
    desc: '管学校、班级、学生和老师，安排谁教哪个班，管理评价中心。',
    cta: '进入管理后台',
  },
  {
    to: '/guardian/login',
    icon: IconEye,
    tone: 'neutral',
    title: '家长查看',
    pill: '查看码',
    desc: '用 6 位查看码，看看自己孩子的学习情况。只能看，不能改。',
    cta: '查看孩子学习',
  },
];

const MODE_META = {
  family: {
    label: '家庭模式',
    kicker: '家庭空间',
    titleLines: ['家长管学习，', '孩子只管学。'],
    desc: '孩子用配对码进自己的学习台；家长在管理后台里管教材、作业、报告和 AI 设置。孩子学到哪、错在哪，家长这边都看得到。',
    ticks: [
      '课本、作业、阅读、影音和 AI 应用，都在孩子的学习台',
      '备课卡、问答记录、统计报告和 AI 使用量，都在家长这边',
      '只有用 AI 时才会联网；学习记录都留在自己电脑上',
    ],
    roles: FAMILY_ROLES,
    rolesDesc: '家庭模式只有两个入口：孩子和家长。',
    stats: [
      ['学习时长', '5 小时 20 分'],
      ['提问', '18 次'],
      ['作业', '8 / 10'],
      ['阅读', '46 分钟'],
    ],
    bars: [
      [46, '一'], [62, '二'], [38, '三'], [74, '四'], [55, '五'], [88, '六'], [66, '日'],
    ],
    qa: [
      ['钟面上的大格和小格怎么数？', '数学 · 今天 19:42'],
      ['退位减法什么时候要借位？', '数学 · 昨天 20:05'],
    ],
  },
  school: {
    label: '学校模式',
    kicker: '学校空间',
    titleLines: ['老师看班级，', '学校看全局。'],
    desc: '学生用配对码进学习台；老师只看到自己教的班，管理员管学校、班级、老师和任课安排。不同学校的数据不会混在一起。',
    ticks: [
      '谁学得怎么样、老师辅导了什么，都在一处',
      '评语从起草到发布，每一步都有记录',
      '集体备课、听课评课和主题教研，都会留下记录',
    ],
    roles: SCHOOL_ROLES,
    rolesDesc: '学校模式有四个入口：学生、老师、管理员、家长查看。',
    stats: [
      ['学生', '42 人'],
      ['需关注', '3 人'],
      ['学期评语', '32 / 42'],
      ['学生评价', '78 份'],
    ],
    roster: [
      ['陈一诺', '提问 8 · 练习 12', '62%', '需关注', 'warn'],
      ['林小满', '提问 4 · 练习 15', '92%', '稳定', 'ok'],
      ['赵可', '提问 6 · 练习 9', '74%', '跟进', ''],
    ],
    flow: ['起草', '提交', '审核', '发布'],
  },
};

const TOC_TEXTBOOK = [
  {
    no: '一', title: '选课本，按目录走', page: 'P.03',
    desc: '教材按年级、上下册、科目和版本放好。换年级或换学期，系统自动找到对应的书，不用重新翻。',
  },
  {
    no: '二', title: '圈一句，拍一页', page: 'P.07',
    desc: '圈一段原文，或者拍一页书，都能接着问。前面的问题不会丢，孩子可以一直问到自己明白。',
  },
  {
    no: '三', title: '答案落到页码', page: 'P.11',
    desc: '讲解会标出教材页码和课程标准，点一下回到原书，不靠「我记得」；找不到依据就直说。',
  },
  {
    no: '四', title: '练错，回到知识点', page: 'P.15',
    desc: '练习题跟着课时走。做错的题，回到那一课再练；练过什么，也会记进问答和报告里。',
  },
];

const TOC_HOMEWORK = [
  {
    no: '一', title: '拍照或上传 PDF', page: 'P.21',
    desc: '拍张照片或传 PDF，AI 直接看原图读题，原图也会留着。读不出来时会明说，不会假装读懂了。',
  },
  {
    no: '二', title: '家长批改', page: 'P.25',
    desc: '打分、写给孩子的话、记家长笔记。批改完，孩子能看到什么，由家长决定。',
  },
  {
    no: '三', title: '37+ 位学科 AI 老师', page: 'P.29',
    desc: '从幼儿园到高中，每个阶段、每个学科都有一位。讲法可以改，也可以复制一份，或导入自己写好的教学要求；讲题时先翻同学科的教材。',
  },
  {
    no: '四', title: '只给家长看的分析', page: 'P.33',
    desc: 'AI 给出的参考分、题目难度、它有多大把握、需要关注的地方和下一步建议，只在家长这边出现；孩子的页面看不到这些内容。',
  },
];

const CARDS = [
  {
    tab: '备课卡',
    title: '先看懂这一课，再讲给孩子。',
    desc: '按课时列出教学目标、重难点、讲课步骤和教材出处。可以改、可以存，也能生成一份孩子听得懂的这一课的提示。',
    rows: [['教学目标', '认识钟面'], ['重难点', '分针与时针'], ['教学流程', '观察 → 拨钟 → 练习']],
    tags: ['教材 P78', '课标 1.2', '可编辑'],
  },
  {
    tab: '阅读与影音',
    title: '读到哪、看到哪，都接得上。',
    desc: '教材、课外书、音乐和视频放在同一个书架。读到哪、看到哪、共读时记了什么，都会自动保存。',
    rows: [['西游记', '第 3 章 · 42%'], ['自习歌单', '24 分钟'], ['视频 · 光的反射', '已看 8 分钟']],
    tags: ['课外书', '音乐', '视频'],
  },
  {
    tab: '统计报告',
    title: '不是一句「学完了」。',
    desc: '提问、练习、作业和阅读，汇成一份看得懂的报告。可以按周看，也可以按学期看；家长和老师看到的不只是「学完了」。',
    rows: [['提问', '18 次'], ['练习', '42 题 · 正确率 86%'], ['作业', '8 / 10']],
    tags: ['按周', '按学期', '按孩子'],
  },
];

const NAV_LINKS = [
  { id: 'textbook', label: '产品' },
  { id: 'homework', label: '作业' },
  { id: 'modes', label: '家庭与学校' },
  { id: 'deploy', label: '部署' },
];

const DEPLOY_URL = 'https://github.com/KKDestiny/easy-tutor';
const DEPLOY_README = `${DEPLOY_URL}/blob/master/README.md`;
const DEPLOY_CHANGELOG = `${DEPLOY_URL}/blob/master/CHANGELOG.md`;
const DEPLOY_LICENSE = `${DEPLOY_URL}/blob/master/LICENSE`;
const DEPLOY_NOTICES = `${DEPLOY_URL}/blob/master/THIRD_PARTY_NOTICES.md`;
const DEPLOY_SECURITY = `${DEPLOY_URL}/blob/master/SECURITY.md`;
const DEPLOY_CONTRIBUTING = `${DEPLOY_URL}/blob/master/CONTRIBUTING.md`;

const DEPLOY_LINES = [
  ['c', '# 1. 下载源码'],
  ['t', 'git clone https://github.com/KKDestiny/easy-tutor.git'],
  ['t', 'cd easy-tutor'],
  ['t', ''],
  ['c', '# 2. 启动服务'],
  ['t', 'cp .env.example .env'],
  ['t', 'docker compose up -d --build'],
  ['t', ''],
  ['c', '# 3. 打开浏览器'],
  ['p', 'http://localhost:8080'],
];

function currentSession(mode) {
  if (!auth.token) return null;
  const role = auth.role;
  if (role === 'learner') {
    const name = auth.learner?.name;
    return { label: name ? `学生 · ${name}` : '学生', desc: '这台设备上的学习台还开着', to: '/kid', cta: '继续学习' };
  }
  if (role === 'parent') {
    return {
      label: mode === 'school' ? '管理员' : '家长 / 管理员',
      desc: '这台设备上的管理后台还开着',
      to: '/parent',
      cta: '继续管理',
    };
  }
  if (role === 'teacher') {
    const name = auth.staff?.name;
    return { label: name ? `教师 · ${name}` : '教师', desc: '这台设备上的教师工作台还开着', to: '/teacher', cta: '继续工作' };
  }
  if (['researcher', 'auditor'].includes(role)) {
    const name = auth.staff?.name;
    return { label: name ? `教研员 / 督导 · ${name}` : '教研员 / 督导', desc: '这台设备上的区域数据页面还开着', to: '/researcher', cta: '继续查看' };
  }
  if (role === 'guardian') {
    const name = auth.learner?.name;
    return { label: '家长查看', desc: name ? `正在查看 ${name} 的学习情况` : '这台设备上的家长查看页面还开着', to: '/guardian', cta: '继续查看' };
  }
  return null;
}

function FolioBrand({ size = 34 }) {
  return (
    <span className="brand">
      <BrandIcon size={size} className="brand__mark" title={null} />
      <span className="brand__word">
        <span className="brand__cn">易生花</span>
        <span className="brand__en">EasyTutor</span>
      </span>
    </span>
  );
}

function MenuIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function Clock() {
  return (
    <div className="clock" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" strokeWidth="2" />
        <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <line x1="50" y1="10" x2="50" y2="16" /><line x1="70" y1="15" x2="67" y2="20" />
          <line x1="85" y1="30" x2="80" y2="33" /><line x1="90" y1="50" x2="84" y2="50" />
          <line x1="85" y1="70" x2="80" y2="67" /><line x1="70" y1="85" x2="67" y2="80" />
          <line x1="50" y1="90" x2="50" y2="84" /><line x1="30" y1="85" x2="33" y2="80" />
          <line x1="15" y1="70" x2="20" y2="67" /><line x1="10" y1="50" x2="16" y2="50" />
          <line x1="15" y1="30" x2="20" y2="33" /><line x1="30" y1="15" x2="33" y2="20" />
        </g>
        <line x1="50" y1="50" x2="50" y2="26" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
        <line x1="50" y1="50" x2="70" y2="58" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="50" cy="50" r="3" fill="currentColor" />
      </svg>
    </div>
  );
}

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
    <div className="folio-enter-wrap" ref={boxRef}>
      <button
        type="button"
        className="folio-enter"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="folio-enter__full">选择入口</span>
        <span className="folio-enter__short">入口</span>
        <IconChevronDown size={14} className={open ? 'is-open' : ''} />
      </button>
      {open && (
        <div className="folio-menu" role="menu" aria-label={`${current.label}角色入口`}>
          <div className="folio-menu__head">
            <span className="folio-menu__kicker">{current.label}</span>
            <b>选择你的入口</b>
            <small>{current.rolesDesc}</small>
          </div>
          {session && (
            <Link className="folio-menu__resume" to={session.to} role="menuitem" onClick={() => setOpen(false)}>
              <span className="folio-menu__status">已登录</span>
              <span className="folio-menu__resume-copy"><b>{session.label}</b><small>{session.desc}</small></span>
              <span className="folio-menu__go">{session.cta}<IconArrowRight size={12} /></span>
            </Link>
          )}
          <div className="folio-menu__list">
            {current.roles.map((role) => (
              <Link className="folio-menu__item" to={role.to} key={role.title} role="menuitem" onClick={() => setOpen(false)}>
                <span className={`folio-menu__ic tone-${role.tone}`}><role.icon size={17} /></span>
                <span className="folio-menu__copy">
                  <b>{role.title}</b>
                  <small>{role.desc}</small>
                  {role.note && <em>{role.note}</em>}
                </span>
                <span className="folio-menu__pill">{role.pill}</span>
              </Link>
            ))}
          </div>
          <div className="folio-menu__foot"><IconShield size={12} />这里只有{current.label}的入口</div>
        </div>
      )}
    </div>
  );
}

function Toc({ items }) {
  return (
    <ol className="toc">
      {items.map((item) => (
        <li className="toc__item" key={item.title}>
          <div className="toc__row">
            <span className="toc__no" aria-hidden="true">{item.no}</span>
            <span className="toc__title">{item.title}</span>
            <span className="toc__dots" aria-hidden="true" />
            <span className="toc__page">{item.page}</span>
          </div>
          <p className="toc__desc">{item.desc}</p>
        </li>
      ))}
    </ol>
  );
}

function Ticks({ items }) {
  return (
    <ul className="ticks">
      {items.map((item) => (
        <li key={item}><IconCheck size={15} /><span>{item}</span></li>
      ))}
    </ul>
  );
}

function OpenBook() {
  return (
    <figure className="plate plate--book">
      <div className="plate__mat">
        <div className="openbook">
          <div className="openbook__page openbook__page--left book-page">
            <span className="page-no">P.78</span>
            <span className="book-meta">数学 · 三年级上册</span>
            <p className="book-title">认识钟表</p>
            <Clock />
            <p className="book-page__caption">分针走一圈，时针走一大格。</p>
            <div className="book-page__lines" aria-hidden="true"><i /><i /><i /></div>
            <p className="select-note"><b>圈选</b><span>圈选这段，问老师。</span></p>
          </div>
          <div className="openbook__page openbook__page--right">
            <span className="page-no">问答</span>
            <p className="qa-quote">“为什么分针走一圈，时针才走一大格？”</p>
            <div className="qa-answer">
              <span className="avatar avatar--ai">师</span>
              <div>
                <b>数学老师</b>
                <p>钟面有 12 大格。分针走一圈是 60 分钟，时针正好走 1 大格，也就是 1 小时。</p>
                <span className="cite"><IconBookOpen size={11} />引用教材 P78</span>
              </div>
            </div>
            <p className="qa-follow">追问：那 1 大格是多少小格？</p>
          </div>
        </div>
      </div>
      <figcaption className="plate__caption"><span className="fig-no">图二</span><span>课本、提问和引用，大致是这样。</span></figcaption>
    </figure>
  );
}

function HomeworkPlate() {
  return (
    <figure className="plate plate--hw">
      <div className="plate__mat">
        <div className="hw-board">
          <div className="hw-board__page hw-board__page--left">
            <div className="hw-head"><span>口算练习 · 第 8 周</span><span>姓名：小满</span></div>
            <ul className="hw-list">
              <li><span>1</span> 24 + 18 = <b>42</b><IconCheck size={14} /></li>
              <li><span>2</span> 56 − 27 = <b className="wrong">29</b><em>再看一遍退位</em></li>
              <li><span>3</span> 7 × 8 = <b>56</b><IconCheck size={14} /></li>
              <li><span>4</span> 63 ÷ 9 = <b>7</b><IconCheck size={14} /></li>
            </ul>
            <div className="stamp stamp--score">8 / 10<small>家长批改</small></div>
          </div>
          <div className="hw-board__page hw-board__page--right">
            <div className="ai-slip">
              <div className="ai-slip__head">
                <span className="avatar avatar--ai">师</span>
                <div><b>作业分析</b><small className="seal-note">数学老师 · 仅家长可见</small></div>
              </div>
              <p>第 2 题退位减法出错。建议回到「20 以内退位减法」再练 3 题。</p>
              <div className="chips"><span>退位减法</span><span>建议 3 题</span><span>把握中等</span></div>
              <div className="ai-slip__foot"><IconLock size={12} />孩子的页面看不到这份分析</div>
            </div>
            <p className="select-note"><b>家长评语</b><span>第 2 题再看一遍退位，妈妈明天陪你练。</span></p>
          </div>
        </div>
      </div>
      <figcaption className="plate__caption"><span className="fig-no">图三</span><span>家长批改和 AI 分析，大致是这样。</span></figcaption>
    </figure>
  );
}

function Volume({ modeKey, meta }) {
  const family = modeKey === 'family';
  return (
    <article className="volume">
      <span className="volume__tab">{family ? '家庭卷' : '学校卷'}</span>
      <h3>{meta.titleLines[0]}<br />{meta.titleLines[1]}</h3>
      <p>{meta.desc}</p>
      <Ticks items={meta.ticks} />
      <div className="roles">
        {meta.roles.map((role) => (
          <Link className="role-chip" to={role.to} key={role.title}>
            <b>{role.title}</b><small>{role.pill}</small>
          </Link>
        ))}
      </div>
      <div className="volume__plate">
        <div className="mini-report">
          {meta.stats.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        {family ? (
          <>
            <div className="bars" aria-hidden="true">
              {meta.bars.map(([height, label]) => (
                <div key={label}><i style={{ height: `${height}%` }} /><span>{label}</span></div>
              ))}
            </div>
            <div className="qa-list">
              {meta.qa.map(([question, when]) => (
                <div key={question}><b>{question}</b><span>{when}</span></div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="roster">
              {meta.roster.map(([name, sub, width, status, tone]) => (
                <div className="roster__row" key={name}>
                  <span className="avatar">{name.slice(0, 1)}</span>
                  <div><b>{name}</b><small>{sub}</small></div>
                  <div className="roster__bar"><i style={{ width }} /></div>
                  <span className={`status${tone ? ` status--${tone}` : ''}`}>{status}</span>
                </div>
              ))}
            </div>
            <div className="flow">
              {meta.flow.map((step, i) => (
                <React.Fragment key={step}>
                  <b>{step}</b>
                  {i < meta.flow.length - 1 && <i />}
                </React.Fragment>
              ))}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

export default function Home({ mode }) {
  const currentMode = mode === 'school' || mode === 'family'
    ? mode
    : (auth.mode === 'school' ? 'school' : 'family');
  const current = MODE_META[currentMode];
  const session = currentSession(currentMode);
  const toast = useToast();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeSection, setActiveSection] = useState('');
  const [showBackTop, setShowBackTop] = useState(false);
  const [copyLabel, setCopyLabel] = useState('复制命令');
  const codeRef = useRef(null);
  const copyTimer = useRef(null);

  useEffect(() => {
    const update = () => {
      const line = window.innerHeight * 0.35;
      let currentId = '';
      NAV_LINKS.forEach((link) => {
        const section = document.getElementById(link.id);
        if (!section) return;
        if (section.getBoundingClientRect().top <= line) currentId = link.id;
      });
      setActiveSection(currentId);
    };
    const sections = NAV_LINKS
      .map((link) => document.getElementById(link.id))
      .filter(Boolean);
    const observer = 'IntersectionObserver' in window
      ? new IntersectionObserver(update, { rootMargin: '-15% 0px -55% 0px', threshold: [0, 1] })
      : null;
    sections.forEach((section) => observer && observer.observe(section));
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  useEffect(() => {
    const onScroll = () => setShowBackTop(window.scrollY > 600);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth > 900) setMobileOpen(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMobileOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const copyCommand = async () => {
    const codeEl = codeRef.current;
    if (!codeEl) return;
    const text = codeEl.textContent.trim();
    try {
      const range = document.createRange();
      range.selectNodeContents(codeEl);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (err) {
      // 选择失败时仍保留手动复制入口
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopyLabel('已复制');
      toast('部署命令已复制');
    } catch (err) {
      setCopyLabel('已选中');
      toast('命令已选中，请按 Ctrl / ⌘ + C 复制');
    }
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyLabel('复制命令'), 2400);
  };

  return (
    <div className="folio-home">
      <a className="skip" href="#main">跳到正文</a>
      <div className="folio">
        <header className="runhead">
          <div className="runhead__inner">
            <Link className="brand" to="/" aria-label="易生花首页"><FolioBrand /></Link>
            <nav className="runhead__nav" aria-label="首页导航">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.id}
                  href={`#${link.id}`}
                  aria-current={activeSection === link.id ? 'true' : undefined}
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="runhead__side">
              <span className="folio-mode-chip" title={`当前是${current.label}`}>{current.label}</span>
              <ThemeToggle />
              <RoleMenu current={current} session={session} />
              <button
                className="menu-btn"
                type="button"
                aria-expanded={mobileOpen}
                aria-controls="mobile-nav"
                aria-label={mobileOpen ? '关闭导航菜单' : '打开导航菜单'}
                onClick={() => setMobileOpen((v) => !v)}
              >
                {mobileOpen ? <IconClose size={20} /> : <MenuIcon />}
              </button>
            </div>
          </div>
          <nav
            className={`mobile-nav${mobileOpen ? ' is-open' : ''}`}
            id="mobile-nav"
            aria-label="移动端导航"
            hidden={!mobileOpen}
          >
            {NAV_LINKS.map((link) => (
              <a key={link.id} href={`#${link.id}`} onClick={() => setMobileOpen(false)}>{link.label}</a>
            ))}
            <Link to="/parent/login" onClick={() => setMobileOpen(false)}>登录</Link>
            <a className="btn btn--primary" href="#deploy" onClick={() => setMobileOpen(false)}>开始部署</a>
          </nav>
        </header>

        <main id="main">
          <section className="cover" id="top">
            <div className="cover__grid">
              <div className="cover__copy">
                <p className="cover__kicker">装在自己电脑上的 AI 家教 · 家庭和学校都能用</p>
                <div className="cover__title">
                  <h1>把整座书院，<br /><span className="line2">安放在自己手里。</span></h1>
                  <span className="seal" aria-hidden="true">生花</span>
                </div>
                <p className="cover__lede">课本、作业、阅读、影音和 AI 老师，都在一台电脑上。孩子用浏览器就能学；家长和老师能看到他学到哪、哪里卡住。学习记录一直留在自己的电脑里。</p>
                <div className="cover__actions">
                  <a className="btn btn--primary" href="#deploy">
                    开始部署 <span className="btn__arrow" aria-hidden="true"><IconArrowRight size={16} /></span>
                  </a>
                  <a className="text-link" href="#textbook">翻阅功能 <IconArrowRight size={14} /></a>
                </div>
                <p className="cover__fine">不用装 App <span aria-hidden="true">/</span> Windows / macOS / Linux <span aria-hidden="true">/</span> 浏览器打开就能用</p>
                <ul className="cover__facts">
                  <li><b>AGPL-3.0</b> 开源</li>
                  <li><b>SQLite</b> 记录只用一个文件</li>
                  <li><b>1 台电脑</b> 全部装下</li>
                </ul>
              </div>

            </div>

            <div className="preview-console">
              <div className="preview-console__head">
                <div className="preview-console__intro">
                  <span className="preview-console__kicker">家庭模式 · 管理员</span>
                  <b>一家人读到同一页。</b>
                </div>
              </div>

              <figure className="plate plate--hero cover__plate">
                <div className="plate__mat plate__mat--preview">
                  <iframe
                    className="preview-frame"
                    src="/preview/family-coread"
                    title="家庭共读页面"
                    loading="eager"
                  />
                </div>
                <figcaption className="plate__caption">
                  <span className="fig-no">图一</span>
                  <span>家庭共读：正在共读的频道、历史记录和共读笔记，都在这里。</span>
                </figcaption>
              </figure>
            </div>
          </section>

          <section className="chapter" id="textbook">
            <div className="chapter__margin">
              <span className="chapter__no">卷一</span>
              <span className="chapter__label">跟课本走</span>
              <p className="chapter__note">先定位，再讲。</p>
            </div>
            <div className="chapter__body">
              <header className="chapter__head">
                <h2>AI 先翻到第 78 页，<br />再开口。</h2>
                <p>别的 AI 不知道孩子今天学到哪一课。易生花先翻到教材的那一页，再讲；答案会标出页码，找不到依据就直接说找不到。</p>
              </header>
              <div className="spread">
                <OpenBook />
                <Toc items={TOC_TEXTBOOK} />
              </div>
            </div>
          </section>

          <section className="chapter" id="homework">
            <div className="chapter__margin">
              <span className="chapter__no">卷二</span>
              <span className="chapter__label">作业与 AI 老师</span>
              <p className="chapter__note">先批改，再辅导。</p>
            </div>
            <div className="chapter__body">
              <header className="chapter__head">
                <h2>作业不是丢给 AI<br />就完事。</h2>
                <p>拍照或上传 PDF，AI 先把题目一道一道认出来。家长批改、打分、写评语；孩子再打开 AI，按题问。AI 的分析只给家长看，孩子看到的是家长写的话。</p>
              </header>
              <div className="spread spread--reverse">
                <Toc items={TOC_HOMEWORK} />
                <HomeworkPlate />
              </div>
              <div className="cards">
                {CARDS.map((card) => (
                  <article className="index-card" key={card.tab}>
                    <span className="index-card__tab">{card.tab}</span>
                    <h3>{card.title}</h3>
                    <p>{card.desc}</p>
                    <div className="card-rows">
                      {card.rows.map(([label, value]) => (
                        <div key={label}><span>{label}</span><b>{value}</b></div>
                      ))}
                    </div>
                    <div className="card-tags">
                      {card.tags.map((tag) => <span key={tag}>{tag}</span>)}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>

          <section className="chapter" id="modes">
            <div className="chapter__margin">
              <span className="chapter__no">卷三</span>
              <span className="chapter__label">两种用法</span>
              <p className="chapter__note">一套系统，两用。</p>
            </div>
            <div className="chapter__body">
              <header className="chapter__head">
                <h2>一张书桌，<br />也是一间学校。</h2>
                <p>家里用，管自己的孩子；学校用，管学校、学期、班级、评语和教研。两边的数据分开存，切换不会删掉任何一边。</p>
              </header>
              <div className="volumes">
                <Volume modeKey="family" meta={MODE_META.family} />
                <Volume modeKey="school" meta={MODE_META.school} />
              </div>
            </div>
          </section>

          <section className="chapter chapter--night" id="deploy">
            <div className="chapter__margin">
              <span className="chapter__no">卷四</span>
              <span className="chapter__label">装在自己电脑上</span>
              <p className="chapter__note">备份，就是把数据文件夹复制走。</p>
            </div>
            <div className="chapter__body">
              <header className="chapter__head">
                <h2>学习记录，<br />留在自己的电脑上。</h2>
                <p>
                  教材、作业、问答和报告，都在 data 文件夹里。<br />
                  问答和成绩记录，存在一个 SQLite 文件里。<br />
                  只有用 AI 时，才会连到你选好的 AI 服务。
                </p>
              </header>
              <div className="deploy-grid">
                <div className="deploy-copy">
                  <p>
                    整站装在一个 Docker 容器里，一条命令就能启动。<br />
                    备份时，先停一下服务，把 data 文件夹复制走。<br />
                    换电脑时，再把它放回原位，就能接着用。
                  </p>
                  <div className="deploy-actions">
                    <a className="btn btn--paper" href={DEPLOY_URL} target="_blank" rel="noopener noreferrer">
                      在 GitHub 查看 <IconArrowUpRight size={16} />
                    </a>
                    <a className="btn btn--nightline" href={DEPLOY_README} target="_blank" rel="noopener noreferrer">使用说明</a>
                  </div>
                  <ul className="deploy-facts">
                    <li><IconLock size={13} />记录存在自己电脑上</li>
                    <li><IconUsers size={13} />家庭和学校分开存</li>
                    <li><IconDatabase size={13} />备份前先停一下服务</li>
                    <li><IconMonitor size={13} />平板、电脑、手机都能用</li>
                  </ul>
                </div>

                <div className="deploy-card">
                  <div className="deploy-card__inner">
                    <div className="deploy-card__head">
                      <div><b>部署单 · 一台电脑</b><small>一台电脑，一个浏览器</small></div>
                      <span className="stamp stamp--tiny">本地保存</span>
                    </div>
                    <dl className="deploy-table">
                      <div><dt>运行</dt><dd>1 台电脑</dd></div>
                      <div><dt>容器</dt><dd>Docker</dd></div>
                      <div><dt>数据</dt><dd>data 文件夹</dd></div>
                      <div><dt>许可</dt><dd>AGPL-3.0</dd></div>
                    </dl>
                    <div className="command">
                      <div className="command__head">
                        <span>终端 · 第一次部署</span>
                        <button
                          className={`command__copy${copyLabel === '已复制' ? ' is-done' : ''}`}
                          type="button"
                          onClick={copyCommand}
                        >
                          <span aria-live="polite">{copyLabel}</span> <IconCopy size={12} />
                        </button>
                      </div>
                      <pre><code ref={codeRef}>
                        {DEPLOY_LINES.map(([type, text], i) => (
                          <React.Fragment key={`${i}-${type}`}>
                            {type === 'c' || type === 'p'
                              ? <span className={type}>{text}</span>
                              : text}
                            {i < DEPLOY_LINES.length - 1 ? '\n' : ''}
                          </React.Fragment>
                        ))}
                      </code></pre>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="afterword" aria-labelledby="afterword-title">
            <div className="afterword__mark"><BrandIcon size={48} title={null} /></div>
            <p className="afterword__kicker">卷尾 · 从今天的学习开始</p>
            <h2 id="afterword-title">一台电脑，一个浏览器，<br />就能开始。</h2>
            <p>不用装 App。平板、电脑、手机都能用。</p>
            <div className="afterword__actions">
              <a className="btn btn--primary" href="#deploy">
                开始部署 <span className="btn__arrow" aria-hidden="true"><IconArrowRight size={16} /></span>
              </a>
              <a className="btn btn--line" href={DEPLOY_URL} target="_blank" rel="noopener noreferrer">GitHub 源码</a>
            </div>
          </section>

          <footer className="colophon">
            <Link className="colophon__brand brand" to="/" aria-label="回到易生花首页">
              <FolioBrand size={30} />
            </Link>
            <p className="colophon__note">
              装在自己电脑上的 AI 家教，家庭和学校都能用。<br />
              一台电脑、一个浏览器，<br />
              课本、作业、阅读和 AI 老师，都在里面。
            </p>
            <div className="colophon__meta">
              <span>版本 0.1.0</span>
              <span>开源许可 AGPL-3.0</span>
              <span>作者 <a href="https://linxiaozhou.com" target="_blank" rel="noopener noreferrer">linxiaozhou.com</a></span>
              <span>仓库 <a href={DEPLOY_URL} target="_blank" rel="noopener noreferrer">GitHub</a></span>
            </div>
            <nav className="colophon__links" aria-label="页脚链接">
              <a href={DEPLOY_README} target="_blank" rel="noopener noreferrer">使用说明</a>
              <a href={DEPLOY_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
              <a href={DEPLOY_CHANGELOG} target="_blank" rel="noopener noreferrer">更新日志</a>
              <a href={DEPLOY_LICENSE} target="_blank" rel="noopener noreferrer">AGPL-3.0</a>
              <a href={DEPLOY_NOTICES} target="_blank" rel="noopener noreferrer">第三方许可</a>
              <a href={DEPLOY_SECURITY} target="_blank" rel="noopener noreferrer">安全说明</a>
              <a href={DEPLOY_CONTRIBUTING} target="_blank" rel="noopener noreferrer">参与贡献</a>
              <a href="#top">回到顶部</a>
            </nav>
            <p className="colophon__fine">
              © 2026 易生花 EasyTutor · 用心做好产品<br />
              页面里的学习数据只是示例。<br />
              功能和部署方式，以实际版本为准。
            </p>
          </footer>
        </main>
      </div>
      <button
        type="button"
        className={`folio-backtop${showBackTop ? ' is-visible' : ''}`}
        aria-label="回到顶部"
        title="回到顶部"
        onClick={() => {
          setShowBackTop(false);
          const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
        }}
      >
        <IconArrowUp size={18} />
      </button>
    </div>
  );
}
