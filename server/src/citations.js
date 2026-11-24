const norm = (s) => String(s || '').replace(/\s+/g, '');

/**
 * 校验备课卡的结构与引用。
 * 返回 { ok, errors, verified, unverified }：
 *  - 结构错误 → errors
 *  - 引用对不上 → unverified（不算结构错误，但要标"待核对"）
 */
export function validateCard(card, { pages = {}, standards = [] } = {}) {
  const errors = [];
  const verified = [];
  const unverified = [];
  if (!card || typeof card !== 'object') return { ok: false, errors: ['card 不是对象'], verified, unverified };

  for (const key of ['objective', 'goals', 'key_point', 'difficulty', 'flow', 'citations']) {
    if (!card[key]) errors.push(`缺少 ${key}`);
  }
  if (errors.length) return { ok: false, errors, verified, unverified };

  const flow = card.flow || [];
  const total = flow.reduce((a, s) => a + (Number(s.minutes) || 0), 0);
  if (flow.length < 3) errors.push('flow 至少 3 段');
  if (Number(card.total_minutes) !== total) {
    errors.push(`total_minutes(${card.total_minutes})不等于各环节之和(${total})`);
  }
  if (!card.personalized?.likely_block) errors.push('缺少 personalized.likely_block');

  const cites = card.citations || [];
  if (cites.length < 2) errors.push('citations 至少 2 条');
  if (!cites.some((c) => c.kind === 'textbook')) errors.push('至少 1 条教材引用');
  if (errors.length) return { ok: false, errors, verified, unverified };

  const normPages = Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, norm(v)]));
  const stdPool = standards.map((s) => ({ ref: s.ref, body: norm(s.quote) }));

  cites.forEach((c, i) => {
    const entry = { index: i + 1, kind: c.kind, quote: c.quote, page: c.page, ref: c.ref };
    if (c.kind === 'textbook') {
      const body = normPages[c.page];
      if (!body) unverified.push({ ...entry, reason: `教材里没有页 ${c.page}` });
      else if (norm(c.quote) && body.includes(norm(c.quote))) verified.push({ ...entry, reason: '教材原文逐字命中' });
      else unverified.push({ ...entry, reason: `在 ${c.page} 原文中找不到这句话` });
    } else if (c.kind === 'standard') {
      const pool = stdPool.filter((s) => s.ref === c.ref);
      if (!pool.length) unverified.push({ ...entry, reason: `没有出处为「${c.ref}」的课标条目` });
      else if (pool.some((s) => norm(c.quote) && s.body.includes(norm(c.quote)))) {
        verified.push({ ...entry, reason: '课标条目逐字命中' });
      } else unverified.push({ ...entry, reason: '在对应课标条目中找不到这句话' });
    } else {
      unverified.push({ ...entry, reason: 'kind 只能是 textbook 或 standard' });
    }
  });

  return { ok: unverified.length === 0, errors: [], verified, unverified };
}
