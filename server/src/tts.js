import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { chat, modelStatus } from './llm.js';
import { db, paths } from './db.js';
import { getLessonGuide, pagesInRange } from './prep.js';

/**
 * 孩子端教材讲解：模型以老师口吻写讲解稿，再用 Edge 神经网络语音合成。
 * 朗读稿和音频缓存到 data/tts/，同一页/同一课第二次直接播放。
 */

const TTS_DIR = path.join(paths.DATA_DIR, 'tts');
const VOICE = 'zh-CN-XiaoxiaoNeural';
const VOICE_EN = 'en-US-AriaNeural';
const RATE = '-5%';

const PINYIN_HOMOPHONES = {
  a: '啊', o: '喔', e: '鹅', i: '衣', u: '乌', 'ü': '迂',
  b: '玻', p: '坡', m: '摸', f: '佛', d: '得', t: '特', n: '讷', l: '勒',
  g: '哥', k: '科', h: '喝', j: '鸡', q: '七', x: '西',
  zh: '知', ch: '吃', sh: '诗', r: '日', z: '资', c: '次', s: '思', y: '衣', w: '乌',
};

const TEACHER_PROMPT = `你是一位耐心的小学老师,正在给{grade}学生讲解{subject}教材。
你的任务不是逐字念课本,而是带着学生把这一页/这一课看懂。
输出一段可以直接朗读的讲解稿,要求:
1. 开头用一两句话说明这一页/这一课要学什么,让学生知道该看哪里。
2. 按教材顺序带学生看图和例子:先看什么,再想什么,为什么这样;可以用问题带路,但不要等学生回答,可以给出思考方向。
3. 用孩子听得懂的短句,像面对面说话,语气温和具体;不要用「本节课」「教学目标」这类教案语言。
4. 只讲教材里出现的内容,不补充教材外的知识,不编页码;不要直接给课本练习的答案,只提示方法和思路。
5. 遇到拼音字母或音节,用正确读音的中文同音字写(a→啊,o→喔,e→鹅,b→玻,p→坡,m→摸,f→佛;带声调时选对应声调的常用字);多音字按上下文用同音汉字固定读音;数字和符号按口语读法写。
6. 不要输出标题、序号、括号、markdown、解释说明,只输出讲解稿。
7. 这一页讲解约 1 分钟;这一课讲解约 2 分钟。`;

