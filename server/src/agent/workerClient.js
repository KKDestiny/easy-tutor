import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths } from '../db.js';

const WORKER_PATH = fileURLToPath(new URL('./worker/teachingWorker.js', import.meta.url));

/** 在独立子进程中跑一次教学 Agent；父进程只负责收发结果。 */
export function runTeachingAgentIsolated(job = {}, { timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const execArgv = process.execArgv.includes('--experimental-sqlite')
      ? process.execArgv
      : [...process.execArgv, '--experimental-sqlite'];
    const child = fork(WORKER_PATH, [], {
      execArgv,
      env: {
        ...process.env,
        DATA_DIR: paths.DATA_DIR,
        DB_PATH: paths.DB_PATH,
        SCHOOL_DB_PATH: process.env.SCHOOL_DB_PATH || path.join(paths.DATA_DIR, 'school.db'),
        AGENT_SPACE: job.space || 'family',
        AGENT_WORKER_CHILD: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    let settled = false;
    let stderr = '';
    child.stdout?.on('data', () => {});
    child.stderr?.on('data', (chunk) => { stderr += String(chunk || ''); });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(Object.assign(new Error('Agent Worker 超时'), { code: 'agent_worker_timeout' }));
    }, Math.max(1000, Number(timeoutMs) || 180000));

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      if (err) reject(err);
      else resolve(result);
    };

    child.on('message', (message) => {
      if (!message || message.type !== 'result') return;
      if (message.ok) finish(null, message.result);
      else {
        const err = Object.assign(new Error(message.error || 'Agent Worker 失败'), {
          code: message.code || 'agent_worker_failed',
        });
        if (stderr) err.workerLog = stderr.slice(-2000);
        finish(err);
      }
    });
    child.on('error', (err) => {
      finish(Object.assign(new Error(`Agent Worker 启动失败: ${err.message}`), { code: 'agent_worker_failed' }));
    });
    child.on('exit', (code, signal) => {
      if (!settled) {
        const err = Object.assign(
          new Error(`Agent Worker 退出 code=${code} signal=${signal || ''}${stderr ? `\n${stderr.slice(-800)}` : ''}`),
          { code: 'agent_worker_failed' },
        );
        finish(err);
      }
    });

    try {
      child.send({ type: 'run', ...job });
    } catch (e) {
      finish(Object.assign(new Error(`Agent Worker 发送任务失败: ${e.message}`), { code: 'agent_worker_failed' }));
    }
  });
}
