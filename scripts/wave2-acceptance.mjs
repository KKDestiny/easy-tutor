import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const scripts = [
  'no-native-select.mjs',
  'learning-engine-smoke.mjs',
  'ai-teacher-assignments-smoke.mjs',
  'learner-ai-teacher-api-smoke.mjs',
  'quiz-smoke.mjs',
  'memory-smoke.mjs',
  'kb-cards-smoke.mjs',
  'kb-hybrid-smoke.mjs',
  'kb-quality-smoke.mjs',
  'prep-personal-smoke.mjs',
  'semester-plan-smoke.mjs',
  'semester-plan-api-smoke.mjs',
  'preschool-smoke.mjs',
  'exam-analysis-smoke.mjs',
  'reading-chat-smoke.mjs',
  'book-cards-smoke.mjs',
  'visuals-smoke.mjs',
  'teaching-agent-smoke.mjs',
];

let failed = 0;
for (const script of scripts) {
  process.stdout.write(`\n===== ${script} =====\n`);
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      ['--experimental-sqlite', path.join(root, 'scripts', script)],
      { cwd: root, timeout: 300000, maxBuffer: 8 * 1024 * 1024 },
    );
    const output = `${stdout}\n${stderr}`.trim();
    const summary = output.split('\n').filter((line) => line.startsWith('通过 ') || line.includes('失败')).slice(-2);
    process.stdout.write(`${summary.join('\n') || output.slice(-400)}\n`);
    if (/失败 [1-9]/.test(output)) failed += 1;
  } catch (e) {
    failed += 1;
    process.stdout.write(`失败: ${e.message}\n`);
    if (e.stdout) process.stdout.write(String(e.stdout).slice(-800));
    if (e.stderr) process.stdout.write(String(e.stderr).slice(-800));
  }
}

console.log(`\n${failed ? `Wave 2 验收失败：${failed} 个脚本` : 'Wave 2 当前批次验收全部通过'}`);
process.exit(failed ? 1 : 0);
