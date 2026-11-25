import React, { useRef, useState } from 'react';
import { Modal, useToast } from '../components.jsx';
import { IconBookMarked, IconCheck, IconDownload, IconUpload } from '../icons.jsx';

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'easy-tutor-package.zip';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportPackageModal({
  title, description, options, onExport, onClose,
}) {
  const toast = useToast();
  const [scope, setScope] = useState(options[0]?.value || 'all');
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const out = await onExport(scope);
      saveBlob(out.blob, out.filename);
      toast('内容包已开始下载');
      onClose();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      onClose={() => { if (!busy) onClose(); }}
      footer={(
        <div className="modal-actions">
          <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button className="btn pri mini" onClick={run} disabled={busy}>
            <IconDownload size={14} />{busy ? '正在打包…' : '导出 ZIP'}
          </button>
        </div>
      )}
    >
      <p className="hint">{description}</p>
      <div className={`pkg-modes${options.length === 1 ? ' single' : ''}`}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`pkg-mode${scope === option.value ? ' on' : ''}`}
            onClick={() => setScope(option.value)}
          >
            <b>{option.label}</b>
            <span>{option.desc}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

function PackageBookRow({ book, changes = [], note = '', formatMeta }) {
  return (
    <div className="pkg-row">
      <div className="pkg-row-main">
        <b title={book.title}>{book.title}</b>
        <small>{formatMeta(book)}</small>
      </div>
      {(changes.length || note) ? (
        <div className="pkg-tags">
          {changes.map((change) => <span className="pkg-tag" key={change}>{change}</span>)}
          {note ? <span className="pkg-tag warn">{note}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function PackageGroup({ title, items, formatMeta, renderNote }) {
  if (!items.length) return null;
  return (
    <div className="pkg-group">
      <div className="pkg-group-head">{title}<span>{items.length}</span></div>
      <div className="pkg-list">
        {items.map((item) => (
          <PackageBookRow
            key={item.key || item.id || item.title}
            book={item.book || item}
            changes={item.changes || []}
            note={renderNote ? renderNote(item) : ''}
            formatMeta={formatMeta}
          />
        ))}
      </div>
    </div>
  );
}

export function ImportPackageModal({
  title, description, unit = '本', inspectFile, commitPackage, formatMeta,
  overwriteNote, onClose, onDone,
}) {
  const toast = useToast();
  const inputRef = useRef(null);
  const [pkg, setPkg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('merge');
  const [removeMissing, setRemoveMissing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function inspect(file) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) { setError('请选择 .zip 内容包'); return; }
    if (file.size > 300 * 1024 * 1024) { setError('内容包不能超过 300 MB'); return; }
    setBusy(true);
    setError('');
    setPkg(null);
    setResult(null);
    setMode('merge');
    setRemoveMissing(false);
    try {
      setPkg(await inspectFile(file));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function commit() {
    if (!pkg) return;
    setBusy(true);
    setError('');
    try {
      const out = await commitPackage({
        packageId: pkg.packageId,
        mode,
        removeMissing: mode === 'overwrite' && removeMissing,
      });
      setResult(out);
      await onDone();
      const parts = [
        out.created ? `新增 ${out.created} ${unit}` : '',
        out.updated ? `覆盖 ${out.updated} ${unit}` : '',
        out.resolved ? `解决冲突 ${out.resolved} ${unit}` : '',
        out.deleted ? `删除 ${out.deleted} ${unit}` : '',
      ].filter(Boolean);
      toast(parts.length ? `内容包导入完成：${parts.join('，')}` : '内容包已检查，没有需要变更的内容');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const applyCount = pkg ? (mode === 'merge'
    ? pkg.summary.new
    : pkg.summary.new + pkg.summary.update + pkg.summary.conflict) : 0;
  const deleteCount = pkg && mode === 'overwrite' && removeMissing ? pkg.summary.currentOnly : 0;
  const canApply = Boolean(pkg) && (applyCount > 0 || deleteCount > 0);
  const commitLabel = mode === 'merge'
    ? `导入 ${applyCount} ${unit}新内容`
    : `覆盖导入 ${applyCount} ${unit}${deleteCount ? `并删除 ${deleteCount} ${unit}` : ''}`;

  let footer = (
    <div className="modal-actions">
      <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
    </div>
  );
  if (result) {
    footer = <div className="modal-actions"><button className="btn pri mini" onClick={onClose}>完成</button></div>;
  } else if (pkg) {
    footer = (
      <div className="modal-actions">
        <button className="btn ghost mini" onClick={() => inputRef.current?.click()} disabled={busy}>重新选择</button>
        <span className="grow" />
        <button className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
        <button className="btn pri mini" onClick={commit} disabled={busy || !canApply}>
          {busy ? '导入中…' : canApply ? commitLabel : '没有需要变更的内容'}
        </button>
      </div>
    );
  }

  return (
    <Modal wide title={title} onClose={() => { if (!busy) onClose(); }} footer={footer}>
      <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => inspect(e.target.files?.[0])} />

      {result ? (
        <div className="pkg-result">
          <span className="empty-icon ok"><IconCheck size={22} /></span>
          <b>内容包导入完成</b>
          <p>
            新增 {result.created} {unit}，覆盖 {result.updated} {unit}，解决冲突 {result.resolved} {unit}，
            删除 {result.deleted} {unit}，跳过 {result.skipped} {unit}，完全一致 {result.unchanged} {unit}。
          </p>
          {result.warnings?.length ? <p className="pkg-error">{result.warnings.join('；')}</p> : null}
        </div>
      ) : !pkg ? (
        <>
          <div className="pkg-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); inspect(e.dataTransfer.files?.[0]); }}>
            <span className="pkg-drop-icon"><IconUpload size={24} /></span>
            <b>{busy ? '正在解析内容包…' : '选择或拖入内容包'}</b>
            <p>{description}</p>
            <button className="btn pri mini" onClick={() => inputRef.current?.click()} disabled={busy}>
              <IconUpload size={15} />{busy ? '正在比对…' : '选择 ZIP 文件'}
            </button>
          </div>
          {error ? <p className="pkg-error">{error}</p> : null}
        </>
      ) : (
        <>
          <div className="pkg-file">
            <span className="pkg-drop-icon"><IconBookMarked size={20} /></span>
            <div className="pkg-file-main">
              <b title={pkg.filename}>{pkg.filename}</b>
              <span>共 {pkg.summary.total} {unit} · {pkg.exportedAt ? `导出于 ${new Date(pkg.exportedAt).toLocaleString('zh-CN', { hour12: false })}` : '导出时间未知'}</span>
            </div>
            <button className="btn ghost mini" onClick={() => inputRef.current?.click()} disabled={busy}>重新选择</button>
          </div>

          <div className="pkg-summary">
            <div className="new"><span>新增</span><b>{pkg.summary.new}</b></div>
            <div className="upd"><span>有差异</span><b>{pkg.summary.update}</b></div>
            <div className="conflict"><span>冲突</span><b>{pkg.summary.conflict}</b></div>
            <div><span>当前库多出</span><b>{pkg.summary.currentOnly}</b></div>
            <div><span>完全一致</span><b>{pkg.summary.same}</b></div>
          </div>

          <PackageGroup title="新增内容" items={pkg.items?.new || []} formatMeta={formatMeta} />
          <PackageGroup title="需要覆盖的内容" items={pkg.items?.update || []} formatMeta={formatMeta} />
          <PackageGroup
            title="冲突内容"
            items={pkg.items?.conflict || []}
            formatMeta={formatMeta}
            renderNote={(item) => item.conflictReason || '与当前内容冲突'}
          />
          <PackageGroup title="当前库有、内容包没有" items={pkg.currentOnly || []} formatMeta={formatMeta} />
          {!pkg.items?.new?.length && !pkg.items?.update?.length && !pkg.items?.conflict?.length && !pkg.currentOnly?.length ? (
            <p className="pkg-empty">内容包与当前库完全一致，没有需要导入的变化。</p>
          ) : null}

          <div className="pkg-modes">
            <button type="button" className={`pkg-mode${mode === 'merge' ? ' on' : ''}`}
              onClick={() => { setMode('merge'); setRemoveMissing(false); }}>
              <b>增量导入</b>
              <span>只导入包内新增的内容；已有内容、冲突内容和包外内容都保持不动。</span>
            </button>
            <button type="button" className={`pkg-mode${mode === 'overwrite' ? ' on' : ''}`}
              onClick={() => setMode('overwrite')}>
              <b>全量覆盖</b>
              <span>新增缺失内容，替换有差异的内容；有冲突时用包内版本替换当前版本。</span>
            </button>
          </div>

          {mode === 'overwrite' && pkg.summary.currentOnly > 0 ? (
            <div className="pkg-option">
              <div>
                <b>同时删除包外内容</b>
                <span>当前库里有 {pkg.summary.currentOnly} {unit}不在包内，开启后会一并删除。</span>
              </div>
              <button
                type="button"
                className={`switch${removeMissing ? ' on' : ''}`}
                role="switch"
                aria-checked={removeMissing}
                aria-label="同时删除包外内容"
                onClick={() => setRemoveMissing((value) => !value)}
              ><span /></button>
            </div>
          ) : null}

          {mode === 'overwrite' ? <div className="pkg-warning">{overwriteNote}</div> : null}
          {error ? <p className="pkg-error">{error}</p> : null}
        </>
      )}
    </Modal>
  );
}
