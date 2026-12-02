import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-teacher-auth-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

function throwsCode(fn, code, label) {
  try { fn(); } catch (e) {
    ok(e.code === code, label, `${e.code}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

const { db } = await import('../server/src/db.js');
const { seedAiTeachers } = await import('../server/src/aiTeachers.js');
const {
  applyStageSwitch, backfillLearnerAiTeachers, ensureLearnerAiTeachers, isTeacherAuthorized,
  learnerEnabledSubjects, listLearnerAiTeachers, pickAuthorizedTeacher, saveLearnerAssignments,
  setLearnerSubjectTeachers, stageChangeFor,
} = await import('../server/src/learnerAiTeachers.js');

const now = new Date().toISOString();
try {
  seedAiTeachers();
  const subjectRows = db.prepare('SELECT * FROM ai_teacher_skills WHERE subject=? AND stage=? AND enabled=1').all('数学', 'primary_low');
  ok(subjectRows.length >= 1, '内置数学低年级老师已存在');

  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,subjects,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run('lrn_auth', '小明', '小', '一年级', '上', '人教版', JSON.stringify([{ key: '语文', label: '语文', on: true }, { key: '数学', label: '数学', on: true }]), now);
  let learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_auth');
  ok(learnerEnabledSubjects(learner).join(',') === '语文,数学', '读取孩子已开启学科');

  const out = ensureLearnerAiTeachers(learner);
  ok(out.subjects.length === 2, '每个已开启学科都有授权分组');
  ok(out.subjects.every((item) => item.teachers.length >= 1), '默认每学科至少 1 位老师');
  ok(out.subjects.every((item) => item.teachers[0].stage === 'primary_low'), '默认按当前学段分配');
  ok(db.prepare('SELECT COUNT(*) AS c FROM learner_ai_teachers WHERE learner_id=?').get('lrn_auth').c === 2, '默认授权落库');

  const math = out.subjects.find((item) => item.subject === '数学');
  ok(math.available.length >= 2, '可选老师包含跨学段候选');
  ok(math.available.some((teacher) => teacher.stageMatch), '候选标记当前学段');
  const second = math.available.find((teacher) => teacher.id !== math.teachers[0].id);
  const multi = listLearnerAiTeachers(learner);
  const updated = setLearnerSubjectTeachers('lrn_auth', '数学', [math.teachers[0].id, second.id]);
  ok(updated.subjects.find((item) => item.subject === '数学').teachers.length === 2, '同一学科可授权多位老师');
  ok(isTeacherAuthorized('lrn_auth', '数学', second.id), '新授权老师可校验');
  throwsCode(() => setLearnerSubjectTeachers('lrn_auth', '数学', []), 'teacher_required', '学科不能清空老师');
  throwsCode(() => setLearnerSubjectTeachers('lrn_auth', '英语', [second.id]), 'subject_not_enabled', '未开启学科不能授权');
  throwsCode(() => setLearnerSubjectTeachers('lrn_auth', '数学', [out.subjects.find((item) => item.subject === '语文').teachers[0].id]), 'teacher_subject_mismatch', '不能跨学科授权');

  const allStage = db.prepare("SELECT * FROM ai_teacher_skills WHERE subject='数学' AND stage='all' AND enabled=1").get();
  if (allStage) {
    const withAll = setLearnerSubjectTeachers('lrn_auth', '数学', [allStage.id]);
    ok(withAll.subjects.find((item) => item.subject === '数学').teachers.length === 1, '可授权全学段老师');
    ok(stageChangeFor(learner, '四年级') === null, '全学段老师覆盖新学段时不询问更换');
    setLearnerSubjectTeachers('lrn_auth', '数学', [math.teachers[0].id]);
  }

  ok(stageChangeFor(learner, '二年级') === null, '同学段变化不询问');
  const preview = stageChangeFor(learner, '四年级');
  ok(preview && preview.toStage === 'primary_high', '跨学段变化生成确认信息');
  ok(preview.changes.some((item) => item.subject === '数学'), '确认信息包含数学');
  ok(preview.defaultAction === 'switch' && preview.canKeep, '默认更换且允许保留');
  const kept = applyStageSwitch({ ...learner, grade: '四年级' }, 'keep');
  ok(kept.subjects.find((item) => item.subject === '数学').teachers[0].stage === 'primary_low', '选择保留则不更换老师');
  const switched = applyStageSwitch({ ...learner, grade: '四年级' }, 'switch');
  ok(switched.subjects.every((item) => item.teachers.every((teacher) => teacher.stage === 'primary_high' || teacher.stage === 'all')), '选择更换后使用新学段老师');

  learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_auth');
  const picked = pickAuthorizedTeacher(learner, '数学', '');
  ok(picked && picked.id, '可按学科取当前授权老师');
  ok(pickAuthorizedTeacher(learner, '数学', 'missing') === null, '未授权老师不能直接指定');
  const pickedExplicit = pickAuthorizedTeacher(learner, '数学', switched.subjects.find((item) => item.subject === '数学').teachers[0].id);
  ok(pickedExplicit?.id, '显式指定已授权老师可用');

  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_backfill', '小红', '小', '三年级', '上', '人教版', now);
  db.prepare('UPDATE learners SET subjects=? WHERE id=?').run(JSON.stringify([{ key: '数学', label: '数学', on: true }]), 'lrn_backfill');
  const count = backfillLearnerAiTeachers();
  ok(count >= 2, '启动补齐覆盖已有孩子');
  const backfilled = listLearnerAiTeachers(db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_backfill'));
  ok(backfilled.subjects.length === 1 && backfilled.subjects[0].teachers.length >= 1, '补齐的孩子也有老师授权');
  throwsCode(() => saveLearnerAssignments('lrn_auth', []), 'assignments_required', '空授权列表被拒绝');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
