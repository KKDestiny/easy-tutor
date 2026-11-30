import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

export const USAGE_CATEGORIES = [
  { key: 'ai', label: 'AI 提问', short: 'AI', description: '问老师、作业 AI 辅导' },
  { key: 'video', label: '看视频', short: '视频', description: '视频播放期间' },
  { key: 'audio', label: '听音频', short: '音频', description: '音乐、音频播放期间' },
  { key: 'reading', label: '课外阅读', short: '阅读', description: '长时间无操作会自动暂停' },
];

export function usageCategory(summary, key) {
  return summary?.categories?.find((item) => item.key === key) || null;
}

export function usageBlocked(summary, key) {
  return Boolean(usageCategory(summary, key)?.blocked);
}

export function fmtSeconds(seconds) {
  const n = Math.max(0, Number(seconds) || 0);
  if (n < 60) return `${Math.round(n)} 秒`;
  const m = Math.floor(n / 60);
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

export function fmtLimit(minutes) {
  if (minutes == null) return '不限';
  return `${minutes} 分钟`;
}

/** 页面可见性：AI/阅读只在页面可见时计时；音频播放可后台继续。 */
export function usePageVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

/** 读取孩子今天的分类时长，并定时刷新（方便家长重置后自动恢复）。 */
export function useLearnerUsage(learnerId, { pollMs = 60000 } = {}) {
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    if (!learnerId) return null;
    try {
      const out = await api.learnerUsage(learnerId);
      setUsage(out);
      setError('');
      return out;
    } catch (e) {
      setError(e.message || '时长读取失败');
      return null;
    }
  }, [learnerId]);

  useEffect(() => {
    setUsage(null);
    refresh();
    if (!learnerId || !pollMs) return undefined;
    const timer = window.setInterval(refresh, pollMs);
    return () => window.clearInterval(timer);
  }, [learnerId, pollMs, refresh]);

  const report = useCallback(async (category, seconds) => {
    if (!learnerId || !category || !(seconds > 0)) return null;
    try {
      const out = await api.heartbeat(learnerId, { category, seconds });
      setUsage(out);
      return out;
    } catch (e) {
      setError(e.message || '时长上报失败');
      return null;
    }
  }, [learnerId]);

  return { usage, error, refresh, report, setUsage };
}

/** 按活跃状态累计秒数，每 15 秒上报一次，停止时立即补报。 */
export function useActiveUsage({ learnerId, category, active, report }) {
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    if (!learnerId || !category || !active) return undefined;
    let last = Date.now();
    let stopped = false;
    const flush = () => {
      if (stopped) return;
      const now = Date.now();
      const seconds = Math.floor((now - last) / 1000);
      if (seconds >= 1) {
        last += seconds * 1000;
        Promise.resolve(reportRef.current?.(category, seconds)).catch(() => {});
      }
    };
    const timer = window.setInterval(flush, 15000);
    const onHide = () => {
      flush();
      last = Date.now();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      flush();
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [learnerId, category, active]);
}

/** 阅读活跃判定：有滚动/触摸/按键/翻页就续时；超过 idleMs 无操作暂停计时。 */
export function useReadingActivity(enabled, { idleMs = 120000 } = {}) {
  const [active, setActive] = useState(false);
  const lastRef = useRef(Date.now());
  useEffect(() => {
    if (!enabled) { setActive(false); return undefined; }
    setActive(false);
    lastRef.current = 0;
    const mark = () => {
      lastRef.current = Date.now();
      if (document.visibilityState !== 'hidden') setActive(true);
    };
    const timer = window.setInterval(() => {
      if (!lastRef.current) return;
      if (document.visibilityState === 'hidden' || Date.now() - lastRef.current > idleMs) {
        setActive(false);
      } else {
        setActive(true);
      }
    }, 15000);
    const events = ['scroll', 'wheel', 'touchstart', 'keydown', 'mousedown'];
    for (const event of events) window.addEventListener(event, mark, { capture: true, passive: true });
    return () => {
      window.clearInterval(timer);
      for (const event of events) window.removeEventListener(event, mark, true);
      setActive(false);
    };
  }, [enabled, idleMs]);
  return active;
}
