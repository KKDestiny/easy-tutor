/**
 * SPDX-License-Identifier: Apache-2.0
 * Viewer shell for generated visualizations.
 *
 * Adapted from HKUDS/DeepTutor (Apache-2.0):
 * https://github.com/HKUDS/DeepTutor
 * Source: web/components/visualize/VisualizationViewer.tsx
 */

import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconCheck, IconClose, IconCode, IconCopy, IconMaximize } from '../../icons.jsx';
import { CanvasVisualization } from './renderers.jsx';
import './visualize.css';
import './svg-theme.css';

function labelOf(result) {
  const renderer = result?.renderer?.nativeRenderer || result?.renderType || '';
  const title = result?.presentation?.title || '';
  return title ? `${renderer} · ${title}` : renderer;
}

export default function VisualizationViewer({ result, onPrompt }) {
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setFullscreen(false); };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [fullscreen]);

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(result?.code?.content || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard may be unavailable */
    }
  }, [result]);

  if (!result) return null;

  const isHtml = result?.renderer?.nativeRenderer === 'html';
  const supportsFullscreen = result?.renderer?.target !== 'iframe' && !isHtml;
  const title = result?.presentation?.title || '可视化结果';
  const description = result?.presentation?.description || '';

  return (
    <section className="et-viz" aria-label={result?.presentation?.altText || title}>
      <header className="et-viz-head">
        <div>
          <h3>{title}</h3>
          {description ? <p className="muted">{description}</p> : null}
        </div>
        <span className="et-viz-kind">{labelOf(result)}</span>
      </header>

      <div className={`et-viz-canvas${isHtml ? ' flush' : ''}`}>
        {supportsFullscreen ? (
          <button type="button" className="et-viz-float-btn" onClick={() => setFullscreen(true)}>
            <IconMaximize size={11} /> 全屏
          </button>
        ) : null}
        <CanvasVisualization result={result} onPrompt={onPrompt} />
      </div>

      <div className="et-viz-toolbar">
        <button type="button" className="btn ghost mini" onClick={() => setShowCode((value) => !value)}>
          <IconCode size={13} /> {showCode ? '隐藏代码' : '显示代码'}
        </button>
        <button type="button" className="btn ghost mini" onClick={copy}>
          {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
          {copied ? '已复制' : '复制代码'}
        </button>
        <span className="et-viz-meta">{result?.code?.language || 'text'}</span>
      </div>

      {showCode ? (
        <div className="et-viz-code">
          <div className="et-viz-code-head">{result?.code?.language || 'text'}</div>
          <pre><code>{result?.code?.content || ''}</code></pre>
        </div>
      ) : null}

      {fullscreen && supportsFullscreen ? createPortal(
        <div className="et-viz-fullscreen" onClick={() => setFullscreen(false)}>
          <div className="et-viz-fullscreen-head">
            <span>{labelOf(result)}</span>
            <button type="button" className="et-viz-close" onClick={(event) => { event.stopPropagation(); setFullscreen(false); }}>
              <IconClose size={13} /> 关闭
            </button>
          </div>
          <div className="et-viz-fullscreen-body" onClick={(event) => event.stopPropagation()}>
            <div className="et-viz-fullscreen-inner">
              <CanvasVisualization result={result} onPrompt={onPrompt} />
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
  );
}
