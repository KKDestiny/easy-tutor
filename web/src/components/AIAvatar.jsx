import React from 'react';

/**
 * 内置 AI 老师/教育专家使用本地中国虚拟人物头像（非真实人物、非 emoji）。
 * 上传头像优先；未上传时按角色/学科/学段稳定映射到其中一张。
 */
const TEACHER_PORTRAITS = {
  primary_low: { 数学: 1, 语文: 2, 英语: 3, 科学: 4, 道德与法治: 5 },
  primary_high: { 数学: 6, 语文: 7, 英语: 8, 科学: 9, 道德与法治: 10 },
  junior: {
    数学: 11, 语文: 12, 英语: 13, 物理: 14, 道德与法治: 15,
    化学: 30, 生物: 31, 历史: 32, 地理: 33,
  },
  senior: {
    数学: 16, 语文: 17, 英语: 18, 物理: 19, 思想政治: 20,
    化学: 34, 生物: 35, 历史: 36, 地理: 37,
  },
  pre_k: { 健康: 21, 语言: 22, 社会: 23, 科学探究: 24, 艺术: 25 },
};
const EXPERT_PORTRAITS = [26, 27, 28, 29];
const TEACHER_FILES = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 30, 31, 32, 33, 34, 35, 36, 37,
];

function hashString(value) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function portraitPath(index) {
  const n = ((index % 37) + 37) % 37 + 1;
  return `/ai-avatars/virtual/${String(n).padStart(2, '0')}.svg`;
}

function defaultTeacherPortrait({ subject = '', stage = '' } = {}) {
  const exact = TEACHER_PORTRAITS[stage]?.[subject];
  if (exact) return portraitPath(exact - 1);
  return portraitPath(TEACHER_FILES[hashString(`${subject}|${stage}`) % TEACHER_FILES.length] - 1);
}

function defaultExpertPortrait(builtinKey = '') {
  const index = builtinKey === 'planner' ? 0
    : builtinKey === 'researcher' ? 1
      : builtinKey === 'communicator' ? 2 : 3;
  return portraitPath(EXPERT_PORTRAITS[index] - 1);
}

export default function AIAvatar({
  name = '', subject = '', stage = '', builtinKey = '', kind = 'teacher',
  avatar = '', size = 'md', className = '',
}) {
  const base = `ai-avatar${size && size !== 'md' ? ` ${size}` : ''}${className ? ` ${className}` : ''}`;
  const src = avatar || (kind === 'expert'
    ? defaultExpertPortrait(builtinKey)
    : defaultTeacherPortrait({ subject, stage }));
  return (
    <span className={base} title={name}>
      <img src={src} alt={name ? `${name}头像` : 'AI 头像'} />
    </span>
  );
}
