const FRACTION_WORDS = [
  ['二分之一', 1, 2], ['三分之一', 1, 3], ['四分之一', 1, 4], ['四分之三', 3, 4],
  ['五分之一', 1, 5], ['五分之二', 2, 5], ['八分之一', 1, 8], ['八分之三', 3, 8],
];

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function numbersOf(text) {
  return (String(text || '').match(/-?\d+(?:\.\d+)?/g) || []).map(Number).filter(Number.isFinite);
}

function fractionPlan(text) {
  const slash = String(text || '').match(/(\d+)\s*\/\s*(\d+)/);
  if (slash) {
    const numerator = Math.max(1, Number(slash[1]));
    const denominator = Math.max(2, Number(slash[2]));
    return { numerator: Math.min(numerator, denominator), denominator };
  }
  const word = FRACTION_WORDS.find(([label]) => String(text || '').includes(label));
  if (word) return { numerator: word[1], denominator: word[2] };
  return { numerator: 1, denominator: 4 };
}

function rectanglePlan(text) {
  const nums = numbersOf(text);
  const width = nums[0] && nums[0] > 0 ? Math.min(12, nums[0]) : 5;
  const height = nums[1] && nums[1] > 0 ? Math.min(12, nums[1]) : 3;
  return {
    width,
    height,
    mode: /周长/.test(text) ? 'perimeter' : 'area',
    unit: /厘米|cm/i.test(text) ? '厘米' : '格',
  };
}

function numberLinePlan(text) {
  const nums = numbersOf(text);
  let min = 0;
  let max = 10;
  if (nums.length >= 2) {
    min = Math.min(nums[0], nums[1]);
    max = Math.max(nums[0], nums[1]);
  } else if (nums.length === 1 && nums[0] > 0) {
    max = Math.min(100, nums[0]);
  }
  if (max - min > 100) max = min + 100;
  if (max === min) max = min + 10;
  const step = Math.max(1, Math.ceil((max - min) / 10));
  const jump = String(text || '').match(/(?:跳到|到)\s*(-?\d+)/);
  const mark = jump
    ? Math.max(min, Math.min(max, Number(jump[1])))
    : nums.length >= 3 ? Math.max(min, Math.min(max, nums[2])) : Math.round((min + max) / 2);
  return { min, max, step, mark };
}

function clockPlan(text) {
  const nums = numbersOf(text);
  let hour = 3;
  let minute = 0;
  if (nums.length >= 2) {
    hour = Math.max(0, Math.min(23, Math.floor(nums[0])));
    minute = Math.max(0, Math.min(59, Math.floor(nums[1])));
  } else if (nums.length === 1) {
    hour = Math.max(0, Math.min(23, Math.floor(nums[0])));
  }
  return { hour: hour % 12, minute, label: String(text || '').includes('分针') ? '分针' : '时针' };
}

function balancePlan(text) {
  const equation = String(text || '').match(/[xX]?\s*[+\-]?\s*\d*\s*=\s*[xX]?\s*[+\-]?\s*\d+/);
  return { equation: equation ? equation[0].replace(/\s+/g, '') : 'x+3=7', left: 'x+3', right: '7' };
}

function coordinatePlan(text) {
  const pairs = [...String(text || '').matchAll(/\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g)]
    .slice(0, 6)
    .map((match) => ({ x: Number(match[1]), y: Number(match[2]) }));
  return { points: pairs.length ? pairs : [{ x: 2, y: 3 }], range: 6 };
}

const PLANNERS = [
  { type: 'fraction', title: '分数条', test: /分数|分之|\d+\s*\/\s*\d+/, plan: fractionPlan, explain: '把整体平均分成若干份，涂色部分表示分子。' },
  { type: 'numberline', title: '数轴', test: /数轴|跳数|在数线上|向右跳|向左跳/, plan: numberLinePlan, explain: '数轴上的点越往右越大；可以先找起点，再按步长移动。' },
  { type: 'rectangle', title: '面积与周长', test: /面积|周长|长方形|正方形|方格/, plan: rectanglePlan, explain: '面积是铺满图形的小方格数；周长是围一圈的长度。' },
  { type: 'clock', title: '钟面', test: /钟表|钟面|时针|分针|几点|时间/, plan: clockPlan, explain: '分针走一圈是 60 分钟；时针指向几，表示几时多。' },
  { type: 'balance', title: '天平与等式', test: /方程|等式|天平|未知数/, plan: balancePlan, explain: '天平两边同时做相同的运算，仍然保持平衡。' },
  { type: 'coordinates', title: '坐标点', test: /坐标|象限|横坐标|纵坐标|\(-?\d+\s*,\s*-?\d+\)/, plan: coordinatePlan, explain: '先看横坐标（左右），再看纵坐标（上下），就能定位一个点。' },
];

/** 规则可视化：先保证可解释、可离线，再考虑接生成式绘图。 */
export function planVisual({ text = '', subject = '', grade = '' } = {}) {
  const input = clean(text, 1000);
  if (!input) {
    const err = new Error('请输入要可视化的内容');
    err.code = 'text_required';
    throw err;
  }
  const hit = PLANNERS.find((planner) => planner.test.test(input));
  if (!hit) {
    return {
      type: 'none',
      title: '暂时没有匹配的可视化',
      params: {},
      explanation: '换一种说法，例如“把 3/4 画成分数条”“在数轴上从 0 跳到 7”“长 5 宽 3 的长方形面积”。',
      subject: clean(subject, 40),
      grade: clean(grade, 20),
      source: 'rule',
    };
  }
  return {
    type: hit.type,
    title: hit.title,
    params: hit.plan(input),
    explanation: hit.explain,
    subject: clean(subject, 40),
    grade: clean(grade, 20),
    source: 'rule',
  };
}
