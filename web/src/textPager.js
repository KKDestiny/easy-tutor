/** 把长文本按段落切成阅读页；左右翻页与纯文本滚动回退共用。 */
export function paginateText(input, size = 1400) {
  const width = Math.max(120, Number(size) || 1400);
  const lines = String(input || '').replace(/\r\n?/g, '\n').split('\n');
  const pages = [];
  let buf = '';
  const push = () => {
    if (buf.trim()) pages.push(buf.trim());
    buf = '';
  };
  for (const line of lines) {
    const text = line.trimEnd();
    if (!text.trim()) continue;
    if (text.length > width) {
      push();
      for (let i = 0; i < text.length; i += width) pages.push(text.slice(i, i + width));
      continue;
    }
    if (buf && (buf.length + text.length + 1) > width) push();
    buf = buf ? `${buf}\n${text}` : text;
  }
  push();
  return pages.length ? pages : [''];
}

/** 去掉原文件里多余的空行与行首缩进，滚动阅读时段落更紧凑。 */
export function normalizeParagraphText(input) {
  return String(input || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * 按「每行多少字、每页多少行」分页，逐段计算，避免短对白段落浪费行数后撑破页面。
 * 段落之间用单换行连接，与阅读器的 white-space: pre-wrap 渲染一致。
 */
export function paginateTextByLines(input, charsPerLine, linesPerPage, { paragraphGap = 0, lineHeight = 1.95 } = {}) {
  const cpl = Math.max(8, Number(charsPerLine) || 32);
  const lpp = Math.max(3, Number(linesPerPage) || 12);
  // 段间距按 em 设置，换算成“行高单位”纳入每页行数预算。
  const gapLines = Math.max(0, Number(paragraphGap) || 0) / Math.max(1, Number(lineHeight) || 1.95);
  const paragraphs = String(input || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!paragraphs.length) return [''];

  const pages = [];
  let buf = [];
  let used = 0;
  const pushPage = () => {
    if (buf.length) pages.push(buf.join('\n'));
    buf = [];
    used = 0;
  };

  for (const paragraph of paragraphs) {
    let rest = paragraph;
    if (buf.length && gapLines > 0) {
      if (used + gapLines >= lpp - 0.01) pushPage();
      else used += gapLines;
    }
    while (rest.length) {
      const remain = lpp - used;
      if (remain <= 0.01) pushPage();
      const availChars = Math.max(cpl, Math.floor((lpp - used + 0.01) * cpl));
      if (rest.length <= availChars) {
        buf.push(rest);
        used += Math.max(1, Math.ceil(rest.length / cpl));
        rest = '';
      } else {
        buf.push(rest.slice(0, availChars));
        used = lpp;
        pushPage();
        rest = rest.slice(availChars);
      }
    }
  }
  pushPage();
  return pages.length ? pages : [''];
}

/**
 * 按视口估算每页能放多少字。此函数保留给纯文本滚动回退估算使用；
 * 左右翻页优先使用 paginateTextByLines，按行数精确分页。
 */
export function estimatePageChars(width, height, fontSize, lineHeight) {
  const usableWidth = Math.max(160, Number(width) || 320);
  const usableHeight = Math.max(220, Number(height) || 480);
  const size = Math.max(12, Number(fontSize) || 19);
  const lh = Math.max(1.4, Number(lineHeight) || 1.95);
  const charsPerLine = Math.max(10, Math.floor(usableWidth / (size * 1.04)));
  const lines = Math.max(5, Math.floor(usableHeight / (size * lh)) - 1);
  return Math.max(180, Math.floor(charsPerLine * lines * 0.9));
}
