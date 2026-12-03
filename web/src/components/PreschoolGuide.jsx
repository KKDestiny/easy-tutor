import React, { useState } from 'react';
import { Modal } from '../components.jsx';
import { IconArrowUpRight, IconBookOpen, IconTarget } from '../icons.jsx';
import {
  PRESCHOOL_GUIDE_DOMAINS, PRESCHOOL_GUIDE_SOURCE, PRESCHOOL_OUTLINE_SOURCE, PRESCHOOL_STAGES,
  guideDomain, guideDomainSummary, preschoolStageOf,
} from '../../../shared/preschoolGuide.js';

function stageOrDefault(stageKey) {
  return preschoolStageOf(stageKey) || PRESCHOOL_STAGES[0];
}

function domainOrDefault(domainKey) {
  return guideDomain(domainKey) || PRESCHOOL_GUIDE_DOMAINS[0];
}

export function PreschoolSourceLinks({ compact = false }) {
  return (
    <div className={`pg-sources${compact ? ' compact' : ''}`}>
      <a href={PRESCHOOL_OUTLINE_SOURCE.url} target="_blank" rel="noopener noreferrer">
        <IconBookOpen size={13} />
        {PRESCHOOL_OUTLINE_SOURCE.title}
        <IconArrowUpRight size={11} />
      </a>
      <a href={PRESCHOOL_GUIDE_SOURCE.url} target="_blank" rel="noopener noreferrer">
        <IconBookOpen size={13} />
        {PRESCHOOL_GUIDE_SOURCE.title}
        <IconArrowUpRight size={11} />
      </a>
      <span>教育部 · 2001 / 2012</span>
    </div>
  );
}

/** 按年龄段展示《指南》的目标卡；点击某个领域后进入完整指南。 */
export function PreschoolGuideMiniCards({ stageKey = '小班', onOpenDomain }) {
  const stage = stageOrDefault(stageKey);
  return (
    <div className="pg-mini-grid">
      {PRESCHOOL_GUIDE_DOMAINS.map((domain) => {
        const summary = guideDomainSummary(domain, stage.ageIndex);
        return (
          <button type="button" className="pg-mini" key={domain.key}
            onClick={() => onOpenDomain?.(domain.key, stage.key)}>
            <span className="pg-mini-domain">{domain.key}</span>
            <b>{summary.first?.title || '发展目标'}</b>
            <span className="pg-mini-meta">{domain.areas.length} 个方面 · {summary.goals} 条目标</span>
            <span className="pg-mini-expect">{summary.first?.expectation || ''}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 指南正文：年龄段切换 + 五领域切换 + 目标与年龄期望。 */
export function PreschoolGuideBody({
  stageKey = '小班', domainKey = '', onStageChange, onDomainChange, showSources = true,
}) {
  const stage = stageOrDefault(stageKey);
  const domain = domainOrDefault(domainKey);
  return (
    <div className="pg-body">
      <div className="pg-toolbar">
        <div className="pg-stages" role="tablist" aria-label="选择年龄段">
          {PRESCHOOL_STAGES.map((item) => (
            <button type="button" role="tab" aria-selected={item.key === stage.key}
              className={item.key === stage.key ? 'on' : ''} key={item.key}
              onClick={() => onStageChange?.(item.key)}>
              <b>{item.key}</b><span>{item.age}</span>
            </button>
          ))}
        </div>
        {showSources ? <PreschoolSourceLinks compact /> : null}
      </div>

      <div className="pg-domain-tabs" role="tablist" aria-label="选择发展领域">
        {PRESCHOOL_GUIDE_DOMAINS.map((item) => (
          <button type="button" role="tab" aria-selected={item.key === domain.key}
            className={item.key === domain.key ? 'on' : ''} key={item.key}
            onClick={() => onDomainChange?.(item.key)}>
            {item.key}
            <span>{item.areas.reduce((sum, area) => sum + area.goals.length, 0)} 条</span>
          </button>
        ))}
      </div>

      <div className="pg-stage-note">
        <IconTarget size={14} />
        <span><b>{stage.key}（{stage.age}）</b> 的合理期望是{stage.note}幼儿“大致可以达到”的水平，不是达标考试；请尊重孩子的个体差异。</span>
      </div>

      <section className="pg-domain">
        <header className="pg-domain-head">
          <div>
            <h3>{domain.key}</h3>
            <p>{domain.intro}</p>
          </div>
          <span className="pill">{domain.areas.length} 个方面</span>
        </header>
        {domain.areas.map((area) => (
          <div className="pg-area" key={area.key}>
            <h4>{area.key}</h4>
            {area.goals.map((goal) => (
              <article className="pg-goal" key={`${area.key}-${goal.no}`}>
                <div className="pg-goal-head">
                  <span>目标{goal.no}</span>
                  <b>{goal.title}</b>
                </div>
                <p className="pg-goal-expect">{goal.ages[stage.ageIndex] || '本年龄段暂无摘录。'}</p>
              </article>
            ))}
          </div>
        ))}
      </section>
    </div>
  );
}

/** 通用弹窗版本：教材矩阵与学期计划共用。 */
export function PreschoolGuideModal({ stage = '小班', domain = '', onClose }) {
  const [stageKey, setStageKey] = useState(stageOrDefault(stage).key);
  const [domainKey, setDomainKey] = useState(domainOrDefault(domain).key);
  return (
    <Modal
      title={`${stageOrDefault(stageKey).key}发展指南 · ${domainOrDefault(domainKey).key}`}
      onClose={onClose}
      wide
      sheetClassName="pg-sheet"
      bodyClassName="pg-sheet-body"
      bodyStyle={{ padding: 0 }}
    >
      <PreschoolGuideBody
        stageKey={stageKey}
        domainKey={domainKey}
        onStageChange={setStageKey}
        onDomainChange={setDomainKey}
      />
    </Modal>
  );
}

export default PreschoolGuideBody;
