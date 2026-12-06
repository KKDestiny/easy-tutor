import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getActiveDb, nowIso, paths, uid } from './db.js';
import { buildCoverForItem } from './mediaCover.js';
import { ffmpegBin, ffprobeBin, ytdlpBin } from './mediaBinaries.js';

const AUDIO_EXT = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'wma']);
const VIDEO_EXT = new Set(['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi', 'flv', 'ts']);

function extOf(nameOrUrl = '') {
  const clean = String(nameOrUrl).split('?')[0].split('#')[0];
  const m = clean.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return m ? m[1] : '';
}

function which(bin, flag) {
  try {
    return spawnSync(bin, [flag], { timeout: 8000, encoding: 'utf8' });
  } catch {
    return { status: 1, stdout: '', stderr: '' };
  }
}

let ytdlpCache = null;

export function ytdlpStatus() {
  if (ytdlpCache === null) {
    const out = which(ytdlpBin(), '--version');
    ytdlpCache = { available: out.status === 0, version: String(out.stdout || '').trim().split('\n')[0] || '' };
  }
  return ytdlpCache;
}

let ffmpegCache = null;
export function ffmpegStatus() {
  if (ffmpegCache === null) {
    const out = which(ffmpegBin(), '-version');
    const first = String(out.stdout || '').trim().split('\n')[0] || '';
    ffmpegCache = {
      available: out.status === 0,
      version: first.replace(/^ffmpeg version\s*/i, '').split(' ')[0] || '',
    };
  }
  return ffmpegCache;
}

function ffmpegAvailable() {
  return ffmpegStatus().available;
}

/** 安装或重新检测后清除二进制探测缓存。 */
export function resetMediaToolCache() {
  ytdlpCache = null;
  ffmpegCache = null;
  ffprobeCache = null;
}

function updateJob(conn, id, patch) {
  const cur = conn.prepare('SELECT * FROM media_jobs WHERE id=?').get(id);
  if (!cur) return;
  const next = {
    status: patch.status ?? cur.status,
    progress: patch.progress ?? cur.progress,
    message: patch.message ?? cur.message,
    title: patch.title ?? cur.title,
    item_id: patch.itemId ?? cur.item_id,
  };
  conn.prepare(
    'UPDATE media_jobs SET status=?, progress=?, message=?, title=?, item_id=?, updated_at=? WHERE id=?',
  ).run(next.status, next.progress, next.message, next.title, next.item_id, nowIso(), id);
}

export function mediaJobView(row) {
  if (!row) return null;
  const playlistIndices = String(row.playlist_indices || '')
    .split(',')
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value > 0);
  let entries = [];
  try { entries = JSON.parse(row.entries || '[]'); } catch { /* ignore */ }
  return {
    id: row.id, kind: row.kind, mode: row.mode, url: row.url, title: row.title,
    groupId: row.group_id, playlistAll: Boolean(row.playlist_all),
    playlistIndices,
    status: row.status, progress: Number(row.progress) || 0,
    message: row.message, itemId: row.item_id,
    entries,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** 读取媒体文件的真实地址；文件丢失返回 null。 */
export function mediaFilePath(row) {
  if (!row?.file_path) return null;
  return fs.existsSync(row.file_path) ? row.file_path : null;
}

function isAudioType(type = '') {
  return /^audio\//i.test(String(type));
}

function isVideoType(type = '') {
  return /^video\//i.test(String(type));
}

function isMediaContentType(type = '') {
  return isAudioType(type) || isVideoType(type);
}

/** HEAD 探测；部分站点不支持 HEAD 时用 Range GET 兜底。 */
async function probeDirect(url) {
  const headers = { 'User-Agent': 'Mozilla/5.0 (compatible; YiShengHua/1.0)' };
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(url, {
        method,
        redirect: 'follow',
        headers: method === 'GET' ? { ...headers, Range: 'bytes=0-1' } : headers,
        signal: AbortSignal.timeout(20000),
      });
      const type = res.headers.get('content-type') || '';
      const length = Number(res.headers.get('content-length') || 0);
      try { await res.body?.cancel(); } catch { /* ignore */ }
      if (!res.ok && res.status !== 206) continue;
      const ext = extOf(new URL(res.url || url).pathname);
      const direct = isMediaContentType(type) || (VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext));
      if (direct) return { direct: true, contentType: type.split(';')[0], length, finalUrl: res.url || url, ext };
    } catch { /* 尝试下一种方法 */ }
  }
  return { direct: false };
}

