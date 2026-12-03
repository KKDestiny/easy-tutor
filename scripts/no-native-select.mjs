import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['web/src', 'server/src'];
const exts = new Set(['.js', '.jsx', '.html']);
const pattern = /<(select|option|datalist)\b/;
const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) { walk(path); continue; }
    if (!exts.has(name.slice(name.lastIndexOf('.')))) continue;
    const lines = readFileSync(path, 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (pattern.test(line)) hits.push(`${path}:${index + 1}: ${line.trim()}`);
    });
  }
}

for (const root of roots) walk(root);

if (hits.length) {
  console.error('发现原生下拉框，请改用 components.jsx 的 Select：');
  for (const hit of hits) console.error(hit);
  process.exit(1);
}
console.log('通过: 未发现原生下拉框');
