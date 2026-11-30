import fs from 'node:fs';
import os from 'node:os';

const observed = new Set();
const inDocker = fs.existsSync('/.dockerenv');

function normalizeHost(value) {
  let host = String(value || '').trim();
  if (!host) return '';
  // Host 头可能带端口；IPv4 / 主机名都只保留主机部分。
  host = host.replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(host) || /^[a-z0-9.-]+:\d+$/i.test(host)) {
    host = host.split(':')[0];
  }
  return host.slice(0, 120);
}

/** 记录实际访问过的主机名，Docker 里拿不到宿主局域网 IP 时作为补充。 */
export function recordHost(value) {
  const host = normalizeHost(value);
  if (!host || host === 'localhost') return;
  observed.add(host);
  while (observed.size > 24) observed.delete(observed.values().next().value);
}

export function networkAddresses() {
  const out = [];
  const seen = new Set();
  const add = (host, label, kind, iface = '') => {
    const h = normalizeHost(host);
    if (!h || seen.has(h)) return;
    seen.add(h);
    out.push({ host: h, label, kind, interface: iface });
  };

  add('127.0.0.1', '本机', 'local');

  for (const value of String(process.env.HOST_IPS || '').split(/[,;\s]+/)) {
    if (value) add(value, '配置地址', 'env');
  }

  // Docker 容器里的 eth0 不是宿主机的局域网 IP；只有没有显式配置时才作为容器地址展示。
  const skipInterfaces = inDocker && Boolean(String(process.env.HOST_IPS || '').trim());
  if (!skipInterfaces) {
    for (const [name, list] of Object.entries(os.networkInterfaces())) {
      for (const item of list || []) {
        if (item.family !== 'IPv4' || item.internal) continue;
        if (item.address.startsWith('169.254.')) continue;
        const isContainer = inDocker && /^eth|^docker|^br-|^veth/i.test(name);
        add(item.address, isContainer ? '容器网络' : '网络地址', isContainer ? 'container' : 'lan', name);
      }
    }
  }

  for (const host of observed) {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes('.')) {
      add(host, '已访问地址', 'observed');
    }
  }
  return out;
}
