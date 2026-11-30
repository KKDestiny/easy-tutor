/**
 * 易启学通知邮件模板。
 *
 * 与站内品牌保持一致：折页灯 Logo、易启学 / EasyTutor、暖琥珀强调色。
 * 邮件客户端默认拦截远程图片，所以 Logo 以 base64 内嵌；版式用表格 + 内联样式，
 * 保证 QQ 邮箱、iCloud、Gmail 等客户端都能稳定显示。
 */
const LOGO = 'data:image/png;base64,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';

const BRAND = {
  name: '易启学',
  en: 'EasyTutor',
  slogan: '家庭私有化 AI 家教',
  accent: '#9a6210',
  accentDeep: '#75490a',
  accentTint: '#f6ecda',
  ink: '#18222d',
  ink2: '#5f6c79',
  ink3: '#71808d',
  page: '#f3f5f7',
  card: '#ffffff',
  rule: '#dce3e9',
  head: '#eef2f5',
};

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const p2 = (n) => String(n).padStart(2, '0');

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total} 秒`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

export function formatMailDay(value) {
  const text = String(value || '');
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return text;
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function formatMailTime(value = new Date()) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function shell({ preview, badge, heading, intro, body, steps, footerNote = '' }) {
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="only light">
<meta name="supported-color-schemes" content="only light">
<title>${esc(heading)}</title>
<style>
  :root { color-scheme: only light; }
  @media (max-width: 480px) {
    .mail-wrap { padding: 14px 8px !important; }
    .mail-card { width: 100% !important; }
    .mail-pad { padding-left: 20px !important; padding-right: 20px !important; }
    .mail-top { padding-top: 20px !important; }
    .mail-heading { font-size: 20px !important; }
    .mail-logo { width: 42px !important; height: 42px !important; }
    .mail-kv-label { width: 39% !important; }
  }
</style>
</head>
<body bgcolor="${BRAND.page}" style="margin:0;padding:0;background:${BRAND.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="mail-wrap" bgcolor="${BRAND.page}" style="background:${BRAND.page};padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" class="mail-card" bgcolor="${BRAND.card}" style="width:600px;max-width:100%;background:${BRAND.card};border:1px solid ${BRAND.rule};border-radius:12px;overflow:hidden;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;">

  <tr><td class="mail-pad mail-top" style="padding:26px 32px 18px;border-bottom:1px solid ${BRAND.head};">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="padding-right:12px;"><img src="${LOGO}" width="46" height="46" alt="易启学" class="mail-logo" style="display:block;border-radius:11px;"></td>
      <td>
        <div style="font-size:18px;font-weight:700;color:${BRAND.ink};letter-spacing:0.04em;">${BRAND.name}<span style="margin-left:7px;font-size:11px;font-weight:600;letter-spacing:0.16em;color:${BRAND.ink3};">${BRAND.en}</span></div>
        <div style="font-size:12px;color:${BRAND.ink3};margin-top:4px;">${BRAND.slogan}</div>
      </td>
    </tr></table>
  </td></tr>

  <tr><td class="mail-pad" style="padding:28px 32px 6px;">
    <span style="display:inline-block;padding:4px 9px;border-radius:999px;background:${BRAND.accentTint};color:${BRAND.accentDeep};font-size:11px;font-weight:700;letter-spacing:0.08em;">${esc(badge)}</span>
    <h1 class="mail-heading" style="margin:14px 0 12px;font-size:23px;line-height:1.45;color:${BRAND.ink};font-weight:700;">${esc(heading)}</h1>
    <p style="margin:0;font-size:14px;line-height:1.9;color:${BRAND.ink2};">${intro}</p>
  </td></tr>

  <tr><td class="mail-pad" style="padding:20px 32px 8px;">${body}</td></tr>

  <tr><td class="mail-pad" style="padding:8px 32px 26px;">
    <div style="font-size:14px;font-weight:700;color:${BRAND.ink};margin-bottom:9px;">接下来怎么做</div>
    <ol style="margin:0;padding-left:20px;font-size:13.5px;line-height:2;color:${BRAND.ink2};">
      ${steps.map((step) => `<li>${esc(step)}</li>`).join('')}
    </ol>
    ${footerNote ? `<p style="margin:12px 0 0;font-size:12px;line-height:1.8;color:${BRAND.ink3};">${esc(footerNote)}</p>` : ''}
  </td></tr>

  <tr><td align="center" style="padding:42px 32px 46px;background:${BRAND.card};">
    <img src="${LOGO}" width="42" height="42" alt="易启学" class="mail-logo" style="display:block;margin:0 auto;border-radius:10px;">
  </td></tr>

  <tr><td class="mail-pad" style="padding:20px 32px 24px;border-top:1px solid ${BRAND.head};background:#fafbfc;">
    <div style="font-size:12px;line-height:1.9;color:${BRAND.ink3};">
      <b style="font-weight:600;color:${BRAND.ink2};">${BRAND.name}</b> · ${BRAND.slogan}<br>
      此邮件由易启学家庭学习台自动发送，请勿直接回复。
    </div>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;
}

function infoTable(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;color:${BRAND.ink2};border:1px solid ${BRAND.rule};border-radius:10px;overflow:hidden;">
    ${rows.map(([label, value], index) => `<tr>
      <td class="mail-kv-label" style="width:34%;padding:9px 12px;background:${index % 2 ? '#fbfcfd' : '#fff'};border-bottom:${index === rows.length - 1 ? '0' : `1px solid ${BRAND.head}`};color:${BRAND.ink3};vertical-align:top;">${esc(label)}</td>
      <td style="padding:9px 12px;background:${index % 2 ? '#fbfcfd' : '#fff'};border-bottom:${index === rows.length - 1 ? '0' : `1px solid ${BRAND.head}`};vertical-align:top;color:${BRAND.ink};font-weight:600;">${esc(value)}</td>
    </tr>`).join('')}
  </table>`;
}

