import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, auth } from '../api.js';
import { ThemeToggle } from '../components.jsx';
import { BrandLockup } from '../brand/BrandLogo.jsx';
import AuthScene from '../components/AuthScene.jsx';

export default function Pair({ mode = 'family' }) {
  const nav = useNavigate();
  const isSchool = mode === 'school';
  const [params] = useSearchParams();
  const initialCode = String(params.get('code') || '').replace(/\D/g, '').slice(0, 6);
  const [code, setCode] = useState(initialCode);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const autoTried = useRef(false);

  async function connect(raw) {
    const value = String(raw || '').trim();
    if (!value) return;
    setErr(''); setBusy(true);
    try {
      const out = await api.pair(value);
      auth.set({ token: out.token, role: out.role, learner: out.learner });
      nav('/kid', { replace: true });
    } catch (e2) {
      setErr(e2.message === 'invalid_code' ? '配对码不对，请让家长在后台核对或重置配对码' : '连接失败,请检查家里的电脑是否开机');
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e?.preventDefault();
    await connect(code);
  }

  useEffect(() => {
    if (autoTried.current || !/^\d{6}$/.test(initialCode)) return;
    autoTried.current = true;
    connect(initialCode);
  }, [initialCode]);

  return (
    <AuthScene>
      <div className="center">
      <div style={{ position: 'fixed', top: 14, right: 14 }}><ThemeToggle /></div>
      <form className="gatecard" onSubmit={submit}>
        <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34} /></div>
        <h1>连接你的学习台</h1>
        <p>输入管理员或家长给你的 6 位配对码</p>
        <input
          className="code" value={code} inputMode="numeric" maxLength={6}
          placeholder="• • • • • •" autoFocus
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
        <div className="err">{err}</div>
        <button className="btn pri" style={{ width: '100%' }} disabled={busy || code.length < 6}>
          {busy ? '连接中…' : '连接 →'}
        </button>
        <p style={{ marginTop: 12, fontSize: '.76rem' }}>
          配对码由家长在后台「孩子」页查看，长期有效；每个孩子可以绑定多台设备。
          如果家长重置过配对码，请使用新的 6 位数字。
        </p>
        {isSchool ? (
          <>
            <p style={{ marginTop: 6, fontSize: '.76rem' }}>
              家长查看?<a href="/guardian/login"> 输入家长查看码</a>
            </p>
            <p style={{ marginTop: 6, fontSize: '.76rem' }}>
              教师?<a href="/teacher/login"> 进入教师工作台</a>
              <span style={{ margin: '0 6px', color: 'var(--ink3)' }}>·</span>
              <a href="/parent/login">管理员入口</a>
            </p>
          </>
        ) : (
          <p style={{ marginTop: 6, fontSize: '.76rem' }}>
            家长?<a href="/parent/login"> 进入家庭管理后台</a>
          </p>
        )}
      </form>
      </div>
    </AuthScene>
  );
}
