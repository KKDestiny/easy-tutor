import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-agent-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const {
  createRun, finishRun, getRun, getRunWithEvents, listRuns, updateRunUsage,
} = await import('../server/src/agent/runs.js');
const { appendEvent } = await import('../server/src/agent/events.js');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

try {
  const run = createRun({
    runtime: 'pi',
    capability: 'app.generate',
    space: 'family',
    learnerId: 'lrn_test',
    input: { message: '做一个口算小应用' },
    traceId: 'trace_test',
    providerId: 'prov_test',
  });
  ok(run.status === 'running', '新建 run 状态为 running');
  ok(run.runtime === 'pi' && run.capability === 'app.generate', 'run 保存 runtime/capability');
  ok(run.input.message === '做一个口算小应用', 'run 保存 input');
  ok(run.traceId === 'trace_test', 'run 保存 trace_id');

  const stage = appendEvent(run.id, 'stage', { name: 'drafting' });
  ok(stage?.seq === 2, '事件 seq 递增');
  appendEvent(run.id, 'tool', { name: 'file_write', path: 'index.html' });

  const done = finishRun(run.id, {
    status: 'done',
    output: { reply: '已生成', version: 1 },
    providerId: 'prov_test',
    providerName: '测试供应商',
    model: 'test-model',
    promptTokens: 120,
    completionTokens: 80,
    cost: 0.000123,
  });
  ok(done.status === 'done', '结束 run 状态为 done');
  ok(done.output.reply === '已生成', 'run 保存 output');
  ok(done.promptTokens === 120 && done.completionTokens === 80, 'run 保存 token');
  ok(Math.abs(done.cost - 0.000123) < 1e-9, 'run 保存 cost');
  ok(Boolean(done.finishedAt), 'run 保存 finished_at');

  const detail = getRunWithEvents(run.id);
  ok(detail?.events.length === 4, '事件包含 start/stage/tool/done', String(detail?.events.length));
  ok(detail.events.map((e) => e.type).join(',') === 'start,stage,tool,done', '事件顺序正确');
  ok(detail.events.every((e) => e.seq >= 1), '事件 seq 从 1 开始');

  const after = getRunWithEvents(run.id, { after: 2 });
  ok(after.events.length === 2, '支持 after 游标', String(after.events.length));

  const listed = listRuns({ runtime: 'pi', status: 'done' });
  ok(listed.total === 1 && listed.items[0].id === run.id, '列表按 runtime/status 过滤');
  ok(listRuns({ runtime: 'deeptutor' }).total === 0, '列表过滤不命中时为空');

  const usage = updateRunUsage(run.id, { model: 'test-model-2', promptTokens: 200 });
  ok(usage.model === 'test-model-2' && usage.promptTokens === 200, '可补充模型/用量');

  const missing = finishRun('ar_missing', { status: 'done' });
  ok(missing === null, '未知 run 返回 null');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
