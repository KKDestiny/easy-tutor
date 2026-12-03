const BASE = process.argv[2] || 'http://127.0.0.1:8096';
const ADMIN_PW = process.argv[3] || 'accept123';
const ADMIN_USER = process.argv[4] || 'admin';
const SUFFIX = Date.now().toString(36);
let passed = 0;
const ok = (cond, name, extra = '') => {
  if (!cond) throw new Error(`FAIL: ${name}${extra ? ` · ${extra}` : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}${extra ? ` · ${extra}` : ''}`);
};
async function req(path, { method = 'GET', token, body, expect = 200 } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (res.status !== expect) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, data };
}
const status = (await req('/api/setup/status')).data;
if (!status.needsSetup) {
  console.error('验收库已经初始化过，请换一个空 DATA_DIR 后重试。');
  process.exit(1);
}
const setup = (await req('/api/setup', {
  method: 'POST',
  body: { username: ADMIN_USER, password: ADMIN_PW, mode: 'family', childName: `计时${SUFFIX}`, grade: '三年级', term: '上', edition: '人教版' },
})).data;
const token = setup.token;
const learner = (await req('/api/learners', { token })).data[0];
ok(learner.usageLimits?.ai === 30 && learner.usageLimits?.video === 30
  && learner.usageLimits?.audio === 30 && learner.usageLimits?.reading === 30,
  '孩子默认有 AI、视频、音频、阅读四类限额');
let usage = (await req(`/api/learners/${learner.id}/usage`, { token })).data;
ok(usage.categories.length === 4 && usage.totalUsedSeconds === 0, '四类时长初始为 0');
const kid = (await req('/api/auth/switch', { method: 'POST', token, body: { learnerId: learner.id } })).data;
usage = (await req(`/api/learners/${learner.id}/heartbeat`, { method: 'POST', token: kid.token, body: {} })).data;
ok(usage.totalUsedSeconds === 0, '只打开页面、不携带活动类型时不计时');
for (const [category, seconds] of [['ai', 70], ['video', 40], ['audio', 10], ['reading', 5]]) {
  usage = (await req(`/api/learners/${learner.id}/heartbeat`, { method: 'POST', token: kid.token, body: { category, seconds } })).data;
}
const used = Object.fromEntries(usage.categories.map((c) => [c.key, c.usedSeconds]));
ok(used.ai === 70 && used.video === 40 && used.audio === 10 && used.reading === 5, '听的、看的、AI、阅读分别累计', JSON.stringify(used));
usage = (await req(`/api/learners/${learner.id}/usage/reset`, { method: 'POST', token, body: { category: 'audio' } })).data;
const afterReset = Object.fromEntries(usage.categories.map((c) => [c.key, c.usedSeconds]));
ok(afterReset.audio === 0 && afterReset.ai === 70 && afterReset.video === 40 && afterReset.reading === 5, '重置某类时长不影响其他类别', JSON.stringify(afterReset));
await req(`/api/learners/${learner.id}`, { method: 'PATCH', token, body: { usageLimits: { ai: 1, video: 0, audio: null, reading: 60 } } });
usage = (await req(`/api/learners/${learner.id}/usage`, { token })).data;
ok(usage.limits.ai === 1 && usage.limits.video === 0 && usage.limits.audio === null && usage.limits.reading === 60, '每个孩子可分别设置四类限额');
await req(`/api/learners/${learner.id}/heartbeat`, { method: 'POST', token: kid.token, body: { category: 'ai', seconds: 60 } });
const blockedAsk = await req(`/api/learners/${learner.id}/ask`, { method: 'POST', token: kid.token, body: { text: '帮我讲一下' }, expect: 429 });
ok(blockedAsk.data.category === 'ai', 'AI 提问时间用完后拒绝新提问');
usage = (await req(`/api/learners/${learner.id}/usage`, { token })).data;
ok(usage.categories.find((c) => c.key === 'video').blocked === true, '0 分钟表示禁止并立即达到上限');
ok(usage.categories.find((c) => c.key === 'audio').unlimited === true, '空值表示不限制');
await req(`/api/learners/${learner.id}/usage/reset`, { method: 'POST', token: kid.token, body: { category: 'ai' }, expect: 403 });
ok(true, '孩子不能自行重置时长');
const reset = (await req(`/api/learners/${learner.id}/usage/reset`, { method: 'POST', token, body: { category: 'ai' } })).data;
ok(reset.categories.find((c) => c.key === 'ai').usedSeconds === 0, '家长可重置单个分类');
const second = (await req('/api/learners', {
  method: 'POST', token,
  body: { name: `计时二号${SUFFIX}`, grade: '一年级', usageLimits: { ai: 5, video: 10, audio: null, reading: 0 } },
  expect: 201,
})).data;
const secondUsage = (await req(`/api/learners/${second.id}/usage`, { token })).data;
const firstUsage = (await req(`/api/learners/${learner.id}/usage`, { token })).data;
ok(secondUsage.limits.ai === 5 && secondUsage.limits.video === 10
  && secondUsage.limits.audio === null && secondUsage.limits.reading === 0
  && firstUsage.limits.ai === 1 && firstUsage.limits.audio === null,
  '不同孩子的四类时长限额互相独立');
const history = (await req(`/api/learners/${learner.id}/usage/history?days=371`, { token })).data;
ok(history.days === 371 && history.categories.length === 371, '历史接口支持近一年逐日数据', `${history.days} 天`);
ok(history.categories.every((day) => Object.keys(day.categories).length === 4), '历史每日数据包含四类内容');
console.log(`\n通过 ${passed} 项，失败 0 项（分类时长）`);
