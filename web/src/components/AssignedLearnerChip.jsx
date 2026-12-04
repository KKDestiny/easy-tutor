import React from 'react';
import { LearnerAvatar } from '../components.jsx';
import { stageLabelOfGrade } from '../aiStages.js';

function openChildPage(learner) {
  if (!learner?.id) return;
  const url = `/parent?child=${encodeURIComponent(learner.id)}&section=child`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** 已分配孩子：头像+名称，hover 展示基本信息，点击在新页面打开孩子工作台。 */
export default function AssignedLearnerChip({ learner }) {
  if (!learner) return null;
  const stage = learner.grade ? stageLabelOfGrade(learner.grade) : '';
  const meta = [
    learner.grade,
    learner.term ? `${learner.term}学期` : '',
    learner.edition,
  ].filter(Boolean).join(' · ');
  return (
    <span className="assigned-learner-wrap">
      <span
        className="assigned-learner"
        role="link"
        tabIndex={0}
        title={`打开 ${learner.name} 的孩子页`}
        onClick={() => openChildPage(learner)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openChildPage(learner);
          }
        }}
      >
        <LearnerAvatar learner={learner} className="assigned-avatar" />
        <span>{learner.name}</span>
      </span>
      <span className="learner-hover-card" role="tooltip">
        <span className="learner-hover-head">
          <LearnerAvatar learner={learner} className="sm" />
          <span className="learner-hover-title">
            <b>{learner.name}</b>
            {learner.disabled ? <span className="pill warn">账号已禁用</span> : null}
          </span>
        </span>
        <span className="learner-hover-meta">{meta || '还没有设置年级和教材'}</span>
        {stage ? <span className="pill ok learner-hover-stage">{stage}</span> : null}
        {learner.subjects?.length ? (
          <span className="learner-hover-subjects">已分配学科：{learner.subjects.join('、')}</span>
        ) : null}
      </span>
    </span>
  );
}
