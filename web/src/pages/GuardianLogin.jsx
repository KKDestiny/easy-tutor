import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import AuthScene from '../components/AuthScene.jsx';

export default function GuardianLogin({ mode = 'school' }) {
  const nav = useNavigate();
  const isSchool = mode === 'school';
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const out = await api.guardianLogin(code.trim());
      auth.set({ token: out.token, role: 'guardian', learner: out.learner, staff: null });
      nav('/guardian', { replace: true });
    } catch (e2) {
      setErr(e2.message === 'invalid_code' ? '查看码不对或已过期，请联系老师重新生成' : (e2.message || '登录失败'));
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
            <h1>家长查看</h1>
            <p>当前为家庭模式，未启用家长查看码；家长请直接进入家庭管理后台。</p>
            <p style={{ marginTop: 12, fontSize: '.76rem' }}>
              家庭模式可用：<a href="/parent/login">管理后台</a>
              <span style={{ margin: '0 6px', color: 'var(--ink3)' }}>·</span>
              <a href="/pair">孩子端</a>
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
        <h1>家长查看</h1>
        <p>输入管理员或老师提供的 6 位家长查看码</p>
        <input className="code" value={code} inputMode="numeric" maxLength={6}
          placeholder="• • • • • •" autoFocus
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        <div className="err">{err}</div>
        <button className="btn pri" style={{ width: '100%' }} disabled={busy || code.length < 6}>
          {busy ? '连接中…' : '查看孩子学习情况'}
        </button>
        <p style={{ marginTop: 12, fontSize: '.76rem' }}>
          学生?<a href="/pair"> 用配对码进入学习台</a>
        </p>
        <p style={{ marginTop: 6, fontSize: '.76rem' }}>
          教师?<a href="/teacher/login"> 进入教师工作台</a>
          <span style={{ margin: '0 6px', color: 'var(--ink3)' }}>·</span>
          <a href="/parent/login">管理员入口</a>
        </p>
      </form>
      </div>
    </AuthScene>
  );
}