async function downloadDirect(job, url, fileBase, conn) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; YiShengHua/1.0)' },
    signal: AbortSignal.timeout(30 * 60 * 1000),
  });
  if (!res.ok || !res.body) throw new Error(`下载失败 HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') || 0);
  const type = (res.headers.get('content-type') || '').split(';')[0];
  const ext = extOf(new URL(res.url || url).pathname) || (job.kind === 'music' ? 'mp3' : 'mp4');
  const filePath = path.join(paths.MEDIA_DIR, `${fileBase}.${ext}`);
  let received = 0;
  const counter = new TransformStream({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (total > 0) {
        const pct = Math.min(99, Math.round((received / total) * 100));
        if (pct > Number(job.lastPct || 0)) {
          job.lastPct = pct;
          updateJob(conn, job.id, { progress: pct, message: `已获取 ${pct}%` });
        }
      }
      controller.enqueue(chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter)), fs.createWriteStream(filePath));
  return {
    filePath,
    fileName: decodeURIComponent(path.basename(new URL(res.url || url).pathname)) || `${fileBase}.${ext}`,
    fileType: type || (job.kind === 'music' ? 'audio/mpeg' : 'video/mp4'),
    fileSize: fs.statSync(filePath).size,
  };
}

const TRANSIENT_ERRORS = ['No video formats found', 'Unable to download webpage', 'timed out', 'Temporary failure'];

let ffprobeCache = null;
function ffprobeAvailable() {
  if (ffprobeCache === null) ffprobeCache = which(ffprobeBin(), '-version').status === 0;
  return ffprobeCache;
}

function sanitizeName(name, fallback = '未命名媒体') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

function ytdlpMeta(url) {
  const args = ['--no-playlist', '--skip-download', '--print', '%(title)s\t%(duration)s\t%(thumbnail)s'];
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && fs.existsSync(cookies)) args.push('--cookies', cookies);
  args.push('--', url);
  const out = spawnSync(ytdlpBin(), args,
    { timeout: 45000, encoding: 'utf8', maxBuffer: 1024 * 1024 });
  if (out.status !== 0) return {};
  const line = String(out.stdout || '').trim().split('\n')[0] || '';
  const [title, duration, thumbnail] = line.split('\t');
  return {
    title: String(title || '').trim(),
    duration: Number(duration) || 0,
    thumbnail: String(thumbnail || '').trim(),
  };
}

export function isBilibiliUrl(value) {
  try {
    const host = new URL(String(value || '')).hostname.toLowerCase();
    return host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv' || host.endsWith('.b23.tv');
  } catch {
    return false;
  }
}

function runYtdlpCapture(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const child = spawn(ytdlpBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: -1, stdout, stderr: '解析超时' });
    }, timeoutMs);
    child.stdout.on('data', (buf) => { stdout = (stdout + buf.toString()).slice(-20 * 1024 * 1024); });
    child.stderr.on('data', (buf) => { stderr = (stderr + buf.toString()).slice(-8000); });
    child.on('error', (e) => finish({ code: -1, stdout, stderr: e.message }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

function bvidFromUrl(value) {
  try {
    const u = new URL(String(value || ''));
    const m = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

/** B 站多 P 视频用官方 view 接口拿完整分 P 名称；yt-dlp 的 flat 目录只有 URL。 */
async function inspectBilibiliInfo(url) {
  let target = url;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'b23.tv' || host.endsWith('.b23.tv')) {
      const res = await fetch(url, {
        method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      target = res.url || target;
    }
  } catch { /* 短链解析失败时继续用原地址尝试 */ }
  const bvid = bvidFromUrl(target);
  if (!bvid) return null;
  try {
    const res = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.bilibili.com/' },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const data = json?.code === 0 ? json.data : null;
    const httpsUrl = (value) => {
      const raw = String(value || '').trim();
      if (raw.startsWith('//')) return `https:${raw}`;
      return raw.replace(/^http:\/\//i, 'https://');
    };
    // B 站「合集」不是分 P：合集信息在 ugc_season.sections[].episodes 里。
    const seasonSections = Array.isArray(data?.ugc_season?.sections) ? data.ugc_season.sections : [];
    const seasonEpisodes = seasonSections.flatMap((section) => (
      Array.isArray(section?.episodes) ? section.episodes : []
    )).slice(0, 2000);
    if (seasonEpisodes.length >= 2) {
      const seasonTitle = String(data?.ugc_season?.title || data?.title || '').trim();
      const seasonCover = httpsUrl(data?.ugc_season?.cover || data?.pic);
      const episodes = seasonEpisodes.map((episode, idx) => {
        const episodeBvid = String(episode?.bvid || episode?.arc?.bvid || '').trim();
        const aid = episode?.aid || episode?.arc?.aid;
        const pageNo = Number(episode?.page?.page) || 1;
        const episodeUrl = episodeBvid
          ? `https://www.bilibili.com/video/${episodeBvid}${pageNo > 1 ? `?p=${pageNo}` : ''}`
          : (aid ? `https://www.bilibili.com/video/av${aid}` : '');
        return {
          index: idx + 1,
          title: String(episode?.title || episode?.arc?.title || episode?.page?.part || `第 ${idx + 1} 集`).trim(),
          url: episodeUrl,
          duration: Number(episode?.arc?.duration || episode?.page?.duration) || 0,
          thumbnail: httpsUrl(episode?.arc?.pic || seasonCover),
        };
      }).filter((episode) => /^https?:\/\//i.test(episode.url));
      if (episodes.length >= 2) {
        return {
          isPlaylist: true,
          site: 'bilibili',
          title: seasonTitle || 'B 站合集',
          count: episodes.length,
          episodes,
          totalReported: Number(data?.ugc_season?.ep_count) || episodes.length,
        };
      }
    }
    const pages = Array.isArray(data?.pages) ? data.pages : [];
    if (!pages.length) return null;
    const title = String(data.title || '').trim();
    const canonicalBvid = String(data.bvid || bvid);
    const thumb = httpsUrl(data.pic);
    const episodes = pages.map((page, idx) => {
      const no = Number(page.page) || idx + 1;
      const part = String(page.part || '').trim();
      const label = part && part !== String(no)
        ? `P${no} · ${part}`
        : `第 ${no} 集`;
      return {
        index: idx + 1,
        title: label,
        url: `https://www.bilibili.com/video/${canonicalBvid}?p=${no}`,
        duration: Number(page.duration) || 0,
        thumbnail: thumb,
      };
    });
    if (episodes.length < 2) {
      return {
        isPlaylist: false, site: 'bilibili', title,
        duration: episodes[0]?.duration || 0,
      };
    }
    return {
      isPlaylist: true, site: 'bilibili', title: title || 'B 站剧集',
      count: episodes.length, episodes, totalReported: episodes.length,
    };
  } catch {
    return null;
  }
}

