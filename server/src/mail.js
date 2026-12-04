import nodemailer from 'nodemailer';
import { db, getSetting, logEvent, nowIso, setSetting, uid } from './db.js';
import { localDayKey, USAGE_CATEGORIES } from './screenTime.js';
import {
  formatDuration, formatMailDay,
  renderMailTest, renderUsageExhaustedMail, renderUsageRequestMail,
} from './mailTemplate.js';
import { addMessage } from './messages.js';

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
    fromName: String(raw.fromName || '易生花').replace(/[\r\n\"]/g, ' ').trim().slice(0, 60) || '易生花',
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
  const day = date || localDayKey();
  const limitSeconds = Math.round(Number(categoryInfo.limitSeconds) || 0);
  const inserted = db.prepare(
    `INSERT OR IGNORE INTO usage_mail_notices(learner_id,date,category,limit_seconds,created_at)
     VALUES(?,?,?,?,?)`,
  ).run(learner.id, day, category, limitSeconds, nowIso());
  if (!inserted.changes) return { skipped: true };

  const label = categoryLabel(category);
  const usedSeconds = Number(categoryInfo.usedSeconds) || 0;
  const stats = requestStats(learner.id, day, category);
  const totalSeconds = totalUsedSeconds(learner.id, category);
  const body = [
    `孩子：${learner.name || '孩子'}${learner.grade ? ` · ${learner.grade}` : ''}`,
    `模块：${label}`,
    `日期：${formatMailDay(day)}`,
    `今日已使用：${formatDuration(usedSeconds)}`,
    `每日限额：${formatDuration(limitSeconds)}`,
    `累计使用：${formatDuration(totalSeconds)}`,
    ...(stats.count ? [`今日已申请加时：${stats.minutes} 分钟（${stats.count} 次）`] : []),
  ].join('\n');
  const messageId = addMessage({
    learnerId: learner.id,
    category: 'usage_exhausted',
    senderRole: 'system',
    senderName: '易生花',
    recipientRole: 'parent',
    title: `${learner.name || '孩子'}的${label}时间已用完`,
    body,
    meta: {
      category, date: day, usedSeconds, limitSeconds,
      totalUsedSeconds: totalSeconds,
      requestedMinutes: stats.minutes, requestCount: stats.count,
    },
  });

  let mailSent = false;
  let mailError = '';
  const cfg = storedConfig();
  if (!missingFields(cfg).length) {
    try {
      const payload = renderUsageExhaustedMail({
        learner, categoryLabel: label, date: day, usedSeconds, limitSeconds,
        totalUsedSeconds: totalSeconds, requestedMinutes: stats.minutes, requestCount: stats.count,
      });
      await sendMail(payload);
      mailSent = true;
    } catch (e) {
      mailError = e.message || '邮件发送失败';
    }
  }
  logEvent({
    learnerId: learner.id, actor: 'system', type: 'message.usage.exhausted',
    payload: { messageId, category, date: day, mailSent, mailError },
  });
  return { messageId, mailSent, mailError };
}

/** 孩子申请加时：每次写一条记录并发送一封邮件，累计当天申请时长。 */
export async function notifyUsageRequest({ learner, category, categoryInfo, minutes = DEFAULT_REQUEST_MINUTES }) {
  if (!learner || !categoryInfo) {
    throw Object.assign(new Error('使用时长信息不存在'), { status: 404 });
  }
  const requestedMinutes = Math.max(5, Math.min(120, Math.round(Number(minutes) || DEFAULT_REQUEST_MINUTES)));
  const day = localDayKey();
  const id = uid('ur_');
  const usedSeconds = Number(categoryInfo.usedSeconds) || 0;
  const limitSeconds = Number(categoryInfo.limitSeconds) || 0;
  db.prepare(
    `INSERT INTO usage_time_requests(id,learner_id,date,category,requested_minutes,used_seconds,limit_seconds,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(id, learner.id, day, category, requestedMinutes, usedSeconds, limitSeconds, nowIso());

  const label = categoryLabel(category);
  const stats = requestStats(learner.id, day, category);
  const totalSeconds = totalUsedSeconds(learner.id, category);
  const body = [
    `孩子：${learner.name || '孩子'}${learner.grade ? ` · ${learner.grade}` : ''}`,
    `模块：${label}`,
    `日期：${formatMailDay(day)}`,
    `今日已使用：${formatDuration(usedSeconds)}`,
    `每日限额：${formatDuration(limitSeconds)}`,
    `累计使用：${formatDuration(totalSeconds)}`,
    `本次申请：${requestedMinutes} 分钟`,
    `今日累计申请：${stats.minutes} 分钟（${stats.count} 次）`,
  ].join('\n');
  const messageId = addMessage({
    learnerId: learner.id,
    category: 'time_request',
    senderRole: 'learner',
    senderName: learner.name || '孩子',
    recipientRole: 'parent',
    title: `${learner.name || '孩子'}申请更多${label}时间`,
    body,
    meta: {
      category, date: day, usedSeconds, limitSeconds,
      totalUsedSeconds: totalSeconds, requestedMinutes,
      cumulativeRequestedMinutes: stats.minutes, requestCount: stats.count,
    },
  });

  let mailSent = false;
  let mailError = '';
  const cfg = storedConfig();
  if (!missingFields(cfg).length) {
    try {
      const payload = renderUsageRequestMail({
        learner, categoryLabel: label, date: day, usedSeconds, limitSeconds,
        totalUsedSeconds: totalSeconds, requestedMinutes,
        cumulativeRequestedMinutes: stats.minutes, requestCount: stats.count,
      });
      await sendMail(payload);
      mailSent = true;
    } catch (e) {
      mailError = e.message || '邮件发送失败';
    }
  }
  logEvent({
    learnerId: learner.id, actor: 'learner', type: 'message.usage.request',
    payload: {
      messageId, category, date: day, requestedMinutes,
      cumulativeRequestedMinutes: stats.minutes, requestCount: stats.count,
      mailSent, mailError,
    },
  });
  return {
    requestedMinutes,
    cumulativeRequestedMinutes: stats.minutes,
    requestCount: stats.count,
    messageId,
    mailSent,
  };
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
