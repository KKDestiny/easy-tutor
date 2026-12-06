import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner, ensurePairCode, requireParent, resetPairCode } from '../auth.js';
import { deploymentMode } from '../setup.js';
import { stageOfGrade } from '../aiTeachers.js';
import { parseAuditRange } from '../audit.js';
import {
  addSemesterGoal, addSemesterGoals, deleteSemesterGoal, generateSemesterDrafts, generateSemesterPlan,
  getSemesterPlan, updateSemesterGoal,
} from '../semesterPlan.js';
import {
  applyStageSwitch, ensureLearnerAiTeachers, listLearnerAiTeachers, saveLearnerAssignments,
  stageChangeFor,
} from '../learnerAiTeachers.js';
import { currentSchool, schoolById, visibleToAdmin } from '../school.js';
import {
  GRADES, SUBJECTS, applies, enabledSubjects, learnerSubjects, normalizeSubjectsForGrade,
  textbookVisibleTo,
} from '../subjects.js';
import { readingBooksForLearner } from '../reading.js';
import { learnerMediaScope } from '../mediaAccess.js';
import { specialForLearner, specialsForLearner } from '../specials.js';
import { aiAppsForLearner } from '../aiApps.js';
import {
  addUsage, normalizeUsageCategory, normalizeUsageLimits, resetUsage, usageHistory, usageSummary,
} from '../screenTime.js';
import {
  clearUsageMailNotices, notifyUsageExhausted, notifyUsageRequest,
} from '../mail.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth);

const parse = (l, withProfile = false) => {
  if (!l) return null;
  return {
    id: l.id, name: l.name, initial: l.initial, grade: l.grade, term: l.term,
    edition: l.edition, dailyLimit: l.daily_limit, usedMinutes: l.used_minutes,
    usageLimits: normalizeUsageLimits(l.usage_limits, l.daily_limit),
    avatar: l.avatar || '', disabled: Boolean(l.disabled),
    schoolId: l.school_id || 'school_default',
    gender: l.gender || '', birthday: l.birthday || '', nativePlace: l.native_place || '',
    ...(withProfile ? { aiProfile: l.ai_profile || '', groupId: l.group_id || '' } : {}),
    hours: JSON.parse(l.hours || '[]'), flags: JSON.parse(l.flags || '{}'),
    subjects: JSON.parse(l.subjects || '[]'),
  };
};

/** 该学习者当前可用的教材(年级一致、册次匹配或全一册、版本匹配、科目开启) */
function textbooksFor(learner, { onlyEnabled = true, grade = '', term = '' } = {}) {
  const scoped = {
    ...learner,
    grade: grade || learner.grade,
    term: term || learner.term,
  };
  const rows = db.prepare(
    'SELECT * FROM textbooks WHERE grade = ? AND archived=0 ORDER BY subject, term',
  ).all(scoped.grade);
  const enabled = new Set(enabledSubjects(scoped));
  const order = learnerSubjects(scoped).map((s) => s.key);
  const rank = (subject) => {
    const i = order.indexOf(subject);
    return i < 0 ? 99 : i;
  };
  return rows
    .filter((t) => (onlyEnabled ? enabled.has(t.subject) : true))
    .filter((t) => textbookVisibleTo(t, scoped))
    .sort((a, b) => rank(a.subject) - rank(b.subject) || a.term.localeCompare(b.term));
}

r.get('/', requireParent, (req, res) => {
  // 返回当前租户的学生（带 schoolId），支持 ?schoolId= 过滤；家庭空间只有家庭孩子。
  const schoolId = String(req.query.schoolId || '');
  const tenantId = tenantOf(req);
  const rows = schoolId
    ? db.prepare('SELECT * FROM learners WHERE tenant_id=? AND school_id=? ORDER BY sort, created_at').all(tenantId, schoolId)
    : db.prepare('SELECT * FROM learners WHERE tenant_id=? ORDER BY sort, created_at').all(tenantId);
  res.json(rows.map((l) => parse(l, true)));
});

