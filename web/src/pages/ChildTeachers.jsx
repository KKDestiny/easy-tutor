import React, { useEffect, useState } from 'react';
import { IconChevronLeft } from '../icons.jsx';
import AiTeachers from './AiTeachers.jsx';
import ChildAgentChat from './ChildAgentChat.jsx';

/**
 * AI 老师统一入口：
 * - 默认进入家长与 AI 老师的协作对话
 * - 授权管理收起为「管理授权」二级视图
 */
export default function ChildTeachers({ learner, onManageAll, chatRequest = null, onChatHandled = null, manageRequest = null, onManageHandled = null }) {
  const [manage, setManage] = useState(false);

  // 从老师档案点「与老师对话」时，即使当前在授权管理里也切回协作对话。
  useEffect(() => {
    if (chatRequest) setManage(false);
  }, [chatRequest]);

  // Hero 点「管理授权」：直接进入授权管理视图。
  useEffect(() => {
    if (!manageRequest) return;
    setManage(true);
    onManageHandled?.();
  }, [manageRequest, onManageHandled]);

  if (manage) {
    return (
      <>
        <div className="teacher-manage-bar">
          <button type="button" className="btn ghost mini" onClick={() => setManage(false)}>
            <IconChevronLeft size={14} />返回老师协作
          </button>
          <span className="muted">管理当前孩子可用的 AI 老师与学科授权</span>
        </div>
        <AiTeachers initialLearnerId={learner.id} onManageAll={onManageAll} />
      </>
    );
  }

  return (
    <ChildAgentChat
      learner={learner}
      onManageTeachers={() => setManage(true)}
      chatRequest={chatRequest}
      onChatHandled={onChatHandled}
    />
  );
}
