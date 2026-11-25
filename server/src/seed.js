import fs from 'node:fs';
import path from 'node:path';
import { db, getSetting, nowIso, setSetting } from './db.js';

/**
 * 新库只写入「参考资料」,不再生成演示孩子/假教材/假题/假备课卡。
 * 第一次打开由前端初始化页创建唯一的孩子,并可选导入真实数学教材。
 */

export function seedRecommended() {
  const row = db.prepare('SELECT COUNT(*) AS c FROM recommended_books').get();
  if (Number(row.c) > 0) return 0;
  const file = path.resolve(import.meta.dirname, '..', 'seed', 'recommended.json');
  if (!fs.existsSync(file)) return 0;
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  const stmt = db.prepare('INSERT INTO recommended_books(id,title,author,band,category,note) VALUES(?,?,?,?,?,?)');
  for (const b of list) stmt.run(b.id, b.title, b.author, b.band, b.category, b.note || '');
  return list.length;
}

const SPECIALS = [
  {
    id: 'sp_en_phonics', title: '英语自然拼读：短元音', category: '英语', band: '1-2 年级', level: '基础',
    summary: '用短元音 a、e、i、o、u 拼读最常见的 CVC 单词，建立见词能读的第一步。',
    goals: ['准确区分五个短元音', '能拼读 cat、bed、pig、dog、bus 这类 CVC 词', '听到单词能指出中间的元音'],
    content: `先记住五个短元音的声音：a 像“æ”，e 像“e”，i 像“ɪ”，o 像“ɒ”，u 像“ʌ”。\n\n把单词拆成“辅音 + 元音 + 辅音”：c-a-t，b-e-d，p-i-g，d-o-g，b-u-s。先慢慢分开读，再连起来读。\n\n练习时不要只看字母，要一边指一边读。遇到新词，先找中间的元音，再判断它是不是短音。`,
    practice: '请找出 5 个“辅音 + 元音 + 辅音”的单词，读给老师听，并说出中间的元音是哪一个。',
  },
  {
    id: 'sp_en_clues', title: '英语阅读：抓住人物与线索', category: '英语', band: '3-4 年级', level: '进阶',
    summary: '阅读短篇故事时，用 who、where、what 三个问题快速找到关键信息。',
    goals: ['能找出故事中的人物和地点', '能用自己的话说出发生了什么', '能根据上下文猜出生词的大意'],
    content: `读故事先问三个问题：Who is in the story? Where are they? What happens?\n\n第一遍只找人物和地点，不查每个生词。第二遍再找事情的起因、经过和结果。遇到不认识的词，先看它前后的人、动作和地点，猜一个大概意思，再继续读。`,
    practice: '选一段 80 词左右的英语小故事，用三句话回答 who、where、what。',
  },
  {
    id: 'sp_math_pattern', title: '奥数思维：画图找规律', category: '奥数', band: '3-4 年级', level: '挑战',
    summary: '遇到和差、倍数和排列问题时，先画线段图或表格，再列式。',
    goals: ['能把文字条件画成线段或表格', '能找到不变量和变化量', '养成先画图后列式的习惯'],
    content: `很多奥数题难在条件多，不是计算难。先把“谁比谁多”“谁是谁的几倍”画成线段：短的那条先画，长的那条按倍数延长。\n\n画完后标出已知数和未知数，再找“总数对应几段”。如果条件里有“增加”“减少”，用不同颜色的括号标出来。最后再列式，算完把答案代回原题检查。`,
    practice: '甲比乙多 12，甲是乙的 3 倍。先画线段图，再求甲、乙各是多少。',
  },
  {
    id: 'sp_math_travel', title: '奥数思维：行程问题画线段', category: '奥数', band: '5-6 年级', level: '挑战',
    summary: '用线段图表示相向、同向和追及过程，分清速度、时间和路程。',
    goals: ['能画出相向与同向行程图', '能判断题目求的是相遇时间还是追及时间', '会用“路程和”和“路程差”列式'],
    content: `行程题先判断方向：相向而行看“路程和”，同向追及看“路程差”。画一条线段，标出起点、方向和相遇点。\n\n三个量要保持一致：速度用千米/时，时间就用小时；速度用米/分，时间就用分钟。相遇时间 = 路程和 ÷ 速度和；追及时间 = 路程差 ÷ 速度差。`,
    practice: '甲每小时走 5 千米，乙每小时走 4 千米，两人从相距 18 千米的两地相向而行，几小时后相遇？先画图再列式。',
  },
  {
    id: 'sp_write_senses', title: '写作观察：用五感写具体', category: '写作', band: '3-4 年级', level: '基础',
    summary: '把“很好看、很好吃”换成看得见、听得到、闻得到的细节。',
    goals: ['能调动视觉、听觉、嗅觉、触觉和味觉', '能把笼统评价改写成具体描写', '学会用动作和细节代替形容词'],
    content: `不要只写“公园很美”。先看：树叶是什么颜色，风一吹怎么动；再听：有没有鸟叫、脚步、喷泉声；再闻：泥土、花香、食物的味道；如果能摸，就写温度和质感。\n\n写的时候选两三种感觉就够了，不要五感全塞进去。每个细节都要为你想表达的心情服务。`,
    practice: '观察你手边的一件物品，用三种感觉写 3 句话，不出现“很好看”三个字。',
  },
  {
    id: 'sp_write_clear', title: '写作专项：把一件事写清楚', category: '写作', band: '5-6 年级', level: '基础',
    summary: '用起因、经过、结果搭骨架，再用时间顺序和细节把过程写具体。',
    goals: ['能用起因、经过、结果组织结构', '能按时间顺序写清关键动作', '能在结尾写出自己的感受或变化'],
    content: `先列一个三格提纲：起因、经过、结果。经过部分至少写三个动作或变化，不要一句“然后就好了”带过。\n\n时间词要自然：起初、接着、过了一会儿、最后。细节优先写人物的动作、语言和心理，不要只写“我很紧张”。结尾不要喊口号，写这件事让你改变了什么。`,
    practice: '写一次你第一次做某件事的经历，按起因、经过、结果写 200 字，经过至少写三个动作。',
  },
  {
    id: 'sp_physics_lever', title: '物理原理：杠杆与平衡', category: '物理', band: '初中', level: '基础',
    summary: '从跷跷板理解支点、动力、阻力与力臂，学会判断杠杆是否平衡。',
    goals: ['能指出杠杆的支点、动力和阻力', '理解力臂是支点到力的作用线的距离', '会用 F1L1 = F2L2 判断平衡'],
    content: `杠杆绕着支点转动。动力和阻力都在推或拉杠杆，但真正影响转动效果的是力臂：支点到力的作用线的垂直距离。\n\n平衡条件：动力 × 动力臂 = 阻力 × 阻力臂。省力杠杆费距离，费力杠杆省距离，等臂杠杆不省力也不省距离。分析题目时先找支点，再画力的作用线，最后量力臂。`,
    practice: '一根均匀木尺以中点为支点，左边 20 厘米处挂 2 个钩码，右边 10 厘米处挂几个钩码才能平衡？说明理由。',
  },
  {
    id: 'sp_physics_force', title: '物理原理：受力分析与加速度', category: '物理', band: '高中', level: '进阶',
    summary: '先选研究对象，再按重力、支持力、摩擦力、外力逐一分析，最后用牛顿第二定律列式。',
    goals: ['能正确选择研究对象并隔离受力', '能画出完整的受力示意图', '能把合力与加速度方向对应起来'],
    content: `受力分析先定对象，再按顺序找力：重力一定有；接触面可能有支持力和摩擦力；绳子、弹簧、外力按题目条件判断。不要凭空添加“运动力”。\n\n规定正方向，把力分解到运动方向和垂直方向。合力不为零时，加速度方向与合力方向一致：F合 = ma。垂直方向若没有加速度，合力为零。`,
    practice: '一个 2 千克物体在水平面上受到 10 牛的水平拉力，摩擦力为 4 牛。画出受力图并求加速度。',
  },
  {
    id: 'sp_math_sequence', title: '奥数启蒙：找规律填数', category: '奥数', band: '1-2 年级', level: '基础',
    summary: '从相邻两个数的差、重复出现的图形里找规律，再填出下一个。',
    goals: ['能观察相邻两个数增加或减少了多少', '能发现重复出现的规律', '能用一句话说出自己的规律'],
    content: `先看相邻两个数相差多少。1、3、5、7，每次都多 2，下一个就是 9。\n\n再看有没有重复：1、2、1、2，两个数一组，后面继续接 1、2。还可以看方向：10、9、8、7，每次少 1。\n\n找到规律后，不要只写答案，要用一句话说清楚“为什么是它”。`,
    practice: '填一填：1、4、7、10、（ ），20、18、16、（ ）。分别说出你发现的规律。',
  },
  {
    id: 'sp_write_sentence', title: '写作启蒙：把一句话写完整', category: '写作', band: '1-2 年级', level: '基础',
    summary: '先写清“谁做什么”，再补上时间和地点，让一句话变成一小段。',
    goals: ['能写出谁、做什么', '能给句子补上时间和地点', '能正确使用句号和问号'],
    content: `一句话先要有“谁”和“做什么”。例如：小猫钓鱼。谁是小猫，做什么是钓鱼。\n\n再补上时间和地点：清晨，小猫在河边钓鱼。句子就具体了。写完读一遍，看看别人能不能明白。\n\n句号表示一句话说完了；问号用在提问的句子后面。`,
    practice: '把“我在看书”扩成两句话，写清楚什么时候、在哪里、看什么书。',
  },
  {
    id: 'sp_science_water', title: '科学观察：水会怎样变化', category: '科学', band: '1-2 年级', level: '基础',
    summary: '观察水在不同温度下的变化，学会用画图或表格记录。',
    goals: ['能说出水会流动、没有固定形状', '知道水遇冷会结冰、受热会蒸发', '能用图画或简单表格记录观察'],
    content: `水会流动，装进什么形状的容器，就变成什么形状。\n\n温度变化时，水会换一种样子：放进冰箱会结冰，放在太阳下会慢慢变少，变成看不见的水蒸气。\n\n观察时先记下开始的样子，再记录一段时间后的变化。不要只凭记忆，把看到的现象画下来或写下来。`,
    practice: '在杯子里倒少量水，画一条水位线，放在安全的地方观察一天，记录水位有没有变化。',
  },
];