/** 拖拽排序：按前端提交的 id 顺序写入 sort。 */
r.patch('/order', requireParent, (req, res) => {
  const ids = Array.isArray(req.body?.ids)
    ? [...new Set(req.body.ids.map((id) => String(id || '').trim()).filter(Boolean))]
    : [];
  if (!ids.length) return res.status(400).json({ error: 'bad_request', message: '排序列表不能为空' });
  if (ids.length > 500) return res.status(400).json({ error: 'bad_request', message: '排序列表过长' });
  const marks = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM learners WHERE id IN (${marks})`).all(...ids);
  if (rows.length !== ids.length || rows.some((row) => !visibleToAdmin(row, tenantOf(req)))) {
    return res.status(404).json({ error: 'not_found', message: '包含不存在或不可见的学习者' });
  }
  try {
    db.exec('BEGIN');
    const update = db.prepare('UPDATE learners SET sort=? WHERE id=?');
    ids.forEach((id, index) => update.run(index + 1, id));
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'reorder_failed', message: e.message || '排序保存失败' });
  }
  logEvent({ actor: 'parent', type: 'learner.reorder', payload: { ids } });
  res.json({ ok: true });
});

r.post('/', requireParent, (req, res) => {
  const { name, grade, dailyLimit = 30, usageLimits } = req.body || {};
  if (!name || !grade) return res.status(400).json({ error: 'name_and_grade_required' });
  const gradeDef = GRADES.find((item) => item.key === String(grade));
  if (!gradeDef) return res.status(400).json({ error: 'bad_grade', message: '请选择有效年级' });
  const tenantId = tenantOf(req);
  // 学校空间显式指定所属学校；家庭空间回退到内置家庭学校。
  const school = schoolById(req.body?.schoolId) || currentSchool();
  if (!school) return res.status(400).json({ error: 'bad_school', message: '请选择所属学校' });
  const groupId = String(req.body?.groupId || '').trim();
  if (groupId && !db.prepare('SELECT 1 FROM learner_groups WHERE id=? AND school_id=? AND tenant_id=?').get(groupId, school.id, tenantId)) {
    return res.status(400).json({ error: 'bad_group', message: '班级不存在或不属于该学校' });
  }
  const term = req.body?.term === '下' || req.body?.term === '下学期' ? '下' : '上';
  const edition = gradeDef.n === 0 ? '通用' : (String(req.body?.edition || '人教版').trim().slice(0, 20) || '人教版');
  const subjects = SUBJECTS.filter((subject) => applies(subject, gradeDef.n))
    .map((subject) => ({ key: subject.key, label: subject.label, icon: '', on: true }));
  const id = 'l' + uid().slice(0, 8);
  const limits = normalizeUsageLimits(usageLimits, Number(dailyLimit) || 30);
  const sort = Number(db.prepare(
    'SELECT COALESCE(MAX(sort),0) AS s FROM learners WHERE school_id=? AND tenant_id=?',
  ).get(school.id, tenantId).s || 0) + 1;
  db.prepare(
    `INSERT INTO learners(id,group_id,tenant_id,name,initial,grade,term,edition,daily_limit,used_minutes,usage_limits,hours,flags,subjects,school_id,sort,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, groupId, tenantId, String(name), String(name).slice(0, 1), String(grade), term, edition,
    Number(dailyLimit) || 30, 0, JSON.stringify(limits), JSON.stringify(['16:30', '21:00']),
    JSON.stringify({ search: false, approve: true, hours: true, im: false }),
    JSON.stringify(subjects),
    school.id,
    sort,
    nowIso(),
  );
  const created = db.prepare('SELECT * FROM learners WHERE id = ?').get(id);
  ensureLearnerAiTeachers(created);
  logEvent({ learnerId: id, actor: 'parent', type: 'learner.create', payload: { name, grade, term, edition, groupId, schoolId: school.id } });
  res.status(201).json(parse(created, true));
});

r.get('/:id', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  res.json(parse(learner, req.session.role === 'parent'));
});

function auditDevice(ua) {
  const text = String(ua || '');
  if (!text) return '孩子端';
  const browser = /Edg\//i.test(text) ? 'Edge' : /Chrome\//i.test(text) ? 'Chrome' : /Safari\//i.test(text) ? 'Safari' : /Firefox\//i.test(text) ? 'Firefox' : '浏览器';
  const device = /iPad/i.test(text) ? 'iPad' : /iPhone/i.test(text) ? 'iPhone' : /Android/i.test(text) ? 'Android' : /Windows/i.test(text) ? 'Windows' : /Macintosh/i.test(text) ? 'Mac' : '设备';
  return `${browser} · ${device}`;
}

function auditLabel(type) {
  if (type === 'auth.learner.login') return '登录成功';
  if (type === 'auth.learner.login_failed') return '登录失败';
  if (type === 'learner.ai_teachers.save') return 'AI 老师授权';
  if (type === 'learner.ai_teachers.stage_switch') return 'AI 老师学段切换';
  if (type === 'learner.usage.reset') return '重置使用时长';
  if (type === 'learner.update') return '资料或设置更新';
  if (type === 'message.parent.send') return '家长留言';
  return type;
}

