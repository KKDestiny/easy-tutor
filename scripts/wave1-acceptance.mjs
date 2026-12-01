import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');
const scripts = [
  'agent-runs-smoke.mjs',
  'agent-model-smoke.mjs',
  'agent-supervisor-smoke.mjs',
  'app-agent-smoke.mjs',
  'app-agent-acceptance.mjs',
  'kb-smoke.mjs',
  'prep-kb-smoke.mjs',
  'teaching-agent-smoke.mjs',
  'teaching-agent-acceptance.mjs',
  'memory-smoke.mjs',
  'policy-smoke.mjs',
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

console.log(`\n${failed ? `Wave 1 验收失败：${failed} 个脚本` : 'Wave 1 验收全部通过'}`);
process.exit(failed ? 1 : 0);
