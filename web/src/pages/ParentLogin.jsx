import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { IconLamp } from '../icons.jsx';

export default function ParentLogin() {
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const out = await api.parentLogin(pw);
      auth.set({ token: out.token, role: 'parent', learner: null });
      nav('/parent', { replace: true });
    } catch (e2) {
      setErr(e2.message || (e2.status === 401 ? '密码不对' : '登录失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center">
      <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
      <form className="gatecard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center' }}><span className="brandmark"><IconLamp size={18} /></span>小灯学习台</div>
        <h1>管理后台</h1>
        <p>请输入初始化时设置的管理员密码</p>
        <input
          className="code" type="password" value={pw} autoFocus
          style={{ letterSpacing: '.2em', fontSize: '1.1rem' }}
          onChange={(e) => setPw(e.target.value)}
        />
        <div className="err">{err}</div>
        <button className="btn pri" style={{ width: '100%' }} disabled={busy || !pw}>
          {busy ? '登录中…' : '进入后台'}
        </button>
        <p style={{ marginTop: 12, fontSize: '.76rem' }}>孩子使用?<a href="/pair"> 用配对码进入学习台</a></p>
      </form>
    </div>
  );
}
