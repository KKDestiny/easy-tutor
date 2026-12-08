import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { db, nowIso, paths, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { extractPages } from './ingest.js';
import { stageLabel, stageOfGrade } from './aiTeachers.js';
import { pickAuthorizedTeacher } from './learnerAiTeachers.js';
import { kbRetrieve, learnerScope } from './kb/index.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const execFileAsync = promisify(execFile);

export function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dayStart(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function mondayOf(dateStr) {
  const d = dayStart(dateStr);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDayKey(d);
}

export function addDays(dateStr, days) {
  const d = dayStart(dateStr);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
}

export function normalizeDate(value, fallback = localDayKey()) {
  const raw = String(value || '');
  return DATE_RE.test(raw) ? raw : fallback;
}

const SAFE_FILE_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic']);
function extOf(name = '', type = '') {
  const m = String(name).toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (m && SAFE_FILE_EXTS.has(m[1])) return m[1] === 'jpeg' ? 'jpg' : m[1];
  if (/pdf/i.test(type)) return 'pdf';
  if (/png/i.test(type)) return 'png';
  if (/webp/i.test(type)) return 'webp';
  if (/gif/i.test(type)) return 'gif';
  return 'jpg';
}

export function tesseractAvailable() {
  const out = spawnSync('tesseract', ['--version'], { timeout: 8000, encoding: 'utf8' });
  return out.status === 0;
}

function pdftoppmAvailable() {
  const out = spawnSync('pdftoppm', ['-v'], { timeout: 8000, encoding: 'utf8' });
  return out.status === 0;
}

async function runTesseract(imagePath) {
  try {
    const { stdout } = await execFileAsync('tesseract', [imagePath, 'stdout', '-l', 'chi_sim+eng', '--psm', '6'], {
      timeout: 120000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    });
    return String(stdout || '').trim();
  } catch {
    return '';
  }
}

/** 图片 OCR；PDF 先抽文字层，扫描版 PDF 再转前几页图片做 OCR。 */
export async function extractHomeworkText(buffer, filename, fileType) {
  const isPdf = fileType === 'pdf' || /\.pdf$/i.test(filename);
  if (!isPdf) {
    if (!tesseractAvailable()) {
      throw Object.assign(new Error('服务器未安装 OCR（tesseract），暂时无法识别照片。请先上传文字版 PDF。'), { status: 503 });
    }
    fs.mkdirSync(paths.HOMEWORK_DIR, { recursive: true });
    const tmp = path.join(paths.HOMEWORK_DIR, `ocr_${uid('tmp_')}.${extOf(filename)}`);
    try {
      fs.writeFileSync(tmp, buffer);
      const text = await runTesseract(tmp);
      if (!text) throw new Error('照片里没有识别出文字，请换一张更清晰的照片');
      return text;
    } finally {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }

  const extracted = await extractPages(buffer, filename);
  const text = extracted.pages.join('\n').trim();
  if (text.length >= 20) return text;
  if (!pdftoppmAvailable() || !tesseractAvailable()) {
    throw new Error('这个 PDF 没有文字层，且服务器未安装 PDF OCR 组件（poppler-utils / tesseract）');
  }
  fs.mkdirSync(paths.HOMEWORK_DIR, { recursive: true });
  const base = path.join(paths.HOMEWORK_DIR, `ocr_${uid('tmp_')}`);
  const pdfPath = `${base}.pdf`;
  try {
    fs.writeFileSync(pdfPath, buffer);
    try {
      await execFileAsync('pdftoppm', ['-jpeg', '-r', '300', '-f', '1', '-l', '8', pdfPath, base], {
        timeout: 180000, encoding: 'utf8', maxBuffer: 1024 * 1024,
      });
    } catch {
      throw new Error('PDF 转图片失败');
    }
    const images = fs.readdirSync(paths.HOMEWORK_DIR).filter((n) => n.startsWith(path.basename(base)) && /\.jpg$/i.test(n)).sort();
    const pages = [];
    for (const name of images) {
      const page = await runTesseract(path.join(paths.HOMEWORK_DIR, name));
      if (page) pages.push(page);
    }
    const ocr = pages.join('\n').trim();
    if (!ocr) throw new Error('PDF 里没有识别出文字，请换一份清晰的文件');
    return ocr;
  } finally {
    try { fs.unlinkSync(pdfPath); } catch { /* ignore */ }
    for (const name of fs.readdirSync(paths.HOMEWORK_DIR)) {
      if (name.startsWith(path.basename(base)) && /\.jpg$/i.test(name)) {
        try { fs.unlinkSync(path.join(paths.HOMEWORK_DIR, name)); } catch { /* ignore */ }
      }
    }
  }
}

function inferSubject(text = '') {
  const t = String(text);
  const compact = t.replace(/\s+/g, '');
  if (/[A-Za-z]{3,}/.test(t) && !/[\u4e00-\u9fa5]{8,}/.test(compact)) return '英语';
  if (/语文|阅读|课文|生字|词语|作文|古诗|修辞|段落/.test(compact)) return '语文';
  if (/数学|计算|方程|图形|面积|周长|小数|分数|应用题|多少|几/.test(compact)) return '数学';
  if (/科学|实验|观察|植物|动物|电路|力学|化学/.test(compact)) return '科学';
  return '语文';
}

function fallbackQuestions(text) {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (!clean) return [];
  const lines = clean.split('\n').map((line) => line.trim()).filter(Boolean);
  const numbered = [];
  let current = null;
  for (const line of lines) {
    if (/^\s*(?:\d{1,2}|[一二三四五六七八九十]+)\s*[.、）)]/.test(line)) {
      if (current) numbered.push(current);
      current = line;
    } else if (current) {
      current += `\n${line}`;
    }
  }
  if (current) numbered.push(current);
  const list = (numbered.length >= 2 ? numbered : clean.split(/\n{2,}/))
    .map((q) => q.trim())
    .filter((q) => q.length >= 2)
    .slice(0, 50);
  return (list.length ? list : [clean.slice(0, 2000)]).map((q) => ({ text: q.slice(0, 3000) }));
}

function extractJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型没有返回 JSON');
  return JSON.parse(raw.slice(a, b + 1));
}

const PARSE_SYSTEM = `你是易生花的作业整理助手。只做题目结构化，不解题、不补题、不编造。
只输出 JSON：{"subject":"学科","title":"作业标题","questions":[{"text":"完整题目"}]}。
要求：
1. 直接阅读用户附带的作业照片/PDF 页面，或用户提供的作业文本。
2. 按原题顺序保留题号、选项、单位和必要图形说明。
3. 一道题一条，不要把整页合成一条。
4. 看不清的地方保留原文并标记「(字迹/图片不清)」，不要猜。
5. 学科优先从内容判断，可选：语文/数学/英语/科学/道德与法治/思想政治/历史/地理/物理/化学/生物/心理健康教育。`;

function imageMimeOf(name = '') {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'tif' || ext === 'tiff') return 'image/tiff';
  if (ext === 'heic') return 'image/heic';
  return 'image/jpeg';
}

