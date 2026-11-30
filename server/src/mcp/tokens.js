import crypto from 'node:crypto';
import { getSystemDb, nowIso } from '../db.js';

/** MCP 能力权限目录。Token 只能携带这里列出的 scope。 */
export const MCP_SCOPES = [
  { key: 'textbook:read', group: '教材', short: '查看教材', label: '查看教材库、目录和页文本' },
  { key: 'textbook:write', group: '教材', short: '导入或替换教材', label: '导入新教材或替换已有教材' },
  { key: 'textbook:delete', group: '教材', short: '删除教材', label: '删除教材（需要单独允许）' },
  { key: 'reading:read', group: '课外书', short: '查看课外书', label: '查看课外书库、目录和章节' },
  { key: 'reading:write', group: '课外书', short: '导入或整理课外书', label: '导入、修改或整理课外书' },
  { key: 'media:read', group: '音乐 / 视频', short: '查看音乐和视频', label: '查看音乐/视频库、文件夹和条目' },
  { key: 'media:write', group: '音乐 / 视频', short: '上传或编辑音乐和视频', label: '上传、导入、编辑或移动音乐/视频' },
  { key: 'media:delete', group: '音乐 / 视频', short: '删除音乐和视频', label: '删除音乐/视频和文件夹（需要单独允许）' },
  { key: 'media:grant', group: '音乐 / 视频', short: '授权音乐和视频', label: '把音乐/视频授权给孩子或班级' },
  { key: 'learner:read', group: '孩子 / 学生', short: '查看孩子或学生信息', label: '查看孩子/学生的基础信息' },
  { key: 'progress:read', group: '孩子 / 学生', short: '查看学习进度', label: '查看学习进度和练习记录' },
];

const SCOPE_KEYS = new Set(MCP_SCOPES.map((s) => s.key));

export function sanitizeScopes(input) {
  const list = Array.isArray(input) ? input : [];
  return Array.from(new Set(list.map(String))).filter((key) => SCOPE_KEYS.has(key));
}

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function safeEqualHex(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** 生成一次性明文 token；调用方只把 hash 落库。 */
export function issueToken(clientId) {
  const secret = crypto.randomBytes(32).toString('hex');
  return {
    token: `etm_${clientId}_${secret}`,
    hash: sha256(secret),
    prefix: `etm_${clientId}_${secret.slice(0, 4)}…`,
  };
}

export function hashTokenSecret(secret) {
  return sha256(secret);
}

export function clientStatus(row, now = Date.now()) {
  if (!row) return 'missing';
  if (row.disabled) return 'disabled';
  if (row.expires_at && now > Date.parse(row.expires_at)) return 'expired';
  return 'active';
}

/**
 * 校验 MCP Bearer token。返回 client 行；失败返回 null。
 * 只认系统库，避免管理员切换运行模式时写入另一个空间。
 */
export function verifyToken(raw, ip = '') {
  const token = String(raw || '');
  if (token.length < 40 || token.length > 200 || !token.startsWith('etm_')) return null;
  const cut = token.lastIndexOf('_');
  if (cut <= 4) return null;
  const clientId = token.slice(4, cut);
  const secret = token.slice(cut + 1);
  if (!/^[0-9a-f]{64}$/.test(secret)) return null;

  const db = getSystemDb();
  const row = db.prepare('SELECT * FROM mcp_clients WHERE id=?').get(clientId);
  if (!row || clientStatus(row) !== 'active') return null;

  const hash = sha256(secret);
  let matched = null;
  let inGrace = false;
  if (safeEqualHex(hash, row.token_hash)) matched = row;
  else if (row.prev_token_hash && row.prev_expires_at
    && Date.now() < Date.parse(row.prev_expires_at)
    && safeEqualHex(hash, row.prev_token_hash)) {
    matched = row;
    inGrace = true;
  }
  if (!matched) return null;

  const last = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (!last || Date.now() - last > 60_000) {
    db.prepare('UPDATE mcp_clients SET last_used_at=?, last_used_ip=? WHERE id=?')
      .run(nowIso(), String(ip || '').slice(0, 80), row.id);
  }
  return { ...row, inGrace };
}
