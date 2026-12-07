import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { db, paths } from './db.js';
import { ffmpegBin } from './mediaBinaries.js';

/**
 * 活动视频生成：把活动的照片串成幻灯片视频（缩放铺满 + 交叉淡入 + 标题/结尾字幕）。
 * 生成任务在 activity_videos 表登记，runVideoJob 异步执行，前端轮询状态。
 */

export function activityDir(activityId) {
  const dir = path.join(paths.ACTIVITIES_DIR, activityId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function run(bin, args, timeoutMs = 600000) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += String(d); if (err.length > 8000) err = err.slice(-4000); });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, error: code === 0 ? '' : err.slice(-800) }); });
  });
}

function binaryWorks(bin, args) {
  return run(bin, args, 15000).then((r) => r.ok);
}

let ffmpegOk = null;
async function ffmpegAvailable() {
  if (ffmpegOk === null) ffmpegOk = await binaryWorks(ffmpegBin(), ['-version']);
  return ffmpegOk;
}

function esc(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\\\'")
    .replace(/%/g, '\\%')
    .replace(/\n/g, ' ');
}

/**
 * 生成视频。photos: [{id, filePath, caption}]；title/caption 用于片头字幕。
 */
export async function runVideoJob(jobId) {
  const job = db.prepare('SELECT * FROM activity_videos WHERE id=?').get(jobId);
  if (!job) return;
  db.prepare("UPDATE activity_videos SET status='running', updated_at=? WHERE id=?").run(new Date().toISOString(), jobId);
  try {
    if (!(await ffmpegAvailable())) throw new Error('服务器缺少 ffmpeg，无法生成视频（可在影音库的工具安装里安装）');

    const photoRows = db.prepare(
      "SELECT * FROM activity_media WHERE activity_id=? AND kind='photo' ORDER BY sort, created_at",
    ).all(job.activity_id);
    // 指定了 photoIds 就按给定顺序；否则用全部照片
    let photos = photoRows;
    const spec = JSON.parse(job.spec || '[]');
    if (Array.isArray(spec.photoIds) && spec.photoIds.length) {
      const byId = new Map(photoRows.map((p) => [p.id, p]));
      photos = spec.photoIds.map((id) => byId.get(id)).filter(Boolean);
    }
    if (photos.length < 1) throw new Error('没有可用的照片，先上传照片再生成视频');

    const dir = activityDir(job.activity_id);
    const workDir = path.join(dir, `video-${jobId}`);
    fs.mkdirSync(workDir, { recursive: true });
    const outPath = path.join(dir, `${jobId}.mp4`);

    const perSec = 3;            // 每张照片停留秒数
    const fade = 0.6;            // 交叉淡入时长
    const W = 1280;
    const H = 720;
    const parts = [];
    for (let i = 0; i < photos.length; i += 1) {
      const input = photos[i].file_path;
      const partPath = path.join(workDir, `part-${String(i).padStart(3, '0')}.mp4`);
      const fadeOutStart = Math.max(0, perSec - fade);
      const vf = [
        `scale=${W}:${H}:force_original_aspect_ratio=increase`,
        `crop=${W}:${H}`,
        `fps=25`,
        `fade=t=in:st=0:d=${fade}${i > 0 ? '' : ''}`,
        `fade=t=out:st=${fadeOutStart}:d=${fade}`,
      ].join(',');
      const r = await run(ffmpegBin(), [
        '-y', '-loop', '1', '-i', input, '-t', String(perSec),
        '-vf', vf, '-r', '25', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', partPath,
      ]);
      if (!r.ok) throw new Error(`照片处理失败：${path.basename(String(photos[i].file_path))}`);
      parts.push(partPath);
    }

    // 拼接（同参数文件用 concat demuxer 最稳）
    const listFile = path.join(workDir, 'list.txt');
    fs.writeFileSync(listFile, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
    const joinArgs = ['-y', '-f', 'concat', '-safe', '0', '-i', listFile];
    const title = esc(job.caption || job.title || '家庭活动');
    if (photos.length >= 2) {
      joinArgs.push(
        '-vf', `drawtext=text='${title}':fontsize=44:fontcolor=white:borderw=2:bordercolor=black@0.6:x=(w-text_w)/2:y=h*0.12:enable='lt(t,${Math.min(3, perSec)})',fade=t=out:st=${Math.max(0, photos.length * perSec - 0.8)}:d=0.8`,
      );
    }
    joinArgs.push('-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outPath);
    let join = await run(ffmpegBin(), joinArgs);
    if (!join.ok && photos.length >= 2) {
      // drawtext 依赖系统字体，失败时退回无字幕版本
      const plain = ['-y', '-f', 'concat', '-safe', '0', '-i', listFile,
        '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outPath];
      join = await run(ffmpegBin(), plain);
    }
    if (!join.ok) throw new Error('视频合成失败');

    const size = fs.existsSync(outPath) ? fs.statSync(outPath).size : 0;
    db.prepare(
      "UPDATE activity_videos SET status='done', message='', file_path=?, file_size=?, photo_count=?, duration=?, updated_at=? WHERE id=?",
    ).run(outPath, size, photos.length, photos.length * perSec, new Date().toISOString(), jobId);
    // 清理中间片段
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  } catch (e) {
    db.prepare("UPDATE activity_videos SET status='failed', message=?, updated_at=? WHERE id=?")
      .run(String(e.message || e).slice(0, 300), new Date().toISOString(), jobId);
  }
}

