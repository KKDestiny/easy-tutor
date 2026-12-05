import React, { useState } from 'react';
import { api, auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { IconLamp, IconSchool } from '../icons.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';

const MODE_CARDS = [
  {
    key: 'family',
    icon: IconLamp,
    title: '家庭模式',
    desc: '家长管理自己孩子的学习：备课、问答、统计报告、教材与 AI。',
  },
  {
    key: 'school',
    icon: IconSchool,
    title: '学校模式',
    desc: '学校管理班级、学生、教师、学期评语、评教与教研。',
  },
];

export default function Setup({ onRetryStatus }) {
  const [form, setForm] = useState({
    username: '',
    password: '',
    confirm: '',
    mode: 'family',
  });
  const [phase, setPhase] = useState('form'); // form | creating | done
  const [error, setError] = useState('');

  const isFamily = form.mode === 'family';
  const busy = phase === 'creating';

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e) {
    e?.preventDefault();
    setError('');
    if (form.username.trim().length < 2) return setError('管理员账号至少 2 位');
    if (form.password.length < 6) return setError('管理员密码至少 6 位');
    if (form.password !== form.confirm) return setError('两次输入的密码不一致');

    setPhase('creating');
    try {
      const out = await api.setup({
        username: form.username.trim(),
        password: form.password,
        mode: form.mode,
      });
      auth.set({ token: out.token, role: 'parent' });
    } catch (e2) {
      setPhase('form');
      setError(e2.message || '初始化失败');
      return;
    }

    setPhase('done');
    window.setTimeout(() => window.location.assign('/parent'), 600);
  }

  return (
    <div className="center setup-wrap">
      <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
      <form className="gatecard setupcard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34} /></div>
        <h1>初始化你的学习台</h1>
        <p className="setup-lead">
          第一次使用，请选择使用模式，并设置管理员账号和密码。
          完成后用这个账号进入管理后台。
        </p>

        {phase === 'done' ? (
          <div className="setup-ok">
            <b>初始化完成</b>
            <p>
              {isFamily ? '家庭学习台已创建。' : '学校空间已创建。'}
              正在进入管理后台…
            </p>
          </div>
        ) : null}

        {phase === 'form' || busy ? (
          <>
            <div className="setup-section">使用模式（初始化后固定）</div>
            <div className="setup-modes">
              {MODE_CARDS.map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.key} type="button"
                    className={`setup-mode${form.mode === m.key ? ' on' : ''}`}
                    disabled={busy} aria-pressed={form.mode === m.key}
                    onClick={() => set({ mode: m.key })}
                  >
                    <span className="setup-mode-icon"><Icon size={18} /></span>
                    <b>{m.title}</b>
                    <em>{m.desc}</em>
                  </button>
                );
              })}
            </div>

            <div className="setup-section">管理员账号</div>
            <label className="mp-field">
              <span>账号</span>
              <input
                className="i" value={form.username} disabled={busy}
                autoComplete="username" maxLength={40}
                placeholder="登录管理后台用，至少 2 位"
                onChange={(e) => set({ username: e.target.value })}
              />
            </label>
            <label className="mp-field">
              <span>密码</span>
              <input
                className="i" type="password" autoComplete="new-password"
                value={form.password} disabled={busy}
                placeholder="至少 6 位"
                onChange={(e) => set({ password: e.target.value })}
              />
            </label>
            <label className="mp-field">
              <span>确认密码</span>
              <input
                className="i" type="password" autoComplete="new-password"
                value={form.confirm} disabled={busy}
                placeholder="再输一次"
                onChange={(e) => set({ confirm: e.target.value })}
              />
            </label>

            <p className="setup-hint">
              {isFamily
                ? '孩子档案和教材不用现在填写，进入后台后可在「孩子」和「教材管理」里添加。'
                : '学校名称、班级、教师和学生进入后台后再设置。'}
            </p>
            {error ? <div className="err">{error}</div> : null}

            <button className="btn pri" style={{ width: '100%', marginTop: 6 }} disabled={busy}>
              {busy ? '正在创建…' : '创建学习台 →'}
            </button>
            {onRetryStatus ? (
              <button type="button" className="btn ghost" style={{ width: '100%', marginTop: 8 }} onClick={onRetryStatus}>
                重新检查初始化状态
              </button>
            ) : null}
          </>
        ) : null}

        <p className="setup-foot">
          孩子设备使用 6 位配对码进入；配对码由管理员在后台「孩子」页查看，长期有效，可随时重置。
        </p>
      </form>
    </div>
  );
}
