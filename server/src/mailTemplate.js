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
  slogan: '本机部署的 AI 书院',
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
    .mail-wrap { padding: 6px 8px 16px !important; }
    .mail-card { width: 100% !important; max-width: 100% !important; }
    .mail-pad { padding-left: 20px !important; padding-right: 20px !important; }
    .mail-top { padding-top: 18px !important; }
    .mail-heading { font-size: 20px !important; }
    .mail-logo { width: 38px !important; height: 38px !important; }
    .mail-foot-logo { width: 48px !important; height: 48px !important; }
    .mail-kv-label { width: 39% !important; }
  }
</style>
</head>
<body bgcolor="${BRAND.page}" style="margin:0;padding:0;background:${BRAND.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="mail-wrap" bgcolor="${BRAND.page}" style="width:100%;table-layout:fixed;background:${BRAND.page};padding:8px 12px 28px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="mail-card" bgcolor="${BRAND.card}" style="width:100%;max-width:600px;background:${BRAND.card};border:1px solid ${BRAND.rule};border-radius:12px;overflow:hidden;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;">

  <tr><td class="mail-pad mail-top" style="padding:22px 32px 18px;border-bottom:1px solid ${BRAND.head};">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td style="padding-right:10px;vertical-align:middle;"><img src="${LOGO}" width="38" height="38" alt="易启学" class="mail-logo" style="display:block;border-radius:9px;"></td>
      <td style="vertical-align:middle;">
        <div style="font-family:'Songti SC','STSong','Noto Serif SC',SimSun,serif;font-size:24px;font-weight:600;line-height:1;letter-spacing:0.02em;color:${BRAND.ink};white-space:nowrap;">${BRAND.name}<span style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:13.5px;font-weight:500;line-height:1;letter-spacing:0.01em;color:${BRAND.ink3};margin-left:11px;">${BRAND.en}</span></div>
        <div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:12.5px;line-height:1.25;color:${BRAND.ink2};margin-top:3px;">${BRAND.slogan}</div>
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

  <tr><td align="center" style="padding:38px 32px 40px;border-top:1px solid ${BRAND.head};background:#fafbfc;">
    <img src="${LOGO}" width="54" height="54" alt="易启学" class="mail-foot-logo" style="display:block;margin:0 auto;border-radius:13px;">
    <div style="margin-top:12px;font-family:'Songti SC','STSong','Noto Serif SC',SimSun,serif;font-size:21px;font-weight:600;line-height:1.2;letter-spacing:0.02em;color:${BRAND.ink};">${BRAND.name}<span style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:12px;font-weight:500;line-height:1;letter-spacing:0.01em;color:${BRAND.ink3};margin-left:7px;">${BRAND.en}</span></div>
    <div style="margin-top:5px;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;font-size:11px;line-height:1.6;color:${BRAND.ink3};">${BRAND.slogan}</div>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;
}

function infoTable(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed;font-size:13px;color:${BRAND.ink2};border:1px solid ${BRAND.rule};border-radius:10px;overflow:hidden;">
    ${rows.map(([label, value], index) => `<tr>
      <td class="mail-kv-label" style="width:34%;padding:9px 12px;background:${index % 2 ? '#fbfcfd' : '#fff'};border-bottom:${index === rows.length - 1 ? '0' : `1px solid ${BRAND.head}`};color:${BRAND.ink3};vertical-align:top;">${esc(label)}</td>
      <td style="padding:9px 12px;background:${index % 2 ? '#fbfcfd' : '#fff'};border-bottom:${index === rows.length - 1 ? '0' : `1px solid ${BRAND.head}`};vertical-align:top;color:${BRAND.ink};font-weight:600;word-break:break-all;overflow-wrap:anywhere;">${esc(value)}</td>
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
    `易启学 EasyTutor · ${BRAND.slogan}`,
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
    `易启学 EasyTutor · ${BRAND.slogan}`,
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
    `易启学 EasyTutor · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}
