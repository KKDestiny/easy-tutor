import { useEffect, useState } from 'react';
import { api } from './api.js';

/**
 * 全局 AI 运行态：多个导航组件共享一次轮询，避免每个入口各发请求。
 * 后端会保留刚结束的 AI 活动约 3 秒，避免短请求在两次轮询之间闪掉。
 */

let snapshot = { modules: {}, total: 0, active: 0 };
const listeners = new Set();
let timer = null;
let inFlight = false;

function emit(next) {
  snapshot = next;
  for (const listener of listeners) listener(snapshot);
}

async function refresh() {
  if (inFlight) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  inFlight = true;
  try {
    const out = await api.aiActivity();
    emit({
      modules: out?.modules && typeof out.modules === 'object' ? out.modules : {},
      total: Number(out?.total) || 0,
      active: Number(out?.active) || 0,
    });
  } catch {
    // 网络抖动时保留上一次状态，避免标识频繁闪烁。
  } finally {
    inFlight = false;
  }
}

function ensureTimer() {
  if (timer) return;
  refresh();
  timer = setInterval(refresh, 1200);
}

function releaseTimer() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

export function useAiActivity() {
  const [value, setValue] = useState(snapshot);
  useEffect(() => {
    listeners.add(setValue);
    setValue(snapshot);
    ensureTimer();
    return () => {
      listeners.delete(setValue);
      if (!listeners.size) releaseTimer();
    };
  }, []);
  return value;
}

export function isAiRunning(activity, key) {
  return Number(activity?.modules?.[key]) > 0;
}
