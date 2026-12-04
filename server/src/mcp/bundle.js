import AdmZip from 'adm-zip';
import { listToolsForScopes, parseClientScopes } from './tools.js';

function safeName(name, fallback = 'mcp') {
  return String(name || fallback)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40) || fallback;
}

function paramRows(schema) {
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  return Object.entries(schema?.properties || {}).map(([name, prop]) => {
    const type = prop?.type || (prop?.enum ? 'string' : 'any');
    const choices = Array.isArray(prop?.enum) ? `可选值：${prop.enum.join(' / ')}` : '';
    const fallback = prop?.default !== undefined ? `默认：${JSON.stringify(prop.default)}` : '';
    const desc = [prop?.description || '', choices, fallback].filter(Boolean).join('；');
    return { name, type, required: required.has(name), desc };
  });
}

function exampleArgs(schema) {
  const out = {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  for (const [name, prop] of Object.entries(schema?.properties || {})) {
    if (!required.has(name)) continue;
    if (Array.isArray(prop.enum)) out[name] = prop.enum[0];
    else if (prop.type === 'integer' || prop.type === 'number') out[name] = 1;
    else if (prop.type === 'boolean') out[name] = true;
    else out[name] = prop.description || '...';
  }
  return out;
}

function toolDoc(tool) {
  const rows = paramRows(tool.inputSchema);
  const table = rows.length
    ? ['| 参数 | 类型 | 必填 | 说明 |', '| --- | --- | --- | --- |',
      ...rows.map((r) => `| ${r.name} | ${r.type} | ${r.required ? '是' : '否'} | ${r.desc.replace(/\|/g, '\\|')} |`)].join('\n')
    : '这个工具不需要参数。';
  const example = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: tool.name, arguments: exampleArgs(tool.inputSchema) },
  };
  return {
    markdown: `### ${tool.name}\n\n${tool.description}\n\n${table}\n\n调用示例：\n\n~~~json\n${JSON.stringify(example, null, 2)}\n~~~\n`,
    reference: `## ${tool.name}\n\n${tool.description}\n\n### 参数 Schema\n\n~~~json\n${JSON.stringify(tool.inputSchema, null, 2)}\n~~~\n\n### 调用示例\n\n~~~json\n${JSON.stringify(example, null, 2)}\n~~~\n`,
  };
}

/**
 * 生成给 Agent 的 MCP 配置包：
 * - mcp-config.json（可包含本次签发/轮换的 Token，列表下载时为空）
 * - README.md（文件树、用途与 Token 安全提醒）
 * - skill/（SKILL.md、reference.md、examples.md、tools.json）
 */
