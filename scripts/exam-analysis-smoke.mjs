import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-exam-'));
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

const { db } = await import('../server/src/db.js');
const { analyzeExamHistory, buildExamAnalysis } = await import('../server/src/learning/index.js');

const exams = [
  { id: 'e1', title: '第一次月考', examDate: '2026-09-10', scores: [
    { subject: '数学', score: 70, fullScore: 100 },
    { subject: '英语', score: 90, fullScore: 100 },
  ] },
  { id: 'e2', title: '期中考试', examDate: '2026-10-20', scores: [
    { subject: '数学', score: 76, fullScore: 100 },
    { subject: '英语', score: 75, fullScore: 100 },
  ] },
  { id: 'e3', title: '第二次月考', examDate: '2026-11-25', scores: [
    { subject: '数学', score: 82, fullScore: 100 },
    { subject: '英语', score: 58, fullScore: 100 },
  ] },
];
const skills = [
  { skill: '20以内进位加法', subject: '数学', mastery: 0.35 },
  { skill: '单词拼写', subject: '英语', mastery: 0.45 },
  { skill: '阅读理解', subject: '语文', mastery: 0.8 },
];
const mistakes = [
  { subject: '英语', total: 6, open: 4 },
  { subject: '数学', total: 2, open: 1 },
];

try {
  const a = analyzeExamHistory({ exams, skills, mistakes });
  ok(a.coverage.exams === 3 && a.coverage.hasScores, '统计考试次数');
  ok(a.coverage.confidence === 'high', '多次考试且有知识点证据为高置信');
  ok(a.overall.latest.average === 70, '最近一次总平均为 70%', String(a.overall.latest.average));
  ok(a.overall.previous.average === 75.5, '上一次总平均为 75.5%');
  ok(a.overall.delta === -5.5 && a.overall.trend === 'down', '总平均下降趋势');
  ok(a.subjects[0].subject === '英语', '薄弱学科排在前面');
  ok(a.subjects[0].latest.percentage === 58 && a.subjects[0].trend === 'down', '英语最新 58% 且下降');
  const math = a.subjects.find((item) => item.subject === '数学');
  ok(math.latest.percentage === 82 && math.delta === 6, '数学最新 82%，较上次 +6');
  ok(math.weakSkills.some((item) => item.skill === '20以内进位加法'), '学科下带薄弱知识点');
  ok(a.findings.some((item) => item.kind === 'risk' && item.subject === '英语' && item.title.includes('及格')), '识别英语低于及格线');
  ok(a.findings.some((item) => item.kind === 'strength' && item.subject === '数学' && item.title.includes('进步')), '识别数学进步');
  ok(a.findings.some((item) => item.kind === 'risk' && item.subject === '英语' && item.title.includes('错题')), '识别英语错题积压');
  ok(a.weakSkills.length === 2 && a.weakSkills[0].skill === '20以内进位加法', '薄弱知识点按掌握度排序');
  ok(a.recommendations.some((text) => text.includes('英语')), '建议优先处理英语');
  ok(a.recommendations.some((text) => text.includes('20以内进位加法')), '建议包含薄弱知识点');
  ok(a.summary.includes('70%') && a.summary.includes('下降'), '摘要包含总分与趋势', a.summary);

  const single = analyzeExamHistory({ exams: [exams[0]], skills: [], mistakes: [] });
  ok(single.overall.delta === null && single.overall.trend === 'unknown', '单次考试不编造趋势');
  ok(single.coverage.confidence === 'medium', '单次考试为中置信');
  ok(single.findings.some((item) => item.kind === 'data' && item.title.includes('一次')), '单次考试提示数据不足');

  const empty = analyzeExamHistory({});
  ok(empty.coverage.hasScores === false && empty.coverage.confidence === 'low', '无成绩为低置信');
  ok(empty.findings.some((item) => item.kind === 'data'), '无成绩给出数据提示');
  ok(empty.recommendations.length === 1, '无成绩仍给一条下一步建议');

  const now = new Date().toISOString();
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_exam', '小明', '小', '三年级', '上', '人教版', now);
  const insertExam = db.prepare(
    `INSERT INTO exam_records(id,learner_id,grade,term,type,title,exam_date,parent_comment,teacher_comment,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const insertScore = db.prepare(
    'INSERT INTO exam_scores(id,exam_id,subject,score,full_score,note,sort) VALUES(?,?,?,?,?,?,?)',
  );
  insertExam.run('ex_db_1', 'lrn_exam', '三年级', '上', 'quiz', '单元测', '2026-09-15', '', '', now, now);
  insertScore.run('es_db_1', 'ex_db_1', '数学', 78, 100, '', 1);
  insertScore.run('es_db_2', 'ex_db_1', '语文', 88, 100, '', 2);
  insertExam.run('ex_db_2', 'lrn_exam', '三年级', '上', 'midterm', '期中', '2026-11-01', '', '', now, now);
  insertScore.run('es_db_3', 'ex_db_2', '数学', 66, 100, '', 1);
  insertScore.run('es_db_4', 'ex_db_2', '语文', 91, 100, '', 2);
  db.prepare(
    `INSERT INTO learner_skill_state(learner_id,skill,subject,mastery,confidence,evidence_count,correct_count,error_patterns,last_practiced_at,next_review_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('lrn_exam', '两位数乘法', '数学', 0.4, 0.6, 3, 1, '["calculation"]', now, now, now);
  db.prepare(
    'INSERT INTO mistake_books(id,learner_id,subject,grade,term,title,cover,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run('mb_exam', 'lrn_exam', '数学', '三年级', '上', '数学错题', '', now, now);
  db.prepare(
    `INSERT INTO mistake_entries(id,book_id,learner_id,question_id,stem,options,answer_idx,chosen_idx,explanation,note,wrong_count,mastered,last_wrong_at,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('me_exam', 'mb_exam', 'lrn_exam', 'q_exam', '24×3=?', '["62","72","82","92"]', 1, 0, '先算 20×3，再算 4×3', '', 2, 0, now, now, now);

  const dbAnalysis = buildExamAnalysis('lrn_exam');
  ok(dbAnalysis?.learner?.name === '小明', '按孩子读取考试分析');
  ok(dbAnalysis.coverage.exams === 2 && dbAnalysis.coverage.subjects === 2, '数据库考试/学科计数正确');
  ok(dbAnalysis.mistakes.open === 1, '数据库错题统计正确');
  ok(dbAnalysis.subjects.find((item) => item.subject === '数学').latest.percentage === 66, '数学最新成绩正确');
  ok(dbAnalysis.subjects.find((item) => item.subject === '数学').weakSkills.some((item) => item.skill === '两位数乘法'), '关联数学薄弱点');
  ok(dbAnalysis.findings.some((item) => item.kind === 'risk' && item.subject === '数学'), '数学下降被标记风险');

  const missing = buildExamAnalysis('missing');
  ok(missing === null, '不存在的孩子返回 null');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
