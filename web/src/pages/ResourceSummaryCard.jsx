import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import {
  IconArrowRight, IconBookMarked, IconHomework, IconLibrary, IconMessages, IconMusic, IconNotebook,
  IconSparkles, IconTarget, IconTeacher, IconVideo,
} from '../icons.jsx';

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '0 KB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function fmtDuration(seconds) {
  const n = Number(seconds) || 0;
  if (!n) return '0 分钟';
  if (n < 3600) return `${Math.max(1, Math.round(n / 60))} 分钟`;
  const hours = Math.floor(n / 3600);
  const mins = Math.round((n % 3600) / 60);
  return `${hours} 小时${mins ? ` ${mins} 分` : ''}`;
}

/** 概览页的资源摘要：教材、课外书、音视频、专项、AI 应用、作业、AI 老师与教学记录。 */
export default function ResourceSummaryCard({ onOpen, showTeaching = true }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setError('');
    api.contentOverview()
      .then((out) => { if (alive) setData(out); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [tick]);

  const tiles = useMemo(() => {
    if (!data) return [];
    const t = data.textbooks || {};
    const r = data.reading || {};
    const music = data.media?.music || {};
    const video = data.media?.video || {};
    const s = data.specials || {};
    const a = data.apps || {};
    const p = data.prep || {};
    const q = data.qa || {};
    const hw = data.homework || {};
    const teachers = data.aiTeachers || {};
    const list = [
      { key: 'content', icon: IconBookMarked, label: '教材', value: `${t.books || 0} 本`, note: `${t.lessons || 0} 课时 · ${t.grades || 0} 个年级` },
      { key: 'readinglib', icon: IconLibrary, label: '课外书', value: `${r.books || 0} 本`, note: `${r.chapters || 0} 章 · ${r.ready || 0} 本可读` },
      { key: 'music', icon: IconMusic, label: '音乐', value: `${music.items || 0} 首`, note: `${music.groups || 0} 个文件夹 · ${fmtSize(music.size)}` },
      { key: 'video', icon: IconVideo, label: '视频', value: `${video.items || 0} 个`, note: `${video.groups || 0} 个文件夹 · ${fmtDuration(video.duration)}` },
      { key: 'specials', icon: IconTarget, label: '专项训练', value: `${s.modules || 0} 个`, note: `${s.categories || 0} 个类别` },
      { key: 'aiapps', icon: IconSparkles, label: 'AI 应用', value: `${a.total || 0} 个`, note: `${a.online || 0} 个已上线 · ${a.visible || 0} 个已开放` },
    ];
    if (showTeaching) {
      list.push(
        { key: 'homework', icon: IconHomework, label: '作业', value: `${hw.total || 0} 份`, note: `今日 ${hw.today || 0} 份 · 待批改 ${hw.open || 0} 份` },
        { key: 'aiteachers', icon: IconTeacher, label: 'AI 老师', value: `${teachers.total || 0} 位`, note: `${teachers.subjects || 0} 个学科 · ${teachers.stages || 0} 个学段 · ${teachers.enabled || 0} 位启用` },
        { key: 'prep', icon: IconNotebook, label: '辅导方案', value: `${p.cards || 0} 张`, note: `已核对 ${p.verified || 0} · 待核对 ${p.drafts || 0}` },
        { key: 'qa', icon: IconMessages, label: '问答记录', value: `${q.total || 0} 条`, note: `近 7 天 ${q.week || 0} 条` },
      );
    }
    return list;
  }, [data, showTeaching]);

  return (
    <section className="card resource-summary" aria-label="内容与教学资源统计">
      <div className="resource-summary-head">
        <div>
          <h3>内容与教学资源</h3>
          <p>教材、课外书、音视频、专项、AI 应用、作业与教学记录都汇总在这里，点击可进入对应模块。</p>
        </div>
        {error ? (
          <button type="button" className="btn ghost mini" onClick={() => setTick((x) => x + 1)}>重新统计</button>
        ) : (
          <span className="pill">{error ? '读取失败' : data ? '当前空间' : '统计中'}</span>
        )}
      </div>

      {error ? (
        <p className="muted">资源统计读取失败：{error}</p>
      ) : (
        <div className="resource-grid">
          {(tiles.length ? tiles : Array.from({ length: showTeaching ? 10 : 6 })).map((tile, idx) => {
            if (!tile) {
              return <div className="resource-tile skeleton" key={idx}><span /><b>…</b><small>正在统计</small></div>;
            }
            const Icon = tile.icon;
            return (
              <button type="button" className="resource-tile" key={tile.key}
                onClick={() => onOpen(tile.key)}>
                <span className="resource-tile-icon"><Icon size={17} /></span>
                <span className="resource-tile-copy">
                  <span className="resource-tile-label">{tile.label}</span>
                  <b>{tile.value}</b>
                  <small>{tile.note}</small>
                </span>
                <IconArrowRight size={13} className="resource-tile-go" />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
