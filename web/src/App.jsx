import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { auth, api } from './api.js';
import { BrandLockup } from './brand/BrandLogo.jsx';
import Home from './pages/Home.jsx';
import FamilyCoReadingPreview from './pages/FamilyCoReadingPreview.jsx';
import Pair from './pages/Pair.jsx';
import Kid from './pages/Kid.jsx';
import Parent from './pages/Parent.jsx';
import ParentLogin from './pages/ParentLogin.jsx';
import Setup from './pages/Setup.jsx';
import ReaderPage from './pages/ReaderPage.jsx';
import TextbookDetailPage from './pages/TextbookDetailPage.jsx';
import BookReaderPage from './pages/BookReaderPage.jsx';
import WatchPage from './pages/WatchPage.jsx';
import Teacher from './pages/Teacher.jsx';
import TeacherLogin from './pages/TeacherLogin.jsx';
import Guardian from './pages/Guardian.jsx';
import GuardianLogin from './pages/GuardianLogin.jsx';
import Researcher from './pages/Researcher.jsx';

function KidGate() {
  const nav = useNavigate();
  const [ok, setOk] = useState(null);
  useEffect(() => {
    if (!auth.token || auth.role !== 'learner') return setOk(false);
    api.me().then((me) => {
      if (me.role !== 'learner') return setOk(false);
      auth.set({ learner: me.learner, mode: me.mode });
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
      auth.set({ learner: me.learner, mode: me.mode });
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
  const [showErrorDetail, setShowErrorDetail] = useState(false);

  const loadStatus = useCallback(() => {
    setStatus(null);
    setStatusError('');
    setShowErrorDetail(false);
    api.setupStatus()
      .then(setStatus)
      .catch((e) => setStatusError(e.message || '无法连接学习台'));
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  if (statusError) {
    return (
      <div className="center">
        <div className="gatecard">
          <div className="logo" style={{ justifyContent: 'center' }}><BrandLockup size={34 } /></div>
          <h1>暂时连不上学习台</h1>
          <p>请联系管理员检查学习台服务是否正常运行。</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button className="btn pri" onClick={loadStatus}>重试</button>
            <button className="btn ghost" onClick={() => setShowErrorDetail((open) => !open)}>
              {showErrorDetail ? '收起报错详情' : '查看报错详情'}
            </button>
          </div>
          {showErrorDetail ? (
            <pre className="err" style={{ marginTop: 12, textAlign: 'left', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
              {statusError}
            </pre>
          ) : null}
        </div>
      </div>
    );
  }
  if (!status) return <div className="center muted">正在检查学习台状态…</div>;
  if (status.needsSetup) return <Setup status={status} onRetryStatus={loadStatus} />;

  return (
    <Routes>
      <Route path="/" element={<Home mode={status.mode} />} />
      <Route path="/preview/family-coread" element={<FamilyCoReadingPreview />} />
      <Route path="/pair" element={<Pair mode={status.mode} />} />
      <Route path="/kid/*" element={<KidGate />} />
      <Route path="/parent/login" element={<ParentLogin mode={status.mode} />} />
      <Route path="/parent/*" element={<ParentGate />} />
      <Route path="/teacher/login" element={<TeacherLogin mode={status.mode} />} />
      <Route path="/teacher/*" element={<TeacherGate />} />
      <Route path="/guardian/login" element={<GuardianLogin mode={status.mode} />} />
      <Route path="/guardian/*" element={<GuardianGate />} />
      <Route path="/researcher/*" element={<ResearcherGate />} />
      <Route path="/read/:id" element={<ReaderPage />} />
      <Route path="/textbook/:id" element={<TextbookDetailPage />} />
      <Route path="/read-book/:id" element={<BookReaderPage />} />
      <Route path="/watch/:id" element={<WatchPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
