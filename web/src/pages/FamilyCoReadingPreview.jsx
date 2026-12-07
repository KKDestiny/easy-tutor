import React, { useEffect, useState } from 'react';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import { LearnerAvatar, Modal, ThemeToggle } from '../components.jsx';
import { IconChevronRight, IconHome } from '../icons.jsx';
import { MODES } from './Parent.jsx';
import CoReading from './CoReading.jsx';
import './family-co-reading-preview.css';

const FAMILY = MODES.family;

const CHILDREN = [
  { id: 'preview-child-1', name: '小满', initial: '满', grade: '一年级', term: '上', avatar: '', disabled: false },
  { id: 'preview-child-2', name: '小禾', initial: '禾', grade: '中班', term: '上', avatar: '', disabled: false },
  { id: 'preview-child-3', name: '小舟', initial: '舟', grade: '三年级', term: '下', avatar: '', disabled: false },
];

const PARENTS = [
  { id: 'preview-parent-1', name: '妈妈', initial: '妈', avatar: '', adminUserId: 'preview-admin' },
  { id: 'preview-parent-2', name: '爸爸', initial: '爸', avatar: '', adminUserId: 'preview-admin' },
  { id: 'preview-parent-3', name: '奶奶', initial: '奶', avatar: '', adminUserId: 'preview-admin' },
];

const ACTIVE_BOOKS = [
  ['周末共读', '小王子'],
  ['睡前十分钟', '夏洛的网'],
  ['亲子精读', '木偶奇遇记'],
  ['朗读接力', '绿野仙踪'],
  ['一章一聊', '海底两万里'],
  ['晚安故事', '安徒生童话'],
  ['春日读书会', '稻草人'],
  ['古文启蒙', '中国古代寓言'],
  ['寓言小剧场', '伊索寓言'],
  ['亲子对读', '克雷洛夫寓言'],
  ['周末故事会', '拉·封丹寓言'],
  ['童话慢读', '格林童话'],
  ['奇境漫游', '爱丽丝漫游奇境'],
  ['河岸故事', '柳林风声'],
  ['宝葫芦计划', '宝葫芦的秘密'],
  ['城南共读', '城南旧事'],
  ['河灯慢读', '呼兰河传'],
  ['晚安小巴掌', '小巴掌童话'],
  ['昆虫观察共读', '昆虫记'],
  ['西游记取经路', '西游记'],
];

const HISTORY_BOOKS = [
  ['小鹿斑比共读', '小鹿斑比'],
  ['洋葱头历险记共读', '洋葱头历险记'],
  ['长袜子皮皮共读', '长袜子皮皮'],
  ['蟋蟀的歌声', '时代广场的蟋蟀'],
  ['吹小号的天鹅共读', '吹小号的天鹅'],
  ['精灵鼠小弟共读', '精灵鼠小弟'],
  ['玛蒂尔达共读', '玛蒂尔达'],
  ['巧克力工厂奇遇', '查理和巧克力工厂'],
  ['魔法师的帽子共读', '魔法师的帽子'],
  ['银河铁道之夜共读', '银河铁道之夜'],
];

const PARENT_LABELS = ['妈妈', '妈妈 · 爸爸', '爸爸', '奶奶'];

const ACTIVE_ROOMS = ACTIVE_BOOKS.map(([title, book], index) => {
  const child = CHILDREN[index % CHILDREN.length];
  const upcoming = index < 2;
  return {
    id: `preview-active-${index + 1}`,
    title,
    bookTitle: book,
    bookTitles: book,
    bookCount: 1,
    learnerName: child.name,
    learnerNames: child.name,
    learnerInitial: child.initial,
    learnerAvatar: '',
    parentNames: PARENT_LABELS[index % PARENT_LABELS.length],
    noteCount: 3 + ((index * 5) % 31),
    status: 'active',
    dateStatus: upcoming ? 'upcoming' : 'active',
    startDate: upcoming ? `2026-12-${String(9 + index * 2).padStart(2, '0')}` : '2026-12-01',
    endDate: '2026-12-31',
    daysUntilStart: upcoming ? index * 2 + 2 : undefined,
    daysLeft: upcoming ? undefined : 22 - index,
  };
});

const ARCHIVED_ROOMS = HISTORY_BOOKS.map(([title, book], index) => {
  const child = CHILDREN[index % CHILDREN.length];
  return {
    id: `preview-history-${index + 1}`,
    title,
    bookTitle: book,
    bookTitles: book,
    bookCount: 1,
    learnerName: child.name,
    learnerNames: child.name,
    learnerInitial: child.initial,
    learnerAvatar: '',
    parentNames: PARENT_LABELS[index % PARENT_LABELS.length],
    noteCount: 12 + index * 4,
    status: 'archived',
    dateStatus: 'ended',
    startDate: '2026-09-01',
    endDate: '2026-09-30',
  };
});

const PREVIEW_DATA = {
  profiles: PARENTS,
  rooms: [...ACTIVE_ROOMS, ...ARCHIVED_ROOMS],
};

