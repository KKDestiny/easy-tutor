import { useCallback, useEffect, useState } from 'react';
import { fontFamilyOf, normalizeFontFamily } from './readerFonts.js';

const STORAGE_KEY = 'et_reader_prefs_v1';
const CHANGE_EVENT = 'et-reader-prefs-change';

export const FONT_MIN = 14;
export const FONT_MAX = 34;

export const READER_WIDTHS = [
  { value: 'narrow', label: '窄版', em: 34 },
  { value: 'medium', label: '适中', em: 42 },
  { value: 'wide', label: '宽版', em: 52 },
];

export const READER_PARAGRAPH_SPACINGS = [
  { value: 0.45, label: '紧凑' },
  { value: 0.9, label: '标准' },
  { value: 1.4, label: '宽松' },
];

export const READER_THEMES = [
  {
    value: 'paper', label: '纸白', bg: '#faf8f3', ink: '#26231e', muted: '#6f6a61', rule: '#e6dfd2', link: '#2b5ca8',
  },
  {
    value: 'cream', label: '米黄', bg: '#f5ecd8', ink: '#3b2f22', muted: '#7c6d59', rule: '#e2d4ba', link: '#8a5a2b',
  },
  {
    value: 'green', label: '护眼', bg: '#e7f0e3', ink: '#253224', muted: '#5f705d', rule: '#cfdcc9', link: '#2b6a4f',
  },
  {
    value: 'blue', label: '淡蓝', bg: '#eaf1f7', ink: '#1f2f40', muted: '#5c6f82', rule: '#d3e0eb', link: '#2b5ca8',
  },
  {
    value: 'gray', label: '浅灰', bg: '#f1f2f4', ink: '#25282d', muted: '#686d75', rule: '#dcdfe4', link: '#3a5f9e',
  },
  {
    value: 'night', label: '夜间', bg: '#15171b', ink: '#c9ced6', muted: '#8b93a1', rule: '#2c3038', link: '#7fa8e0',
  },
];

export const READER_PAGE_MODES = [
  { value: 'scroll', label: '上下滚动' },
  { value: 'paged', label: '左右翻页' },
];

export const DEFAULT_PREFS = {
  fontSize: 19,
  width: 'medium',
  theme: 'paper',
  fontFamily: '',
  lineHeight: 1.95,
  paragraphSpacing: 0.9,
  pageMode: 'scroll',
};

export function clampFont(value) {
  const n = Math.round(Number(value) || DEFAULT_PREFS.fontSize);
  return Math.max(FONT_MIN, Math.min(FONT_MAX, n));
}

export function normalizePrefs(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const theme = READER_THEMES.some((item) => item.value === data.theme) ? data.theme : DEFAULT_PREFS.theme;
  const width = READER_WIDTHS.some((item) => item.value === data.width) ? data.width : DEFAULT_PREFS.width;
  const pageMode = READER_PAGE_MODES.some((item) => item.value === data.pageMode) ? data.pageMode : DEFAULT_PREFS.pageMode;
  const lineHeight = Number(data.lineHeight);
  return {
    fontSize: clampFont(data.fontSize),
    width,
    theme,
    pageMode,
    fontFamily: normalizeFontFamily(data.fontFamily),
    lineHeight: Number.isFinite(lineHeight) ? Math.max(1.5, Math.min(2.4, lineHeight)) : DEFAULT_PREFS.lineHeight,
    paragraphSpacing: Number.isFinite(Number(data.paragraphSpacing))
      ? Math.max(0.2, Math.min(2.2, Number(data.paragraphSpacing)))
      : DEFAULT_PREFS.paragraphSpacing,
  };
}

export function loadReaderPrefs() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return normalizePrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveReaderPrefs(prefs) {
  const next = normalizePrefs(prefs);
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next })); } catch { /* ignore */ }
  return next;
}

export function nextReaderOption(list, current) {
  const index = Math.max(0, list.findIndex((item) => item.value === current));
  return list[(index + 1) % list.length];
}

export function widthOf(value) {
  return READER_WIDTHS.find((item) => item.value === value) || READER_WIDTHS[1];
}

