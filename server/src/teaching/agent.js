import fsp from 'node:fs/promises';
import path from 'node:path';
import { paths, uid } from '../db.js';
import { ensurePiModel, recordAgentModelUsage, usageFromPiMessage } from '../agent/model.js';
import { policyPrompt } from '../agent/policy.js';
import { kbRetrieve, learnerScope, retrieveCards } from '../kb/index.js';
import { getLessonContext } from '../prep.js';
import { learnerContext as buildLearnerMemory } from '../learner/memory.js';
import { withLearnerLock } from '../agent/locks.js';
import { reserveAgentRun, addAgentUsage } from '../agent/quota.js';
import { runTeachingAgentIsolated } from '../agent/workerClient.js';
import { TEACHING_TOOL_NAMES, buildTeachingTools, resolveTeachingTools } from './tools.js';

const queues = new Map();

const SYSTEM_PROMPT = `你是「易生花」的 1 对 1 AI 老师，正在陪一个孩子学习。

教学规则：
- 先判断孩子卡在哪一步：读不懂题、不会方法、计算错误，还是表达不清。
- 一次只推进一小步，用提问、类比、画图、举例引导；孩子答上来后再走下一步。
- 不直接给作业题或小测的最终答案；孩子明确说不会时，可以给更具体的提示，但最后一步留给孩子。
- 只用提供的教材页与知识库依据回答；引用时标出页码或出处，找不到依据就说“课本里没有找到”。
- 语言随年级调整：低年级用短句、口语和生活例子；不要用超出学段的术语。
- 不给孩子贴标签，不评判孩子，不承诺奖励；不讨论与学习无关的话题。
- 回答控制在 150 字以内，先回应孩子的卡点，再给一个可执行的下一步。`;

