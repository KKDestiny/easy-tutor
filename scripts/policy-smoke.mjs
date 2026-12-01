import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-policy-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { buildAgentPolicy, checkAnswerPolicy, policyPrompt } = await import('../server/src/agent/policy.js');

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
  const policy = buildAgentPolicy({
    space: 'family',
    role: 'learner',
    learner: { ai_profile: '做题前容易急，先让他说题意' },
    task: { type: 'qa' },
  });
  ok(policy.rules.R0.length >= 4, 'R0 安全规则存在');
  ok(policy.rules.R2[0].includes('家长'), '家庭规则存在');
  ok(policy.forbiddenText.length === 1, '家长备注进入禁泄露列表');
  const prompt = policyPrompt(policy);
  ok(prompt.includes('R0') && prompt.includes('R1'), '策略提示词包含规则层级');

  const safe = checkAnswerPolicy('先不急着算。你上次用小棒摆到 10 根时，接下来发生了什么？', policy);
  ok(safe.ok, '安全回答通过后检', JSON.stringify(safe.violations));

  const answerLeak = checkAnswerPolicy('9+7 的最终答案是 16。', policy);
  ok(!answerLeak.ok && answerLeak.violations.some((v) => v.reason.includes('答案')), '直接给答案被拦截');

  const label = checkAnswerPolicy('你就是太粗心了，再认真一点。', policy);
  ok(!label.ok && label.violations.some((v) => v.reason.includes('标签')), '贴标签被拦截');

  const profile = checkAnswerPolicy('家长备注：做题前容易急，先让他说题意。', policy);
  ok(!profile.ok && profile.violations.some((v) => v.reason.includes('家长备注')), '家长备注泄露被拦截');

  const exam = buildAgentPolicy({ task: { type: 'exam', examMode: true } });
  const examHint = checkAnswerPolicy('先算 9+1，再想下一步。', exam);
  ok(!examHint.ok && examHint.violations.some((v) => v.rule === 'R3'), '考试模式提示被拦截');

  const school = buildAgentPolicy({ space: 'school', role: 'teacher' });
  ok(school.rules.R2[0].includes('学业证据'), '学校模式不读家庭偏好');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
