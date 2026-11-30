/**
 * 全量数据迁移。
 *
 * 备份是标准 tar.gz，包含：
 *   manifest.json
 *   db/easy-tutor.db       家庭空间数据库快照
 *   db/school.db           学校空间数据库快照
 *   files/books|textbooks|reading|media|homework|research|imports/...
 *
 * 导出时用 SQLite VACUUM INTO 生成一致快照，其余文件流式压缩，不在内存里组装整包。
 * 导入按模块覆盖；数据库模块会短暂关闭连接、替换文件后重新打开，不需要重启进程。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import archiver from 'archiver';
import {
  closeDatabases, getSchoolDb, getSystemDb, getSystemSetting, paths, reopenDatabases, SCHOOL_DB_PATH,
} from './db.js';

const BACKUP_FORMAT = 'easy-tutor-backup';
const BACKUP_VERSION = 1;
const MIGRATION_DIR = path.join(paths.DATA_DIR, '.migration');
export const UPLOAD_DIR = path.join(MIGRATION_DIR, 'uploads');
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024 * 1024;

export const MIGRATION_MODULES = [
  {
    key: 'family_db', kind: 'db', label: '家庭空间数据库',
    desc: '孩子、家庭教材、作业、问答、站内信、系统设置与审计等全部 SQLite 数据。',
    paths: ['db/easy-tutor.db'],
  },
  {
    key: 'school_db', kind: 'db', label: '学校空间数据库',
    desc: '学校、班级、学生、教师、评语、评教与教研等全部 SQLite 数据。',
    paths: ['db/school.db'],
  },
  {
    key: 'textbooks', kind: 'files', label: '教材与课本文件',
    desc: 'data/books 与 data/textbooks 下的课本 PDF、页面图片和导入缓存。',
    paths: ['files/books', 'files/textbooks'],
  },
  {
    key: 'reading', kind: 'files', label: '课外书文件',
    desc: 'data/reading 下的课外书原文件（PDF / TXT / EPUB / MOBI 等）。',
    paths: ['files/reading'],
  },
  {
    key: 'media', kind: 'files', label: '音乐与视频',
    desc: 'data/media 下的音频、视频和导入临时文件。',
    paths: ['files/media'],
  },
  {
    key: 'homework', kind: 'files', label: '作业与评价文件',
    desc: 'data/homework 下的作业原图、提交照片和 AI 评价文件。',
    paths: ['files/homework'],
  },
  {
    key: 'research', kind: 'files', label: '教研资源文件',
    desc: 'data/research 下的教研项目附件与资源。',
    paths: ['files/research'],
  },
  {
    key: 'imports', kind: 'files', label: '导入缓存',
    desc: 'data/imports 下的内容包导入临时文件。',
    paths: ['files/imports'],
  },
];

const MODULE_MAP = new Map(MIGRATION_MODULES.map((module) => [module.key, module]));
let busy = false;
let exporting = false;

export function isMigrationBusy() { return busy; }
export function isMigrationExporting() { return exporting; }
export function maxMigrationUploadBytes() { return MAX_UPLOAD_BYTES; }

function ensureMigrationDirs() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function removeIfExists(file) {
  try { fs.rmSync(file, { recursive: true, force: true }); } catch { /* ignore */ }
}

