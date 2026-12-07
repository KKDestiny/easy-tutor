/**
 * SPDX-License-Identifier: Apache-2.0
 * Native renderers for generated visualizations.
 *
 * Adapted from HKUDS/DeepTutor (Apache-2.0):
 * https://github.com/HKUDS/DeepTutor
 * Sources: web/components/visualize/VisualizationViewer.tsx,
 *          web/components/Mermaid.tsx, web/components/Geogebra.tsx
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconExternal } from '../../icons.jsx';
import { prepareIframeHtml } from './iframeHtml.js';
import { loadGeoGebraScript, parseGeoGebraCommands, runGeoGebraCommand } from './geogebra.js';

/* ------------------------------- helpers ------------------------------- */

function cssVar(name, fallback) {
  if (typeof window === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function useThemeToken() {
  const [token, setToken] = useState(0);
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setToken((value) => value + 1));
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => observer.disconnect();
  }, []);
  return token;
}

function stripCodeFence(source) {
  const trimmed = String(source || '').trim();
  const fenced = trimmed.match(/^```(?:json|javascript|js)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function RenderError({ title, detail, source = '' }) {
  return (
    <div className="et-viz-error" role="alert">
      <b>{title}</b>
      <p>{detail}</p>
      {source ? (
        <details>
          <summary>查看原始 payload</summary>
          <pre>{source}</pre>
        </details>
      ) : null}
    </div>
  );
}

/* --------------------------------- SVG --------------------------------- */

let svgScopeSeq = 0;

function sanitizeSvg(raw) {
  const trimmed = String(raw || '').trim();
  if (typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(trimmed, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') return '';
  if (root.getElementsByTagName('parsererror').length > 0) return '';

  const strip = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'handler'];
  root.querySelectorAll(strip.join(',')).forEach((node) => node.remove());

  const walk = (el) => {
    const tag = el.nodeName.toLowerCase();
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.replace(/\s+/g, '').toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if (
        (name === 'href' || name === 'xlink:href')
        && (val.startsWith('javascript:') || (val.startsWith('data:') && !val.startsWith('data:image/')))
      ) {
        el.removeAttribute(attr.name);
      } else if (name === 'style' && val.includes('javascript:')) {
        el.removeAttribute(attr.name);
      } else if ((tag === 'set' || tag === 'animate') && name === 'attributename' && val.startsWith('on')) {
        el.remove();
        return;
      }
    }
    Array.from(el.children).forEach((child) => walk(child));
  };
  walk(root);

  const ids = new Set();
  root.querySelectorAll('[id]').forEach((el) => {
    const id = el.getAttribute('id');
    if (id) ids.add(id);
  });
  if (ids.size) {
    const prefix = `etsvg${svgScopeSeq++}-`;
    const rescope = (el) => {
      const ownId = el.getAttribute('id');
      if (ownId && ids.has(ownId)) el.setAttribute('id', prefix + ownId);
      for (const attr of Array.from(el.attributes)) {
        const lname = attr.name.toLowerCase();
        let value = attr.value.replace(
          /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
          (match, quote, id) => (ids.has(id) ? `url(${quote}#${prefix}${id}${quote})` : match),
        );
        if ((lname === 'href' || lname.endsWith(':href')) && value.charAt(0) === '#' && ids.has(value.slice(1))) {
          value = `#${prefix}${value.slice(1)}`;
        } else if (lname === 'aria-labelledby' || lname === 'aria-describedby') {
          value = value.split(/\s+/).map((token) => (ids.has(token) ? prefix + token : token)).join(' ');
        }
        if (value !== attr.value) el.setAttribute(attr.name, value);
      }
      Array.from(el.children).forEach((child) => rescope(child));
    };
    rescope(root);
  }
  return root.outerHTML;
}

function splitSvgBlocks(raw) {
  const blocks = String(raw || '').match(/<svg[\s\S]*?<\/svg>/gi);
  return blocks && blocks.length ? blocks : [String(raw || '').trim()];
}

