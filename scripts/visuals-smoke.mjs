import assert from 'node:assert/strict';
import { planVisual } from '../server/src/learning/index.js';

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

function throwsCode(fn, code, label) {
  try { fn(); } catch (e) {
    ok(e.code === code, label, `${e.code}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

try {
  const fraction = planVisual({ text: '把 3/4 画成分数条', subject: '数学', grade: '三年级' });
  ok(fraction.type === 'fraction' && fraction.params.numerator === 3 && fraction.params.denominator === 4, '识别分数并解析分子分母');
  ok(fraction.title === '分数条' && fraction.explanation.includes('平均分成'), '分数条带解释');

  const fractionWord = planVisual({ text: '画一个四分之三' });
  ok(fractionWord.params.numerator === 3 && fractionWord.params.denominator === 4, '识别中文分数');

  const line = planVisual({ text: '在数轴上从 0 跳到 7' });
  ok(line.type === 'numberline' && line.params.min === 0 && line.params.max === 7, '识别数轴范围', JSON.stringify(line.params));
  ok(line.params.mark === 7, '数轴标记第三个数字');
  ok(line.params.step >= 1, '数轴步长为正整数');

  const rect = planVisual({ text: '长 5 厘米、宽 3 厘米的长方形面积' });
  ok(rect.type === 'rectangle' && rect.params.width === 5 && rect.params.height === 3, '识别长宽');
  ok(rect.params.mode === 'area' && rect.params.unit === '厘米', '识别面积与单位');
  const perimeter = planVisual({ text: '长 4 宽 2 的长方形周长' });
  ok(perimeter.params.mode === 'perimeter', '识别周长');

  const clock = planVisual({ text: '钟表上 3 点 30 分，分针指向哪里' });
  ok(clock.type === 'clock' && clock.params.hour === 3 && clock.params.minute === 30, '识别钟面时间');

  const balance = planVisual({ text: '用天平理解方程 x+3=7' });
  ok(balance.type === 'balance' && balance.params.equation.includes('x+3'), '识别天平与方程');

  const coord = planVisual({ text: '在坐标里标出 (2,3) 和 (-1,4)' });
  ok(coord.type === 'coordinates' && coord.params.points.length === 2, '识别坐标点');
  ok(coord.params.points[0].x === 2 && coord.params.points[1].y === 4, '坐标解析正确');

  const none = planVisual({ text: '今天天气怎么样' });
  ok(none.type === 'none' && none.explanation.includes('数轴'), '无匹配时给出可操作示例');

  throwsCode(() => planVisual({ text: '  ' }), 'text_required', '空输入被拒绝');

  const lineDefault = planVisual({ text: '数轴' });
  ok(lineDefault.params.min === 0 && lineDefault.params.max === 10, '数轴无数字时给默认范围');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
}
