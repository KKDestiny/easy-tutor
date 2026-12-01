import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-supervisor-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { saveLlmSettings } = await import('../server/src/llm.js');
const { childWorker, supervisor } = await import('../server/src/agent/supervisor.js');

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
  let status = await supervisor.status();
  ok(status.runtimes.length === 3, '注册 native/pi/deeptutor 三个运行时', String(status.runtimes.length));
  ok(status.runtimes.some((r) => r.name === 'pi' && r.kind === 'in-process'), 'PI 为 in-process');
  ok(status.runtimes.some((r) => r.name === 'deeptutor' && r.status === 'not_configured'), 'DeepTutor 预留为 not_configured');
  ok(status.model.configured === false, '未配置模型时 status.model.configured=false');

  const native = status.runtimes.find((r) => r.name === 'native');
  ok(native?.detail?.ok === false, '未配置模型时 native 不健康');

  saveLlmSettings({
    currentId: 'prov_sup',
    providers: [{
      id: 'prov_sup',
      name: 'Supervisor 测试',
      protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:9/v1',
      apiKey: 'sk-supervisor',
      currentModel: 'test-model',
      enabled: true,
      headers: [],
      models: [{ id: 'test-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  status = await supervisor.status();
  ok(status.model.configured === true, '配置后 status.model.configured=true');
  ok(status.runtimes.find((r) => r.name === 'native')?.detail?.ok === true, '配置后 native 健康');
  ok(status.runtimes.find((r) => r.name === 'pi')?.detail?.configured === true, '配置后 PI 可见模型');

  const restarted = await supervisor.restart('pi');
  ok(restarted.status === 'available', 'restart pi 返回 available');
  ok(supervisor.get('pi').restartCount === 1, 'restart 计数递增');

  const missing = await supervisor.restart('nope');
  ok(missing === null, '未知运行时返回 null');

  const child = childWorker({ command: process.execPath, args: ['-e', 'setTimeout(()=>{}, 3000)'] });
  supervisor.register('test-child', child);
  await supervisor.start('test-child');
  const childHealth = await supervisor.health('test-child');
  ok(childHealth.status === 'available' && childHealth.detail.ok === true, '子进程 worker 可启动并通过健康检查');
  await supervisor.stop('test-child');
  ok(supervisor.get('test-child').status === 'stopped', '子进程 worker 可停止');

  await supervisor.shutdown();
  ok(supervisor.list().every((w) => w.status === 'stopped'), 'shutdown 停止全部 worker');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
