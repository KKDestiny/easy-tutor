import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { auth, api } from './api.js';
import { IconLamp } from './icons.jsx';
import Pair from './pages/Pair.jsx';
import Kid from './pages/Kid.jsx';
import Parent from './pages/Parent.jsx';
import ParentLogin from './pages/ParentLogin.jsx';
import Setup from './pages/Setup.jsx';
import ReaderPage from './pages/ReaderPage.jsx';
import BookReaderPage from './pages/BookReaderPage.jsx';
import Teacher from './pages/Teacher.jsx';
import TeacherLogin from './pages/TeacherLogin.jsx';
import Guardian from './pages/Guardian.jsx';
import GuardianLogin from './pages/GuardianLogin.jsx';
import Researcher from './pages/Researcher.jsx';

function Landing() {
  const [state, setState] = useState('checking');
  useEffect(() => {
    if (!auth.token) return setState('anon');
    api.me().then((me) => {
      auth.set({ role: me.role, learner: me.learner || undefined, staff: me.staff || undefined });
      if (me.role === 'parent') setState('parent');
      else if (me.role === 'teacher') setState('teacher');
      else if (['researcher', 'auditor'].includes(me.role)) setState('researcher');
      else if (me.role === 'guardian') setState('guardian');
      else setState('kid');
    }).catch(() => setState('anon'));
  }, []);
  if (state === 'checking') return <div className="center muted">正在检查登录状态…</div>;
  if (state === 'parent') return <Navigate to="/parent" replace />;
  if (state === 'teacher') return <Navigate to="/teacher" replace />;
  if (state === 'researcher') return <Navigate to="/researcher" replace />;
  if (state === 'guardian') return <Navigate to="/guardian" replace />;
  if (state === 'kid') return <Navigate to="/kid" replace />;
  return <Navigate to="/pair" replace />;
}

function KidGate() {
  const nav = useNavigate();
  const [ok, setOk] = useState(null);
  useEffect(() => {
    if (!auth.token || auth.role !== 'learner') return setOk(false);
    api.me().then((me) => {
      if (me.role !== 'learner') return setOk(false);
      auth.set({ learner: me.learner });
      setOk(true);
    }).catch(() => setOk(false));
  }, []);
  if (ok === null) return <div className="center muted">加载中…</div>;
  if (!ok) return <Navigate to="/pair" replace />;
  return <Kid />;
}

function ParentGate() {
  if (!auth.token || auth.role !== 'parent') return <Navigate to="/parent/login" replace />;
  return <Parent />;
}

function TeacherGate() {
  const nav = useNavigate();
  const [ok, setOk] = useState(null);
  useEffect(() => {
    if (!auth.token || auth.role !== 'teacher') return setOk(false);
    api.me().then((me) => {
      if (me.role !== 'teacher') return setOk(false);
      auth.set({ role: me.role, staff: me.staff });
      setOk(true);
    }).catch(() => setOk(false));
  }, []);
  if (ok === null) return <div className="center muted">加载中…</div>;
  if (!ok) return <Navigate to="/teacher/login" replace />;
  return <Teacher />;
}

function ResearcherGate() {
  const nav = useNavigate();
  const [ok, setOk] = useState(null);
  useEffect(() => {
    if (!auth.token || !['researcher', 'auditor'].includes(auth.role)) return setOk(false);
    api.me().then((me) => {
      if (!['researcher', 'auditor'].includes(me.role)) return setOk(false);
      auth.set({ role: me.role, staff: me.staff });
      setOk(true);
    }).catch(() => setOk(false));
  }, []);
  if (ok === null) return <div className="center muted">加载中…</div>;
  if (!ok) return <Navigate to="/teacher/login" replace />;
  return <Researcher />;
}

function GuardianGate() {
  const nav = useNavigate();
  const [ok, setOk] = useState(null);
  useEffect(() => {
    if (!auth.token || auth.role !== 'guardian') return setOk(false);
    api.me().then((me) => {
      if (me.role !== 'guardian') return setOk(false);
      auth.set({ learner: me.learner });
      setOk(true);
    }).catch(() => setOk(false));
  }, []);
  if (ok === null) return <div className="center muted">加载中…</div>;
  if (!ok) return <Navigate to="/guardian/login" replace />;
  return <Guardian />;
}

export default function App() {
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState('');

  const loadStatus = useCallback(() => {
    setStatus(null);
    setStatusError('');
    api.setupStatus()
      .then(setStatus)
      .catch((e) => setStatusError(e.message || '无法连接学习台'));
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  if (statusError) {
    return (
      <div className="center">
        <div className="gatecard">
          <div className="logo" style={{ justifyContent: 'center' }}><span className="brandmark"><IconLamp size={18} /></span>小灯学习台</div>
          <h1>暂时连不上学习台</h1>
          <p>{statusError}</p>
          <button className="btn pri" onClick={loadStatus}>重试</button>
        </div>
      </div>
    );
  }
  if (!status) return <div className="center muted">正在检查学习台状态…</div>;
  if (status.needsSetup) return <Setup status={status} onRetryStatus={loadStatus} />;

  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/pair" element={<Pair />} />
      <Route path="/kid/*" element={<KidGate />} />
      <Route path="/parent/login" element={<ParentLogin />} />
      <Route path="/parent/*" element={<ParentGate />} />
      <Route path="/teacher/login" element={<TeacherLogin />} />
      <Route path="/teacher/*" element={<TeacherGate />} />
      <Route path="/guardian/login" element={<GuardianLogin />} />
      <Route path="/guardian/*" element={<GuardianGate />} />
      <Route path="/researcher/*" element={<ResearcherGate />} />
      <Route path="/read/:id" element={<ReaderPage />} />
      <Route path="/read-book/:id" element={<BookReaderPage />} />
      <Route path="*" element={<Landing />} />
    </Routes>
  );
}