/**
 * 用 flat-playlist 只读目录，不下载。
 * 多集返回剧集信息；单个视频返回 { isPlaylist:false, title }；无法识别返回 null。
 */
export async function inspectMediaPlaylist(url) {
  if (isBilibiliUrl(url)) {
    const bili = await inspectBilibiliInfo(url);
    if (bili) return bili;
  }
  if (!ytdlpStatus().available) return null;
  const args = [
    '--flat-playlist', '--dump-single-json', '--skip-download',
    '--no-warnings', '--yes-playlist',
  ];
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && fs.existsSync(cookies)) args.push('--cookies', cookies);
  args.push('--', url);
  const out = await runYtdlpCapture(args, 60000);
  if (out.code !== 0) return null;
  let info;
  try { info = JSON.parse(String(out.stdout || '').trim()); } catch { return null; }
  const rawEntries = Array.isArray(info?.entries) ? info.entries : [];
  const episodes = rawEntries
    .map((entry, idx) => ({
      index: idx + 1,
      title: String(entry.title || '').trim() || `第 ${idx + 1} 集`,
      url: String(entry.webpage_url || entry.url || '').trim(),
      duration: Number(entry.duration) || 0,
      thumbnail: String(entry.thumbnail || '').trim(),
    }))
    .filter((entry) => /^https?:\/\//i.test(entry.url))
    .slice(0, 2000);
  const site = String(info?.extractor_key || info?.extractor || '').trim().toLowerCase();
  if (episodes.length < 2) {
    return {
      isPlaylist: false,
      site,
      title: String(info?.title || episodes[0]?.title || '').trim(),
      duration: Number(info?.duration || episodes[0]?.duration) || 0,
    };
  }
  return {
    isPlaylist: true,
    site,
    title: String(info.title || '').trim() || '未命名剧集',
    count: episodes.length,
    episodes,
    totalReported: Number(info.playlist_count) || episodes.length,
  };
}

