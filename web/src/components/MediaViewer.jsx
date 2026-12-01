import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api } from '../api.js';
import { IconExternal, IconMusic, IconPlay, IconVideo } from '../icons.jsx';

function fmtDuration(seconds) {
  const n = Math.max(0, Math.round(Number(seconds) || 0));
  if (!n) return '';
  if (n < 60) return `${n} 秒`;
  const m = Math.floor(n / 60);
  const s = n % 60;
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

export const MediaViewer = forwardRef(function MediaViewer({
  item, group = null, blocked = false, standalone = false,
  onPlayingChange, onOpenStandalone, onRequestMore, requestingMore = false,
}, ref) {
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const isVideo = item?.kind === 'video';
  const external = item?.source === 'link' || !item?.hasFile;
  const cover = item?.hasCover ? api.mediaCoverUrl(item.id) : '';

  const mediaEl = () => (isVideo ? videoRef.current : audioRef.current);

  useImperativeHandle(ref, () => ({
    pause: () => { try { mediaEl()?.pause(); } catch { /* ignore */ } },
    play: () => { try { mediaEl()?.play(); } catch { /* ignore */ } },
    element: () => mediaEl(),
    stage: () => stageRef.current,
  }), [isVideo]);

  function start() {
    if (blocked) {
      try { mediaEl()?.pause(); } catch { /* ignore */ }
      onPlayingChange?.(false);
      return;
    }
    setPlaying(true);
    onPlayingChange?.(true);
  }

  function stop() {
    setPlaying(false);
    onPlayingChange?.(false);
  }

  useEffect(() => {
    if (!blocked) return;
    try { mediaEl()?.pause(); } catch { /* ignore */ }
    setPlaying(false);
    onPlayingChange?.(false);
  }, [blocked, isVideo]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fullscreen() {
    const el = stageRef.current;
    if (!el) return;
    try {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (mediaEl()?.webkitEnterFullscreen) mediaEl().webkitEnterFullscreen();
    } catch { /* 用户取消或浏览器不支持 */ }
  }

  async function pip() {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled || !video.requestPictureInPicture) return;
    try { await video.requestPictureInPicture(); } catch { /* ignore */ }
  }

  if (!item) return null;
  return (
    <div className={`media-viewer${isVideo ? ' video' : ' audio'}`}>
      <div className={`media-viewer-stage${blocked ? ' is-blocked' : ''}`} ref={stageRef}>
        {external ? (
          <div className="media-viewer-external">
            <span>{isVideo ? <IconVideo size={38} /> : <IconMusic size={38} />}</span>
            <b>{item.title}</b>
            <p>这是一条外部链接，内容在原网站打开。</p>
            <button type="button" className="btn pri"
              onClick={() => item.url && window.open(item.url, '_blank', 'noopener')}>
              <IconExternal size={15} />打开原链接
            </button>
          </div>
        ) : isVideo ? (
          <video ref={videoRef} src={api.mediaFileUrl(item.id)} poster={cover || undefined}
            controls playsInline preload="metadata" autoPlay
            onPlay={start} onPause={stop} onEnded={stop} onError={stop} />
        ) : (
          <div className="media-viewer-audio-stage">
            <div className={`media-audio-art${playing ? ' playing' : ''}`}>
              {cover ? <img src={cover} alt="" /> : <IconMusic size={52} />}
              <span className="media-audio-ring" />
            </div>
            <div className="media-audio-meta">
              <b>{item.title}</b>
              <span>{group?.name || item.description || '授权音乐'}</span>
            </div>
            <audio ref={audioRef} src={api.mediaFileUrl(item.id)} controls preload="metadata" autoPlay
              onPlay={start} onPause={stop} onEnded={stop} onError={stop} />
          </div>
        )}
        {blocked ? (
          <div className="media-viewer-blocked">
            <b>今天的{isVideo ? '看视频' : '听音频'}时间已经用完</b>
            <span>可以请家长重置，或发送一次加时申请。</span>
            {onRequestMore ? (
              <button type="button" className="btn pri mini" disabled={requestingMore} onClick={onRequestMore}>
                {requestingMore ? '发送中…' : '申请更多时间'}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="media-viewer-info">
        <div className="media-viewer-copy">
          <div className="media-viewer-badges">
            <span className={`pill ${isVideo ? 'pen' : 'ok'}`}>{isVideo ? '视频' : '音乐'}</span>
            {group?.name ? <span className="pill">{group.name}</span> : null}
            {item.duration ? <span className="pill">{fmtDuration(item.duration)}</span> : null}
            {item.hasFile ? <span className="pill ok">已授权</span> : null}
          </div>
          <h2>{item.title}</h2>
          <p>{item.description || (external ? '外部链接内容' : '老师或家长授权给你的内容')}</p>
        </div>
        <div className="media-viewer-actions">
          {isVideo && !external && document.pictureInPictureEnabled ? (
            <button type="button" className="btn ghost mini" onClick={pip}>画中画</button>
          ) : null}
          {!external ? <button type="button" className="btn ghost mini" onClick={fullscreen}>全屏</button> : null}
          {!standalone && onOpenStandalone ? (
            <button type="button" className="btn ghost mini" onClick={onOpenStandalone}>
              <IconExternal size={14} />独立标签页
            </button>
          ) : null}
        </div>
      </div>
      {!playing && !blocked && !external ? (
        <div className="media-viewer-hint"><IconPlay size={13} />点击播放器开始播放</div>
      ) : null}
    </div>
  );
});
