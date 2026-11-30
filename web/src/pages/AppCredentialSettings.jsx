import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import EndpointList, { useEndpoints } from '../EndpointList.jsx';
import { ConfirmDialog, ErrBox, Loading, Modal, useToast } from '../components.jsx';
import {
  IconCheck, IconChevronLeft, IconChevronRight, IconCopy, IconKey, IconPlus,
  IconRefresh, IconShield, IconTrash,
} from '../icons.jsx';

function fmtDateTime(value) {
  if (!value) return '从未';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN');
}

function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('zh-CN');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(el);
      return ok;
    } catch { return false; }
  }
}

function statusTone(code) {
  if (code >= 200 && code < 300) return 'ok';
  if (code >= 500) return 'warn';
  return 'warn';
}

export default function AppCredentialSettings() {
  const toast = useToast();
  const [credentials, setCredentials] = useState(null);
  const [scopes, setScopes] = useState([]);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [logsTarget, setLogsTarget] = useState(null);
  const [secret, setSecret] = useState(null);
  const [busy, setBusy] = useState(false);

  const { rows: endpointRows, preferred: preferredEndpoint, loading: endpointsLoading } = useEndpoints('/api/open');
  const endpoint = preferredEndpoint || `${window.location.origin}/api/open`;
  const scopeMap = useMemo(() => new Map(scopes.map((s) => [s.key, s])), [scopes]);

  const load = useCallback(async () => {
    setError('');
    const [list, catalog] = await Promise.all([api.appCredentials(), api.appCredentialScopes()]);
    setCredentials(list.credentials || []);
    setScopes(catalog.scopes || []);
  }, []);

  useEffect(() => {
    let alive = true;
    load().catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [load]);

  async function refresh() {
    try { await load(); } catch (e) { setError(e.message); }
  }

  async function removeCredential() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteAppCredential(deleteTarget.appId);
      toast('AppId 已删除');
      setDeleteTarget(null);
      await refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  function copy(value, label) {
    copyText(value).then((ok) => toast(ok ? `${label}已复制` : '复制失败，请手动选择文本'));
  }

  const totalCalls = (credentials || []).reduce((sum, c) => sum + (Number(c.useCount) || 0), 0);
  const lastUsed = (credentials || []).map((c) => c.lastUsedAt).filter(Boolean).sort().pop();

  return (
    <>
      <section className="card settings-panel">
        <div className="settings-panel-head">
          <div>
            <h3><IconShield size={18} />AppId / AppKey</h3>
            <p>用于服务端接口调用。AppId 是公开标识，AppKey 只在创建或重置时显示一次；授权范围按模块设置，与管理员登录和 MCP Token 完全独立。</p>
          </div>
          <button type="button" className="btn pri mini" onClick={() => setCreateOpen(true)}>
            <IconPlus size={14} />新建 AppId
          </button>
        </div>

        <EndpointList label="接口地址" rows={endpointRows} loading={endpointsLoading} />
        <div className="app-header-note">
          <span>请求头</span>
          <code>X-App-Id: app_…</code>
          <code>X-App-Key: ak_…</code>
          <span className="muted">AppKey 不能用于登录后台；泄露后立即重置。</span>
        </div>

        <p className="hint app-api-hint">
          可用接口：<code>GET /me</code> 自查，<code>/learners</code>、<code>/textbooks</code>、<code>/reading</code>、<code>/media</code>；能否调用由下面选择的授权范围决定。
        </p>

        <div className="mcp-stats">
          <span><b>{credentials?.length || 0}</b> 个 AppId</span>
          <span><b>{totalCalls}</b> 次调用</span>
          <span>最近调用 <b>{lastUsed ? fmtDate(lastUsed) : '从未'}</b></span>
        </div>

        {error ? <ErrBox error={error} onRetry={refresh} /> : null}
        {credentials === null && !error ? <Loading text="正在读取 AppId…" /> : null}

        {credentials && credentials.length === 0 ? (
          <div className="mcp-empty">
            <span className="empty-icon"><IconShield size={22} /></span>
            <b>还没有 AppId</b>
            <p className="muted">新建一个，把 AppKey 交给需要调用接口的程序；不同程序建议分别建 AppId。</p>
            <button type="button" className="btn pri mini" onClick={() => setCreateOpen(true)}>
              <IconPlus size={14} />新建第一个 AppId
            </button>
          </div>
        ) : null}

        {credentials && credentials.length ? (
          <div className="app-cred-list">
            {credentials.map((cred) => (
              <article className="app-cred" key={cred.appId}>
                <div className="app-cred-head">
                  <span className="app-cred-icon"><IconShield size={17} /></span>
                  <div className="grow">
                    <div className="app-cred-title">
                      <b>{cred.name}</b>
                      <span className="tag">{cred.space === 'school' ? '学校空间' : '家庭空间'}</span>
                    </div>
                    <div className="app-scope-tags">
                      {cred.scopes.includes('*') ? (
                        <span className="tag">允许全部操作</span>
                      ) : cred.scopes.map((key) => (
                        <span className="tag" key={key} title={scopeMap.get(key)?.label || ''}>{scopeMap.get(key)?.short || scopeMap.get(key)?.label || key}</span>
                      ))}
                    </div>
                  </div>
                  <span className="muted app-cred-created">创建于 {fmtDate(cred.createdAt)}</span>
                </div>

                <div className="app-cred-grid">
                  <div className="app-cred-field">
                    <span>AppId</span>
                    <div className="app-code-row">
                      <code>{cred.appId}</code>
                      <button type="button" className="btn ghost mini" onClick={() => copy(cred.appId, 'AppId')}>
                        <IconCopy size={12} />复制
                      </button>
                    </div>
                  </div>
                  <div className="app-cred-field">
                    <span>AppKey</span>
                    <code className="app-muted-code">{cred.keyPrefix}…</code>
                  </div>
                  <div className="app-cred-field">
                    <span>调用情况</span>
                    <b className="app-call-count">{cred.useCount || 0} 次</b>
                    <small>{cred.lastUsedAt ? fmtDateTime(cred.lastUsedAt) : '从未调用'}</small>
                  </div>
                </div>

                <div className="app-cred-actions">
                  <button type="button" className="btn ghost mini" onClick={() => setLogsTarget(cred)}>
                    <IconKey size={13} />调用日志
                  </button>
                  <button type="button" className="btn ghost mini" onClick={() => setEditTarget(cred)}>
                    编辑授权
                  </button>
                  <button type="button" className="btn ghost mini" onClick={() => setResetTarget(cred)}>
                    <IconRefresh size={13} />重置 Key
                  </button>
                  <button type="button" className="btn ghost danger mini" onClick={() => setDeleteTarget(cred)}>
                    <IconTrash size={13} />删除
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      {createOpen ? (
        <CredentialFormModal mode="create" scopes={scopes}
          onClose={() => setCreateOpen(false)}
          onDone={(out) => {
            setCreateOpen(false);
            setSecret({ ...out, mode: 'create' });
            refresh();
          }} />
      ) : null}

      {editTarget ? (
        <CredentialFormModal mode="edit" target={editTarget} scopes={scopes}
          onClose={() => setEditTarget(null)}
          onDone={() => { setEditTarget(null); refresh(); }} />
      ) : null}

      {resetTarget ? (
        <ResetKeyModal target={resetTarget} onClose={() => setResetTarget(null)}
          onDone={(out) => { setResetTarget(null); setSecret({ ...out, mode: 'reset', name: resetTarget.name }); refresh(); }} />
      ) : null}

      {secret ? (
        <AppSecretModal secret={secret} endpoint={endpoint} onClose={() => setSecret(null)}
          onCopy={copy} />
      ) : null}

      {logsTarget ? (
        <AppLogsModal target={logsTarget} onClose={() => setLogsTarget(null)} />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog title="删除 AppId"
          message={`删除「${deleteTarget.name}」？删除后这个 AppId 与 AppKey 立即永久失效；历史调用日志仍保留 90 天用于审计。`}
          confirmText="删除 AppId" danger busy={busy}
          onCancel={() => setDeleteTarget(null)} onConfirm={removeCredential} />
      ) : null}
    </>
  );
}

function ScopePicker({ scopes, value, onChange }) {
  const all = value.includes('*');
  const groups = [];
  for (const scope of scopes.filter((s) => s.key !== '*')) {
    let group = groups.find((g) => g.name === scope.group);
    if (!group) { group = { name: scope.group, items: [] }; groups.push(group); }
    group.items.push(scope);
  }
  const concreteKeys = scopes.filter((scope) => scope.key !== '*').map((scope) => scope.key);
  const effectiveKeys = all ? concreteKeys : value;
  return (
    <div className="mcp-scope-picker">
      <div className="scope-quick-row">
        <div className="check-list">
          <button type="button" className={`check-chip${all ? ' on' : ''}`}
            onClick={() => onChange(all ? [] : ['*'])}>
            {all ? <IconCheck size={12} /> : null}允许全部操作
          </button>
        </div>
        <div className="scope-quick">
          <button type="button" className="btn ghost mini" onClick={() => onChange(concreteKeys)}>全选</button>
          <button type="button" className="btn ghost mini"
            onClick={() => onChange(concreteKeys.filter((key) => !effectiveKeys.includes(key)))}>反选</button>
        </div>
      </div>
      <p className="hint">
        {all
          ? '当前已允许所有操作，包括以后新增的模块；点击下面任意一项，可以改成只允许那一项。'
          : '只勾选允许这个程序执行的操作；删除类操作需要单独勾选。'}
      </p>
      {groups.map((group) => (
        <div className="mcp-scope-group" key={group.name}>
          <span className="mcp-scope-group-name">{group.name}</span>
          <div className="check-list">
            {group.items.map((scope) => {
              const on = value.includes(scope.key);
              return (
                <button type="button" key={scope.key} className={`check-chip${on ? ' on' : ''}`}
                  title={scope.label}
                  onClick={() => {
                    if (all) { onChange([scope.key]); return; }
                    onChange(on ? value.filter((x) => x !== scope.key) : [...value, scope.key]);
                  }}>
                  {on ? <IconCheck size={12} /> : null}{scope.short || scope.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {!value.length ? <p className="hint">至少允许一项操作，或重新选择「允许全部操作」。</p> : null}
    </div>
  );
}

function CredentialFormModal({ mode, target, scopes, onClose, onDone }) {
  const toast = useToast();
  const isEdit = mode === 'edit';
  const [name, setName] = useState(target?.name || '');
  const [selected, setSelected] = useState(target?.scopes || ['*']);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    if (!name.trim()) { setError('请填写用途名称'); return; }
    if (!selected.length) { setError('至少选择一项授权范围'); return; }
    if (!password) { setError('请输入当前管理员密码'); return; }
    setBusy(true);
    try {
      if (isEdit) {
        await api.updateAppCredential(target.appId, { name: name.trim(), scopes: selected, password });
        toast('授权范围已更新');
        onDone();
      } else {
        const out = await api.createAppCredential({ name: name.trim(), scopes: selected, password });
        toast('AppId 已创建');
        onDone({ appId: out.credential?.appId || out.appId, appKey: out.appKey, credential: out.credential });
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={isEdit ? `编辑授权 · ${target.name}` : '新建 AppId'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>
          {busy ? '保存中…' : (isEdit ? '保存授权' : '创建 AppId')}
        </button>
      </div>}>
      <label className="f"><span>用途名称</span>
        <input className="i" value={name} maxLength={60} autoFocus
          placeholder="例如：成绩同步脚本、班级数据看板"
          onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="f"><span>授权范围</span>
        <ScopePicker scopes={scopes} value={selected} onChange={setSelected} />
      </div>
      <label className="f"><span>管理员密码</span>
        <input className="i" type="password" value={password} autoComplete="current-password"
          placeholder={isEdit ? '修改授权前再次确认' : '签发凭证前再次确认'}
          onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error ? <div className="err" role="alert">{error}</div> : null}
      <p className="hint">
        {isEdit
          ? '修改授权范围会立即影响该 AppId 后续的接口调用，不会更换 AppKey。'
          : 'AppKey 明文只在创建成功时显示一次，数据库只保存哈希；关闭后只能重置。'}
      </p>
    </Modal>
  );
}

function ResetKeyModal({ target, onClose, onDone }) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    if (!password) { setError('请输入当前管理员密码'); return; }
    setBusy(true);
    try {
      const out = await api.resetAppCredentialKey(target.appId, { password });
      toast('AppKey 已重置');
      onDone({ appId: target.appId, appKey: out.appKey, credential: out.credential });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`重置 Key · ${target.name}`} onClose={onClose}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>
          {busy ? '重置中…' : '生成新 AppKey'}
        </button>
      </div>}>
      <div className="callout warn">
        <b>旧 AppKey 会立即失效</b>
        <p>使用旧 Key 的程序会马上断开。请准备好更新调用方的配置。</p>
      </div>
      <label className="f"><span>管理员密码</span>
        <input className="i" type="password" value={password} autoComplete="current-password"
          placeholder="重置凭证前再次确认"
          onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error ? <div className="err" role="alert">{error}</div> : null}
    </Modal>
  );
}

function AppSecretModal({ secret, endpoint, onClose, onCopy }) {
  const snippet = `curl "${endpoint}/me" \\\n  -H "X-App-Id: ${secret.appId}" \\\n  -H "X-App-Key: ${secret.appKey}"`;
  const title = secret.mode === 'reset' ? 'AppKey 已重置' : 'AppId 创建成功';

  return (
    <Modal title={title} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>我已保存</button>
        <button type="button" className="btn pri mini" onClick={() => onCopy(snippet, '调用示例')}>
          <IconCopy size={13} />复制调用示例
        </button>
      </div>}>
      <div className="callout warn">
        <b>AppKey 只显示这一次</b>
        <p>关闭后无法再次查看，只能重置。AppId 可以公开，AppKey 不能提交到公开仓库或聊天中。</p>
      </div>
      <label className="f"><span>AppId</span>
        <div className="mcp-token-box">
          <code>{secret.appId}</code>
          <button type="button" className="btn ghost mini" onClick={() => onCopy(secret.appId, 'AppId')}>
            <IconCopy size={13} />复制
          </button>
        </div>
      </label>
      <label className="f"><span>AppKey</span>
        <div className="mcp-token-box">
          <code>{secret.appKey}</code>
          <button type="button" className="btn ghost mini" onClick={() => onCopy(secret.appKey, 'AppKey')}>
            <IconCopy size={13} />复制
          </button>
        </div>
      </label>
      <label className="f"><span>调用示例</span>
        <pre className="mcp-config">{snippet}</pre>
      </label>
      <p className="hint">
        可用接口：<code>GET {endpoint}/me</code>、<code>/learners</code>、<code>/textbooks</code>、<code>/reading</code>、<code>/media</code>；
        具体能否调用由该 AppId 的授权范围决定。
      </p>
    </Modal>
  );
}

function AppLogsModal({ target, onClose }) {
  const [data, setData] = useState(null);
  const [page, setPage] = useState(0);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setError('');
    api.appCredentialLogs(target.appId, { page, limit: 30 })
      .then((out) => { if (alive) setData(out); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [target.appId, page, tick]);

  const pages = data ? Math.max(1, Math.ceil((data.total || 0) / (data.limit || 30))) : 1;
  return (
    <Modal title={`调用日志 · ${target.name}`} onClose={onClose} wide
      footer={<div className="modal-actions">
        {pages > 1 ? (
          <>
            <button type="button" className="btn ghost mini" disabled={page <= 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}>
              <IconChevronLeft size={13} />上一页
            </button>
            <span className="muted">第 {page + 1} / {pages} 页</span>
            <button type="button" className="btn ghost mini" disabled={page + 1 >= pages}
              onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}>
              下一页<IconChevronRight size={13} />
            </button>
          </>
        ) : null}
        <button type="button" className="btn pri mini" onClick={onClose}>关闭</button>
      </div>}>
      <p className="hint">只记录通过 AppId/AppKey 鉴权的请求；日志保留 90 天，不记录 AppKey。</p>
      {error ? <ErrBox error={error} onRetry={() => setTick((x) => x + 1)} /> : null}
      {!data && !error ? <Loading text="正在读取调用日志…" /> : null}
      {data && data.logs.length === 0 ? <p className="muted">这个 AppId 还没有调用记录。</p> : null}
      {data && data.logs.length ? (
        <div className="table-card app-log-table">
          <table className="tb">
            <thead><tr><th>时间</th><th>方法</th><th>路径</th><th>状态</th><th>耗时</th><th>IP</th></tr></thead>
            <tbody>
              {data.logs.map((log) => (
                <tr key={log.id}>
                  <td className="app-log-time">{fmtDateTime(log.createdAt)}</td>
                  <td><code>{log.method}</code></td>
                  <td><code>{log.path}</code></td>
                  <td><span className={`pill ${statusTone(log.statusCode)}`}>{log.statusCode}</span></td>
                  <td>{log.durationMs} ms</td>
                  <td className="app-log-ip">{log.ip || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {data ? <p className="hint">共 {data.total} 条调用记录。</p> : null}
    </Modal>
  );
}
