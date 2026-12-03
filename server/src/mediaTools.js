import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import AdmZip from 'adm-zip';
import { paths } from './db.js';
import { ffmpegStatus, resetMediaToolCache, ytdlpStatus } from './mediaDownload.js';

const INSTALL_TIMEOUT_MS = 15 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const FFMPEG_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_LOG_LINES = 120;

let planCache;
let currentJob = null;

function commandWorks(command, args) {
  try {
    return spawnSync(command, args, { timeout: 4000, stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}

function brewPath() {
  const candidates = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew', '/home/linuxbrew/.linuxbrew/bin/brew'];
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  return commandWorks('brew', ['--version']) ? 'brew' : '';
}

function privileged(command, args) {
  if (process.getuid?.() === 0) return { cmd: command, args };
  if (!commandWorks('sudo', ['-n', 'true'])) return null;
  return { cmd: 'sudo', args: ['-n', command, ...args] };
}

function manualCommand({ ytdlp = true, ffmpeg = true } = {}) {
  if (process.platform === 'darwin') {
    const packages = [ytdlp ? 'yt-dlp' : '', ffmpeg ? 'ffmpeg' : ''].filter(Boolean);
    return `brew install ${packages.join(' ')}`;
  }
  if (process.platform === 'win32') {
    return [
      ytdlp ? 'winget install yt-dlp.yt-dlp' : '',
      ffmpeg ? 'winget install Gyan.FFmpeg' : '',
    ].filter(Boolean).join('\n');
  }
  const packages = [ytdlp ? 'yt-dlp' : '', ffmpeg ? 'ffmpeg' : ''].filter(Boolean).join(' ');
  if (commandWorks('dnf', ['--version'])) return `sudo dnf install -y ${packages}`;
  if (commandWorks('pacman', ['--version'])) return `sudo pacman -S --noconfirm ${packages}`;
  if (commandWorks('apk', ['--version'])) return `sudo apk add ${packages}`;
  return `sudo apt-get install -y ${packages}`;
}

function ffmpegManagerPlan() {
  if (process.platform === 'darwin') {
    const brew = brewPath();
    if (!brew) return null;
    return { label: 'Homebrew', display: 'brew install ffmpeg', commands: [{ cmd: brew, args: ['install', 'ffmpeg'] }] };
  }
  if (process.platform === 'win32') {
    if (!commandWorks('winget', ['--version'])) return null;
    return {
      label: 'winget',
      display: 'winget install Gyan.FFmpeg',
      commands: [{
        cmd: 'winget',
        args: ['install', '--id', 'Gyan.FFmpeg', '-e', '--accept-source-agreements', '--accept-package-agreements'],
      }],
    };
  }
  if (process.platform !== 'linux') return null;
  const brew = brewPath();
  if (brew) {
    return { label: 'Homebrew', display: 'brew install ffmpeg', commands: [{ cmd: brew, args: ['install', 'ffmpeg'] }] };
  }
  const managers = [
    { bin: 'apt-get', args: ['install', '-y', 'ffmpeg'], label: 'apt-get' },
    { bin: 'dnf', args: ['install', '-y', 'ffmpeg'], label: 'dnf' },
    { bin: 'yum', args: ['install', '-y', 'ffmpeg'], label: 'yum' },
    { bin: 'pacman', args: ['-S', '--noconfirm', 'ffmpeg'], label: 'pacman' },
    { bin: 'apk', args: ['add', 'ffmpeg'], label: 'apk' },
  ];
  for (const manager of managers) {
    if (!commandWorks(manager.bin, ['--version'])) continue;
    const run = privileged(manager.bin, manager.args);
    if (!run) continue;
    return {
      label: manager.label,
      display: `${run.cmd === 'sudo' ? 'sudo ' : ''}${manager.bin} ${manager.args.join(' ')}`,
      commands: [run],
    };
  }
  return null;
}

function buildPlan() {
  const missingYtdlp = !ytdlpStatus().available;
  const missingFfmpeg = !ffmpegStatus().available;
  if (!missingYtdlp && !missingFfmpeg) {
    return {
      missingYtdlp,
      missingFfmpeg,
      downloadYtdlp: false,
      downloadFfmpeg: false,
      label: '',
      display: '依赖已就绪',
      manual: '',
      commands: [],
    };
  }
  const windowsFfmpegDownload = process.platform === 'win32' && missingFfmpeg;
  const manager = missingFfmpeg && !windowsFfmpegDownload ? ffmpegManagerPlan() : null;
  const ytdlpMethod = missingYtdlp ? ytdlpInstallMethod() : null;
  const labels = [];
  if (ytdlpMethod) labels.push(ytdlpMethod.display);
  if (windowsFfmpegDownload) labels.push('下载官方 ffmpeg');
  if (manager) labels.push(manager.display);
  // ffmpeg 缺失且没有包管理器时，不假装能一键装完整。
  if (missingFfmpeg && !manager && !windowsFfmpegDownload) {
    return {
      missingYtdlp,
      missingFfmpeg,
      downloadYtdlp: false,
      downloadFfmpeg: false,
      label: '',
      display: '',
      manual: manualCommand({ ytdlp: missingYtdlp, ffmpeg: true }),
      commands: [],
    };
  }
  return {
    missingYtdlp,
    missingFfmpeg,
    downloadYtdlp: missingYtdlp,
    downloadFfmpeg: windowsFfmpegDownload,
    label: [ytdlpMethod?.label || '', windowsFfmpegDownload ? '官方二进制' : manager?.label || ''].filter(Boolean).join(' + '),
    display: labels.join('；'),
    manual: manualCommand({ ytdlp: missingYtdlp, ffmpeg: missingFfmpeg }),
    commands: manager?.commands || [],
  };
}

function installPlan() {
  if (planCache === undefined) planCache = buildPlan();
  return planCache;
}

function appendLog(text) {
  if (!currentJob || !text) return;
  const lines = String(text).replace(/\r/g, '').split('\n').filter(Boolean);
  currentJob.log.push(...lines);
  if (currentJob.log.length > MAX_LOG_LINES) currentJob.log.splice(0, currentJob.log.length - MAX_LOG_LINES);
}

function jobView() {
  if (!currentJob) return null;
  return {
    ...currentJob,
    log: currentJob.log.slice(-60),
  };
}

function statusView() {
  const plan = installPlan();
  return {
    platform: process.platform,
    canInstall: Boolean(plan.downloadYtdlp || plan.downloadFfmpeg || plan.commands.length),
    installer: plan.label || '',
    command: plan.display || '',
    manualCommand: plan.manual || '',
    ytdlp: ytdlpStatus(),
    ffmpeg: ffmpegStatus(),
    job: jobView(),
  };
}

function runCommand({ cmd, args }) {
  return new Promise((resolve, reject) => {
    appendLog(`$ ${cmd} ${args.join(' ')}`);
    const child = spawn(cmd, args, {
      env: {
        ...process.env,
        HOMEBREW_NO_AUTO_UPDATE: '1',
        HOMEBREW_NO_ANALYTICS: '1',
        DEBIAN_FRONTEND: 'noninteractive',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      appendLog('安装超时，已终止安装进程。');
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }, INSTALL_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => appendLog(String(chunk)));
    child.stderr.on('data', (chunk) => appendLog(String(chunk)));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${cmd} 退出码 ${code}`));
    });
  });
}

function pythonCommand() {
  if (commandWorks('python3', ['--version'])) return 'python3';
  if (commandWorks('python', ['--version'])) return 'python';
  return '';
}

function ytdlpInstallMethod() {
  const python = process.platform === 'win32' ? '' : pythonCommand();
  if (python && commandWorks(python, ['-m', 'pip', '--version'])) {
    return { label: 'pip', display: `安装 yt-dlp（${python} -m pip）` };
  }
  return { label: '官方二进制', display: '下载官方 yt-dlp' };
}

function ytdlpAsset() {
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  if (process.platform === 'win32') return 'yt-dlp.exe';
  if (process.platform === 'linux') {
    return process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  }
  return '';
}

async function installYtdlpWithPip(python) {
  const dir = path.join(paths.DATA_DIR, 'tools');
  fs.mkdirSync(dir, { recursive: true });
  const pyNext = path.join(dir, 'py.next');
  const pyFinal = path.join(dir, 'py');
  const target = path.join(dir, 'yt-dlp');
  fs.rmSync(pyNext, { recursive: true, force: true });
  await runCommand({
    cmd: python,
    args: ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--target', pyNext, 'yt-dlp'],
  });
  fs.rmSync(pyFinal, { recursive: true, force: true });
  fs.renameSync(pyNext, pyFinal);
  const script = `#!/bin/sh
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export PYTHONPATH="$DIR/py\${PYTHONPATH:+:$PYTHONPATH}"
export PYTHONWARNINGS=ignore
exec ${python} -m yt_dlp "$@"
`;
  fs.writeFileSync(target, script);
  fs.chmodSync(target, 0o755);
  const out = spawnSync(target, ['--version'], { timeout: 20_000, encoding: 'utf8' });
  if (out.status !== 0) {
    throw new Error(`pip 安装后 yt-dlp 无法运行：${String(out.stderr || out.stdout || '').trim().slice(0, 200)}`);
  }
  appendLog(`✔︎ yt-dlp ${String(out.stdout || '').trim().split('\n')[0] || ''} 已安装`);
}

async function downloadYtdlpBinary() {
  const asset = ytdlpAsset();
  if (!asset) throw new Error('当前系统没有可直接下载的 yt-dlp 二进制，请手动安装。');
  const dir = path.join(paths.DATA_DIR, 'tools');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  const temp = `${target}.download`;
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  appendLog(`$ 下载 ${url}`);
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`下载 yt-dlp 失败：HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1024 * 1024) throw new Error('下载的 yt-dlp 文件不完整，请重试。');
  fs.writeFileSync(temp, buffer);
  if (process.platform !== 'win32') fs.chmodSync(temp, 0o755);
  fs.rmSync(target, { force: true });
  fs.renameSync(temp, target);
  const out = spawnSync(target, ['--version'], { timeout: 20_000, encoding: 'utf8' });
  if (out.status !== 0) {
    throw new Error(`yt-dlp 下载后无法运行：${String(out.stderr || out.stdout || '').trim().slice(0, 200)}`);
  }
  appendLog(`✔︎ yt-dlp ${String(out.stdout || '').trim().split('\n')[0] || ''} 已安装`);
}

async function installYtdlp() {
  const python = process.platform === 'win32' ? '' : pythonCommand();
  if (python && commandWorks(python, ['-m', 'pip', '--version'])) {
    try {
      await installYtdlpWithPip(python);
      return;
    } catch (error) {
      appendLog(`pip 安装未成功：${error.message}，改用官方二进制…`);
      fs.rmSync(path.join(paths.DATA_DIR, 'tools', 'py.next'), { recursive: true, force: true });
    }
  }
  await downloadYtdlpBinary();
}

async function installWindowsFfmpeg() {
  const dir = path.join(paths.DATA_DIR, 'tools');
  fs.mkdirSync(dir, { recursive: true });
  const url = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
  appendLog(`$ 下载 ${url}`);
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(FFMPEG_DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`下载 ffmpeg 失败：HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 5 * 1024 * 1024) throw new Error('下载的 ffmpeg 压缩包不完整，请重试。');
  appendLog(`已下载 ${(buffer.length / 1024 / 1024).toFixed(1)} MB，正在解压…`);
  const entries = new AdmZip(buffer).getEntries();
  let found = false;
  for (const name of ['ffmpeg.exe', 'ffprobe.exe']) {
    const entry = entries.find((item) => {
      const entryName = String(item.entryName || '').replace(/\\/g, '/').toLowerCase();
      return entryName.endsWith(`/bin/${name}`);
    });
    if (!entry) {
      if (name === 'ffmpeg.exe') throw new Error('ffmpeg 压缩包中未找到 ffmpeg.exe');
      continue;
    }
    const target = path.join(dir, name);
    const temp = `${target}.download`;
    fs.writeFileSync(temp, entry.getData());
    fs.rmSync(target, { force: true });
    fs.renameSync(temp, target);
    if (name === 'ffmpeg.exe') found = true;
  }
  if (!found) throw new Error('没有从压缩包中解压出 ffmpeg.exe');
  const target = path.join(dir, 'ffmpeg.exe');
  const out = spawnSync(target, ['-version'], { timeout: 20_000, encoding: 'utf8' });
  if (out.status !== 0) {
    throw new Error(`ffmpeg 解压后无法运行：${String(out.stderr || out.stdout || '').trim().slice(0, 200)}`);
  }
  const first = String(out.stdout || '').trim().split('\n')[0] || '';
  appendLog(`✔︎ ${first} 已安装`);
}

async function runInstall(plan) {
  try {
    if (plan.downloadYtdlp) await installYtdlp();
    if (plan.downloadFfmpeg) await installWindowsFfmpeg();
    for (const command of plan.commands) await runCommand(command);
    resetMediaToolCache();
    const ytdlp = ytdlpStatus();
    const ffmpeg = ffmpegStatus();
    if (!ytdlp.available || !ffmpeg.available) {
      const missing = [
        !ytdlp.available ? 'yt-dlp' : '',
        !ffmpeg.available ? 'ffmpeg' : '',
      ].filter(Boolean).join('、');
      throw new Error(`安装命令已结束，但 ${missing} 仍不可用。可能需要重启 EasyTutor 服务，或手动检查安装日志。`);
    }
    currentJob.status = 'done';
    currentJob.error = '';
  } catch (error) {
    currentJob.status = 'failed';
    currentJob.error = error.message || '安装失败';
    appendLog(currentJob.error);
  } finally {
    currentJob.finishedAt = new Date().toISOString();
    planCache = undefined;
  }
}

/** 启动服务器端依赖安装；同一时间只允许一个安装任务。 */
export function startMediaToolsInstall() {
  if (currentJob?.status === 'running') {
    return { started: false, job: jobView() };
  }
  const plan = installPlan();
  currentJob = {
    id: `mti_${Date.now().toString(36)}`,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: '',
    installer: plan.label || '',
    command: plan.display || '',
    manualCommand: plan.manual || '',
    log: [],
    error: '',
  };
  if (!plan.downloadYtdlp && !plan.downloadFfmpeg && !plan.commands.length) {
    currentJob.status = 'failed';
    currentJob.finishedAt = new Date().toISOString();
    currentJob.error = plan.missingFfmpeg
      ? '当前服务器没有可用的自动安装方式，请使用下方命令手动安装。'
      : '依赖已经就绪，无需安装。';
    return { started: false, job: jobView() };
  }
  runInstall(plan);
  return { started: true, job: jobView() };
}

export function mediaToolsStatus() {
  return statusView();
}
