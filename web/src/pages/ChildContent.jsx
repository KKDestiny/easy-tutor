import React, { useEffect, useMemo, useState } from 'react';
import { api, auth } from '../api.js';
import { Loading } from '../components.jsx';
import { GRADES } from '../subjects.js';
import { useUiState } from '../uiState.js';
import {
  IconBookOpen, IconChevronDown, IconChevronRight, IconFlask, IconFolder, IconGrid, IconLibrary,
  IconList, IconMusic, IconTarget, IconVideo,
} from '../icons.jsx';

const GRADE_ORDER = GRADES.map((g) => g.key);
const BAND_TINT = {
  学龄前: '#fdf3dd', '1-2 年级': '#e4f2e4', '3-4 年级': '#e3edfa', '5-6 年级': '#f7e9e3',
  初中: '#efe7f8', 高中: '#e2f1f2',
};

const fmtDuration = (seconds) => {
  const total = Math.round(Number(seconds) || 0);
  if (!total) return '';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m} 分${s ? ` ${s} 秒` : ''}` : `${s} 秒`;
};

function Section({ icon: Icon, title, extra, children, empty }) {
  return (
    <section className="card" style={{ padding: '16px 18px' }}>
      <div className="card-head">
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 7, margin: 0 }}>
          {Icon ? <Icon size={17} /> : null}{title}
        </h3>
        {extra ? <span className="muted">{extra}</span> : null}
      </div>
      {children}
      {empty ? <p className="muted" style={{ margin: 0 }}>{empty}</p> : null}
    </section>
  );
}

function ViewToggle({ value, onChange, label }) {
  const set = (next) => onChange(next === value ? value : next);
  return (
    <span className="cc-viewtoggle" role="group" aria-label={`${label}视图切换`}>
      <button type="button" className={value === 'grid' ? 'on' : ''} aria-pressed={value === 'grid'}
        title="图标视图" onClick={() => set('grid')}><IconGrid size={13} />图标</button>
      <button type="button" className={value === 'list' ? 'on' : ''} aria-pressed={value === 'list'}
        title="列表视图" onClick={() => set('list')}><IconList size={13} />列表</button>
    </span>
  );
}

/** 文件夹 + 内容的通用浏览器：面包屑、文件夹在前，支持图标 / 列表两种视图。 */
function LibraryBrowser({ id, groups, items, emptyText, renderCard, renderRow, view, onViewChange }) {
  const [cwd, setCwd] = useUiState(`content:${id}:cwd`, '');
  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  // 只显示（直接或经子级）含有内容的文件夹
  const hasContent = useMemo(() => {
    const byParent = new Map();
    for (const g of groups) {
      const key = g.parentId || '';
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key).push(g);
    }
    const itemFolders = new Set(items.map((item) => item.groupId).filter(Boolean));
    const ok = new Set();
    const walk = (groupId) => {
      if (ok.has(groupId)) return;
      ok.add(groupId);
      for (const child of byParent.get(groupId) || []) walk(child.id);
    };
    for (const folder of itemFolders) walk(folder);
    return ok;
  }, [groups, items]);

  const crumbs = useMemo(() => {
    const chain = [];
    let cur = cwd;
    while (cur) {
      const g = groupMap.get(cur);
      if (!g) break;
      chain.unshift(g);
      cur = g.parentId || '';
    }
    return chain;
  }, [cwd, groupMap]);

  const folders = (groups.filter((g) => (g.parentId || '') === cwd && hasContent.has(g.id)));
  const folderItemTotal = (groupId) => {
    let total = 0;
    const walk = (gid) => {
      for (const item of items) if (item.groupId === gid) total += 1;
      for (const child of groups.filter((g) => (g.parentId || '') === gid)) walk(child.id);
    };
    walk(groupId);
    return total;
  };
  const folderName = (groupId) => groupMap.get(groupId)?.name || '';
  const folderItems = items.filter((item) => (item.groupId || '') === cwd);

  return (
    <>
      <div className="cc-crumbs">
        <button type="button" className={cwd === '' ? 'on' : ''} onClick={() => setCwd('')}>全部</button>
        {crumbs.map((g, i) => (
          <React.Fragment key={g.id}>
            <span className="muted">/</span>
            <button type="button" className={i === crumbs.length - 1 ? 'on' : ''}
              onClick={() => setCwd(g.id)}>{g.name}</button>
          </React.Fragment>
        ))}
        <span style={{ flex: 1 }} />
        <ViewToggle value={view} onChange={onViewChange} label={id} />
      </div>

      {!folders.length && !folderItems.length ? <p className="muted" style={{ margin: 0 }}>{emptyText}</p> : null}

      {folders.length ? (
        <div className={view === 'grid' ? 'cc-grid' : 'cc-list'} style={{ marginBottom: view === 'grid' ? 10 : 0 }}>
          {folders.map((g) => (
            view === 'grid' ? (
              <button type="button" className="cc-folder-card" key={`f-${g.id}`} onClick={() => setCwd(g.id)}>
                <span className="cc-folder-ic"><IconFolder size={20} /></span>
                <b>{g.name}</b>
                <span className="muted">{folderItemTotal(g.id)} 项</span>
              </button>
            ) : (
              <button type="button" className="cc-row" key={`f-${g.id}`} onClick={() => setCwd(g.id)}>
                <IconFolder size={16} />
                <b>{g.name}</b>
                <span className="muted" style={{ marginLeft: 'auto' }}>{folderItemTotal(g.id)} 项</span>
              </button>
            )
          ))}
        </div>
      ) : null}

      {folderItems.length ? (
        <div className={view === 'grid' ? 'cc-grid' : 'cc-list'}>
          {folderItems.map((item) => (
            view === 'grid' ? renderCard(item) : renderRow(item)
          ))}
        </div>
      ) : null}
    </>
  );
}

export default function ChildContent({ learner, onOpenCoread = null }) {
  const [data, setData] = useState(null);
  const [coReads, setCoReads] = useState([]);
  const [error, setError] = useState('');
  const [openGrades, setOpenGrades] = useState(null);
  const [booksView, setBooksView] = useUiState('content:books:view', 'grid');
  const [musicView, setMusicView] = useUiState('content:music:view', 'grid');
  const [videoView, setVideoView] = useUiState('content:video:view', 'grid');

  useEffect(() => {
    let alive = true;
    setData(null);
    setCoReads([]);
    setError('');
    setOpenGrades(null);
    Promise.all([
      api.childContentOverview(learner.id),
      fetch(`/api/co-reads?learnerId=${encodeURIComponent(learner.id)}`, {
        headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {},
      }).then((res) => res.json()).catch(() => ({ items: [] })),
    ]).then(([out, coReadOut]) => {
      if (!alive) return;
      setData(out);
      setCoReads(Array.isArray(coReadOut?.items) ? coReadOut.items : []);
    }).catch((e) => { if (alive) setError(e.message || '读取失败'); });
    return () => { alive = false; };
  }, [learner.id]);

  if (error) {
    return (
      <div className="card empty-state">
        <span className="empty-icon"><IconLibrary size={22} /></span>
        <b>可学内容读取失败</b>
        <p className="muted">{error}</p>
      </div>
    );
  }
  if (!data) return <Loading text="正在整理孩子的可学内容…" />;

  const booksReading = data.books.filter((b) => b.progressChapter > 0);
  const specialsDone = data.specials.filter((m) => m.done).length;
  const lessonsDone = data.textbooks.reduce((sum, t) => sum + t.doneLessons, 0);

  // 教材按年级分组（顺序按学段）；默认展开当前年级和有学习记录的年级
  const gradeBuckets = GRADE_ORDER.map((grade) => ({
    grade,
    books: data.textbooks.filter((t) => t.grade === grade),
  })).filter((bucket) => bucket.books.length);
  const openSet = openGrades || new Set(
    gradeBuckets
      .filter((bucket) => bucket.grade === learner.grade || bucket.books.some((t) => t.doneLessons > 0))
      .map((bucket) => bucket.grade),
  );
  function toggleGrade(grade) {
    setOpenGrades((cur) => {
      const base = cur || new Set(openSet);
      const next = new Set(base);
      if (next.has(grade)) next.delete(grade);
      else next.add(grade);
      return next;
    });
  }

  return (
    <>
      <div className="card" style={{ padding: '14px 18px', marginBottom: 14 }}>
        <b>正在进行</b>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: '.8rem', lineHeight: 1.8 }}>
          教材 {data.textbooks.length} 本（已完成 {lessonsDone} 课时）
          · 课外书 {data.books.length} 本（在读 {booksReading.length}）
          · 音乐 {data.media.music.length} 首 · 视频 {data.media.video.length} 个
          · 专项 {data.specials.length} 项（已完成 {specialsDone}）
          {coReads.length ? ` · 家庭共读 ${coReads.length} 本` : ''}
        </p>
      </div>

      <div style={{ display: 'grid', gap: 14 }}>
        <Section icon={IconBookOpen} title="在用教材" extra={`${data.textbooks.length} 本`}
          empty={data.textbooks.length ? null : '还没有导入教材。'}>
          {gradeBuckets.map((bucket) => {
            const expanded = openSet.has(bucket.grade);
            return (
              <div key={bucket.grade} style={{ marginBottom: 4 }}>
                <button type="button" className="cc-grade-head" onClick={() => toggleGrade(bucket.grade)}
                  aria-expanded={expanded}>
                  {expanded ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                  <b>{bucket.grade}</b>
                  <span className="muted">{bucket.books.length} 本教材</span>
                  {bucket.grade === learner.grade ? <span className="pill pen">当前年级</span> : null}
                </button>
                {expanded ? (
                  <div className="cc-grid" style={{ padding: '8px 0 12px' }}>
                    {bucket.books.map((t) => (
                      <a className="cc-textbook-card" key={t.id} href={`/textbook/${t.id}`} target="_blank"
                        rel="noopener noreferrer" title={`在新标签页查看《${t.title}》`}>
                        <b>{t.subject}</b>
                        <span className="muted">{t.term === '全' ? '全一册' : `${t.term}学期`} · {t.edition}</span>
                        <span className="cc-progress">{t.doneLessons}/{t.totalLessons} 课时</span>
                      </a>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </Section>

        <Section icon={IconLibrary} title="可阅读的课外书" extra={`${data.books.length} 本`}
          empty={data.books.length ? null : '孩子的学段还没有可读书目。'}>
          <LibraryBrowser
            id="books"
            groups={data.readingGroups}
            items={data.books}
            emptyText="这个文件夹里还没有课外书。"
            view={booksView}
            onViewChange={setBooksView}
            renderCard={(b) => (
              <a className="cc-book-card" key={b.id} href={`/read-book/${b.id}`} target="_blank"
                rel="noopener noreferrer" title={`在新标签页打开《${b.title}》`}>
                <span className="cc-book-band" style={{ background: BAND_TINT[b.band] || '#eef2f5' }}>
                  <IconBookOpen size={18} />
                </span>
                <b>{b.title}</b>
                {b.author ? <span className="muted">{b.author}</span> : null}
                <span className="muted">
                  {b.band}{b.progressChapter > 0 ? ` · 已读第 ${b.progressChapter}/${b.totalChapters} 章` : ''}
                </span>
                {b.progressChapter > 0 ? <span className="pill pen">在读</span> : <span className="pill ok">可读</span>}
              </a>
            )}
            renderRow={(b) => (
              <a className="cc-row" key={b.id} href={`/read-book/${b.id}`} target="_blank"
                rel="noopener noreferrer" title={`在新标签页打开《${b.title}》`}>
                <span className="grow">
                  <b>{b.title}</b>
                  {b.author ? <span className="muted"> · {b.author}</span> : null}
                  <br />
                  <span className="muted">
                    {b.band}{b.progressChapter > 0 ? ` · 已读第 ${b.progressChapter}/${b.totalChapters} 章` : ''}
                  </span>
                </span>
                {b.progressChapter > 0 ? <span className="pill pen">在读</span> : <span className="pill ok">可读</span>}
              </a>
            )}
          />
        </Section>

        <Section icon={IconMusic} title="可收听的音乐" extra={`${data.media.music.length} 首`}
          empty={data.media.music.length ? null : '还没有授权给孩子可听的音乐。'}>
          <LibraryBrowser
            id="music"
            groups={data.mediaGroups.filter((g) => g.kind === 'music')}
            items={data.media.music}
            emptyText="这个文件夹里还没有音乐。"
            view={musicView}
            onViewChange={setMusicView}
            renderCard={(m) => (
              <a className="cc-media-card" key={m.id} href={`/watch/${m.id}`} target="_blank"
                rel="noopener noreferrer" title={`在新标签页播放《${m.title}》`}>
                <span className="cc-media-ic music"><IconMusic size={22} /></span>
                <b>{m.title}</b>
                {fmtDuration(m.duration) ? <span className="muted">{fmtDuration(m.duration)}</span> : null}
              </a>
            )}
            renderRow={(m) => (
              <a className="cc-row" key={m.id} href={`/watch/${m.id}`} target="_blank"
                rel="noopener noreferrer" title={`在新标签页播放《${m.title}》`}>
                <span className="grow"><b>{m.title}</b></span>
                {fmtDuration(m.duration) ? <span className="pill">{fmtDuration(m.duration)}</span> : null}
              </a>
            )}
          />
        </Section>

        <Section icon={IconVideo} title="可观看的视频" extra={`${data.media.video.length} 个`}
          empty={data.media.video.length ? null : '还没有授权给孩子可看的视频。'}>
          <LibraryBrowser
            id="video"
            groups={data.mediaGroups.filter((g) => g.kind === 'video')}
            items={data.media.video}
            emptyText="这个文件夹里还没有视频。"
            view={videoView}
            onViewChange={setVideoView}
            renderCard={(m) => (
              <a className="cc-media-card" key={m.id} href={`/watch/${m.id}`} target="_blank"
                rel="noopener noreferrer" title={`在新标签页播放《${m.title}》`}>
                <span className="cc-media-ic video"><IconVideo size={22} /></span>
                <b>{m.title}</b>
                {fmtDuration(m.duration) ? <span className="muted">{fmtDuration(m.duration)}</span> : null}
              </a>
            )}
            renderRow={(m) => (
              <a className="cc-row" key={m.id} href={`/watch/${m.id}`} target="_blank"
                rel="noopener noreferrer" title={`在新标签页播放《${m.title}》`}>
                <span className="grow"><b>{m.title}</b></span>
                {fmtDuration(m.duration) ? <span className="pill">{fmtDuration(m.duration)}</span> : null}
              </a>
            )}
          />
        </Section>

        <Section icon={IconTarget} title="可使用的专项训练" extra={`已完成 ${specialsDone}/${data.specials.length}`}
          empty={data.specials.length ? null : '孩子当前学段还没有专项训练。'}>
          {data.specials.map((m) => (
            <div className="row" key={m.id} style={{ paddingTop: 8, paddingBottom: 8 }}>
              <span className="grow"><b>{m.title}</b><br /><span className="muted">{m.category}{m.level ? ` · ${m.level}` : ''}</span></span>
              {m.done ? <span className="pill ok">已完成</span> : <span className="pill">可使用</span>}
            </div>
          ))}
        </Section>

        <Section icon={IconBookOpen} title="正在家庭共读" extra={coReads.length ? `${coReads.length} 本` : null}
          empty={coReads.length ? null : '还没有进行中的家庭共读。'}>
          {coReads.map((room) => (
            <div className="row" key={room.id} style={{ paddingTop: 8, paddingBottom: 8 }}>
              <button type="button" className="btn ghost mini" title="打开家庭共读"
                onClick={() => onOpenCoread?.()}>查看</button>
              <span className="grow">
                <b>{room.bookTitle}</b>
                {room.bookAuthor ? <span className="muted"> · {room.bookAuthor}</span> : null}
                <br />
                <span className="muted">
                  {[room.parentNames, room.noteCount ? `${room.noteCount} 条共读笔记` : ''].filter(Boolean).join(' · ') || '一起读这本书'}
                </span>
              </span>
              <span className="pill pen">共读中</span>
            </div>
          ))}
        </Section>

        <Section icon={IconFlask} title="实验室功能" extra="可视化工具">
          <div className="pill-row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {['示意图', '流程图', '思维导图', '数据图表', '交互演示', '几何构造'].map((tool) => (
              <span className="pill" key={tool}>{tool}</span>
            ))}
          </div>
          <p className="hint" style={{ margin: '8px 0 0' }}>
            用大模型生成示意图、流程图、思维导图、数据图表、交互演示和几何构造；在管理后台「实验室」里使用。
          </p>
        </Section>
      </div>
    </>
  );
}
