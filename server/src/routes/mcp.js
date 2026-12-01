import { Router } from 'express';
import { getSystemDb, nowIso, uid } from '../db.js';
import { verifyToken } from '../mcp/tokens.js';
import { callTool, listToolsForScopes, parseClientScopes } from '../mcp/tools.js';

const r = Router();
const PROTOCOL_VERSION = '2025-06-18';

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

async function handleMessage(message, client) {
  if (!message || message.jsonrpc !== '2.0' || !message.method) {
    return rpcError(message?.id, -32600, 'Invalid Request');
  }
  const { id, method, params } = message;
  if (id === undefined || id === null) return null; // notification: no response
  switch (method) {
    case 'initialize':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: String(params?.protocolVersion || PROTOCOL_VERSION),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'easy-tutor', version: '0.1.0' },
          instructions: '易启学 MCP Server。接入后请先调用 connection_test 验证链路；可以查询教材库、读取教材目录与页文本，也可以预览、导入和删除教材。可用工具由 Token 的授权范围决定。',
        },
      };
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return {
        jsonrpc: '2.0', id,
        result: { tools: listToolsForScopes(parseClientScopes(client)) },
      };
    case 'tools/call': {
      const name = String(params?.name || '').trim();
      if (!name) return rpcError(id, -32602, 'tools/call 缺少 name');
      return {
        jsonrpc: '2.0', id,
        result: await callTool(name, params?.arguments || {}, client),
      };
    }
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

r.post('/', async (req, res) => {
  const startedAt = Date.now();
  const raw = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const client = verifyToken(raw, req.ip || '');
  if (!client) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'unauthorized' });
  }

  const body = req.body;
  const messages = Array.isArray(body) ? body : [body];
  const rpcMethods = [...new Set(messages.map((m) => {
    const method = String(m?.method || '');
    if (method === 'tools/call') return `tools/call:${m?.params?.name || '?'}`;
    return method;
  }).filter(Boolean))];
  let logged = false;
  const record = () => {
    if (logged) return;
    logged = true;
    try {
      getSystemDb().prepare(
        `INSERT INTO mcp_call_logs(id,client_id,client_name,method,ip,status_code,duration_ms,created_at)
         VALUES(?,?,?,?,?,?,?,?)`,
      ).run(
        uid('mcl_'), client.id, client.name || '', rpcMethods.join(', ') || 'unknown',
        String(req.ip || '').slice(0, 80), res.statusCode || 0,
        Math.max(0, Date.now() - startedAt), nowIso(),
      );
    } catch { /* 审计写入失败不影响 MCP 响应 */ }
  };
  res.on('finish', record);
  res.on('close', record);
  const responses = [];
  for (const message of messages) {
    const out = await handleMessage(message, client);
    if (out) responses.push(out);
  }
  res.setHeader('MCP-Protocol-Version', PROTOCOL_VERSION);
  if (!responses.length) return res.status(202).end();
  return res.json(Array.isArray(body) ? responses : responses[0]);
});

r.all('/', (req, res) => {
  res.setHeader('Allow', 'POST');
  res.status(405).json({ error: 'method_not_allowed', message: 'MCP 使用 Streamable HTTP，请用 POST' });
});

export default r;
