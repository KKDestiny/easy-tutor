import { CONNECTION_TOOLS } from './capabilities/connection.js';
import { TEXTBOOK_TOOLS } from './capabilities/textbooks.js';

const ALL_TOOLS = [...CONNECTION_TOOLS, ...TEXTBOOK_TOOLS];

export function parseClientScopes(client) {
  try {
    const list = JSON.parse(client?.scopes || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

function allowed(scopes, required = []) {
  if (scopes.includes('*')) return true;
  return required.every((scope) => scopes.includes(scope));
}

export function listToolsForScopes(scopes) {
  return ALL_TOOLS
    .filter((tool) => allowed(scopes, tool.scopes))
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
}

export async function callTool(name, args, client) {
  const scopes = parseClientScopes(client);
  const tool = ALL_TOOLS.find((item) => item.name === name);
  if (!tool) {
    return { content: [{ type: 'text', text: `工具不存在：${name}` }], isError: true };
  }
  if (!allowed(scopes, tool.scopes)) {
    return {
      content: [{
        type: 'text',
        text: `当前 Token 缺少执行 ${name} 的授权范围：${tool.scopes.join(', ')}`,
      }],
      isError: true,
    };
  }
  try {
    const result = await tool.handler(args || {}, { client });
    const failed = Boolean(result && result.ok === false);
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      ...(failed ? { isError: true } : {}),
    };
  } catch (e) {
    return {
      content: [{ type: 'text', text: String(e?.message || e || '工具执行失败') }],
      isError: true,
    };
  }
}