export function buildMcpBundle({ client, endpoint, token = '' }) {
  const scopes = parseClientScopes(client);
  const tools = listToolsForScopes(scopes);
  const folder = `easy-tutor-mcp-${safeName(client.name, client.id)}`;
  const auth = token ? `Bearer ${token}` : 'Bearer ';
  const config = {
    mcpServers: {
      'easy-tutor': {
        type: 'http',
        url: endpoint,
        headers: { Authorization: auth },
      },
    },
  };
  const toolDocs = tools.map(toolDoc);
  const toolNames = tools.map((tool) => tool.name);
  const hasImport = toolNames.includes('textbook_import_preview') && toolNames.includes('textbook_import_commit');

  const readme = `# 易生花 MCP 配置包

- 客户端：${client.name || client.id}
- 连接地址：${endpoint}
- 生成时间：${new Date().toISOString()}
- Token 状态：${token ? '本包包含 Token（签发/轮换时下载）' : '本包不包含 Token（从 Token 列表下载）'}

## ⚠️ 妥善保存

${token ? '**这个压缩包包含 MCP Token。Token 等同密码，拿到它的人可以按授权范围调用系统接口。**' : '**这个压缩包不包含 MCP Token，使用前必须手动填写。**'}

- 不要把本压缩包提交到 Git、公开网盘、聊天群或邮件。
- 一旦怀疑 Token 泄漏，立即通知管理员进入「系统设置 → MCP Server」，禁用或轮换对应 Token。
- 旧 Token 宽限期结束后会自动失效，不要把它继续留在 Agent 配置里。

${token ? '' : '## 填写 Token\n\n打开 <code>mcp-config.json</code>，把 <code>Authorization</code> 里的 <code>Bearer </code> 后面补上管理员给你的 Token。Token 只能在签发或轮换时看到；如果已经丢失，只能让管理员重新轮换。\n'}
## 文件树

~~~text
${folder}/
├── README.md          # 本说明：文件树、用途与安全提醒
├── mcp-config.json    # 可直接粘贴到 Agent 的 MCP 配置
└── skill/
    ├── SKILL.md       # Agent 技能说明：连接方式、可用工具与调用规则
    ├── reference.md   # 每个工具的参数 Schema 与 JSON-RPC 调用示例
    ├── examples.md    # 常见工作流示例
    └── tools.json     # 当前 Token 可用工具的机器可读定义
~~~

## 各文件作用

- **mcp-config.json**：MCP 客户端配置。把 <code>mcpServers.easy-tutor</code> 整段合并到 Claude、Cursor 或其他 Agent 的 MCP 配置文件。
- **skill/SKILL.md**：给 Agent 阅读的技能入口，说明这个 MCP Server 能做什么、何时调用哪些工具。
- **skill/reference.md**：工具参数明细，包括必填项、类型、枚举值和调用示例。
- **skill/examples.md**：教材查询、教材导入等典型流程。
- **skill/tools.json**：机器可读的工具定义，可供 Agent 或调试工具加载。

## 连接方式

请求地址：<code>${endpoint}</code>

请求头：

~~~http
Authorization: Bearer <MCP Token>
~~~

这是 Streamable HTTP MCP 端点，使用 JSON-RPC 2.0。Agent 通常会自动完成 <code>initialize</code>，然后通过 <code>tools/list</code> 发现工具、通过 <code>tools/call</code> 调用工具。接入后先调用 <code>connection_test</code>，返回 <code>ok:true</code> 才表示链路已连通。

## 当前可用工具

${tools.length ? tools.map((tool) => `- ${tool.name}：${tool.description}`).join('\n') : '当前 Token 没有可用工具，请让管理员调整授权范围。'}
`;

  const skillRules = [
    '接入后先调用 <code>connection_test</code>（参数 <code>{}</code>）验证链路；只有返回 <code>ok:true</code> 才算连接成功，并把 server、version、client 和 time 回报给用户。',
    `先用 <code>${toolNames.includes('textbook_library_overview') ? 'textbook_library_overview' : 'tools/list'}</code> 了解教材库现状，不要凭空猜书 ID。`,
    ...(toolNames.includes('textbook_get') || toolNames.includes('textbook_pages')
      ? ['读取教材目录用 <code>textbook_get</code>；读取正文用 <code>textbook_pages</code>，一次不要请求超过 20 页。']
      : []),
    ...(hasImport
      ? ['导入教材必须分两步：先 <code>textbook_import_preview</code> 得到 jobId 和目录，确认目录无误后再 <code>textbook_import_commit</code>。',
        '已经存在同册教材时，只有用户明确要求替换才传 <code>replace=true</code>。']
      : []),
    ...(toolNames.includes('textbook_delete')
      ? ['删除教材必须由用户明确确认，并传 <code>confirm=true</code>。']
      : []),
    '工具返回 ok:false 时阅读 error 和 hint，不要盲目重试。',
  ];

  const skill = `---
name: easy-tutor-mcp
description: 通过易生花 MCP Server 查询教材库、读取教材目录与页文本${hasImport ? '，并预览、导入或替换教材' : ''}。
---

# 易生花 MCP Skill

易生花（EasyTutor）是本机部署的学习内容与教学管理系统。这个 Skill 通过 MCP 工具访问教材库。

## 连接

- 地址：<code>${endpoint}</code>
- 鉴权：<code>Authorization: Bearer &lt;MCP Token&gt;</code>
- 传输：Streamable HTTP，JSON-RPC 2.0

Token 已放在 <code>mcp-config.json</code> 中。${token ? '' : '当前下载的是空配置，请先填入管理员提供的 Token。'}

## 使用规则

${skillRules.map((rule, index) => `${index + 1}. ${rule}`).join('\n')}

## 可用工具

${toolDocs.length ? toolDocs.map((doc) => doc.markdown).join('\n') : '当前 Token 没有可用工具。请联系管理员在「系统设置 → MCP Server」调整授权范围。'}
`;
  const reference = `# 易生花 MCP 工具参考

连接地址：<code>${endpoint}</code>

鉴权方式：<code>Authorization: Bearer &lt;MCP Token&gt;</code>

${toolDocs.length ? toolDocs.map((doc) => doc.reference).join('\n') : '当前 Token 没有可用工具。'}
`;
  const examples = `# 常见调用示例

所有调用都是 JSON-RPC 2.0，发送到 <code>${endpoint}</code>，并带 <code>Authorization</code> 请求头。

下面按系统支持的教材工具列出示例；当前 Token 实际能调用哪些，以 <code>tools/list</code> 返回为准。

## 0. 验证连接

~~~json
{"jsonrpc":"2.0","id":0,"method":"tools/call","params":{"name":"connection_test","arguments":{}}}
~~~

返回 <code>ok:true</code> 即表示 MCP 链路已连通；把返回的 server、version、client 和 time 原样回报给用户。

## 1. 查看工具列表

~~~json
{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}
~~~

## 2. 查看教材库

~~~json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"textbook_library_overview","arguments":{"edition":"人教版"}}}
~~~

## 3. 查看教材目录

~~~json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"textbook_get","arguments":{"bookId":"教材 ID"}}}
~~~

## 4. 读取教材正文

~~~json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"textbook_pages","arguments":{"bookId":"教材 ID","fromPage":1,"toPage":10}}}
~~~

${hasImport ? `## 5. 预览导入教材

~~~json
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"textbook_import_preview","arguments":{"url":"https://basic.smartedu.cn/tchMaterial/detail?... 或 PDF 直链"}}}
~~~

