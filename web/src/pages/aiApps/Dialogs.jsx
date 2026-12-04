import React, { useEffect, useRef, useState } from 'react';
import { qrcode } from 'qrcode-generator';
import { api } from '../../api.js';
import { Modal, ConfirmDialog, Select, useToast } from '../../components.jsx';
import {
  IconCheck, IconClock, IconCopy, IconDownload, IconImage, IconLock, IconPlus,
  IconRocket, IconSparkles, IconTrash,
} from '../../icons.jsx';
import { fmtInt, shortTokens } from '../../usageFormat.js';
import {
  assetUrl, copyText, formatBytes, formatDateTime, formatTime, normalizeVersion,
  shrinkImage,
} from './format.js';
import { canvasToFile, drawCover, drawLogo, drawShareBg } from './coverCanvas.js';

/* ---------------- 单字段编辑：改名 / 简介 ---------------- */
export function AppFieldDialog({
  title, label, initialValue = '', multiline = false, maxLength = 60,
  busy = false, placeholder = '', onSubmit, onClose,
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus?.();
    inputRef.current?.select?.();
  }, []);

  const trimmed = value.trim();
  const canSave = !busy && trimmed && trimmed !== String(initialValue || '').trim();

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <span className="apps-count">{value.length}/{maxLength}</span>
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" onClick={() => canSave && onSubmit(trimmed)} disabled={!canSave}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <label className="f">
        <span>{label}</span>
        {multiline ? (
          <textarea
            ref={inputRef}
            className="i"
            value={value}
            maxLength={maxLength}
            rows={4}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
          />
        ) : (
          <input
            ref={inputRef}
            className="i"
            value={value}
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') canSave && onSubmit(trimmed); }}
          />
        )}
      </label>
    </Modal>
  );
}

