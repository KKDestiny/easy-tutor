import { Router } from 'express';
import { applyModeDb, db, logEvent, logSystemEvent, setSystemSetting } from '../db.js';
import {
  adminNickname, adminUsername, auth, checkParentLogin, checkStaffLogin, consumePairCode, createSession, requireParent,
} from '../auth.js';
import { deploymentMode, needsSetup } from '../setup.js';
import { adminView } from '../adminUsers.js';
import { normalizeUsageLimits } from '../screenTime.js';
import { visibleToAdmin } from '../school.js';
import { tenantOf } from '../tenant.js';

const r = Router();

const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().slice(0, 80);

/** 教师与家长查看属于学校模式的用户层级，家庭模式部署没有这些角色。 */
function requireSchoolMode(res) {
  if (deploymentMode() === 'school') return true;
  res.status(403).json({ error: 'mode_forbidden', message: '当前系统为家庭模式，未启用教师与家长查看' });
  return false;
}

const uaOf = (req) => String(req.headers?.['user-agent'] || '').slice(0, 300);

const publicLearner = (l) => ({
  id: l.id, name: l.name, initial: l.initial, grade: l.grade, term: l.term, edition: l.edition,
  avatar: l.avatar || '', disabled: Boolean(l.disabled),
  dailyLimit: l.daily_limit, usedMinutes: l.used_minutes,
  usageLimits: normalizeUsageLimits(l.usage_limits, l.daily_limit),
  hours: JSON.parse(l.hours || '[]'), flags: JSON.parse(l.flags || '{}'),
  subjects: JSON.parse(l.subjects || '[]'),
});

r.post('/pair', (req, res) => {
  const pair = consumePairCode(req.body?.code, 'learner');
  if (!pair) {
    logEvent({ actor: 'system', type: 'auth.learner.login_failed', payload: { ip: ipOf(req) } });
    return res.status(400).json({ error: 'invalid_code' });
  }
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(pair.learner_id);
  if (!learner) {
    logEvent({ actor: 'system', type: 'auth.learner.login_failed', payload: { ip: ipOf(req) } });
    return res.status(400).json({ error: 'invalid_code' });
  }
  if (learner.disabled) {
    logEvent({ learnerId: learner.id, actor: 'system', type: 'auth.learner.login_failed', payload: { ip: ipOf(req), ua: uaOf(req), reason: 'disabled' } });
    return res.status(409).json({ error: 'learner_disabled', message: '学习者已禁用，请联系家长' });
  }
  const token = createSession('learner', learner.id);
  logEvent({ learnerId: learner.id, actor: 'learner', type: 'auth.learner.login', payload: { ip: ipOf(req), ua: uaOf(req), name: learner.name } });
  res.json({ token, role: 'learner', learner: publicLearner(learner) });
});

r.post('/guardian', (req, res) => {
  if (!requireSchoolMode(res)) return;
  const pair = consumePairCode(req.body?.code, 'guardian');
  if (!pair) {
    logEvent({ actor: 'system', type: 'auth.guardian.login_failed', payload: { ip: ipOf(req) } });
    return res.status(400).json({ error: 'invalid_code' });
  }
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(pair.learner_id);
  if (!learner) {
    logEvent({ actor: 'system', type: 'auth.guardian.login_failed', payload: { ip: ipOf(req) } });
    return res.status(400).json({ error: 'invalid_code' });
  }
  if (learner.disabled) {
    logEvent({ learnerId: learner.id, actor: 'system', type: 'auth.guardian.login_failed', payload: { ip: ipOf(req), reason: 'disabled' } });
    return res.status(409).json({ error: 'learner_disabled', message: '学生账号已停用' });
  }
  const token = createSession('guardian', learner.id);
  logEvent({ learnerId: learner.id, actor: 'guardian', type: 'auth.guardian.login', payload: { ip: ipOf(req), name: learner.name } });
  res.json({ token, role: 'guardian', learner: publicLearner(learner) });
});