r.get('/:id/audit', requireParent, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT id FROM learners WHERE id=?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const status = ['success', 'failed'].includes(String(req.query.status)) ? String(req.query.status) : 'all';
  const range = parseAuditRange(req.query.from, req.query.to);

  const clauses = [
    'learner_id=?',
    `(type LIKE 'auth.learner.%' OR type IN
      ('learner.update','learner.ai_teachers.save','learner.ai_teachers.stage_switch','learner.usage.reset','message.parent.send'))`,
  ];
  const params = [learner.id];
  if (range.from) { clauses.push('created_at >= ?'); params.push(range.from); }
  if (range.to) { clauses.push('created_at <= ?'); params.push(range.to); }
  if (status === 'failed') clauses.push("type='auth.learner.login_failed'");
  if (status === 'success') clauses.push("type<>'auth.learner.login_failed'");
  const where = `WHERE ${clauses.join(' AND ')}`;

  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM events ${where}`).get(...params).c) || 0;
  const rows = db.prepare(
    `SELECT id,type,payload,created_at FROM events
      ${where}
      ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset);
  res.json({
    total,
    limit,
    offset,
    from: range.from,
    to: range.to,
    items: rows.map((row) => {
      const payload = (() => { try { return JSON.parse(row.payload || '{}'); } catch { return {}; } })();
      const failed = row.type === 'auth.learner.login_failed';
      return {
        id: row.id,
        type: row.type,
        label: auditLabel(row.type),
        status: failed ? 'failed' : 'success',
        ip: payload.ip || '',
        device: auditDevice(payload.ua),
        reason: payload.reason || '',
        createdAt: row.created_at,
      };
    }),
  });
});

r.get('/:id/plan', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  try {
    res.json(getSemesterPlan(learner, { grade: req.query.grade, term: req.query.term }));
  } catch (e) {
    res.status(400).json({ error: e.code || 'plan_failed', message: e.message });
  }
});

r.post('/:id/plan/goals', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  try {
    res.status(201).json(addSemesterGoal(learner, req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.code || 'goal_failed', message: e.message });
  }
});

r.patch('/:id/plan/goals/:goalId', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  try {
    res.json(updateSemesterGoal(learner, req.params.goalId, req.body || {}));
  } catch (e) {
    res.status(e.code === 'goal_not_found' ? 404 : 400).json({ error: e.code || 'goal_failed', message: e.message });
  }
});

r.delete('/:id/plan/goals/:goalId', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  try {
    res.json(deleteSemesterGoal(learner, req.params.goalId, { grade: req.query.grade, term: req.query.term }));
  } catch (e) {
    res.status(e.code === 'goal_not_found' ? 404 : 400).json({ error: e.code || 'goal_failed', message: e.message });
  }
});

r.post('/:id/plan/goals/bulk', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  try {
    res.status(201).json(addSemesterGoals(learner, {
      goals: req.body?.goals,
      replacePending: req.body?.replacePending,
      grade: req.body?.grade,
      term: req.body?.term,
    }));
  } catch (e) {
    res.status(400).json({ error: e.code || 'goals_failed', message: e.message });
  }
});

r.post('/:id/plan/ai/preview', requireParent, async (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  try {
    res.json(await generateSemesterDrafts(learner, {
      brief: req.body?.brief,
      grade: req.body?.grade,
      term: req.body?.term,
    }));
  } catch (e) {
    res.status(500).json({ error: e.code || 'plan_ai_failed', message: e.message });
  }
});

r.post('/:id/plan/ai', requireParent, async (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  try {
    res.json(await generateSemesterPlan(learner, {
      brief: req.body?.brief,
      grade: req.body?.grade,
      term: req.body?.term,
    }));
  } catch (e) {
    res.status(500).json({ error: e.code || 'plan_ai_failed', message: e.message });
  }
});

r.get('/:id/ai-teachers', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  ensureLearnerAiTeachers(learner);
  res.json(listLearnerAiTeachers(learner));
});

r.put('/:id/ai-teachers', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!visibleToAdmin(learner, tenantOf(req))) return res.status(404).json({ error: 'not_found' });
  try {
    const out = saveLearnerAssignments(learner.id, req.body?.assignments);
    logEvent({
      learnerId: learner.id, actor: 'parent', type: 'learner.ai_teachers.save',
      payload: { assignments: (req.body?.assignments || []).map((item) => ({ subject: item?.subject, count: item?.teacherIds?.length || 0 })) },
    });
    res.json(out);
  } catch (e) {
    res.status(400).json({ error: e.code || 'save_failed', message: e.message });
  }
});

