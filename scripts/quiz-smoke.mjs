import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-quiz-'));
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

const prompts = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    prompts.push(json);
    const content = '```json\n' + JSON.stringify({
      questions: [
        {
          tag: '凑十法', stem: '9+7 先算什么？', options: ['9+1=10', '7+3=10', '9+7=16', '7+7=14'],
          answerIdx: 0, explanation: '先把 9 凑成 10，再加剩下的 6。',
        },
        {
          tag: '凑十法', stem: '8+6 应该把 6 分成？', options: ['2 和 4', '1 和 5', '3 和 3', '4 和 2'],
          answerIdx: 0, explanation: '8 加 2 凑成 10，所以把 6 分成 2 和 4。',
        },
        {
          tag: '凑十法', stem: '9+7 先算什么？', options: ['9+1=10', '7+3=10', '9+7=16', '7+7=14'],
          answerIdx: 0, explanation: '重复题应被丢弃。',
        },
        { tag: '坏题', stem: '', options: ['a', 'b'], answerIdx: 0 },
      ],
    }) + '\n```';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 50, completion_tokens: 30, total_tokens: 80 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8097, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const { buildQuizPrompt, generateQuiz, parseQuizJson } = await import('../server/src/learning/index.js');
const { syncAllSources } = await import('../server/src/kb/index.js');

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_quiz', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 1, '[]',
    JSON.stringify({ P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6。' }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_quiz', 'tb_quiz', '第一单元', '1', '9加几', 'P6', 'P6', 1);
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_quiz', '小明', '小', '一年级', '上', '人教版', now);
  db.prepare(
    `INSERT INTO learner_skill_state(learner_id,skill,subject,mastery,confidence,evidence_count,correct_count,error_patterns,last_practiced_at,next_review_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('lrn_quiz', '20以内进位加法', '数学', 0.3, 0.5, 2, 0, '["calculation"]', now, now, now);
  syncAllSources();
  saveLlmSettings({
    currentId: 'prov_quiz',
    providers: [{
      id: 'prov_quiz', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8097/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const parsed = parseQuizJson('```json\n{"questions":[{"stem":"1+1=?","options":["1","2","3"],"answerIdx":"B","tag":"加法","explanation":"1+1=2"},{"stem":"2+2=?","options":["2","4"],"answer":"2","tag":"加法","explanation":"2+2=4"},{"stem":"坏","options":["a"],"answerIdx":0}]}\n```', { count: 5 });
  ok(parsed.length === 2, '解析并过滤无效题', String(parsed.length));
  ok(parsed[0].answerIdx === 1, '支持字母答案');
  ok(parsed[1].answerIdx === 1, '兼容 1-based 数字答案');

  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_quiz');
  const out = await generateQuiz({ learner, lessonId: 'ls_quiz', count: 3 });
  ok(out.questions.length === 2, '生成 2 道有效题（去重后）', String(out.questions.length));
  ok(out.skipped === 0 && out.source === 'lesson', '首次生成无跳过且来源为课时');
  ok(out.cards === 0, '没有知识卡时不强塞引用');
  ok(prompts[0]?.messages?.[1]?.content.includes('9 加几'), '出题 prompt 包含教材原文');
  ok(prompts[0]?.messages?.[1]?.content.includes('20以内进位加法'), '出题 prompt 包含薄弱点');
  const rows = db.prepare('SELECT * FROM questions WHERE learner_id=? ORDER BY rowid').all('lrn_quiz');
  ok(rows.length === 2, '题目已落库');
  ok(rows.every((row) => JSON.parse(row.options).length >= 2), '选项 JSON 可回读');
  ok(rows.every((row) => row.due_at && row.due_at <= new Date().toISOString()), '新题立即进入练习队列');

  const second = await generateQuiz({ learner, lessonId: 'ls_quiz', count: 3 });
  ok(second.questions.length === 0 && second.skipped === 2, '重复生成按题干去重', JSON.stringify({ q: second.questions.length, s: second.skipped }));

  const prompt = buildQuizPrompt({ learner, subject: '数学', count: 4 });
  ok(prompt.system.includes('只输出严格 JSON'), '出题 system prompt 约束 JSON');
  ok(prompt.user.includes('请生成 4 道'), '出题数量进入 prompt');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
