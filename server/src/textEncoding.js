const CJK = /[\u2e80-\u9fff\uac00-\ud7af]/;
const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;
// 高频汉字，用来在 GB18030 / Big5 之间做编码判别。
const COMMON_HANZI = new Set(
  '的一是不了在人有我他这为之大来以个中上们到说国和地也子时道出而要于就下得可你年生自会那后能对着事其里所去行过家十用发天如然作方成者多日都三小军二无同么经法当起与好看学进种将还分此心前面又定见只主没公从'
    .split(''),
);

function tryDecode(buffer, encoding, fatal = false) {
  try {
    return new TextDecoder(encoding, { fatal }).decode(buffer);
  } catch {
    return '';
  }
}

function textScore(text) {
  if (!text) return -1;
  const bad = (text.match(/\uFFFD/g) || []).length;
  if (bad) return -1 - bad * 100;
  const cjk = (text.match(CJK_CHAR) || []).length;
  let common = 0;
  for (const char of text) if (COMMON_HANZI.has(char)) common += 1;
  return cjk + common * 4;
}

function guessUtf16(buffer) {
  const limit = Math.min(buffer.length, 8192) & ~1;
  if (limit < 4) return '';
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < limit; i += 2) {
    if (buffer[i] === 0) evenZero += 1;
    if (buffer[i + 1] === 0) oddZero += 1;
  }
  const half = limit / 2;
  if (oddZero > half * 0.4 && evenZero < half * 0.1) return 'utf-16le';
  if (evenZero > half * 0.4 && oddZero < half * 0.1) return 'utf-16be';
  return '';
}

/**
 * 解码用户上传的文本文件。中文 TXT 常见 GBK/GB18030，其次是 UTF-8 / UTF-16；
 * 直接按 UTF-8 读取会得到乱码，所以先按 BOM、UTF-8 严格校验、UTF-16 特征、
 * 最后 GB18030 / Big5 打分依次判断。
 */
export function decodeTextBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || '');
  if (!buffer.length) return { text: '', encoding: 'utf-8' };

  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: tryDecode(buffer.subarray(3), 'utf-8'), encoding: 'utf-8-bom' };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: tryDecode(buffer.subarray(2), 'utf-16le'), encoding: 'utf-16le' };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { text: tryDecode(buffer.subarray(2), 'utf-16be'), encoding: 'utf-16be' };
  }

  const utf16 = guessUtf16(buffer);
  if (utf16) {
    const text = tryDecode(buffer, utf16);
    if (text && textScore(text) > 0) return { text, encoding: utf16 };
  }

  const utf8 = tryDecode(buffer, 'utf-8', true);
  if (utf8) return { text: utf8, encoding: 'utf-8' };

  const candidates = ['gb18030', 'big5']
    .map((encoding) => ({ encoding, text: tryDecode(buffer, encoding) }))
    .sort((a, b) => textScore(b.text) - textScore(a.text));
  const best = candidates[0];
  if (best?.text && textScore(best.text) > 0) {
    return { text: best.text, encoding: best.encoding };
  }
  return { text: tryDecode(buffer, 'gb18030'), encoding: 'gb18030' };
}

/** 判断字符串里是否有明显的 UTF-8 误读乱码（用于提示旧书重新解析）。 */
export function looksGarbled(text) {
  const sample = String(text || '').slice(0, 4000);
  if (!sample) return false;
  const bad = (sample.match(/\uFFFD/g) || []).length;
  if (bad >= 3) return true;
  const cjk = (sample.match(CJK_CHAR) || []).length;
  return sample.length > 60 && cjk === 0 && bad > 0;
}

/**
 * 上传文件名经 multipart 解析后可能被按 Latin-1 误解码，中文会变成「ä¸€å¹´...」。
 * 只在能无损还原且结果包含中日韩文字时才采用，避免误改正常英文/重音文件名。
 */
export function repairMojibake(value) {
  const text = String(value ?? '');
  if (!text || CJK.test(text)) return text;
  try {
    const decoded = Buffer.from(text, 'latin1').toString('utf8');
    if (decoded && decoded !== text && !decoded.includes('\uFFFD') && CJK.test(decoded)) {
      return decoded;
    }
  } catch { /* 保持原值 */ }
  return text;
}

export function uploadFileName(name, fallback = '') {
  const raw = String(name ?? '').trim() || fallback;
  return repairMojibake(raw);
}
