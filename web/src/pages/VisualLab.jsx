import React, { useState } from 'react';
import { api } from '../api.js';
import { PageHead, useToast } from '../components.jsx';
import { IconTarget } from '../icons.jsx';

const EXAMPLES = [
  '把 3/4 画成分数条',
  '在数轴上从 0 跳到 7',
  '长 5 宽 3 的长方形面积',
  '钟表上 3 点 30 分',
  '用天平理解方程 x+3=7',
  '在坐标里标出 (2,3)',
];

function FractionVisual({ params }) {
  const total = Math.max(2, Number(params.denominator) || 4);
  const filled = Math.max(0, Math.min(total, Number(params.numerator) || 0));
  const x = 40;
  const y = 40;
  const width = 420;
  const height = 64;
  const cell = width / total;
  return (
    <svg viewBox="0 0 500 140" role="img" aria-label={`${filled}/${total} 分数条`} style={{ width: '100%', maxWidth: 560 }}>
      <rect x={x} y={y} width={width} height={height} fill="#fff" stroke="#94a3b8" />
      {Array.from({ length: total }, (_, i) => (
        <g key={i}>
          {i < filled ? <rect x={x + i * cell} y={y} width={cell} height={height} fill="#f5b544" opacity="0.85" /> : null}
          <line x1={x + i * cell} y1={y} x2={x + i * cell} y2={y + height} stroke="#94a3b8" />
        </g>
      ))}
      <line x1={x + width} y1={y} x2={x + width} y2={y + height} stroke="#94a3b8" />
      <text x={x + width / 2} y={y + height + 26} textAnchor="middle" fontSize="15" fill="#334155">
        涂色 {filled} 份 / 平均分成 {total} 份 = {filled}/{total}
      </text>
    </svg>
  );
}

function NumberLineVisual({ params }) {
  const min = Number(params.min) || 0;
  const max = Number(params.max) || 10;
  const step = Math.max(1, Number(params.step) || 1);
  const mark = Number(params.mark ?? min);
  const x0 = 45;
  const x1 = 455;
  const y = 80;
  const span = max - min || 1;
  const pos = (value) => x0 + ((value - min) / span) * (x1 - x0);
  const ticks = [];
  for (let value = min; value <= max; value += step) ticks.push(value);
  if (ticks[ticks.length - 1] !== max) ticks.push(max);
  return (
    <svg viewBox="0 0 500 150" role="img" aria-label="数轴" style={{ width: '100%', maxWidth: 560 }}>
      <line x1={x0} y1={y} x2={x1} y2={y} stroke="#334155" strokeWidth="2" />
      <polygon points={`${x1},${y} ${x1 - 10},${y - 5} ${x1 - 10},${y + 5}`} fill="#334155" />
      {ticks.map((value) => (
        <g key={value}>
          <line x1={pos(value)} y1={y - 5} x2={pos(value)} y2={y + 5} stroke="#334155" />
          <text x={pos(value)} y={y + 22} textAnchor="middle" fontSize="12" fill="#64748b">{value}</text>
        </g>
      ))}
      <circle cx={pos(mark)} cy={y} r="7" fill="#e85d4a" />
      <text x={pos(mark)} y={y - 18} textAnchor="middle" fontSize="14" fill="#e85d4a" fontWeight="700">{mark}</text>
    </svg>
  );
}

function RectangleVisual({ params }) {
  const width = Math.max(1, Number(params.width) || 5);
  const height = Math.max(1, Number(params.height) || 3);
  const cell = Math.min(52, 320 / Math.max(width, height));
  const x = 60;
  const y = 30;
  const area = width * height;
  const perimeter = 2 * (width + height);
  return (
    <svg viewBox="0 0 500 210" role="img" aria-label="长方形面积" style={{ width: '100%', maxWidth: 560 }}>
      <rect x={x} y={y} width={width * cell} height={height * cell} fill="#e8f1ff" stroke="#2b5ca8" strokeWidth="2" />
      {Array.from({ length: width + 1 }, (_, i) => (
        <line key={`v${i}`} x1={x + i * cell} y1={y} x2={x + i * cell} y2={y + height * cell} stroke="#9db8dc" />
      ))}
      {Array.from({ length: height + 1 }, (_, i) => (
        <line key={`h${i}`} x1={x} y1={y + i * cell} x2={x + width * cell} y2={y + i * cell} stroke="#9db8dc" />
      ))}
      <text x={x + (width * cell) / 2} y={y - 10} textAnchor="middle" fontSize="13" fill="#334155">长 {width} {params.unit || '格'}</text>
      <text x={x - 10} y={y + (height * cell) / 2} textAnchor="middle" fontSize="13" fill="#334155" transform={`rotate(-90 ${x - 10} ${y + (height * cell) / 2})`}>宽 {height}</text>
      <text x={x + width * cell + 12} y={y + 24} fontSize="14" fill="#2b5ca8">
        {params.mode === 'perimeter' ? `周长 = (${width}+${height})×2 = ${perimeter}` : `面积 = ${width}×${height} = ${area} 个小方格`}
      </text>
    </svg>
  );
}