const SPECIAL_SEED_VERSION = 2;

export function seedSpecials() {
  const version = Number(getSetting('special_seed_version', 0)) || 0;
  if (version >= SPECIAL_SEED_VERSION) return 0;
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO special_modules(id,title,category,band,level,summary,goals,content,practice,sort,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  );
  let added = 0;
  SPECIALS.forEach((m, i) => {
    const out = stmt.run(
      m.id, m.title, m.category, m.band, m.level, m.summary,
      JSON.stringify(m.goals), m.content, m.practice, i + 1, nowIso(),
    );
    added += Number(out.changes) || 0;
  });
  setSetting('special_seed_version', SPECIAL_SEED_VERSION);
  return added;
}

const STANDARDS = [
  ['st_math_2', '2022课标 · 数与代数 · 第二学段', '能进行简单的小数、分数四则运算'],
  ['st_cn_3', '2022课标 · 阅读与鉴赏 · 第三学段', '体会作者的思想感情,初步领悟文章的基本表达方法'],
  ['st_cn_1', '2022课标 · 识字与写字 · 第一学段', '喜欢学习汉字,有主动识字、写字的愿望'],
];

export function seedStatic() {
  const row = db.prepare('SELECT COUNT(*) AS c FROM standards').get();
  if (Number(row.c) > 0) return 0;
  const stmt = db.prepare('INSERT INTO standards(id,ref,quote) VALUES(?,?,?)');
  for (const s of STANDARDS) stmt.run(...s);
  return STANDARDS.length;
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const std = seedStatic();
  const rec = seedRecommended();
  const sp = seedSpecials();
  console.log(`static seed: standards=${std}, recommended=${rec}, specials=${sp}`);
}
