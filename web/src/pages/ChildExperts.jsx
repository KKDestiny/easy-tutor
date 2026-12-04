import React, { useState } from 'react';
import { IconChevronLeft } from '../icons.jsx';
import Experts from './Experts.jsx';
import Partners from './Partners.jsx';

/**
 * AI 教育专家统一入口：
 * - 默认进入家长与教育专家的协作对话
 * - 专家授权与 Skill 管理收起为「管理」二级视图
 */
export default function ChildExperts({ learner }) {
  const [manage, setManage] = useState(false);

  if (manage) {
    return (
      <>
        <div className="teacher-manage-bar">
          <button type="button" className="btn ghost mini" onClick={() => setManage(false)}>
            <IconChevronLeft size={14} />返回专家协作
          </button>
          <span className="muted">管理当前孩子可用的 AI 教育专家与 Skill</span>
        </div>
        <Experts initialLearnerId={learner.id} />
      </>
    );
  }

  return (
    <Partners
      initialLearnerId={learner.id}
      embedded
      onManageExperts={() => setManage(true)}
    />
  );
}