function useParentTheme() {
  useEffect(() => {
    const parentRoot = window.parent && window.parent !== window
      ? window.parent.document.documentElement
      : null;
    if (!parentRoot) return undefined;
    const apply = () => {
      const theme = parentRoot.getAttribute('data-theme');
      if (theme) document.documentElement.setAttribute('data-theme', theme);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(parentRoot, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
}

function usePreviewPageSize() {
  const read = () => {
    if (typeof window === 'undefined') return 6;
    if (window.innerWidth <= 760) return 3;
    if (window.innerWidth <= 980) return 4;
    return 6;
  };
  const [size, setSize] = useState(read);
  useEffect(() => {
    const onResize = () => setSize(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

const ROOM_NOTES = [
  {
    id: 'note-1',
    author: '妈妈',
    initial: '妈',
    quote: '愿意，就是我明明可以不做，还是想和你一起。',
    body: '这句话值得抄进读书笔记。孩子读到这儿的时候，自己停了一下。',
  },
  {
    id: 'note-2',
    author: '爸爸',
    initial: '爸',
    quote: '孩子把手指停在“愿意”两个字上。',
    body: '停下来的时候，正好是可以聊的地方。先不急着往下翻。',
  },
  {
    id: 'note-3',
    author: '小满',
    initial: '满',
    quote: '我想知道小王子后来有没有回去看那朵花。',
    body: '明天接着读。这个地方我也想做一条笔记。',
  },
];

function PreviewRoomSheet({ room, onClose }) {
  if (!room) return null;
  const status = room.dateStatus === 'upcoming'
    ? `${room.daysUntilStart || 0} 天后开始`
    : (room.dateStatus === 'ended' ? '已结束' : '共读中');
  return (
    <Modal
      title={room.title}
      onClose={onClose}
      wide
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
        </div>
      )}
    >
      <div className="preview-room">
        <div className="preview-room__meta">
          <span className="pill pen">{status}</span>
          <span>《{room.bookTitles || room.bookTitle}》</span>
          <span>{room.learnerNames || room.learnerName} · 家长 {room.parentNames}</span>
        </div>
        <div className="preview-room__grid">
          <section className="preview-room__read">
            <span className="preview-room__label">共读正文 · 试读</span>
            <h3>第一章 · 夜里的灯</h3>
            <p>
              夜色从窗缝里漫进来，桌上的小灯只照亮半页书。孩子把手指停在“愿意”两个字上，
              问：“愿意是什么意思？”
            </p>
            <p>
              妈妈没有急着解释，只让他把这一句再读一遍。读到最后，孩子忽然说：
              “愿意，就是我明明可以不做，还是想和你一起。”
            </p>
            <blockquote>
              窗外的风停了一会儿。两个人都没有接着往下翻。
            </blockquote>
            <p className="preview-room__hint">以上为预览用示例文字，真实频道会显示所选书籍的章节。</p>
          </section>
          <aside className="preview-room__notes">
            <span className="preview-room__label">共读笔记 · {ROOM_NOTES.length} 条</span>
            {ROOM_NOTES.map((note) => (
              <article className="preview-note" key={note.id}>
                <div className="preview-note__head">
                  <LearnerAvatar learner={{ name: note.author, initial: note.initial }} className="xs" />
                  <b>{note.author}</b>
                  <span>第 1 章</span>
                </div>
                <p className="preview-note__quote">“{note.quote}”</p>
                <p className="preview-note__body">{note.body}</p>
              </article>
            ))}
          </aside>
        </div>
      </div>
    </Modal>
  );
}

function renderNavItem(section) {
  const Icon = section.icon;
  const active = section.key === 'coread';
  return (
    <button
      key={section.key}
      type="button"
      className={active ? 'on' : ''}
      aria-current={active ? 'page' : undefined}
      title={section.label}
    >
      <Icon size={17} />
      <span>{section.label}</span>
    </button>
  );
}

export default function FamilyCoReadingPreview() {
  useParentTheme();
  const previewPageSize = usePreviewPageSize();
  const [openRoom, setOpenRoom] = useState(null);

  return (
    <div className="preview-page">
      <div className="admin" data-mode="family" data-section="coread">
        <aside className="pside">
          <div className="side-brand">
            <BrandLockup size={34} sub={FAMILY.brandSub} />
            <a className="side-home" href="/" onClick={(event) => event.preventDefault()} title="返回易生花首页" aria-label="返回首页">
              <IconHome size={15} />
              <span>首页</span>
            </a>
          </div>

          <nav className="side-nav" aria-label={`${FAMILY.modeLabel}导航`}>
            <div className="side-group side-group-top">
              {FAMILY.sections.filter((section) => !section.group).map(renderNavItem)}
            </div>
            {FAMILY.groups.map((group) => (
              <React.Fragment key={group}>
                <div className="side-group">
                  <span className="side-group-label">{group}</span>
                  {FAMILY.sections.filter((section) => section.group === group).map(renderNavItem)}
                </div>
                {group === 'AI教研' ? (
                  <div className="side-group">
                    <div className="side-group-head">
                      <span className="side-group-label">孩子</span>
                    </div>
                    <div className="side-children">
                      {CHILDREN.map((child) => (
                        <div className="side-child-entry" key={child.id}>
                          <button type="button" className="side-child-main" title={`${child.name} · ${child.grade}`}>
                            <LearnerAvatar learner={child} className="sm" />
                            <span className="side-child-copy">
                              <b>{child.name}</b>
                              <small>{child.grade} · {child.term}学期</small>
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </React.Fragment>
            ))}
          </nav>
        </aside>

        <div className="admin-main">
          <header className="admin-top">
            <div className="crumb">
              <span>{FAMILY.modeLabel}</span>
              <IconChevronRight size={13} />
              <b>家庭共读</b>
            </div>
            <div className="spacer" />
            <span className="admin-user" title={FAMILY.identity}>
              <LearnerAvatar learner={{ name: '管理员', initial: '管' }} className="sm" />
              <span>管理员</span>
            </span>
            <ThemeToggle />
          </header>

          <main className="admin-content">
            <CoReading
              learners={CHILDREN}
              currentAdminId="preview-admin"
              previewData={PREVIEW_DATA}
              previewPageSize={previewPageSize}
              onPreviewRoom={setOpenRoom}
            />
          </main>
        </div>
      </div>
      {openRoom ? <PreviewRoomSheet room={openRoom} onClose={() => setOpenRoom(null)} /> : null}
    </div>
  );
}
