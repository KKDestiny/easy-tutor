import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PREFS, FONT_MAX, FONT_MIN, READER_PAGE_MODES, READER_PARAGRAPH_SPACINGS, READER_THEMES, READER_WIDTHS,
  clampFont, pageModeOf, themeOf, widthOf,
} from './readerPrefs.js';
import ReaderFontPicker from './ReaderFontPicker.jsx';

/**
 * 阅读设置：字号、版心、背景主题、翻页方式。
 * 桌面端是浮层，手机端自动变成底部面板；偏好写入 localStorage 全端共用。
 */
export default function ReaderControls({
  prefs, onChange, className = '', showPageMode = true,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const theme = themeOf(prefs.theme);
  const width = widthOf(prefs.width);
  const pageMode = pageModeOf(prefs.pageMode);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const step = (delta) => onChange({ fontSize: clampFont(prefs.fontSize + delta) });

  return (
    <div className={`reader-ctl${className ? ` ${className}` : ''}`} ref={rootRef}>
      <button type="button" className="reader-ctl-trigger" title="阅读设置"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((cur) => !cur)}>
        <span className="reader-ctl-aa">Aa</span>
        <i className="reader-ctl-dot" style={{ background: theme.bg, borderColor: theme.rule }} />
      </button>
      {open ? (
        <>
          <button type="button" className="reader-ctl-shade" aria-label="关闭阅读设置"
            onClick={() => setOpen(false)} />
          <div className="reader-panel" role="dialog" aria-label="阅读设置">
            <div className="reader-panel-head">
              <b>阅读设置</b>
              <button type="button" className="reader-panel-close" aria-label="关闭"
                onClick={() => setOpen(false)}>×</button>
            </div>

            <ReaderFontPicker
              value={prefs.fontFamily}
              onChange={(fontFamily) => onChange({ fontFamily })}
            />

            <section className="reader-panel-sec">
              <div className="reader-panel-label">字号<span>{prefs.fontSize}px</span></div>
              <div className="reader-panel-row">
                <button type="button" className="reader-step" disabled={prefs.fontSize <= FONT_MIN}
                  onClick={() => step(-1)}>A−</button>
                <div className="reader-font-track">
                  <i style={{ width: `${((prefs.fontSize - FONT_MIN) / (FONT_MAX - FONT_MIN)) * 100}%` }} />
                </div>
                <button type="button" className="reader-step" disabled={prefs.fontSize >= FONT_MAX}
                  onClick={() => step(1)}>A+</button>
              </div>
            </section>

            <section className="reader-panel-sec">
              <div className="reader-panel-label">版心</div>
              <div className="reader-panel-row">
                {READER_WIDTHS.map((item) => (
                  <button type="button" key={item.value}
                    className={`reader-choice${prefs.width === item.value ? ' on' : ''}`}
                    onClick={() => onChange({ width: item.value })}>{item.label}</button>
                ))}
              </div>
            </section>

            <section className="reader-panel-sec">
              <div className="reader-panel-label">段间距</div>
              <div className="reader-panel-row">
                {READER_PARAGRAPH_SPACINGS.map((item) => (
                  <button type="button" key={item.value}
                    className={`reader-choice grow${Math.abs(prefs.paragraphSpacing - item.value) < 0.01 ? ' on' : ''}`}
                    onClick={() => onChange({ paragraphSpacing: item.value })}>{item.label}</button>
                ))}
              </div>
            </section>

            <section className="reader-panel-sec">
              <div className="reader-panel-label">背景</div>
              <div className="reader-theme-grid">
                {READER_THEMES.map((item) => (
                  <button type="button" key={item.value}
                    className={`reader-theme${prefs.theme === item.value ? ' on' : ''}`}
                    onClick={() => onChange({ theme: item.value })}>
                    <i style={{ background: item.bg, borderColor: item.rule }} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </section>

            {showPageMode ? (
              <section className="reader-panel-sec">
                <div className="reader-panel-label">翻页方式</div>
                <div className="reader-panel-row">
                  {READER_PAGE_MODES.map((item) => (
                    <button type="button" key={item.value}
                      className={`reader-choice grow${prefs.pageMode === item.value ? ' on' : ''}`}
                      onClick={() => onChange({ pageMode: item.value })}>{item.label}</button>
                  ))}
                </div>
              </section>
            ) : null}

            <div className="reader-panel-foot">
              <span>{width.label}版心 · {pageMode.label}</span>
              <button type="button" className="reader-reset"
                onClick={() => onChange({ ...DEFAULT_PREFS })}>恢复默认</button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
