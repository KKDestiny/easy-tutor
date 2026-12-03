import crypto from 'node:crypto';
import { getSetting, setSetting } from '../db.js';

const DEFAULT_CANARY = {
  enabled: false,
  percentage: 0,
  definitionId: '',
  definitionVersion: 0,
  subject: '',
};

export function getCanaryConfig(tenantId = 'default') {
  const scoped = getSetting(`agent_canary:${tenantId}`, null);
  // 兼容早期全局键：只在默认租户下回退读取，写入一律走租户键。
  const raw = scoped && typeof scoped === 'object'
    ? scoped
    : (tenantId === 'default' ? getSetting('agent_canary', null) : null);
  const input = raw && typeof raw === 'object' ? raw : {};
  const percentage = Number(input.percentage);
  return {
    enabled: input.enabled === true,
    percentage: Number.isFinite(percentage) ? Math.max(0, Math.min(100, Math.round(percentage))) : 0,
    definitionId: String(input.definitionId || ''),
    definitionVersion: Math.max(0, Math.round(Number(input.definitionVersion) || 0)),
    subject: String(input.subject || ''),
  };
}

export function saveCanaryConfig(body = {}, tenantId = 'default') {
  const next = {
    ...getCanaryConfig(tenantId),
    ...(body.enabled === undefined ? {} : { enabled: body.enabled === true }),
    ...(body.percentage === undefined ? {} : { percentage: body.percentage }),
    ...(body.definitionId === undefined ? {} : { definitionId: body.definitionId }),
    ...(body.definitionVersion === undefined ? {} : { definitionVersion: body.definitionVersion }),
    ...(body.subject === undefined ? {} : { subject: body.subject }),
  };
  const percentage = Number(next.percentage);
  const normalized = {
    enabled: next.enabled === true,
    percentage: Number.isFinite(percentage) ? Math.max(0, Math.min(100, Math.round(percentage))) : 0,
    definitionId: String(next.definitionId || '').trim(),
    definitionVersion: Math.max(0, Math.round(Number(next.definitionVersion) || 0)),
    subject: String(next.subject || '').trim(),
  };
  setSetting(`agent_canary:${tenantId}`, normalized);
  return normalized;
}

/** 稳定分桶：同一租户/孩子/学科总落到同一个 0-99。 */
export function canaryBucket({ tenantId = 'default', learnerId = '', subject = '' } = {}) {
  const hash = crypto.createHash('sha256')
    .update(`${tenantId}|${learnerId}|${subject}`)
    .digest();
  return hash.readUInt32BE(0) % 100;
}

export function resolveCanary({ tenantId = 'default', learnerId = '', subject = '' } = {}) {
  const config = getCanaryConfig(tenantId);
  const bucket = canaryBucket({ tenantId, learnerId, subject });
  const subjectOk = !config.subject || config.subject === String(subject || '');
  const active = Boolean(
    config.enabled
    && config.definitionId
    && config.percentage > 0
    && bucket < config.percentage
    && subjectOk,
  );
  return { ...config, bucket, subjectOk, active };
}

export const CANARY_DEFAULTS = DEFAULT_CANARY;
