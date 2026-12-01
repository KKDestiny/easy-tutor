import crypto from 'node:crypto';
import { tokenize } from './segmenter.js';

export const LOCAL_EMBEDDING_MODEL = 'local-hash-256';
export const LOCAL_EMBEDDING_DIM = 256;

function hash(term) {
  return parseInt(crypto.createHash('sha1').update(term).digest('hex').slice(0, 10), 16);
}

/**
 * 本地哈希 embedding：把分词后的 term 用带符号哈希投到固定维度，再 L2 归一化。
 * 它不是语义模型，但能把“同一批中文 bigram 的改写”映射到相近向量，作为离线兜底；
 * 远端 embedding 可用同一个接口替换。
 */
export function embedText(text, { dims = LOCAL_EMBEDDING_DIM } = {}) {
  const vector = new Array(dims).fill(0);
  const terms = tokenize(text);
  if (!terms.length) return vector;
  const counts = new Map();
  for (const term of terms) counts.set(term, (counts.get(term) || 0) + 1);
  for (const [term, tf] of counts) {
    const h = hash(term);
    const index = h % dims;
    const sign = (h & 0x1000000) ? 1 : -1;
    vector[index] += sign * (1 + Math.log(tf));
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return vector.map((value) => value / norm);
}

export function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i];
  return dot;
}

export function parseVector(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
