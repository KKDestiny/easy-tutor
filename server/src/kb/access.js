import { db } from '../db.js';
import { DEFAULT_TENANT_ID, tenantOf } from '../tenant.js';
import { audienceIncludes } from './audience.js';

/**
 * 家庭模式的作用域只有两层：
 * - global：本家庭共享库（部署内唯一），家长/管理员管理；
 * - student：每个孩子自己的私库，仅孩子本人和以他身份运行的 AI 可读。
 * 学校模式的 school/teacher/class 在后续阶段再接入，这里不暴露。
 */

function clean(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function learnerById(id) {
  return db.prepare(
    'SELECT id,tenant_id,name,grade,term,edition,school_id,group_id FROM learners WHERE id=?',
  ).get(String(id || '')) || null;
}

/** 供非 HTTP 调用点（作业、备课、Agent）直接构造孩子作用域。 */
export function learnerScope(learner) {
  if (!learner) return null;
  return {
    role: 'learner',
    tenantId: learner.tenant_id || DEFAULT_TENANT_ID,
    isLearner: true,
    isAdmin: false,
    canManageGlobal: false,
    canSeeStudent: true,
    learnerId: learner.id,
    grade: learner.grade || '',
    term: learner.term || '',
    edition: learner.edition || '',
    schoolId: learner.school_id || '',
    classIds: learner.group_id ? [learner.group_id] : [],
  };
}

export function adminScope(tenantId = DEFAULT_TENANT_ID) {
  return {
    role: 'parent',
    tenantId,
    isAdmin: true,
    isLearner: false,
    canManageGlobal: true,
    canSeeStudent: false,
  };
}

export function resolveKbViewer(req) {
  const role = String(req.session?.role || '');
  const tenantId = tenantOf(req);
  if (role === 'learner') {
    const learner = learnerById(req.session?.learner_id);
    return {
      role,
      tenantId: learner?.tenant_id || tenantId,
      isLearner: true,
      isAdmin: false,
      canManageGlobal: false,
      canSeeStudent: true,
      learnerId: learner?.id || '',
      grade: learner?.grade || '',
      term: learner?.term || '',
      edition: learner?.edition || '',
      schoolId: learner?.school_id || '',
      classIds: learner?.group_id ? [learner.group_id] : [],
    };
  }
  if (role === 'guardian') {
    const learner = learnerById(req.session?.learner_id);
    return {
      role,
      tenantId: learner?.tenant_id || tenantId,
      isLearner: false,
      isGuardian: true,
      isAdmin: false,
      canManageGlobal: false,
      canSeeStudent: false,
      learnerId: learner?.id || '',
      grade: learner?.grade || '',
      term: learner?.term || '',
      edition: learner?.edition || '',
      schoolId: learner?.school_id || '',
      classIds: learner?.group_id ? [learner.group_id] : [],
    };
  }
  if (role === 'parent') {
    return {
      role,
      tenantId,
      isAdmin: true,
      isLearner: false,
      canManageGlobal: true,
      canSeeStudent: false,
    };
  }
  return {
    role,
    tenantId,
    isAdmin: false,
    isLearner: false,
    canManageGlobal: false,
    canSeeStudent: false,
  };
}

export function viewerGrade(viewer) {
  return viewer?.isLearner ? String(viewer.grade || '') : '';
}

/**
 * 检索/列表的作用域 SQL。
 * 孩子：家庭共享库（按本人年级过滤）+ 自己的私库。
 * 家长/管理员/家长查看：只看家庭共享库，不碰孩子私库。
 */
export function scopeClause(viewer, alias = 's') {
  if (!viewer) return { sql: '1=0', params: [] };
  const prefix = alias ? `${alias}.` : '';
  if (viewer.isLearner) {
    return {
      sql: `((${prefix}scope_type='global' AND (${prefix}audience_grades='' OR instr(${prefix}audience_grades, ?) > 0))
        OR (${prefix}scope_type='student' AND ${prefix}scope_id=?))`,
      params: [`,${String(viewer.grade || '').trim()},`, String(viewer.learnerId || '')],
    };
  }
  return { sql: `(${prefix}scope_type='global')`, params: [] };
}

export function canReadSource(viewer, source) {
  if (!viewer || !source) return false;
  const scope = source.scope_type || source.scopeType || 'global';
  const scopeId = source.scope_id || source.scopeId || '';
  if (scope === 'global') {
    if (viewer.isLearner) return audienceIncludes(source.audience_grades || source.audienceGrades || '', viewer.grade);
    return Boolean(viewer.isAdmin || viewer.isGuardian);
  }
  if (scope === 'student') {
    return Boolean(viewer.isLearner && viewer.learnerId && viewer.learnerId === scopeId);
  }
  return false;
}

export function canManageSource(viewer, source) {
  if (!viewer || !source) return false;
  const scope = source.scope_type || source.scopeType || 'global';
  const scopeId = source.scope_id || source.scopeId || '';
  if (scope === 'global') return Boolean(viewer.canManageGlobal);
  if (scope === 'student') {
    return Boolean(viewer.isLearner && viewer.learnerId && viewer.learnerId === scopeId);
  }
  return false;
}

/** 谁能往这个作用域上传文档；家长/监护人只能传到自己孩子/绑定孩子的私库。 */
export function canUploadToScope(viewer, { scopeType = 'global', scopeId = '' } = {}) {
  if (!viewer) return false;
  const scope = String(scopeType || 'global');
  if (scope === 'global') return Boolean(viewer.canManageGlobal);
  if (scope === 'student') {
    const target = String(scopeId || '');
    if (!target) return false;
    if (viewer.isLearner) return viewer.learnerId === target;
    if (viewer.isGuardian) return viewer.learnerId === target;
    if (viewer.isAdmin) {
      const learner = learnerById(target);
      return Boolean(learner && (learner.tenant_id || DEFAULT_TENANT_ID) === viewer.tenantId);
    }
  }
  return false;
}

export function canReadDocument(viewer, doc) {
  if (!viewer || !doc) return false;
  const scope = doc.scope_type || 'global';
  if (scope === 'global') {
    if (viewer.isLearner) return audienceIncludes(doc.audience_grades || '', viewer.grade);
    return Boolean(viewer.isAdmin || viewer.isGuardian);
  }
  if (scope === 'student') {
    if (viewer.isLearner) return viewer.learnerId === doc.scope_id;
    // 家长只看自己这一侧上传的资料，不碰孩子自传内容与错题。
    if (viewer.isGuardian) {
      return viewer.learnerId === doc.scope_id && doc.created_by_role === 'guardian';
    }
    if (viewer.isAdmin) return viewer.learnerId === doc.scope_id || ['parent', 'guardian'].includes(doc.created_by_role);
  }
  return false;
}

export function canManageDocument(viewer, doc) {
  if (!viewer || !doc) return false;
  if (doc.scope_type === 'global') return Boolean(viewer.canManageGlobal);
  if (doc.scope_type === 'student') {
    if (viewer.isLearner) return viewer.learnerId === doc.scope_id;
    if (viewer.isGuardian) {
      return viewer.learnerId === doc.scope_id && doc.created_by_role === 'guardian';
    }
    if (viewer.isAdmin) return viewer.learnerId === doc.scope_id || ['parent', 'guardian'].includes(doc.created_by_role);
  }
  return false;
}

/** 家长/监护人能看到的上传记录：只看家长自己上传的，不看孩子自传与错题。 */
export function parentUploadRole(viewer) {
  if (!viewer) return '';
  if (viewer.isAdmin) return 'parent';
  if (viewer.isGuardian) return 'guardian';
  return '';
}

export function requestedScope(req, viewer) {
  const scopeType = clean(req.query?.scopeType, 20) || 'global';
  const scopeId = clean(req.query?.scopeId, 160);
  if (scopeType === 'global') return { scopeType: 'global', scopeId: '' };
  if (scopeType === 'student' && viewer?.isLearner) {
    return { scopeType: 'student', scopeId: viewer.learnerId };
  }
  if (scopeType === 'student' && viewer?.isAdmin) {
    const learner = learnerById(scopeId);
    if (learner && (learner.tenant_id || DEFAULT_TENANT_ID) === viewer.tenantId) {
      return { scopeType: 'student', scopeId: learner.id };
    }
  }
  return { scopeType: 'global', scopeId: '' };
}