function ClockVisual({ params }) {
  const hour = Number(params.hour) % 12;
  const minute = Number(params.minute) || 0;
  const cx = 210;
  const cy = 120;
  const r = 88;
  const hourAngle = ((hour + minute / 60) * 30 - 90) * (Math.PI / 180);
  const minuteAngle = (minute * 6 - 90) * (Math.PI / 180);
  const hand = (angle, length) => ({ x: cx + Math.cos(angle) * length, y: cy + Math.sin(angle) * length });
  const hourEnd = hand(hourAngle, 46);
  const minuteEnd = hand(minuteAngle, 68);
  return (
    <svg viewBox="0 0 500 250" role="img" aria-label={`${hour} 点 ${minute} 分`} style={{ width: '100%', maxWidth: 560 }}>
      <circle cx={cx} cy={cy} r={r} fill="#fff" stroke="#334155" strokeWidth="3" />
      {Array.from({ length: 12 }, (_, i) => {
        const angle = (i * 30 - 90) * (Math.PI / 180);
        const outer = { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
        const inner = { x: cx + Math.cos(angle) * (r - 8), y: cy + Math.sin(angle) * (r - 8) };
        return <line key={i} x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke="#334155" strokeWidth={i % 3 === 0 ? 3 : 1.5} />;
      })}
      <line x1={cx} y1={cy} x2={hourEnd.x} y2={hourEnd.y} stroke="#2b5ca8" strokeWidth="6" strokeLinecap="round" />
      <line x1={cx} y1={cy} x2={minuteEnd.x} y2={minuteEnd.y} stroke="#e85d4a" strokeWidth="3" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="5" fill="#334155" />
      <text x={cx + r + 18} y={cy - 10} fontSize="15" fill="#334155">{hour === 0 ? 12 : hour} 时 {minute} 分</text>
      <text x={cx + r + 18} y={cy + 14} fontSize="12" fill="#64748b">时针（蓝）· 分针（红）</text>
    </svg>
  );
}

function BalanceVisual({ params }) {
  const equation = String(params.equation || 'x+3=7');
  return (
    <svg viewBox="0 0 500 200" role="img" aria-label="天平与等式" style={{ width: '100%', maxWidth: 560 }}>
      <line x1="250" y1="60" x2="250" y2="150" stroke="#334155" strokeWidth="4" />
      <line x1="160" y1="150" x2="340" y2="150" stroke="#334155" strokeWidth="4" />
      <line x1="100" y1="60" x2="400" y2="60" stroke="#2b5ca8" strokeWidth="5" />
      <line x1="100" y1="60" x2="100" y2="100" stroke="#64748b" strokeWidth="2" />
      <line x1="400" y1="60" x2="400" y2="100" stroke="#64748b" strokeWidth="2" />
      <path d="M60 100 Q100 130 140 100" fill="none" stroke="#64748b" strokeWidth="3" />
      <path d="M360 100 Q400 130 440 100" fill="none" stroke="#64748b" strokeWidth="3" />
      <text x="100" y="96" textAnchor="middle" fontSize="14" fill="#334155">x + 3</text>
      <text x="400" y="96" textAnchor="middle" fontSize="14" fill="#334155">7</text>
      <text x="250" y="185" textAnchor="middle" fontSize="16" fill="#2b5ca8" fontWeight="700">{equation}</text>
      <text x="250" y="30" textAnchor="middle" fontSize="12" fill="#64748b">两边同时减去 3，天平仍然平衡</text>
    </svg>
  );
}

function CoordinatesVisual({ params }) {
  const range = Math.max(3, Number(params.range) || 6);
  const x0 = 40;
  const y0 = 170;
  const size = 300;
  const scale = size / (range * 2);
  const toX = (x) => x0 + (x + range) * scale;
  const toY = (y) => y0 - (y + range) * scale;
  return (
    <svg viewBox="0 0 420 220" role="img" aria-label="坐标点" style={{ width: '100%', maxWidth: 500 }}>
      <line x1={x0} y1={y0} x2={x0 + size} y2={y0} stroke="#334155" />
      <line x1={x0 + size / 2} y1={y0 + size / 2} x2={x0 + size / 2} y2={y0 - size / 2} stroke="#334155" />
      {Array.from({ length: range * 2 + 1 }, (_, i) => i - range).map((value) => (
        <g key={value}>
          <line x1={toX(value)} y1={y0 - 3} x2={toX(value)} y2={y0 + 3} stroke="#64748b" />
          <line x1={x0 + size / 2 - 3} y1={toY(value)} x2={x0 + size / 2 + 3} y2={toY(value)} stroke="#64748b" />
          {value !== 0 && value % 2 === 0 ? <text x={toX(value)} y={y0 + 16} textAnchor="middle" fontSize="10" fill="#64748b">{value}</text> : null}
        </g>
      ))}
      {(params.points || []).map((point, index) => (
        <g key={`${point.x}-${point.y}-${index}`}>
          <circle cx={toX(point.x)} cy={toY(point.y)} r="5" fill="#e85d4a" />
          <text x={toX(point.x) + 8} y={toY(point.y) - 8} fontSize="12" fill="#e85d4a">({point.x},{point.y})</text>
        </g>
      ))}
    </svg>
  );
}

export function MathVisual({ spec }) {
  if (!spec || spec.type === 'none') return null;
  const params = spec.params || {};
  return (
    <div style={{ padding: 12, border: '1px solid var(--rule)', borderRadius: 10, background: 'var(--card)' }}>
      {spec.type === 'fraction' ? <FractionVisual params={params} /> : null}
      {spec.type === 'numberline' ? <NumberLineVisual params={params} /> : null}
      {spec.type === 'rectangle' ? <RectangleVisual params={params} /> : null}
      {spec.type === 'clock' ? <ClockVisual params={params} /> : null}
      {spec.type === 'balance' ? <BalanceVisual params={params} /> : null}
      {spec.type === 'coordinates' ? <CoordinatesVisual params={params} /> : null}
      <p className="muted" style={{ fontSize: '.78rem', lineHeight: 1.7, margin: '8px 0 0' }}>{spec.explanation}</p>
    </div>
  );
}

export default function VisualLab() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [spec, setSpec] = useState(null);
  const [busy, setBusy] = useState(false);

  async function plan(value = text) {
    const q = String(value || '').trim();
    if (!q) return;
    setText(q);
    setBusy(true);
    try {
      setSpec(await api.visualPlan({ text: q }));
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead icon={IconTarget} title="可视化实验室" desc="把数轴、分数、面积、钟面、等式和坐标直接画出来；先保证看得懂，再考虑生成式绘图。" />
      <div className="card">
        <div className="teacher-toolbar" style={{ marginBottom: 10 }}>
          <input
            className="i"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="例如：把 3/4 画成分数条"
            style={{ flex: 1, minWidth: 240 }}
            onKeyDown={(e) => { if (e.key === 'Enter') plan(); }}
          />
          <button className="btn pri mini" onClick={() => plan()} disabled={busy || !text.trim()}>{busy ? '生成中…' : '生成可视化'}</button>
        </div>
        <div className="chips" style={{ marginBottom: 12 }}>
          {EXAMPLES.map((example) => (
            <button key={example} onClick={() => plan(example)}>{example}</button>
          ))}
        </div>
        {spec ? (
          <>
            <div className="row" style={{ marginBottom: 8 }}>
              <span className="pill pen">{spec.title}</span>
              <span className="muted">{spec.type === 'none' ? '换一种说法试试' : '可直接投屏讲解'}</span>
            </div>
            {spec.type === 'none' ? <p className="muted">{spec.explanation}</p> : <MathVisual spec={spec} />}
          </>
        ) : <p className="muted">输入一个数学问题，或点上面的例子。可视化结果不调用模型，规则确定、可回放。</p>}
      </div>
    </>
  );
}
