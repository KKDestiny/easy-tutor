import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import AuthScene from '../components/AuthScene.jsx';

export default function TeacherLogin({ mode = 'school' }) {
  const nav = useNavigate();
  const isSchool = mode === 'school';
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const out = await api.staffLogin(username.trim(), password);
      auth.set({ token: out.token, role: out.role, staff: out.staff, learner: null });
      nav(out.role === 'teacher' ? '/teacher' : '/researcher', { replace: true });
    } catch (e2) {
      setErr(e2.message || '登录失败');
    } finally {
      setBusy(false);
    }
  }

  if (!isSchool) {
    return (
      <AuthScene>
        <div className="center">
          <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
          <div className="gatecard">
            <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34} /></div>
            <h1>教师工作台</h1>
            <p>当前为家庭模式，未启用教师、教研员或督导账号。</p>
            <p style={{ marginTop: 12, fontSize: '.76rem' }}>
              家庭模式可用：<a href="/pair">孩子端</a>
              <span style={{ margin: '0 6px', color: 'var(--ink3)' }}>·</span>
              <a href="/parent/login">管理后台</a>
              <span style={{ margin: '0 6px', color: 'var(--ink3)' }}>·</span>
              <a href="/">返回首页</a>
            </p>
          </div>
        </div>
      </AuthScene>
    );
  }

  return (
    <AuthScene>
      <div className="center">
      <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
      <form className="gatecard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34} /></div>
        <h1>教师工作台</h1>
        <p>使用学校分配的教师账号登录</p>
        <input className="i" value={username} autoFocus placeholder="教师账号"
          autoComplete="username" onChange={(e) => setUsername(e.target.value)} />
        <input className="i" type="password" value={password} placeholder="密码"
          autoComplete="current-password" style={{ marginTop: 8 }}
          onChange={(e) => setPassword(e.target.value)} />
        <div className="err">{err}</div>
        <button className="btn pri" style={{ width: '100%' }} disabled={busy || !username.trim() || !password}>
          {busy ? '登录中…' : '进入工作台'}
        </button>
        <p style={{ marginTop: 12, fontSize: '.76rem' }}>
          学生?<a href="/pair"> 用配对码进入学习台</a>
        </p>
        <p style={{ marginTop: 6, fontSize: '.76rem' }}>
          家长查看?<a href="/guardian/login"> 输入家长查看码</a>
          <span style={{ margin: '0 6px', color: 'var(--ink3)' }}>·</span>
          <a href="/parent/login">管理员入口</a>
        </p>
      </form>
      </div>
    </AuthScene>
  );
}