async function pdfPageImages(buffer, maxPages = 6) {
  if (!pdftoppmAvailable()) return [];
  fs.mkdirSync(paths.HOMEWORK_DIR, { recursive: true });
  const base = path.join(paths.HOMEWORK_DIR, `ai_${uid('tmp_')}`);
  const pdfPath = `${base}.pdf`;
  try {
    fs.writeFileSync(pdfPath, buffer);
    await execFileAsync('pdftoppm', [
      '-jpeg', '-scale-to', '1800', '-f', '1', '-l', String(maxPages), pdfPath, base,
    ], { timeout: 180000, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    const images = fs.readdirSync(paths.HOMEWORK_DIR)
      .filter((name) => name.startsWith(path.basename(base)) && /\.jpg$/i.test(name))
      .sort();
    return images.map((name) => `data:image/jpeg;base64,${fs.readFileSync(path.join(paths.HOMEWORK_DIR, name)).toString('base64')}`);
  } finally {
    try { fs.unlinkSync(pdfPath); } catch { /* ignore */ }
    for (const name of fs.readdirSync(paths.HOMEWORK_DIR)) {
      if (name.startsWith(path.basename(base)) && /\.jpg$/i.test(name)) {
        try { fs.unlinkSync(path.join(paths.HOMEWORK_DIR, name)); } catch { /* ignore */ }
      }
    }
  }
}

async function normalizedAiParse({ text = '', images = [], learner, subjectHint = '', titleHint = '', method = 'ai_text' }) {
  const raw = await chat({
    system: PARSE_SYSTEM,
    user: `学生年级：${learner?.grade || ''}
用户指定学科：${subjectHint || '(未指定)'}
用户指定标题：${titleHint || '(未指定)'}

${images.length ? '请直接阅读附件中的作业页面，提取全部题目。' : `作业文本：\n${String(text).slice(0, 16000)}`}`,
    images,
    timeoutMs: 120000,
    trace: {
      feature: 'homework_parse', learnerId: learner?.id || null,
      learnerName: learner?.name || '', refId: learner?.id || '', refTitle: learner?.name || '',
      meta: { subject: subjectHint, method, images: images.length },
    },
  });
  const out = extractJson(raw);
  const questions = Array.isArray(out.questions)
    ? out.questions.map((q) => ({ text: String(q?.text || q || '').trim() })).filter((q) => q.text).slice(0, 60)
    : [];
  if (!questions.length) throw new Error('AI 没有从作业中识别出题目');
  return {
    subject: String(subjectHint || out.subject || '语文').slice(0, 20),
    title: String(titleHint || out.title || '').slice(0, 120),
    questions,
  };
}

/** 文件导入：AI 直接读图/读 PDF 文字层；视觉失败时才用 OCR 兜底，再交给 AI 结构化。 */
export async function parseHomeworkFileWithAI({
  buffer, filename = 'homework', fileType = '', learner, subjectHint = '', titleHint = '',
}) {
  if (!modelStatus().usable) {
    throw Object.assign(new Error('作业照片需要 AI 直接识别，请先在「系统设置 → 大模型」中配置可用模型'), { status: 503 });
  }
  const isPdf = fileType === 'pdf' || /\.pdf$/i.test(filename);
  let text = '';
  let images = [];
  if (isPdf) {
    try {
      const extracted = await extractPages(buffer, filename);
      text = (extracted.pages || []).join('\n').trim();
    } catch { text = ''; }
    if (text.length < 20) {
      images = await pdfPageImages(buffer, 6);
      text = '';
    }
  } else {
    images = [`data:${imageMimeOf(filename)};base64,${buffer.toString('base64')}`];
  }
  if (!text && !images.length) {
    throw Object.assign(new Error('无法读取这份作业文件，请换一张清晰照片或文字版 PDF'), { status: 422 });
  }
  try {
    const parsed = await normalizedAiParse({
      text, images, learner, subjectHint, titleHint,
      method: images.length ? 'ai_vision' : 'pdf_text_ai',
    });
    return {
      ...parsed,
      parsedText: text || parsed.questions.map((q) => q.text).join('\n'),
      method: images.length ? 'ai_vision' : 'pdf_text_ai',
    };
  } catch (visionError) {
    // 模型不支持视觉时：OCR 取文字，再让 AI 结构化；不再用本地规则假装 AI 解析。
    if (!tesseractAvailable()) {
      throw Object.assign(new Error(`AI 读取作业失败：${visionError.message}`), { status: 502 });
    }
    const fallbackText = await extractHomeworkText(buffer, filename, isPdf ? 'pdf' : 'image');
    const parsed = await normalizedAiParse({
      text: fallbackText, images: [], learner, subjectHint, titleHint, method: 'ocr_ai_fallback',
    });
    return { ...parsed, parsedText: fallbackText, method: 'ocr_ai_fallback' };
  }
}

/** 手动文本布置：优先用 AI 结构化；AI 不可用或失败时保留本地切题兜底。 */
export async function parseHomeworkQuestions({ text, learner, subjectHint = '', titleHint = '' }) {
  const fallbackSubject = subjectHint || inferSubject(text);
  if (modelStatus().usable) {
    try {
      return await normalizedAiParse({
        text, images: [], learner, subjectHint, titleHint, method: 'manual_text_ai',
      });
    } catch (e) {
      console.warn('[homework] 题目解析失败，回退本地切分:', e.message);
    }
  }
  return { subject: fallbackSubject, title: titleHint || '', questions: fallbackQuestions(text) };
}

export function assignmentView(conn, row, { includeQuestions = true } = {}) {
  const teacher = row.ai_teacher_id
    ? conn.prepare('SELECT id,name,profession,subject,stage FROM ai_teacher_skills WHERE id=?').get(row.ai_teacher_id)
    : null;
  const submission = conn.prepare(
    `SELECT COUNT(*) AS c, MAX(created_at) AS last_at,
            (SELECT submitter_name FROM homework_evaluations e2
              WHERE e2.homework_id=? ORDER BY e2.created_at DESC LIMIT 1) AS last_name,
            (SELECT submitter_role FROM homework_evaluations e3
              WHERE e3.homework_id=? ORDER BY e3.created_at DESC LIMIT 1) AS last_role
       FROM homework_evaluations WHERE homework_id=?`,
  ).get(row.id, row.id, row.id);
  return {
    id: row.id,
    learnerId: row.learner_id,
    subject: row.subject,
    title: row.title,
    scope: row.scope,
    dueDate: row.due_date,
    weekStart: row.week_start,
    dueEnd: row.due_end,
    source: row.source,
    teacherName: row.teacher_name || '',
    aiTeacherId: row.ai_teacher_id || '',
    aiTeacher: teacher ? { id: teacher.id, name: teacher.name, profession: teacher.profession, stage: teacher.stage || 'all' } : null,
    aiHelpEnabled: Boolean(row.ai_help_enabled),
    status: row.status,
    score: row.score == null ? null : Number(row.score),
    parentComment: row.parent_comment || '',
    parentNote: row.parent_note || '',
    hasOriginal: Boolean(row.original_file),
    fileType: row.file_type || '',
    submissionCount: Number(submission.c) || 0,
    lastSubmittedAt: submission.last_at || '',
    lastSubmitterName: submission.last_name || '',
    lastSubmitterRole: submission.last_role || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    questions: includeQuestions
      ? conn.prepare('SELECT * FROM homework_questions WHERE homework_id=? ORDER BY seq').all(row.id).map((q) => ({
        id: q.id, seq: q.seq, text: q.text, status: q.status,
      }))
      : [],
  };
}

export function listAssignments(conn, learnerId, from, to, { grade = '', term = '' } = {}) {
  const clauses = ['learner_id=?', 'due_date<=?', 'due_end>=?'];
  const params = [learnerId, to, from];
  if (grade) { clauses.push('grade=?'); params.push(grade); }
  if (term) { clauses.push('term=?'); params.push(term); }
  const rows = conn.prepare(
    `SELECT * FROM homework_assignments
      WHERE ${clauses.join(' AND ')}
      ORDER BY due_date, subject, created_at`,
  ).all(...params);
  return rows.map((row) => assignmentView(conn, row));
}

function saveOriginal(id, buffer, filename, fileType) {
  fs.mkdirSync(paths.HOMEWORK_DIR, { recursive: true });
  const ext = fileType === 'pdf' ? 'pdf' : extOf(filename);
  const filePath = path.join(paths.HOMEWORK_DIR, `${id}.${ext}`);
  fs.writeFileSync(filePath, buffer);
  return filePath;
}

export function createAssignment(conn, {
  learner, subject, title, scope = 'day', date, source = 'parent', teacherName = '',
  aiTeacherId = '', aiHelpEnabled = false, grade = '', term = '',
  fileBuffer = null, originalName = '', fileType = '', parsedText = '', questions = [],
}) {
  const id = uid('hw_');
  const dueDate = normalizeDate(date);
  const weekStart = mondayOf(dueDate);
  const dueEnd = scope === 'week' ? addDays(weekStart, 6) : dueDate;
  let teacher = pickAuthorizedTeacher(learner, subject, aiTeacherId, conn);
  if (!teacher) teacher = pickAuthorizedTeacher(learner, subject, '', conn);
  let originalFile = '';
  if (fileBuffer) originalFile = saveOriginal(id, fileBuffer, originalName, fileType);
  const now = nowIso();
  conn.prepare(
    `INSERT INTO homework_assignments
      (id,learner_id,subject,title,scope,grade,term,due_date,week_start,due_end,source,teacher_name,
       ai_teacher_id,ai_help_enabled,status,original_file,file_type,parsed_text,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'assigned',?,?,?,?,?)`,
  ).run(
    id, learner.id, String(subject || '语文').slice(0, 20), String(title || '作业').slice(0, 120),
    scope === 'week' ? 'week' : 'day', String(grade || learner.grade || ''), String(term || learner.term || ''),
    dueDate, weekStart, dueEnd,
    source === 'teacher' ? 'teacher' : 'parent', String(teacherName || '').slice(0, 40),
    teacher?.id || '', aiHelpEnabled ? 1 : 0, originalFile, fileType || '', String(parsedText || '').slice(0, 100000), now, now,
  );
  const insertQ = conn.prepare(
    'INSERT INTO homework_questions(id,homework_id,seq,text,created_at) VALUES(?,?,?,?,?)',
  );
  (questions || []).slice(0, 60).forEach((question, index) => {
    const text = String(question?.text || question || '')
      .trim()
      .replace(/^\s*(?:第?\s*\d{1,2}\s*[.、．)）]|[（(]\s*\d{1,2}\s*[)）]|[一二三四五六七八九十]+\s*[、.．)）])\s*/, '')
      .trim();
    if (text) insertQ.run(uid('hq_'), id, index + 1, text.slice(0, 4000), now);
  });
  return assignmentView(conn, conn.prepare('SELECT * FROM homework_assignments WHERE id=?').get(id));
}

