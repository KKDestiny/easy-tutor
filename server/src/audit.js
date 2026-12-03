/** 审计页的分类目录。固定八类，和页面筛选一一对应。 */
export const AUDIT_CATEGORIES = [
  { key: 'auth', label: '用户与登录', desc: '管理员、教师、学生、家长登录与身份切换' },
  { key: 'credentials', label: '凭证管理', desc: 'MCP Token 与 AppId/AppKey 的签发、轮换和授权调整' },
  { key: 'mcp', label: 'MCP 调用', desc: '通过 MCP Token 调用 /mcp 的记录' },
  { key: 'api', label: 'API 调用', desc: '通过 AppId/AppKey 调用 /api/open 的记录' },
  { key: 'content', label: '内容资源', desc: '教材、课外书、音视频、专项与 AI 应用内容的导入、更新和删除' },
  { key: 'learners', label: '孩子与学生', desc: '孩子/学生档案、班级与配对码操作' },
  { key: 'teaching', label: '教学活动', desc: '备课、问答、作业与 AI 辅导、练习、阅读、评语、评教与教研' },
  { key: 'settings', label: '设置调整', desc: '运行模式、管理员密码、学校与教师配置' },
];

/** 审计时间范围：只接受可解析的时间，非法值按未设置处理；起止颠倒时自动交换。 */
export function parseAuditRange(from, to) {
  const parse = (value) => {
    if (!value) return '';
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  };
  const start = parse(from);
  const end = parse(to);
  if (start && end && start > end) return { from: end, to: start };
  return { from: start, to: end };
}

/** 生成 created_at 范围条件，alias 可传表名或别名。 */
export function auditRangeWhere(alias, range = {}) {
  const clauses = [];
  const params = [];
  if (range.from) { clauses.push(`${alias}.created_at >= ?`); params.push(range.from); }
  if (range.to) { clauses.push(`${alias}.created_at <= ?`); params.push(range.to); }
  return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

const CONTENT_EXACT = new Set([
  'textbook.import', 'textbook.delete', 'textbook.rename', 'textbook.package.import',
  'reading.import', 'reading.delete', 'reading.recommend', 'reading.package.import',
  'special.create', 'special.update', 'special.delete', 'special.package.import',
]);
const TEACHING_EXACT = new Set([
  'prep.generate', 'prep.note', 'qa.ask', 'reading', 'reading.chapter', 'special.complete',
  'lesson.checkin', 'practice', 'practice.attempt', 'practice.completed',
  'intervention', 'intervention.create', 'comment.create', 'comment.submit', 'comment.review',
  'feedback.create', 'feedback.status', 'research.project.create', 'research.activity.create',
  'research.resource.create', 'research.resource.delete',
]);
const SETTINGS_EXACT = new Set([
  'system.setup', 'system.mode.switch', 'admin.password.change', 'admin.nickname.change',
  'school.create', 'school.update',
]);

/** 把 events 表里的 type 映射到审计分类。 */
export function categoryOfEvent(type) {
  const t = String(type || '');
  if (t.startsWith('auth.')) return 'auth';
  if (t.startsWith('mcp_client.') || t.startsWith('app_credential.')) return 'credentials';
  if (t.startsWith('media.') || t.startsWith('ai_app.')) return 'content';
  if (CONTENT_EXACT.has(t)) return 'content';
  if (t.startsWith('learner.') || t.startsWith('learner_group.') || t.startsWith('pair.')
    || t.startsWith('guardian.')) return 'learners';
  if (t.startsWith('homework.') || t.startsWith('ai_teacher.')) return 'teaching';
  if (TEACHING_EXACT.has(t)) return 'teaching';
  if (SETTINGS_EXACT.has(t) || t.startsWith('staff.') || t.startsWith('teacher_assignment.')) return 'settings';
  return 'settings';
}

export function categoryMeta(key) {
  return AUDIT_CATEGORIES.find((c) => c.key === key) || AUDIT_CATEGORIES[AUDIT_CATEGORIES.length - 1];
}
