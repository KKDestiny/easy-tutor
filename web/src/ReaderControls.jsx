import React from 'react';
import {
  FONT_MAX, FONT_MIN, READER_THEMES, READER_WIDTHS,
  clampFont, nextReaderOption, themeOf, widthOf,
} from './readerPrefs.js';

/**
 * 阅读排版控制：字号缩放、版心宽度、主题。
 * 设置写入 localStorage，后台详情与新标签页阅读器共用。
 */
export default function ReaderControls({ prefs, onChange, className = '' }) {
  const width = widthOf(prefs.width);
  const theme = themeOf(prefs.theme);
  const step = (delta) => onChange({ fontSize: clampFont(prefs.fontSize + delta) });

  return (
    <div className={`reader-ctl${className ? ` ${className}` : ''}`}>
      <button type="button" className="btn ghost mini" title="缩小字号（键盘 -）"
        disabled={prefs.fontSize <= FONT_MIN} onClick={() => step(-1)}>A−</button>
      <span className="reader-ctl-val" title="当前字号">{prefs.fontSize}</span>
      <button type="button" className="btn ghost mini" title="放大字号（键盘 +）"
        disabled={prefs.fontSize >= FONT_MAX} onClick={() => step(1)}>A+</button>
      <button type="button" className="btn ghost mini" title="切换版心宽度"
        onClick={() => onChange({ width: nextReaderOption(READER_WIDTHS, prefs.width).value })}>
        {width.label}
      </button>
      <button type="button" className="btn ghost mini" title="切换阅读主题"
        onClick={() => onChange({ theme: nextReaderOption(READER_THEMES, prefs.theme).value })}>
        {theme.label}
      </button>
    </div>
  );
}