/** 兼容旧调用：只把 B 站剧集当作合集。 */
export async function inspectBilibiliPlaylist(url) {
  if (!isBilibiliUrl(url)) return null;
  const info = await inspectMediaPlaylist(url);
  return info?.isPlaylist ? info : null;
}

function runYtdlp(args, { conn, jobId, lastPctRef, timeoutMs = 45 * 60 * 1000, progressBase = 0, progressSpan = 100 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(ytdlpBin(), args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let stdout = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('处理超时')); }, timeoutMs);
    child.stdout.on('data', (buf) => {
      const text = buf.toString();
      stdout = (stdout + text).slice(-8000);
      const m = text.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
      if (m) {
        const raw = Math.min(100, Math.floor(Number(m[1])));
        const pct = Math.min(99, Math.max(0, Math.round(progressBase + (raw / 100) * progressSpan)));
        if (pct > lastPctRef.value) {
          lastPctRef.value = pct;
          updateJob(conn, jobId, { progress: pct, message: `已获取 ${raw}%` });
        }
      }
    });
    child.stderr.on('data', (buf) => { stderr = (stderr + buf.toString()).slice(-8000); });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** 瞬时错误（B 站偶发 No video formats）自动重试；其余错误带 stderr 摘要抛给任务。 */
async function runYtdlpWithRetry(args, opts) {
  let result;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    result = await runYtdlp(args, opts);
    if (result.code === 0) return result;
    const text = `${result.stderr}\n${result.stdout}`;
    const transient = TRANSIENT_ERRORS.some((t) => text.includes(t));
    if (!transient || attempt === 3) break;
    updateJob(opts.conn, opts.jobId, { message: `解析暂时失败，重试 ${attempt + 1}/3…` });
    await new Promise((r) => setTimeout(r, 3000 * attempt));
  }
  const text = `${result.stderr}\n${result.stdout}`;
  const firstErr = text.split('\n').find((l) => l.startsWith('ERROR:')) || text.trim().slice(-300);
  throw new Error(firstErr || `yt-dlp 退出码 ${result.code}`);
}

function ffmpegLocationArgs() {
  const bin = ffmpegBin();
  return bin && bin !== 'ffmpeg' ? ['--ffmpeg-location', bin] : [];
}

function audioArgs(url, tmpdir) {
  const args = [
    '--no-playlist', '--no-part', '--newline', '--progress',
    '-x', '--audio-format', 'm4a', '--audio-quality', '0',
    '-P', tmpdir, '-o', 'audio.%(ext)s',
    ...ffmpegLocationArgs(),
  ];
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && fs.existsSync(cookies)) args.push('--cookies', cookies);
  args.push('--', url);
  return args;
}

function videoArgs(url, fileBase) {
  const args = ['--no-playlist', '--no-part', '--newline', '--progress',
    '-o', path.join(paths.MEDIA_DIR, `${fileBase}.%(ext)s`),
    ...ffmpegLocationArgs(),
  ];
  if (ffmpegAvailable()) args.push('-f', 'bv*+ba/b', '--merge-output-format', 'mp4');
  else args.push('-f', 'b[ext=mp4]/b');
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && fs.existsSync(cookies)) args.push('--cookies', cookies);
  args.push('--', url);
  return args;
}

function findAudioIn(dir) {
  const names = fs.readdirSync(dir).filter((n) => /^audio\.(m4a|webm|opus|mp3|aac|wav|flac)$/i.test(n));
  if (!names.length) return null;
  const p = path.join(dir, names[0]);
  return { filePath: p, size: fs.statSync(p).size };
}

