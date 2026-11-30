import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { chat, modelStatus } from '../llm.js';
import { getLessonContext } from '../prep.js';
import { qaSystemPrompt } from '../qaPrompt.js';
import { isUsageBlocked } from '../screenTime.js';

const r = Router();
r.use(auth);

function cannedReply(text, grade) {
  const t = String(text || '');
  if (/答案|直接告诉|抄一下|帮我写/.test(t)) {
    return { html: '这个我不能直接给你答案。直接给了你，明天还是会卡在同一处。先告诉我：你读到哪一步卡住了？是不知道怎么列式，还是算到一半不确定？', cite: '学习约定 · 不代作答' };
  }
  if (/面积|长方形/.test(t)) return { html: '别急着算大长方形。想一想:宽不变、长增加了 3 厘米,增加的到底是哪一块?它是什么形状?长和宽各是多少?', cite: '课本例题' };
  if (/小数|小数点|单位/.test(t)) return { html: '还记得「元换角」的办法吗?这次换成「米换分米」,同一个思路。0.8 米 = 8 分米,那 0.6 米呢?把两个数都换成整数,乘完再想:小数点该往哪边退几位?', cite: '课本 P6' };
  if (/白鹭/.test(t)) return { html: '先别急着找标准答案。读第一段，把「精巧」和「寻常」圈出来，想一想：作者为什么把这两个看起来相反的词放在一起？', cite: '课本 P2' };
  if (/二三里|亭台|烟村/.test(t)) return { html: '「去」就是「走过去」。你读一遍：一去，二三里。伸出手指跟老师一起数：一、二、三……诗里有几个数字呀？', cite: '课本 P4' };
  if (/一共|加法/.test(t)) return { html: '「一共」就是合起来。先伸 3 个手指，再伸 1 个，一起数，是几？数完告诉我，我们再写算式。', cite: '课本 P24' };
  if (/小王子|玫瑰/.test(t)) return { html: '你先说说：小王子走的时候，玫瑰有没有留他？书里写玫瑰「咳嗽」了几次。那是真的生病，还是她不想让他看见自己难过？', cite: '第 9 章导读' };
  return { html: `${grade && grade.startsWith('一') ? '我在。先说说:你现在卡在哪一步?' : '我在。先说说你卡在哪一步:是看不懂题目,还是知道思路但算不下去?'}`, cite: '' };
}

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

  let answer;
  if (modelStatus().usable) {
    try {
      const out = await chat({
        system: qaSystemPrompt(learner),
        user: `学生:${learner?.name || ''}(${learner?.grade || ''})\n课本内容:\n${context || '(无)'}\n\n学生问:${text}`,
        trace: {
          feature: 'qa',
          learnerId: req.params.id,
          learnerName: learner?.name || '',
          lessonId,
          meta: { subject },
        },
      });
      answer = { html: out, cite: citations.map((c) => c.page).join('、') };
    } catch (e) {
      answer = cannedReply(text, learner?.grade);
      answer.html += '<br><span style="opacity:.7">(模型调用失败,已回退到本地规则回复)</span>';
    }
  } else {
    answer = cannedReply(text, learner?.grade);
  }

  const id = uid('qa_');
  db.prepare(
    'INSERT INTO qa(id,learner_id,subject,context,question,answer,citations,created_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(id, req.params.id, subject, lessonId || '', text, JSON.stringify(answer), JSON.stringify(citations), nowIso());
  logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'qa.ask', payload: { qaId: id, lessonId } });
  res.json({ id, ...answer, citations });
});

r.get('/learners/:id/qa', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const date = req.query.date ? String(req.query.date) : '';
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'bad_date', message: '日期格式不正确' });
  }
  const subject = req.query.subject ? String(req.query.subject) : '';
  const kind = ['textbook', 'homework'].includes(String(req.query.kind)) ? String(req.query.kind) : '';
  const clauses = ['qa.learner_id=?'];
  const params = [req.params.id];
  if (date) { clauses.push("date(qa.created_at,'localtime')=?"); params.push(date); }
  if (subject) { clauses.push('qa.subject=?'); params.push(subject); }
  if (kind) { clauses.push('qa.kind=?'); params.push(kind); }
  const rows = db.prepare(
    `SELECT qa.*, l.title AS lesson_title, h.title AS homework_title, t.name AS ai_teacher_name
       FROM qa
       LEFT JOIN lessons l ON l.id = qa.context
       LEFT JOIN homework_assignments h ON h.id = qa.homework_id
       LEFT JOIN ai_teacher_skills t ON t.id = qa.ai_teacher_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY qa.created_at DESC LIMIT 100`,
  ).all(...params);
  const dates = db.prepare(
    `SELECT date(created_at,'localtime') AS date, COUNT(*) AS count
       FROM qa WHERE learner_id=?
      GROUP BY date ORDER BY date DESC LIMIT 180`,
  ).all(req.params.id).map((d) => ({ date: d.date, count: Number(d.count) || 0 }));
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
