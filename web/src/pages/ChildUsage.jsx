import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { USAGE_CATEGORIES, fmtSeconds, usageCategory } from '../screenTime.js';
import { Checkbox, ConfirmDialog, useToast } from '../components.jsx';

/**
 * 孩子级使用时长与限额。复用于家长孩子详情和孩子工作台，
 * 所有数据仍走现有 /learners/:id/usage 与 PATCH /learners/:id。
 */
export default function ChildUsage({ learner, onSaved, embedded = false }) {
  const toast = useToast();
  const [usage, setUsage] = useState(null);
  const [limits, setLimits] = useState(() => Object.fromEntries(
    USAGE_CATEGORIES.map((cat) => [cat.key, learner.usageLimits?.[cat.key] ?? null]),
  ));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resetTarget, setResetTarget] = useState(null);

  const load = useCallback(async () => {
    try {
      setUsage(await api.learnerUsage(learner.id));
      setError('');
    } catch (e) { setError(e.message); }
  }, [learner.id]);

  useEffect(() => {
    setUsage(null);
    setLimits(Object.fromEntries(
      USAGE_CATEGORIES.map((cat) => [cat.key, learner.usageLimits?.[cat.key] ?? null]),
    ));
    load();
  }, [learner.id, learner.usageLimits, load]);

  async function saveLimits() {
    setBusy(true);
    setError('');
    try {
      await api.patchLearner(learner.id, { usageLimits: limits });
      toast('分类使用时长已保存');
      await onSaved?.();
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function doReset() {
    if (!resetTarget) return;
    setBusy(true);
    setError('');
    try {
      const out = await api.resetLearnerUsage(learner.id, resetTarget.key);
      setUsage(out);
      setResetTarget(null);
      toast(`${resetTarget.label}时长已重置`);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <section className={`card usage-limit-card${embedded ? ' embedded' : ''}`}>
      <div className="card-head">
        <div>
          <h3>使用时长与限额</h3>
          <p className="hint" style={{ margin: 0 }}>只统计主动使用时间，打开页面不计时。空白表示不限制。</p>
        </div>
        <button type="button" className="btn ghost mini" disabled={busy} onClick={load}>刷新用量</button>
      </div>
      <div className="usage-limit-list">
        {USAGE_CATEGORIES.map((cat) => {
          const info = usageCategory(usage, cat.key);
          const blocked = Boolean(info?.blocked);
          return (
            <div className={`usage-limit-row${blocked ? ' blocked' : ''}`} key={cat.key}>
              <div className="usage-limit-copy">
                <b>{cat.label}</b>
                <span>{cat.description}</span>
              </div>
              <div className="f usage-limit-input">
                <span>每日限额</span>
                <div className="usage-limit-control">
                  <span className="input-suffix">
                    <input className="i" type="number" min={0} max={1440} disabled={limits[cat.key] == null}
                      aria-label={`${cat.label}每日限额（分钟）`}
                      value={limits[cat.key] == null ? '' : limits[cat.key]}
                      placeholder={limits[cat.key] == null ? '不限' : ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setLimits((cur) => ({ ...cur, [cat.key]: raw === '' ? null : Math.max(0, Number(raw)) }));
                      }} />
                    <em>分钟</em>
                  </span>
                  <Checkbox
                    checked={limits[cat.key] == null}
                    onChange={(next) => setLimits((cur) => ({ ...cur, [cat.key]: next ? null : (cur[cat.key] ?? 30) }))}
                    ariaLabel={`${cat.label}不限时`}
                  >不限时</Checkbox>
                </div>
              </div>
              <div className="usage-limit-now">
                <span>今日已用</span>
                <b>{info ? fmtSeconds(info.usedSeconds) : '读取中…'}</b>
                <small>{info?.limitMinutes == null ? '不限制' : (blocked ? '已达上限' : `剩余 ${fmtSeconds(info.remainingSeconds)}`)}</small>
              </div>
              <button type="button" className="btn ghost mini" disabled={busy || !info?.usedSeconds}
                onClick={() => setResetTarget(cat)}>重置</button>
            </div>
          );
        })}
      </div>
      {error ? <div className="err" role="alert">{error}</div> : null}
      <div className="form-actions">
        <button type="button" className="btn pri" disabled={busy} onClick={saveLimits}>
          {busy ? '保存中…' : '保存时长设置'}
        </button>
      </div>
      {resetTarget ? (
        <ConfirmDialog title={`重置${resetTarget.label}时长`}
          message={`重置「${learner.name}」今天已累计的${resetTarget.label}时长？只会清零这一类别，其他类别不受影响。`}
          confirmText="重置" danger busy={busy}
          onCancel={() => { if (!busy) setResetTarget(null); }}
          onConfirm={doReset} />
      ) : null}
    </section>
  );
}