const GROUNDING_STOP = new Set([
  '题目', '作业', '练习', '完成', '孩子', '老师', '多少', '怎么', '为什么', '下列', '填空',
  '选择', '计算', '答案', '一个', '这个', '那个', '以及', '请', '关于', '根据', '下面', '上面',
]);

function groundingTerms(text) {
  const raw = String(text || '');
  const terms = new Set();
  for (const word of raw.toLowerCase().match(/[a-z]{3,}/g) || []) terms.add(word);
  for (const chunk of raw.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    if (chunk.length === 2) terms.add(chunk);
    for (let i = 0; i < chunk.length - 1; i += 1) {
      const term = chunk.slice(i, i + 2);
      if (!GROUNDING_STOP.has(term)) terms.add(term);
    }
  }
  return [...terms].slice(0, 40);
}

function pageNumber(key) {
  const match = String(key).match(/\d+/);
  return match ? Number(match[0]) : NaN;
}

/** 从家庭已导入的同年级、同学科教材中找最相关的一两页，作为 AI 的事实与方法依据。 */
export function textbookGrounding(conn, learner, assignment, extraText = '') {
  const query = [
    assignment?.title || '',
    ...(Array.isArray(assignment?.questions) ? assignment.questions.map((q) => q.text) : []),
    extraText || '',
  ].join('\n');
  if (query.trim()) {
    try {
      const kb = kbRetrieve(query, {
        subject: assignment?.subject || '',
        grade: learner?.grade || '',
        term: learner?.term || '',
        edition: learner?.edition || '',
      }, { usedIn: 'homework', limit: 4, budgetChars: 1800, scope: learnerScope(learner) });
      if (kb.context) return kb.context;
    } catch (e) {
      console.warn(`[kb] homework 检索失败: ${e.message}`);
    }
  }
  const terms = groundingTerms(query);
  if (!terms.length) return '';
  const books = conn.prepare(
    `SELECT id, title, edition, term, pages FROM textbooks
      WHERE grade=? AND subject=? AND archived=0 AND (term=? OR term='全')
      ORDER BY CASE WHEN edition=? THEN 0 ELSE 1 END,
               CASE WHEN term=? THEN 0 WHEN term='全' THEN 1 ELSE 2 END,
               imported_at DESC
      LIMIT 2`,
  ).all(learner.grade, assignment.subject, learner.term || '', learner.edition || '', learner.term || '');
  if (!books.length) return '';
  const lines = [];
  for (const book of books) {
    let pages = {};
    try { pages = typeof book.pages === 'string' ? JSON.parse(book.pages || '{}') : (book.pages || {}); } catch { pages = {}; }
    const entries = Object.entries(pages)
      .map(([key, text]) => ({ key, page: pageNumber(key), text: String(text || '') }))
      .filter((item) => Number.isFinite(item.page) && item.text.length > 10);
    if (!entries.length) continue;
    const lessons = conn.prepare(
      'SELECT title, page_from, page_to FROM lessons WHERE textbook_id=?',
    ).all(book.id);
    const bestLesson = lessons
      .map((lesson) => {
        const hit = terms.reduce((count, term) => count + (String(lesson.title).includes(term) ? 1 : 0), 0);
        return { lesson, score: hit * 3 };
      })
      .sort((a, b) => b.score - a.score)[0];
    let chosen = [];
    if (bestLesson?.score > 0) {
      const from = pageNumber(bestLesson.lesson.page_from);
      const to = pageNumber(bestLesson.lesson.page_to);
      chosen = entries
        .filter((item) => Number.isFinite(from) && Number.isFinite(to) && item.page >= from && item.page <= to)
        .slice(0, 2);
    }
    if (!chosen.length) {
      chosen = entries
        .map((item) => ({
          ...item,
          score: terms.reduce((count, term) => count + (item.text.includes(term) ? 1 : 0), 0),
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.page - b.page)
        .slice(0, 2);
    }
    if (!chosen.length) continue;
    const lessonText = bestLesson?.score > 0 ? ` · ${bestLesson.lesson.title}` : '';
    lines.push(`【教材依据】${book.title}（${book.edition}）${lessonText}`);
    for (const item of chosen) {
      lines.push(`P${item.page}：${String(item.text).replace(/\s+/g, ' ').slice(0, 1100)}`);
    }
    if (lines.join('\n').length > 2600) break;
  }
  return lines.join('\n').slice(0, 2800);
}

/** 作业辅导上下文：孩子提示词 + 近期/累计学习进度 + 历史作业。 */
export function homeworkTutorContext(conn, learner, assignment, questionText, { evaluation = false } = {}) {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const now = new Date();
  let termStartDate = '';
  let termEndDate = '';
  let termName = '本学期';
  const configuredTerm = conn.prepare(
    "SELECT * FROM terms WHERE is_current=1 ORDER BY created_at DESC LIMIT 1",
  ).get();
  if (configuredTerm?.start_date && configuredTerm?.end_date) {
    termStartDate = configuredTerm.start_date;
    termEndDate = configuredTerm.end_date;
    termName = configuredTerm.name || termName;
  } else {
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const startYear = month >= 8 ? year : (month === 1 ? year - 1 : year);
    const startMonth = month >= 8 || month === 1 ? 9 : 2;
    const endMonth = startMonth === 9 ? 0 : 6;
    const endYear = startMonth === 9 ? startYear + 1 : startYear;
    termStartDate = `${startYear}-${String(startMonth).padStart(2, '0')}-01`;
    termEndDate = `${endYear}-${String(endMonth + 1).padStart(2, '0')}-${startMonth === 9 ? '31' : '31'}`;
  }
  const termSince = new Date(`${termStartDate}T00:00:00`).toISOString();
  const termUntil = new Date(`${termEndDate}T23:59:59.999`).toISOString();
  const termCheckins = Number(conn.prepare(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='lesson.checkin' AND created_at>=? AND created_at<=?",
  ).get(learner.id, termSince, termUntil).c) || 0;
  const termReading = Number(conn.prepare(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='reading.chapter' AND created_at>=? AND created_at<=?",
  ).get(learner.id, termSince, termUntil).c) || 0;
  const termAttempts = conn.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right FROM attempts
      WHERE learner_id=? AND created_at>=? AND created_at<=?`,
  ).get(learner.id, termSince, termUntil);
  const termHomework = conn.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status='reviewed' THEN 1 ELSE 0 END),0) AS reviewed,
            COALESCE(SUM(CASE WHEN status IN ('assigned','tutoring') THEN 1 ELSE 0 END),0) AS open,
            AVG(CASE WHEN score IS NOT NULL THEN score END) AS avg_score
       FROM homework_assignments WHERE learner_id=? AND due_date>=? AND due_date<=?`,
  ).get(learner.id, termStartDate, termEndDate);
  const recentLessons = conn.prepare(
    `SELECT l.title, t.subject, p.updated_at FROM progress p
       JOIN lessons l ON l.id=p.lesson_id JOIN textbooks t ON t.id=l.textbook_id
      WHERE p.learner_id=? ORDER BY p.updated_at DESC LIMIT 6`,
  ).all(learner.id);
  const attempts = conn.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right FROM attempts
      WHERE learner_id=? AND created_at>=?`,
  ).get(learner.id, since);
  const lifetime = conn.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right FROM attempts WHERE learner_id=?`,
  ).get(learner.id);
  const mistakes = conn.prepare(
    `SELECT q.tag, COUNT(*) AS c FROM attempts a JOIN questions q ON q.id=a.question_id
      WHERE a.learner_id=? AND a.correct=0 GROUP BY q.tag ORDER BY c DESC LIMIT 5`,
  ).all(learner.id).map((r) => r.tag).filter(Boolean);
  const reading = conn.prepare(
    'SELECT COUNT(*) AS c FROM reading_progress WHERE learner_id=?',
  ).get(learner.id).c;
  const history = conn.prepare(
    `SELECT due_date, subject, status, score FROM homework_assignments
      WHERE learner_id=? ORDER BY due_date DESC LIMIT 8`,
  ).all(learner.id);
  const questions = conn.prepare(
    'SELECT seq, text FROM homework_questions WHERE homework_id=? ORDER BY seq LIMIT 30',
  ).all(assignment.id);
  const grounding = textbookGrounding(conn, learner, assignment, [questionText, ...questions.map((q) => q.text)].join('\n'));

  const lines = [
    `孩子：${learner.name}，${learner.grade}${learner.term || ''}学期（${stageLabel(stageOfGrade(learner.grade))}）`,
    `家长写的辅导提示词：${learner.ai_profile || '(未填写)'}`,
    `本次作业：${assignment.subject} · ${assignment.title}（${assignment.due_date}）`,
    assignment.teacher_name ? `布置人：老师 ${assignment.teacher_name}` : '布置人：家长',
    '作业题目：',
    ...questions.map((q) => `${q.seq}. ${q.text}`),
    `孩子当前询问：${questionText}`,
    `${termName}：完成课时 ${termCheckins} 节；练习 ${Number(termAttempts.total) || 0} 题${
      Number(termAttempts.total) ? `，正确率 ${Math.round((Number(termAttempts.right) / Number(termAttempts.total)) * 100)}%` : ''
    }；读完 ${termReading} 章课外书；作业 ${Number(termHomework.total) || 0} 份，已批改 ${Number(termHomework.reviewed) || 0} 份${
      termHomework.avg_score == null ? '' : `，均分 ${Math.round(Number(termHomework.avg_score))} 分`
    }，另有 ${Number(termHomework.open) || 0} 份待完成或辅导中`,
    `近期完成课时：${recentLessons.map((x) => `${x.subject}《${x.title}》`).join('、') || '暂无记录'}`,
    `近 30 天练习：${attempts.total || 0} 题，正确 ${attempts.right || 0} 题`,
    `累计练习：${lifetime.total || 0} 题，正确 ${lifetime.right || 0} 题`,
    `近期易错点：${mistakes.join('、') || '暂无'}`,
    `累计阅读进度记录：${reading || 0} 条`,
    `最近作业：${history.map((h) => `${h.due_date} ${h.subject} ${h.status}${h.score == null ? '' : ` ${h.score}分`}`).join('；') || '暂无'}`,
    ...(grounding ? ['教材依据：', grounding] : []),
  ];
  return lines.join('\n');
}


