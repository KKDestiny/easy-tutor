/**
 * 学期评语的对外视图。教师端、管理端、学生端、家长查看共用，
 * 序列化口径只保留这一处，避免各路由自己 JSON.parse 评语证据。
 */

export const COMMENT_STATUS_LABELS = {
  draft: '草稿', submitted: '待审核', approved: '已通过', published: '已发布', returned: '已退回',
};

export function parseEvidence(raw) {
  try {
    const rows = JSON.parse(raw || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/** 管理员/教师视角：含审核状态、学生、班级与作者。 */
export function commentAdminView(row) {
  if (!row) return null;
  return {
    id: row.id,
    termId: row.term_id,
    learnerId: row.learner_id,
    learnerName: row.learner_name || '',
    groupId: row.group_id,
    groupName: row.group_name || '',
    schoolId: row.school_id || 'school_default',
    type: row.type,
    subject: row.subject || '',
    authorId: row.author_id,
    authorName: row.author_name || '',
    reviewerId: row.reviewer_id || '',
    status: row.status,
    statusLabel: COMMENT_STATUS_LABELS[row.status] || row.status,
    content: row.content || '',
    evidence: parseEvidence(row.evidence),
    publishedAt: row.published_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 学生/家长查看视角：只含已发布评语的展示字段。 */
export function publishedCommentView(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    subject: row.subject || '',
    authorName: row.author_name || '老师',
    content: row.content || '',
    evidence: parseEvidence(row.evidence),
    publishedAt: row.published_at || '',
  };
}