function sha1(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

function pageNumber(value) {
  const match = String(value || '').match(/\d+/);
  return match ? Number(match[0]) : 0;
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function pinyinFallback(text) {
  return String(text).replace(/(?<![A-Za-z])([a-zA-ZüÜ]{1,6})(?![A-Za-z])/g, (match) => {
    const key = match.toLowerCase();
    return PINYIN_HOMOPHONES[key] || match;
  });
}

function loadLessonContext(meta) {
  if (!meta?.lessonId) return null;
  const lesson = db.prepare(
    `SELECT l.*, t.title AS book_title, t.subject, t.grade, t.term AS book_term, t.pages, t.edition
       FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
  ).get(String(meta.lessonId));
  if (!lesson) return null;
  const pagesMap = typeof lesson.pages === 'string' ? JSON.parse(lesson.pages || '{}') : lesson.pages;
  const pages = pagesInRange(pagesMap, lesson.page_from, lesson.page_to);
  return {
    lesson,
    pages,
    guide: getLessonGuide(lesson),
    grade: meta.grade || lesson.grade || '',
    subject: meta.subject || lesson.subject || '',
  };
}

function lessonText(ctx) {
  return Object.entries(ctx.pages || {})
    .sort((a, b) => pageNumber(a[0]) - pageNumber(b[0]))
    .map(([page, text]) => `【${page}】${String(text || '')}`)
    .join('\n')
    .slice(0, 4000);
}

function pageText(ctx, label) {
  const entries = Object.entries(ctx.pages || {})
    .sort((a, b) => pageNumber(a[0]) - pageNumber(b[0]));
  if (!entries.length) return '';
  const wanted = pageNumber(label);
  const hit = entries.find(([page]) => pageNumber(page) === wanted);
  return String((hit || entries[0])[1] || '');
}

function guideHint(ctx) {
  const guide = ctx?.guide;
  if (!guide?.available) return '';
  const points = (guide.keyPoints || [])
    .slice(0, 4)
    .map((point) => `${point.name || ''}:${point.explain || ''}`)
    .filter((item) => item !== ':');
  return [guide.summary, ...points].filter(Boolean).join('\n');
}

function fallbackTeacherScript(content, meta, ctx) {
  const title = ctx?.lesson?.title || meta.lessonTitle || '';
  const pages = meta.page
    || (ctx?.lesson ? `${ctx.lesson.page_from}-${ctx.lesson.page_to}` : '');
  const summary = ctx?.guide?.available ? ctx.guide.summary : '';
  const points = ctx?.guide?.available
    ? (ctx.guide.keyPoints || []).map((point) => point.name).filter(Boolean).slice(0, 3).join('、')
    : '';
  const lead = title
    ? `这一课我们学习《${title}》。${summary || ''}${points ? `重点看${points}。` : ''}请看课本${pages ? ` ${pages} ` : ''}，先看图，再读文字。`
    : `请看课本${pages ? ` ${pages} ` : ''}，先看图，再读文字。`;
  return `${lead}${pinyinFallback(content)}`;
}

async function readCachedScript(file) {
  try { return await fsp.readFile(file, 'utf8'); } catch { return ''; }
}

async function writeCachedScript(file, script) {
  await fsp.mkdir(TTS_DIR, { recursive: true });
  await fsp.writeFile(file, script, 'utf8');
}

async function buildTeacherScript(text, meta) {
  if (meta?.mode !== 'textbook') return String(text || '');
  const ctx = loadLessonContext(meta);
  const scope = meta.scope === 'lesson' ? 'lesson' : 'page';
  let content = String(text || '').trim();
  if (scope === 'lesson' && ctx) content = lessonText(ctx) || content;
  if (scope === 'page' && !content && ctx) content = pageText(ctx, meta.page);
  if (!content) return '';

  const grade = meta.grade || ctx?.grade || '';
  const subject = meta.subject || ctx?.subject || '';
  const title = ctx?.lesson?.title || meta.lessonTitle || '';
  const hint = guideHint(ctx);
  const key = sha1(`teacher:${scope}:${meta.lessonId || ''}:${meta.page || ''}:${grade}:${subject}:${sha1(content)}:${sha1(hint)}`);
  const file = path.join(TTS_DIR, `script-${key}.txt`);
  const cached = await readCachedScript(file);
  if (cached) return cached;

  const fallback = fallbackTeacherScript(content, { ...meta, lessonTitle: title }, ctx);
  if (!modelStatus().usable) return fallback;

  try {
    const user = [
      `年级:${grade} 学科:${subject} 课时:${title}`,
      `页码:${scope === 'lesson'
        ? `${ctx?.lesson?.page_from || ''}-${ctx?.lesson?.page_to || ''}`
        : (meta.page || '')}`,
      hint ? `本课学习建议(参考,不要照抄):\n${hint}` : '',
      '## 教材原文(只讲这里出现的内容)',
      content.slice(0, 4000),
      scope === 'lesson' ? '请写这一课的老师讲解稿。' : '请写这一页的老师讲解稿。',
    ].filter(Boolean).join('\n');
    const raw = await chat({
      system: TEACHER_PROMPT.replace('{grade}', grade).replace('{subject}', subject),
      user,
      temperature: 0.4,
      timeoutMs: 45000,
      trace: {
        feature: 'tts_script',
        learnerId: meta.learnerId || null,
        learnerName: '',
        meta: { grade, subject, lesson: title, scope },
      },
    });
    const script = String(raw || '')
      .replace(/^```[a-z]*\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/^(好的[，,]?|讲解稿[:：]|朗读稿[:：])\s*/i, '')
      .trim();
    if (!script || script.length > 2500 || /^(抱歉|我无法|我不能)/.test(script)) {
      throw new Error('讲解稿格式不可用');
    }
    await writeCachedScript(file, script);
    return script;
  } catch (e) {
    console.warn('[tts] 老师讲解稿生成失败，回退朗读:', e.message);
    return fallback;
  }
}

async function synth(script, voice = VOICE) {
  const key = sha1(`audio:${voice}:${RATE}:${script}`);
  const file = path.join(TTS_DIR, `audio-${key}.mp3`);
  if (fs.existsSync(file)) return fsp.readFile(file);

  const tts = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: 60000 });
  try {
    await fsp.mkdir(TTS_DIR, { recursive: true });
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(escapeXml(script), { rate: RATE });
    const chunks = [];
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      const timer = setTimeout(() => finish(reject, new Error('语音合成超时')), 60000);
      timer.unref?.();
      audioStream.on('data', (chunk) => chunks.push(chunk));
      audioStream.on('end', () => finish(resolve));
      audioStream.on('close', () => finish(resolve));
      audioStream.on('error', (error) => finish(reject, error));
    });
    const buffer = Buffer.concat(chunks);
    if (!buffer.length) throw new Error('语音合成没有返回音频');
    await fsp.writeFile(file, buffer);
    return buffer;
  } finally {
    try { tts.close(); } catch { /* ignore */ }
  }
}

const pending = new Map();

/** 生成教材讲解音频；相同的讲解稿并发请求只会合成一次。 */
export async function synthesizeTts(text, meta = {}) {
  const script = await buildTeacherScript(text, meta);
  if (!script) throw Object.assign(new Error('没有可讲解的内容'), { status: 400 });
  const voice = meta.mode === 'textbook'
    ? VOICE
    : (meta.subject === '英语' ? VOICE_EN : VOICE);
  const key = sha1(`audio:${voice}:${RATE}:${script}`);
  if (pending.has(key)) return pending.get(key);
  const job = synth(script, voice);
  pending.set(key, job);
  try {
    return await job;
  } finally {
    pending.delete(key);
  }
}
