import fsp from 'node:fs/promises';
import path from 'node:path';
import { paths } from '../db.js';
import { ensurePiModel, recordAgentModelUsage, usageFromPiMessage } from '../agent/model.js';
import { APP_TOOL_NAMES, buildAppTools } from './tools.js';
import {
  clearStaging, readAppFiles, stagingDir, writePreviousFiles,
} from './check.js';

const queues = new Map();
const activeSessions = new Map();

const SYSTEM_PROMPT = `你是「易生花」的 AI 应用生成引擎。把站长的自然语言需求变成可直接托管的静态网页小应用。

硬约束：
- 入口必须是 index.html；只用原生 HTML/CSS/JS，不依赖 npm、构建工具或后端接口。
- 不访问外网 API、不写 CDN 地址；图片用内联 SVG 或 CSS 绘制，图标用简单 SVG。
- 界面用中文，适合孩子使用；不用 emoji；适配手机、平板和电脑，同时支持浅色和深色。
- 文件数不超过 24 个，单文件不超过 300KB，总大小不超过 3MB。
- 应用目录已提供文件工具：file_read / file_write / file_edit / file_delete / file_move / file_copy / file_glob / file_grep / check_app。
- 修改前先 file_glob / file_read 看现状；能局部 file_edit 就不要整站重写。
- 改已有文件前必须先 file_read；file_write / file_edit 会校验读取状态，没读过或读后文件又变了会被拒绝。新建文件不需要先读。
- 删除 / 移动 / 复制文件用 file_delete / file_move / file_copy，不要用 file_write 写空内容冒充删除。
- 独立的读取可以并行；写操作会串行执行，不要在同一批里对同一个文件排多个写操作。
- 每轮结束前必须调用 check_app；有错误先修复，通过后再结束本轮。
- 如果站长只是提问或讨论，不改文件，直接回答。
- 回复要具体、简洁，不要输出 Markdown 代码块；不要声称做了实际没做的修改。`;

function enqueue(appId, task) {
  const key = String(appId || 'app');
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  queues.set(key, next);
  return next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  });
}

function messageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part && (part.type === 'text' || part.type === 'output_text'))
      .map((part) => String(part.text || ''))
      .join('');
  }
  return String(message.text || '');
}