/* ---------------- 创建 / 应用设置 ---------------- */
export function AppSettingsDialog({ app = null, groups = [], models = null, busy = false, onClose, onSaved }) {
  const toast = useToast();
  const editing = Boolean(app?.id);
  const providers = (models?.providers || []).filter((p) => p.enabled !== false);
  const [name, setName] = useState(app?.name || '');
  const [description, setDescription] = useState(app?.description || '');
  const [groupId, setGroupId] = useState(app?.groupId || '');
  const [learnerVisible, setLearnerVisible] = useState(Boolean(app?.learnerVisible));
  const [providerId, setProviderId] = useState(app?.providerId || '');
  const [model, setModel] = useState(app?.model || '');
  const [thinkingLevel, setThinkingLevel] = useState(app?.thinkingLevel || 'medium');
  const [saving, setSaving] = useState(false);

  const provider = providers.find((p) => p.id === providerId);
  const modelOptions = [
    { value: '', label: provider ? '跟随供应商默认模型' : '跟随全局默认模型' },
    ...(provider?.models || []).map((m) => ({ value: m.id, label: m.id })),
  ];
  const groupOptions = [{ value: '', label: '未分组' }, ...groups.map((g) => ({ value: g.id, label: g.name }))];
  const providerOptions = [{ value: '', label: '跟随全局默认' }, ...providers.map((p) => ({ value: p.id, label: p.name }))];

  async function save() {
    if (!name.trim()) { toast('请填写应用名称'); return; }
    setSaving(true);
    try {
      const body = {
        name: name.trim(),
        description: description.trim(),
        groupId: groupId || null,
        learnerVisible,
        providerId,
        model,
        thinkingLevel,
      };
      const out = editing ? await api.patchAiApp(app.id, body) : await api.createAiApp(body);
      toast(editing ? '应用已保存' : '应用已创建');
      onSaved?.(out);
    } catch (e) {
      toast(e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={editing ? '应用设置' : '新建 AI 应用'}
      onClose={() => { if (!saving) onClose?.(); }}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={saving}>取消</button>
          <button type="button" className="btn pri mini" onClick={save} disabled={saving || busy}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <label className="f"><span>应用名称</span>
        <input className="i" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="例如：古诗飞花令" />
      </label>
      <label className="f"><span>简介</span>
        <textarea className="i" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} placeholder="管理员和孩子会看到的一句话说明" />
      </label>
      <div className="field-pair">
        <label className="f"><span>分组</span>
          <Select value={groupId} onChange={setGroupId} options={groupOptions} ariaLabel="应用分组" />
        </label>
        <label className="f"><span>孩子端</span>
          <span className="ai-visibility-toggle">
            <button type="button" className={`switch${learnerVisible ? ' on' : ''}`} role="switch" aria-checked={learnerVisible} onClick={() => setLearnerVisible((v) => !v)}><span /></button>
            <span>{learnerVisible ? '开放给孩子' : '仅管理员可见'}</span>
          </span>
        </label>
      </div>
      <div className="field-pair">
        <label className="f"><span>供应商</span>
          <Select value={providerId} onChange={(v) => { setProviderId(v); setModel(''); }} options={providerOptions} ariaLabel="应用供应商" />
        </label>
        <label className="f"><span>模型</span>
          <Select value={model} onChange={setModel} options={modelOptions} disabled={!provider} ariaLabel="应用模型" />
        </label>
      </div>
      <label className="f"><span>思考档</span>
        <Select
          value={thinkingLevel}
          onChange={setThinkingLevel}
          options={[
            { value: 'off', label: '关' }, { value: 'minimal', label: '最低' }, { value: 'low', label: '低' },
            { value: 'medium', label: '中' }, { value: 'high', label: '高' },
          ]}
          ariaLabel="思考档"
        />
      </label>
      <p className="hint">应用级模型留空时使用「大模型设置」里的全局默认模型。修改后下一轮生成生效。</p>
    </Modal>
  );
}

/* ---------------- 修改创建时间 ---------------- */
function toLocalInput(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AppTimeDialog({ app, busy = false, onSubmit, onClose }) {
  const fallback = app?.firstMessageAt || app?.createdAt || new Date().toISOString();
  const [useDefault, setUseDefault] = useState(!app?.startedAt);
  const [value, setValue] = useState(toLocalInput(app?.startedAt || fallback));

  return (
    <Modal
      title="修改创建时间"
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button
            type="button"
            className="btn pri mini"
            disabled={busy || (!useDefault && !value)}
            onClick={() => {
              if (useDefault) { onSubmit?.({ startedAt: null }); return; }
              const d = new Date(value);
              if (!Number.isNaN(d.getTime())) onSubmit?.({ startedAt: d.toISOString() });
            }}
          >
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <p className="apps-dialog-sub">{app?.name || '未命名应用'}</p>
      <label className="f"><span>创建时间</span>
        <input type="datetime-local" className="i" value={value} disabled={useDefault || busy} onChange={(e) => setValue(e.target.value)} />
      </label>
      <label className="apps-check">
        <input type="checkbox" checked={useDefault} disabled={busy} onChange={(e) => {
          setUseDefault(e.target.checked);
          if (e.target.checked) setValue(toLocalInput(fallback));
        }} />
        <span>
          使用默认（第一次对话时间）
          <em>{fallback ? formatDateTime(fallback) : '还没有对话'}</em>
        </span>
      </label>
    </Modal>
  );
}

/* ---------------- 修改地址 ---------------- */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

export function AppSlugDialog({ app, busy = false, onSubmit, onClose }) {
  const [value, setValue] = useState(app?.slug || '');
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.select?.(); }, []);
  const next = value.trim().toLowerCase();
  const changed = next !== (app?.slug || '');
  const valid = SLUG_RE.test(next);
  const canSave = !busy && changed && valid;

  return (
    <Modal
      title="修改地址"
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" disabled={!canSave}
            onClick={() => onSubmit?.({ slug: next })}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <p className="apps-dialog-sub">{app?.name || '未命名应用'}</p>
      <label className="f"><span>地址标识</span>
        <span className="apps-slug-field">
          <span className="apps-slug-prefix">/api/ai-apps/</span>
          <input
            ref={inputRef}
            className="i"
            value={value}
            maxLength={41}
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && canSave) onSubmit?.({ slug: next }); }}
          />
        </span>
      </label>
      {!next ? <p className="hint">填一个地址标识</p> : !valid ? (
        <p className="hint mark">只能用 2-41 位小写字母、数字、连字符，且以字母或数字开头</p>
      ) : changed ? (
        <p className="hint">新地址：{next}</p>
      ) : null}
      <p className="hint">改地址不会搬动应用文件；旧地址会立即失效。</p>
    </Modal>
  );
}

