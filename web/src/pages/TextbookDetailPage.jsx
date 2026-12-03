import React, { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { auth } from '../api.js';
import TextbookDetail from './TextbookDetail.jsx';
import { IconChevronLeft } from '../icons.jsx';

function closeTab() {
  window.close();
  window.setTimeout(() => {
    if (!window.closed) window.location.assign('/parent');
  }, 250);
}

export default function TextbookDetailPage() {
  const { id } = useParams();
  const [book, setBook] = useState(null);
  const authed = Boolean(auth.token && auth.role === 'parent');
  if (!authed) return <Navigate to="/parent/login" replace />;

  return (
    <div className="textbook-detail-page">
      <header className="textbook-detail-top">
        <a className="btn ghost mini" href="/parent" style={{ textDecoration: 'none' }}>
          <IconChevronLeft size={14} />返回管理后台
        </a>
        <span className="td-top-title">
          {book ? `${book.grade}${book.term}册 · ${book.subject}` : '教材详情'}
        </span>
        <span className="spacer" />
        <button type="button" className="btn ghost mini" onClick={closeTab}>关闭</button>
      </header>
      <TextbookDetail bookId={id} standalone onClose={closeTab} onLoaded={setBook} />
    </div>
  );
}
