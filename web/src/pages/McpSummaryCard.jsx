import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { IconChevronRight, IconKey, IconServer } from '../icons.jsx';

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN');
}

function statusLabel(client) {
  if (client.status === 'disabled') return { label: '已禁用', cls: 'warn' };
  if (client.status === 'expired') return { label: '已过期', cls: 'warn' };
  return { label: '生效中', cls: 'ok' };
}

/** 概览页的 MCP Token 摘要：只显示客户端名称、状态和权限数量，绝不显示 Token 值。 */
export default function McpSummaryCard({ onOpen }) {
  const [clients, setClients] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api.mcpClients()
      .then((out) => { if (alive) setClients(out.clients || []); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);

  const active = (clients || []).filter((c) => c.status === 'active').length;
  const lastUsed = (clients || [])
    .map((c) => c.lastUsedAt)
    .filter(Boolean)
    .sort()
    .pop();

  return (
    <section className="card mcp-summary" role="button" tabIndex={0}
      aria-label="打开 MCP Server 设置"
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}>
      <div className="mcp-summary-head">
        <span className="mcp-summary-icon"><IconServer size={19} /></span>
        <div className="grow">
          <h3>MCP 接口</h3>
          <p>给 AI Agent 签发的集成凭证摘要；这里不显示任何 Token 内容。</p>
        </div>
        <span className={`pill ${active ? 'ok' : ''}`}>
          {clients === null && !failed ? '读取中' : failed ? '读取失败' : `${active} 个生效中`}
        </span>
        <IconChevronRight size={15} className="mcp-summary-go" />
      </div>

      {clients && clients.length ? (
        <>
          <div className="mcp-summary-stats">
            <div><span>客户端</span><b>{clients.length}</b></div>
            <div><span>生效中</span><b>{active}</b></div>
            <div><span>最近使用</span><b className="small">{lastUsed ? when(lastUsed) : '从未使用'}</b></div>
          </div>
          <div className="mcp-summary-clients">
            {clients.slice(0, 3).map((client) => {
              const meta = statusLabel(client);
              return (
                <span className="mcp-summary-client" key={client.id}>
                  <IconKey size={11} />
                  <b>{client.name}</b>
                  <span className={`pill ${meta.cls}`}>{meta.label}</span>
                  <small>{(client.scopes || []).length} 项权限</small>
                </span>
              );
            })}
            {clients.length > 3 ? <span className="muted">还有 {clients.length - 3} 个客户端</span> : null}
          </div>
        </>
      ) : (
        <p className="mcp-summary-empty">
          {failed ? '读取 MCP 客户端失败' : clients === null ? '正在读取 MCP 客户端…' : '还没有签发过 MCP Token'}
          <span>点击进入系统设置 → MCP Server 签发或管理。</span>
        </p>
      )}
    </section>
  );
}
