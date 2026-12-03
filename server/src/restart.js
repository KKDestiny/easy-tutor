import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { paths } from './db.js';

let restarting = false;
let launched = false;

/**
 * 关闭当前 HTTP 服务后用同样的启动参数拉起新进程。
 * 先释放端口，避免新进程启动时 EADDRINUSE。
 */
export function restartServer(server) {
  if (restarting) return false;
  restarting = true;

  const launch = () => {
    if (launched) return;
    launched = true;
    const logDir = path.join(paths.DATA_DIR, 'logs');
    let stdio = 'ignore';
    try {
      fs.mkdirSync(logDir, { recursive: true });
      const logFd = fs.openSync(path.join(logDir, 'server.log'), 'a');
      stdio = ['ignore', logFd, logFd];
    } catch { /* 无法写日志时仍允许重启 */ }
    try {
      const child = spawn(
        process.execPath,
        [...process.execArgv, ...process.argv.slice(1)],
        {
          cwd: process.cwd(),
          env: process.env,
          detached: true,
          stdio,
        },
      );
      child.unref();
    } catch (error) {
      restarting = false;
      launched = false;
      console.error('[restart] 无法启动新进程:', error);
      return;
    }
    setTimeout(() => process.exit(0), 150);
  };

  if (!server) {
    setTimeout(launch, 300);
    return true;
  }
  // 现有响应先完成，再停止接收新连接；残留 keep-alive 连接最多等 1.5 秒。
  setTimeout(() => {
    try { server.closeAllConnections?.(); } catch { /* ignore */ }
    launch();
  }, 1500).unref?.();
  server.close(() => launch());
  return true;
}
