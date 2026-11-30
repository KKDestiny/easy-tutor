import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, useToast } from '../components.jsx';
import { IconAlert, IconCheckCircle, IconDatabase, IconDownload, IconRefresh, IconUpload } from '../icons.jsx';

const fmtSize = (bytes) => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
};

const fmtTime = (value) => (value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未知');

export default function DataMigration() {
  const toast = useToast();
  const [modules, setModules] = useState([]);
  const [backup, setBackup] = useState(null);
  const [selected, setSelected] = useState([]);
  const [inspecting, setInspecting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState('');
  const [fileName, setFileName] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    api.migrationModules()
      .then((out) => setModules(out.modules || []))
      .catch((e) => setError(e.message));
  }, []);

  async function inspectFile(file) {
    setFileName(file?.name || '');
    setBackup(null);
    setSelected([]);
    setDone(false);
    setError('');
    if (!file) return;
    setInspecting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const out = await api.inspectMigration(form);
      setBackup(out);
      setSelected(out.modules.filter((m) => m.available).map((m) => m.key));
    } catch (e) {
      setError(e.message);
    } finally {
      setInspecting(false);
    }
  }

  async function doImport() {
    if (!backup || !selected.length) return;
    setConfirmOpen(false);
    setImporting(true);
    setError('');
    try {
      await api.importMigration({
        backupId: backup.backupId,
        modules: selected,
        confirm: true,
      });
      setDone(true);
      toast('数据导入完成，即将刷新页面');
      window.setTimeout(() => window.location.reload(), 1200);
    } catch (e) {
      setError(e.message);
    } finally {
      setImporting(false);
    }
  }

  const availableModules = backup?.modules?.filter((m) => m.available) || [];
  const allSelected = availableModules.length > 0 && selected.length === availableModules.length;
  const selectedModules = (backup?.modules || []).filter((m) => selected.includes(m.key));
  const selectedLabels = selectedModules.map((m) => m.label);

  return (
    <section className="settings-panel migration-panel">
      <div className="settings-panel-head">
        <div>
          <h3>数据迁移</h3>
          <p>把家庭空间、学校空间、教材、课外书、音视频、作业与教研资源完整备份；恢复时按模块全量覆盖，不做增量合并。</p>
        </div>
        <span className="pill warn"><IconDatabase size={13} />系统级</span>
      </div>

      <div className="migration-grid">
        <section className="card migration-card">
          <span className="migration-ic"><IconDownload size={21} /></span>
          <div className="migration-copy">
            <h4>全量导出</h4>
            <p>包含两套 SQLite 数据库、教材原始文件、课外书、音乐视频、作业照片与教研资源。备份内含管理员密码哈希、SMTP 密码和模型 API Key，请妥善保管。</p>
            <p className="migration-note"><IconAlert size={13} />备份包可能很大，导出期间不要关闭页面或浏览器。</p>
          </div>
          <a className="btn pri" href={api.migrationExportUrl()} download>
            <IconDownload size={15} />导出完整备份
          </a>
        </section>

        <section className="card migration-card">
          <span className="migration-ic"><IconUpload size={21} /></span>
          <div className="migration-copy">
            <h4>全量 / 按模块导入</h4>
            <p>先选择备份文件并检查内容，再勾选要恢复的模块。每个模块都会整体覆盖当前数据，不合并、不增量导入。</p>
            <label className="migration-file">
              <input type="file" accept=".tar.gz,.tgz,application/gzip" disabled={inspecting || importing}
                onChange={(e) => inspectFile(e.target.files?.[0] || null)} />
              <span>{fileName || '选择 .tar.gz 备份文件'}</span>
              <b>{inspecting ? '检查中…' : '选择文件'}</b>
            </label>
          </div>
        </section>
      </div>

      {error ? <div className="callout danger migration-error"><b>操作失败</b><p>{error}</p></div> : null}

      {inspecting ? <div className="migration-status"><IconRefresh size={16} className="spin" />正在读取备份清单并检查文件，较大的备份可能需要几分钟…</div> : null}

      {backup ? (
        <section className="card migration-modules">
          <div className="card-head">
            <div>
              <h3>选择导入模块</h3>
              <p>备份创建于 {fmtTime(backup.manifest?.createdAt)} · {fmtSize(backup.size)} · 来源模式 {backup.manifest?.mode === 'school' ? '学校' : '家庭'}</p>
            </div>
            <div className="chips">
              <button type="button" className="btn ghost mini" onClick={() => setSelected(availableModules.map((m) => m.key))}>全选</button>
              <button type="button" className="btn ghost mini"
                onClick={() => setSelected(availableModules.filter((m) => !selected.includes(m.key)).map((m) => m.key))}>反选</button>
            </div>
          </div>

          <div className="migration-module-list">
            {backup.modules.map((module) => (
              <label className={`migration-module${module.available ? '' : ' unavailable'}`} key={module.key}>
                <input type="checkbox" disabled={!module.available || importing}
                  checked={selected.includes(module.key)}
                  onChange={() => setSelected((cur) => (
                    cur.includes(module.key) ? cur.filter((key) => key !== module.key) : [...cur, module.key]
                  ))} />
                <span className="migration-module-copy">
                  <b>{module.label}<span className={`pill ${module.kind === 'db' ? 'warn' : ''}`}>{module.kind === 'db' ? '数据库' : '文件'}</span></b>
                  <span>{module.desc}</span>
                </span>
                <span className={`pill ${module.available ? 'ok' : ''}`}>{module.available ? '可导入' : '备份中没有'}</span>
              </label>
            ))}
          </div>

          <div className="callout warn migration-warning">
            <b>覆盖导入说明</b>
            <p>所选模块会整体替换当前数据。数据库模块会恢复管理员账号、设置、孩子/学校、站内信与业务数据；文件模块会替换对应资源目录。不同模块之间不会做引用修复，建议按同一份备份一次导入所需模块。</p>
          </div>

          <div className="migration-modules-foot">
            <span className="muted">已选 {selected.length} / {availableModules.length} 个模块</span>
            <button type="button" className="btn pri" disabled={!selected.length || importing}
              onClick={() => setConfirmOpen(true)}>
              {importing ? '导入中…' : (allSelected ? '全量导入' : `导入所选模块（${selected.length}）`)}
            </button>
          </div>
        </section>
      ) : null}

      {done ? (
        <div className="callout ok migration-done"><IconCheckCircle size={16} /><b>数据已导入，页面即将刷新。</b></div>
      ) : null}

      {confirmOpen ? (
        <ConfirmDialog
          title="确认覆盖导入"
          danger
          busy={importing}
          confirmText={allSelected ? '确认全量覆盖' : '确认覆盖所选模块'}
          message={`将用备份「${backup?.fileName || '所选文件'}」覆盖以下 ${selected.length} 个模块：${selectedLabels.join('、')}。此操作会永久替换当前数据，无法撤销。`}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={doImport}
        >
          <div className="migration-confirm-note">
            <b>第二次确认</b>
            <span>导入期间其他页面会暂时不可用。数据库模块恢复后，管理员账号和登录密码也会切换为备份中的版本。</span>
          </div>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
