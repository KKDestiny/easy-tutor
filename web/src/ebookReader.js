/** 电子书原文件解析：阅读页与书库详情共用。 */
export const EBOOK_TYPES = new Set(['epub', 'mobi', 'azw', 'azw3']);

export function flattenToc(items, out = []) {
  for (const item of items || []) {
    if (item?.label) out.push(item);
    if (item?.children?.length) flattenToc(item.children, out);
  }
  return out;
}

export async function initEbookParser(file, type) {
  if (type === 'epub') {
    const { initEpubFile } = await import('@lingo-reader/epub-parser');
    return initEpubFile(file);
  }
  if (type === 'azw3') {
    const { initKf8File } = await import('@lingo-reader/mobi-parser');
    return initKf8File(file);
  }
  const { initMobiFile } = await import('@lingo-reader/mobi-parser');
  return initMobiFile(file);
}
