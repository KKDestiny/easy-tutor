import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { PageHead, Select, useToast } from '../components.jsx';
import { IconSparkles, IconVideo } from '../icons.jsx';

function SceneCard({ scene, index, onArt, busy }) {
  return (
    <div style={{ padding: '10px 12px', border: '1px solid var(--rule)', borderRadius: 10, marginBottom: 8 }}>
      <div className="row" style={{ marginBottom: 4 }}>
        <span className="pill pen">分镜 {index + 1}</span>
        <b className="grow">{scene.title}</b>
        <span className="muted">{scene.duration}s</span>
      </div>
      <div style={{ fontSize: '.84rem', lineHeight: 1.75, whiteSpace: 'pre-wrap' }}>{scene.narration}</div>
      {scene.visual ? <div className="muted" style={{ fontSize: '.74rem', lineHeight: 1.65, marginTop: 4 }}>画面：{scene.visual}</div> : null}
      {scene.svg ? (
        <img
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(scene.svg)}`}
          alt={`分镜 ${index + 1} 插图`}
          style={{ width: '100%', maxWidth: 520, borderRadius: 10, marginTop: 8, border: '1px solid var(--rule)' }}
        />
      ) : null}
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn ghost mini" onClick={() => onArt(index)} disabled={busy}>
          {busy ? '绘制中…' : scene.svg ? '重新生成插图' : '生成插图'}
        </button>
        {scene.svg ? <span className="muted" style={{ fontSize: '.68rem' }}>{scene.svgGeneratedBy === 'llm' ? 'AI 插图' : '本地插图'}</span> : null}
      </div>
    </div>
  );
}

export default function CreativeStudio({ initialLearnerId = '' }) {
  const toast = useToast();
  const [learners, setLearners] = useState([]);
  const [learnerId, setLearnerId] = useState(initialLearnerId || '');
  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState('数学');
  const [projects, setProjects] = useState([]);
  const [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [artIndex, setArtIndex] = useState(-1);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await api.creativeProjects(learnerId ? { learnerId } : {});
      setProjects(out.items || []);
    } catch (e) {
      toast(e.message);
    }
  }, [learnerId, toast]);

  useEffect(() => {
    api.learners().then((rows) => setLearners(rows || [])).catch(() => setLearners([]));
  }, []);

  useEffect(() => {
    if (initialLearnerId) setLearnerId(initialLearnerId);
  }, [initialLearnerId]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!previewPlaying || !active?.scenes?.length) return undefined;
    const timer = setInterval(() => {
      setPreviewIndex((index) => {
        if (index + 1 >= active.scenes.length) {
          setPreviewPlaying(false);
          return index;
        }
        return index + 1;
      });
    }, 2200);
    return () => clearInterval(timer);
  }, [previewPlaying, active]);

  async function create() {
    const value = topic.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      const out = await api.creativeCreate({ topic: value, subject, learnerId });
      setActive(out);
      setTopic('');
      await load();
      toast(out.warning || '分镜已生成');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openProject(id) {
    try {
      setActive(await api.creativeGet(id));
    } catch (e) {
      toast(e.message);
    }
  }

  async function removeProject() {
    if (!active) return;
    setBusy(true);
    try {
      await api.creativeDelete(active.id);
      setActive(null);
      await load();
      toast('项目已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  function startPreview() {
    if (!active?.scenes?.length) return;
    setPreviewIndex(0);
    setPreviewPlaying(true);
  }

  async function makeArt(index) {
    if (!active || artIndex >= 0) return;
    setArtIndex(index);
    try {
      const out = await api.creativeArt(active.id, index);
      setActive((cur) => ({
        ...cur,
        scenes: cur.scenes.map((scene, i) => (i === index ? { ...scene, svg: out.svg, svgGeneratedBy: out.generatedBy } : scene)),
      }));
      toast(out.generatedBy === 'llm' ? '插图已生成' : '已生成安全兜底插图');
    } catch (e) {
      toast(e.message);
    } finally {
      setArtIndex(-1);
    }
  }

  async function copyScript() {
    if (!active) return;
    const text = active.scenes.map((scene, index) => `${index + 1}. ${scene.title}（${scene.duration}s）\n旁白：${scene.narration}\n画面：${scene.visual}`).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      toast('脚本已复制');
    } catch {
      toast('浏览器没有允许复制，请手动选择文本');
    }
  }

  return (
    <>
      <PageHead icon={IconVideo} title="创作工坊" desc="把知识点拆成视频脚本和分镜；先生成可编辑文本，后续再接动画与图像渲染。" />
      <div className="card">
        <div className="teacher-toolbar" style={{ marginBottom: 10 }}>
          <input className="i" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="例如：认识分数 1/4" style={{ flex: 1, minWidth: 220 }} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
          <input className="i" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="学科" style={{ width: 90 }} />
          <Select
            value={learnerId}
            onChange={setLearnerId}
            options={[{ value: '', label: '不绑定孩子' }, ...learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))]}
            ariaLabel="创作绑定的孩子"
            className="ug-select"
          />
          <button className="btn pri mini" onClick={create} disabled={busy || !topic.trim()}>{busy ? '分镜中…' : '生成分镜'}</button>
        </div>
        <p className="hint"><IconSparkles size={13} /> 分镜只给脚本与画面提示，不直接生成视频文件；渲染能力在后续 Wave 接入。</p>
      </div>

      <div className="lr-columns" style={{ alignItems: 'flex-start' }}>
        <div className="card" style={{ flex: '0 0 300px', minWidth: 260 }}>
          <div className="card-head"><h3>项目</h3><span className="muted">{projects.length} 个</span></div>
          {projects.map((item) => (
            <button
              type="button"
              key={item.id}
              className={`side-link${active?.id === item.id ? ' on' : ''}`}
              onClick={() => openProject(item.id)}
              style={{ display: 'block', width: '100%', textAlign: 'left' }}
            >
              <b style={{ display: 'block', fontSize: '.8rem' }}>{item.title}</b>
              <span className="muted" style={{ fontSize: '.68rem' }}>{item.scenes.length} 个分镜 · {item.totalDuration}s</span>
            </button>
          ))}
          {!projects.length ? <p className="muted">还没有项目。输入一个知识点开始。</p> : null}
        </div>

        <div className="card" style={{ flex: 1, minWidth: 320 }}>
          <div className="card-head">
            <h3>{active?.title || '分镜脚本'}</h3>
            {active ? (
              <div className="row">
                <button className="btn ghost mini" onClick={copyScript}>复制脚本</button>
                <button className="btn ghost danger mini" onClick={removeProject} disabled={busy}>删除</button>
              </div>
            ) : null}
          </div>
          {active ? (
            <>
              <div className="row" style={{ marginBottom: 8 }}>
                <span className={`pill ${active.generatedBy === 'llm' ? 'ok' : 'warn'}`}>{active.generatedBy === 'llm' ? 'AI 分镜' : '本地模板'}</span>
                <span className="muted">{active.scenes.length} 个分镜 · 共 {active.totalDuration} 秒</span>
                <button className="btn ghost mini" onClick={startPreview}>预览分镜</button>
              </div>
              {previewPlaying || previewIndex > 0 ? (
                <div style={{ marginBottom: 10, padding: 10, border: '1px solid var(--rule)', borderRadius: 10, background: 'var(--card-2)' }}>
                  <div className="row" style={{ marginBottom: 6 }}>
                    <span className="pill pen">{previewIndex + 1} / {active.scenes.length}</span>
                    <b className="grow">{active.scenes[previewIndex]?.title}</b>
                    <button className="btn ghost mini" onClick={() => setPreviewPlaying((value) => !value)}>
                      {previewPlaying ? '暂停' : '继续'}
                    </button>
                  </div>
                  {active.scenes[previewIndex]?.svg ? (
                    <img
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(active.scenes[previewIndex].svg)}`}
                      alt=""
                      style={{ width: '100%', maxHeight: 300, objectFit: 'contain', borderRadius: 8 }}
                    />
                  ) : null}
                  <p style={{ margin: '6px 0 0', lineHeight: 1.7, fontSize: '.84rem' }}>{active.scenes[previewIndex]?.narration}</p>
                </div>
              ) : null}
              {active.scenes.map((scene, index) => (
                <SceneCard key={scene.id || index} scene={scene} index={index} onArt={makeArt} busy={artIndex === index} />
              ))}
            </>
          ) : <p className="muted">左侧打开一个项目，或先输入主题生成分镜。</p>}
        </div>
      </div>
    </>
  );
}
