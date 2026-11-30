import nodemailer from 'nodemailer';
import { db, getSetting, logEvent, nowIso, setSetting, uid } from './db.js';
import { localDayKey, USAGE_CATEGORIES } from './screenTime.js';
import {
  renderMailTest, renderUsageExhaustedMail, renderUsageRequestMail,
} from './mailTemplate.js';

const SETTINGS_KEY = 'family_mail';
export const DEFAULT_REQUEST_MINUTES = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function asBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  return value === true || value === 1 || value === '1' || value === 'true';
}

function normalizeRecipients(value) {
  return String(value || '')
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeConfig(raw = {}) {
  const port = Math.max(1, Math.min(65535, Math.round(Number(raw.port) || 465)));
  return {
    enabled: asBool(raw.enabled, false),
    host: String(raw.host || '').trim().slice(0, 200),
    port,
    secure: asBool(raw.secure, port === 465),
    user: String(raw.user || '').trim().slice(0, 200),
    pass: String(raw.pass || '').slice(0, 300),
    fromName: String(raw.fromName || '易启学').replace(/[\r\n\"]/g, ' ').trim().slice(0, 60) || '易启学',
    fromEmail: String(raw.fromEmail || '').trim().slice(0, 200),
    toEmail: String(raw.toEmail || '').trim().slice(0, 500),
  };
}

function storedConfig() {
  return normalizeConfig(getSetting(SETTINGS_KEY, {}));
}

function missingFields(cfg) {
  const missing = [];
  if (!cfg.enabled) missing.push('启用邮件通知');
  if (!cfg.host) missing.push('SMTP 服务器');
  if (!cfg.port) missing.push('端口');
  if (!cfg.user) missing.push('SMTP 账号');
  if (!cfg.pass) missing.push('SMTP 密码或授权码');
  if (!cfg.fromEmail) missing.push('发件邮箱');
  if (!EMAIL_RE.test(cfg.fromEmail)) missing.push('发件邮箱格式');
  const recipients = normalizeRecipients(cfg.toEmail);
  if (!recipients.length) missing.push('通知接收邮箱');
  if (recipients.some((email) => !EMAIL_RE.test(email))) missing.push('通知邮箱格式');
  return missing;
}

export function getMailSettings() {
  const cfg = storedConfig();
  const missing = missingFields(cfg);
  return {
    enabled: cfg.enabled,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    user: cfg.user,
    hasPassword: Boolean(cfg.pass),
    fromName: cfg.fromName,
    fromEmail: cfg.fromEmail,
    toEmail: cfg.toEmail,
    ready: missing.length === 0,
    missing,
  };
}

export function saveMailSettings(input = {}) {
  const current = storedConfig();
  const next = normalizeConfig({
    ...input,
    pass: String(input.pass || '') ? input.pass : current.pass,
  });
  if (input.port !== undefined && !Number.isFinite(Number(input.port))) {
    throw Object.assign(new Error('SMTP 端口不正确'), { status: 400 });
  }
  if (next.fromEmail && !EMAIL_RE.test(next.fromEmail)) {
    throw Object.assign(new Error('发件邮箱格式不正确'), { status: 400 });
  }
  const recipients = normalizeRecipients(next.toEmail);
  const bad = recipients.filter((email) => !EMAIL_RE.test(email));
  if (bad.length) {
    throw Object.assign(new Error(`通知邮箱格式不正确：${bad.join('、')}`), { status: 400 });
  }
  if (next.enabled) {
    const missing = missingFields(next);
    if (missing.length) {
      throw Object.assign(new Error(`邮件配置未完成：${missing.join('、')}`), { status: 400 });
    }
  }
  setSetting(SETTINGS_KEY, next);
  transporter = null;
  transporterKey = '';
  logEvent({
    actor: 'parent', type: 'mail.settings.save',
    payload: {
      enabled: next.enabled, host: next.host, port: next.port, secure: next.secure,
      user: next.user, fromName: next.fromName, fromEmail: next.fromEmail, toEmail: next.toEmail,
    },
  });
  return getMailSettings();
}

let transporter = null;
let transporterKey = '';

function getTransporter(cfg) {
  const key = JSON.stringify([cfg.host, cfg.port, cfg.secure, cfg.user, cfg.pass]);
  if (transporter && transporterKey === key) return transporter;
  transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure || cfg.port === 465,
    requireTLS: !(cfg.secure || cfg.port === 465),
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  });
  transporterKey = key;
  return transporter;
}

async function sendMail({ to, subject, html, text }) {
  const cfg = storedConfig();
  const missing = missingFields(cfg);
  if (missing.length) {
    throw Object.assign(new Error(`邮件通知未配置：缺少 ${missing.join('、')}`), { status: 400 });
  }
  const recipients = to === undefined ? normalizeRecipients(cfg.toEmail) : normalizeRecipients(to);
  const bad = recipients.filter((email) => !EMAIL_RE.test(email));
  if (!recipients.length || bad.length) {
    throw Object.assign(new Error(bad.length ? `收件邮箱格式不正确：${bad.join('、')}` : '收件邮箱不能为空'), { status: 400 });
  }
  const info = await getTransporter(cfg).sendMail({
    from: `"${cfg.fromName}" <${cfg.fromEmail}>`,
    to: recipients.join(', '),
    replyTo: cfg.fromEmail,
    subject,
    html,
    text,
  });
  return {
    accepted: (info.accepted || []).map(String),
    rejected: (info.rejected || []).map(String),
    messageId: info.messageId || '',
  };
}

export async function sendTestMail(toEmail = '') {
  const cfg = storedConfig();
  const to = String(toEmail || cfg.toEmail || '').trim();
  const payload = renderMailTest({ toEmail: to, fromEmail: cfg.fromEmail });
  return sendMail({ to, ...payload });
}

function categoryLabel(key) {
  return USAGE_CATEGORIES.find((item) => item.key === key)?.label || key;
}

function totalUsedSeconds(learnerId, category) {
  const row = db.prepare(
    'SELECT COALESCE(SUM(seconds),0) AS seconds FROM learner_usage_daily WHERE learner_id=? AND category=?',
  ).get(learnerId, category);
  return Number(row?.seconds) || 0;
}

function requestStats(learnerId, date, category) {
  const row = db.prepare(
    `SELECT COALESCE(SUM(requested_minutes),0) AS minutes, COUNT(*) AS count
       FROM usage_time_requests WHERE learner_id=? AND date=? AND category=?`,
  ).get(learnerId, date, category);
  return { minutes: Number(row?.minutes) || 0, count: Number(row?.count) || 0 };
}

/**
 * 用量耗尽的自动通知。同一孩子、日期、模块、限额只发一次；
 * 家长重置用量时清除记录，下一次耗尽可以再次提醒。
 */
export async function notifyUsageExhausted({ learner, category, categoryInfo, date }) {
  if (!learner || !categoryInfo?.blocked) return { skipped: true };
  const cfg = storedConfig();
  if (missingFields(cfg).length) return { skipped: true };
  const day = date || localDayKey();
  const limitSeconds = Math.round(Number(categoryInfo.limitSeconds) || 0);
  const inserted = db.prepare(
    `INSERT OR IGNORE INTO usage_mail_notices(learner_id,date,category,limit_seconds,created_at)
     VALUES(?,?,?,?,?)`,
  ).run(learner.id, day, category, limitSeconds, nowIso());
  if (!inserted.changes) return { skipped: true };
  try {
    const stats = requestStats(learner.id, day, category);
    const payload = renderUsageExhaustedMail({
      learner,
      categoryLabel: categoryLabel(category),
      date: day,
      usedSeconds: Number(categoryInfo.usedSeconds) || 0,
      limitSeconds,
      totalUsedSeconds: totalUsedSeconds(learner.id, category),
      requestedMinutes: stats.minutes,
      requestCount: stats.count,
    });
    await sendMail(payload);
    logEvent({
      learnerId: learner.id, actor: 'system', type: 'mail.usage.exhausted',
      payload: { category, date: day, usedSeconds: categoryInfo.usedSeconds, limitSeconds },
    });
    return { sent: true };
  } catch (e) {
    db.prepare(
      'DELETE FROM usage_mail_notices WHERE learner_id=? AND date=? AND category=? AND limit_seconds=?',
    ).run(learner.id, day, category, limitSeconds);
    throw e;
  }
}

/** 孩子申请加时：每次写一条记录并发送一封邮件，累计当天申请时长。 */
export async function notifyUsageRequest({ learner, category, categoryInfo, minutes = DEFAULT_REQUEST_MINUTES }) {
  if (!learner || !categoryInfo) {
    throw Object.assign(new Error('使用时长信息不存在'), { status: 404 });
  }
  const cfg = storedConfig();
  const missing = missingFields(cfg);
  if (missing.length) {
    throw Object.assign(new Error(`家长还没有配置邮件通知：缺少 ${missing.join('、')}`), { status: 400 });
  }
  const requestedMinutes = Math.max(5, Math.min(120, Math.round(Number(minutes) || DEFAULT_REQUEST_MINUTES)));
  const day = localDayKey();
  const id = uid('ur_');
  db.prepare(
    `INSERT INTO usage_time_requests(id,learner_id,date,category,requested_minutes,used_seconds,limit_seconds,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(
    id, learner.id, day, category, requestedMinutes,
    Number(categoryInfo.usedSeconds) || 0, Number(categoryInfo.limitSeconds) || 0, nowIso(),
  );
  try {
    const stats = requestStats(learner.id, day, category);
    const payload = renderUsageRequestMail({
      learner,
      categoryLabel: categoryLabel(category),
      date: day,
      usedSeconds: Number(categoryInfo.usedSeconds) || 0,
      limitSeconds: Number(categoryInfo.limitSeconds) || 0,
      totalUsedSeconds: totalUsedSeconds(learner.id, category),
      requestedMinutes,
      cumulativeRequestedMinutes: stats.minutes,
      requestCount: stats.count,
    });
    const out = await sendMail(payload);
    logEvent({
      learnerId: learner.id, actor: 'learner', type: 'mail.usage.request',
      payload: {
        category, date: day, requestedMinutes,
        cumulativeRequestedMinutes: stats.minutes, requestCount: stats.count,
      },
    });
    return {
      requestedMinutes,
      cumulativeRequestedMinutes: stats.minutes,
      requestCount: stats.count,
      accepted: out.accepted.length,
    };
  } catch (e) {
    db.prepare('DELETE FROM usage_time_requests WHERE id=?').run(id);
    throw e;
  }
}

/** 家长重置用量后允许再次触发耗尽提醒。 */
export function clearUsageMailNotices(learnerId, category = '', date = localDayKey()) {
  if (category) {
    db.prepare('DELETE FROM usage_mail_notices WHERE learner_id=? AND date=? AND category=?')
      .run(learnerId, date, category);
  } else {
    db.prepare('DELETE FROM usage_mail_notices WHERE learner_id=? AND date=?').run(learnerId, date);
  }
}
