import React, { useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, useToast } from '../components.jsx';

/** 管理员主动重启后台；重启会中断正在进行的下载等长任务。 */
export default function ServiceRestartButton({ className = 'btn ghost mini', label = '重启服务' }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  async function restart() {
    setConfirm(false);
    setBusy(true);
    try {
      await api.restartService();
    } catch (e) {
      toast(e.message);
      setBusy(false);
      return;
    }
    const startedAt = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 3000));
    while (Date.now() - startedAt < 45000) {
      try {
        const res = await fetch('/api/health');
        if (res.ok) {
          toast('服务已重启，正在刷新页面');
          window.location.reload();
          return;
        }
      } catch { /* 服务重启期间连接失败，继续等待 */ }
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    setBusy(false);
    toast('服务重启超时，请检查服务器日志');
  }

  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => setConfirm(true)}>
        {busy ? '重启中…' : label}
      </button>
      {confirm ? (
        <ConfirmDialog
          title="重启 EasyTutor 服务"
          message="重启期间后台会短暂断开，正在进行的下载任务会随服务一起中断。已保存的数据不会丢失。确认现在重启？"
          confirmText="重启服务"
          busy={busy}
          onCancel={() => { if (!busy) setConfirm(false); }}
          onConfirm={restart}
        />
      ) : null}
    </>
  );
}
