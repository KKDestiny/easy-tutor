import fs from 'node:fs';
import path from 'node:path';
import { paths } from './db.js';

function managed(name) {
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const target = path.join(paths.DATA_DIR, 'tools', `${name}${suffix}`);
  return fs.existsSync(target) ? target : '';
}

/** 优先使用显式环境变量，其次使用应用自己安装的二进制。 */
export function ytdlpBin() {
  return String(process.env.YTDLP_PATH || '').trim() || managed('yt-dlp') || 'yt-dlp';
}

export function ffmpegBin() {
  return String(process.env.FFMPEG_PATH || '').trim() || managed('ffmpeg') || 'ffmpeg';
}

export function ffprobeBin() {
  return String(process.env.FFPROBE_PATH || '').trim() || managed('ffprobe') || 'ffprobe';
}