拿到返回的 jobId 和目录后，让用户确认年级、学期、学科和版本，再提交：

~~~json
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"textbook_import_commit","arguments":{"jobId":"预览返回的 jobId","grade":"一年级","term":"上","subject":"数学","edition":"人教版"}}}
~~~

如果返回 already_exists，先向用户确认是否替换，再带 replace:true 重试。

## 6. 删除教材（必须二次确认）

~~~json
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"textbook_delete","arguments":{"bookId":"教材 ID","confirm":true}}}
~~~
` : ''}
`;

  const zip = new AdmZip();
  const root = folder;
  zip.addFile(`${root}/README.md`, Buffer.from(readme, 'utf8'));
  zip.addFile(`${root}/mcp-config.json`, Buffer.from(`${JSON.stringify(config, null, 2)}\n`, 'utf8'));
  zip.addFile(`${root}/skill/SKILL.md`, Buffer.from(skill, 'utf8'));
  zip.addFile(`${root}/skill/reference.md`, Buffer.from(reference, 'utf8'));
  zip.addFile(`${root}/skill/examples.md`, Buffer.from(examples, 'utf8'));
  zip.addFile(`${root}/skill/tools.json`, Buffer.from(`${JSON.stringify({ tools }, null, 2)}\n`, 'utf8'));

  return {
    buffer: zip.toBuffer(),
    filename: `${folder}.zip`,
    toolCount: tools.length,
  };
}
