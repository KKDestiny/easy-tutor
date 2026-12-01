import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import EndpointList, { useEndpoints } from '../EndpointList.jsx';
import { ConfirmDialog, ErrBox, Loading, Modal, Select, useToast } from '../components.jsx';
import {
  IconBan, IconCheck, IconCheckCircle, IconCopy, IconDownload, IconKey, IconRefresh, IconServer, IconTrash, IconPlus,
} from '../icons.jsx';

const EXPIRY_OPTIONS = [
  { value: '90', label: '90 天后到期' },
  { value: '180', label: '180 天后到期' },
  { value: '365', label: '365 天后到期' },
  { value: 'never', label: '永不过期' },
];
const GRACE_OPTIONS = [
  { value: '0', label: '立即失效' },
  { value: '1', label: '保留 1 小时' },
  { value: '24', label: '保留 24 小时' },
  { value: '72', label: '保留 72 小时' },
  { value: '168', label: '保留 7 天' },
];

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN');
}

function dateOnly(value) {
  const full = when(value);
  return full ? full.split(' ')[0] : '';
}

function statusMeta(client) {
  if (client.status === 'disabled') return { label: '已禁用', cls: 'warn' };
  if (client.status === 'expired') return { label: '已过期', cls: 'warn' };
  return { label: '生效中', cls: 'ok' };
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
      el.focus();
      el.select();
      el.setSelectionRange(0, el.value.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(el);
      return ok;
    } catch {
      return false;
    }
  }
}