r.post('/staff', (req, res) => {
  if (!requireSchoolMode(res)) return;
  const staff = checkStaffLogin(req.body?.username, req.body?.password);
  if (!staff) {
    logEvent({
      actor: 'system', type: 'auth.staff.login_failed',
      payload: { username: String(req.body?.username || '').slice(0, 40), ip: ipOf(req) },
    });
    return res.status(401).json({ error: 'wrong_credentials', message: '账号或密码不正确' });
  }
  const token = createSession(staff.role, null, staff.id);
  logEvent({
    actor: staff.role, type: 'auth.staff.login',
    payload: { staffId: staff.id, username: staff.username, role: staff.role, ip: ipOf(req) },
  });
  res.json({
    token,
    role: staff.role,
    staff: { id: staff.id, name: staff.name, username: staff.username, role: staff.role, schoolId: staff.school_id },
  });
});

/** 管理员随时切换家庭/学校空间：两个空间是两套独立数据库，切过去后按那边的数据运行。 */
r.post('/mode', auth, requireParent, (req, res) => {
  const target = req.body?.mode === 'school' ? 'school' : 'family';
  const current = deploymentMode();
  if (target !== current) {
    setSystemSetting('mode', target);
    applyModeDb(target);
    logEvent({ actor: 'parent', type: 'system.mode.switch', payload: { from: current, to: target } });
  }
  res.json({ ok: true, mode: target });
});

r.post('/parent', (req, res) => {
  if (needsSetup()) {
    return res.status(409).json({ error: 'setup_required', message: '首次使用请先完成初始化' });
  }
  const admin = checkParentLogin(req.body?.username, req.body?.password);
  if (!admin) {
    logSystemEvent({
      actor: 'system', type: 'auth.parent.login_failed',
      payload: { username: String(req.body?.username || '').slice(0, 40), ip: ipOf(req) },
    });
    return res.status(401).json({ error: 'wrong_credentials', message: '账号或密码不正确' });
  }
  const token = createSession('parent', null, admin.id);
  logSystemEvent({
    actor: 'parent', type: 'auth.parent.login',
    payload: { ip: ipOf(req), adminId: admin.id, username: admin.username },
  });
  res.json({ token, role: 'parent', user: adminView(admin) });
});

r.post('/switch', auth, requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(String(req.body?.learnerId || ''));
  if (!visibleToAdmin(learner, tenantOf(req))) {
    return res.status(404).json({ error: 'learner_not_found' });
  }
  if (learner.disabled) {
    return res.status(409).json({ error: 'learner_disabled', message: '学习者已禁用，请先在用户管理中启用' });
  }
  const token = createSession('learner', learner.id);
  logEvent({
    learnerId: learner.id, actor: 'parent', type: 'auth.learner.switch',
    payload: { name: learner.name, ip: ipOf(req) },
  });
  res.json({ token, role: 'learner', learner: publicLearner(learner) });
});

r.get('/me', auth, (req, res) => {
  if (req.session.role === 'parent') {
    return res.json({
      role: 'parent', mode: deploymentMode(),
      username: adminUsername(req), nickname: adminNickname(req),
      avatar: req.admin?.avatar || '', adminId: req.admin?.id || '',
      isPrimary: Boolean(req.admin?.is_primary),
    });
  }
  if (['teacher', 'researcher', 'auditor'].includes(req.session.role)) {
    if (!req.staff) return res.status(401).json({ error: 'staff_not_found' });
    return res.json({
      role: req.session.role,
      staff: {
        id: req.staff.id, name: req.staff.name, username: req.staff.username,
        role: req.staff.role, schoolId: req.staff.school_id,
      },
    });
  }
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.session.learner_id);
  if (!learner) return res.status(401).json({ error: 'learner_not_found' });
  res.json({ role: req.session.role === 'guardian' ? 'guardian' : 'learner', mode: deploymentMode(), learner: publicLearner(learner) });
});

r.post('/logout', auth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.session.token);
  res.json({ ok: true });
});

export default r;