r.post('/:id/ai-teachers/stage-switch', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!visibleToAdmin(learner, tenantOf(req))) return res.status(404).json({ error: 'not_found' });
  const action = req.body?.action === 'keep' ? 'keep' : 'switch';
  try {
    const out = applyStageSwitch(learner, action);
    logEvent({
      learnerId: learner.id, actor: 'parent', type: 'learner.ai_teachers.stage_switch',
      payload: { action, stage: stageOfGrade(learner.grade) },
    });
    res.json({ ...out, action });
  } catch (e) {
    res.status(400).json({ error: e.code || 'stage_switch_failed', message: e.message });
  }
});

/** 孩子端上报主动使用秒数；单纯打开页面不会增加任何分类时长。 */
r.post('/:id/heartbeat', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const category = normalizeUsageCategory(req.body?.category);
  const seconds = Number(req.body?.seconds) || 0;
  const learnerReport = category && seconds > 0
    && req.session.role === 'learner' && req.session.learner_id === learner.id;
  let summary;
  if (learnerReport) {
    summary = addUsage(db, learner.id, category, seconds);
  } else {
    summary = usageSummary(db, learner.id);
  }
  const categoryInfo = summary?.categories?.find((item) => item.key === category);
  if (learnerReport && categoryInfo?.blocked) {
    notifyUsageExhausted({
      learner, category, categoryInfo, date: summary.date,
    }).catch((e) => console.warn(`[mail] 用量耗尽通知发送失败: ${e.message}`));
  }
  const usedMinutes = Math.floor((summary?.totalUsedSeconds || 0) / 60);
  res.json({
    ...summary,
    usedMinutes,
    dailyLimit: Number(learner.daily_limit) || 30,
    remaining: Math.max(0, (Number(learner.daily_limit) || 30) - usedMinutes),
    blocked: Boolean(summary?.categories?.some((item) => item.blocked)),
  });
});

r.get('/:id/usage', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const summary = usageSummary(db, req.params.id);
  if (!summary) return res.status(404).json({ error: 'not_found' });
  res.json(summary);
});

r.get('/:id/usage/history', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const history = usageHistory(db, req.params.id, {
    days: req.query.days,
    endDate: req.query.endDate,
  });
  if (!history) return res.status(404).json({ error: 'not_found' });
  res.json(history);
});

r.post('/:id/usage/reset', requireParent, (req, res) => {
  const learner = db.prepare('SELECT id FROM learners WHERE id = ?').get(req.params.id);
  if (!visibleToAdmin(learner, tenantOf(req))) return res.status(404).json({ error: 'not_found' });
  const category = normalizeUsageCategory(req.body?.category);
  const summary = resetUsage(db, learner.id, category);
  clearUsageMailNotices(learner.id, category);
  logEvent({
    learnerId: learner.id, actor: 'parent', type: 'learner.usage.reset',
    payload: { category: category || 'all' },
  });
  res.json(summary);
});

/** 孩子申请更多时间：只允许孩子本人、且该模块确实已耗尽。 */
r.post('/:id/usage/request', async (req, res) => {
  if (req.session.role !== 'learner' || req.session.learner_id !== req.params.id) {
    return res.status(403).json({ error: 'forbidden', message: '只有孩子本人可以申请加时' });
  }
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const category = normalizeUsageCategory(req.body?.category);
  if (!category) return res.status(400).json({ error: 'bad_category', message: '使用模块不正确' });
  const summary = usageSummary(db, learner.id);
  const categoryInfo = summary?.categories?.find((item) => item.key === category);
  if (!categoryInfo?.blocked) {
    return res.status(400).json({ error: 'not_blocked', message: '这个模块今天还没有用完' });
  }
  try {
    const out = await notifyUsageRequest({
      learner, category, categoryInfo, minutes: req.body?.minutes,
    });
    res.json({ ok: true, ...out });
  } catch (e) {
    const notConfigured = e.status === 400;
    res.status(e.status || 502).json({
      error: notConfigured ? 'mail_not_configured' : 'mail_failed',
      message: notConfigured
        ? '家长还没有配置邮件通知，暂时无法发送申请'
        : '加时申请邮件发送失败，请稍后再试',
    });
  }
});