function highlight(label, value, note) {
  return `<div style="margin-bottom:16px;padding:16px 18px;border:1px solid ${BRAND.rule};border-radius:10px;background:${BRAND.accentTint};">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.1em;color:${BRAND.accent};margin-bottom:6px;">${esc(label)}</div>
    <div style="font-size:25px;line-height:1.2;font-weight:700;color:${BRAND.accentDeep};">${esc(value)}</div>
    ${note ? `<div style="margin-top:6px;font-size:12px;line-height:1.7;color:${BRAND.ink2};">${esc(note)}</div>` : ''}
  </div>`;
}

function baseRows(learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds) {
  return [
    ['孩子', `${learner.name || '孩子'}${learner.grade ? ` · ${learner.grade}` : ''}`],
    ['模块', categoryLabel],
    ['日期', formatMailDay(date)],
    ['今日已使用', formatDuration(usedSeconds)],
    ['每日限额', formatDuration(limitSeconds)],
    ['累计使用', formatDuration(totalUsedSeconds)],
  ];
}

export function renderUsageExhaustedMail({
  learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds,
  requestedMinutes = 0, requestCount = 0,
}) {
  const name = learner?.name || '孩子';
  const subject = `【易启学】${name}的${categoryLabel}时间已用完`;
  const heading = `${name}的「${categoryLabel}」时间已用完`;
  const intro = `系统检测到孩子今天的${categoryLabel}时间已经达到上限。这是自动提醒，方便你及时了解孩子的使用情况。`;
  const rows = baseRows(learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds);
  if (requestCount > 0) rows.push(['今日已申请加时', `${requestedMinutes} 分钟（${requestCount} 次）`]);
  const body = `${highlight('今日用量', `${formatDuration(usedSeconds)} / ${formatDuration(limitSeconds)}`, '已达到每日上限')}
    ${infoTable(rows)}`;
  const steps = [
    '登录易启学家庭后台，进入「孩子」页面；',
    '打开孩子的「使用时长与限额」，查看今天各模块的用量；',
    '如确有需要，可以调整限额或重置今天的使用时长；孩子也可以在学习台点击「申请更多时间」。',
  ];
  const html = shell({
    preview: `${name} 的${categoryLabel}时间已用完，今日已使用 ${formatDuration(usedSeconds)}。`,
    badge: '用量提醒',
    heading, intro, body, steps,
  });
  const text = [
    `${name} 的「${categoryLabel}」时间已用完。`,
    '',
    ...rows.map(([k, v]) => `${k}：${v}`),
    '',
    '接下来：',
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    '',
    `易启学 · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}

export function renderUsageRequestMail({
  learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds,
  requestedMinutes, cumulativeRequestedMinutes, requestCount,
}) {
  const name = learner?.name || '孩子';
  const subject = `【易启学】${name}申请更多${categoryLabel}时间（今日累计 ${cumulativeRequestedMinutes} 分钟）`;
  const heading = `${name}申请更多「${categoryLabel}」时间`;
  const intro = `孩子在易启学学习台点击了「申请更多时间」。这不是系统自动放行，是否调整今天的限额由你决定。`;
  const rows = [
    ...baseRows(learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds),
    ['本次申请', `${requestedMinutes} 分钟`],
    ['今日累计申请', `${cumulativeRequestedMinutes} 分钟（${requestCount} 次）`],
  ];
  const body = `${highlight('本次申请', `+${requestedMinutes} 分钟`, `今日累计申请 ${cumulativeRequestedMinutes} 分钟，共 ${requestCount} 次`)}
    ${infoTable(rows)}`;
  const steps = [
    '登录易启学家庭后台，进入「孩子」页面；',
    '打开孩子的「使用时长与限额」，查看该模块的已用时长与申请记录；',
    '决定是否临时增加限额，或重置今天的使用时长；调整后孩子无需重新登录。',
  ];
  const html = shell({
    preview: `${name} 申请增加 ${requestedMinutes} 分钟${categoryLabel}时间，今日累计申请 ${cumulativeRequestedMinutes} 分钟。`,
    badge: '加时申请',
    heading, intro, body, steps,
    footerNote: '如果孩子多次申请，本邮件会累计显示今天该模块的申请总时长和次数。',
  });
  const text = [
    `${name} 申请更多「${categoryLabel}」时间。`,
    '',
    ...rows.map(([k, v]) => `${k}：${v}`),
    '',
    '接下来：',
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    '',
    '如果孩子多次申请，本邮件会累计显示今天该模块的申请总时长和次数。',
    '',
    `易启学 · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}

export function renderMailTest({ toEmail, fromEmail, sentAt = new Date() }) {
  const subject = '【易启学】邮件通知配置测试';
  const heading = '邮件通知已经接通';
  const intro = '这是一封测试邮件。收到它，说明易启学的 SMTP 配置可用，之后孩子用量耗尽或申请更多时间时，就会发送到这个邮箱。';
  const rows = [
    ['收件邮箱', toEmail || ''],
    ['发件邮箱', fromEmail || ''],
    ['发送时间', formatMailTime(sentAt)],
    ['模板品牌', `${BRAND.name} · ${BRAND.en}`],
  ];
  const html = shell({
    preview: '易启学邮件通知配置测试成功。',
    badge: '配置测试',
    heading, intro,
    body: infoTable(rows),
    steps: [
      '无需进行其他操作，本邮件仅用于确认 SMTP 配置；',
      '如果收件箱没有看到，请检查垃圾邮件或拦截规则；',
      '后续用量提醒和加时申请会自动发送到配置的通知邮箱。',
    ],
  });
  const text = [
    '易启学邮件通知配置测试',
    '',
    ...rows.map(([k, v]) => `${k}：${v}`),
    '',
    `易启学 · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}
