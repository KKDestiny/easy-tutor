import { Router } from 'express';
import { db, getSetting, getSchoolDb, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { chat, chatStream, modelStatus } from '../llm.js';
import { getLessonContext } from '../prep.js';
import { qaSystemPrompt } from '../qaPrompt.js';
import { isUsageBlocked } from '../screenTime.js';
import { kbRetrieve, resolveKbViewer } from '../kb/index.js';
import { createRun, finishRun } from '../agent/runs.js';
import { buildAgentPolicy, checkAnswerPolicy } from '../agent/policy.js';
import { tenantOf } from '../tenant.js';
import { runTeachingAgent, runTeachingAgentInProcess } from '../teaching/agent.js';
import { pickAuthorizedTeacher } from '../learnerAiTeachers.js';

const r = Router();
r.use(auth);

r.post('/learners/:id/ask', async (req, res, next) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  if (req.session.role === 'learner' && isUsageBlocked(db, req.params.id, 'ai')) {
    return res.status(429).json({ error: 'usage_limit', category: 'ai', message: '今天的 AI 提问时间已经用完' });
  }
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'text_required' });
  const lessonId = req.body?.lessonId || null;
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);

  let context = '';
  let subject = req.body?.subject || '';
  let citations = [];
  if (lessonId) {
    const ctx = getLessonContext(req.params.id, lessonId);
    if (ctx) {
      subject = ctx.lesson.book_subject || subject;
      context = Object.entries(ctx.pages).map(([p, t]) => `【${p}】${t}`).join('\n');
      citations = Object.keys(ctx.pages).map((p) => ({ page: p }));
    }
  }
  // 没有指定课时（或取不到课时页）时走知识库统一检索，避免整段上下文为空。
  if (!context) {
    try {
      const kb = kbRetrieve(text, {
        subject,
        grade: learner?.grade || '',
        term: learner?.term || '',
        edition: learner?.edition || '',
      }, { usedIn: 'qa', limit: 6, budgetChars: 2500, scope: resolveKbViewer(req) });
      context = kb.context;
      citations = kb.citations.map((c) => ({
        page: c.locator?.page || '',
        ref: c.locator?.ref || '',
        chunkId: c.chunkId,
        sourceTitle: c.sourceTitle,
        kind: c.kind,
      }));
    } catch (e) {
      console.warn(`[kb] qa 检索失败: ${e.message}`);
    }
  }

  const requestedTeacherId = String(req.body?.teacherId || '');
  const teacher = pickAuthorizedTeacher(learner, subject, requestedTeacherId);
  if (requestedTeacherId && !teacher) {
    return res.status(403).json({ error: 'teacher_not_authorized', message: '这位老师还没有得到家长授权' });
  }

  if (!modelStatus().usable) {
    return res.status(503).json({
      error: 'model_not_configured',
      message: '家长还没有配置可用的大模型，AI 提问暂不可用。',
    });
  }

  const streamMode = String(req.query?.stream || '') === '1';
  let streamClosed = false;
  const send = (event, data) => {
    if (streamClosed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  if (streamMode) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.on('close', () => { streamClosed = true; });
  }

  let answer;
  const teachingMode = getSetting('agent_teaching_mode', 'off');
  const agentSpace = db === getSchoolDb() ? 'school' : 'family';
  const policy = buildAgentPolicy({
    space: agentSpace,
    role: req.session.role,
    learner,
    task: { type: 'qa', aiHelp: true },
  });

  // on：PI 教学 Agent 直接回答；失败回退原生提示词。shadow：原生照常回答，PI 后台跑并记录 run。
  if (teachingMode === 'on') {
    const run = createRun({
      runtime: 'pi',
      capability: 'tutor',
      space: agentSpace,
      learnerId: req.params.id,
      input: { message: text, lessonId, subject },
    });
    try {
      const out = await (streamMode ? runTeachingAgentInProcess : runTeachingAgent)({
        learner,
        message: text,
        subject,
        lessonId: lessonId || '',
        runId: run.id,
        policy,
        teacher,
        tenantId: tenantOf(req),
        space: agentSpace,
        onDelta: streamMode ? (delta, full) => send('delta', { text: delta, full }) : null,
      });
      const policyCheck = checkAnswerPolicy(out.answer, policy);
      if (!policyCheck.ok) {
        throw new Error(`policy_violation:${policyCheck.violations.map((v) => v.reason).join('；')}`);
      }
      citations = out.citations;
      answer = {
        html: out.answer,
        cite: citations.map((c) => c.page || c.ref || '').filter(Boolean).join('、'),
      };
      finishRun(run.id, {
        status: 'done',
        output: { citations: citations.length, turns: out.turns || 0 },
      });
    } catch (e) {
      finishRun(run.id, { status: 'failed', error: e.message || '教学 Agent 失败' });
      if (e.code === 'agent_quota_exceeded' || e.code === 'agent_busy') {
        if (streamMode) {
          send('error', { message: e.message });
          res.end();
          return;
        }
        return res.status(429).json({ error: e.code, message: e.message });
      }
      if (streamMode) send('delta', { reset: true });
      console.warn(`[teaching] Agent 失败，回退原生回答: ${e.message}`);
    }
  }

  if (!answer) {
    try {
      const call = streamMode ? chatStream : chat;
      const out = await call({
        system: teacher?.systemPrompt
          ? `${teacher.systemPrompt}\n\n${qaSystemPrompt(learner)}`
          : qaSystemPrompt(learner),
        user: `学生:${learner?.name || ''}(${learner?.grade || ''})\n课本内容:\n${context || '(无)'}\n\n学生问:${text}`,
        trace: {
          feature: 'qa',
          learnerId: req.params.id,
          learnerName: learner?.name || '',
          lessonId,
          meta: { subject },
        },
        ...(streamMode ? { onDelta: (delta, full) => send('delta', { text: delta, full }) } : {}),
      });
      answer = {
        html: out,
        cite: citations.map((c) => c.page || c.ref || '').filter(Boolean).join('、'),
      };
    } catch (e) {
      if (streamMode) {
        send('error', { message: 'AI 老师暂时无法回答，请稍后再试。' });
        res.end();
        return;
      }
      return res.status(502).json({
        error: 'model_failed',
        message: 'AI 老师暂时无法回答，请稍后再试。',
      });
    }
  }

  const answerCheck = checkAnswerPolicy(answer.html, policy);
  if (!answerCheck.ok) {
    console.warn(`[policy] 回答被后检拦截: ${answerCheck.violations.map((v) => v.reason).join('；')}`);
    answer = { html: '这个我们先不急着看答案。你先说说你卡在哪一步？', cite: '' };
    citations = [];
    if (streamMode) {
      send('delta', { reset: true });
      send('delta', { text: answer.html, full: answer.html });
    }
  }

  if (teachingMode === 'shadow') {
    const run = createRun({
      runtime: 'pi',
      capability: 'tutor',
      space: agentSpace,
      learnerId: req.params.id,
      input: { message: text, lessonId, subject },
    });
    setImmediate(async () => {
      try {
        const out = await runTeachingAgent({
          learner,
          message: text,
          subject,
          lessonId: lessonId || '',
          runId: run.id,
          policy,
          teacher,
          tenantId: tenantOf(req),
          space: agentSpace,
        });
        const check = checkAnswerPolicy(out.answer, policy);
        finishRun(run.id, {
          status: 'done',
          output: { answer: out.answer, citations: out.citations, turns: out.turns || 0, policyOk: check.ok },
        });
      } catch (e) {
        finishRun(run.id, { status: 'failed', error: e.message || '教学 Agent 失败' });
      }
    });
  }

  const id = uid('qa_');
  db.prepare(
    'INSERT INTO qa(id,learner_id,tenant_id,subject,context,question,answer,citations,created_at,grade,term) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
  ).run(id, req.params.id, tenantOf(req), subject, lessonId || '', text, JSON.stringify(answer), JSON.stringify(citations), nowIso(), learner.grade || '', learner.term || '');
  logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'qa.ask', payload: { qaId: id, lessonId } });
  const payload = { id, ...answer, citations, teacher: teacher ? { id: teacher.id, name: teacher.name } : null };
  if (streamMode) {
    send('done', payload);
    res.end();
    return;
  }
  res.json(payload);
});