r.patch('/:id', requireParent, (req, res) => {
  const cur = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!visibleToAdmin(cur, tenantOf(req))) {
    return res.status(404).json({ error: 'not_found' });
  }
  const { dailyLimit, usageLimits, hours, flags, subjects, term, edition, grade, disabled, avatar, aiProfile, groupId, schoolId, gender, birthday, nativePlace } = req.body || {};
  if (term && !['上', '下'].includes(term)) return res.status(400).json({ error: 'bad_term' });
  const nextGradeDef = grade ? GRADES.find((g) => g.key === grade) : GRADES.find((g) => g.key === cur.grade);
  if (!nextGradeDef) return res.status(400).json({ error: 'bad_grade' });
  const curGradeDef = GRADES.find((g) => g.key === cur.grade);
  const crossingPreschool = grade != null && Boolean(curGradeDef?.n === 0) !== Boolean(nextGradeDef.n === 0);
  const nextEdition = nextGradeDef.n === 0
    ? '通用'
    : (crossingPreschool && edition == null ? '人教版' : (edition || cur.edition));
  let nextSubjects;
  if (grade != null && grade !== cur.grade && nextGradeDef.n >= 7) {
    // 升入初中/高中或初高中内部换年级时，按新年级课程表整理科目；
    // 保留仍适用科目的开关状态，移除科学、道德与法治等非本学段科目。
    nextSubjects = JSON.stringify(normalizeSubjectsForGrade(
      subjects != null ? subjects : cur.subjects,
      nextGradeDef.n,
    ));
  } else if (subjects != null) {
    nextSubjects = JSON.stringify(subjects);
  } else if (crossingPreschool) {
    nextSubjects = JSON.stringify(SUBJECTS.filter((item) => applies(item, nextGradeDef.n)).map((item) => ({ key: item.key, label: item.label, icon: '', on: true })));
  } else {
    nextSubjects = cur.subjects;
  }
  // 支持调整学生所属学校；换校后原班级若不属于新学校则自动移出。
  const nextSchool = schoolId != null ? schoolById(schoolId) : null;
  if (schoolId != null && !nextSchool) {
    return res.status(400).json({ error: 'bad_school', message: '学校不存在' });
  }
  const targetSchoolId = nextSchool ? nextSchool.id : (cur.school_id || 'school_default');
  const nextGroupId = groupId == null ? (cur.group_id || '') : String(groupId).trim();
  if (nextGroupId && !db.prepare('SELECT 1 FROM learner_groups WHERE id=? AND school_id=?').get(nextGroupId, targetSchoolId)) {
    return res.status(400).json({ error: 'bad_group', message: '班级不存在或不属于该学校' });
  }
  let nextAvatar = cur.avatar || '';
  if (avatar != null) {
    const value = String(avatar);
    if (value && (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > 2_400_000)) {
      return res.status(400).json({ error: 'bad_request', message: '头像格式不正确或文件过大' });
    }
    nextAvatar = value;
  }
  const nextProfile = aiProfile == null ? (cur.ai_profile || '') : String(aiProfile).slice(0, 4000);
  const nextGender = gender == null ? (cur.gender || '') : String(gender).trim();
  if (nextGender && !['男', '女'].includes(nextGender)) {
    return res.status(400).json({ error: 'bad_gender', message: '性别取值不正确' });
  }
  const nextBirthday = birthday == null ? (cur.birthday || '') : String(birthday).trim();
  if (nextBirthday && !/^\d{4}-\d{2}-\d{2}$/.test(nextBirthday)) {
    return res.status(400).json({ error: 'bad_birthday', message: '出生日期格式应为 YYYY-MM-DD' });
  }
  const nextNativePlace = nativePlace == null ? (cur.native_place || '') : String(nativePlace).trim().slice(0, 40);
  const nextDisabled = disabled == null ? cur.disabled : (disabled ? 1 : 0);
  const nextUsageLimits = usageLimits == null
    ? (cur.usage_limits || '{}')
    : JSON.stringify(normalizeUsageLimits(usageLimits, cur.daily_limit));
  db.prepare(
    'UPDATE learners SET daily_limit=?, usage_limits=?, hours=?, flags=?, subjects=?, term=?, edition=?, grade=?, disabled=?, avatar=?, gender=?, birthday=?, native_place=?, ai_profile=?, group_id=?, school_id=? WHERE id=?',
  ).run(
    dailyLimit != null ? Number(dailyLimit) : cur.daily_limit,
    nextUsageLimits,
    hours ? JSON.stringify(hours) : cur.hours,
    flags ? JSON.stringify(flags) : cur.flags,
    nextSubjects,
    term || cur.term,
    nextEdition,
    grade || cur.grade,
    nextDisabled,
    nextAvatar,
    nextGender,
    nextBirthday,
    nextNativePlace,
    nextProfile,
    nextGroupId,
    targetSchoolId,
    req.params.id,
  );
  if (nextDisabled) {
    // 只踢下线，不删配对码：停用是暂时的，启用后原配对码、家长查看码继续有效。
    db.prepare("DELETE FROM sessions WHERE role='learner' AND learner_id=?").run(req.params.id);
  }
  const { avatar: changedAvatar, aiProfile: changedProfile, ...safeBody } = req.body || {};
  logEvent({
    learnerId: req.params.id,
    actor: 'parent',
    type: 'learner.update',
    payload: {
      ...safeBody,
      ...(changedAvatar !== undefined ? { avatarChanged: Boolean(nextAvatar) } : {}),
      ...(changedProfile !== undefined ? { aiProfileChars: nextProfile.length } : {}),
    },
  });
  const updated = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  ensureLearnerAiTeachers(updated);
  const stageChange = grade ? stageChangeFor(cur, grade) : null;
  res.json({ ...parse(updated, true), stageChange });
});

