/**
 * SPDX-License-Identifier: Apache-2.0
 * 实验室：生成式可视化。
 * Adapted from HKUDS/DeepTutor (Apache-2.0), visualization capability.
 */

import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { PageHead, Select, useToast } from '../components.jsx';
import { IconFlask, IconSparkles } from '../icons.jsx';
import VisualizationViewer from '../components/visualize/VisualizationViewer.jsx';

const FALLBACK_TYPES = [
  { id: 'svg', displayName: 'SVG' },
  { id: 'mermaid', displayName: 'Mermaid' },
  { id: 'mindmap', displayName: '思维导图' },
  { id: 'chartjs', displayName: 'Chart.js' },
  { id: 'html', displayName: '交互 HTML' },
  { id: 'geogebra', displayName: 'GeoGebra' },
];

const EXAMPLES = [
  { mode: 'svg', text: '画一张解释光合作用的示意图' },
  { mode: 'mermaid', text: '画出水从液态到气态再回到液态的流程图' },
  { mode: 'mindmap', text: '用思维导图整理分数的核心知识点' },
  { mode: 'chartjs', text: '用柱状图比较四个季度的阅读量：35、48、42、60 本' },
  { mode: 'html', text: '做一个拖动滑块观察一次函数 y = kx + b 变化的交互演示' },
  { mode: 'geogebra', text: '构造一个等腰三角形，并显示两个底角相等' },
];

export default function VisualLab() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [mode, setMode] = useState('auto');
  const [catalog, setCatalog] = useState(FALLBACK_TYPES);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api.visualCatalog()
      .then((out) => {
        if (!alive) return;
        const items = Array.isArray(out?.visualizers) ? out.visualizers : [];
        if (items.length) setCatalog(items.map((item) => ({ id: item.id, displayName: item.displayName })));
      })
      .catch(() => { /* keep the fallback list */ });
    return () => { alive = false; };
  }, []);

  const typeOptions = [
    { value: 'auto', label: '自动选择' },
    ...catalog.map((item) => ({ value: item.id, label: item.displayName })),
  ];

  async function generate(value = text, nextMode = mode) {
    const prompt = String(value || '').trim();
    if (!prompt) { toast('先说说要画什么'); return; }
    setText(prompt);
    setMode(nextMode);
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const out = await api.visualGenerate({ text: prompt, renderMode: nextMode });
      setResult(out);
    } catch (e) {
      setError(e.message || '可视化生成失败');
    } finally {
      setBusy(false);
    }
  }

  function pickExample(example) {
    setText(example.text);
    setMode(example.mode);
  }

  return (
    <>
      <PageHead
        icon={IconFlask}
        title="实验室"
        desc="用当前大模型生成图表、示意图、思维导图、交互演示和几何构造；每种结果都先经过结构与可渲染性校验。"
      />
      <div className="card">
        <div className="teacher-toolbar" style={{ alignItems: 'flex-start', marginBottom: 10 }}>
          <Select value={mode} onChange={setMode} options={typeOptions} ariaLabel="可视化类型" />
          <textarea
            className="i"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="例如：用柱状图比较四个季度的阅读量；或做一个拖动滑块观察一次函数变化的交互演示"
            rows={2}
            style={{ flex: 1, minWidth: 240, resize: 'vertical', lineHeight: 1.7 }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) generate();
            }}
          />
          <button className="btn pri mini" onClick={() => generate()} disabled={busy || !text.trim()}>
            {busy ? '生成中…' : '生成可视化'}
          </button>
        </div>

        <div className="chips" style={{ marginBottom: 10 }}>
          {EXAMPLES.map((example) => (
            <button key={example.text} onClick={() => pickExample(example)}>{example.text}</button>
          ))}
        </div>

        <p className="hint" style={{ margin: '0 0 12px' }}>
          生成由当前配置的大模型完成，通常需要 10–40 秒，复杂交互 HTML 可能需要几分钟；模型输出的 payload 会先通过该类型的结构校验，不合格会自动修复一次。
          自动模式会从 {catalog.map((item) => item.displayName).join(' / ')} 中选择最合适的一种。
        </p>

        {busy ? (
          <div className="et-viz-loading">
            正在生成{typeOptions.find((item) => item.value === mode)?.label || ''}可视化，请稍候…
          </div>
        ) : null}

        {error ? (
          <div className="et-viz-error" role="alert">
            <b>生成失败</b>
            <p>{error}</p>
          </div>
        ) : null}

        {result ? <VisualizationViewer result={result} onPrompt={(value) => setText(value)} /> : null}

        {!busy && !result && !error ? (
          <p className="muted" style={{ margin: 0, lineHeight: 1.8 }}>
            <IconSparkles size={13} /> 输入一个问题，或点上面的例子。生成结果不写入知识库，刷新页面后会消失。
          </p>
        ) : null}
      </div>
    </>
  );
}
