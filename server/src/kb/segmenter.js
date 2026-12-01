const STOPWORDS = new Set([
  '的', '了', '是', '在', '和', '与', '有', '就', '不', '都', '一', '这', '那', '我', '你', '他', '她', '它',
  '们', '吗', '呢', '吧', '啊', '呀', '哦', '嗯', '着', '过', '也', '还', '又', '很', '太', '更', '最',
  '一个', '我们', '你们', '他们', '她们', '什么', '怎么', '为什么', '可以', '这个', '那个', '这些', '那些',
  '因为', '所以', '但是', '如果', '然后', '已经', '没有', '不是', '就是', '以及', '或者', '而且', '还有',
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'was', 'were',
]);

const CJK = /[\u3400-\u9fff]/;
const WORD = /[\p{L}\p{N}]/u;
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('zh-Hans', { granularity: 'word' })
  : null;

function normalizeTerm(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

/**
 * 中文分词：优先 Intl.Segmenter；再补 CJK bigram，避免生僻词/教材术语被切碎后召回不到。
 * 返回的是可索引的 term 列表，允许重复（用于 tf）。
 */
export function tokenize(text) {
  const raw = String(text || '').slice(0, 40_000);
  if (!raw) return [];
  const terms = [];
  if (segmenter) {
    for (const part of segmenter.segment(raw)) {
      if (!part.isWordLike) continue;
      const term = normalizeTerm(part.segment);
      if (!term) continue;
      if (term.length === 1 && !/\d/.test(term)) continue;
      if (STOPWORDS.has(term)) continue;
      terms.push(term);
    }
  } else {
    for (const piece of raw.match(/[\p{L}\p{N}]+/gu) || []) {
      const term = normalizeTerm(piece);
      if (term && !STOPWORDS.has(term)) terms.push(term);
    }
  }

  // CJK bigram：只对连续中文串补，数字/英文不补。
  for (const run of raw.match(/[\u3400-\u9fff]{2,}/g) || []) {
    if (!CJK.test(run)) continue;
    for (let i = 0; i < run.length - 1; i += 1) {
      const term = run.slice(i, i + 2);
      if (STOPWORDS.has(term)) continue;
      // 单字 + 单字组成的虚词组合常见，交给停用词表过滤；其余保留。
      terms.push(term);
    }
  }

  // 防止超长页面把倒排表撑爆；40k 字符的页面最多保留 6k 个 term。
  return terms.slice(0, 6000);
}

export function termsOf(text) {
  const seen = new Set();
  const out = [];
  for (const term of tokenize(text)) {
    if (seen.has(term)) continue;
    seen.add(term);
    out.push(term);
  }
  return out;
}

export function tokenCount(text) {
  return tokenize(text).length;
}

export function isStopword(term) {
  return STOPWORDS.has(String(term || '').toLowerCase());
}

export { WORD };
