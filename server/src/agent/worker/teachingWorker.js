import { applyModeDb } from '../../db.js';
import { runTeachingAgentInProcess } from '../../teaching/agent.js';

/**
 * 教学 Agent Worker：独立子进程，只接受一次 run 任务。
 * 父进程负责调度、锁、配额与超时；这里只执行并回传结果。
 */
process.on('message', async (message) => {
  if (!message || message.type !== 'run') return;
  try {
    if (message.space === 'school') applyModeDb('school');
    const { type: _type, space: _space, ...job } = message;
    const result = await runTeachingAgentInProcess(job);
    process.send({ type: 'result', ok: true, result: { ...result, workerPid: process.pid } }, () => process.exit(0));
  } catch (e) {
    process.send({
      type: 'result',
      ok: false,
      error: e?.message || 'Agent Worker 失败',
      code: e?.code || 'agent_worker_failed',
    }, () => process.exit(0));
  }
});

process.on('disconnect', () => process.exit(0));