function SvgFigure({ svg, onPrompt }) {
  const trimmed = String(svg || '').trim();
  const looksSvg = trimmed.startsWith('<svg') || trimmed.startsWith('<?xml');
  const safe = useMemo(() => (looksSvg ? sanitizeSvg(trimmed) : ''), [looksSvg, trimmed]);
  if (!looksSvg || !safe) {
    return (
      <RenderError
        title="SVG 渲染失败"
        detail={looksSvg ? 'SVG 无法安全渲染（可能不是合法 XML）。' : 'SVG 必须以 <svg 开头。'}
        source={trimmed}
      />
    );
  }
  const handleClick = (event) => {
    const node = event.target.closest?.('[data-prompt]');
    const prompt = node?.getAttribute('data-prompt')?.trim();
    if (prompt && onPrompt) onPrompt(prompt);
  };
  return (
    <div
      className="et-svg-root"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
}

export function SvgRenderer({ svg, onPrompt }) {
  const blocks = useMemo(() => splitSvgBlocks(svg), [svg]);
  if (blocks.length <= 1) return <SvgFigure svg={blocks[0] || svg} onPrompt={onPrompt} />;
  return (
    <div className="et-viz-stack">
      {blocks.map((block, index) => <SvgFigure key={index} svg={block} onPrompt={onPrompt} />)}
    </div>
  );
}

/* ------------------------------- Mermaid ------------------------------- */

let mermaidLoader = null;
let mermaidIdCounter = 0;
const MERMAID_KEYWORDS = [
  'graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'stateDiagram-v2',
  'stateDiagram', 'erDiagram', 'gantt', 'mindmap', 'pie', 'journey', 'gitGraph',
  'timeline', 'quadrantChart', 'requirementDiagram', 'sankey-beta', 'xychart-beta',
  'block-beta', 'C4Context',
];

function loadMermaid() {
  if (!mermaidLoader) mermaidLoader = import('mermaid').then((module) => module.default);
  return mermaidLoader;
}

function mermaidScaleVariables() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const fills = dark
    ? ['#0c447c', '#085041', '#712b13', '#3c3489', '#27500a', '#633806', '#791f1f', '#72243e', '#444441', '#1e3a5f', '#312e81', '#3f3f46']
    : ['#e6f1fb', '#e1f5ee', '#faece7', '#eeedfe', '#eaf3de', '#faeeda', '#fcebeb', '#fbeaf0', '#f1efe8', '#dbeafe', '#ede9fe', '#f4f4f5'];
  const labels = dark
    ? ['#b5d4f4', '#9fe1cb', '#f5c4b3', '#cecbf6', '#c0dd97', '#fac775', '#f7c1c1', '#f4c0d1', '#d3d1c7', '#bfdbfe', '#c7d2fe', '#e4e4e7']
    : ['#0c447c', '#085041', '#712b13', '#3c3489', '#27500a', '#633806', '#791f1f', '#72243e', '#2c2c2a', '#1e40af', '#3730a3', '#3f3f46'];
  const scale = {};
  fills.forEach((fill, index) => {
    scale[`cScale${index}`] = fill;
    scale[`cScaleLabel${index}`] = labels[index];
  });
  return scale;
}

function applyMermaidTheme(mermaid) {
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base',
    securityLevel: 'strict',
    fontFamily: cssVar('--sans', 'ui-sans-serif, system-ui, sans-serif'),
    flowchart: { useMaxWidth: true, htmlLabels: false, curve: 'basis' },
    themeVariables: {
      primaryColor: cssVar('--card', '#ffffff'),
      primaryTextColor: cssVar('--ink', '#18222d'),
      primaryBorderColor: cssVar('--rule', '#dce3e9'),
      lineColor: cssVar('--ink3', '#66727e'),
      secondaryColor: cssVar('--paper-2', '#f3f5f7'),
      tertiaryColor: cssVar('--paper', '#f3f5f7'),
      textColor: cssVar('--ink', '#18222d'),
      mainBkg: cssVar('--card', '#ffffff'),
      clusterBkg: cssVar('--paper-2', '#f3f5f7'),
      clusterBorder: cssVar('--rule', '#dce3e9'),
      edgeLabelBackground: cssVar('--card', '#ffffff'),
      ...mermaidScaleVariables(),
    },
  });
}

function cleanupMermaidOrphans(id) {
  try {
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
  } catch {
    /* ignore */
  }
}

