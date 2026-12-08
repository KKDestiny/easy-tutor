import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { ConfirmProvider, ToastProvider, applyTheme } from './components.jsx';
import './styles.css';

// EPUB/MOBI 解析库的浏览器构建里仍会碰到 Node 的 process
if (typeof globalThis.process === 'undefined') {
  globalThis.process = {
    env: {},
    cwd: () => '/',
    nextTick: (fn, ...args) => Promise.resolve().then(() => fn(...args)),
  };
}

applyTheme(localStorage.getItem('et-theme') || 'light');

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
