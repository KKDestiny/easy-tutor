import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useUiState } from '../uiState.js';
import {
  ConfirmDialog, Loading, Modal, PageHead, Select, useToast,
} from '../components.jsx';
import {
  IconCheck, IconCode, IconGrip, IconModel, IconPlus, IconRocket,
  IconSettings, IconSparkles, IconTrash,
} from '../icons.jsx';
import AIAppComposer from '../components/AIAppComposer.jsx';

const STATUS = {
  draft: { label: '草稿', cls: 'warn' },
  online: { label: '已上线', cls: 'ok' },
  offline: { label: '已下线', cls: '' },
};

function appStatus(app) {
  return STATUS[app?.status] || STATUS.draft;
}

const TOOL_LABELS = {
  file_read: '读文件',
  file_write: '写文件',
  file_edit: '改文件',
  file_delete: '删文件',
  file_move: '移动文件',
  file_copy: '复制文件',
  file_glob: '找文件',
  file_grep: '搜内容',
  check_app: '自检',
};

const FILE_TOOLS = new Set(['file_read', 'file_write', 'file_edit', 'file_delete', 'file_move', 'file_copy']);

function formatToolMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '';
  return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`;
}

function ToolDiff({ text }) {
  const lines = String(text || '').split('\n').filter((line) => line !== '');
  const [open, setOpen] = useState(false);
  const limit = 6;
  const shown = open ? lines : lines.slice(0, limit);
  const more = lines.length > limit;
  return (
    <div className="ai-tool-diff">
      <pre>
        {shown.map((line, i) => {
          const kind = line.startsWith('+ ')
            ? 'add'
            : line.startsWith('- ')
              ? 'del'
              : line.startsWith('…')
                ? 'meta'
                : 'ctx';
          return <span key={i} className={`ai-diff-${kind}`}>{line}{'\n'}</span>;
        })}
      </pre>
      {more ? (
        <button type="button" className="ai-tool-diff-toggle" onClick={() => setOpen((v) => !v)}>
          {open ? '收起改动' : `展开改动（${lines.length} 行）`}
        </button>
      ) : null}
    </div>
  );
}

/** 一轮生成的工具时间线：状态、目标、耗时、写/改文件 diff；默认收起 */
function ToolTimeline({ tools }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(tools) || !tools.length) return null;
  const fileCount = new Set(
    tools.filter((row) => FILE_TOOLS.has(row.tool) && row.target).map((row) => row.target),
  ).size;
  return (
    <div className="ai-tools">
      <button type="button" className="ai-tools-head" onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        已执行 {tools.length} 个步骤
        {fileCount ? <em>{fileCount} 个文件</em> : null}
      </button>
      {open ? (
        <div className="ai-tools-body">
          {tools.map((row, index) => {
            const status = row.status === 'start' || row.status === 'error' ? row.status : 'ok';
            return (
              <div className="ai-tool-row" key={row.id || `${row.tool}-${index}`}>
                <span className={`ai-tool-state ${status}`} aria-hidden="true">
                  {status === 'start' ? '…' : status === 'error' ? '✕' : '✓'}
                </span>
                <span className="ai-tool-name">{TOOL_LABELS[row.tool] || row.tool || '工具'}</span>
                {row.target ? <code className="ai-tool-target">{row.target}</code> : null}
                {row.ms != null ? <code className="ai-tool-ms">{formatToolMs(row.ms)}</code> : null}
                {(row.tool === 'file_write' || row.tool === 'file_edit') && row.snippet ? (
                  <ToolDiff text={row.snippet} />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(String(text));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* 剪贴板不可用时静默 */
    }
  }
  return (
    <button type="button" className="ai-msg-copy" onClick={copy} title="复制正文">
      {copied ? '已复制' : '复制'}
    </button>
  );
}

function GroupDialog({ groups, onClose, onReload }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(null);

  async function create() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.createAiAppGroup(name.trim());
      setName('');
      await onReload();
      toast('分组已创建');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function rename(g) {
    const next = String(drafts[g.id] ?? g.name).trim();
    if (!next) return;
    setBusy(true);
    try {
      await api.patchAiAppGroup(g.id, next);
      await onReload();
      toast('分组名已更新');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeGroup() {
    if (!remove) return;
    setBusy(true);
    try {
      await api.deleteAiAppGroup(remove.id);
      setRemove(null);
      await onReload();
      toast('分组已删除，应用已移到未分组');
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <Modal title="应用分组" onClose={onClose} footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose}>关闭</button></div>}>
        <div className="ai-group-add">
          <input className="i" value={name} placeholder="新分组名称" maxLength={30} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create(); }} />
          <button className="btn pri mini" onClick={create} disabled={busy || !name.trim()}><IconPlus size={14} />添加</button>
        </div>
        <div className="ai-group-list">
          {groups.map((g) => (
            <div className="ai-group-row" key={g.id}>
              <input
                className="i"
                value={drafts[g.id] ?? g.name}
                onChange={(e) => setDrafts((d) => ({ ...d, [g.id]: e.target.value }))}
              />
              <button className="btn ghost mini" onClick={() => rename(g)} disabled={busy}>保存</button>
              <button className="btn ghost danger mini" onClick={() => setRemove(g)} disabled={busy}><IconTrash size={13} />删除</button>
            </div>
          ))}
          {!groups.length ? <p className="muted">还没有分组。先在上面创建一个。</p> : null}
        </div>
      </Modal>
      {remove ? (
        <ConfirmDialog
          title="删除应用分组"
          message={`删除分组「${remove.name}」？分组内的应用会移到未分组，不会被删除。`}
          confirmText="删除"
          danger
          busy={busy}
          onCancel={() => { if (!busy) setRemove(null); }}
          onConfirm={removeGroup}
        />
      ) : null}
    </>
  );
}

function AppEditor({ app, groups, models, onClose, onSaved }) {
  const toast = useToast();
  const editing = Boolean(app?.id);
  const providers = (models?.providers || []).filter((p) => p.enabled !== false);
  const [name, setName] = useState(app?.name || '');
  const [description, setDescription] = useState(app?.description || '');
  const [groupId, setGroupId] = useState(app?.groupId || '');
  const [learnerVisible, setLearnerVisible] = useState(Boolean(app?.learnerVisible));
  const [providerId, setProviderId] = useState(app?.providerId || '');
  const [model, setModel] = useState(app?.model || '');
  const [busy, setBusy] = useState(false);

  const provider = providers.find((p) => p.id === providerId);
  const modelOptions = [
    { value: '', label: provider ? '跟随供应商默认模型' : '跟随全局默认模型' },
    ...(provider?.models || []).map((m) => ({ value: m.id, label: m.id })),
  ];
  const groupOptions = [{ value: '', label: '未分组' }, ...groups.map((g) => ({ value: g.id, label: g.name }))];
  const providerOptions = [{ value: '', label: '跟随全局默认' }, ...providers.map((p) => ({ value: p.id, label: p.name }))];

  async function save() {
    if (!name.trim()) { toast('请填写应用名称'); return; }
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        description: description.trim(),
        groupId: groupId || null,
        learnerVisible,
        providerId,
        model,
      };
      const out = editing ? await api.patchAiApp(app.id, body) : await api.createAiApp(body);
      onSaved(out);
      toast(editing ? '应用已保存' : '应用已创建');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editing ? '应用设置' : '新建 AI 应用'}
      onClose={() => { if (!busy) onClose(); }}
      footer={<div className="modal-actions"><button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button><button className="btn pri mini" onClick={save} disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>}
    >
      <label className="f"><span>应用名称</span><input className="i" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="例如：古诗飞花令" /></label>
      <label className="f"><span>简介</span><textarea className="i" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} placeholder="管理员和孩子会看到的一句话说明" /></label>
      <div className="field-pair">
        <label className="f"><span>分组</span><Select value={groupId} onChange={setGroupId} options={groupOptions} ariaLabel="应用分组" /></label>
        <label className="f"><span>孩子端</span>
          <span className="ai-visibility-toggle">
            <button type="button" className={`switch${learnerVisible ? ' on' : ''}`} role="switch" aria-checked={learnerVisible} onClick={() => setLearnerVisible((v) => !v)}><span /></button>
            <span>{learnerVisible ? '开放给孩子' : '仅管理员可见'}</span>
          </span>
        </label>
      </div>
      <div className="field-pair">
        <label className="f"><span>供应商</span><Select value={providerId} onChange={(v) => { setProviderId(v); setModel(''); }} options={providerOptions} ariaLabel="应用供应商" /></label>
        <label className="f"><span>模型</span><Select value={model} onChange={setModel} options={modelOptions} disabled={!provider} ariaLabel="应用模型" /></label>
      </div>
      <p className="hint">应用级模型留空时使用「大模型设置」里的全局默认模型。修改后下一轮生成生效。</p>
    </Modal>
  );
}

export default function AIApps() {
  const toast = useToast();
  const [groups, setGroups] = useState([]);
  const [apps, setApps] = useState([]);
  const [query, setQuery] = useState('');
  const [models, setModels] = useState(null);
  const [selId, setSelId] = useUiState('aiapps:selected', null);
  const [detail, setDetail] = useState(null);
  const [messages, setMessages] = useState([]);
  const [versions, setVersions] = useState([]);
  const [previewVersionId, setPreviewVersionId] = useState('');
  const [previewTab, setPreviewTab] = useState('preview');
  const [sourcePath, setSourcePath] = useState('');
  const [sourceContent, setSourceContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editor, setEditor] = useState(null);
  const [groupDialog, setGroupDialog] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const seqRef = useRef(0);
  const msgRef = useRef(null);

  const loadAll = useCallback(async () => {
    const [data, modelData] = await Promise.all([
      api.aiApps().catch((e) => { toast(e.message); return { groups: [], apps: [] }; }),
      api.models().catch(() => null),
    ]);
    setGroups(data.groups || []);
    setApps(data.apps || []);
    setModels(modelData);
    setSelId((cur) => (data.apps || []).some((a) => a.id === cur) ? cur : (data.apps?.[0]?.id || null));
    setLoading(false);
  }, [toast]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const loadApp = useCallback(async (id) => {
    if (!id) return;
    const seq = ++seqRef.current;
    try {
      const [d, m] = await Promise.all([api.aiAppDetail(id), api.aiAppMessages(id)]);
      if (seq !== seqRef.current) return;
      setDetail(d);
      setVersions(d.versions || []);
      setMessages(m.messages || []);
      setPreviewVersionId(d.versions?.[0]?.id || '');
      setPreviewTab('preview');
      setSourcePath('');
      setSourceContent('');
    } catch (e) {
      toast(e.message);
    }
  }, [toast]);

  useEffect(() => {
    setDetail(null);
    setMessages([]);
    setVersions([]);
    if (selId) loadApp(selId);
  }, [selId, loadApp]);

  useEffect(() => {
    if (msgRef.current) msgRef.current.scrollTop = msgRef.current.scrollHeight;
  }, [messages, busy]);

  const app = detail?.app || apps.find((a) => a.id === selId) || null;
  const selectedVersion = versions.find((v) => v.id === previewVersionId) || versions[0] || null;

  useEffect(() => {
    if (previewTab !== 'source' || !app || !selectedVersion) return;
    const path = selectedVersion.files.some((f) => f.path === sourcePath)
      ? sourcePath
      : (selectedVersion.files[0]?.path || '');
    if (!path) { setSourceContent(''); return; }
    if (path !== sourcePath) { setSourcePath(path); return; }
    let alive = true;
    api.aiAppFile(app.id, selectedVersion.id, path)
      .then((out) => { if (alive) setSourceContent(out.content || ''); })
      .catch((e) => { if (alive) toast(e.message); });
    return () => { alive = false; };
  }, [previewTab, app?.id, selectedVersion?.id, sourcePath, toast]);

  async function send(message) {
    const value = String(message || '').trim();
    if (!value || !app || busy) return false;
    setBusy(true);
    setMessages((list) => [...list, { id: `local-${Date.now()}`, role: 'user', content: value, createdAt: new Date().toISOString() }]);
    try {
      const out = await api.aiAppChat(app.id, value);
      await loadAll();
      await loadApp(app.id);
      if (out.version?.id) {
        setPreviewVersionId(out.version.id);
        setPreviewTab('preview');
        toast(`已生成版本 v${out.version.versionNo}`);
      } else {
        toast('已回复');
      }
      return true;
    } catch (e) {
      toast(e.message);
      await loadApp(app.id);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function updateAppConfig(patch) {
    if (!app) return null;
    try {
      const out = await api.patchAiApp(app.id, patch);
      setDetail((cur) => (cur ? { ...cur, app: { ...cur.app, ...out } } : cur));
      setApps((list) => list.map((item) => (item.id === out.id ? { ...item, ...out } : item)));
      return out;
    } catch (e) {
      toast(e.message);
      return null;
    }
  }

  async function deploy(versionId) {
    if (!app) return;
    try {
      await api.deployAiApp(app.id, versionId || selectedVersion?.id);
      await loadAll();
      await loadApp(app.id);
      toast('应用已上线');
    } catch (e) { toast(e.message); }
  }

  async function offline() {
    if (!app) return;
    try {
      await api.offlineAiApp(app.id);
      await loadAll();
      await loadApp(app.id);
      toast('应用已下线');
    } catch (e) { toast(e.message); }
  }

  async function removeApp() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteAiApp(deleteTarget.id);
      setDeleteTarget(null);
      await loadAll();
      toast('应用已删除');
    } catch (e) { toast(e.message); }
    finally { setDeleting(false); }
  }

  function openCreate() {
    setEditor({ id: null, name: '', description: '', groupId: '', learnerVisible: false, providerId: '', model: '' });
  }

  if (loading) return <Loading text="正在读取 AI 应用…" />;

  const keyword = query.trim().toLowerCase();
  const filteredApps = keyword
    ? apps.filter((a) => [a.name, a.description, a.slug].some((v) => String(v || '').toLowerCase().includes(keyword)))
    : apps;
  const groupsWithApps = groups
    .map((g) => ({ ...g, apps: filteredApps.filter((a) => a.groupId === g.id) }))
    .filter((g) => !keyword || g.apps.length > 0);
  const ungrouped = filteredApps.filter((a) => !groups.some((g) => g.id === a.groupId));

  return (
    <>
      <PageHead
        icon={IconSparkles}
        title="AI 应用"
        desc="管理员用自然语言生成网页小应用，预览、部署并开放给孩子使用。生成和部署只在这里进行。"
      >
        <button className="btn ghost mini" onClick={() => setGroupDialog(true)}>管理分组</button>
        <button className="btn pri mini" onClick={openCreate}><IconPlus size={15} />新建应用</button>
      </PageHead>

      <div className="ai-workspace">
        <aside className="ai-applist">
          <div className="ai-applist-head"><b>应用</b><span>{apps.length}</span></div>
          <div className="ai-applist-search">
            <input
              className="i"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索应用"
              aria-label="搜索应用"
            />
          </div>
          <div className="ai-applist-scroll">
            {groupsWithApps.map((g) => (
              <div className="ai-appgroup" key={g.id}>
                <div className="ai-appgroup-name">{g.name}<span>{g.apps.length}</span></div>
                {g.apps.map((a) => (
                  <button key={a.id} className={`ai-appitem${a.id === selId ? ' on' : ''}`} onClick={() => setSelId(a.id)}>
                    <span className="ai-appitem-ic"><IconSparkles size={16} /></span>
                    <span className="ai-appitem-main"><b>{a.name}</b><small>{a.currentVersionNo ? `v${a.currentVersionNo}` : '无版本'}{a.learnerVisible ? ' · 孩子可见' : ''}</small></span>
                    <span className={`pill ${appStatus(a).cls}`}>{appStatus(a).label}</span>
                  </button>
                ))}
              </div>
            ))}
            {ungrouped.length ? (
              <div className="ai-appgroup">
                <div className="ai-appgroup-name">未分组<span>{ungrouped.length}</span></div>
                {ungrouped.map((a) => (
                  <button key={a.id} className={`ai-appitem${a.id === selId ? ' on' : ''}`} onClick={() => setSelId(a.id)}>
                    <span className="ai-appitem-ic"><IconSparkles size={16} /></span>
                    <span className="ai-appitem-main"><b>{a.name}</b><small>{a.currentVersionNo ? `v${a.currentVersionNo}` : '无版本'}{a.learnerVisible ? ' · 孩子可见' : ''}</small></span>
                    <span className={`pill ${appStatus(a).cls}`}>{appStatus(a).label}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {!apps.length ? <div className="ai-empty-side"><p>还没有应用。</p><button className="btn pri mini" onClick={openCreate}><IconPlus size={14} />创建第一个</button></div> : null}
            {apps.length && !filteredApps.length ? <div className="ai-empty-side"><p>没有匹配「{query.trim()}」的应用。</p></div> : null}
          </div>
        </aside>

        <section className="ai-chatpane">
          {!app ? (
            <div className="ai-pane-empty"><IconSparkles size={26} /><b>选择或创建一个 AI 应用</b><p>描述想要的小应用，AI 会生成可预览的网页。</p></div>
          ) : (
            <>
              <div className="ai-chathead">
                <div className="grow">
                  <div className="ai-chat-title"><b>{app.name}</b><span className={`pill ${appStatus(app).cls}`}>{appStatus(app).label}</span>{app.learnerVisible ? <span className="pill pen">孩子可见</span> : null}</div>
                  <div className="muted">{app.description || '还没有简介'}</div>
                </div>
                <button className="btn ghost mini" onClick={() => setEditor(app)}><IconSettings size={14} />设置</button>
                {app.status === 'online' ? (
                  <button className="btn ghost mini" onClick={offline}>下线</button>
                ) : (
                  <button className="btn pri mini" onClick={() => deploy()} disabled={!versions.length}><IconRocket size={14} />部署</button>
                )}
                <button className="btn ghost danger mini" onClick={() => setDeleteTarget(app)}><IconTrash size={14} /></button>
              </div>
              <div className="ai-messages" ref={msgRef}>
                {!messages.length ? (
                  <div className="ai-chat-empty">
                    <span className="ai-chat-empty-ic"><IconSparkles size={22} /></span>
                    <b>从一句话开始</b>
                    <p>例如：做一个给孩子练口算的卡片应用，点击卡片显示答案，支持重新出题。</p>
                  </div>
                ) : null}
                {messages.map((m) => {
                  const v = m.versionId ? versions.find((x) => x.id === m.versionId) : null;
                  return (
                    <div key={m.id} className={`ai-msg ${m.role}`}>
                      <div className="ai-msg-head">
                        <div className="ai-msg-role">{m.role === 'user' ? '管理员' : '助手'}</div>
                        <CopyButton text={m.content} />
                      </div>
                      <div className="ai-msg-body">{m.content}</div>
                      <ToolTimeline tools={m.tools} />
                      {v ? (
                        <button className="ai-version-chip" onClick={() => { setPreviewVersionId(v.id); setPreviewTab('preview'); }}>
                          <IconRocket size={13} />生成版本 v{v.versionNo}<span>{v.fileCount} 个文件</span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                {busy ? <div className="ai-msg assistant"><div className="ai-msg-role">助手</div><div className="ai-msg-body ai-typing">正在生成应用，请稍候…</div></div> : null}
              </div>
              <AIAppComposer
                app={app}
                models={models}
                messages={messages}
                versions={versions}
                busy={busy}
                onSend={send}
                onUpdateApp={updateAppConfig}
              />
            </>
          )}
        </section>

        <aside className="ai-previewpane">
          <div className="ai-preview-tabs">
            {[['preview', '预览', IconRocket], ['source', '源码', IconCode], ['versions', '版本', IconGrip]].map(([key, label, Icon]) => (
              <button key={key} className={previewTab === key ? 'on' : ''} onClick={() => setPreviewTab(key)}><Icon size={14} />{label}</button>
            ))}
          </div>
          {app && versions.length ? (
            <div className="ai-version-bar">
              <span>版本</span>
              <Select
                className="ai-version-select"
                value={selectedVersion?.id || ''}
                onChange={setPreviewVersionId}
                options={versions.map((v) => ({ value: v.id, label: `v${v.versionNo}${v.id === app.currentVersionId ? ' · 已部署' : ''}` }))}
                ariaLabel="预览版本"
                menuWidth={180}
              />
              {previewTab === 'preview' ? <button className="btn pri mini" onClick={() => deploy(selectedVersion.id)}>部署此版本</button> : null}
            </div>
          ) : null}
          {app && previewTab === 'preview' ? (
            selectedVersion ? (
              <iframe
                key={selectedVersion.id}
                className="ai-preview-frame"
                title={`${app.name} 预览`}
                sandbox="allow-scripts allow-forms allow-modals allow-popups"
                src={api.aiAppPreviewUrl(app.id, selectedVersion.id)}
              />
            ) : <div className="ai-pane-empty"><IconRocket size={24} /><b>还没有版本</b><p>在左侧对话里描述应用，生成后即可预览。</p></div>
          ) : null}
          {app && previewTab === 'source' ? (
            selectedVersion ? (
              <div className="ai-sourcepane">
                <div className="ai-filelist">
                  {selectedVersion.files.map((f) => (
                    <button key={f.path} className={sourcePath === f.path ? 'on' : ''} onClick={() => setSourcePath(f.path)}>{f.path}</button>
                  ))}
                </div>
                <pre className="ai-source">{sourceContent || '读取中…'}</pre>
              </div>
            ) : <div className="ai-pane-empty"><b>还没有源码</b></div>
          ) : null}
          {app && previewTab === 'versions' ? (
            <div className="ai-versionlist">
              {versions.map((v) => (
                <div className={`ai-versionrow${v.id === app.currentVersionId ? ' deployed' : ''}`} key={v.id}>
                  <div className="grow"><b>v{v.versionNo}</b><span>{v.fileCount} 个文件 · {new Date(v.createdAt).toLocaleString('zh-CN', { hour12: false })}</span></div>
                  {v.id === app.currentVersionId ? <span className="pill ok"><IconCheck size={12} />已部署</span> : null}
                  <button className="btn ghost mini" onClick={() => { setPreviewVersionId(v.id); setPreviewTab('preview'); }}>预览</button>
                  <button className="btn ghost mini" onClick={() => deploy(v.id)}>部署</button>
                </div>
              ))}
              {!versions.length ? <div className="ai-pane-empty"><b>还没有版本</b></div> : null}
            </div>
          ) : null}
          {!app ? <div className="ai-pane-empty"><IconCode size={24} /><b>预览与源码</b><p>选择应用后在这里查看。</p></div> : null}
        </aside>
      </div>

      {editor ? (
        <AppEditor
          app={editor}
          groups={groups}
          models={models}
          onClose={() => setEditor(null)}
          onSaved={async (saved) => {
            setEditor(null);
            await loadAll();
            setSelId(saved.id);
            await loadApp(saved.id);
          }}
        />
      ) : null}
      {groupDialog ? (
        <GroupDialog
          groups={groups}
          onClose={() => setGroupDialog(false)}
          onReload={loadAll}
        />
      ) : null}
      {deleteTarget ? (
        <ConfirmDialog
          title="删除 AI 应用"
          message={`删除「${deleteTarget.name}」？应用的对话、版本与生成文件会一起删除，且无法恢复。`}
          confirmText="删除"
          danger
          busy={deleting}
          onCancel={() => { if (!deleting) setDeleteTarget(null); }}
          onConfirm={removeApp}
        />
      ) : null}
    </>
  );
}
