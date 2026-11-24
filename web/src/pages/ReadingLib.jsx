import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { PageHead, useToast } from '../components.jsx';
import { IconArrowUpRight, IconLibrary } from '../icons.jsx';

const BANDS = ['1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];
const MODES = ['讲述模式', '复述模式', '讨论模式', '主题模式', '思辨模式'];
const SOURCE_LABELS = {
  recommended: '推荐书单',
  upload: '上传',
  url: '链接',
  migrated: '旧书架迁移',
};

/** 课外书按学段公共管理;孩子在哪个学段,就自动看到该学段书库。 */
export default function ReadingLib() {
  const toast = useToast();
  const [band, setBand] = useState(BANDS[0]);
  const [books, setBooks] = useState([]);
  const [recs, setRecs] = useState([]);
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [meta, setMeta] = useState({ title: '', author: '', mode: '讲述模式' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadLibrary = useCallback(async () => {
    setLoading(true);
    try {
      setBooks(await api.readingLibrary());
    } catch (e) {
      toast(e.message);
      setBooks([]);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { loadLibrary(); }, [loadLibrary]);
  useEffect(() => {
    api.recommended(band).then(setRecs).catch(() => setRecs([]));
  }, [band]);

  const bandBooks = books.filter((b) => b.band === band);
  const inLibrary = (title) => bandBooks.some((b) => b.title === title);
  const counts = Object.fromEntries(BANDS.map((b) => [b, books.filter((x) => x.band === b).length]));

  async function addRec(rec) {
    try {
      const out = await api.addRecommended(rec.id);
      toast(out.existed ? `「${rec.title}」已在${rec.band}书库` : `已加入${rec.band}书库(待上传文件)`);
      await loadLibrary();
    } catch (e) { toast(e.message); }
  }

  async function doPreview() {
    if (!file && !url.trim()) { toast('请选择文件,或填写链接'); return; }
    setBusy(true);
    setPreview(null);
    try {
      let out;
      if (file) {
        const fd = new FormData();
        fd.append('kind', 'reading');
        fd.append('file', file);
        out = await api.previewFile(fd);
      } else {
        out = await api.previewUrl({ kind: 'reading', url: url.trim() });
      }
      setPreview(out);
      if (!meta.title) {
        setMeta((m) => ({ ...m, title: out.filename?.replace(/\.[^.]+$/, '') || m.title }));
      }
      toast(out.ebook
        ? `已识别为 ${String(out.format || '').toUpperCase()} 电子书，可加入书库后直接阅读原文`
        : `解析完成:${out.chapters.length} 章(${out.method})`);
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!meta.title.trim()) { toast('请填写书名'); return; }
    setBusy(true);
    try {
      const out = await api.commitImport({
        jobId: preview.jobId,
        title: meta.title.trim(),
        author: meta.author.trim(),
        band,
        mode: meta.mode,
      });
      toast(`已加入「${band}」书库:${out.title}(${out.chapters} 章)`);
      setPreview(null);
      setFile(null);
      setUrl('');
      setMeta((m) => ({ ...m, title: '', author: '' }));
      await loadLibrary();
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(b) {
    if (!window.confirm(`从「${b.band}」书库删除「${b.title}」?所有孩子在这本书上的阅读进度也会删除。`)) return;
    try {
      await api.deleteReading(b.id);
      toast('已从书库删除');
      await loadLibrary();
    } catch (e) { toast(e.message); }
  }

  return (
    <>
      <PageHead
        icon={IconLibrary}
        title="课外书管理"
        desc="课外书按学段存放在公共书库，不属于某个孩子。孩子读几年级，就自动看到对应学段的书；阅读进度按孩子分别记录。"
      />

      <div className="mxbar">
        <div className="seg">
          {BANDS.map((b) => (
            <button key={b} className={band === b ? 'on' : ''} onClick={() => setBand(b)}>
              {b} <span className="muted">({counts[b] || 0})</span>
            </button>
          ))}
        </div>
        <span className="pill pen">自动匹配：{band}</span>
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h3>{band} 推荐书单</h3><span className="muted">{recs.length} 本</span></div>
          <div style={{ maxHeight: 330, overflow: 'auto' }}>
            <table className="tb">
              <thead><tr><th>书名</th><th>作者</th><th>类别</th><th></th></tr></thead>
              <tbody>
                {recs.map((r) => (
                  <tr key={r.id}>
                    <td>{r.title}<div className="muted" style={{ fontSize: '.7rem' }}>{r.note}</div></td>
                    <td>{r.author}</td>
                    <td>{r.category}</td>
                    <td>
                      <button className="btn ghost mini" disabled={inLibrary(r.title)} onClick={() => addRec(r)}>
                        {inLibrary(r.title) ? '已在书库' : '加入书库'}
                      </button>
                    </td>
                  </tr>
                ))}
                {!recs.length && <tr><td colSpan={4} className="muted">这个学段暂无推荐。</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ marginBottom: 0, fontSize: '.72rem' }}>
            推荐书单是建议;加入书库后仍是「待上传」,上传电子书后才对孩子可读。
          </p>
        </div>

        <div className="card">
          <div className="card-head"><h3>导入电子书到「{band}」</h3></div>
          <label className="f"><span>书名</span><input className="i" value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} placeholder="与推荐书名一致可直接补全" /></label>
          <label className="f"><span>作者</span><input className="i" value={meta.author} onChange={(e) => setMeta({ ...meta, author: e.target.value })} /></label>
          <label className="f"><span>讲法</span>
            <select className="i" value={meta.mode} onChange={(e) => setMeta({ ...meta, mode: e.target.value })}>
              {MODES.map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
          <label className="f"><span>文件</span><input className="i" type="file" accept=".pdf,.txt,.md,.epub,.mobi,.azw,.azw3,.docx,.doc" onChange={(e) => { setFile(e.target.files?.[0] || null); if (e.target.files?.[0]) setUrl(''); }} /></label>
          <label className="f"><span>或链接</span><input className="i" value={url} onChange={(e) => { setUrl(e.target.value); if (e.target.value) setFile(null); }} placeholder="https://…/book.txt" /></label>
          <div className="chips" style={{ marginTop: 10 }}>
            <button className="btn pri" onClick={doPreview} disabled={busy}>{busy ? '解析中…' : '解析预览'}</button>
            {preview ? <button className="btn ok" onClick={commit} disabled={busy}>加入书库({preview.ebook ? '原文' : `${preview.chapters.length} 章`})</button> : null}
          </div>
          {preview && (
            <details open style={{ marginTop: 10 }}>
              <summary className="muted">章节目录</summary>
              {preview.chapters.map((c, i) => (
                <div className="goal" key={i}><span className="k">{i + 1}</span><span className="grow">{c.title}</span><span className="muted">{c.chars} 字</span></div>
              ))}
            </details>
          )}
          <p className="muted" style={{ marginTop: 8, fontSize: '.72rem' }}>
            支持 PDF / TXT / EPUB / MOBI / AZW3 原文阅读；DOCX/DOC 仍按章节文本导入。留空书名会使用文件名。
          </p>
        </div>
      </div>

      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-head">
          <h3>「{band}」公共书库</h3>
          <span className="muted">{loading ? '读取中…' : `${bandBooks.length} 本`}</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tb">
            <thead><tr><th>书名</th><th>格式</th><th>讲法</th><th>章节</th><th>状态</th><th>来源</th><th></th></tr></thead>
            <tbody>
              {bandBooks.map((b) => (
                <tr key={b.id}>
                  <td>{b.title}<span className="muted"> · {b.author || '未署作者'}</span></td>
                  <td>{(b.fileType || '').toUpperCase() || '未知'}</td>
                  <td>{b.mode}</td>
                  <td>{b.chapterCount ? `${b.chapterCount} 章` : (b.hasFile ? '原文' : `${b.total || 0} 章`)}</td>
                  <td><span className={`pill ${b.status === 'ready' ? 'ok' : 'warn'}`}>{b.status === 'ready' ? '可读' : '待上传'}</span></td>
                  <td className="muted">{SOURCE_LABELS[b.source] || b.source || '本地'}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>
                      {b.hasFile ? (
                        <a className="btn ghost mini" style={{ textDecoration: 'none' }} href={`/read-book/${b.id}`} target="_blank" rel="noopener noreferrer">
                          阅读原文 <IconArrowUpRight size={13} />
                        </a>
                      ) : null}
                      <button className="btn ghost mini" onClick={() => remove(b)}>删除</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!bandBooks.length && <tr><td colSpan={7} className="muted">这个学段的书库还是空的,可从推荐加入或上传电子书。</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
