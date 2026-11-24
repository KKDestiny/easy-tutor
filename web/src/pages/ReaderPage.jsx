import React, { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { api, auth } from '../api.js';
import TextbookReader from './TextbookReader.jsx';

function closeTab() {
  window.close();
  // 少数浏览器不允许脚本关闭普通标签页,退回管理后台
  window.setTimeout(() => {
    if (!window.closed) window.location.assign('/parent');
  }, 250);
}

export default function ReaderPage() {
  const { id } = useParams();
  const authed = Boolean(auth.token && auth.role === 'parent');
  const [book, setBook] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!authed || !id) return;
    let alive = true;
    api.textbookDetail(id)
      .then((d) => { if (alive) setBook(d); })
      .catch((e) => { if (alive) setError(e.message || '读取教材失败'); });
    return () => { alive = false; };
  }, [authed, id]);

  if (!authed) return <Navigate to="/parent/login" replace />;
  if (error) {
    return (
      <div className="center">
        <div className="gatecard">
          <h1>打不开这本教材</h1>
          <p>{error}</p>
          <button className="btn ghost" onClick={closeTab}>返回管理后台</button>
        </div>
      </div>
    );
  }
  if (!book) return <div className="center muted">正在打开教材…</div>;
  return <TextbookReader book={book} onClose={closeTab} />;
}
