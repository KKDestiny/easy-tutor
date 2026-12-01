import { db, nowIso } from '../db.js';

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pct(score, fullScore) {
  const full = num(fullScore);
  return full > 0 ? Math.max(0, Math.min(100, (num(score) / full) * 100)) : 0;
}

function round1(value) {
  return Math.round(num(value) * 10) / 10;
}

function trendOf(delta) {
  if (delta >= 3) return 'up';
  if (delta <= -3) return 'down';
  return 'flat';
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function examTime(exam) {
  const time = Date.parse(exam.examDate || exam.createdAt || '');
  return Number.isFinite(time) ? time : 0;
}

/**
 * 纯函数：输入考试成绩、知识点状态、错题统计，输出可解释的考试分析。
 * 不调用模型，保证同一份数据得到同一份结论。
 */
export function analyzeExamHistory({ exams = [], skills = [], mistakes = [] } = {}) {
  const sorted = [...exams].sort((a, b) => examTime(a) - examTime(b));
  const subjectMap = new Map();
  const examAverages = [];

  for (const exam of sorted) {
    const scores = (exam.scores || []).filter((score) => num(score.fullScore) > 0);
    const percentages = scores.map((score) => pct(score.score, score.fullScore));
    const avg = average(percentages);
    if (avg != null) {
      examAverages.push({
        examId: exam.id,
        title: exam.title,
        date: exam.examDate || exam.createdAt || '',
        average: round1(avg),
      });
    }
    for (const score of scores) {
      const key = String(score.subject || '').trim() || '其他';
      if (!subjectMap.has(key)) subjectMap.set(key, []);
      subjectMap.get(key).push({
        examId: exam.id,
        title: exam.title,
        date: exam.examDate || exam.createdAt || '',
        score: round1(score.score),
        fullScore: round1(score.fullScore),
        percentage: round1(pct(score.score, score.fullScore)),
        note: score.note || '',
      });
    }
  }

  const subjects = [];
  for (const [subject, rows] of subjectMap) {
    const latest = rows[rows.length - 1];
    const previous = rows.length > 1 ? rows[rows.length - 2] : null;
    const delta = previous ? round1(latest.percentage - previous.percentage) : null;
    const avg = round1(average(rows.map((row) => row.percentage)));
    const openMistakes = num(mistakes.find((item) => item.subject === subject)?.open);
    const totalMistakes = num(mistakes.find((item) => item.subject === subject)?.total);
    const subjectSkills = skills.filter((skill) => (skill.subject || '') === subject);
    const weakSkills = subjectSkills
      .filter((skill) => num(skill.mastery) < 0.55)
      .sort((a, b) => num(a.mastery) - num(b.mastery))
      .slice(0, 3)
      .map((skill) => ({ skill: skill.skill, mastery: round1(num(skill.mastery) * 100) }));
    subjects.push({
      subject,
      count: rows.length,
      latest,
      previous,
      delta,
      trend: delta == null ? 'unknown' : trendOf(delta),
      average: avg,
      openMistakes,
      totalMistakes,
      weakSkills,
      rows,
    });
  }
  subjects.sort((a, b) => a.latest.percentage - b.latest.percentage || a.subject.localeCompare(b.subject));

  const latestOverall = examAverages[examAverages.length - 1] || null;
  const previousOverall = examAverages.length > 1 ? examAverages[examAverages.length - 2] : null;
  const overallDelta = latestOverall && previousOverall
    ? round1(latestOverall.average - previousOverall.average)
    : null;
  const weakSkills = skills
    .filter((skill) => num(skill.mastery) < 0.55)
    .sort((a, b) => num(a.mastery) - num(b.mastery))
    .slice(0, 8)
    .map((skill) => ({
      skill: skill.skill,
      subject: skill.subject || '',
      mastery: round1(num(skill.mastery) * 100),
      nextReviewAt: skill.nextReviewAt || '',
    }));

  const openMistakes = mistakes.reduce((sum, item) => sum + num(item.open), 0);
  const totalMistakes = mistakes.reduce((sum, item) => sum + num(item.total), 0);
  const findings = [];
  for (const item of subjects) {
    if (item.latest.percentage < 60) {
      findings.push({
        kind: 'risk', subject: item.subject, title: `${item.subject}低于及格线`,
        detail: `最近一次「${item.latest.title}」得分率 ${item.latest.percentage}%，需要优先处理。`,
      });
    } else if (item.latest.percentage >= 85) {
      findings.push({
        kind: 'strength', subject: item.subject, title: `${item.subject}保持优势`,
        detail: `最近一次得分率 ${item.latest.percentage}%，可以逐步增加变式题。`,
      });
    }
    if (item.delta != null && item.delta <= -8) {
      findings.push({
        kind: 'risk', subject: item.subject, title: `${item.subject}成绩回落`,
        detail: `比上一次下降 ${Math.abs(item.delta)} 个百分点，先核对是知识点遗漏还是考试状态。`,
      });
    } else if (item.delta != null && item.delta >= 5) {
      findings.push({
        kind: 'strength', subject: item.subject, title: `${item.subject}进步明显`,
        detail: `比上一次提高 ${item.delta} 个百分点，适合趁热做一次提取练习。`,
      });
    }
    if (item.openMistakes >= 3) {
      findings.push({
        kind: 'risk', subject: item.subject, title: `${item.subject}错题积压`,
        detail: `还有 ${item.openMistakes} 道错题未掌握，建议本周先清一批。`,
      });
    }
  }
  if (!examAverages.length) {
    findings.push({
      kind: 'data', subject: '', title: '还没有可分析的考试成绩',
      detail: '先在成绩单里记录一次考试，分析才能看到趋势。',
    });
  } else if (examAverages.length === 1) {
    findings.push({
      kind: 'data', subject: '', title: '只有一次考试',
      detail: '当前只能看单次表现，至少两次考试后才能判断趋势。',
    });
  }

  const recommendations = [];
  const riskSubjects = subjects.filter((item) => item.latest.percentage < 60 || (item.delta ?? 0) <= -8);
  for (const item of riskSubjects.slice(0, 2)) {
    recommendations.push(`先处理${item.subject}：复盘「${item.latest.title}」的错题，按知识点分组重做，再安排一次同类小测。`);
  }
  if (weakSkills.length) {
    recommendations.push(`把${weakSkills.slice(0, 3).map((skill) => skill.skill).join('、')}排进本周复习，优先用间隔复习而不是集中刷题。`);
  }
  if (openMistakes >= 3) {
    recommendations.push(`错题集还有 ${openMistakes} 道未掌握，建议每天清 2-3 道并让孩子说出错因。`);
  }
  if (!recommendations.length) {
    recommendations.push('当前成绩与错题压力都在可控范围，保持每周一次提取练习，重点观察下次考试是否稳定。');
  }

  const highAdvantage = subjects.find((item) => item.latest.percentage >= 85);
  const risk = subjects.find((item) => item.latest.percentage < 60);
  const summary = !examAverages.length
    ? '还没有足够的考试数据，先记录成绩再分析。'
    : [
      `最近一次考试平均得分率 ${latestOverall.average}%`,
      overallDelta == null ? '暂时没有上一次可比较' : overallDelta >= 0 ? `比上一次提高 ${overallDelta} 个百分点` : `比上一次下降 ${Math.abs(overallDelta)} 个百分点`,
      risk ? `${risk.subject}是当前最需要优先处理的学科` : highAdvantage ? `${highAdvantage.subject}表现较稳` : '各科表现较均衡',
    ].join('；') + '。';

  return {
    generatedAt: nowIso(),
    coverage: {
      exams: examAverages.length,
      subjects: subjects.length,
      skills: skills.length,
      mistakes: totalMistakes,
      openMistakes,
      hasScores: examAverages.length > 0,
      confidence: examAverages.length >= 2 && skills.length ? 'high' : examAverages.length ? 'medium' : 'low',
    },
    overall: {
      latest: latestOverall,
      previous: previousOverall,
      delta: overallDelta,
      trend: overallDelta == null ? 'unknown' : trendOf(overallDelta),
      examCount: examAverages.length,
      subjectCount: subjects.length,
      history: examAverages,
    },
    subjects,
    weakSkills,
    mistakes: { total: totalMistakes, open: openMistakes, bySubject: mistakes },
    findings,
    recommendations,
    summary,
  };
}

export function buildExamAnalysis(learnerId, { grade = '', term = '' } = {}) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(String(learnerId || ''));
  if (!learner) return null;
  const resolvedGrade = String(grade || learner.grade || '');
  const resolvedTerm = String(term || learner.term || '');
  const examRows = db.prepare(
    `SELECT * FROM exam_records WHERE learner_id=? AND grade=? AND term=?
      ORDER BY COALESCE(exam_date,'') ASC, created_at ASC`,
  ).all(learner.id, resolvedGrade, resolvedTerm);
  const exams = examRows.map((row) => ({
    id: row.id,
    title: row.title,
    examDate: row.exam_date,
    createdAt: row.created_at,
    type: row.type,
    scores: db.prepare('SELECT subject,score,full_score,note FROM exam_scores WHERE exam_id=? ORDER BY sort,subject')
      .all(row.id).map((score) => ({
        subject: score.subject,
        score: num(score.score),
        fullScore: num(score.full_score),
        note: score.note || '',
      })),
  }));
  const skills = db.prepare(
    'SELECT skill,subject,mastery,next_review_at FROM learner_skill_state WHERE learner_id=? ORDER BY mastery ASC',
  ).all(learner.id).map((row) => ({
    skill: row.skill,
    subject: row.subject,
    mastery: num(row.mastery),
    nextReviewAt: row.next_review_at,
  }));
  const mistakes = db.prepare(
    `SELECT b.subject AS subject, COUNT(*) AS total,
            SUM(CASE WHEN e.mastered=0 THEN 1 ELSE 0 END) AS open
       FROM mistake_entries e JOIN mistake_books b ON b.id=e.book_id
      WHERE e.learner_id=? GROUP BY b.subject`,
  ).all(learner.id).map((row) => ({
    subject: row.subject || '其他',
    total: num(row.total),
    open: num(row.open),
  }));
  const analysis = analyzeExamHistory({ exams, skills, mistakes });
  return {
    ...analysis,
    learner: { id: learner.id, name: learner.name, grade: resolvedGrade, term: resolvedTerm, edition: learner.edition },
    exams: exams.map((exam) => ({
      id: exam.id, title: exam.title, examDate: exam.examDate,
      scores: exam.scores.map((score) => ({
        subject: score.subject,
        percentage: round1(pct(score.score, score.fullScore)),
      })),
    })),
  };
}
