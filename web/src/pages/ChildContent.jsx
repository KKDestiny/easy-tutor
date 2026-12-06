import React, { useEffect, useState } from 'react';
import { api, auth } from '../api.js';
import { Loading, useToast } from '../components.jsx';
import { IconBookOpen, IconFlask, IconLibrary, IconMusic, IconTarget, IconVideo } from '../icons.jsx';

const fmtDuration = (seconds) => {
  const total = Math.round(Number(seconds) || 0);
  if (!total) return '';
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m} 分 ${s ? `${s} 秒` : ''}` : `${s} 秒`;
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

export default function ChildContent({ learner }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [coReads, setCoReads] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null);
    setCoReads([]);
    setError('');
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
  const lessonsTotal = data.textbooks.reduce((sum, t) => sum + t.totalLessons, 0);

  return (
    <>
      <div className="card" style={{ padding: '14px 18px', marginBottom: 14 }}>
        <b>正在进行</b>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: '.8rem', lineHeight: 1.8 }}>
          教材 {data.textbooks.length} 本（已完成 {lessonsDone}/{lessonsTotal} 课时）
          · 课外书 {data.books.length} 本（在读 {booksReading.length}）
          · 音乐 {data.media.music.length} 首 · 视频 {data.media.video.length} 个
          · 专项 {data.specials.length} 项（已完成 {specialsDone}）
          {coReads.length ? ` · 家庭共读 ${coReads.length} 本` : ''}
        </p>
      </div>

      <div style={{ display: 'grid', gap: 14 }}>
        <Section icon={IconBookOpen} title="在用教材" extra={`${data.textbooks.length} 本`}
          empty={data.textbooks.length ? null : '还没有导入与孩子年级匹配的教材。'}>
          {data.textbooks.map((t) => (
            <div className="row" key={t.id} style={{ paddingTop: 8, paddingBottom: 8 }}>
              <span className="grow">
                <b>{t.subject}</b> · {t.title}
                <br />
                <span className="muted">{t.edition} · {t.grade}{t.term}学期</span>
              </span>
              <span className="pill">{t.doneLessons}/{t.totalLessons} 课时</span>
            </div>
          ))}
        </Section>

        <Section icon={IconLibrary} title="可阅读的课外书" extra={`${data.books.length} 本`}
          empty={data.books.length ? null : '孩子的学段还没有可读书目。'}>
          {data.books.map((b) => (
            <div className="row" key={b.id} style={{ paddingTop: 8, paddingBottom: 8 }}>
              <span className="grow">
                <b>{b.title}</b>
                {b.author ? <span className="muted"> · {b.author}</span> : null}
                <br />
                <span className="muted">
                  {b.band}
                  {b.progressChapter > 0 ? ` · 已读第 ${b.progressChapter}/${b.totalChapters} 章` : ''}
                </span>
              </span>
              {b.progressChapter > 0 ? <span className="pill pen">在读</span> : <span className="pill ok">可读</span>}
            </div>
          ))}
        </Section>

        <Section icon={IconMusic} title="可收听的音乐" extra={`${data.media.music.length} 首`}
          empty={data.media.music.length ? null : '还没有授权给孩子可听的音乐。'}>
          {data.media.music.map((m) => (
            <div className="row" key={m.id} style={{ paddingTop: 8, paddingBottom: 8 }}>
              <span className="grow"><b>{m.title}</b>{m.group ? <span className="muted"> · {m.group}</span> : null}</span>
              {fmtDuration(m.duration) ? <span className="pill">{fmtDuration(m.duration)}</span> : null}
            </div>
          ))}
        </Section>

        <Section icon={IconVideo} title="可观看的视频" extra={`${data.media.video.length} 个`}
          empty={data.media.video.length ? null : '还没有授权给孩子可看的视频。'}>
          {data.media.video.map((m) => (
            <div className="row" key={m.id} style={{ paddingTop: 8, paddingBottom: 8 }}>
              <span className="grow"><b>{m.title}</b>{m.group ? <span className="muted"> · {m.group}</span> : null}</span>
              {fmtDuration(m.duration) ? <span className="pill">{fmtDuration(m.duration)}</span> : null}
            </div>
          ))}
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
            {['分数条', '数轴', '长方形面积', '钟面', '天平方程', '坐标'].map((tool) => (
              <span className="pill" key={tool}>{tool}</span>
            ))}
          </div>
          <p className="hint" style={{ margin: '8px 0 0' }}>
            把分数、数轴、面积、钟面、等式和坐标直接画出来，规则确定、可回放；在管理后台「实验室」里使用。
          </p>
        </Section>
      </div>
    </>
  );
}
