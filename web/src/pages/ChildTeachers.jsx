import React, { useEffect, useState } from 'react';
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
    // 返回按钮与「管理」菜单合并在 AiTeachers 的同一行头部，不再单独占一行。
    return (
      <AiTeachers
        initialLearnerId={learner.id}
        onManageAll={onManageAll}
        onExitManage={() => setManage(false)}
      />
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