export function MermaidRenderer({ chart }) {
  const themeToken = useThemeToken();
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    // React StrictMode mounts effects twice in development. Mermaid.render()
    // keeps temporary DOM nodes keyed by this id, so a stable id makes the two
    // concurrent renders fight over the same node ("firstChild of null").
    const id = `etmermaid-${++mermaidIdCounter}`;
    async function render() {
      const source = String(chart || '').trim();
      if (!source) return;
      cleanupMermaidOrphans(id);
      try {
        const mermaid = await loadMermaid();
        applyMermaidTheme(mermaid);
        const { svg: rendered } = await mermaid.render(id, source);
        if (!cancelled) { setSvg(rendered); setError(''); }
      } catch (e) {
        if (!cancelled) setError(e?.message || 'Mermaid 渲染失败');
      } finally {
        cleanupMermaidOrphans(id);
      }
    }
    render();
    return () => { cancelled = true; };
  }, [chart, themeToken]);

  if (error) {
    return <RenderError title="图表渲染失败" detail={error} source={chart} />;
  }
  if (!svg) {
    return <div className="et-viz-loading">正在渲染图表…</div>;
  }
  return <div className="et-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/* ------------------------------- Chart.js ------------------------------ */

function parseChartConfig(source) {
  const raw = stripCodeFence(source);
  try {
    return JSON.parse(raw);
  } catch {
    const jsonish = raw
      .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
      .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_match, value) => JSON.stringify(value.replace(/\\'/g, "'")))
      .replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(jsonish);
  }
}

export function ChartJsRenderer({ config }) {
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const [error, setError] = useState('');
  const themeToken = useThemeToken();

  useEffect(() => {
    let cancelled = false;
    async function render() {
      if (!canvasRef.current) return;
      try {
        const module = await import('chart.js/auto');
        const Chart = module.default;
        if (chartRef.current) {
          chartRef.current.destroy();
          chartRef.current = null;
        }
        Chart.defaults.color = cssVar('--ink2', '#5f6c79');
        Chart.defaults.borderColor = cssVar('--rule', '#dce3e9');
        Chart.defaults.font.family = cssVar('--sans', 'ui-sans-serif, system-ui, sans-serif');
        const parsed = parseChartConfig(config);
        // The card owns the chart box height; fill it instead of letting the
        // canvas fall back to its 300×150 intrinsic size.
        parsed.options = { ...(parsed.options || {}), responsive: true, maintainAspectRatio: false };
        if (cancelled) return;
        chartRef.current = new Chart(canvasRef.current, parsed);
        setError('');
      } catch (e) {
        if (!cancelled) setError(e?.message || '图表渲染失败');
      }
    }
    render();
    return () => {
      cancelled = true;
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [config, themeToken]);

  if (error) return <RenderError title="图表渲染失败" detail={error} source={config} />;
  return (
    <div className="et-chart-wrap">
      <canvas ref={canvasRef} />
    </div>
  );
}

/* --------------------------------- HTML -------------------------------- */

export function HtmlRenderer({ html, onPrompt }) {
  const iframeRef = useRef(null);
  const themeToken = useThemeToken();
  const [height, setHeight] = useState(560);
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const prepared = useMemo(
    () => prepareIframeHtml(html, dark ? 'dark' : 'light'),
    [html, dark, themeToken],
  );

  useEffect(() => {
    iframeRef.current?.setAttribute('srcdoc', prepared);
  }, [prepared]);

  useEffect(() => {
    const handleMessage = (event) => {
      const iframe = iframeRef.current;
      if (!iframe || event.source !== iframe.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'et:visualize-prompt' && data.text && onPrompt) {
        onPrompt(String(data.text));
      } else if (data.type === 'et:visualize-height' && Number.isFinite(Number(data.height))) {
        setHeight(Math.min(2400, Math.max(240, Math.ceil(Number(data.height)) + 8)));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onPrompt]);

  const openInNewTab = useCallback(() => {
    try {
      const contentUrl = URL.createObjectURL(new Blob([prepared], { type: 'text/html' }));
      const wrapper = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>可视化</title><style>html,body,iframe{height:100%;width:100%;margin:0;border:0;}</style></head><body><iframe sandbox="allow-scripts" src="${contentUrl}"></iframe></body></html>`;
      const url = URL.createObjectURL(new Blob([wrapper], { type: 'text/html' }));
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => { URL.revokeObjectURL(url); URL.revokeObjectURL(contentUrl); }, 60000);
    } catch {
      /* ignore */
    }
  }, [prepared]);

  return (
    <div className="et-html-wrap">
      <button type="button" className="et-viz-float-btn" onClick={openInNewTab}>
        <IconExternal size={11} /> 新标签页打开
      </button>
      <iframe
        ref={iframeRef}
        title="交互 HTML 可视化"
        sandbox="allow-scripts"
        className="et-html-frame"
        style={{ minHeight: 320, height }}
      />
    </div>
  );
}

/* ------------------------------- GeoGebra ------------------------------ */

function geogebraPayload(result) {
  const raw = result?.payload?.data;
  if (raw && typeof raw === 'object' && Array.isArray(raw.commands)) {
    return {
      appName: raw.app_name || 'geometry',
      commands: raw.commands.map(String).filter(Boolean),
      view: raw.view || null,
    };
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.commands)) {
        return {
          appName: parsed.app_name || 'geometry',
          commands: parsed.commands.map(String).filter(Boolean),
          view: parsed.view || null,
        };
      }
    } catch {
      /* fall through to the text script */
    }
  }
  return {
    appName: 'geometry',
    commands: parseGeoGebraCommands(result?.code?.content || ''),
    view: null,
  };
}

export function GeogebraRenderer({ result, title }) {
  const containerRef = useRef(null);
  const containerIdRef = useRef(`etggb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [commandErrors, setCommandErrors] = useState([]);
  const payload = useMemo(() => geogebraPayload(result), [result]);

  useEffect(() => {
    let cancelled = false;
    const containerAtMount = containerRef.current;
    async function mount() {
      try {
        await loadGeoGebraScript();
        if (cancelled || !window.GGBApplet) throw new Error('GeoGebra 脚本没有加载出 GGBApplet');
        const container = containerRef.current;
        if (!container) return;
        container.id = containerIdRef.current;
        container.innerHTML = '';
        const width = Math.max(320, Math.min(900, container.parentElement?.clientWidth || 760));
        const height = 480;
        const applet = new window.GGBApplet({
          appName: payload.appName,
          perspective: payload.appName === '3d' ? '3D' : 'G',
          width,
          height,
          preventFocus: true,
          showToolBar: false,
          showAlgebraInput: false,
          showMenuBar: false,
          showResetIcon: true,
          showErrorDialogs: false,
          enableLabelDrags: false,
          enableShiftDragZoom: true,
          useBrowserForJS: false,
          appletOnLoad: (api) => {
            if (cancelled) return;
            if (api.setPerspective) {
              try { api.setPerspective(payload.appName === '3d' ? '3D' : 'G'); } catch { /* ignore */ }
            }
            if (payload.view && api.setCoordSystem) {
              api.setCoordSystem(payload.view.x_min, payload.view.x_max, payload.view.y_min, payload.view.y_max);
            }
            const failures = [];
            for (const command of payload.commands) {
              try {
                if (!runGeoGebraCommand(api, command)) failures.push(command);
              } catch {
                failures.push(command);
              }
            }
            setLoading(false);
            if (failures.length) setCommandErrors(failures);
          },
        }, true);
        applet.inject(containerIdRef.current);
      } catch (e) {
        if (!cancelled) {
          setError(e?.message || 'GeoGebra 加载失败');
          setLoading(false);
        }
      }
    }
    mount();
    return () => {
      cancelled = true;
      if (containerAtMount) containerAtMount.innerHTML = '';
    };
  }, [payload]);

  if (error) return <RenderError title="GeoGebra 加载失败" detail={error} source={result?.code?.content} />;
  return (
    <div className="et-ggb-wrap">
      {title ? <div className="et-ggb-title">{title}</div> : null}
      {commandErrors.length ? (
        <div className="et-ggb-warnings" role="alert">
          <b>GeoGebra 拒绝了 {commandErrors.length} 条命令：</b>
          <ul>{commandErrors.map((command) => <li key={command}>{command}</li>)}</ul>
        </div>
      ) : null}
      <div className="et-ggb-stage" style={{ minHeight: 480 }}>
        {loading ? <div className="et-viz-loading">正在加载 GeoGebra…</div> : null}
        <div ref={containerRef} className="et-ggb-container" />
      </div>
    </div>
  );
}

/* ------------------------------- dispatch ------------------------------ */

export function CanvasVisualization({ result, onPrompt }) {
  const renderer = result?.renderer?.nativeRenderer || result?.renderType || '';
  const content = result?.code?.content || '';
  if (renderer === 'svg') return <SvgRenderer svg={content} onPrompt={onPrompt} />;
  if (renderer === 'mermaid') return <MermaidRenderer chart={content} />;
  if (renderer === 'chartjs') return <ChartJsRenderer config={content} />;
  if (renderer === 'html') return <HtmlRenderer html={content} onPrompt={onPrompt} />;
  if (renderer === 'geogebra') return <GeogebraRenderer result={result} title={result?.presentation?.title} />;
  return <RenderError title="没有可用的渲染器" detail={`未注册 ${renderer || result?.renderType} 的渲染器。`} source={content} />;
}
