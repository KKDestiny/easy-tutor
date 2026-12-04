import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { paths, uid } from './db.js';
import { ffmpegBin } from './mediaBinaries.js';

const COVER_WIDTH = 320;
const MAX_REMOTE_BYTES = 8 * 1024 * 1024;
const MAX_PAGE_BYTES = 400 * 1024;

function binaryWorks(bin, flag) {
  try { return spawnSync(bin, [flag], { timeout: 8000, encoding: 'utf8' }).status === 0; } catch { return false; }
}

let ffmpegOk = null;
function ffmpegAvailable() {
  if (ffmpegOk === null) ffmpegOk = binaryWorks(ffmpegBin(), '-version');
  return ffmpegOk;
}

function tmpPath(ext) {
  fs.mkdirSync(paths.MEDIA_DIR, { recursive: true });
  return path.join(paths.MEDIA_DIR, `cover_${uid('c_')}.${ext}`);
}

/**
 * 把任意图片/视频帧压缩成 320px 宽的缩略图，返回 data URL；失败返回空串。
 * 优先 WebP；精简版 ffmpeg 未带 libwebp 时回退高质量 JPEG。
 */
function toThumbnailDataUrl(inputPath) {
  if (!ffmpegAvailable()) return '';
  const attempts = [
    { ext: 'webp', type: 'image/webp', codec: ['-c:v', 'libwebp', '-quality', '80'] },
    { ext: 'jpg', type: 'image/jpeg', codec: ['-c:v', 'mjpeg', '-q:v', '5'] },
  ];
  for (const attempt of attempts) {
    const out = tmpPath(attempt.ext);
    try {
      const ret = spawnSync(ffmpegBin(), [
        '-y', '-i', inputPath,
        '-frames:v', '1',
        '-vf', `scale=${COVER_WIDTH}:-2`,
        ...attempt.codec,
        out,
      ], { timeout: 30000, encoding: 'utf8' });
      if (ret.status !== 0 || !fs.existsSync(out)) continue;
      const buf = fs.readFileSync(out);
      if (!buf.length || buf.length > 200 * 1024) continue;
      return `data:${attempt.type};base64,${buf.toString('base64')}`;
    } catch {
      // 继续尝试下一种编码
    } finally {
      try { fs.unlinkSync(out); } catch { /* ignore */ }
    }
  }
  return '';
}

function extractVideoFrame(filePath, duration = 0) {
  const attempts = [];
  const seek = duration > 3 ? Math.min(2, Math.floor(duration / 3)) : 0;
  attempts.push(['-ss', String(seek)]);
  if (seek > 0) attempts.push(['-ss', '0']);
  for (const seekArgs of attempts) {
    if (!ffmpegAvailable()) return '';
    const out = tmpPath('jpg');
    try {
      const ret = spawnSync(ffmpegBin(), [
        '-y', ...seekArgs, '-i', filePath,
        '-frames:v', '1',
        '-vf', `scale=${COVER_WIDTH}:-2`,
        '-q:v', '4', out,
      ], { timeout: 30000, encoding: 'utf8' });
      if (ret.status !== 0 || !fs.existsSync(out)) continue;
      const cover = toThumbnailDataUrl(out);
      if (cover) return cover;
    } finally {
      try { fs.unlinkSync(out); } catch { /* ignore */ }
    }
  }
  return '';
}

function extractEmbeddedArt(filePath) {
  if (!ffmpegAvailable()) return '';
  const out = tmpPath('jpg');
  try {
    const ret = spawnSync(ffmpegBin(), [
      '-y', '-i', filePath, '-map', '0:v:0', '-frames:v', '1',
      '-vf', `scale=${COVER_WIDTH}:-2`, '-q:v', '4', out,
    ], { timeout: 30000, encoding: 'utf8' });
    if (ret.status !== 0 || !fs.existsSync(out)) return '';
    return toThumbnailDataUrl(out);
  } catch {
    return '';
  } finally {
    try { fs.unlinkSync(out); } catch { /* ignore */ }
  }
}

/** 下载远程图片并压缩；失败返回空串。 */
async function remoteImageCover(url, referer = '') {
  let target = String(url || '').trim();
  if (target.startsWith('//')) target = `https:${target}`;
  if (!ffmpegAvailable() || !/^https?:/i.test(target)) return '';
  try {
    const res = await fetch(target, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; YiShengHua/1.0)',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return '';
    const type = res.headers.get('content-type') || '';
    if (!/^image\//i.test(type)) return '';
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_REMOTE_BYTES) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_REMOTE_BYTES) return '';
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : type.includes('gif') ? 'gif' : 'jpg';
    const tmp = tmpPath(ext);
    try {
      fs.writeFileSync(tmp, buf);
      return toThumbnailDataUrl(tmp);
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  } catch {
    return '';
  }
}

/** 从网页读取 og:image / twitter:image。 */
async function pageCover(url) {
  if (!/^https?:/i.test(String(url || ''))) return '';
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; YiShengHua/1.0)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return '';
    const type = res.headers.get('content-type') || '';
    if (!/text\/html/i.test(type)) return '';
    const raw = await res.text();
    const html = raw.slice(0, MAX_PAGE_BYTES);
    const match = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i);
    if (!match) return '';
    const imageUrl = new URL(match[1], res.url || url).toString();
    return remoteImageCover(imageUrl, res.url || url);
  } catch {
    return '';
  }
}

/**
 * 媒体封面兜底：没有内嵌封面/关键帧/远程图时，生成一张带首字的渐变 SVG。
 * 仍然作为 data URL 存库，前端统一按图片使用。
 */
function placeholderCover(kind, title) {
  const isVideo = kind === 'video';
  const from = isVideo ? '#8a5a1f' : '#2f6f5e';
  const to = isVideo ? '#c99a4e' : '#5aa08a';
  const glyph = isVideo
    ? '<path d="M120 96 L120 224 L232 160 Z" fill="#fff" opacity=".92"/>'
    : '<path d="M128 224 L128 104 L232 84 L232 200" stroke="#fff" stroke-width="12" fill="none" opacity=".92"/><circle cx="112" cy="228" r="22" fill="#fff" opacity=".92"/><circle cx="216" cy="204" r="22" fill="#fff" opacity=".92"/>';
  const label = String(title || '').trim().slice(0, 1).replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${COVER_WIDTH}" height="${COVER_WIDTH}" viewBox="0 0 320 320">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
  <rect width="320" height="320" rx="28" fill="url(#g)"/>
  ${glyph}
  ${label ? `<text x="288" y="300" text-anchor="end" font-size="34" fill="#fff" opacity=".55" font-family="sans-serif">${label}</text>` : ''}
</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

/**
 * 生成媒体封面：
 * 1) yt-dlp 给出的缩略图；2) 本地视频关键帧 / 音频内嵌封面；3) 网页 og:image；4) 渐变占位图。
 */
export async function buildCoverForItem({ filePath = '', kind = 'music', title = '', pageUrl = '', thumbnailUrl = '' } = {}) {
  let cover = '';
  if (thumbnailUrl && thumbnailUrl !== 'NA') cover = await remoteImageCover(thumbnailUrl, pageUrl);
  if (!cover && filePath && fs.existsSync(filePath)) {
    cover = kind === 'video' ? extractVideoFrame(filePath) : extractEmbeddedArt(filePath);
  }
  if (!cover && pageUrl) cover = await pageCover(pageUrl);
  return cover || placeholderCover(kind, title);
}
