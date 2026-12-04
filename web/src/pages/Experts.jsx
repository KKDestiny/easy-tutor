import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Checkbox, Loading, Modal, PageHead, useToast } from '../components.jsx';
import { IconPencil, IconPlus, IconUpload, IconUsers } from '../icons.jsx';
import LearnerAssignModal from '../components/LearnerAssignModal.jsx';
import AssignedLearnerChip from '../components/AssignedLearnerChip.jsx';
import AIAvatar from '../components/AIAvatar.jsx';
import AvatarCrop from '../components/AvatarCrop.jsx';

const SOURCE_LABEL = { builtin_expert: '内置', custom: '自定义', imported: '导入' };

export default function Experts({ initialLearnerId = '' }) {
  const embedded = Boolean(initialLearnerId);
  const toast = useToast();
  const [experts, setExperts] = useState([]);
  const [learners, setLearners] = useState([]);
  const [assignTarget, setAssignTarget] = useState(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  const [target, setTarget] = useState(null);
  const [form, setForm] = useState({ name: '', description: '', systemPrompt: '', content: '', avatar: '' });
  const [cropOpen, setCropOpen] = useState(false);
  const [currentSelected, setCurrentSelected] = useState([]);
  const [currentBusy, setCurrentBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.partnerPersonas();
      setExperts(out.items || []);
    } catch (e) {
      toast(e.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadCurrentAssignments = useCallback(async () => {
    if (!initialLearnerId) return;
    try {
      const out = await api.learnerExperts(initialLearnerId);
      setCurrentSelected((out.items || []).filter((item) => item.assigned).map((item) => item.key));
    } catch (e) {
      toast(e.message);
    }
  }, [initialLearnerId, toast]);

  useEffect(() => {
    load();
    loadCurrentAssignments();
    api.learners().then((rows) => setLearners(rows || [])).catch(() => setLearners([]));
  }, [load, loadCurrentAssignments]);

  async function applyExpertLearners(expert, learnerIds) {
    setAssignBusy(true);
    try {
      await api.partnerAssignExpertLearners(expert.key, learnerIds);
      toast('教育专家的孩子分配已更新');
      setAssignTarget(null);
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setAssignBusy(false);
    }
  }

  function toggleCurrentExpert(key) {
    setCurrentSelected((cur) => (cur.includes(key) ? cur.filter((item) => item !== key) : [...cur, key]));
  }

  async function saveCurrentAssignments() {
    if (!initialLearnerId) return;
    setCurrentBusy(true);
    try {
      await api.saveLearnerExperts(initialLearnerId, currentSelected);
      toast('当前孩子的教育专家授权已更新');
      await Promise.all([load(), loadCurrentAssignments()]);
    } catch (e) {
      toast(e.message);
    } finally {
      setCurrentBusy(false);
    }
  }

  function openCreate() {
    setModalMode('create');
    setTarget(null);
    setForm({ name: '', description: '', systemPrompt: '', content: '', avatar: '' });
    setModalOpen(true);
  }

  function openImport() {
    setModalMode('import');
    setTarget(null);
    setForm({ name: '', description: '', systemPrompt: '', content: '', avatar: '' });
    setModalOpen(true);
  }

  function openEdit(expert) {
    setModalMode('edit');
    setTarget(expert);
    setForm({
      name: expert.name || '',
      description: expert.description || '',
      systemPrompt: expert.systemPrompt || '',
      content: '',
      avatar: expert.avatar || '',
    });
    setModalOpen(true);
  }

  async function readFile(file) {
    if (!file) return;
    try {
      const content = await file.text();
      setForm((cur) => ({
        ...cur,
        content,
        name: cur.name || file.name.replace(/\.(md|txt)$/i, ''),
      }));
    } catch {
      toast('Skill 文件读取失败');
    }
  }

  async function submit() {
    if (modalMode === 'import') {
      if (!form.content.trim()) { toast('请上传或粘贴 SKILL.md 内容'); return; }
      setBusy(true);
      try {
        await api.partnerImportPersona({
          name: form.name.trim(),
          description: form.description.trim(),
          prompt: form.content.trim(),
          avatar: form.avatar,
        });
        setModalOpen(false);
        toast('专家 Skill 已导入');
        await load();
      } catch (e) {
        toast(e.message);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!form.name.trim() || !form.systemPrompt.trim()) {
      toast('请填写名称和 Skill 内容');
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        description: form.description.trim(),
        systemPrompt: form.systemPrompt.trim(),
        avatar: form.avatar,
      };
      if (modalMode === 'edit') await api.partnerUpdatePersona(target.key, body);
      else await api.partnerCreatePersona(body);
      setModalOpen(false);
      toast(modalMode === 'edit' ? '专家 Skill 已更新' : '教育专家 Agent 已创建');
      await load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconUsers}
        title="AI 教育专家"
        desc={embedded
          ? '管理当前孩子的教育专家授权；每个专家卡片会显示已分配孩子，并可继续编辑 Skill。'
          : '统一管理独立专家 Agent 与 Skill；每个专家卡片会显示已分配给哪些孩子，孩子页可调整授权。'}
      >
        <button type="button" className="btn ghost mini" onClick={openImport}>
          <IconUpload size={14} />导入 Skill
        </button>
        <button type="button" className="btn pri mini" onClick={openCreate}>
          <IconPlus size={14} />新建教育专家
        </button>
      </PageHead>

      {embedded ? (
        <div className="card" style={{ marginTop: 0 }}>
          <div className="card-head">
            <div>
              <h3>当前孩子的教育专家</h3>
              <p className="muted" style={{ margin: '2px 0 0' }}>
                {learners.find((item) => item.id === initialLearnerId)?.name || '当前孩子'} 可用的专家；取消授权后，已产生的历史对话仍保留。
              </p>
            </div>
            <span className="pill pen">{currentSelected.length} 位</span>
          </div>
          <div className="grid2">
            {experts.map((expert) => (
              <div className="ai-teacher-pick-row" key={expert.key}>
                <AIAvatar kind="expert" name={expert.name} builtinKey={expert.builtinKey}
                  avatar={expert.avatar} size="xs" />
                <Checkbox
                  className="ai-teacher-pick"
                  checked={currentSelected.includes(expert.key)}
                  onChange={() => toggleCurrentExpert(expert.key)}
                  ariaLabel={`授权 ${expert.name}`}
                >
                  <span className="grow">
                    <b style={{ fontSize: '.82rem' }}>{expert.name}</b>
                    <span className="muted" style={{ display: 'block', fontSize: '.68rem', marginTop: 2 }}>
                      {SOURCE_LABEL[expert.source] || expert.source} · v{expert.version || 1}
                    </span>
                  </span>
                </Checkbox>
              </div>
            ))}
            {!experts.length ? <p className="muted">还没有教育专家，请先新建或导入 Skill。</p> : null}
          </div>
          <div className="teacher-toolbar" style={{ marginTop: 10, marginBottom: 0 }}>
            <button type="button" className="btn ghost mini" onClick={loadCurrentAssignments} disabled={currentBusy}>刷新</button>
            <button type="button" className="btn pri mini" onClick={saveCurrentAssignments} disabled={currentBusy}>
              {currentBusy ? '保存中…' : '保存授权'}
            </button>
          </div>
        </div>
      ) : null}

      <div className="homework-toolbar">
        <span className="muted">{experts.length} 个教育专家 Agent</span>
      </div>
      {loading ? <Loading text="正在读取教育专家…" /> : null}
      {!loading && !experts.length ? (
        <div className="card empty-state">
          <span className="empty-icon"><IconUsers size={22} /></span>
          <b>还没有教育专家</b>
          <p className="muted">新建一个，或导入 SKILL.md。</p>
        </div>
      ) : null}
      <div className="ai-teacher-grid">
        {experts.map((expert) => (
          <article className="card ai-teacher-card" key={expert.key}>
            <div className="ai-teacher-head">
              <AIAvatar kind="expert" name={expert.name} builtinKey={expert.builtinKey} avatar={expert.avatar} />
              <div className="grow">
                <div className="ai-teacher-title">
                  <b>{expert.name}</b>
                  <span className="pill">{SOURCE_LABEL[expert.source] || expert.source}</span>
                  <span className="pill pen">v{expert.version || 1}</span>
                </div>
                <p className="ai-teacher-profession">{expert.profession || '教育专家 Agent'}</p>
              </div>
            </div>
            <p className="ai-teacher-desc">{expert.description || '还没有填写简介。'}</p>
            <div className="ai-teacher-assigned-row">
              <span className="ai-teacher-assigned-label">已分配孩子</span>
              <span className="ai-teacher-assigned-list">
                {expert.assignedLearners?.length ? (
                  <>
                    {expert.assignedLearners.slice(0, 5).map((learner) => (
                      <AssignedLearnerChip learner={learner} key={learner.id} />
                    ))}
                    {expert.assignedLearners.length > 5 ? <span className="muted">+{expert.assignedLearners.length - 5}</span> : null}
                  </>
                ) : <span className="muted" style={{ fontSize: '.68rem' }}>还没有分配</span>}
              </span>
              <button type="button" className="btn ghost mini" onClick={() => setAssignTarget(expert)} disabled={assignBusy}>
                管理分配
              </button>
            </div>
            <div className="ai-teacher-actions">
              <button type="button" className="btn ghost mini" onClick={() => openEdit(expert)}>
                <IconPencil size={13} />编辑 Skill
              </button>
            </div>
          </article>
        ))}
      </div>

      {modalOpen ? (
        <Modal
          title={modalMode === 'import' ? '导入专家 Skill' : (modalMode === 'edit' ? '编辑专家 Skill' : '新建教育专家')}
          onClose={() => { if (!busy) setModalOpen(false); }}
          wide
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={busy}
                onClick={() => setModalOpen(false)}>取消</button>
              <button type="button" className="btn pri mini" disabled={busy} onClick={submit}>
                {busy ? '保存中…' : (modalMode === 'import' ? '导入' : '保存')}
              </button>
            </div>
          )}
        >
          <div className="ai-avatar-edit">
            <AIAvatar kind="expert" name={form.name || '教育专家'} builtinKey={target?.builtinKey} avatar={form.avatar} />
            <div className="grow">
              <div className="row" style={{ padding: 0, gap: 6 }}>
                <button type="button" className="btn ghost mini" onClick={() => setCropOpen(true)}>
                  <IconUpload size={13} />{form.avatar ? '更换头像' : '上传头像'}
                </button>
                {form.avatar ? (
                  <button type="button" className="btn ghost danger mini"
                    onClick={() => setForm((cur) => ({ ...cur, avatar: '' }))}>
                    恢复默认图标
                  </button>
                ) : null}
              </div>
              <p className="hint" style={{ margin: '5px 0 0' }}>不上传时使用专家角色默认图标。</p>
            </div>
          </div>
          {modalMode === 'import' ? (
            <>
              <p className="hint" style={{ marginTop: 0 }}>
                支持 SKILL.md、Markdown 或文本文件，也可以直接粘贴内容。导入后成为独立专家 Agent，可继续编辑。
              </p>
              <label className="f"><span>Skill 文件</span>
                <input className="i" type="file" accept=".md,.txt,text/markdown,text/plain"
                  onChange={(e) => readFile(e.target.files?.[0])} />
              </label>
              <label className="f"><span>或粘贴 SKILL.md 内容</span>
                <textarea className="i" rows={14} value={form.content}
                  onChange={(e) => setForm((cur) => ({ ...cur, content: e.target.value }))}
                  placeholder={'---\nname: 学习规划师\ndescription: ...\n---\n\n# 学习规划师\n\n你的任务...'} />
              </label>
              <label className="f"><span>名称（选填）</span>
                <input className="i" value={form.name} maxLength={80}
                  onChange={(e) => setForm((cur) => ({ ...cur, name: e.target.value }))} />
              </label>
            </>
          ) : (
            <>
              <label className="f"><span>专家名称</span>
                <input className="i" value={form.name} maxLength={80}
                  onChange={(e) => setForm((cur) => ({ ...cur, name: e.target.value }))} />
              </label>
              <label className="f"><span>一句话简介</span>
                <input className="i" value={form.description} maxLength={300}
                  onChange={(e) => setForm((cur) => ({ ...cur, description: e.target.value }))} />
              </label>
              <label className="f"><span>Skill 内容（系统提示词）</span>
                <textarea className="i" rows={16} value={form.systemPrompt}
                  onChange={(e) => setForm((cur) => ({ ...cur, systemPrompt: e.target.value }))} />
              </label>
            </>
          )}
          {cropOpen ? (
            <AvatarCrop
              onClose={() => setCropOpen(false)}
              onCropped={(value) => { setForm((cur) => ({ ...cur, avatar: value })); setCropOpen(false); }}
            />
          ) : null}
        </Modal>
      ) : null}

      {assignTarget ? (
        <LearnerAssignModal
          title={`分配「${assignTarget.name}」`}
          learners={learners}
          selectedIds={(assignTarget.assignedLearners || []).map((item) => item.id)}
          note="取消分配后，孩子页会立即隐藏这个专家；已产生的历史对话仍保留。"
          busy={assignBusy}
          onClose={() => { if (!assignBusy) setAssignTarget(null); }}
          onSave={(learnerIds) => applyExpertLearners(assignTarget, learnerIds)}
        />
      ) : null}
    </>
  );
}
