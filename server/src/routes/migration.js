import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { auth, requireParent } from '../auth.js';
import { logEvent, uid } from '../db.js';
import {
  deleteUploadedBackup, importBackup, inspectBackup, isMigrationBusy,
  maxMigrationUploadBytes, MIGRATION_MODULES, streamFullBackup, UPLOAD_DIR,
} from '../dataMigration.js';

const r = Router();
r.use(auth, requireParent);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => cb(null, `bak_${uid().replace(/[^a-z0-9]/gi, '')}.tar.gz`),
  }),
  limits: { fileSize: maxMigrationUploadBytes(), files: 1 },
  fileFilter: (req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    if (name.endsWith('.tar.gz') || name.endsWith('.tgz')) return cb(null, true);
    return cb(Object.assign(new Error('请选择 .tar.gz 格式的易生花备份'), { status: 400 }));
  },
});

function backupPath(backupId) {
  const name = String(backupId || '');
  if (!/^bak_[a-z0-9]+\.tar\.gz$/i.test(name)) return '';
  const full = path.join(UPLOAD_DIR, name);
  return fs.existsSync(full) ? full : '';
}

r.get('/modules', (req, res) => {
  res.json({
    modules: MIGRATION_MODULES.map(({ key, kind, label, desc }) => ({ key, kind, label, desc })),
    maxUploadBytes: maxMigrationUploadBytes(),
  });
});

/** 全量导出：两套数据库快照 + 所有资源文件，流式下载。 */
r.get('/export', async (req, res) => {
  if (isMigrationBusy()) {
    return res.status(409).json({ error: 'migration_busy', message: '正在执行数据迁移，请稍后再导出' });
  }
  logEvent({ actor: 'parent', type: 'migration.export', payload: { at: new Date().toISOString() } });
  try {
    await streamFullBackup(res);
  } catch (e) {
    if (!res.headersSent) {
      res.status(e.status || 500).json({ error: 'export_failed', message: e.message || '导出失败' });
    } else {
      res.destroy();
    }
  }
});

/** 上传备份并检查清单/可选模块，不修改现有数据。 */
r.post('/inspect', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file_required', message: '请选择备份文件' });
  try {
    const out = await inspectBackup(req.file.path);
    res.json({
      backupId: req.file.filename,
      fileName: req.file.originalname || req.file.filename,
      size: req.file.size,
      ...out,
    });
  } catch (e) {
    deleteUploadedBackup(req.file.path);
    res.status(e.status || 400).json({ error: 'inspect_failed', message: e.message || '备份检查失败' });
  }
});

/** 执行模块覆盖导入；confirm=true 是服务端的二次确认门闩。 */
r.post('/import', async (req, res) => {
  if (req.body?.confirm !== true) {
    return res.status(400).json({ error: 'confirm_required', message: '导入前需要二次确认' });
  }
  const file = backupPath(req.body?.backupId);
  if (!file) return res.status(404).json({ error: 'backup_not_found', message: '备份文件不存在，请重新上传并检查' });
  try {
    const out = await importBackup({
      file,
      moduleKeys: req.body?.modules,
      token: req.token,
      session: req.session,
    });
    logEvent({
      actor: 'parent', type: 'migration.import',
      payload: { backupId: path.basename(file), modules: out.modules, mode: out.mode },
    });
    deleteUploadedBackup(file);
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e.status || 500).json({ error: 'import_failed', message: e.message || '导入失败' });
  }
});

export default r;
