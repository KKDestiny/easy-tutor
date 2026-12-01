import { spawn } from 'node:child_process';
import { agentModelStatus } from './model.js';

/**
 * Agent 运行时监督器。
 *
 * Wave 1 的 PI 跑在 Node 进程内，不需要 spawn；这里仍保留统一的 register/health/restart 接口，
 * 后续接 DeepTutor Python worker 或把 PI 拆成 worker 时，路由与观测不需要改。
 */
class AgentSupervisor {
  constructor() {
    this.workers = new Map();
    this.shuttingDown = false;
  }

  register(name, descriptor = {}) {
    const key = String(name || '').trim();
    if (!key) throw new Error('agent_runtime_name_required');
    this.workers.set(key, {
      name: key,
      kind: descriptor.kind || 'in-process',
      status: descriptor.status || 'available',
      startedAt: descriptor.startedAt || '',
      restartCount: Number(descriptor.restartCount) || 0,
      lastError: descriptor.lastError || '',
      start: descriptor.start || null,
      stop: descriptor.stop || null,
      health: descriptor.health || null,
      meta: descriptor.meta || {},
    });
    return this.workers.get(key);
  }

  get(name) {
    return this.workers.get(String(name || '')) || null;
  }

  list() {
    return [...this.workers.values()];
  }

  async start(name) {
    const worker = this.get(name);
    if (!worker) return null;
    if (worker.kind === 'in-process') {
      if (worker.status !== 'failed') worker.status = 'available';
      return worker;
    }
    if (worker.start) {
      try {
        await worker.start();
        worker.status = 'available';
        worker.startedAt = new Date().toISOString();
        worker.lastError = '';
      } catch (e) {
        worker.status = 'failed';
        worker.lastError = e?.message || String(e);
        throw e;
      }
    }
    return worker;
  }

  async stop(name) {
    const worker = this.get(name);
    if (!worker) return false;
    if (worker.stop) {
      try { await worker.stop(); } catch (e) { worker.lastError = e?.message || String(e); }
    }
    worker.status = 'stopped';
    return true;
  }

  async restart(name) {
    const worker = this.get(name);
    if (!worker) return null;
    worker.restartCount += 1;
    await this.stop(name);
    return this.start(name);
  }

  async health(name) {
    const worker = this.get(name);
    if (!worker) return null;
    let detail = null;
    if (worker.health) {
      try {
        detail = await worker.health();
        if (detail && detail.ok === false && worker.status === 'available') worker.status = 'degraded';
        if (detail && detail.ok === true && worker.status === 'degraded') worker.status = 'available';
      } catch (e) {
        worker.status = 'degraded';
        worker.lastError = e?.message || String(e);
        detail = { ok: false, error: worker.lastError };
      }
    }
    return {
      name: worker.name,
      kind: worker.kind,
      status: worker.status,
      startedAt: worker.startedAt,
      restartCount: worker.restartCount,
      lastError: worker.lastError,
      detail,
      meta: worker.meta,
    };
  }

  async status() {
    const runtimes = [];
    for (const worker of this.workers.values()) {
      runtimes.push(await this.health(worker.name));
    }
    const model = agentModelStatus();
    return {
      ok: runtimes.every((r) => r.status !== 'failed'),
      model,
      runtimes,
    };
  }

  async shutdown() {
    this.shuttingDown = true;
    for (const worker of this.workers.values()) {
      if (worker.stop) {
        try { await worker.stop(); } catch { /* ignore */ }
      }
      worker.status = 'stopped';
    }
  }
}

export const supervisor = new AgentSupervisor();

/**
 * 把一个长期运行的子进程注册成 worker。约定：
 * - start() 启动进程；
 * - stop() 先 SIGTERM，超时再 SIGKILL；
 * - health() 默认只看进程是否存活，后续可替换成 ping/NDJSON 握手；
 * - stdout/stderr 交给调用方 onLog，不默认写日志，避免泄露孩子数据。
 */
export function childWorker({
  command,
  args = [],
  cwd = '',
  env = {},
  onLog = null,
  health = null,
} = {}) {
  let child = null;
  let stopping = false;
  const log = (stream, chunk) => {
    if (onLog) onLog(stream, String(chunk || ''));
  };
  const worker = {
    kind: 'child',
    status: 'stopped',
    start: async () => {
      if (child) return;
      stopping = false;
      child = spawn(command, args, {
        cwd: cwd || undefined,
        env: { ...process.env, ...env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stdout?.on('data', (chunk) => log('stdout', chunk));
      child.stderr?.on('data', (chunk) => log('stderr', chunk));
      child.on('exit', (code, signal) => {
        child = null;
        if (!stopping) {
          worker.status = 'failed';
          worker.lastError = `worker exited code=${code} signal=${signal || ''}`;
        }
      });
      worker.status = 'available';
    },
    stop: async () => {
      stopping = true;
      if (!child) return;
      const proc = child;
      child = null;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try { proc.kill('SIGKILL'); } catch { /* ignore */ }
          resolve();
        }, 2500);
        proc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { proc.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
      });
      worker.status = 'stopped';
    },
    health: health || (async () => ({
      ok: Boolean(child) && !child.killed,
      pid: child?.pid || null,
    })),
  };
  return worker;
}

function registerBuiltins() {
  supervisor.register('native', {
    kind: 'in-process',
    health: async () => {
      const model = agentModelStatus();
      return { ok: model.configured, configured: model.configured, model: model.model };
    },
  });
  supervisor.register('pi', {
    kind: 'in-process',
    health: async () => {
      const model = agentModelStatus();
      return { ok: true, installed: true, configured: model.configured, model: model.model };
    },
    meta: { purpose: 'coding/content agent' },
  });
  supervisor.register('deeptutor', {
    kind: 'external',
    status: 'not_configured',
    health: async () => ({ ok: false, configured: false, reason: 'not_installed' }),
    meta: { purpose: 'teaching agent (later)' },
  });
}

registerBuiltins();
