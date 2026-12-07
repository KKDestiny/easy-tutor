import { chat } from './llm.js';

/**
 * 家庭活动 AI 能力：行程草稿规划、游记/朋友圈文案。
 * llm.chat 未配置供应商时返回 null，这里统一回退到本地模板，保证功能可用。
 */

const TYPE_LABEL = { travel: '旅游', outdoor: '户外活动', school: '学校活动', other: '活动' };

function participantsText(participants = []) {
  if (!participants.length) return '全家';
  return participants.map((p) => p.name || p.id).join('、');
}

function daysBrief(days = [], items = []) {
  return days.map((d) => {
    const dayItems = items
      .filter((it) => it.dayId === d.id)
      .map((it) => `  - [${it.category}] ${it.title}${it.vehicleNo ? `(${it.vehicleNo})` : ''}${it.place ? ` @${it.place}` : ''}`)
      .join('\n');
    const notes = d.notes ? `\n  记录：${d.notes.slice(0, 160)}` : '';
    return `第${d.dayIndex}天${d.date ? `(${d.date})` : ''}${d.title ? ` ${d.title}` : ''}${d.location ? ` @${d.location}` : ''}${notes}\n${dayItems}`;
  }).join('\n');
}

/** AI 行程草稿：目的地 + 天数 + 偏好 → 每天的行程条目建议（JSON）。 */
export async function draftItinerary({ activity, days = [], preferences = '' }) {
  const system = '你是家庭亲子旅行规划助手。输出 JSON，不要输出多余文字。';
  const user = `请为一个家庭活动规划行程草稿。
活动：${activity.title}（${TYPE_LABEL[activity.type] || '活动'}）
目的地/地点：${activity.location || '未定'}
日期：${activity.startDate || '未定'} 至 ${activity.endDate || '未定'}，共 ${Math.max(days.length, 1)} 天
参与者：${participantsText(activity.participants)}
偏好与备注：${preferences || '无'}

输出 JSON 数组，每天一个对象：
[{"dayIndex":1,"title":"当天主题","items":[{"category":"transport|hotel|spot|meal|free|other","title":"条目名","vehicleNo":"车次/航班号(无则空)","place":"地点","startTime":"HH:mm","endTime":"HH:mm","notes":"备注"}]}]
安排要适合孩子节奏，每天不超过 5 个条目，含用餐与休息。只输出 JSON。`;

  const out = await chat({ system, user, temperature: 0.5, timeoutMs: 90000, trace: { feature: 'activity_itinerary' } });
  if (out) {
    try {
      const parsed = JSON.parse(String(out).replace(/^```(?:json)?|```$/g, '').trim());
      if (Array.isArray(parsed)) return { source: 'ai', days: parsed };
    } catch { /* 回退模板 */ }
  }
  return { source: 'template', days: templateItinerary(activity, days.length) };
}

function templateItinerary(activity, dayCount = 1) {
  const n = Math.max(1, Math.min(dayCount || 1, 7));
  const days = [];
  for (let i = 1; i <= n; i += 1) {
    days.push({
      dayIndex: i,
      title: i === 1 ? '出发与安顿' : (i === n ? '返程' : `第${i}天游玩`),
      items: [
        { category: 'meal', title: '早餐', place: '住处附近', startTime: '08:00', endTime: '08:30', notes: '' },
        { category: 'spot', title: i === 1 ? '抵达后周边散步' : `景点游玩 Day${i}`, place: activity.location || '待定', startTime: '09:30', endTime: '12:00', notes: '注意孩子的体力与防晒' },
        { category: 'meal', title: '午餐', place: '当地餐厅', startTime: '12:00', endTime: '13:00', notes: '' },
        { category: 'free', title: '午休', place: '', startTime: '13:00', endTime: '15:00', notes: '孩子午休，家长自由安排' },
        { category: 'spot', title: i === n ? '返程' : '轻松的下午活动', place: activity.location || '待定', startTime: '15:30', endTime: '18:00', notes: i === n ? '提前 1 小时到站/机场' : '' },
        { category: 'meal', title: '晚餐', place: '', startTime: '18:30', endTime: '19:30', notes: '' },
      ],
    });
  }
  return days;
}

/** AI 文案：游记 / 朋友圈 / 孩子视角日记。style 决定语气。 */
export async function generateCaption({ activity, days = [], items = [], logs = [], style = 'moments' }) {
  const STYLE = {
    moments: '朋友圈文案：轻松有温度，200 字以内，可带 2-3 个 emoji，结尾不用话题标签',
    journal: '游记长文：400-600 字，有画面感，按时间线叙述',
    diary: '孩子视角日记：以孩子的口吻写 150-250 字，句子简单真挚',
  };
  const system = '你是家庭旅行记录的写作助手。只输出文案正文，不要标题和解释。';
  const logsBrief = logs.slice(0, 12).map((l) => `- ${l.authorName || '家人'}${l.dayId ? '' : ''}：${l.text.slice(0, 120)}`).join('\n');
  const user = `请为这次家庭活动写文案。风格要求：${STYLE[style] || STYLE.moments}

活动：${activity.title}（${TYPE_LABEL[activity.type] || '活动'}）
地点：${activity.location || '未填'}
时间：${activity.startDate || '未填'} 至 ${activity.endDate || '未填'}
参与者：${participantsText(activity.participants)}
活动简介：${(activity.description || '').slice(0, 200)}

每日行程与记录：
${daysBrief(days, items) || '（暂无）'}

家人感想：
${logsBrief || '（暂无）'}`;

  const out = await chat({ system, user, temperature: 0.7, timeoutMs: 90000, trace: { feature: 'activity_caption' } });
  if (out && String(out).trim()) return { source: 'ai', text: String(out).trim() };
  return { source: 'template', text: templateCaption(activity, days, style) };
}

function templateCaption(activity, days = [], style = 'moments') {
  const who = participantsText(activity.participants);
  const span = activity.startDate ? `${activity.startDate}${activity.endDate && activity.endDate !== activity.startDate ? ` 至 ${activity.endDate}` : ''}` : '最近';
  if (style === 'diary') {
    return `今天我们${activity.location ? `在${activity.location}` : ''}参加了${activity.title}！${who}都玩得很开心。我看到了很多新鲜的东西，还拍了好多照片。下次我还想来！`;
  }
  if (style === 'journal') {
    const lines = days.map((d) => `第${d.dayIndex}天${d.title ? `「${d.title}」` : ''}${d.location ? `，我们来到${d.location}` : ''}，一起度过了充实的一天。`).join('\n');
    return `${span}，${who}一起完成了「${activity.title}」。\n${lines || `${activity.location || '目的地'}留下了我们一家的足迹。`}\n${(activity.description || '这段时光平凡而珍贵，值得被好好记录下来。').slice(0, 120)}`;
  }
  return `${span} · ${activity.location || '出发'} 🌞\n${who}的「${activity.title}」圆满结束！${days.length ? `共 ${days.length} 天，` : ''}每一段小旅程都有笑声。期待下一次出发 ✨`;
}
