import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';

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
  console.log(`static seed: standards=${std}, recommended=${rec}`);
}
