import { chat, modelStatus } from './llm.js';
import { finalizeToc, parseTextbookToc } from './ingest.js';

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}

function clean(value, max = 80) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeAiToc(data, total) {
  const units = [];
  const seen = new Set();
  for (const rawUnit of (Array.isArray(data?.units) ? data.units : []).slice(0, 30)) {
    const unitName = clean(rawUnit?.unit || rawUnit?.u || '目录', 40) || '目录';
    const lessons = [];
    for (const rawLesson of (Array.isArray(rawUnit?.lessons) ? rawUnit.lessons : []).slice(0, 100)) {
      const no = clean(rawLesson?.no ?? rawLesson?.number ?? '', 12);
      const title = clean(rawLesson?.title ?? rawLesson?.t ?? '', 80);
      const page = Math.round(Number(rawLesson?.page ?? rawLesson?.p));
      if (!title || !Number.isFinite(page) || page < 1 || page > 2000) continue;
      const key = `${unitName}|${no}|${title}|${page}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lessons.push({ no, t: title, page });
    }
    if (lessons.length) units.push({ u: unitName, ls: lessons });
  }
  const flat = units.flatMap((unit) => unit.ls);
  if (flat.length < 3) return null;
  // 目录页码应当整体递增；少量异常可容忍，大面积倒退说明模型读错了列。
  let backwards = 0;
  for (let i = 1; i < flat.length; i += 1) if (flat[i].page < flat[i - 1].page) backwards += 1;
  if (backwards > Math.max(2, flat.length * 0.15)) return null;
  return units;
}

/**
 * 教材目录优先交给当前大模型理解版面，再校验页码、排序并换算 PDF 页。
 * 模型不可用或输出不合格时，回退到本地规则解析。
 */
export async function parseTextbookTocSmart(pages, context = {}) {
  const total = pages.length;
  const local = parseTextbookToc(pages);
  if (!modelStatus().usable) {
    return { ...local, ai: false, aiError: '模型未配置' };
  }
  const tocText = pages.slice(0, Math.min(10, total)).map((page, index) => (
    `--- PDF第${index + 1}页 ---\n${String(page || '').slice(0, 6000)}`
  )).join('\n');
  const system = '你是教材目录结构化助手。只输出合法 JSON，不要解释，不要 Markdown。';
  const user = `请从教材前几页的目录文本中还原正确的单元和课时结构。
年级：${context.grade || '未知'}
学期：${context.term || '未知'}
学科：${context.subject || '未知'}
教材：${context.title || '未知'}

重要：教材目录可能是两栏排版，单元标题会集中出现在页首，课文前可能带“阅读”“自读”“*”等栏目符号。
只提取真正的学习单元与课文/章节/小节；忽略封面、版权、目录标题、写作、阅读综合实践、专题学习、整本书阅读、课外古诗词诵读、附录等辅助栏目。
子篇目（例如古诗四首下面的单首诗）不要拆成独立课时。
页码使用目录中印刷的页码，必须是数字；不确定的课时宁可不输出，不要编造。

输出格式：
{"units":[{"unit":"第一单元","lessons":[{"no":"1","title":"春","page":2}]}]}

目录文本：
${tocText}`;
  const refId = context.refId
    || `toc:${context.grade || ''}:${context.term || ''}:${context.subject || ''}:${context.title || ''}`;
  try {
    const raw = await chat({
      system, user, temperature: 0.1, timeoutMs: 90000,
      trace: {
        scope: 'system', feature: 'textbook_toc', refId,
        refTitle: context.title || '教材目录',
        meta: {
          grade: context.grade || '', term: context.term || '',
          subject: context.subject || '', title: context.title || '',
        },
      },
    });
    if (!raw) return { ...local, ai: false, aiError: '模型没有返回内容' };
    const units = normalizeAiToc(extractJson(raw), total);
    if (!units) return { ...local, ai: false, aiError: 'AI 返回的目录未通过校验' };
    const out = finalizeToc(units, total, 'ai-toc', pages);
    const count = out.toc.reduce((sum, unit) => sum + unit.ls.length, 0);
    if (!out.toc.length || count < 3) return { ...local, ai: false, aiError: 'AI 返回的课时过少' };
    return { ...out, ai: true, aiError: '' };
  } catch (e) {
    return { ...local, ai: false, aiError: e.message || 'AI 解析失败' };
  }
}
