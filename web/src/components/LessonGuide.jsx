import React, { useEffect, useState } from 'react';
import { IconSparkles, IconCheck, IconClose } from '../icons.jsx';
import { useUiState } from '../uiState.js';
import { ReadAloudButton, stopReading } from '../readAloud.jsx';

const STAGE_KEYS = ['preview', 'learn', 'review'];

const SOURCE_LABELS = {
  llm: 'AI 结合家长备课生成',
  template: '按家长备课要点整理',
  prep: '同步自家长备课',
  starter: '通用自学方法',
};

function buildSpeech(guide, stage) {
  const parts = [];
  if (guide?.headline) parts.push(guide.headline);
  if (guide?.summary) parts.push(guide.summary);
  if (stage) {
    parts.push(`${stage.label}。${stage.goal || ''}`);
    (stage.steps || []).forEach((step, index) => parts.push(`第${index + 1}步，${step}`));
  }
  if (guide?.keyPoints?.length) {
    parts.push('这一课要掌握：');
    guide.keyPoints.forEach((point, index) => {
      const use = point.use ? `怎么用：${point.use}。` : '';
      parts.push(`第${index + 1}个，${point.name || ''}。${point.explain || ''}。${use}`);
    });
  }
  if (guide?.selfCheck?.length) parts.push(`学完自己检查：${guide.selfCheck.join('。')}。`);
  if (guide?.encouragement) parts.push(guide.encouragement);
  return parts.filter(Boolean).join(' ');
}

/** 孩子端本课学习建议：预习 / 学习 / 复习三步，支持朗读与自检。 */
export default function LessonGuide({ lesson, guide, storageKey = '', children, onClose }) {
  const stages = Array.isArray(guide?.stages) ? guide.stages : [];
  const [stageKey, setStageKey] = useUiState(`${storageKey}:stage`, 'preview', {
    validate: (value) => STAGE_KEYS.includes(value),
  });
  const [checked, setChecked] = useState({});
  const stage = stages.find((item) => item.key === stageKey) || stages[0];

  useEffect(() => {
    stopReading();
  }, [stageKey, lesson?.id]);

  useEffect(() => {
    setChecked({});
  }, [lesson?.id, guide?.generatedAt]);

  if (!guide) {
    return (
      <section className="card lesson-guide">
        <div className="lesson-guide-head">
          <span className="lesson-guide-icon"><IconSparkles size={18} /></span>
          <div className="lesson-guide-title"><b>本课学习建议</b><span>正在整理…</span></div>
          {onClose ? (
            <button type="button" className="iconbtn lesson-guide-close" onClick={onClose} aria-label="收起学习建议">
              <IconClose size={18} />
            </button>
          ) : null}
        </div>
        {children ? <div className="lesson-guide-actions">{children}</div> : null}
      </section>
    );
  }

  const keyPoints = Array.isArray(guide.keyPoints) ? guide.keyPoints : [];
  const selfCheck = Array.isArray(guide.selfCheck) ? guide.selfCheck : [];
  const sourceLabel = SOURCE_LABELS[guide.generatedBy] || '学习建议';
  const unchecked = selfCheck.filter((_, index) => !checked[index]).length;

  return (
    <section className="card lesson-guide" aria-label="本课学习建议">
      <div className="lesson-guide-head">
        <span className="lesson-guide-icon"><IconSparkles size={18} /></span>
        <div className="lesson-guide-title">
          <b>本课学习建议</b>
          <span>{sourceLabel}</span>
        </div>
        <ReadAloudButton
          id={`guide:${lesson?.id}:${stageKey}`}
          text={buildSpeech(guide, stage)}
          label="听建议"
          className="lesson-guide-listen"
        />
        {onClose ? (
          <button type="button" className="iconbtn lesson-guide-close" onClick={onClose} aria-label="收起学习建议">
            <IconClose size={18} />
          </button>
        ) : null}
      </div>

      <div className="lesson-guide-body">
        <h3>{guide.headline}</h3>
        <p className="lesson-guide-summary">{guide.summary}</p>

        {guide.available === false ? (
          <p className="lesson-guide-note">
            家长还没有在后台备这一课。下面是通用的自学步骤；家长备课后，这里会同步成针对本课的建议。
          </p>
        ) : null}

        <div className="lesson-guide-stages" role="tablist" aria-label="学习步骤">
          {stages.map((item, index) => (
            <button
              type="button"
              key={item.key}
              role="tab"
              aria-selected={item.key === stage?.key}
              className={item.key === stage?.key ? 'on' : ''}
              onClick={() => setStageKey(item.key)}
            >
              <span className="lesson-guide-stage-no">{index + 1}</span>
              {item.label}
            </button>
          ))}
        </div>

        {stage ? (
          <div className="lesson-guide-stage">
            <div className="lesson-guide-stage-head">
              <div>
                <b>{stage.label}</b>
                <p>{stage.goal}</p>
              </div>
              <ReadAloudButton
                id={`guide-stage:${lesson?.id}:${stage.key}`}
                text={buildSpeech({ ...guide, keyPoints: [] }, stage)}
                label="听这一步"
                iconOnly
                title={`朗读${stage.label}步骤`}
              />
            </div>
            <ol className="lesson-guide-steps">
              {(stage.steps || []).map((step, index) => (
                <li key={index}>
                  <span>{index + 1}</span>
                  <p>{step}</p>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {keyPoints.length ? (
          <div className="lesson-guide-points">
            <h4>这节课要掌握</h4>
            {keyPoints.map((point, index) => (
              <div className="lesson-guide-point" key={`${point.name}-${index}`}>
                <b>{point.name || `要点 ${index + 1}`}</b>
                <span>{point.explain}</span>
                {point.use ? <em>怎么用：{point.use}</em> : null}
              </div>
            ))}
          </div>
        ) : null}

        {selfCheck.length ? (
          <div className="lesson-guide-check">
            <h4>学完自己检查{unchecked ? `（还差 ${unchecked} 项）` : '（全部做到）'}</h4>
            {selfCheck.map((item, index) => (
              <label key={index} className={checked[index] ? 'done' : ''}>
                <input
                  type="checkbox"
                  checked={Boolean(checked[index])}
                  onChange={(event) => setChecked((current) => ({ ...current, [index]: event.target.checked }))}
                />
                <span className="lesson-guide-check-box">{checked[index] ? <IconCheck size={12} /> : null}</span>
                <span>{item}</span>
              </label>
            ))}
          </div>
        ) : null}

        {guide.encouragement ? <p className="lesson-guide-encourage">{guide.encouragement}</p> : null}

        {children ? <div className="lesson-guide-actions">{children}</div> : null}
      </div>
    </section>
  );
}
