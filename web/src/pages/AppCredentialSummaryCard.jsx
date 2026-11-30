import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { IconChevronRight, IconKey, IconShield } from '../icons.jsx';

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('zh-CN');
}

/** 概览页的 AppId/AppKey 摘要：只显示用途、空间和调用情况，不显示 AppId 或 AppKey。 */
export default function AppCredentialSummaryCard({ onOpen }) {
  const [credentials, setCredentials] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api.appCredentials()
      .then((out) => { if (alive) setCredentials(out.credentials || []); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  const totalCalls = (credentials || []).reduce((sum, c) => sum + (Number(c.useCount) || 0), 0);
  const lastUsed = (credentials || []).map((c) => c.lastUsedAt).filter(Boolean).sort().pop();

  return (
    <section className="card mcp-summary app-summary" role="button" tabIndex={0}
      aria-label="打开 AppId / AppKey 设置"
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <div className="mcp-summary-head">
        <span className="mcp-summary-icon"><IconShield size={19} /></span>
        <div className="grow">
          <h3>AppId / AppKey</h3>
          <p>给脚本或外部系统使用的接口凭证摘要；这里不显示 AppId 与 AppKey。</p>
        </div>
        <span className={`pill ${credentials?.length ? 'ok' : ''}`}>
          {credentials === null && !failed ? '读取中' : failed ? '读取失败' : `${credentials?.length || 0} 个 AppId`}
        </span>
        <IconChevronRight size={15} className="mcp-summary-go" />
      </div>

      {credentials && credentials.length ? (
        <>
          <div className="mcp-summary-stats">
            <div><span>AppId</span><b>{credentials.length}</b></div>
            <div><span>累计调用</span><b>{totalCalls}</b></div>
            <div><span>最近调用</span><b className="small">{lastUsed ? when(lastUsed) : '从未使用'}</b></div>
          </div>
          <div className="mcp-summary-clients">
            {credentials.slice(0, 3).map((cred) => (
              <span className="mcp-summary-client" key={cred.appId}>
                <IconKey size={11} />
                <b>{cred.name}</b>
                <span className="tag">{cred.space === 'school' ? '学校空间' : '家庭空间'}</span>
                <small>{cred.scopes?.includes('*') ? '允许全部操作' : `${(cred.scopes || []).length} 项权限`} · {cred.useCount || 0} 次调用</small>
              </span>
            ))}
            {credentials.length > 3 ? <span className="muted">还有 {credentials.length - 3} 个 AppId</span> : null}
          </div>
        </>
      ) : (
        <p className="mcp-summary-empty">
          {failed ? '读取 AppId 失败' : credentials === null ? '正在读取 AppId…' : '还没有签发过 AppId'}
          <span>点击进入系统设置 → AppId / AppKey 签发或管理。</span>
        </p>
      )}
    </section>
  );
}
