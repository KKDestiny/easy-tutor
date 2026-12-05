/**
 * 消息里「页面元素引用」的编码/解析。
 *
 * 引用的元素清单随显示文本一起持久化：服务端只存一条用户消息文本，模型用另一份
 * 可读的 instruction（含选择器与 outerHTML）。历史消息加载回来后，胶囊仍能展开、
 * hover 时在预览里高亮。
 */
const MARK = '\u0001REFS\u0001';

/** 把选中的元素编成一行，附加在显示文本末尾。 */
export function encodeElementRefs(elements) {
  const items = (elements || [])
    .map((el) => ({
      selector: String(el?.selector || ''),
      tag: String(el?.tag || ''),
      role: String(el?.role || ''),
      pageTitle: String(el?.pageTitle || ''),
      text: String(el?.text || '').slice(0, 120),
    }))
    .filter((item) => item.selector);
  if (!items.length) return '';
  return `${MARK}${encodeURIComponent(JSON.stringify(items))}\u0001`;
}

/** 从显示文本里剥出引用清单：返回去掉标记后的正文与 items。 */
export function splitElementRefs(text) {
  const raw = String(text || '');
  const at = raw.indexOf(MARK);
  if (at < 0) return { text: raw, refs: [] };
  const end = raw.indexOf('\u0001', at + MARK.length);
  const body = (end < 0 ? raw.slice(0, at) : raw.slice(0, at) + raw.slice(end + 1)).trim();
  const encoded = end < 0 ? raw.slice(at + MARK.length) : raw.slice(at + MARK.length, end);
  let refs = [];
  try {
    const parsed = JSON.parse(decodeURIComponent(encoded));
    if (Array.isArray(parsed)) refs = parsed.filter((item) => item && item.selector);
  } catch {
    refs = [];
  }
  return { text: body, refs };
}
