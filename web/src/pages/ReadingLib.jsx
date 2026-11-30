import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import { ConfirmDialog, Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconArrowUpRight, IconDownload, IconLibrary, IconUpload } from '../icons.jsx';
import { ExportPackageModal, ImportPackageModal } from './ContentPackageUI.jsx';

const BANDS = ['1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];
const MODES = ['讲述模式', '复述模式', '讨论模式', '主题模式', '思辨模式'];
const MODE_OPTIONS = MODES.map((m) => ({ value: m, label: m }));
const SOURCE_LABELS = {
  recommended: '推荐书单',
  upload: '上传',
  url: '链接',
  migrated: '旧书架迁移',
};

function modeForBand(band = '') {
  if (band.startsWith('1-2')) return '讲述模式';
  if (band.startsWith('3-4')) return '复述模式';
  if (band.startsWith('5-6')) return '讨论模式';
  if (band === '初中') return '主题模式';
  return '思辨模式';
}

function UploadBookModal({ seed, onClose, onDone }) {
  const toast = useToast();
  const existing = Boolean(seed.existingId);
  const [title, setTitle] = useState(seed.title || '');
  const [author, setAuthor] = useState(seed.author || '');
  const [mode, setMode] = useState(seed.mode || modeForBand(seed.band));
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);

  async function doPreview() {
    if (!file && !url.trim()) { toast('请选择文件，或填写可访问的文件链接'); return; }
    setPreviewing(true);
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
      if (!title.trim()) {
        setTitle(out.filename?.replace(/\.[^.]+$/, '') || '');
      }
      toast(out.ebook
        ? `已识别为 ${String(out.format || '').toUpperCase()} 电子书，可直接保存`
        : `解析完成：${out.chapters.length} 章（${out.method}）`);
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally {
      setPreviewing(false);
    }
  }

  async function commit() {
    if (!title.trim()) { toast('请填写书名'); return; }
    if (!preview) { toast('请先解析预览'); return; }
    setCommitting(true);
    try {
      const out = await api.commitImport({
        jobId: preview.jobId,
        title: title.trim(),
        author: author.trim(),
        band: seed.band,
        mode,
      });
      toast(preview.ebook
        ? `已保存到「${seed.band}」书库：${out.title}（原文阅读）`
        : `已保存到「${seed.band}」书库：${out.title}（${out.chapters} 章）`);
      onDone(out);
    } catch (e) {
      toast(e.data?.hint || e.message);
    } finally {
      setCommitting(false);
    }
  }

  const busy = previewing || committing;

  return (
    <Modal
      title={existing ? '上传正文' : (seed.title ? `上传 ${seed.title}` : '上传课外书')}
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
          <button type="button" className="btn pri mini" onClick={doPreview} disabled={busy}>
            {previewing ? '解析中…' : '解析预览'}
          </button>
          {preview ? (
            <button type="button" className="btn ok mini" onClick={commit} disabled={busy}>
              {committing ? '保存中…' : (existing ? '保存正文' : '上传并加入书库')}
            </button>
          ) : null}
        </div>
      )}
    >
      <div className="upload-context">
        <span className="pill pen">{seed.band}</span>
        {existing ? <span className="pill warn">补充或替换正文</span> : null}
      </div>
      {existing ? (
        <p className="hint">这本书已在书库中。上传后会替换正文与原文件，阅读进度不会自动重置。</p>
      ) : seed.title ? (
        <p className="hint">推荐书单只包含书目信息，不包含正文。请选择你合法拥有的电子书文件，完成上传后才对孩子可读。</p>
      ) : (
        <p className="hint">选择本地电子书文件，或填写一个可访问的文件链接。解析成功并保存后才会进入公共书库。</p>
      )}

      <label className="f">
        <span>书名</span>
        <input
          className="i"
          value={title}
          readOnly={existing}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="留空会使用文件名"
        />
      </label>
      <label className="f">
        <span>作者</span>
        <input className="i" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="选填" />
      </label>
      <label className="f">
        <span>讲法</span>
        <Select value={mode} onChange={setMode} options={MODE_OPTIONS} ariaLabel="讲法" />
      </label>
      <label className="f">
        <span>电子书文件</span>
        <input
          className="i"
          type="file"
          accept=".pdf,.txt,.md,.epub,.mobi,.azw,.azw3,.docx,.doc"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null);
            if (e.target.files?.[0]) setUrl('');
            setPreview(null);
          }}
        />
      </label>
      <label className="f">
        <span>或文件链接</span>
        <input
          className="i"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (e.target.value) setFile(null);
            setPreview(null);
          }}
          placeholder="https://…/book.epub"
        />
      </label>
      <p className="hint">支持 PDF、TXT、Markdown、EPUB、MOBI、AZW3 原文阅读；DOCX/DOC 按章节文本导入。</p>

      {preview ? (
        <div className="upload-preview">
          <div className="upload-preview-head">
            <b>{preview.ebook ? `${String(preview.format || '').toUpperCase()} 原文件` : `${preview.chapters.length} 章`}</b>
            <span className="pill ok">已解析</span>
          </div>
          <div className="muted">
            {preview.ebook
              ? '保存后可在新标签页直接阅读原版电子书。'
              : `${preview.totalPages || 0} 页 · ${preview.method}`}
          </div>
          {!preview.ebook && preview.chapters.length ? (
            <div className="upload-chapters">
              {preview.chapters.slice(0, 8).map((c, i) => (
                <div className="goal" key={i}>
                  <span className="k">{i + 1}</span>
                  <span className="grow">{c.title}</span>
                  <span className="muted">{c.chars} 字</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

/** 课外书按学段公共管理;孩子在哪个学段,就自动看到该学段书库。 */
export default function ReadingLib() {
  const toast = useToast();
  const [band, setBand] = useUiState('readinglib:band', BANDS[0], {
    validate: (value) => BANDS.includes(value),
  });
  const [books, setBooks] = useState([]);
  const [recs, setRecs] = useState([]);
  const [upload, setUpload] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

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
  const counts = Object.fromEntries(BANDS.map((b) => [b, books.filter((x) => x.band === b).length]));

  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteReading(deleteTarget.id);
      setDeleteTarget(null);
      toast('已从书库删除');
      await loadLibrary();
    } catch (e) {
      toast(e.message);
    } finally {
      setDeleting(false);
    }
  }

  function openUpload(seed) {
    setUpload({ band, ...seed });
  }

  return (
    <>
      <PageHead
        icon={IconLibrary}
        title="课外书管理"
        desc="课外书按学段存放在公共书库，不属于某个孩子。孩子读几年级，就自动看到对应学段的书；阅读进度按孩子分别记录。"
      >
        <button className="btn ghost mini" onClick={() => setExportOpen(true)}>
          <IconDownload size={15} /> 导出书库
        </button>
        <button className="btn ghost mini" onClick={() => setImportOpen(true)}>
          <IconUpload size={15} /> 批量导入
        </button>
        <button className="btn pri mini" onClick={() => openUpload({})}>
          <IconUpload size={15} /> 上传其他电子书
        </button>
      </PageHead>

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

      <section className="card">
        <div className="card-head">
          <h3>{band} 推荐书单</h3>
          <span className="muted">{recs.length} 本</span>
        </div>
        <p className="hint" style={{ margin: '-4px 0 10px' }}>
          书单只有书目与阅读建议，不包含正文。选择「上传并加入」，上传你合法拥有的电子书文件后才可阅读。
        </p>
        <div className="rec-list">
          {recs.map((r) => {
            const existing = bandBooks.find((b) => b.title === r.title);
            const ready = existing?.status === 'ready';
            return (
              <div className="rec-row" key={r.id}>
                <div className="rec-main">
                  <div className="rec-title">
                    <b>{r.title}</b>
                    <span className="rec-author">{r.author}</span>
                    <span className="pill">{r.category}</span>
                  </div>
                  <p className="rec-note">{r.note}</p>
                </div>
                <button
                  className={`btn ${ready ? 'ghost' : 'pri'} mini`}
                  disabled={ready}
                  onClick={() => openUpload({
                    title: r.title,
                    author: r.author,
                    mode: existing?.mode || modeForBand(r.band),
                    existingId: existing?.id,
                  })}
                >
                  {ready
                    ? '已可读'
                    : (existing ? '上传正文' : <><IconUpload size={13} />上传并加入</>)}
                </button>
              </div>
            );
          })}
          {!recs.length && <div className="muted" style={{ padding: '12px 2px' }}>这个学段暂无推荐。</div>}
        </div>
      </section>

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
                    <div className="table-actions">
                      {b.status !== 'ready' ? (
                        <button
                          className="btn pri mini"
                          onClick={() => openUpload({
                            title: b.title,
                            author: b.author,
                            mode: b.mode,
                            existingId: b.id,
                          })}
                        >
                          <IconUpload size={13} />上传正文
                        </button>
                      ) : null}
                      {b.hasFile ? (
                        <a className="btn ghost mini" href={`/read-book/${b.id}`} target="_blank" rel="noopener noreferrer">
                          阅读原文 <IconArrowUpRight size={13} />
                        </a>
                      ) : null}
                      {b.status === 'ready' ? (
                        <button
                          className="btn ghost mini"
                          onClick={() => openUpload({
                            title: b.title,
                            author: b.author,
                            mode: b.mode,
                            existingId: b.id,
                          })}
                        >
                          替换文件
                        </button>
                      ) : null}
                      <button className="btn ghost mini danger" onClick={() => setDeleteTarget(b)}>删除</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!bandBooks.length && (
                <tr><td colSpan={7} className="muted">这个学段的书库还是空的，可从推荐书单上传，或点右上角上传其他电子书。</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {exportOpen ? (
        <ExportPackageModal
          title="导出课外书包"
          description="导出内容包含书目、作者、讲法、章节文本和已保存的电子书原文件，可在另一套 EasyTutor 中通过「批量导入」直接使用。孩子阅读进度不会包含在内容包中。"
          options={[
            { value: 'current', label: '当前学段', desc: `导出「${band}」书库中的 ${bandBooks.length} 本书。` },
            { value: 'all', label: '全部学段', desc: `导出全部学段的 ${books.length} 本书，适合完整迁移。` },
          ]}
          onExport={(scope) => api.exportReadingPackage(scope === 'current' ? band : 'all')}
          onClose={() => setExportOpen(false)}
        />
      ) : null}

      {importOpen ? (
        <ImportPackageModal
          title="批量导入课外书"
          description="支持另一套 EasyTutor 导出的 .zip 课外书包。导入前会先列出与当前书库的差异，不会直接写入。"
          unit="本"
          inspectFile={api.inspectReadingPackage}
          commitPackage={api.commitReadingPackage}
          formatMeta={(b) => [b.band, b.author || '未署作者', b.fileType ? b.fileType.toUpperCase() : '无原文件', b.chapterCount ? `${b.chapterCount} 章` : ''].filter(Boolean).join(' · ')}
          overwriteNote="覆盖会替换课外书正文与原文件；同一本书的阅读进度会保留。删除会同时移除对应阅读进度，且无法恢复。"
          onClose={() => setImportOpen(false)}
          onDone={loadLibrary}
        />
      ) : null}

      {upload ? (
        <UploadBookModal
          seed={upload}
          onClose={() => setUpload(null)}
          onDone={() => { setUpload(null); loadLibrary(); }}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="删除课外书"
          message={`从「${deleteTarget.band}」书库删除「${deleteTarget.title}」？所有孩子在这本书上的阅读进度也会删除，且无法恢复。`}
          confirmText="删除"
          danger
          busy={deleting}
          onCancel={() => { if (!deleting) setDeleteTarget(null); }}
          onConfirm={remove}
        />
      ) : null}
    </>
  );
}
