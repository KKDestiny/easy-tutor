import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api, auth } from '../api.js';
import { Loading, ThemeToggle, useToast } from '../components.jsx';
import { MediaViewer } from '../components/MediaViewer.jsx';
import {
  useActiveUsage, useLearnerUsage, usePageVisible, usageBlocked,
} from '../screenTime.js';
import { BrandLockup } from '../brand/BrandLogo.jsx';

function closeTab() {
  window.close();
  window.setTimeout(() => {
    if (!window.closed) window.location.assign(auth.role === 'parent' ? '/parent' : '/kid');
  }, 250);
}

export default function WatchPage() {
  const { id } = useParams();
  const toast = useToast();
  const authed = Boolean(auth.token && (auth.role === 'parent' || auth.role === 'learner'));
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const viewerRef = useRef(null);
  const pageVisible = usePageVisible();
  const learnerId = auth.role === 'learner' ? auth.learner?.id || '' : '';
  const { usage, refresh: refreshUsage, report: reportUsage } = useLearnerUsage(learnerId, { pollMs: 60000 });
  const category = data?.item?.kind === 'video' ? 'video' : 'audio';
  const blocked = Boolean(learnerId && data?.item?.hasFile && usageBlocked(usage, category));
  const active = Boolean(playing && learnerId && data?.item?.hasFile && (category === 'audio' || pageVisible));
  useActiveUsage({ learnerId, category, active, report: reportUsage });

  useEffect(() => {
    if (!authed || !id) { setLoading(false); return undefined; }
    let alive = true;
    setLoading(true);
    api.mediaPlayInfo(id)
      .then((out) => {
        if (!alive) return;
        setData(out);
        document.title = `${out.item?.title || '影音'} · 易生花`;
      })
      .catch((e) => { if (alive) setError(e.message || '无法打开这个内容'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [authed, id]);

  useEffect(() => {
    if (!blocked || !playing) return;
    setPlaying(false);
    toast(`今天的${category === 'video' ? '看视频' : '听音频'}时间已经用完`);
  }, [blocked, category, playing, toast]);

  async function requestMore() {
    if (!learnerId || requesting) return;
    setRequesting(true);
    try {
      const out = await api.requestMoreTime(learnerId, category);
      toast(`已发送申请：本次 ${out.requestedMinutes} 分钟，今天累计申请 ${out.cumulativeRequestedMinutes} 分钟`);
      await refreshUsage();
    } catch (e) {
      toast(e.message);
    } finally {
      setRequesting(false);
    }
  }

  if (!authed) return <Navigate to={auth.role === 'parent' ? '/parent/login' : '/pair'} replace />;
  if (loading) return <div className="watch-page watch-center"><Loading text="正在打开影音…" /></div>;
  if (error) {
    return (
      <div className="watch-page watch-center">
        <div className="card">
          <b>打不开这个内容</b>
          <p className="muted">{error}</p>
          <button type="button" className="btn pri" onClick={closeTab}>关闭</button>
        </div>
      </div>
    );
  }

  return (
    <div className="watch-page">
      <header className="watch-top">
        <div className="watch-brand"><BrandLockup tone="ink" size={30} showEnglish /></div>
        <span className="watch-label">独立播放</span>
        <span className="spacer" />
        <ThemeToggle />
        <button type="button" className="btn ghost mini watch-close" onClick={closeTab}>关闭播放</button>
      </header>
      <main className="watch-main">
        <MediaViewer
          ref={viewerRef}
          item={data.item}
          group={data.group}
          blocked={blocked}
          standalone
          onPlayingChange={setPlaying}
          onRequestMore={learnerId ? requestMore : null}
          requestingMore={requesting}
        />
      </main>
    </div>
  );
}
