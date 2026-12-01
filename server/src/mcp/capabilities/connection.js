import { nowIso } from '../../db.js';

/**
 * 连接自检工具。
 *
 * 不依赖任何业务数据或授权范围，任何有效 Token 都可以调用。客户端配置好 MCP 后，
 * 先用它验证 initialize / tools/list / tools/call 整条链路，再继续业务调用。
 */
const connectionTest = {
  name: 'connection_test',
  description: '验证 MCP 客户端与易启学之间的连接。无需参数；返回 ok:true 即表示 MCP 链路已连通，同时返回服务端版本、客户端名称、授权范围和时间。',
  inputSchema: {
    type: 'object',
    properties: {},
  },
  scopes: [],
  async handler(_args, { client }) {
    let scopes = [];
    try {
      const parsed = JSON.parse(client?.scopes || '[]');
      if (Array.isArray(parsed)) scopes = parsed.map(String);
    } catch { /* 无法解析时按空授权展示，不影响连通性判断 */ }
    return {
      ok: true,
      server: 'easy-tutor',
      product: '易启学 EasyTutor',
      version: '0.1.0',
      protocolVersion: '2025-06-18',
      client: {
        id: client?.id || '',
        name: client?.name || '',
        space: client?.space || '',
      },
      scopes,
      message: 'MCP 链路已连通',
      time: nowIso(),
    };
  },
};

export const CONNECTION_TOOLS = [connectionTest];