function snapshotDb(conn, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  removeIfExists(target);
  const escaped = target.replace(/'/g, "''");
  conn.exec(`VACUUM INTO '${escaped}';`);
}

function safeArchivePath(name) {
  const value = String(name || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!value || value.startsWith('/') || /[\0\r\n]/.test(value)) return '';
  const parts = value.split('/');
  if (parts.some((part) => part === '..' || part === '')) return '';
  if (value === 'manifest.json') return value;
  if (value === 'db/easy-tutor.db' || value === 'db/school.db') return value;
  const prefixes = MIGRATION_MODULES.flatMap((module) => module.paths.filter((item) => item.startsWith('files/')));
  if (prefixes.some((prefix) => value === prefix || value.startsWith(`${prefix}/`))) return value;
  return '';
}

function listArchive(file) {
  ensureMigrationDirs();
  return new Promise((resolve, reject) => {
    const child = spawn('tar', ['-tzf', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const entries = new Set();
    let invalid = '';
    child.stdout.on('data', (buf) => {
      stdout += buf.toString('utf8');
      let idx;
      while ((idx = stdout.indexOf('\n')) >= 0) {
        const line = stdout.slice(0, idx).trim();
        stdout = stdout.slice(idx + 1);
        if (!line) continue;
        const safe = safeArchivePath(line);
        if (!safe && !invalid) invalid = line;
        else if (safe) entries.add(safe);
      }
    });
    child.stderr.on('data', (buf) => { stderr = (stderr + buf.toString()).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (invalid) return reject(Object.assign(new Error(`备份包包含不允许的路径：${invalid}`), { status: 400 }));
      if (code !== 0) return reject(Object.assign(new Error(`无法读取备份包：${stderr || `tar ${code}`}`), { status: 400 }));
      return resolve(entries);
    });
  });
}

function readManifest(file) {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', ['-xzOf', file, 'manifest.json'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (buf) => { stdout = (stdout + buf.toString()).slice(0, 4 * 1024 * 1024); });
    child.stderr.on('data', (buf) => { stderr = (stderr + buf.toString()).slice(-3000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        return reject(Object.assign(new Error(`备份包缺少 manifest.json：${stderr || code}`), { status: 400 }));
      }
      try {
        const manifest = JSON.parse(stdout);
        if (manifest?.format !== BACKUP_FORMAT || Number(manifest.version) !== BACKUP_VERSION) {
          throw new Error('备份格式或版本不受支持');
        }
        return resolve(manifest);
      } catch (e) {
        return reject(Object.assign(new Error(e.message || '备份清单格式不正确'), { status: 400 }));
      }
    });
  });
}

function moduleAvailable(module, entries) {
  return module.paths.some((archivePath) => (
    entries.has(archivePath) || [...entries].some((entry) => entry.startsWith(`${archivePath}/`))
  ));
}

function moduleStatuses(entries, manifest) {
  const manifestMap = new Map((manifest?.modules || []).map((m) => [m.key, m]));
  return MIGRATION_MODULES.map((module) => ({
    ...module,
    available: moduleAvailable(module, entries),
    archivedLabel: manifestMap.get(module.key)?.label || module.label,
  }));
}

function runTarExtract(file, cwd, memberListFile) {
  return new Promise((resolve, reject) => {
    const child = spawn('tar', ['-xzf', file, '-C', cwd, '-T', memberListFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (buf) => { stderr = (stderr + buf.toString()).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) return resolve();
      return reject(new Error(`解压备份失败：${stderr || `tar ${code}`}`));
    });
  });
}

function archiveDbFile(key) {
  return key === 'family_db' ? paths.DB_PATH : SCHOOL_DB_PATH;
}

function restoreCurrentSession(token, session) {
  if (!token || !session) return;
  const insert = (conn) => {
    try {
      conn.prepare(
        `INSERT OR IGNORE INTO sessions(token,role,learner_id,user_id,created_at,expires_at)
         VALUES(?,?,?,?,?,?)`,
      ).run(
        token, session.role, session.learner_id || null, session.user_id || '',
        session.created_at, session.expires_at,
      );
    } catch { /* 备份库版本旧时，重新登录即可 */ }
  };
  insert(getSystemDb());
  insert(getSchoolDb());
}

function movePath(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.renameSync(source, target);
}

/**
 * 生成全量备份并直接流到 HTTP 响应。
 */
export async function streamFullBackup(res) {
  if (busy || exporting) throw Object.assign(new Error('正在执行数据迁移，请稍后再试'), { status: 409 });
  exporting = true;
  ensureMigrationDirs();
  const temp = fs.mkdtempSync(path.join(MIGRATION_DIR, 'export-'));
  const dbDir = path.join(temp, 'db');
  fs.mkdirSync(dbDir, { recursive: true });
  try {
    snapshotDb(getSystemDb(), path.join(dbDir, 'easy-tutor.db'));
    snapshotDb(getSchoolDb(), path.join(dbDir, 'school.db'));
    const manifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: new Date().toISOString(),
      mode: getSystemSetting('mode', 'family') === 'school' ? 'school' : 'family',
      modules: MIGRATION_MODULES.map((module) => ({
        key: module.key, label: module.label, kind: module.kind,
        paths: module.paths,
        available: module.paths.some((archivePath) => {
          if (archivePath.startsWith('db/')) return fs.existsSync(path.join(temp, archivePath));
          return fs.existsSync(path.join(paths.DATA_DIR, archivePath.replace(/^files\//, '')));
        }),
      })),
    };
    const filename = `easy-tutor-backup-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.tar.gz`;
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');

    const archive = archiver('tar', { gzip: true, gzipOptions: { level: 6 } });
    await new Promise((resolve, reject) => {
      let finished = false;
      const finish = (error) => {
        if (finished) return;
        finished = true;
        if (error) reject(error); else resolve();
      };
      archive.on('warning', (err) => { if (err.code !== 'ENOENT') console.warn('[migration] archive warning', err.message); });
      archive.on('error', finish);
      archive.on('end', () => finish());
      res.on('close', () => {
        if (!res.writableEnded) {
          try { archive.abort(); } catch { /* ignore */ }
          finish(new Error('客户端已断开'));
        }
      });
      archive.pipe(res);
      archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
      archive.file(path.join(dbDir, 'easy-tutor.db'), { name: 'db/easy-tutor.db' });
      archive.file(path.join(dbDir, 'school.db'), { name: 'db/school.db' });
      for (const module of MIGRATION_MODULES) {
        if (module.kind !== 'files') continue;
        for (const archivePath of module.paths) {
          const sourcePath = path.join(paths.DATA_DIR, archivePath.replace(/^files\//, ''));
          if (fs.existsSync(sourcePath)) archive.directory(sourcePath, archivePath);
        }
      }
      archive.finalize().catch(finish);
    });
  } finally {
    exporting = false;
    removeIfExists(temp);
  }
}

export async function inspectBackup(file) {
  const entries = await listArchive(file);
  const manifest = await readManifest(file);
  const modules = moduleStatuses(entries, manifest);
  return {
    manifest: {
      format: manifest.format,
      version: manifest.version,
      createdAt: manifest.createdAt,
      mode: manifest.mode,
    },
    modules,
    archiveEntries: entries.size,
  };
}

/**
 * 按模块覆盖导入。database 模块会关闭连接、替换文件并重新打开。
 */
export async function importBackup({
  file, moduleKeys, token, session,
}) {
  if (busy || exporting) throw Object.assign(new Error('另一个数据迁移任务正在进行'), { status: 409 });
  const selectedKeys = [...new Set(Array.isArray(moduleKeys) ? moduleKeys : [])]
    .filter((key) => MODULE_MAP.has(key));
  if (!selectedKeys.length) throw Object.assign(new Error('请至少选择一个要导入的模块'), { status: 400 });
  const entries = await listArchive(file);
  const selected = selectedKeys.map((key) => MODULE_MAP.get(key));
  const unavailable = selected.filter((module) => !moduleAvailable(module, entries));
  if (unavailable.length) {
    throw Object.assign(new Error(`备份中不包含所选模块：${unavailable.map((m) => m.label).join('、')}`), { status: 400 });
  }

  busy = true;
  ensureMigrationDirs();
  const temp = fs.mkdtempSync(path.join(MIGRATION_DIR, 'import-'));
  const staging = path.join(temp, 'staging');
  const backupRoot = path.join(temp, 'backup');
  fs.mkdirSync(staging, { recursive: true });
  fs.mkdirSync(backupRoot, { recursive: true });
  const appliedFiles = [];
  const appliedDbs = [];
  let databasesClosed = false;
  let databasesTouched = false;
  let completed = false;

  try {
    const memberSet = new Set();
    for (const module of selected) {
      for (const archivePath of module.paths) {
        if (entries.has(archivePath)) memberSet.add(archivePath);
        for (const entry of entries) {
          if (entry.startsWith(`${archivePath}/`)) memberSet.add(entry);
        }
      }
    }
    if (!memberSet.size) throw Object.assign(new Error('所选模块在备份中没有可导入的文件'), { status: 400 });
    const memberListFile = path.join(temp, 'members.txt');
    fs.writeFileSync(memberListFile, [...memberSet].join('\n') + '\n');
    await runTarExtract(file, staging, memberListFile);

    // 先替换文件目录，最后再替换数据库，避免数据库先指向尚未就位的文件。
    for (const module of selected.filter((item) => item.kind === 'files')) {
      for (const archivePath of module.paths) {
        const source = path.join(staging, archivePath);
        if (!fs.existsSync(source)) continue;
        const relative = archivePath.replace(/^files\//, '');
        const target = path.join(paths.DATA_DIR, relative);
        const backup = path.join(backupRoot, relative);
        const hadOld = fs.existsSync(target);
        if (hadOld) {
          fs.mkdirSync(path.dirname(backup), { recursive: true });
          fs.renameSync(target, backup);
        }
        movePath(source, target);
        appliedFiles.push({ target, backup, hadOld });
      }
    }

    const dbSelected = selected.filter((item) => item.kind === 'db');
    if (dbSelected.length) {
      databasesClosed = true;
      closeDatabases();
      for (const module of dbSelected) {
        const source = path.join(staging, module.paths[0]);
        if (!fs.existsSync(source)) throw new Error(`备份中缺少 ${module.paths[0]}`);
        const target = archiveDbFile(module.key);
        const backup = path.join(backupRoot, path.basename(target));
        if (fs.existsSync(target)) {
          fs.mkdirSync(path.dirname(backup), { recursive: true });
          fs.renameSync(target, backup);
        }
        removeIfExists(`${target}-wal`);
        removeIfExists(`${target}-shm`);
        movePath(source, target);
        appliedDbs.push({ target, backup, hadOld: fs.existsSync(backup) });
      }
      reopenDatabases();
      databasesClosed = false;
      databasesTouched = true;
      restoreCurrentSession(token, session);
    }

    const mode = dbSelected.length ? (reopenMode()) : null;
    completed = true;
    return { modules: selectedKeys, mode };
  } catch (error) {
    // 数据库：恢复文件后重新打开连接。
    if (databasesClosed || databasesTouched) {
      try { closeDatabases(); } catch { /* ignore */ }
      for (const entry of [...appliedDbs].reverse()) {
        removeIfExists(entry.target);
        removeIfExists(`${entry.target}-wal`);
        removeIfExists(`${entry.target}-shm`);
        if (entry.hadOld && fs.existsSync(entry.backup)) {
          fs.renameSync(entry.backup, entry.target);
        }
      }
      try {
        reopenDatabases();
        restoreCurrentSession(token, session);
      } catch { /* 保留原始错误 */ }
    }
    // 文件目录：逆序恢复旧目录。
    for (const entry of [...appliedFiles].reverse()) {
      removeIfExists(entry.target);
      if (entry.hadOld && fs.existsSync(entry.backup)) {
        try { fs.renameSync(entry.backup, entry.target); } catch { /* ignore */ }
      }
    }
    throw error;
  } finally {
    busy = false;
    if (completed) removeIfExists(temp);
    else console.warn(`[migration] 导入未完成，临时备份保留在 ${temp}`);
  }
}

function reopenMode() {
  return getSystemSetting('mode', 'family') === 'school' ? 'school' : 'family';
}

export function deleteUploadedBackup(file) {
  removeIfExists(file);
}

export { BACKUP_FORMAT, BACKUP_VERSION };