/** 把家长/孩子提交的图片、扫描 PDF 转成 AI 视觉输入；有文字层的 PDF 直接取文字。 */
export async function submissionVisionInput(saved) {
  const images = [];
  const textParts = [];
  const issues = [];
  const maxImages = 8;
  for (let i = 0; i < saved.length; i += 1) {
    const file = saved[i];
    try {
      if (!file.path || !fs.existsSync(file.path)) throw new Error('原文件不存在');
      const buffer = fs.readFileSync(file.path);
      const isPdf = String(file.type || '').includes('pdf') || /\.pdf$/i.test(file.name || '');
      if (isPdf) {
        let text = '';
        try {
          const extracted = await extractPages(buffer, file.name || `提交${i + 1}`);
          text = (extracted.pages || []).join('\n').trim();
        } catch { text = ''; }
        if (text.length >= 20) {
          textParts.push(`【提交 ${i + 1}：${file.name || '作业 PDF'}】\n${text}`);
          continue;
        }
        const room = Math.max(0, maxImages - images.length);
        if (room > 0) {
          const pages = await pdfPageImages(buffer, Math.min(4, room));
          images.push(...pages.slice(0, room));
        }
        if (!text && !images.length) issues.push(`第 ${i + 1} 份 PDF 未能读取`);
      } else if (images.length < maxImages) {
        images.push(`data:${imageMimeOf(file.name)};base64,${buffer.toString('base64')}`);
      } else {
        issues.push(`第 ${i + 1} 张图片超过 AI 单次读取上限，未送入模型`);
      }
    } catch (e) {
      issues.push(`第 ${i + 1} 份未能读取：${e.message}`);
    }
  }
  return {
    images,
    text: [
      textParts.join('\n\n'),
      issues.length ? `读取说明：\n${issues.join('\n')}` : '',
    ].filter(Boolean).join('\n\n').trim(),
  };
}

