/**
 * 国家中小学智慧教育平台教材解析(等价于 smartedu-textbook skill 的逻辑)。
 * 页面链接 → contentId → 详情 JSON → 公网 PDF 镜像 → 校验可下载。
 * 不需要登录,也不需要浏览器。
 */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const REFERER = 'https://basic.smartedu.cn/';
const DETAIL_PATH = (cid) => `/zxx/ndrv2/resources/tch_material/details/${cid}.json`;
const DEFAULT_BASES = ['https://s-file-1.ykt.cbern.com.cn', 'https://s-file-2.ykt.cbern.com.cn'];
const UUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

const bases = () => (process.env.SMEDU_DETAIL_BASE ? [process.env.SMEDU_DETAIL_BASE] : DEFAULT_BASES);

export function extractContentId(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/[?&]contentId=([^&#]+)/);
  if (m) return decodeURIComponent(m[1]).trim();
  const u = s.match(UUID_RE);
  return u ? u[0] : null;
}

export function bookTitle(details) {
  let t = details?.global_title;
  if (t && typeof t === 'object') t = t['zh-CN'] || Object.values(t).find(Boolean);
  t = t || details?.title || details?.id || '';
  return String(t).trim();
}

/** 候选 PDF:优先源文件;公网镜像(-private 去掉)排在前面。 */
export function pdfCandidates(details) {
  const items = Array.isArray(details?.ti_items) ? details.ti_items : [];
  const pdfs = items
    .filter((it) => String(it?.ti_format || '').toLowerCase() === 'pdf')
    .sort((a, b) => Number(b?.ti_is_source_file === true || b?.ti_file_flag === 'source')
      - Number(a?.ti_is_source_file === true || a?.ti_file_flag === 'source'));

  const ordered = [];
  for (const item of pdfs) {
    const urls = [...(item.ti_storages || [])];
    if (item.ti_storage) urls.push(item.ti_storage);
    for (const u of urls) {
      if (typeof u !== 'string' || !/^https?:\/\//.test(u)) continue;
      ordered.push(u);
      if (u.includes('-private.')) ordered.push(u.replace('-private.', '.'));
    }
  }
  const publicOnes = ordered.filter((u) => !u.includes('-private.'));
  const privateOnes = ordered.filter((u) => u.includes('-private.'));
  const seen = new Set();
  return [...publicOnes, ...privateOnes].filter((u) => (seen.has(u) ? false : seen.add(u)));
}

async function fetchDetails(cid) {
  const errors = [];
  for (const base of bases()) {
    const url = base.replace(/\/+$/, '') + DETAIL_PATH(cid);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Referer: REFERER, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      errors.push(`${url} -> ${e.message}`);
    }
  }
  const err = new Error('details_unavailable');
  err.detail = errors.join('\n');
  throw err;
}

async function probePdf(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA, Referer: REFERER,
        Accept: 'application/pdf,*/*', Range: 'bytes=0-4',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (![200, 206].includes(res.status)) return { ok: false, status: res.status };
    const reader = res.body?.getReader();
    let head = Buffer.alloc(0);
    if (reader) {
      const { value } = await reader.read();
      head = Buffer.from(value || []);
      await reader.cancel().catch(() => {});
    }
    if (head.subarray(0, 5).toString() !== '%PDF-') return { ok: false, status: res.status, reason: 'not_pdf' };
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

/** 解析并返回可下载的 PDF 地址。 */
export async function resolveSmeduLink(raw) {
  const input = String(raw || '').trim();
  const isPlatform = /(^|\.)smartedu\.cn\//i.test(input) || /basic\.smartedu\.cn/i.test(input);
  const cid = extractContentId(input);
  if (!cid || (!isPlatform && !UUID_RE.test(input))) {
    const e = new Error('not_smartedu_link');
    e.hint = '请粘贴国家中小学智慧教育平台的教材详情页链接(含 contentId),或直接填 PDF 直链。';
    throw e;
  }
  const details = await fetchDetails(cid);
  const title = bookTitle(details);
  const candidates = pdfCandidates(details);
  if (!candidates.length) {
    const e = new Error('no_pdf');
    e.hint = '这本教材没有 PDF 版本(可能是纯图片课本),暂不支持自动下载;请用平台阅读器查看。';
    throw e;
  }
  const tried = [];
  for (const url of candidates) {
    const r = await probePdf(url);
    tried.push({ url, ...r });
    if (r.ok) {
      return { contentId: cid, title, pdfUrl: url, candidates, tried, size: details?.ti_items?.find((i) => String(i?.ti_format).toLowerCase() === 'pdf')?.ti_size || null };
    }
    // 公网镜像失败时继续试下一个;private 通常 401,不阻塞
  }
  const e = new Error('pdf_unreachable');
  e.hint = '找到了 PDF 地址,但所有镜像都无法下载(可能被限制或已下架)。可尝试直链或上传文件。';
  e.tried = tried;
  throw e;
}