export default function McpSettings() {
  const toast = useToast();
  const [clients, setClients] = useState(null);
  const [scopes, setScopes] = useState([]);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [rotateTarget, setRotateTarget] = useState(null);
  const [disableTarget, setDisableTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [bundleTarget, setBundleTarget] = useState(null);
  const [bundleBusy, setBundleBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const { rows: endpointRows, preferred: preferredEndpoint, loading: endpointsLoading } = useEndpoints('/mcp');
  const endpoint = preferredEndpoint || `${window.location.origin}/mcp`;

  const load = useCallback(async () => {
    setError('');
    const [list, catalog] = await Promise.all([api.mcpClients(), api.mcpScopes()]);
    setClients(list.clients || []);
    setScopes(catalog.scopes || []);
  }, []);

  useEffect(() => {
    let alive = true;
    load().catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [load]);

  const scopeMap = useMemo(() => new Map(scopes.map((s) => [s.key, s])), [scopes]);

  async function refresh() {
    try { await load(); } catch (e) { setError(e.message); }
  }

  async function toggleDisabled(client, disabled) {
    setBusy(true);
    try {
      await api.setMcpClientDisabled(client.id, disabled);
      toast(disabled ? 'Token 已禁用' : 'Token 已启用');
      setDisableTarget(null);
      await refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function removeClient() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteMcpClient(deleteTarget.id);
      toast('客户端已删除');
      setDeleteTarget(null);
      await refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  async function revokeOld() {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await api.revokeOldMcpToken(revokeTarget.id);
      toast('旧 Token 已立即失效');
      setRevokeTarget(null);
      await refresh();
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }

  function copy(value, label) {
    copyText(value).then((ok) => toast(ok ? `${label}已复制` : '复制失败，请手动选择文本'));
  }

  async function downloadBundle(client, token = '') {
    if (!client?.id) return;
    setBundleBusy(true);
    try {
      await api.downloadMcpBundle(client.id, { endpoint, token });
      toast(token ? '配置包已下载，请妥善保存' : '空配置包已下载，请自行填入 Token');
      setBundleTarget(null);
    } catch (e) {
      toast(e.message);
    } finally {
      setBundleBusy(false);
    }
  }

  const activeCount = (clients || []).filter((c) => c.status === 'active').length;

  return (
    <>
      <section className="card settings-panel">
        <div className="settings-panel-head">
          <div>
            <h3><IconServer size={18} />MCP Server</h3>
            <p>给 Claude、Cursor 或其他 AI Agent 签发独立凭证。Token 只用于 MCP 连接，与管理员密码完全分开，可随时禁用或轮换。</p>
          </div>
          <button type="button" className="btn pri mini" onClick={() => setCreateOpen(true)}>
            <IconPlus size={14} />签发 Token
          </button>
        </div>

        <EndpointList label="连接地址" rows={endpointRows} loading={endpointsLoading} />

        <div className="mcp-note">
          <IconKey size={16} />
          <p>
            Token 明文只在签发或轮换成功时显示一次，数据库只保存 SHA-256 哈希。一个 Agent 使用一个客户端，
            各自拥有独立权限和生命周期；疑似泄露时可直接禁用或立即轮换。
          </p>
        </div>

        <div className="mcp-stats">
          <span><b>{clients?.length || 0}</b> 个客户端</span>
          <span><b>{activeCount}</b> 个生效中</span>
          <span><b>{scopes.length}</b> 项可授权操作</span>
        </div>

        {error ? <ErrBox error={error} onRetry={refresh} /> : null}
        {clients === null && !error ? <Loading text="正在读取 MCP 客户端…" /> : null}

        {clients && clients.length === 0 ? (
          <div className="mcp-empty">
            <span className="empty-icon"><IconServer size={22} /></span>
            <b>还没有签发过 Token</b>
            <p className="muted">创建一个客户端并选择权限后，把生成的配置粘贴到 Agent 的 MCP 设置里即可连接。</p>
            <button type="button" className="btn pri mini" onClick={() => setCreateOpen(true)}>
              <IconPlus size={14} />签发第一个 Token
            </button>
          </div>
        ) : null}

        {clients && clients.length ? (
          <div className="mcp-client-list">
            {clients.map((client) => {
              const meta = statusMeta(client);
              return (
                <article className="mcp-client" key={client.id}>
                  <div className="mcp-client-head">
                    <span className="mcp-client-icon"><IconServer size={17} /></span>
                    <div className="grow">
                      <div className="mcp-client-title">
                        <b>{client.name}</b>
                        <span className={`pill ${meta.cls}`}>{meta.label}</span>
                        <span className="tag">{client.space === 'school' ? '学校空间' : '家庭空间'}</span>
                      </div>
                      <code className="mcp-prefix">{client.tokenPrefix || '—'}</code>
                    </div>
                    <span className="muted mcp-created">创建于 {dateOnly(client.createdAt)}</span>
                  </div>

                  <div className="mcp-scope-tags">
                    {client.scopes.map((key) => (
                      <span className="tag" key={key} title={scopeMap.get(key)?.label || ''}>
                        {scopeMap.get(key)?.short || scopeMap.get(key)?.label || key}
                      </span>
                    ))}
                  </div>

                  <div className="mcp-client-meta">
                    <span><i>最近使用</i>{when(client.lastUsedAt) || '从未使用'}</span>
                    <span><i>到期时间</i>{client.expiresAt ? when(client.expiresAt) : '永不过期'}</span>
                    {client.graceUntil ? (
                      <span className="mcp-grace">
                        <i>旧 Token 宽限期</i>至 {when(client.graceUntil)}
                        <button type="button" className="btn ghost mini" onClick={() => setRevokeTarget(client)}>
                          立即失效
                        </button>
                      </span>
                    ) : null}
                  </div>

                  <div className="mcp-client-actions">
                    <button type="button" className="btn ghost mini" onClick={() => setBundleTarget(client)}>
                      <IconDownload size={13} />下载配置包
                    </button>
                    <button type="button" className="btn ghost mini" onClick={() => setRotateTarget(client)}>
                      <IconRefresh size={13} />轮换
                    </button>
                    <button type="button" className="btn ghost mini"
                      onClick={() => (client.disabled ? toggleDisabled(client, false) : setDisableTarget(client))}>
                      {client.disabled ? <IconCheckCircle size={13} /> : <IconBan size={13} />}
                      {client.disabled ? '启用' : '禁用'}
                    </button>
                    <button type="button" className="btn ghost danger mini" onClick={() => setDeleteTarget(client)}>
                      <IconTrash size={13} />删除
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}
      </section>

      {createOpen ? (
        <CreateTokenModal scopes={scopes} onClose={() => setCreateOpen(false)}
          onDone={(out) => { setCreateOpen(false); setReveal({ ...out, title: 'Token 已签发' }); refresh(); }} />
      ) : null}

      {rotateTarget ? (
        <RotateTokenModal client={rotateTarget} onClose={() => setRotateTarget(null)}
          onDone={(out) => { setRotateTarget(null); setReveal({ ...out, title: 'Token 已轮换' }); refresh(); }} />
      ) : null}

      {reveal ? (
        <TokenRevealModal reveal={reveal} endpoint={endpoint} onClose={() => setReveal(null)}
          onCopy={copy} downloadBusy={bundleBusy}
          onDownload={() => downloadBundle(reveal.client, reveal.token)} />
      ) : null}

      {bundleTarget ? (
        <ConfirmDialog title="下载 MCP 配置包"
          message={`压缩包里的 mcp-config.json 不包含 Token。下载后请打开该文件，把 Token 填到 Authorization 的 Bearer 后面，再交给 Agent 使用；否则无法连接。忘记 Token 只能回到这里轮换。`}
          confirmText="下载空配置"
          busy={bundleBusy}
          onCancel={() => setBundleTarget(null)}
          onConfirm={() => downloadBundle(bundleTarget, '')} />
      ) : null}

      {disableTarget ? (
        <ConfirmDialog title="禁用 Token"
          message={`禁用「${disableTarget.name}」后，使用这个 Token 的 Agent 会立即断开。可以随时重新启用。`}
          confirmText="禁用" danger busy={busy}
          onCancel={() => setDisableTarget(null)}
          onConfirm={() => toggleDisabled(disableTarget, true)} />
      ) : null}

      {revokeTarget ? (
        <ConfirmDialog title="让旧 Token 立即失效"
          message={`「${revokeTarget.name}」的旧 Token 将不再有宽限期，正在使用旧配置的 Agent 会立即断开。确认 Agent 已切换到新 Token？`}
          confirmText="立即失效" danger busy={busy}
          onCancel={() => setRevokeTarget(null)} onConfirm={revokeOld} />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog title="删除 MCP 客户端"
          message={`删除「${deleteTarget.name}」后，其 Token 立即永久失效且无法恢复。确定删除吗？`}
          confirmText="删除客户端" danger busy={busy}
          onCancel={() => setDeleteTarget(null)} onConfirm={removeClient} />
      ) : null}
    </>
  );
}

function ScopePicker({ scopes, value, onChange }) {
  const groups = [];
  for (const scope of scopes) {
    let group = groups.find((g) => g.name === scope.group);
    if (!group) { group = { name: scope.group, items: [] }; groups.push(group); }
    group.items.push(scope);
  }
  const allKeys = scopes.map((scope) => scope.key);
  return (
    <div className="mcp-scope-picker">
      <div className="scope-quick-row">
        <span className="muted">快捷选择</span>
        <div className="scope-quick">
          <button type="button" className="btn ghost mini" onClick={() => onChange(allKeys)}>全选</button>
          <button type="button" className="btn ghost mini"
            onClick={() => onChange(allKeys.filter((key) => !value.includes(key)))}>反选</button>
        </div>
      </div>
      {groups.map((group) => (
        <div className="mcp-scope-group" key={group.name}>
          <span className="mcp-scope-group-name">{group.name}</span>
          <div className="check-list">
            {group.items.map((scope) => {
              const on = value.includes(scope.key);
              return (
                <button type="button" key={scope.key} className={`check-chip${on ? ' on' : ''}`}
                  title={scope.label}
                  onClick={() => onChange(on ? value.filter((x) => x !== scope.key) : [...value, scope.key])}>
                  {on ? <IconCheck size={12} /> : null}{scope.short || scope.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <p className="hint">只勾选允许这个程序执行的操作。删除类操作必须单独勾选，不会跟着“导入或编辑”一起获得。</p>
    </div>
  );
}

function CreateTokenModal({ scopes, onClose, onDone }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState(['textbook:read']);
  const [expiry, setExpiry] = useState('90');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    if (!name.trim()) { setError('请填写客户端名称'); return; }
    if (!selected.length) { setError('至少选择一个权限'); return; }
    if (!password) { setError('请输入当前管理员密码'); return; }
    setBusy(true);
    try {
      const expiresAt = expiry === 'never'
        ? ''
        : new Date(Date.now() + Number(expiry) * 86400_000).toISOString();
      const out = await api.createMcpClient({
        name: name.trim(), scopes: selected, expiresAt, password,
      });
      toast('Token 已签发');
      onDone({ token: out.token, client: out.client });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title="签发 MCP Token" onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>
          {busy ? '签发中…' : '签发 Token'}
        </button>
      </div>}>
      <label className="f"><span>客户端名称</span>
        <input className="i" value={name} maxLength={60} autoFocus
          placeholder="例如：课本导入机器人、课程表 Agent"
          onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="f"><span>有效期</span>
        <Select value={expiry} onChange={setExpiry} options={EXPIRY_OPTIONS} ariaLabel="Token 有效期" />
      </label>
      <label className="f"><span>管理员密码</span>
        <input className="i" type="password" value={password} autoComplete="current-password"
          placeholder="签发凭证前再次确认"
          onChange={(e) => setPassword(e.target.value)} />
      </label>
      <div className="f"><span>允许执行的操作</span>
        <ScopePicker scopes={scopes} value={selected} onChange={setSelected} />
      </div>
      {error ? <div className="err" role="alert">{error}</div> : null}
      <p className="hint">Token 明文只会显示一次。请把它粘贴到 Agent 的 MCP 配置中，不要通过聊天或普通邮件传输。</p>
    </Modal>
  );
}

function RotateTokenModal({ client, onClose, onDone }) {
  const toast = useToast();
  const [grace, setGrace] = useState('24');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    if (!password) { setError('请输入当前管理员密码'); return; }
    setBusy(true);
    try {
      const out = await api.rotateMcpClient(client.id, {
        password, graceHours: Number(grace),
      });
      toast('Token 已轮换');
      onDone({ token: out.token, client: out.client, graceUntil: out.graceUntil });
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`轮换 · ${client.name}`} onClose={onClose}
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>取消</button>
        <button type="button" className="btn pri mini" onClick={submit} disabled={busy}>
          {busy ? '轮换中…' : '生成新 Token'}
        </button>
      </div>}>
      <p className="hint">轮换会生成新的明文 Token，并立即以它作为主凭证。旧 Token 可以保留一段宽限期，供你更新 Agent 配置；宽限期结束后自动失效。</p>
      <label className="f"><span>旧 Token 宽限期</span>
        <Select value={grace} onChange={setGrace} options={GRACE_OPTIONS} ariaLabel="旧 Token 宽限期" />
      </label>
      <label className="f"><span>管理员密码</span>
        <input className="i" type="password" value={password} autoComplete="current-password"
          placeholder="轮换凭证前再次确认"
          onChange={(e) => setPassword(e.target.value)} />
      </label>
      {error ? <div className="err" role="alert">{error}</div> : null}
      <p className="hint">Agent 配置更新不是原子操作。若不确定何时切换，建议保留 24 小时宽限期。</p>
    </Modal>
  );
}

function TokenRevealModal({ reveal, endpoint, onClose, onCopy, onDownload, downloadBusy }) {
  const config = JSON.stringify({
    mcpServers: {
      'easy-tutor': {
        type: 'http',
        url: endpoint,
        headers: { Authorization: `Bearer ${reveal.token}` },
      },
    },
  }, null, 2);

  const prompt = `你正在接入「易启学 EasyTutor」的 MCP Server，请实际完成配置和连通性测试，不要只给建议。

连接信息：
- 名称：easy-tutor
- 传输：Streamable HTTP（JSON-RPC 2.0）
- 地址：${endpoint}
- 鉴权：Authorization: Bearer ${reveal.token}

如果客户端使用 JSON 配置，可使用：
${config}

请按顺序执行：
1. 用你所在客户端（ZCode / Workbuddy / Codex 等）支持的 MCP 配置方式添加这个 Server，并重新加载连接。
2. 调用 tools/list，确认返回中包含 connection_test。
3. 调用 connection_test，参数为 {}。
4. 把工具返回的 product、server、version、client.name、time 原样告诉我，并明确写出“MCP 链路已连通”。
5. 如果失败，贴出真实错误和你尝试过的修复步骤；不要假装成功，也不要用普通 HTTP 请求代替 MCP 调用。

验收标准：必须拿到 connection_test 返回的 ok:true，才算接入成功。`;

  return (
    <Modal title={reveal.title || 'Token 已生成'} onClose={onClose} wide
      footer={<div className="modal-actions">
        <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
        <button type="button" className="btn ghost mini" onClick={() => onCopy(config, 'Agent 配置')}>
          <IconCopy size={13} />复制配置
        </button>
        <button type="button" className="btn pri mini" onClick={() => onCopy(prompt, '接入提示词')}>
          <IconCopy size={13} />复制提示词
        </button>
        <button type="button" className="btn ghost mini" onClick={onDownload} disabled={downloadBusy}>
          <IconDownload size={13} />{downloadBusy ? '打包中…' : '下载配置包 ZIP'}
        </button>
      </div>}>
      <div className="callout warn">
        <b>只显示这一次</b>
        <p>关闭弹窗后将无法再次查看明文。若丢失，只能在客户端列表里轮换生成新 Token。</p>
      </div>
      <p className="hint">「下载配置包 ZIP」会附带 mcp-config.json、Agent Skill、工具参考和 README；ZIP 内包含本次 Token，请妥善保存。</p>
      <label className="f"><span>客户端</span>
        <div className="mcp-reveal-name">{reveal.client?.name || 'MCP 客户端'}</div>
      </label>
      <label className="f"><span>Token</span>
        <div className="mcp-token-box">
          <code>{reveal.token}</code>
          <button type="button" className="btn ghost mini" onClick={() => onCopy(reveal.token, 'Token')}>
            <IconCopy size={13} />复制
          </button>
        </div>
      </label>
      {reveal.graceUntil ? (
        <p className="hint">旧 Token 宽限期至 {when(reveal.graceUntil)}，在此之前更新 Agent 配置不会中断。</p>
      ) : null}
      <label className="f"><span>接入提示词</span>
        <p className="hint">复制后直接发给 ZCode / Workbuddy / Codex。提示词会要求客户端实际调用 connection_test，并回报 MCP 链路已连通的结果。提示词包含本次 Token，请勿转发给无关人员。</p>
        <pre className="mcp-config mcp-prompt">{prompt}</pre>
      </label>
      <label className="f"><span>Agent 配置</span>
        <pre className="mcp-config">{config}</pre>
      </label>
    </Modal>
  );
}