/** 把模型返回的评价结果归一化，避免脏字段直接写入数据库或前端。 */
export function normalizeHomeworkEvaluation(raw) {
  const score = Math.round(Number(raw?.score));
  if (!Number.isFinite(score)) throw new Error('AI 没有返回有效评分');
  const clampScore = Math.max(0, Math.min(100, score));
  const confidenceRaw = Math.round(Number(raw?.confidence));
  const confidence = Number.isFinite(confidenceRaw) ? Math.max(0, Math.min(100, confidenceRaw)) : 50;
  const text = (value, max) => String(value ?? '').trim().slice(0, max);
  const list = (value) => (Array.isArray(value) ? value : [])
    .map((item) => text(item, 400)).filter(Boolean).slice(0, 5);
  const evaluation = text(raw?.evaluation, 4000);
  if (!evaluation) throw new Error('AI 没有返回评价内容');
  const difficulty = ['基础', '适中', '较难'].includes(raw?.difficulty) ? raw.difficulty : '适中';
  const completion = ['未完成', '部分完成', '基本完成', '完整完成'].includes(raw?.completion)
    ? raw.completion : '部分完成';
  return {
    score: clampScore,
    confidence,
    difficulty,
    completion,
    strengths: list(raw?.strengths),
    issues: list(raw?.issues),
    evaluation,
    suggestion: text(raw?.suggestion, 1200),
  };
}