/* ---------------- 封面 / Logo / 分享背景 ---------------- */
const IMAGE_KINDS = [
  { id: 'cover', label: '封面', hint: '列表与分享卡片，建议 1200×630' },
  { id: 'logo', label: 'Logo', hint: '方形头像，建议 512×512' },
  { id: 'share', label: '分享背景', hint: '二维码海报底图，建议 1080×1440' },
];

/** 从封面图采样四种颜色，给分享背景当配色锚点 */
async function samplePalette(url) {
  if (!url) return null;
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
    const size = 24;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;
    const hex = (r, g, b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    let sr = 0; let sg = 0; let sb = 0; let n = 0;
    let dark = [1e9, null]; let light = [-1, null]; let sat = [-1, null];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      sr += r; sg += g; sb += b; n += 1;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum < dark[0]) dark = [lum, hex(r, g, b)];
      if (lum > light[0]) light = [lum, hex(r, g, b)];
      const s = Math.max(r, g, b) - Math.min(r, g, b);
      if (s > sat[0]) sat = [s, hex(r, g, b)];
    }
    if (!n) return null;
    return {
      bgFrom: dark[1],
      bgTo: hex(Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)),
      accent: sat[1],
      titleColor: light[1],
    };
  } catch {
    return null;
  }
}

export function AppCoverDialog({ app, busy = false, onSubmit, onRemove, onClose }) {
  const [kind, setKind] = useState('cover');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [designing, setDesigning] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [design, setDesign] = useState(null);
  const inputRef = useRef(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const current = assetUrl(app, kind);
  const meta = IMAGE_KINDS.find((k) => k.id === kind) || IMAGE_KINDS[0];

  const pick = (picked) => {
    setError('');
    if (!picked) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(picked.type)) {
      setError('只支持 png / jpg / webp / gif 图片');
      return;
    }
    if (picked.size > 8 * 1024 * 1024) {
      setError('图片请控制在 8MB 以内');
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
  };

  const submit = async () => {
    if (!file || working || busy) return;
    setWorking(true);
    setError('');
    try {
      const ready = await shrinkImage(file, kind);
      if (ready.size > 2 * 1024 * 1024) throw new Error('压缩后仍超过 2MB，请换一张更小的图片');
      await onSubmit(ready, kind);
    } catch (e) {
      setError(e.message || '上传失败');
    } finally {
      setWorking(false);
    }
  };

  /** 模型只出设计 JSON，真正出图在浏览器 canvas 里完成，不依赖图像生成 API。 */
  const generateDesign = async () => {
    if (!app?.id || designing || working) return;
    setDesigning(true);
    setError('');
    try {
      const palette = kind === 'share' ? await samplePalette(assetUrl(app, 'cover')) : null;
      const out = await api.generateAiAppCoverDesign(app.id, {
        kind,
        prompt: prompt.trim(),
        ...(palette ? { palette } : {}),
      });
      const nextDesign = out?.design || out;
      if (!nextDesign) throw new Error('模型没有返回设计');
      const canvas = document.createElement('canvas');
      if (kind === 'logo') drawLogo(canvas, nextDesign, app?.name || '');
      else if (kind === 'share') drawShareBg(canvas, nextDesign);
      else drawCover(canvas, nextDesign);
      const suffix = kind === 'logo' ? 'logo' : kind === 'share' ? 'share' : 'cover';
      const generated = await canvasToFile(canvas, `${String(app.name || 'app').slice(0, 20)}-${suffix}.png`);
      if (preview) URL.revokeObjectURL(preview);
      setDesign(nextDesign);
      setFile(generated);
      setPreview(URL.createObjectURL(generated));
    } catch (e) {
      setError(e.message || 'AI 生成失败，请重试或换一个模型');
    } finally {
      setDesigning(false);
    }
  };

  return (
    <Modal
      title="封面与 Logo"
      onClose={() => { if (!working) onClose?.(); }}
      footer={(
        <div className="modal-actions">
          {current ? (
            <button type="button" className="btn ghost danger mini" disabled={working || busy}
              onClick={() => onRemove?.(kind)}>
              <IconTrash size={13} />移除当前图
            </button>
          ) : null}
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={working}>取消</button>
          <button type="button" className="btn pri mini" disabled={!file || working || busy} onClick={submit}>
            {working ? '上传中…' : '保存'}
          </button>
        </div>
      )}
    >
      <p className="apps-dialog-sub">{app?.name || '未命名应用'}</p>
      <div className="apps-cover-tabs">
        {IMAGE_KINDS.map((k) => (
          <button
            type="button"
            key={k.id}
            className={kind === k.id ? 'on' : ''}
            disabled={working}
            onClick={() => { setKind(k.id); setFile(null); setPreview(''); setError(''); }}
          >
            {k.label}
          </button>
        ))}
      </div>
      <p className="hint">{meta.hint}</p>

      <div className="apps-cover-stage">
        {preview || current ? (
          <img src={preview || current} alt={`${meta.label}预览`} />
        ) : (
          <span className="apps-cover-empty"><IconImage size={28} />还没有{meta.label}</span>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }}
      />
      <div className="apps-cover-ai">
        <input
          className="i"
          value={prompt}
          maxLength={300}
          placeholder="AI 生成要求（可选）：例如 深蓝紫色、孩子口算主题、右上角放一个放大镜"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') generateDesign(); }}
        />
        <button type="button" className="btn pri mini" onClick={generateDesign} disabled={designing || working}>
          <IconSparkles size={13} />{designing ? '生成中…' : 'AI 生成'}
        </button>
      </div>
      <div className="apps-cover-actions">
        <button type="button" className="btn ghost mini" onClick={() => inputRef.current?.click()} disabled={working || designing}>
          <IconImage size={14} />选择图片
        </button>
        {file ? <span className="apps-cover-file">{file.name} · {formatBytes(file.size)}</span> : null}
      </div>
      {design ? (
        <p className="hint">
          已生成：{design.layout === 'center' ? '居中' : design.layout === 'right' ? '右对齐' : '左对齐'}
          {' · '}{design.pattern === 'none' ? '纯色背景' : design.pattern}
          {design.glyph ? ` · 元素 ${design.glyph}` : ''}
        </p>
      ) : (
        <p className="hint">让模型出一份设计稿，再用 canvas 画成图片；不需要图像生成模型。</p>
      )}
      {error ? <p className="hint mark">{error}</p> : null}
    </Modal>
  );
}

/* ---------------- 版本管理 ---------------- */
export function VersionManagerModal({
  app, versions = [], deployedVersionId, busy = false,
  onCreateVersion, onDeployVersion, onDeleteVersion, onPreviewVersion, onClose,
}) {
  const latestNo = versions[0]?.versionNo ?? 0;
  const [pendingDelete, setPendingDelete] = useState(null);
  return (
    <>
      <Modal title="版本管理" onClose={onClose} wide
        footer={(
          <div className="modal-actions">
            <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
            <button type="button" className="btn pri mini" disabled={busy || !versions.length} onClick={onCreateVersion}>
              <IconPlus size={14} />新建版本
            </button>
          </div>
        )}
      >
        <p className="hint">
          「{app?.name || '当前应用'}」的最新版本 v{latestNo || '—'} 是工作副本；新建版本会复制一份，留出回滚点。
        </p>
        <div className="apps-version-list">
          {versions.map((v) => {
            const isLive = v.id === deployedVersionId;
            const total = v.files.reduce((s, f) => s + f.size, 0);
            return (
              <div className={`apps-version-row${isLive ? ' is-live' : ''}`} key={v.id}>
                <span className="apps-version-no">v{v.versionNo}</span>
                <span className="apps-version-meta">
                  {v.fileCount} 个文件 · {formatBytes(total)} · {formatTime(v.createdAt)}
                </span>
                {v.versionNo === latestNo ? <span className="pill pen">最新</span> : null}
                {isLive ? <span className="pill ok">线上</span> : null}
                <span className="apps-version-grow" />
                <button type="button" className="btn ghost mini" onClick={() => onPreviewVersion?.(v)}>预览</button>
                <button type="button" className="btn ghost mini" disabled={busy || isLive} onClick={() => onDeployVersion?.(v)}>
                  {isLive ? '已部署' : '部署'}
                </button>
                <button type="button" className="btn ghost danger mini"
                  disabled={busy || isLive || versions.length <= 1}
                  title={isLive ? '线上正在用的版本不能删' : '删除这一版'}
                  onClick={() => setPendingDelete(v)}>
                  删除
                </button>
              </div>
            );
          })}
          {!versions.length ? <p className="apps-empty">还没有版本，先在对话里生成一版。</p> : null}
        </div>
      </Modal>
      {pendingDelete ? (
        <ConfirmDialog
          title="删除版本"
          message={`删除 v${pendingDelete.versionNo}？这一版的文件会被删掉，不可恢复。`}
          confirmText="删除"
          danger
          busy={busy}
          onCancel={() => { if (!busy) setPendingDelete(null); }}
          onConfirm={() => { onDeleteVersion?.(pendingDelete); setPendingDelete(null); }}
        />
      ) : null}
    </>
  );
}

/* ---------------- 对话数据 ---------------- */
export function ConversationDataDialog({ app, onChanged, onNewSession, onClose }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState('');
  const [armed, setArmed] = useState('');

  const load = () => {
    api.aiAppConversationStats(app.id)
      .then(setStats)
      .catch((e) => setError(e.message || '读取失败'));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [app.id]);

  const purge = async (payload, label) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.clearAiAppMessages(app.id, payload?.before || '');
      setArmed('');
      setStats(await api.aiAppConversationStats(app.id));
      onChanged?.(`${label}完成：已删除 ${res?.deleted ?? 0} 条消息`);
    } catch (e) {
      setError(e.message || '清理失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="对话数据" onClose={onClose}
      footer={<div className="modal-actions"><button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>关闭</button></div>}
    >
      <p className="apps-dialog-sub">应用：{app.name || '未命名应用'}</p>
      {error ? <p className="hint mark">{error}</p> : null}
      {stats ? (
        <table className="apps-stat-table">
          <tbody>
            <tr><td>消息</td><td className="num">{stats.messages.count} 条</td><td className="num">{formatBytes(stats.messages.bytes)}</td></tr>
            <tr><td>附件</td><td className="num">{stats.attachments.count} 个</td><td className="num">{formatBytes(stats.attachments.bytes)}</td></tr>
            <tr><td>时间范围</td><td colSpan={2}>{stats.firstAt ? formatDateTime(stats.firstAt) : '—'} ~ {stats.lastAt ? formatDateTime(stats.lastAt) : '—'}</td></tr>
          </tbody>
        </table>
      ) : <p className="hint">读取中…</p>}
      <p className="hint">清理会删掉对话记录：AI 会「失忆」，之后的对话不再记得之前的内容；应用文件、版本和 Token 用量统计不受影响。</p>
      <div className="apps-conv-actions">
        <button type="button" className="btn ghost mini" disabled={busy}
          title="历史记录保留可回看，但 AI 从零开始"
          onClick={() => onNewSession?.()}>
          开启新会话（保留记录）
        </button>
        <button type="button" className={`btn ghost mini${armed === 'all' ? ' danger' : ''}`}
          disabled={busy || !stats?.messages.count}
          onClick={() => {
            if (armed !== 'all') { setArmed('all'); return; }
            purge({}, '清空');
          }}
          onBlur={() => armed === 'all' && setArmed('')}>
          {armed === 'all' ? '确认清空全部？' : '清空全部对话'}
        </button>
      </div>
      <div className="apps-conv-actions">
        <input type="date" className="i apps-conv-date" value={before}
          max={new Date().toISOString().slice(0, 10)}
          onChange={(e) => setBefore(e.target.value)} />
        <button type="button" className={`btn ghost mini${armed === 'date' ? ' danger' : ''}`}
          disabled={busy || !before}
          onClick={() => {
            if (armed !== 'date') { setArmed('date'); return; }
            purge({ before: new Date(`${before}T23:59:59`).toISOString() }, '按日期删除');
          }}
          onBlur={() => armed === 'date' && setArmed('')}>
          {armed === 'date' ? '确认删除？' : '删除该日期之前'}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- Token 用量 ---------------- */
export function UsageDialog({ app, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState(30);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    api.usageEntity({ scope: 'app', refId: app.id, days })
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.message || '读取失败'); });
    return () => { alive = false; };
  }, [app.id, days]);

  const total = data?.total || {};
  const daily = (data?.daily || []).slice(-14);

  return (
    <Modal title={`Token 用量 · ${app.name || '应用'}`} onClose={onClose} wide>
      <div className="apps-usage-range">
        {[7, 30, 90].map((n) => (
          <button type="button" key={n} className={`btn ghost mini${days === n ? ' on' : ''}`} onClick={() => setDays(n)}>
            近 {n} 天
          </button>
        ))}
      </div>
      {error ? <p className="hint mark">{error}</p> : null}
      {!data && !error ? <p className="hint">读取中…</p> : null}
      {data ? (
        <>
          <div className="apps-usage-cards">
            <div><i>总 Token</i><b>{shortTokens(total.totalTokens)}</b><em>输入 {shortTokens(total.promptTokens)} · 输出 {shortTokens(total.completionTokens)}</em></div>
            <div><i>调用次数</i><b>{fmtInt(total.calls)}</b><em>失败 {fmtInt(total.errors)} 次</em></div>
            <div><i>近 {days} 天</i><b>{shortTokens(daily.reduce((s, d) => s + d.totalTokens, 0))}</b><em>{daily.filter((d) => d.totalTokens).length} 天有消耗</em></div>
          </div>
          <h4 className="apps-usage-title">每日消耗</h4>
          {daily.length ? (
            <div className="apps-usage-bars">
              {daily.map((d) => {
                const max = Math.max(...daily.map((x) => x.totalTokens), 1);
                return (
                  <span key={d.day} title={`${d.day}：${fmtInt(d.totalTokens)} tokens / ${d.calls} 次`}>
                    <i style={{ height: `${Math.max(3, Math.round((d.totalTokens / max) * 60))}px` }} />
                    <em>{String(d.day).slice(5)}</em>
                  </span>
                );
              })}
            </div>
          ) : <p className="hint">最近 {days} 天没有消耗。</p>}
          {(data.models || []).length ? (
            <>
              <h4 className="apps-usage-title">按模型</h4>
              <table className="apps-stat-table">
                <thead><tr><th>模型</th><th className="num">Token</th><th className="num">次数</th></tr></thead>
                <tbody>
                  {data.models.map((m, i) => (
                    <tr key={`${m.providerId}-${m.model}-${i}`}>
                      <td>{m.providerName} / {m.model}</td>
                      <td className="num">{shortTokens(m.totalTokens)}</td>
                      <td className="num">{fmtInt(m.calls)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}

/* ---------------- 访问密码 ---------------- */
export function AppPasswordDialog({ app, busy = false, onSubmit, onClose }) {
  const [rows, setRows] = useState(() => (
    (app?.access?.passwords || []).length
      ? app.access.passwords.map((p) => ({ ...p }))
      : [{ id: '', value: '', label: '', expiresAt: null }]
  ));

  const update = (index, patch) => setRows((list) => list.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const valid = rows.some((row) => String(row.value || '').trim());

  return (
    <Modal
      title="管理访问密码"
      onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" disabled={busy || !valid}
            onClick={() => onSubmit?.(rows.map((row) => ({
              ...row,
              value: String(row.value || '').trim(),
              label: String(row.label || '').trim(),
            })))}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      )}
    >
      <p className="apps-dialog-sub">{app?.name || '未命名应用'}</p>
      <p className="hint">加锁后，打开应用地址需要输入这里的任意一个密码。留空的行不会保存。</p>
      <div className="apps-pwd-list">
        {rows.map((row, index) => (
          <div className="apps-pwd-row" key={row.id || index}>
            <input className="i" value={row.value} placeholder="访问密码" maxLength={80}
              onChange={(e) => update(index, { value: e.target.value })} />
            <input className="i" value={row.label} placeholder="备注（可选）" maxLength={40}
              onChange={(e) => update(index, { label: e.target.value })} />
            <input className="i apps-pwd-date" type="date" value={row.expiresAt ? String(row.expiresAt).slice(0, 10) : ''}
              onChange={(e) => update(index, { expiresAt: e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : null })} />
            <button type="button" className="btn ghost danger mini" disabled={busy || rows.length <= 1}
              onClick={() => setRows((list) => list.filter((_, i) => i !== index))}>删除</button>
          </div>
        ))}
      </div>
      <button type="button" className="btn ghost mini" disabled={busy}
        onClick={() => setRows((list) => [...list, { id: '', value: '', label: '', expiresAt: null }])}>
        <IconPlus size={13} />添加密码
      </button>
    </Modal>
  );
}

export function AppLockResultDialog({ app, password, onClose }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal title="应用已加锁" onClose={onClose}
      footer={<div className="modal-actions"><button type="button" className="btn pri mini" onClick={onClose}>知道了</button></div>}
    >
      <p className="apps-dialog-sub">{app?.name || '未命名应用'}</p>
      <p>已自动生成访问密码，请保存好；关闭后也可以在「管理密码」里查看或修改。</p>
      <div className="apps-lock-password">
        <code>{password}</code>
        <button type="button" className="btn ghost mini" onClick={async () => {
          const ok = await copyText(password);
          if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1200); }
        }}>
          <IconCopy size={13} />{copied ? '已复制' : '复制'}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- 分享二维码 ---------------- */
const SHARE_W = 540;
const SHARE_H = 720;

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function ShareDialog({ app, url, passwords = [], onClose }) {
  const canvasRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [pwd, setPwd] = useState(passwords[0]?.value || '');
  const [showDomain, setShowDomain] = useState(true);
  const [showIntro, setShowIntro] = useState(true);
  const [qrStyle, setQrStyle] = useState('classic');
  const finalUrl = pwd ? `${url}${url.includes('?') ? '&' : '?'}pwd=${encodeURIComponent(pwd)}` : url;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !finalUrl) return undefined;
    let cancelled = false;

    (async () => {
      const bgUrl = assetUrl(app, 'share') || assetUrl(app, 'cover');
      const photo = await loadImage(bgUrl);
      if (cancelled) return;

      const qr = qrcode(0, 'M');
      qr.addData(String(finalUrl));
      qr.make();
      const count = qr.getModuleCount();
      const ctx = canvas.getContext('2d');
      const scale = 2;
      canvas.width = SHARE_W * scale;
      canvas.height = SHARE_H * scale;
      ctx.scale(scale, scale);

      if (photo) {
        const fit = Math.max(SHARE_W / photo.width, SHARE_H / photo.height);
        const dw = photo.width * fit;
        const dh = photo.height * fit;
        ctx.drawImage(photo, (SHARE_W - dw) / 2, (SHARE_H - dh) / 2, dw, dh);
        ctx.fillStyle = 'rgba(10, 16, 22, .35)';
        ctx.fillRect(0, 0, SHARE_W, SHARE_H);
      } else {
        const bg = ctx.createLinearGradient(0, 0, SHARE_W, SHARE_H);
        bg.addColorStop(0, '#f3f5f7');
        bg.addColorStop(1, '#e4edf4');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, SHARE_W, SHARE_H);
      }

      ctx.fillStyle = photo ? 'rgba(255,255,255,.93)' : '#ffffff';
      ctx.strokeStyle = '#dce3e9';
      ctx.lineWidth = 1;
      const cardX = 46;
      const cardY = 54;
      const cardW = SHARE_W - 92;
      const cardH = SHARE_H - 108;
      const r = 22;
      ctx.beginPath();
      ctx.moveTo(cardX + r, cardY);
      ctx.arcTo(cardX + cardW, cardY, cardX + cardW, cardY + cardH, r);
      ctx.arcTo(cardX + cardW, cardY + cardH, cardX, cardY + cardH, r);
      ctx.arcTo(cardX, cardY + cardH, cardX, cardY, r);
      ctx.arcTo(cardX, cardY, cardX + cardW, cardY, r);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#18222d';
      ctx.font = '600 24px "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(app?.name || 'AI 应用').slice(0, 18), SHARE_W / 2, 112);

      ctx.fillStyle = '#5f6c79';
      ctx.font = '13px "PingFang SC", "Noto Sans SC", sans-serif';
      if (showIntro) {
        const desc = String(app?.description || '扫码打开应用').slice(0, 42);
        ctx.fillText(desc, SHARE_W / 2, 140);
      }

      const qrSize = 300;
      const qrX = (SHARE_W - qrSize) / 2;
      const qrY = 182;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(qrX - 14, qrY - 14, qrSize + 28, qrSize + 28);
      const cell = qrSize / count;
      ctx.fillStyle = '#18222d';
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (!qr.isDark(row, col)) continue;
          const x = qrX + col * cell;
          const y = qrY + row * cell;
          if (qrStyle === 'dot') {
            ctx.beginPath();
            ctx.arc(x + cell / 2, y + cell / 2, Math.max(1, cell * 0.42), 0, Math.PI * 2);
            ctx.fill();
          } else if (qrStyle === 'rounded') {
            const r = cell * 0.28;
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.arcTo(x + cell, y, x + cell, y + cell, r);
            ctx.arcTo(x + cell, y + cell, x, y + cell, r);
            ctx.arcTo(x, y + cell, x, y, r);
            ctx.arcTo(x, y, x + cell, y, r);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.fillRect(x, y, Math.ceil(cell), Math.ceil(cell));
          }
        }
      }

      if (showDomain) {
        ctx.fillStyle = '#5f6c79';
        ctx.font = '12px "SF Mono", Menlo, monospace';
        const link = app?.slug ? `/apps/${app.slug}` : '扫码打开应用';
        ctx.fillText(link, SHARE_W / 2, qrY + qrSize + 52);
      }
      ctx.fillStyle = '#66727e';
      ctx.font = '11px "PingFang SC", "Noto Sans SC", sans-serif';
      ctx.fillText('扫码打开 · 由易生花生成', SHARE_W / 2, cardY + cardH - 28);
    })();

    return () => { cancelled = true; };
  }, [app, finalUrl, showDomain, showIntro, qrStyle]);

  const download = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${String(app?.name || 'ai-app').slice(0, 20)}-share.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <Modal title="分享二维码" onClose={onClose}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={async () => {
            const ok = await copyText(finalUrl);
            if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1200); }
          }}>
            <IconCopy size={13} />{copied ? '已复制' : '复制地址'}
          </button>
          <button type="button" className="btn pri mini" onClick={download}>
            <IconDownload size={13} />下载二维码
          </button>
        </div>
      )}
    >
      {passwords.length ? (
        <label className="f"><span>访问密码</span>
          <Select
            value={pwd}
            onChange={setPwd}
            options={passwords.map((p) => ({ value: p.value, label: p.label ? `${p.value}（${p.label}）` : p.value }))}
            ariaLabel="选择访问密码"
          />
        </label>
      ) : null}
      <div className="apps-share-options">
        <label className="apps-share-check">
          <input type="checkbox" checked={showDomain} onChange={(e) => setShowDomain(e.target.checked)} />
          显示域名
        </label>
        <label className="apps-share-check">
          <input type="checkbox" checked={showIntro} onChange={(e) => setShowIntro(e.target.checked)} />
          显示简介
        </label>
        <span className="apps-share-qrstyles">
          {[['classic', '经典'], ['dot', '圆点'], ['rounded', '圆角']].map(([id, label]) => (
            <button type="button" key={id} className={`apps-share-qrstyle${qrStyle === id ? ' on' : ''}`}
              onClick={() => setQrStyle(id)}>{label}</button>
          ))}
        </span>
      </div>
      <canvas ref={canvasRef} className="apps-share-canvas" />
      <p className="apps-share-url">{finalUrl}</p>
    </Modal>
  );
}

/* ---------------- 导入数据确认 ---------------- */
export function ImportDataDialog({ app, file, busy = false, onConfirm, onClose }) {
  return (
    <Modal title="导入应用数据" onClose={() => !busy && onClose?.()}
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" onClick={onConfirm} disabled={busy}>
            {busy ? '导入中…' : '开始导入'}
          </button>
        </div>
      )}
    >
      <p className="apps-dialog-sub">目标应用：{app?.name || '未命名应用'}</p>
      <p>文件：<b>{file?.name || '未选择'}</b>（{formatBytes(file?.size || 0)}）</p>
      <p className="hint">导入会先清空该应用当前全部对话，再写入文件里的消息记录；版本与应用文件不受影响。</p>
    </Modal>
  );
}
