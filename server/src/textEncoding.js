const CJK = /[\u2e80-\u9fff\uac00-\ud7af]/;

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
