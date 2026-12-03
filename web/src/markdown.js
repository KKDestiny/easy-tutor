// 轻量 Markdown 渲染：研究报告/AI 文本用，先转义再拼标签，避免注入。
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInline(text) {
  const codes = [];
  let out = escapeHtml(text);
  out = out.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0000C${codes.length - 1}\u0000`;
  });
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/【来源[:：]([^】]+)】/g, '<span class="md-cite">来源：$1</span>');
  out = out.replace(/\u0000C(\d+)\u0000/g, (_, index) => `<code>${codes[Number(index)]}</code>`);
  return out;
}

// 中文按原样拼接，英文/数字之间保留空格。
function joinLines(lines) {
  return lines.reduce((acc, line) => {
    if (!acc) return line;
    const prev = acc.slice(-1);
    const next = line.charAt(0);
    return acc + (CJK.test(prev) && CJK.test(next) ? '' : ' ') + line;
  }, '');
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function renderTable(lines, start) {
  const head = splitRow(lines[start]);
  const align = splitRow(lines[start + 1]).map((spec) => {
    const left = spec.startsWith(':');
    const right = spec.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return '';
  });
  let index = start + 2;
  const rows = [];
  while (index < lines.length && lines[index].trim().startsWith('|')) {
    rows.push(splitRow(lines[index]));
    index++;
  }
  const cell = (tag, value, col) => `<${tag}${align[col] ? ` style="text-align:${align[col]}"` : ''}>${renderInline(value)}</${tag}>`;
  const thead = `<thead><tr>${head.map((value, col) => cell('th', value, col)).join('')}</tr></thead>`;
  const tbody = rows.length
    ? `<tbody>${rows.map((row) => `<tr>${head.map((_, col) => cell('td', row[col] || '', col)).join('')}</tr>`).join('')}</tbody>`
    : '';
  return [`<div class="md-table"><table>${thead}${tbody}</table></div>`, index];
}

function renderList(lines, start) {
  const items = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      let next = index + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[next])) { index = next; continue; }
      break;
    }
    const match = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (!match) {
      // 缩进的续行并回上一条
      if (items.length && /^\s{2,}\S/.test(line)) {
        items[items.length - 1].text += ` ${line.trim()}`;
        index++;
        continue;
      }
      break;
    }
    items.push({
      indent: match[1].replace(/\t/g, '  ').length,
      ordered: /^\d/.test(match[2]),
      text: match[3],
    });
    index++;
  }

  const stack = [];
  let html = '';
  for (const item of items) {
    const tag = item.ordered ? 'ol' : 'ul';
    while (stack.length && item.indent < stack[stack.length - 1].indent) {
      html += `</li></${stack.pop().tag}>`;
    }
    if (!stack.length || item.indent > stack[stack.length - 1].indent) {
      stack.push({ indent: item.indent, tag });
      html += `<${tag}>`;
    } else {
      const top = stack[stack.length - 1];
      if (top.tag !== tag) {
        html += `</li></${top.tag}>`;
        stack[stack.length - 1] = { indent: item.indent, tag };
        html += `<${tag}>`;
      } else {
        html += '</li>';
      }
    }
    html += `<li>${renderInline(item.text)}`;
  }
  while (stack.length) html += `</li></${stack.pop().tag}>`;
  return [html, index];
}

function isBlockStart(line, nextLine) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
  if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) return true;
  if (trimmed.startsWith('|') && nextLine !== undefined && /^\|?[\s:-]*-{3,}[\s|:-]*$/.test(nextLine.trim())) return true;
  return false;
}

export function renderMarkdown(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) { index++; continue; }

    if (/^```/.test(trimmed)) {
      const lang = trimmed.slice(3).trim();
      const code = [];
      index++;
      while (index < lines.length && !/^```/.test(lines[index].trim())) {
        code.push(lines[index]);
        index++;
      }
      index++;
      html.push(`<pre><code${lang ? ` class="lang-${escapeHtml(lang)}"` : ''}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      index++;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr />');
      index++;
      continue;
    }

    if (trimmed.startsWith('|') && index + 1 < lines.length && /^\|?[\s:-]*-{3,}[\s|:-]*$/.test(lines[index + 1].trim())) {
      const [table, next] = renderTable(lines, index);
      html.push(table);
      index = next;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quote = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ''));
        index++;
      }
      html.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`);
      continue;
    }

    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const [list, next] = renderList(lines, index);
      html.push(list);
      index = next;
      continue;
    }

    const paragraph = [];
    while (index < lines.length && !isBlockStart(lines[index], lines[index + 1])) {
      paragraph.push(lines[index].trim());
      index++;
    }
    if (paragraph.length) html.push(`<p>${renderInline(joinLines(paragraph))}</p>`);
    else index++;
  }
  return html.join('\n');
}