export function themeOf(value) {
  return READER_THEMES.find((item) => item.value === value) || READER_THEMES[0];
}

export function pageModeOf(value) {
  return READER_PAGE_MODES.find((item) => item.value === value) || READER_PAGE_MODES[0];
}

/** 阅读偏好存 localStorage，后台详情和新标签页阅读器共享。 */
export function useReaderPrefs() {
  const [prefs, setPrefs] = useState(loadReaderPrefs);

  useEffect(() => {
    const onChange = (event) => setPrefs(normalizePrefs(event?.detail));
    window.addEventListener(CHANGE_EVENT, onChange);
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY) setPrefs(loadReaderPrefs());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback((patch) => {
    setPrefs((cur) => saveReaderPrefs({ ...cur, ...patch }));
  }, []);

  return [prefs, update];
}

/** EPUB / MOBI iframe 内的排版覆盖：版心、字号、行高、主题、图片自适应。 */
export function buildReaderCss(prefs) {
  const p = normalizePrefs(prefs);
  const theme = themeOf(p.theme);
  const width = widthOf(p.width);
  const fontStack = fontFamilyOf(p.fontFamily);
  return `
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: ${theme.bg} !important;
      color: ${theme.ink} !important;
      max-width: none !important;
      overflow-x: hidden !important;
    }
    body {
      box-sizing: border-box !important;
      max-width: ${width.em}em !important;
      margin: 0 auto !important;
      padding: clamp(18px, 4vw, 42px) clamp(16px, 3vw, 34px) 90px !important;
      font-family: ${fontStack} !important;
      font-size: ${p.fontSize}px !important;
      line-height: ${p.lineHeight} !important;
      overflow-wrap: break-word !important;
      word-break: break-word !important;
    }
    body * {
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    p, li, dd, dt, div, span, td, th, blockquote {
      font-family: ${fontStack} !important;
      font-size: 1em !important;
      line-height: ${p.lineHeight} !important;
      color: inherit !important;
    }
    pre, code, kbd, samp { font-family: monospace !important; }
    p { margin: 0 0 ${p.paragraphSpacing}em !important; }
    h1, h2, h3, h4, h5, h6 {
      font-family: ${fontStack} !important;
      line-height: 1.45 !important;
      margin: 1.5em 0 .7em !important;
      color: ${theme.ink} !important;
      font-weight: 700 !important;
    }
    h1 { font-size: 1.6em !important; }
    h2 { font-size: 1.4em !important; }
    h3 { font-size: 1.22em !important; }
    h4, h5, h6 { font-size: 1.08em !important; }
    sup, sub { font-size: .74em !important; line-height: 0 !important; }
    a { color: ${theme.link} !important; }
    img, svg, video {
      max-width: 100% !important;
      max-height: 86vh !important;
    }
    img, svg, video {
      width: auto !important;
      height: auto !important;
      display: block;
      margin: 1em auto !important;
    }
    img {
      object-fit: contain !important;
    }
    table { max-width: 100% !important; }
    pre, code { white-space: pre-wrap !important; word-break: break-word !important; }
    .et-chapter-end, .chapter-end {
      margin: 2em auto .5em !important;
      padding-top: 1em !important;
      border-top: 1px dashed currentColor !important;
      text-align: center !important;
      font-size: .8em !important;
      opacity: .55;
    }
    ::selection { background: rgba(43, 92, 168, .22); }
  `;
}

/** 章节文本/纯文本模式的内联样式，与 iframe 阅读偏好保持一致。 */
export function readerTextStyle(prefs) {
  const p = normalizePrefs(prefs);
  const theme = themeOf(p.theme);
  const width = widthOf(p.width);
  return {
    fontSize: `${p.fontSize}px`,
    lineHeight: String(p.lineHeight),
    fontFamily: fontFamilyOf(p.fontFamily),
    '--reader-paragraph-gap': `${p.paragraphSpacing}em`,
    maxWidth: `${width.em}em`,
    background: theme.bg,
    color: theme.ink,
    borderColor: theme.rule,
  };
}