r.delete('/:id', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!visibleToAdmin(learner, tenantOf(req))) {
    return res.status(404).json({ error: 'not_found' });
  }
  db.prepare("DELETE FROM sessions WHERE role='learner' AND learner_id=?").run(req.params.id);
  db.prepare("DELETE FROM media_grants WHERE target_type='learner' AND target_id=?").run(req.params.id);
  db.prepare('DELETE FROM learner_school_teacher_notes WHERE learner_id=?').run(req.params.id);
  db.prepare('DELETE FROM learner_school_teachers WHERE learner_id=?').run(req.params.id);
  db.prepare('DELETE FROM learners WHERE id=?').run(req.params.id);
  logEvent({
    actor: 'parent',
    type: 'learner.delete',
    payload: { id: learner.id, name: learner.name },
  });
  res.json({ ok: true });
});

r.put('/:id/textbook-progress', requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner || !canAccessLearner(req, learner.id)) return res.status(404).json({ error: 'not_found' });
  const textbook = db.prepare('SELECT * FROM textbooks WHERE id=?').get(String(req.body?.textbookId || ''));
  if (!textbook) return res.status(404).json({ error: 'textbook_not_found' });
  const lessons = db.prepare('SELECT id,seq FROM lessons WHERE textbook_id=? ORDER BY seq').all(textbook.id);
  const completed = Math.max(0, Math.min(lessons.length, Math.round(Number(req.body?.completedLessons) || 0)));
  const now = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare(
      `DELETE FROM progress WHERE learner_id=?
        AND lesson_id IN (SELECT id FROM lessons WHERE textbook_id=?)`,
    ).run(learner.id, textbook.id);
    const insert = db.prepare(
      `INSERT INTO progress(learner_id,lesson_id,status,stars,updated_at) VALUES(?,?,'done',2,?)`,
    );
    for (const lesson of lessons.slice(0, completed)) insert.run(learner.id, lesson.id, now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'save_failed' });
  }
  logEvent({
    actor: 'parent', type: 'progress.manual_set',
    payload: { learnerId: learner.id, textbookId: textbook.id, completedLessons: completed, totalLessons: lessons.length },
  });
  res.json({
    ok: true, textbookId: textbook.id, completedLessons: completed, totalLessons: lessons.length,
  });
});

r.get('/:id/curriculum', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });

  const out = textbooksFor(learner, {
    grade: String(req.query.grade || '').trim(),
    term: req.query.term === '下' ? '下' : (req.query.term === '上' ? '上' : ''),
  }).map((t) => {
    const lessons = db.prepare(
      `SELECT l.*, p.status AS progress FROM lessons l
         LEFT JOIN progress p ON p.lesson_id = l.id AND p.learner_id = ?
        WHERE l.textbook_id = ? ORDER BY l.seq`,
    ).all(learner.id, t.id);
    const done = lessons.filter((l) => l.progress === 'done').length;
    return {
      id: t.id, subject: t.subject, title: t.title, version: t.version,
      grade: t.grade, term: t.term, edition: t.edition,
      totalLessons: t.total_lessons,
      doneLessons: done,
      units: JSON.parse(t.toc).map((u) => u.u),
      lessons: lessons.map((l) => ({
        id: l.id, unit: l.unit, no: l.no, title: l.title,
        pageFrom: l.page_from, pageTo: l.page_to, seq: l.seq,
        done: l.progress === 'done',
      })),
    };
  });
  res.json(out);
});

