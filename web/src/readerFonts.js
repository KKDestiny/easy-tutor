import { useCallback, useMemo, useState } from 'react';

export const READER_FONT_STYLESHEET = '/fonts/lxgw-wenkai/lxgwwenkai-regular.css';
export const BUNDLED_FONT_FAMILY = 'LXGW WenKai';
export const BUNDLED_FONT_LABEL = '霞鹜文楷';
export const DEFAULT_FONT_STACK = '"Songti SC", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", Georgia, serif';

// 常见的中文系统字体；扫描系统字体不可用时，至少还能在这些字体里切换。
// 这里不做可用性探测：canvas 对中文衬线字体的探测不可靠，漏掉字体比多列几个更糟。
const COMMON_SYSTEM_FONTS = [
  'PingFang SC',
  'Hiragino Sans GB',
  'Heiti SC',
  'Songti SC',
  'STSong',
  'Kaiti SC',
  'STKaiti',
  'Yuanti SC',
  'Lantinghei SC',
  'Baoli SC',
  'Weibei SC',
  'Xingkai SC',
  'Hannotate SC',
  'Hanzipen SC',
  'Wawati SC',
  'Yuppy SC',
  'Libian SC',
  'STFangsong',
  'STHeiti',
  'Microsoft YaHei',
  'Microsoft JhengHei',
  'SimSun',
  'SimHei',
  'KaiTi',
  'FangSong',
  'DengXian',
  'MingLiU',
  'Noto Sans CJK SC',
  'Noto Serif CJK SC',
  'Source Han Sans SC',
  'Source Han Serif SC',
  'WenQuanYi Micro Hei',
  'WenQuanYi Zen Hei',
];

let scannedFamiliesCache = null;

/** 只保留安全的字体族名，避免拼进 CSS 时被注入。 */
export function normalizeFontFamily(value) {
  return String(value || '')
    .replace(/[\u0000-\u001f"'\\<>{};]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export function fontFamilyOf(value) {
  const family = normalizeFontFamily(value);
  if (!family) return DEFAULT_FONT_STACK;
  return `"${family}", ${DEFAULT_FONT_STACK}`;
}

export function fontLabel(value) {
  const family = normalizeFontFamily(value);
  if (!family) return '默认宋体';
  if (family === BUNDLED_FONT_FAMILY) return BUNDLED_FONT_LABEL;
  return family;
}

function canvasSignature(text, family = '') {
  if (typeof document === 'undefined') return '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 80;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const safe = normalizeFontFamily(family);
    ctx.font = `32px ${safe ? `"${safe}", ` : ''}serif`;
    ctx.fillStyle = '#000';
    ctx.fillText(text, 4, 46);
    return canvas.toDataURL();
  } catch {
    return '';
  }
}

function commonFontOptions() {
  return COMMON_SYSTEM_FONTS.map((family) => ({ value: family, label: family }));
}

/** 只保留能渲染中文的字体，避免系统字体列表里混进大量西文字体。 */
function supportsCjk(family) {
  const baseline = canvasSignature('永阅读字体');
  return Boolean(baseline) && canvasSignature('永阅读字体', family) !== baseline;
}

function localFontApi() {
  if (typeof window === 'undefined') return null;
  if (typeof window.queryLocalFonts === 'function') {
    return { fn: window.queryLocalFonts, thisArg: window };
  }
  const nav = globalThis.navigator;
  if (typeof nav?.queryLocalFonts === 'function') {
    return { fn: nav.queryLocalFonts, thisArg: nav };
  }
  return null;
}

/**
 * 阅读器字体列表：内置霞鹜文楷 + 常见系统字体 + 用户手动扫描到的系统字体。
 * queryLocalFonts 需要用户手势和权限，所以只在点击「扫描系统字体」时调用。
 */
export function useReaderFonts() {
  const [systemFamilies, setSystemFamilies] = useState(() => scannedFamiliesCache || []);
  const [scanning, setScanning] = useState(false);
  const [scanState, setScanState] = useState(() => (
    scannedFamiliesCache ? 'done' : 'idle'
  ));
  const commonOptions = useMemo(commonFontOptions, []);
  const systemOptions = useMemo(() => {
    const lower = new Set(commonOptions.map((item) => item.value.toLowerCase()));
    return systemFamilies
      .filter((family) => !lower.has(family.toLowerCase()))
      .map((family) => ({ value: family, label: family }));
  }, [commonOptions, systemFamilies]);

  const scan = useCallback(async () => {
    if (scanning) return;
    const api = localFontApi();
    if (!api) {
      setScanState('unsupported');
      return;
    }
    setScanning(true);
    try {
      const fonts = await api.fn.call(api.thisArg);
      const seen = new Set();
      const families = [];
      for (const font of Array.isArray(fonts) ? fonts : []) {
        const family = normalizeFontFamily(font?.family);
        const key = family.toLowerCase();
        if (!family || seen.has(key)) continue;
        seen.add(key);
        if (supportsCjk(family)) families.push(family);
      }
      families.sort((a, b) => a.localeCompare(b, 'zh-CN'));
      scannedFamiliesCache = families;
      setSystemFamilies(families);
      setScanState('done');
    } catch {
      setScanState('denied');
    } finally {
      setScanning(false);
    }
  }, [scanning]);

  return { commonOptions, systemOptions, scanning, scanState, scan };
}