function enqueue(learnerId, task) {
  const key = String(learnerId || 'learner');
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

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function historyText(history = []) {
  return (Array.isArray(history) ? history : [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? '孩子' : '老师'}：${String(m.content || '').slice(0, 800)}`)
    .join('\n');
}

/** 预取本次问题的教材页与 KB 依据；工具仍可继续检索。 */
function buildSeed(learner, message, { subject = '', lessonId = '', tenantId = 'default' } = {}) {
  const filters = {
    subject,
    grade: learner.grade || '',
    term: learner.term || '',
    edition: learner.edition || '',
    lessonId: lessonId || '',
    tenantId,
  };
  let kb = { context: '', citations: [] };
  try {
    kb = kbRetrieve(message, filters, { usedIn: 'teaching', limit: 6, budgetChars: 2400, scope: learnerScope(learner) });
  } catch (e) {
    console.warn(`[teaching] KB 预取失败: ${e.message}`);
  }
  let cards = { context: '', citations: [], items: [] };
  try {
    cards = retrieveCards(message, filters, { limit: 3, scope: learnerScope(learner) });
  } catch (e) {
    console.warn(`[teaching] 知识卡预取失败: ${e.message}`);
  }
  let lesson = null;
  if (lessonId) {
    try { lesson = getLessonContext(learner.id, lessonId); } catch { lesson = null; }
  }
  const lessonPages = lesson
    ? Object.entries(lesson.pages).map(([page, text]) => ({ page, text }))
    : [];
  const citations = [
    ...cards.citations,
    ...kb.citations,
    ...lessonPages.map((page) => ({
      page: page.page,
      kind: 'textbook',
      sourceTitle: lesson?.lesson?.book_title || '',
      quote: String(page.text || '').slice(0, 200),
      lessonId,
    })),
  ];
  const dedup = [];
  const seen = new Set();
  for (const c of citations) {
    const key = `${c.page || ''}|${c.chunkId || ''}|${c.lessonId || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(c);
  }
  let memory = null;
  try { memory = buildLearnerMemory(learner, { type: 'teaching' }); } catch { memory = null; }
  return { kb, cards, lesson, lessonPages, citations: dedup, memory };
}

/**
 * 跑一次 PI 教学 Agent。与 AI 应用不同：无文件工具，只有 KB/教材页/学习者上下文；
 * 预取依据放在 prompt 里，Agent 仍可通过工具继续查。
 */
export async function runTeachingAgentInProcess({
  learner,
  message,
  subject = '',
  lessonId = '',
  history = [],
  runId = '',
  policy = null,
  teacher = null,
  tenantId = 'default',
  space = 'family',
  allowedTools = TEACHING_TOOL_NAMES,
  toolPolicy = null,
  onDelta = null,
} = {}) {
  if (!learner?.id) throw new Error('learner_required');
  const text = String(message || '').trim();
  if (!text) throw new Error('message_required');
  const tools = resolveTeachingTools(allowedTools || toolPolicy);
  if (!tools.length) throw Object.assign(new Error('没有可用的教学工具'), { code: 'tools_not_allowed' });

  return withLearnerLock({ tenantId, learnerId: learner.id, waitMs: 15000 }, async () => {
    reserveAgentRun({ tenantId, learnerId: learner.id });
    return enqueue(learner.id, async () => {
      const started = Date.now();
      const seed = buildSeed(learner, text, { subject, lessonId, tenantId });
      let session = null;
      let agentDir = '';
      let answer = '';
      let promptTokens = 0;
      let completionTokens = 0;
      let lastError = '';
      let turns = 0;
      let resolveSettled;
      const settled = new Promise((resolve) => { resolveSettled = resolve; });

      try {
        const { pi, runtime, config, model } = await ensurePiModel();
        const runDir = String(runId || uid('run_')).replace(/[^a-zA-Z0-9_-]/g, '_');
        agentDir = path.join(paths.DATA_DIR, 'agent-home', 'runs', tenantId, learner.id, runDir);
        await fsp.mkdir(agentDir, { recursive: true });
        const loader = new pi.DefaultResourceLoader({
          cwd: agentDir,
          agentDir,
          settingsManager: pi.SettingsManager.inMemory({}),
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          systemPrompt: `${teacher?.systemPrompt ? `${teacher.systemPrompt}\n\n${SYSTEM_PROMPT}` : SYSTEM_PROMPT}${policy ? `\n\n${policyPrompt(policy)}` : ''}`,
        });
        await loader.reload();

        const created = await pi.createAgentSession({
          cwd: agentDir,
          agentDir,
          modelRuntime: runtime,
          model,
          thinkingLevel: 'medium',
          tools,
          customTools: buildTeachingTools(pi, { learner, lessonId, tenantId, allowedTools: tools }),
          resourceLoader: loader,
          sessionManager: pi.SessionManager.inMemory(agentDir),
          settingsManager: pi.SettingsManager.inMemory({}),
        });
        session = created.session;

        session.subscribe((event) => {
          switch (event?.type) {
            case 'message_update': {
              const inner = event.assistantMessageEvent;
              if (inner?.type === 'text_delta' && inner.delta) {
                answer += inner.delta;
                try { onDelta?.(inner.delta, answer); } catch { /* 断流忽略 */ }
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
              if (turns >= 8) {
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

        const lessonBlock = seed.lessonPages.length
          ? `当前课时教材页：\n${seed.lessonPages.map((p) => `【${p.page}】${p.text}`).join('\n')}`
          : '';
        const preferenceBlock = seed.memory?.facts?.length
          ? `已确认的学习偏好：${seed.memory.facts.map((f) => f.value).filter(Boolean).join('；')}`
          : '';
        const weakBlock = seed.memory?.weakSkills?.length
          ? `近期薄弱知识点：${seed.memory.weakSkills.map((s) => `${s.skill}（掌握度 ${Math.round((Number(s.mastery) || 0) * 100)}%）`).join('、')}`
          : '';
        const prompt = [
          `孩子：${learner.name || ''}（${learner.grade || ''}${learner.term || ''}学期，${learner.edition || ''}）`,
          lessonBlock,
          preferenceBlock,
          weakBlock,
          seed.cards?.context ? `已审核知识卡（按教材原文整理，可直接用于讲解）：\n${seed.cards.context}` : '',
          seed.kb.context ? `知识库依据：\n${seed.kb.context}` : '知识库依据：（暂无）',
          historyText(history) ? `最近对话：\n${historyText(history)}` : '',
          `孩子的提问：\n${text}`,
          '请先回应卡点，再给一个可执行的下一步；不要直接给最终答案。',
        ].filter(Boolean).join('\n\n');

        await session.prompt(prompt);
        await Promise.race([settled, delay(2000)]);
        if (lastError) throw new Error(lastError);

        const reply = (answer || '').trim() || '我在。先说说你卡在哪一步？';
        recordAgentModelUsage({
          runId,
          config,
          model,
          promptTokens,
          completionTokens,
          durationMs: Date.now() - started,
          ok: true,
          runtime: 'pi',
          capability: 'tutor',
          scope: 'learner',
          refId: learner.id,
          refTitle: learner.name || '',
          meta: { subject, lessonId, turns },
        });
        return {
          answer: reply,
          citations: seed.citations,
          promptTokens,
          completionTokens,
          turns,
        };
      } finally {
        try { session?.dispose(); } catch { /* ignore */ }
        addAgentUsage({ tenantId, learnerId: learner.id, promptTokens, completionTokens });
        if (agentDir) { try { await fsp.rm(agentDir, { recursive: true, force: true }); } catch { /* ignore */ } }
      }
    });
  });
}

/** 默认走隔离 Worker；本地调试可设置 AGENT_TEACHING_WORKER=off 回到进程内。 */
export async function runTeachingAgent(job = {}) {
  if (process.env.AGENT_TEACHING_WORKER === 'off') return runTeachingAgentInProcess(job);
  return runTeachingAgentIsolated(job);
}