function historyText(history = []) {
  return (Array.isArray(history) ? history : [])
    .slice(-14)
    .map((m) => `${m.role === 'user' ? '管理员' : '助手'}：${String(m.content || '').slice(0, 2000)}`)
    .join('\n');
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toolTarget(args) {
  if (!args || typeof args !== 'object') return '';
  if (typeof args.from === 'string' || typeof args.to === 'string') {
    return `${args.from || ''} → ${args.to || ''}`.trim();
  }
  for (const key of ['path', 'file', 'dir', 'pattern', 'source', 'url', 'query']) {
    if (typeof args[key] === 'string' && args[key].trim()) return args[key];
  }
  return '';
}

function clipLine(line, max = 240) {
  const s = String(line || '').replace(/\r$/, '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function diffLines(text, prefix, maxLines = 8) {
  const lines = String(text || '').split('\n');
  const shown = lines.slice(0, maxLines).map((line) => `${prefix} ${clipLine(line)}`);
  if (lines.length > maxLines) shown.push(`… 共 ${lines.length} 行`);
  return shown;
}

/** 工具调用的简短内容：写/改用 diff 预览，其他工具取第一个字符串 */
function toolSnippet(name, args) {
  if (!args || typeof args !== 'object') return '';
  if (name === 'file_edit') {
    return [
      ...diffLines(String(args.oldString || ''), '-', 6),
      ...diffLines(String(args.newString || ''), '+', 6),
    ].join('\n').slice(0, 1600);
  }
  if (name === 'file_write') {
    return diffLines(String(args.content || ''), '+', 8).join('\n').slice(0, 1600);
  }
  if (name === 'check_app') return '自检';
  for (const value of Object.values(args)) {
    if (typeof value === 'string' && value.trim()) return value.slice(0, 300);
  }
  return '';
}

/**
 * 跑一轮 AI 应用生成。每应用 FIFO，一轮一个 AgentSession；staging 从上一版恢复，
 * 结束后读回文件并清理 staging，版本落库仍由 routes/aiApps.js 负责。
 */
export async function runAppAgent({
  app,
  message,
  history = [],
  previousFiles = [],
  runId = '',
  thinkingLevel = '',
  extraSystem = '',
  onDelta = null,
  onTool = null,
} = {}) {
  if (!app?.id) throw new Error('app_required');
  const text = String(message || '').trim();
  if (!text) throw new Error('message_required');

  return enqueue(app.id, async () => {
    const started = Date.now();
    const staging = await writePreviousFiles(app.id, previousFiles);
    let session = null;
    let answer = '';
    let promptTokens = 0;
    let completionTokens = 0;
    let lastError = '';
    let turns = 0;
    /** 本轮工具痕迹：启动时间单独存，结束时算 ms 并保留 status/snippet 给后台时间线 */
    const tools = [];
    const toolStartTimes = new Map();
    let resolveSettled;
    const settled = new Promise((resolve) => { resolveSettled = resolve; });

    try {
      const { pi, runtime, config, model } = await ensurePiModel({
        providerId: app.provider_id || '',
        modelId: app.model || '',
      });
      const agentDir = path.join(paths.DATA_DIR, 'agent-home');
      await fsp.mkdir(agentDir, { recursive: true });

      const loader = new pi.DefaultResourceLoader({
        cwd: staging,
        agentDir,
        settingsManager: pi.SettingsManager.inMemory({}),
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        systemPrompt: extraSystem ? `${SYSTEM_PROMPT}\n\n${extraSystem}` : SYSTEM_PROMPT,
      });
      await loader.reload();

      const created = await pi.createAgentSession({
        cwd: staging,
        agentDir,
        modelRuntime: runtime,
        model,
        thinkingLevel: thinkingLevel || app.thinking_level || 'medium',
        tools: APP_TOOL_NAMES,
        customTools: buildAppTools(pi, staging),
        resourceLoader: loader,
        sessionManager: pi.SessionManager.inMemory(staging),
        settingsManager: pi.SettingsManager.inMemory({}),
      });
      session = created.session;
      activeSessions.set(app.id, session);

      session.subscribe((event) => {
        switch (event?.type) {
          case 'tool_execution_start': {
            const id = String(event.toolCallId || '');
            const tool = String(event.toolName || 'tool');
            if (!id) break;
            tools.push({
              id,
              tool,
              target: toolTarget(event.args),
              status: 'start',
              ms: null,
              snippet: toolSnippet(tool, event.args),
            });
            toolStartTimes.set(id, Date.now());
            try { onTool?.({ id, tool, target: toolTarget(event.args), status: 'start' }); } catch { /* SSE 断流忽略 */ }
            break;
          }
          case 'tool_execution_end': {
            const id = String(event.toolCallId || '');
            const index = tools.findIndex((item) => item.id === id);
            if (index >= 0) {
              const startedAt = toolStartTimes.get(id) || Date.now();
              tools[index] = {
                ...tools[index],
                status: event.isError ? 'error' : 'ok',
                ms: Date.now() - startedAt,
              };
              try {
                onTool?.({
                  id,
                  tool: tools[index].tool,
                  target: tools[index].target,
                  status: tools[index].status,
                  ms: tools[index].ms,
                });
              } catch { /* SSE 断流忽略 */ }
            }
            toolStartTimes.delete(id);
            break;
          }
          case 'message_update': {
            const inner = event.assistantMessageEvent;
            if (inner?.type === 'text_delta' && inner.delta) {
              answer += inner.delta;
              try { onDelta?.(inner.delta, answer); } catch { /* SSE 断流忽略 */ }
            }
            break;
          }
          case 'message_end': {
            const msg = event.message;
            if (msg?.role === 'assistant') {
              const finalText = messageText(msg);
              if (finalText) answer = finalText;
              const usage = usageFromPiMessage(msg);
              promptTokens += usage.promptTokens;
              completionTokens += usage.completionTokens;
              if (msg.stopReason === 'error') lastError = String(msg.errorMessage || '模型生成失败');
            }
            break;
          }
          case 'turn_end':
            turns += 1;
            if (turns >= 12) {
              lastError = lastError || '单轮工具步数达到上限';
              try { void session?.abort(); } catch { /* ignore */ }
            }
            break;
          case 'agent_settled':
            resolveSettled?.();
            break;
          case 'agent_end': {
            const last = event.messages?.[event.messages.length - 1];
            if (last?.stopReason === 'error') lastError = String(last.errorMessage || '生成失败');
            resolveSettled?.();
            break;
          }
          default:
            break;
        }
      });

      const prompt = [
        `应用名称：${app.name || ''}`,
        `应用简介：${app.description || '（暂无）'}`,
        '当前应用文件已放在工作目录。先 file_glob / file_read 看现状；能局部修改就不要整站重写。',
        historyText(history) ? `最近对话：\n${historyText(history)}` : '最近对话：（无）',
        `本次需求：\n${text}`,
        '本轮结束前必须调用 check_app；有错误先修复。',
      ].join('\n\n');

      await session.prompt(prompt);
      // agent_settled 是正常收口点；部分 provider 不发热，给 2 秒兜底。
      await Promise.race([settled, delay(2000)]);
      if (lastError) throw new Error(lastError);

      const files = await readAppFiles(staging);
      const reply = (answer || '').trim() || (files.length ? '已更新应用文件。' : '已回复。');
      recordAgentModelUsage({
        runId,
        config,
        model,
        promptTokens,
        completionTokens,
        durationMs: Date.now() - started,
        ok: true,
        runtime: 'pi',
        capability: 'app.generate',
        scope: 'app',
        refId: app.id,
        refTitle: app.name || '',
        meta: { appId: app.id, turns },
      });
      return { reply, files, tools, promptTokens, completionTokens, turns };
    } finally {
      activeSessions.delete(app.id);
      try { session?.dispose(); } catch { /* ignore */ }
      try { await clearStaging(app.id); } catch { /* ignore */ }
    }
  });
}

/** 中断当前应用正在跑的一轮；没有活动会话时返回 false。 */
export function abortAppAgent(appId) {
  const session = activeSessions.get(String(appId || ''));
  if (!session) return false;
  try { session.abort(); return true; } catch { return false; }
}

export { stagingDir };
