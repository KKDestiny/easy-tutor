import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  ConfirmDialog, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import {
  IconDownload, IconPlus, IconTarget, IconTrash, IconUpload, SpecialIcon,
} from '../icons.jsx';
import { ExportPackageModal, ImportPackageModal } from './ContentPackageUI.jsx';

const BANDS = ['1-2 年级', '3-4 年级', '5-6 年级', '初中', '高中'];
const BAND_OPTIONS = BANDS.map((b) => ({ value: b, label: b }));
const LEVELS = ['基础', '进阶', '挑战'];
const LEVEL_OPTIONS = LEVELS.map((l) => ({ value: l, label: l }));

const EMPTY = {
  title: '', category: '英语', band: '1-2 年级', level: '基础',
  summary: '', goals: '', content: '', practice: '',
};

export default function Specials() {
  const toast = useToast();
  const [modules, setModules] = useState([]);
  const [category, setCategory] = useUiState('specials:category', '');
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setModules(await api.specials());
    } catch (e) {
      toast(e.message);
      setModules([]);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const categories = [...new Set(modules.map((m) => m.category))].filter(Boolean);
  const shown = category ? modules.filter((m) => m.category === category) : modules;

  function openCreate() {
    setEditor({ id: null, ...EMPTY });
  }

  function openEdit(m) {
    setEditor({
      id: m.id,
      title: m.title,
      category: m.category,
      band: m.band,
      level: m.level,
      summary: m.summary || '',
      goals: (m.goals || []).join('\n'),
      content: m.content || '',
      practice: m.practice || '',
    });
  }

  async function save() {
    if (!editor) return;
    if (!editor.title.trim()) { toast('请填写专项名称'); return; }
    if (!editor.category.trim()) { toast('请填写专项类别'); return; }
    setSaving(true);
    try {
      const body = {
        title: editor.title.trim(),
        category: editor.category.trim(),
        band: editor.band,
        level: editor.level,
        summary: editor.summary.trim(),
        goals: editor.goals.split('\n').map((x) => x.trim()).filter(Boolean),
        content: editor.content,
        practice: editor.practice,
      };
      if (editor.id) await api.patchSpecial(editor.id, body);
      else await api.createSpecial(body);
      setEditor(null);
      await load();
      toast(editor.id ? '专项已更新' : '专项已创建');
    } catch (e) {
      toast(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteSpecial(deleteTarget.id);
      setDeleteTarget(null);
      await load();
      toast('专项已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconTarget}
        title="专项训练"
        desc="按学段维护英语、奥数、写作、物理原理等专项内容。孩子进入对应学段后会自动看到，并可逐个完成。"
      >
        <button className="btn ghost mini" onClick={() => setExportOpen(true)}>
          <IconDownload size={15} /> 导出专项
        </button>
        <button className="btn ghost mini" onClick={() => setImportOpen(true)}>
          <IconUpload size={15} /> 批量导入
        </button>
        <button className="btn pri mini" onClick={openCreate}>
          <IconPlus size={15} /> 新建专项
        </button>
      </PageHead>

      <div className="chips" style={{ marginBottom: 14 }}>
        <button className={!category ? 'on' : ''} onClick={() => setCategory('')}>全部</button>
        {categories.map((c) => (
          <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>{c}</button>
        ))}
      </div>

      {loading ? <Loading text="正在读取专项内容…" /> : null}

      {!loading && shown.length === 0 ? (
        <div className="card empty-state">
          <span className="empty-icon"><IconTarget size={22} /></span>
          <b>还没有专项内容</b>
          <p className="muted">可以新建英语、奥数、写作、物理原理等专项，也可以调整已有内容的学段。</p>
          <button className="btn pri mini" onClick={openCreate}><IconPlus size={14} />新建专项</button>
        </div>
      ) : null}

      {!loading && shown.length > 0 ? (
        <div className="special-admin-grid">
          {shown.map((m) => (
            <article className="card special-admin-card" key={m.id}>
              <div className="special-admin-head">
                <span className="special-icon"><SpecialIcon category={m.category} size={20} /></span>
                <div className="grow">
                  <h3>{m.title}</h3>
                  <div className="special-meta">
                    <span className="pill pen">{m.category}</span>
                    <span className="pill">{m.band}</span>
                    <span className="pill">{m.level}</span>
                  </div>
                </div>
              </div>
              <p className="special-summary">{m.summary || '还没有填写简介。'}</p>
              <div className="special-foot">
                <span className="muted">{m.goals.length} 个学习目标{m.content ? ' · 含专项讲解' : ''}</span>
                <div className="action-row">
                  <button className="btn ghost mini" onClick={() => openEdit(m)}>编辑</button>
                  <button className="btn ghost danger mini" onClick={() => setDeleteTarget(m)}>
                    <IconTrash size={13} />删除
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {exportOpen ? (
        <ExportPackageModal
          title="导出专项包"
          description="导出内容包含专项名称、类别、学段、难度、学习目标、专项讲解和练习任务，可在另一套 EasyTutor 中通过「批量导入」直接使用。孩子完成记录不会包含在内容包中。"
          options={[
            ...(category ? [{ value: 'current', label: `当前类别：${category}`, desc: `导出「${category}」类的 ${shown.length} 个专项。` }] : []),
            { value: 'all', label: '全部专项', desc: `导出全部 ${modules.length} 个专项，适合完整迁移。` },
          ]}
          onExport={(scope) => api.exportSpecialPackage(scope === 'current' ? category : 'all')}
          onClose={() => setExportOpen(false)}
        />
      ) : null}

      {importOpen ? (
        <ImportPackageModal
          title="批量导入专项"
          description="支持另一套 EasyTutor 导出的 .zip 专项包。导入前会先列出与当前专项库的差异，不会直接写入。"
          unit="项"
          inspectFile={api.inspectSpecialPackage}
          commitPackage={api.commitSpecialPackage}
          formatMeta={(m) => [m.band, m.category, m.level, m.goalCount ? `${m.goalCount} 个目标` : ''].filter(Boolean).join(' · ')}
          overwriteNote="覆盖会更新专项内容；同一专项的完成记录会保留。删除专项会同时移除所有孩子在该专项上的完成记录，且无法恢复。"
          onClose={() => setImportOpen(false)}
          onDone={load}
        />
      ) : null}

      {editor ? (
        <Modal
          title={editor.id ? '编辑专项' : '新建专项'}
          onClose={() => { if (!saving) setEditor(null); }}
          wide
          footer={(
            <div className="modal-actions">
              <button className="btn ghost mini" onClick={() => setEditor(null)} disabled={saving}>取消</button>
              <button className="btn pri mini" onClick={save} disabled={saving}>
                {saving ? '保存中…' : '保存专项'}
              </button>
            </div>
          )}
        >
          <div className="field-pair">
            <label className="f"><span>专项名称</span>
              <input className="i" value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} placeholder="如：英语自然拼读" />
            </label>
            <label className="f"><span>类别</span>
              <input className="i" value={editor.category} onChange={(e) => setEditor({ ...editor, category: e.target.value })} placeholder="如：英语、奥数、写作、物理原理" />
            </label>
          </div>
          <div className="field-pair">
            <label className="f"><span>适用学段</span>
              <Select value={editor.band} onChange={(v) => setEditor({ ...editor, band: v })} options={BAND_OPTIONS} ariaLabel="适用学段" />
            </label>
            <label className="f"><span>难度</span>
              <Select value={editor.level} onChange={(v) => setEditor({ ...editor, level: v })} options={LEVEL_OPTIONS} ariaLabel="难度" />
            </label>
          </div>
          <label className="f"><span>一句话简介</span>
            <input className="i" value={editor.summary} onChange={(e) => setEditor({ ...editor, summary: e.target.value })} placeholder="孩子会学到什么、解决什么问题" maxLength={300} />
          </label>
          <label className="f"><span>学习目标（每行一条）</span>
            <textarea className="i" value={editor.goals} onChange={(e) => setEditor({ ...editor, goals: e.target.value })} placeholder={'能区分五个短元音\n能拼读 CVC 单词'} />
          </label>
          <label className="f"><span>专项讲解</span>
            <textarea className="i special-content-input" value={editor.content} onChange={(e) => setEditor({ ...editor, content: e.target.value })} placeholder="写清讲解步骤、示例和方法。孩子端会按段落展示。" />
          </label>
          <label className="f"><span>练习任务</span>
            <textarea className="i" value={editor.practice} onChange={(e) => setEditor({ ...editor, practice: e.target.value })} placeholder="给孩子一个可以动手完成的小任务。" />
          </label>
          <p className="hint">专项内容按学段自动匹配。孩子在对应学段会看到这个专项，完成后会记录在每个孩子自己的进度里。</p>
        </Modal>
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="删除专项"
          message={`删除「${deleteTarget.title}」？所有孩子在这个专项上的完成记录也会删除。`}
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