/** 调用对应学段/学科 AI 老师批改孩子提交的作业。 */
export async function evaluateHomeworkSubmission({ conn, learner, assignment, teacher, extractedText = '', images = [] }) {
  const context = homeworkTutorContext(conn, learner, assignment, '', { evaluation: true });
  const system = `${teacher.system_prompt}

你现在在家长后台批改孩子已经完成的作业，不是对孩子说话，也不会把这段内容直接展示给孩子。
请结合：
1. 孩子的年级与当前学段；
2. 家长填写的孩子特点、学习习惯和辅导提示词；
3. 本学期的课时、练习、阅读与作业完成情况；
4. 近 30 天和累计练习正确率、近期易错点；
5. 本次作业题目的数量、类型、难度与孩子当前水平；
6. 随消息附上的孩子提交照片；模型应直接查看照片，若同时有文字，则是 PDF 文字层或 OCR 补充。

评价要求：
- 先判断作业完成度，再判断正确性和过程；难度只用于解释表现，不能因为题目难就无条件给高分。
- 评分 0-100，按本次作业完成情况独立评分，不要照搬家长之前的分数。
- 性格特点只用于调整措辞，不给孩子贴标签，不做心理诊断。
- 照片或文字可能漏字、错字或看不清。无法确认的地方必须明确说明，不得编造孩子写过的内容；看不清时降低 confidence，评分保守。
- 评价客观、具体、温和，既指出做得好的地方，也指出需要改的地方；这是给家长看的，可以写得比给孩子的话更直接。
- 不使用排名、羞辱、威胁或考试焦虑话术。
- 只输出 JSON，不要输出 Markdown 代码块或额外解释。

JSON 格式：
{"score":0,"confidence":0,"difficulty":"基础|适中|较难","completion":"未完成|部分完成|基本完成|完整完成","strengths":["具体优点"],"issues":["具体问题"],"evaluation":"给家长看的完整评价","suggestion":"下一步具体建议"}`;

  const raw = await chat({
    system,
    user: `${context}

请直接查看随消息附上的孩子作业照片（如果有）。
${extractedText ? `补充文字（来自 PDF 文字层或 OCR，可能不完整）：\n${String(extractedText).slice(0, 20000)}` : ''}`,
    images,
    timeoutMs: 180000,
    trace: {
      feature: 'homework_evaluate',
      learnerId: learner.id,
      learnerName: learner.name,
      refId: assignment.id,
      refTitle: assignment.title,
      meta: { subject: assignment.subject, teacherId: teacher.id, stage: teacher.stage || 'all' },
    },
  });
  return normalizeHomeworkEvaluation(extractJson(raw));
}
