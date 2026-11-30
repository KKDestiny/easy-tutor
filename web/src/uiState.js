import { useEffect, useState } from 'react';

/**
 * 页面级 UI 状态（导航、页签、筛选条件）按标签页保存。
 * 刷新页面后 sessionStorage 仍在，但不同标签页之间不会互相覆盖。
 */
const PREFIX = 'et_ui_v1:';

function store() {
  try { return window.sessionStorage; } catch { return null; }
}

function normalizeKey(key) {
  return `${PREFIX}${String(key || '')}`;
}

export function readUiState(key, fallback) {
  if (!key) return fallback;
  try {
    const raw = store()?.getItem(normalizeKey(key));
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeUiState(key, value) {
  if (!key) return;
  try {
    store()?.setItem(normalizeKey(key), JSON.stringify(value));
  } catch {
    /* 隐私模式或存储已满时不影响页面使用 */
  }
}

export function clearUiState(key) {
  if (!key) return;
  try { store()?.removeItem(normalizeKey(key)); } catch { /* ignore */ }
}

/**
 * 与 useState 用法一致，额外在刷新后从 sessionStorage 恢复。
 * validate 用于丢弃已经失效的值；initial 可以是值或函数。
 */
export function useUiState(key, initial, { validate, enabled = true } = {}) {
  const fallback = () => (typeof initial === 'function' ? initial() : initial);
  const [value, setValue] = useState(() => {
    const saved = readUiState(key, undefined);
    if (saved === undefined) return fallback();
    if (validate && !validate(saved)) return fallback();
    return saved;
  });

  useEffect(() => {
    if (enabled && key) writeUiState(key, value);
  }, [enabled, key, value]);

  return [value, setValue];
}
