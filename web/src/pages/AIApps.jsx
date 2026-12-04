import React from 'react';
import AppWorkbench from './aiApps/AppWorkbench.jsx';

/**
 * AI 应用页入口：三栏工作台（应用列表 / 对话生成 / 预览）与全部管理动作
 * 都收在 pages/aiApps/ 下，这里只保留路由使用的默认导出。
 */
export default function AIApps({ onManageSkills = null }) {
  return <AppWorkbench onManageSkills={onManageSkills} />;
}
