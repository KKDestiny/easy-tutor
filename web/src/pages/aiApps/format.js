import { api } from '../../api.js';

export const STATUS = {
  draft: { label: '草稿', cls: 'warn' },
  online: { label: '已上线', cls: 'ok' },
  offline: { label: '已下线', cls: '' },
};

export function statusMeta(app) {
  return STATUS[app?.status] || STATUS.draft;
}

export function normalizeApp(raw) {
  const a = raw || {};
  return {
    id: String(a.id || ''),
    groupId: a.groupId ? String(a.groupId) : null,
    name: a.name || '',
    slug: a.slug || '',
    description: a.description || '',
    status: a.status === 'online' || a.status === 'offline' ? a.status : 'draft',
    learnerVisible: Boolean(a.learnerVisible),
    providerId: a.providerId || '',
    model: a.model || '',
    thinkingLevel: a.thinkingLevel || 'medium',
    currentVersionId: a.currentVersionId || '',
    currentVersionNo: a.currentVersionNo == null ? null : Number(a.currentVersionNo),
    latestVersionNo: a.latestVersionNo == null ? null : Number(a.latestVersionNo),
    messageCount: Number(a.messageCount) || 0,
    coverFile: a.coverFile || '',
    logoFile: a.logoFile || '',
    shareFile: a.shareFile || '',
    startedAt: a.startedAt || null,
    firstMessageAt: a.firstMessageAt || null,
    sessionId: a.sessionId || '',
    access: {
      locked: Boolean(a?.access?.locked),
      passwords: Array.isArray(a?.access?.passwords)
        ? a.access.passwords.map((p) => ({
          id: String(p?.id || ''),
          value: p?.value || '',
          label: p?.label || '',
          expiresAt: p?.expiresAt || null,
        }))
        : [],
    },
    aiNotice: a.aiNotice !== false,
    aiEnabled: a.aiEnabled !== false,
    goal: a.goal || '',
    generating: Boolean(a.generating),
    createdAt: a.createdAt || '',
    updatedAt: a.updatedAt || '',
  };
}

export function normalizeVersion(v) {
  return {
    id: String(v?.id || ''),
    versionNo: Number(v?.versionNo) || 0,
    files: Array.isArray(v?.files)
      ? v.files.map((f) => ({ path: f?.path || '', size: Number(f?.size) || 0 })).filter((f) => f.path)
      : [],
    fileCount: Number(v?.fileCount) || (Array.isArray(v?.files) ? v.files.length : 0),
    reply: v?.reply || '',
    model: v?.model || '',
    createdAt: v?.createdAt || '',
  };
}

export function normalizeMessage(m) {
  return {
    id: String(m?.id || ''),
    role: m?.role === 'user' ? 'user' : 'assistant',
    content: m?.content || '',
    versionId: m?.versionId || '',
    tools: Array.isArray(m?.tools) ? m.tools : [],
    createdAt: m?.createdAt || '',
  };
}

export function assetUrl(app, kind) {
  const file = app?.[`${kind}File`];
  if (!app?.id || !file) return '';
  const base = api.aiAppAssetUrl(app.id, kind);
  return `${base}?v=${encodeURIComponent(app.updatedAt || file)}`;
}

/** 列表缩略图优先用 Logo，没有再用封面。 */
export function thumbUrl(app) {
  return assetUrl(app, 'logo') || assetUrl(app, 'cover');
}

export function hostUrl(app) {
  const key = app?.slug || app?.id;
  return key ? api.aiAppHostUrl(key) : '';
}

export function publicLabel(app) {
  return app?.slug ? `/apps/${app.slug}` : '';
}

export function formatBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '0 B';
  if (v < 1024) return `${v} B`;
  const trim = (s) => (s.endsWith('.0') ? s.slice(0, -2) : s);
  if (v < 1024 * 1024) return `${trim((v / 1024).toFixed(1))} KB`;
  return `${trim((v / (1024 * 1024)).toFixed(1))} MB`;
}

export function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    return true;
  } catch {
    return false;
  }
}

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readJsonFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try { resolve(JSON.parse(String(reader.result || ''))); }
      catch { reject(new Error('文件不是合法的 JSON')); }
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsText(file);
  });
}

/** 图片先缩到合适尺寸再上传：封面 1600 宽、Logo 512 方图、分享背景 1080 宽。 */
export async function shrinkImage(file, kind) {
  const maxWidth = kind === 'logo' ? 512 : kind === 'share' ? 1080 : 1600;
  const maxHeight = kind === 'logo' ? 512 : kind === 'share' ? 1440 : 900;
  if (!/^image\//.test(String(file?.type || ''))) return file;
  if (file.size <= 900 * 1024) return file;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9));
  if (!blob) return file;
  const ext = 'webp';
  return new File([blob], `${kind}-${Date.now()}.${ext}`, { type: 'image/webp' });
}
