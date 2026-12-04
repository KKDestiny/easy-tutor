import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Loading, Select, useToast } from '../components.jsx';
import { IconCheckCircle, IconMail, IconSend } from '../icons.jsx';

const EMPTY = {
  enabled: false,
  host: '',
  port: '465',
  secure: true,
  user: '',
  pass: '',
  fromName: '易生花',
  fromEmail: '',
  toEmail: '',
};

export default function MailSettings() {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY);
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  function applySettings(out) {
    setStatus(out);
    setForm({
      enabled: Boolean(out.enabled),
      host: out.host || '',
      port: String(out.port || 465),
      secure: Boolean(out.secure),
      user: out.user || '',
      pass: '',
      fromName: out.fromName || '易生花',
      fromEmail: out.fromEmail || '',
      toEmail: out.toEmail || '',
    });
  }

  useEffect(() => {
    let alive = true;
    api.mailSettings()
      .then((out) => { if (alive) applySettings(out); })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  function set(key, value) {
    setForm((cur) => ({ ...cur, [key]: value }));
    setError('');
  }

  function body() {
    return {
      ...form,
      port: Number(form.port) || 465,
    };
  }

  async function save({ quiet = false } = {}) {
    setBusy('save');
    setError('');
    try {
      const out = await api.saveMailSettings(body());
      applySettings(out);
      if (!quiet) toast('邮件配置已保存');
      return out;
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setBusy('');
    }
  }

  async function test() {
    setBusy('test');
    setError('');
    try {
      await save({ quiet: true });
      setBusy('test');
      const out = await api.testMail(form.toEmail.trim());
      toast(`测试邮件已发送${out.accepted?.length ? `（${out.accepted.length} 个收件人）` : ''}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  if (loading) return <Loading text="正在读取邮件配置…" />;

  const ready = status?.ready;
  return (
    <section className="card settings-panel mail-settings-panel">
      <div className="settings-panel-head">
        <div>
          <h3>邮件通知</h3>
          <p>用量耗尽提醒和孩子申请更多时间时，通过你自己的 SMTP 邮箱发送通知。密码只保存在本机数据库，保存后不会回显。</p>
        </div>
        <span className={`pill ${ready ? 'ok' : 'warn'}`}>
          {ready ? <><IconCheckCircle size={13} />已就绪</> : '未启用'}
        </span>
      </div>

      <div className={`mail-status${ready ? ' ready' : ''}`}>
        <span className="mail-status-icon"><IconMail size={18} /></span>
        <div>
          <b>{ready ? '邮件通道已就绪' : '填写完整配置后才能发送通知'}</b>
          <span>{ready
            ? `通知将发送到 ${status?.toEmail || form.toEmail}`
            : (status?.missing?.length ? `缺少：${status.missing.join('、')}` : '建议先填写 SMTP 信息，再发送一封测试邮件。')}</span>
        </div>
        <button type="button" className={`switch${form.enabled ? ' on' : ''}`} role="switch"
          aria-checked={form.enabled} aria-label="启用邮件通知"
          onClick={() => set('enabled', !form.enabled)}>
          <span />
        </button>
      </div>

      <div className="mail-settings-grid">
        <label className="f"><span>SMTP 服务器</span>
          <input className="i" value={form.host} placeholder="例如 smtp.qq.com"
            onChange={(e) => set('host', e.target.value)} />
        </label>
        <label className="f"><span>端口</span>
          <input className="i" type="number" min="1" max="65535" value={form.port}
            onChange={(e) => {
              const port = e.target.value;
              setForm((cur) => ({ ...cur, port, secure: port === '465' ? true : cur.secure }));
            }} />
        </label>
        <label className="f"><span>加密方式</span>
          <Select value={form.secure ? 'ssl' : 'starttls'} ariaLabel="加密方式"
            onChange={(value) => setForm((cur) => ({
              ...cur,
              secure: value === 'ssl',
              port: value === 'ssl' && (!cur.port || cur.port === '587') ? '465' : (value === 'starttls' && (!cur.port || cur.port === '465') ? '587' : cur.port),
            }))}
            options={[
              { value: 'ssl', label: 'SSL / TLS（常用 465）' },
              { value: 'starttls', label: 'STARTTLS（常用 587）' },
            ]} />
        </label>
        <label className="f"><span>SMTP 账号</span>
          <input className="i" value={form.user} placeholder="通常是完整邮箱地址"
            autoComplete="username" onChange={(e) => set('user', e.target.value)} />
        </label>
        <label className="f"><span>SMTP 密码 / 授权码</span>
          <input className="i" type="password" value={form.pass}
            autoComplete="new-password"
            placeholder={status?.hasPassword ? '已保存，留空保持不变' : 'QQ / 163 邮箱请填授权码'}
            onChange={(e) => set('pass', e.target.value)} />
        </label>
        <label className="f"><span>发件人名称</span>
          <input className="i" value={form.fromName} placeholder="易生花"
            onChange={(e) => set('fromName', e.target.value)} />
        </label>
        <label className="f"><span>发件邮箱</span>
          <input className="i" type="email" value={form.fromEmail} placeholder="通常与 SMTP 账号相同"
            onChange={(e) => set('fromEmail', e.target.value)} />
        </label>
        <label className="f mail-settings-wide"><span>通知接收邮箱</span>
          <input className="i" value={form.toEmail} placeholder="接收用量提醒的邮箱，多个用逗号分隔"
            onChange={(e) => set('toEmail', e.target.value)} />
        </label>
      </div>

      {error ? <div className="callout danger mail-error"><b>保存或发送失败</b><p>{error}</p></div> : null}

      <div className="mail-settings-note">
        <b>什么时候会发邮件？</b>
        <span>孩子的 AI 提问、看视频、听音频或课外阅读时间首次用完时，自动发送一封提醒；孩子每次点击「申请更多时间」都会再发送一封，并在邮件里累计当天的申请分钟数。</span>
      </div>

      <div className="modal-actions mail-settings-actions">
        <button type="button" className="btn ghost mini" onClick={() => save()} disabled={Boolean(busy)}>
          {busy === 'save' ? '保存中…' : '保存配置'}
        </button>
        <button type="button" className="btn pri mini" onClick={test} disabled={Boolean(busy) || !form.enabled}>
          <IconSend size={14} />{busy === 'test' ? '发送中…' : '保存并发送测试邮件'}
        </button>
      </div>
    </section>
  );
}