r.get('/learners/:id/qa', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const date = req.query.date ? String(req.query.date) : '';
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'bad_date', message: '日期格式不正确' });
  }
  const subject = req.query.subject ? String(req.query.subject) : '';
  const kind = ['textbook', 'homework'].includes(String(req.query.kind)) ? String(req.query.kind) : '';
  const grade = String(req.query.grade || '').trim();
  const term = req.query.term === '下' ? '下' : (req.query.term === '上' ? '上' : '');
  const tenantId = tenantOf(req);
  const clauses = ['qa.tenant_id=?', 'qa.learner_id=?'];
  const params = [tenantId, req.params.id];
  if (date) { clauses.push("date(qa.created_at,'localtime')=?"); params.push(date); }
  if (subject) { clauses.push('qa.subject=?'); params.push(subject); }
  if (kind) { clauses.push('qa.kind=?'); params.push(kind); }
  if (grade) { clauses.push('qa.grade=?'); params.push(grade); }
  if (term) { clauses.push('qa.term=?'); params.push(term); }
  const rows = db.prepare(
    `SELECT qa.*, l.title AS lesson_title, h.title AS homework_title, t.name AS ai_teacher_name
       FROM qa
       LEFT JOIN lessons l ON l.id = qa.context
       LEFT JOIN homework_assignments h ON h.id = qa.homework_id
       LEFT JOIN ai_teacher_skills t ON t.id = qa.ai_teacher_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY qa.created_at DESC LIMIT 100`,
  ).all(...params);
  const dateClauses = ['tenant_id=?', 'learner_id=?'];
  const dateParams = [tenantId, req.params.id];
  if (grade) { dateClauses.push('grade=?'); dateParams.push(grade); }
  if (term) { dateClauses.push('term=?'); dateParams.push(term); }
  const dates = db.prepare(
    `SELECT date(created_at,'localtime') AS date, COUNT(*) AS count
       FROM qa WHERE ${dateClauses.join(' AND ')}
      GROUP BY date ORDER BY date DESC LIMIT 180`,
  ).all(...dateParams).map((d) => ({ date: d.date, count: Number(d.count) || 0 }));
  res.json({
    items: rows.map((q) => ({
      id: q.id, subject: q.subject, context: q.context, lessonTitle: q.lesson_title || '',
      kind: q.kind || 'textbook', homeworkId: q.homework_id || '',
      homeworkTitle: q.homework_title || '', aiTeacherName: q.ai_teacher_name || '',
      question: q.question, answer: JSON.parse(q.answer), citations: JSON.parse(q.citations),
      createdAt: q.created_at,
    })),
    dates,
  });
});

export default r;
