import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import {
  ConfirmDialog, LearnerAvatar, Modal, Select, useToast,
} from '../components.jsx';
import AvatarCrop from './AvatarCrop.jsx';
import { IconPencil, IconPlus, IconTrash, IconUpload } from '../icons.jsx';
import './adminAccounts.css';

function initialOf(name) {
  return Array.from(String(name || '管'))[0] || '管';
}

function emptyDraft() {
  return { id: '', name: '', username: '', password: '', avatar: '', disabled: false, isPrimary: false };
}

/**
 * 系统设置里的管理员账号：
 * 主管理员是系统 owner；家长管理员有自己的登录账号和密码，家庭空间权限相同。
 * 家庭共读的家长名单直接来自这些账号。
 */
export default function AdminAccountsCard({ onProfileChanged }) {
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [currentId, setCurrentId] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [cropOpen, setCropOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const out = await api.adminAccounts();
      setItems(Array.isArray(out.items) ? out.items : []);
      setCurrentId(out.currentId || '');
    } catch (e) {
      setItems([]);
      toast(e.message || '读取管理员账号失败');
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  function openCreate() {
    setDraft({ ...emptyDraft(), isPrimary: false });
  }

  function openEdit(account) {
    setDraft({
      id: account.id,
      name: account.name || account.nickname || '',
      username: account.username || '',
      password: '',
      avatar: account.avatar || '',
      disabled: Boolean(account.disabled),
      isPrimary: Boolean(account.isPrimary),
    });
  }

  async function save() {
    if (!draft) return;
    const name = String(draft.name || '').trim();
    const username = String(draft.username || '').trim();
    if (!name) { toast('请填写家长名字'); return; }
    if (!draft.isPrimary && !username) { toast('请填写登录账号'); return; }
    if (!draft.id && String(draft.password || '').length < 6) { toast('登录密码至少 6 位'); return; }
    if (draft.password && String(draft.password).length < 6) { toast('登录密码至少 6 位'); return; }
    setBusy(true);
    try {
      const body = {
        name,
        username,
        password: draft.password || undefined,
        avatar: draft.avatar,
        disabled: draft.isPrimary ? undefined : Boolean(draft.disabled),
      };
      const out = draft.id
        ? await api.updateAdminAccount(draft.id, body)
        : await api.createAdminAccount(body);
      const account = out?.account || out;
      if (draft.id && account?.id === currentId) {
        onProfileChanged?.({
          nickname: account.name,
          username: account.username,
          avatar: account.avatar || '',
        });
      }
      toast(draft.id ? '管理员账号已更新' : '家长管理员账号已创建');
      setDraft(null);
      await load();
    } catch (e) {
      toast(e.message || '保存管理员账号失败');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteAdminAccount(deleteTarget.id);
      toast('管理员账号已删除');
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast(e.message || '删除管理员账号失败');
    } finally {
      setBusy(false);
    }
  }

  const statusOptions = [
    { value: 'on', label: '启用' },
    { value: 'off', label: '停用' },
  ];

  return (
    <section className="card settings-panel admin-accounts-panel">
      <div className="settings-panel-head">
        <div>
          <h3>管理员账号</h3>
          <p>主管理员是系统 owner；家长管理员有自己的登录账号和密码，登录后拥有与主管理员相同的家庭空间权限。家庭共读会从这些账号里选择家长。</p>
        </div>
        <button type="button" className="btn pri mini" onClick={openCreate}>
          <IconPlus size={14} />新增家长管理员
        </button>
      </div>

      {items === null ? <p className="admin-accounts-empty">正在读取管理员账号…</p> : null}
      {items && items.length ? (
        <div className="admin-accounts-list">
          {items.map((account) => (
            <div className="admin-account-row" key={account.id}>
              <LearnerAvatar
                learner={{ name: account.name || account.nickname, avatar: account.avatar || '', initial: initialOf(account.name || account.nickname) }}
                className="sm"
              />
              <div className="admin-account-copy">
                <b>
                  {account.name || account.nickname}
                  {account.isPrimary ? <span className="admin-account-badge primary">主管理员</span> : null}
                  {account.id === currentId ? <span className="admin-account-badge current">当前登录</span> : null}
                  {account.disabled ? <span className="admin-account-badge off">已停用</span> : null}
                </b>
                <span>登录账号：{account.username}</span>
              </div>
              <div className="admin-account-actions">
                <button type="button" className="btn ghost mini" onClick={() => openEdit(account)}>
                  <IconPencil size={13} />编辑
                </button>
                {!account.isPrimary && account.id !== currentId ? (
                  <button type="button" className="btn ghost danger mini" onClick={() => setDeleteTarget(account)}>
                    <IconTrash size={13} />删除
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {items && !items.length ? (
        <p className="admin-accounts-empty">还没有管理员账号。</p>
      ) : null}

      {draft ? (
        <Modal
          title={draft.id ? '编辑管理员账号' : '新增家长管理员'}
          onClose={() => { if (!busy) setDraft(null); }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" onClick={() => setDraft(null)} disabled={busy}>取消</button>
              <button type="button" className="btn pri mini" onClick={save} disabled={busy}>
                {busy ? '保存中…' : '保存'}
              </button>
            </div>
          )}
        >
          <div className="admin-account-form-head">
            <LearnerAvatar
              learner={{ name: draft.name || '家长', avatar: draft.avatar || '', initial: initialOf(draft.name) }}
              className="xl"
            />
            <div className="admin-account-avatar-actions">
              <button type="button" className="btn ghost mini" onClick={() => setCropOpen(true)}>
                <IconUpload size={13} />{draft.avatar ? '更换头像' : '上传头像'}
              </button>
              {draft.avatar ? (
                <button type="button" className="btn ghost mini danger-text"
                  onClick={() => setDraft((cur) => ({ ...cur, avatar: '' }))}>移除头像</button>
              ) : null}
            </div>
          </div>
          <div className="form-grid two">
            <label className="f">
              <span>家长名字</span>
              <input className="i" value={draft.name} maxLength={40}
                placeholder="例如：妈妈、爸爸、外婆"
                onChange={(event) => setDraft((cur) => ({ ...cur, name: event.target.value }))} />
            </label>
            <label className="f">
              <span>登录账号</span>
              <input className="i" value={draft.username} maxLength={40}
                disabled={draft.isPrimary}
                placeholder={draft.isPrimary ? '主管理员账号不可修改' : '用于登录后台'}
                onChange={(event) => setDraft((cur) => ({ ...cur, username: event.target.value }))} />
            </label>
            <label className="f">
              <span>{draft.id ? '重置登录密码' : '登录密码'}</span>
              <input className="i" type="password" value={draft.password} maxLength={128}
                autoComplete="new-password"
                placeholder={draft.id ? '留空则不修改' : '至少 6 位'}
                onChange={(event) => setDraft((cur) => ({ ...cur, password: event.target.value }))} />
            </label>
            {!draft.isPrimary ? (
              <label className="f">
                <span>状态</span>
                <Select value={draft.disabled ? 'off' : 'on'}
                  onChange={(value) => setDraft((cur) => ({ ...cur, disabled: value === 'off' }))}
                  options={statusOptions} ariaLabel="管理员账号状态"
                  disabled={draft.id === currentId} />
              </label>
            ) : null}
          </div>
          <p className="hint">
            {draft.isPrimary
              ? '主管理员是系统 owner，不能停用或删除；可以修改昵称、头像和登录密码。'
              : '家长管理员可以独立登录后台，权限与主管理员相同；停用后该账号立即无法登录，已写共读笔记会保留。'}
          </p>
        </Modal>
      ) : null}

      {cropOpen && draft ? (
        <AvatarCrop
          onClose={() => setCropOpen(false)}
          onCropped={(avatar) => {
            setDraft((cur) => ({ ...cur, avatar }));
            setCropOpen(false);
          }}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="删除管理员账号"
          message={`删除「${deleteTarget.name || deleteTarget.nickname}」？该账号将无法登录，已有共读笔记会保留作者名字。`}
          confirmText="删除"
          danger
          busy={busy}
          onCancel={() => { if (!busy) setDeleteTarget(null); }}
          onConfirm={remove}
        />
      ) : null}
    </section>
  );
}
