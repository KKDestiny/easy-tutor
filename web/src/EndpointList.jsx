import React, { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { useToast } from './components.jsx';
import { IconCopy } from './icons.jsx';

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const el = document.createElement('textarea');
      el.value = text;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(el);
      return ok;
    } catch { return false; }
  }
}

/** 把后端发现的 IPv4 / 主机名组合成当前页面协议与端口下的完整地址。 */
export function useEndpoints(suffix) {
  const [addresses, setAddresses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.networkAddresses()
      .then((out) => { if (alive) setAddresses(out.addresses || []); })
      .catch(() => { if (alive) setAddresses([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tick]);

  const rows = useMemo(() => {
    const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
    const port = window.location.port ? `:${window.location.port}` : '';
    const currentHost = window.location.hostname;
    const out = [];
    const seen = new Set();
    const add = (host, label, kind, iface = '') => {
      if (!host || seen.has(host)) return;
      seen.add(host);
      out.push({
        host,
        label: host === currentHost && host !== '127.0.0.1' && host !== 'localhost' ? '当前访问' : label,
        kind,
        iface,
        url: `${protocol}//${host}${port}${suffix}`,
      });
    };

    for (const item of addresses) add(item.host, item.label, item.kind, item.interface);
    if (currentHost && currentHost !== 'localhost' && !seen.has(currentHost)) {
      add(currentHost, '当前访问', 'current');
    }
    if (!out.length) {
      out.push({
        host: window.location.hostname,
        label: '当前访问',
        kind: 'current',
        iface: '',
        url: `${window.location.origin}${suffix}`,
      });
    }
    return out;
  }, [addresses, suffix]);

  const preferred = rows.find((r) => r.kind === 'env')
    || rows.find((r) => r.kind === 'lan')
    || rows.find((r) => r.kind === 'observed' && r.host !== '127.0.0.1')
    || rows.find((r) => r.kind === 'current' && r.host !== 'localhost')
    || rows[0];

  return { rows, preferred: preferred?.url || '', loading, reload: () => setTick((x) => x + 1) };
}

export default function EndpointList({ label, rows, loading = false }) {
  const toast = useToast();

  async function copy(url) {
    const ok = await copyText(url);
    toast(ok ? '地址已复制' : '复制失败，请手动选择');
  }

  return (
    <div className="endpoint-list">
      <div className="endpoint-list-head">
        <span>{label}</span>
        <span className="muted">{loading ? '正在发现地址…' : `${rows.length} 个地址`}</span>
      </div>
      {(rows || []).map((row) => (
        <div className="endpoint-row" key={row.url}>
          <span className={`endpoint-tag kind-${row.kind}`} title={row.iface || row.label}>{row.label}</span>
          <code>{row.url}</code>
          <button type="button" className="btn ghost mini" onClick={() => copy(row.url)}>
            <IconCopy size={12} />复制
          </button>
        </div>
      ))}
    </div>
  );
}