function probeDuration(file) {
  if (!ffprobeAvailable()) return 0;
  const out = spawnSync(ffprobeBin(), [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file,
  ], { timeout: 20000, encoding: 'utf8' });
  const value = Number(String(out.stdout || '').trim());
  return Number.isFinite(value) ? Math.round(value) : 0;
}

function convertToMp3(src, dst) {
  const out = spawnSync(ffmpegBin(), [
    '-nostdin', '-y', '-i', src,
    '-codec:a', 'libmp3lame', '-q:a', '0',
    '-map_metadata', '0', '-id3v2_version', '3', dst,
  ], { timeout: 20 * 60 * 1000, encoding: 'utf8' });
  if (out.status !== 0) {
    throw new Error(`音频转码失败：${String(out.stderr || '').trim().split('\n').slice(-2).join(' ').slice(0, 240)}`);
  }
}

/**
 * 音频链路参考 WorkBuddy bilibili-audio skill：
 * yt-dlp 先抽最佳音轨到临时目录 → ffmpeg 转 MP3 V0 → ffprobe 校验时长 → 清理临时文件。
 * B 站音轨本身是 AAC，MP3 V0 接近透明；无损 FLAC 不会提升音质，故默认 MP3。
 */
async function downloadAudioWithYtdlp(job, url, fileBase, conn, title, progress = {}) {
  if (!ffmpegAvailable()) throw new Error('服务器未安装 ffmpeg，无法转换音频');
  const tmpdir = fs.mkdtempSync(path.join(paths.MEDIA_DIR, 'tmp-'));
  try {
    const lastPctRef = { value: 0 };
    await runYtdlpWithRetry(audioArgs(url, tmpdir), { conn, jobId: job.id, lastPctRef, ...progress });
    const found = findAudioIn(tmpdir);
    if (!found) throw new Error('导入完成但没有找到音频文件');
    updateJob(conn, job.id, { progress: 99, message: '正在转码为 MP3…' });
    const mp3Path = path.join(paths.MEDIA_DIR, `${fileBase}.mp3`);
    convertToMp3(found.filePath, mp3Path);
    const duration = probeDuration(mp3Path);
    if (!duration) throw new Error('音频文件校验失败（时长为 0）');
    return {
      filePath: mp3Path,
      fileName: `${sanitizeName(title)}.mp3`,
      fileType: 'audio/mpeg',
      fileSize: fs.statSync(mp3Path).size,
      duration,
      title,
    };
  } finally {
    try { fs.rmSync(tmpdir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function downloadVideoWithYtdlp(job, url, fileBase, conn, title, progress = {}) {
  const lastPctRef = { value: 0 };
  await runYtdlpWithRetry(videoArgs(url, fileBase), { conn, jobId: job.id, lastPctRef, ...progress });
  const names = fs.readdirSync(paths.MEDIA_DIR).filter((n) => n.startsWith(`${fileBase}.`));
  if (!names.length) throw new Error('导入完成但没有找到输出文件');
  const p = path.join(paths.MEDIA_DIR, names[0]);
  const ext = extOf(p);
  return {
    filePath: p,
    fileName: `${sanitizeName(title)}.${ext}`,
    fileType: ext === 'mp4' ? 'video/mp4' : 'video/*',
    fileSize: fs.statSync(p).size,
    duration: probeDuration(p),
    title,
  };
}

async function downloadWithYtdlp(job, url, fileBase, conn) {
  const status = ytdlpStatus();
  if (!status.available) {
    throw new Error('服务器未安装 yt-dlp，无法解析网页视频。请改用直链，或为服务器安装 yt-dlp');
  }
  const meta = ytdlpMeta(url);
  const title = job.title || meta.title || '未命名媒体';
  updateJob(conn, job.id, { title, message: '正在导入…' });
  const saved = job.mode === 'audio'
    ? await downloadAudioWithYtdlp(job, url, fileBase, conn, title)
    : await downloadVideoWithYtdlp(job, url, fileBase, conn, title);
  saved.thumbnailUrl = meta.thumbnail;
  saved.duration = saved.duration || meta.duration;
  saved.title = saved.title || meta.title;
  return saved;
}

function insertDownloadedItem(conn, {
  kind, groupId, title, url, filePath, fileName, fileType, fileSize, duration, cover,
}) {
  const id = uid('mi_');
  const now = nowIso();
  conn.prepare(
    `INSERT INTO media_items(id,kind,group_id,title,description,source,url,file_path,file_name,file_type,file_size,duration,cover,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, kind, groupId || '', title, '', 'download', url || '',
    filePath, fileName, fileType, Number(fileSize) || 0,
    Number(duration) || 0, cover || '', now, now,
  );
  return id;
}

async function downloadPlaylistCollection(job, { kind, mode, groupId, playlist }, conn) {
  const episodes = playlist.episodes || [];
  const total = episodes.length;
  const wantsAudio = kind === 'music' || mode === 'audio';
  const savedItems = [];
  const failures = [];
  // 逐条进度：让前端展开后能看到每个文件的名称和状态
  const entries = episodes.map((episode, idx) => ({
    index: idx + 1,
    title: (episode.title || `第 ${idx + 1} 集`).slice(0, 120),
    status: 'pending',
  }));
  const writeEntries = () => {
    updateJob(conn, job.id, { entries: JSON.stringify(entries) });
  };
  writeEntries();
  updateJob(conn, job.id, {
    title: playlist.title,
    message: `发现 ${total} 集，开始逐集导入…`,
  });

  for (let i = 0; i < total; i += 1) {
    const episode = episodes[i];
    const episodeTitle = episode.title || `第 ${i + 1} 集`;
    const title = playlist.title && !episodeTitle.includes(playlist.title)
      ? `${playlist.title} · ${episodeTitle}`
      : episodeTitle;
    const progressBase = Math.round((i / total) * 95);
    const progressSpan = Math.max(1, Math.floor(95 / total));
    entries[i].status = 'downloading';
    writeEntries();
    updateJob(conn, job.id, {
      progress: progressBase,
      message: `第 ${i + 1}/${total} 集：${title}`.slice(0, 180),
      title: playlist.title,
    });
    try {
      const fileBase = `media_${job.id}_${String(i + 1).padStart(3, '0')}`;
      const progress = { progressBase, progressSpan };
      const saved = wantsAudio
        ? await downloadAudioWithYtdlp(job, episode.url, fileBase, conn, title, progress)
        : await downloadVideoWithYtdlp(job, episode.url, fileBase, conn, title, progress);
      const cover = await buildCoverForItem({
        filePath: saved.filePath,
        kind,
        title,
        pageUrl: episode.url,
        thumbnailUrl: episode.thumbnail || '',
      });
      const itemId = insertDownloadedItem(conn, {
        kind,
        groupId,
        title,
        url: episode.url,
        filePath: saved.filePath,
        fileName: saved.fileName,
        fileType: saved.fileType,
        fileSize: saved.fileSize,
        duration: saved.duration,
        cover,
      });
      savedItems.push({ id: itemId, title });
      entries[i].status = 'done';
    } catch (e) {
      failures.push({ index: i + 1, title, message: String(e.message || e).slice(0, 200) });
      entries[i].status = 'failed';
      entries[i].error = String(e.message || e).slice(0, 160);
      console.warn(`[media] 剧集第 ${i + 1} 集失败: ${e.message}`);
    }
    writeEntries();
    updateJob(conn, job.id, {
      progress: Math.round(((i + 1) / total) * 95),
      message: `已完成 ${i + 1}/${total} 集`,
    });
  }

  if (!savedItems.length) {
    throw new Error(`剧集下载失败：${failures[0]?.message || '没有成功保存任何一集'}`);
  }
  return { items: savedItems, failures, title: playlist.title };
}

/**
 * 执行媒体下载任务：
 * 先按直链探测，能直连就流式落盘；否则交给 yt-dlp 解析网页（B 站等）。
 * 任务状态写库，前端轮询；单条落一条 media_items，剧集逐集落多条。
 */
export async function runMediaJob(jobId, {
  url, kind, mode, title, groupId, playlistAll = false, playlistInfo = null, playlistIndices = [],
}, conn = getActiveDb()) {
  const job = conn.prepare('SELECT * FROM media_jobs WHERE id=?').get(jobId);
  if (!job) return;
  fs.mkdirSync(paths.MEDIA_DIR, { recursive: true });
  updateJob(conn, jobId, { status: 'running', progress: 0, message: '正在解析地址…' });
  const fileBase = `media_${jobId}`;
  try {
    const selectedIndices = Array.isArray(playlistIndices)
      ? [...new Set(playlistIndices.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))]
      : [];
    if (playlistAll || selectedIndices.length) {
      const playlist = playlistInfo?.isPlaylist ? playlistInfo : await inspectMediaPlaylist(url);
      if (!playlist?.isPlaylist) {
        throw new Error(selectedIndices.length ? '没有识别到所选的剧集，请重新检查链接' : '没有识别到剧集，请重新检查链接');
      }
      const episodes = selectedIndices.length
        ? playlist.episodes.filter((episode) => selectedIndices.includes(episode.index))
        : playlist.episodes;
      if (!episodes.length) throw new Error('所选剧集不存在，请重新检查链接');
      const selectedPlaylist = { ...playlist, episodes, count: episodes.length };
      const result = await downloadPlaylistCollection(job, { kind, mode, groupId, playlist: selectedPlaylist }, conn);
      const message = result.failures.length
        ? `已保存 ${result.items.length}/${episodes.length} 集，${result.failures.length} 集失败`
        : `已保存${selectedIndices.length ? '所选' : '全部'} ${result.items.length} 集`;
      updateJob(conn, jobId, {
        status: 'done', progress: 100, message,
        itemId: result.items[0].id, title: result.title,
      });
      return;
    }
    const probe = await probeDirect(url);
    const wantsAudio = kind === 'music' || mode === 'audio';
    const probeAudio = isAudioType(probe.contentType) || AUDIO_EXT.has(probe.ext || '');
    const probeVideo = isVideoType(probe.contentType) || VIDEO_EXT.has(probe.ext || '');
    let saved;
    if (probe.direct && wantsAudio && probeAudio) {
      // 直链本身就是音频：直接保存
      saved = await downloadDirect(job, probe.finalUrl || url, fileBase, conn);
    } else if (probe.direct && !wantsAudio && probeVideo) {
      // 直链本身就是视频，且要视频：直接保存
      saved = await downloadDirect(job, probe.finalUrl || url, fileBase, conn);
    } else if (probe.direct && wantsAudio && probeVideo) {
      // 直链是视频但只需要声音：交给 yt-dlp + ffmpeg 提取音轨
      saved = await downloadWithYtdlp(job, probe.finalUrl || url, fileBase, conn);
    } else if (probe.direct && !wantsAudio && probeAudio) {
      throw new Error('这个地址是音频；如果要保存声音，请选择「仅音频」');
    } else {
      // 网页地址（B 站等）：交给 yt-dlp 解析
      saved = await downloadWithYtdlp(job, url, fileBase, conn);
    }
    const now = nowIso();
    const itemId = uid('mi_');
    const resolvedTitle = title || saved.title || saved.fileName.replace(/\.[^.]+$/, '') || '未命名媒体';
    updateJob(conn, jobId, { progress: 99, message: '正在生成封面…' });
    const cover = await buildCoverForItem({
      filePath: saved.filePath, kind, title: resolvedTitle,
      pageUrl: probe.direct ? '' : url, thumbnailUrl: saved.thumbnailUrl || '',
    });
    conn.prepare(
      `INSERT INTO media_items(id,kind,group_id,title,description,source,url,file_path,file_name,file_type,file_size,duration,cover,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      itemId, kind, groupId || '', resolvedTitle,
      '', 'download', url, saved.filePath, saved.fileName, saved.fileType, saved.fileSize,
      Number(saved.duration) || 0, cover, now, now,
    );
    updateJob(conn, jobId, { status: 'done', progress: 100, message: '已保存到媒体库', itemId, title: resolvedTitle });
  } catch (e) {
    updateJob(conn, jobId, { status: 'failed', message: String(e.message || e).slice(0, 300) });
  }
}

export { AUDIO_EXT, VIDEO_EXT };
