import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-model-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { db } = await import('../server/src/db.js');
const { getAgentModelConfig, saveLlmSettings } = await import('../server/src/llm.js');
const { createRun } = await import('../server/src/agent/runs.js');
const {
  agentModelStatus, ensurePiModel, recordAgentModelUsage, resetPiModelCache, usageFromPiMessage,
} = await import('../server/src/agent/model.js');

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
  ok(getAgentModelConfig() === null, '未配置时返回 null');
  ok(agentModelStatus().configured === false, '未配置时 status.configured=false');

  saveLlmSettings({
    currentId: 'prov_test',
    providers: [{
      id: 'prov_test',
      name: '测试供应商',
      protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:9/v1',
      apiKey: 'sk-test-agent',
      currentModel: 'test-model',
      enabled: true,
      headers: [],
      models: [{ id: 'test-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const config = getAgentModelConfig();
  ok(Boolean(config), '配置后返回原始配置');
  ok(config.apiKey === 'sk-test-agent' && config.model === 'test-model', '原始配置包含 Key 与模型');
  ok(config.protocol === 'openai-completions', '原始配置保留协议');
  ok(agentModelStatus().configured === true, 'status.configured=true');
  ok(!JSON.stringify(agentModelStatus()).includes('sk-test-agent'), 'status 不泄露 Key');

  const run = createRun({ runtime: 'pi', capability: 'app.generate', space: 'family', input: { test: 1 } });
  recordAgentModelUsage({
    runId: run.id,
    config,
    model: { id: 'test-model' },
    promptTokens: 120,
    completionTokens: 80,
    durationMs: 1500,
    capability: 'app.generate',
  });
  const usageRow = db.prepare('SELECT * FROM ai_usage_events ORDER BY created_at DESC LIMIT 1').get();
  ok(usageRow?.feature === 'pi.agent', '写入 ai_usage_events');
  ok(Number(usageRow.prompt_tokens) === 120 && Number(usageRow.completion_tokens) === 80, 'Token 用量正确');
  const updated = db.prepare('SELECT * FROM agent_runs WHERE id=?').get(run.id);
  ok(Number(updated.prompt_tokens) === 120 && Number(updated.completion_tokens) === 80, '同步 agent_runs 用量');
  ok(updated.model === 'test-model' && updated.provider_name === '测试供应商', '同步 agent_runs 模型/供应商');

  const parsed = usageFromPiMessage({ usage: { input: 7, output: 3 } });
  ok(parsed.promptTokens === 7 && parsed.completionTokens === 3, '解析 PI usage');

  resetPiModelCache();
  const ensured = await ensurePiModel();
  ok(ensured?.model?.id === 'test-model', 'PI ModelRuntime 注册并选中模型');
  ok(String(ensured.model.provider || '').startsWith('easy-tutor-'), 'PI provider 使用内部命名');
  ok(Boolean(ensured.runtime && ensured.pi), '返回 PI runtime/module');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
