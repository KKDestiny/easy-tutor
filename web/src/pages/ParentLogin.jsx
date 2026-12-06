import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import AuthScene from '../components/AuthScene.jsx';

const LAST_USER_KEY = 'et_admin_user';

export default function ParentLogin({ mode = 'family' }) {
  const nav = useNavigate();
  const isSchool = mode === 'school';
  const [name, setName] = useState(() => localStorage.getItem(LAST_USER_KEY) || '');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const out = await api.parentLogin(name.trim(), pw);
      localStorage.setItem(LAST_USER_KEY, name.trim());
      auth.set({ token: out.token, role: 'parent', learner: null });
      nav('/parent', { replace: true });
    } catch (e2) {
      setErr(e2.message || (e2.status === 401 ? '账号或密码不正确' : '登录失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthScene>
      <div className="center">
      <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
      <form className="gatecard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34} /></div>
        <h1>管理后台</h1>
        <p>使用主管理员或家长管理员账号登录</p>
        <input
          className="i" value={name} autoFocus autoComplete="username"
          placeholder="管理员 / 家长账号"
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="i" type="password" value={pw} autoComplete="current-password"
          placeholder="密码" style={{ marginTop: 10 }}
          onChange={(e) => setPw(e.target.value)}
        />
        <div className="err">{err}</div>
        <button className="btn pri" style={{ width: '100%' }} disabled={busy || !name || !pw}>
          {busy ? '登录中…' : '进入后台'}
        </button>
        <p style={{ marginTop: 12, fontSize: '.76rem' }}>{isSchool ? '学生使用?' : '孩子使用?'}<a href="/pair"> 用配对码进入学习台</a></p>
      </form>
      </div>
    </AuthScene>
  );
}
