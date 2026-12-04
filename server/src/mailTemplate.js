/**
 * 易生花通知邮件模板。
 *
 * 与站内品牌保持一致：笔尖生花 Logo、易生花 / EasyTutor、暖琥珀强调色。
 * 邮件客户端默认拦截远程图片，所以 Logo 以 base64 内嵌；版式用表格 + 内联样式，
 * 保证 QQ 邮箱、iCloud、Gmail 等客户端都能稳定显示。
 */
const LOGO = 'data:image/png;base64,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';

const BRAND = {
  name: '易生花',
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
      <td style="padding-right:10px;vertical-align:middle;"><img src="${LOGO}" width="38" height="38" alt="易生花" class="mail-logo" style="display:block;border-radius:9px;"></td>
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
    <img src="${LOGO}" width="54" height="54" alt="易生花" class="mail-foot-logo" style="display:block;margin:0 auto;border-radius:13px;">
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
  const subject = `【易生花】${name}的${categoryLabel}时间已用完`;
  const heading = `${name}的「${categoryLabel}」时间已用完`;
  const intro = `系统检测到孩子今天的${categoryLabel}时间已经达到上限。这是自动提醒，方便你及时了解孩子的使用情况。`;
  const rows = baseRows(learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds);
  if (requestCount > 0) rows.push(['今日已申请加时', `${requestedMinutes} 分钟（${requestCount} 次）`]);
  const body = `${highlight('今日用量', `${formatDuration(usedSeconds)} / ${formatDuration(limitSeconds)}`, '已达到每日上限')}
    ${infoTable(rows)}`;
  const steps = [
    '登录易生花家庭后台，进入「孩子」页面；',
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
    `易生花 EasyTutor · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}

export function renderUsageRequestMail({
  learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds,
  requestedMinutes, cumulativeRequestedMinutes, requestCount,
}) {
  const name = learner?.name || '孩子';
  const subject = `【易生花】${name}申请更多${categoryLabel}时间（今日累计 ${cumulativeRequestedMinutes} 分钟）`;
  const heading = `${name}申请更多「${categoryLabel}」时间`;
  const intro = `孩子在易生花学习台点击了「申请更多时间」。这不是系统自动放行，是否调整今天的限额由你决定。`;
  const rows = [
    ...baseRows(learner, categoryLabel, date, usedSeconds, limitSeconds, totalUsedSeconds),
    ['本次申请', `${requestedMinutes} 分钟`],
    ['今日累计申请', `${cumulativeRequestedMinutes} 分钟（${requestCount} 次）`],
  ];
  const body = `${highlight('本次申请', `+${requestedMinutes} 分钟`, `今日累计申请 ${cumulativeRequestedMinutes} 分钟，共 ${requestCount} 次`)}
    ${infoTable(rows)}`;
  const steps = [
    '登录易生花家庭后台，进入「孩子」页面；',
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
    `易生花 EasyTutor · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}

export function renderMailTest({ toEmail, fromEmail, sentAt = new Date() }) {
  const subject = '【易生花】邮件通知配置测试';
  const heading = '邮件通知已经接通';
  const intro = '这是一封测试邮件。收到它，说明易生花的 SMTP 配置可用，之后孩子用量耗尽或申请更多时间时，就会发送到这个邮箱。';
  const rows = [
    ['收件邮箱', toEmail || ''],
    ['发件邮箱', fromEmail || ''],
    ['发送时间', formatMailTime(sentAt)],
    ['模板品牌', `${BRAND.name} · ${BRAND.en}`],
  ];
  const html = shell({
    preview: '易生花邮件通知配置测试成功。',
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
    '易生花邮件通知配置测试',
    '',
    ...rows.map(([k, v]) => `${k}：${v}`),
    '',
    `易生花 EasyTutor · ${BRAND.slogan}`,
  ].join('\n');
  return { subject, html, text };
}