r.get('/:id/today', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = parse(db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id));
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const today = new Date().toISOString().slice(0, 10);
  const doneToday = (type) => Boolean(db.prepare(
    "SELECT 1 FROM events WHERE learner_id=? AND type=? AND created_at LIKE ? LIMIT 1",
  ).get(req.params.id, type, `${today}%`));

  const doneLessonEvent = db.prepare(
    "SELECT payload FROM events WHERE learner_id=? AND type='lesson.checkin' AND created_at LIKE ? ORDER BY created_at DESC LIMIT 1",
  ).get(req.params.id, `${today}%`);
  const doneLessonId = doneLessonEvent ? JSON.parse(doneLessonEvent.payload || '{}').lessonId : null;

  function firstUnfinishedInTextbook(textbookId) {
    return db.prepare(
      `SELECT l.*, t.title AS book_title, t.subject, t.term AS book_term
         FROM lessons l JOIN textbooks t ON t.id = l.textbook_id
        WHERE t.id = ?
          AND NOT EXISTS (SELECT 1 FROM progress p WHERE p.lesson_id = l.id AND p.learner_id = ?)
        ORDER BY l.seq LIMIT 1`,
    ).get(textbookId, req.params.id);
  }

  let nextLesson = null;
  if (doneLessonId) {
    nextLesson = db.prepare(
      `SELECT l.*, t.title AS book_title, t.subject, t.term AS book_term
         FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
    ).get(doneLessonId);
  } else {
    for (const t of textbooksFor(learner)) {
      const l = firstUnfinishedInTextbook(t.id);
      if (l) { nextLesson = l; break; }
    }
  }

  const due = db.prepare(
    "SELECT COUNT(*) AS c FROM questions WHERE learner_id = ? AND (due_at IS NULL OR due_at <= ?)",
  ).get(req.params.id, nowIso()).c;

  const doneReadEvent = db.prepare(
    "SELECT payload FROM events WHERE learner_id=? AND type='reading.chapter' AND created_at LIKE ? ORDER BY created_at DESC LIMIT 1",
  ).get(req.params.id, `${today}%`);
  const doneRead = doneReadEvent ? JSON.parse(doneReadEvent.payload || '{}') : null;
  const bandBooks = readingBooksForLearner(req.params.id);
  const book = (doneRead && bandBooks.find((b) => b.id === doneRead.bookId))
    || bandBooks.find((b) => b.status === 'ready' && (Number(b.progress_chapter) || 0) < (Number(b.total) || 0))
    || null;

  const tasks = [];
  if (nextLesson) {
    tasks.push({
      type: 'book', done: doneToday('lesson.checkin'),
      title: `${nextLesson.subject} · ${nextLesson.title}`,
      sub: `${nextLesson.book_title} · ${nextLesson.page_from}-${nextLesson.page_to} · 约 ${learner.grade.includes('一') ? 12 : 25} 分钟`,
      lessonId: nextLesson.id, view: 'book',
    });
  }
  const practiceDone = doneToday('practice.completed');
  if (due > 0 || practiceDone) {
    tasks.push({
      type: 'practice', done: practiceDone,
      title: practiceDone && due === 0 ? '复习打卡(已完成)' : `复习打卡 ${due} 题`,
      sub: '间隔复习自动排期 · 答错的题会更早再来', view: 'practice',
    });
  }
  const readingDone = doneToday('reading.chapter');
  const readCount = Number(book?.progress_chapter) || 0;
  const readTotal = Number(book?.total) || 0;
  if (book && (readCount < readTotal || readingDone)) {
    const chap = readingDone ? (doneRead?.chapter || readCount) : readCount + 1;
    tasks.push({
      type: 'reading', done: readingDone,
      title: `课外阅读 ${learner.grade.includes('一') ? 10 : 20} 分钟`,
      sub: `${book.title} 第 ${chap} 章 · ${book.mode}`,
      bookId: book.id, view: 'shelf',
    });
  }

  const done = tasks.filter((t) => t.done).length;
  res.json({
    learner,
    tasks,
    banner: { done, total: tasks.length, allDone: tasks.length > 0 && done === tasks.length },
    progress: textbooksFor(learner).map((t) => {
      const done = db.prepare(
        'SELECT COUNT(*) AS c FROM progress WHERE learner_id=? AND lesson_id IN (SELECT id FROM lessons WHERE textbook_id=?)',
      ).get(learner.id, t.id).c;
      return { subject: t.subject, term: t.term, done, total: t.total_lessons };
    }),
  });
});

r.get('/:id/ai-apps', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  res.json(aiAppsForLearner());
});

r.get('/:id/specials', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  res.json(specialsForLearner(req.params.id));
});

/** 孩子页「可学内容」总览：当前教材、可读课外书、授权影音、可做专项。 */
r.get('/:id/content-overview', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });

  const textbooks = (() => {
    // 内容总览按「全部年级」收集：孩子年龄越大积累越多，高三后可见学龄前到高三的全部教材。
    const enabledSet = new Set(enabledSubjects(learner));
    return db.prepare('SELECT * FROM textbooks WHERE archived=0 ORDER BY grade, subject, term').all()
      .filter((t) => enabledSet.has(t.subject))
      .map((t) => {
        const done = db.prepare(
          'SELECT COUNT(*) AS c FROM progress WHERE learner_id=? AND lesson_id IN (SELECT id FROM lessons WHERE textbook_id=?)',
        ).get(learner.id, t.id).c;
        return {
          id: t.id, subject: t.subject, title: t.title, edition: t.edition,
          grade: t.grade, term: t.term, totalLessons: t.total_lessons, doneLessons: done,
        };
      });
  })();

  const books = readingBooksForLearner(learner.id).map((b) => {
    const chapters = JSON.parse(b.chapters || '[]');
    return {
      id: b.id, title: b.title, author: b.author || '', band: b.band,
      groupId: b.group_id || '',
      totalChapters: Number(b.total) || chapters.length,
      progressChapter: Number(b.progress_chapter) || 0,
    };
  });

  const readingGroups = db.prepare("SELECT id, name, parent_id, stage FROM media_groups WHERE kind='reading'").all()
    .map((g) => ({ id: g.id, name: g.name, parentId: g.parent_id || '', band: g.stage || '' }));

  const scope = learnerMediaScope(learner.id);
  const mediaGroupRows = db.prepare("SELECT id, kind, name, parent_id FROM media_groups WHERE kind IN ('music','video') ORDER BY kind, name").all();
  const mediaGroupMap = new Map(mediaGroupRows.map((g) => [g.id, g]));
  const visibleGroupIds = new Set(scope.groupIds);
  for (const gid of scope.grantedGroupIds) {
    let cur = gid;
    let guard = 0;
    while (cur && mediaGroupMap.has(cur) && guard < 50) {
      visibleGroupIds.add(cur);
      cur = mediaGroupMap.get(cur).parent_id;
      guard += 1;
    }
  }
  const mediaItems = db.prepare("SELECT id, kind, title, group_id, duration FROM media_items WHERE kind IN ('music','video') ORDER BY title").all()
    .filter((row) => scope.itemIds.has(row.id) || (row.group_id && visibleGroupIds.has(row.group_id)));
  const media = { music: [], video: [] };
  for (const row of mediaItems) {
    const item = { id: row.id, title: row.title, groupId: row.group_id || '', duration: row.duration || 0 };
    if (row.kind === 'music') media.music.push(item);
    else media.video.push(item);
  }
  const mediaGroups = mediaGroupRows
    .filter((g) => visibleGroupIds.has(g.id))
    .map((g) => ({ id: g.id, kind: g.kind, name: g.name, parentId: g.parent_id || '' }));

  const specials = specialsForLearner(learner.id).map((m) => ({
    id: m.id, title: m.title, category: m.category, level: m.level, done: Boolean(m.done),
  }));

  res.json({
    learner: { id: learner.id, grade: learner.grade, term: learner.term, edition: learner.edition },
    textbooks, books, readingGroups, mediaGroups, media, specials,
  });
});

r.post('/:id/specials/:moduleId/complete', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const module = specialForLearner(req.params.id, req.params.moduleId);
  if (!module) return res.status(404).json({ error: 'not_found', message: '这个专项不在孩子当前学段' });
  db.prepare(
    `INSERT INTO special_progress(learner_id,module_id,status,updated_at)
     VALUES(?,?,?,?)
     ON CONFLICT(learner_id,module_id) DO UPDATE SET status=excluded.status, updated_at=excluded.updated_at`,
  ).run(req.params.id, module.id, 'done', nowIso());
  logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'special.complete', payload: { moduleId: module.id, title: module.title } });
  res.json({ ok: true, module: specialForLearner(req.params.id, module.id) });
});

function pairCodeFor(req, res, { reset = false } = {}) {
  const learner = db.prepare('SELECT id, disabled, school_id, name FROM learners WHERE id = ?').get(req.params.id);
  if (!visibleToAdmin(learner, tenantOf(req))) {
    return res.status(404).json({ error: 'not_found' });
  }
  if (learner.disabled) {
    return res.status(409).json({ error: 'learner_disabled', message: '学习者已禁用，请先启用账号' });
  }
  const kind = (reset ? req.body?.kind : req.query?.kind) === 'guardian' ? 'guardian' : 'learner';
  if (kind === 'guardian' && deploymentMode() !== 'school') {
    return res.status(403).json({ error: 'mode_forbidden', message: '当前系统为家庭模式，未启用家长查看' });
  }
  const out = reset ? resetPairCode(learner.id, kind) : ensurePairCode(learner.id, kind);
  if (out.created) {
    logEvent({
      learnerId: learner.id, actor: 'parent', type: reset ? 'pair.reset' : 'pair.issue',
      payload: { kind, name: learner.name, persistent: true },
    });
  }
  res.json(out);
}

/** 读取长期配对码；不存在才创建，不会因为刷新或打开孩子端而变化。 */
r.get('/:id/pair-code', requireParent, (req, res) => pairCodeFor(req, res));

/** 家长主动重置配对码，旧码立即失效。 */
r.post('/:id/pair-code', requireParent, (req, res) => pairCodeFor(req, res, { reset: true }));

export default r;
