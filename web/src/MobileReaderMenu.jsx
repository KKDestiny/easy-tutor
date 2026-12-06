import React, { useEffect, useState } from 'react';
import {
  FONT_MAX, FONT_MIN, READER_PAGE_MODES, READER_PARAGRAPH_SPACINGS, READER_THEMES, READER_WIDTHS,
  clampFont, themeOf, widthOf,
} from './readerPrefs.js';
import ReaderFontPicker from './ReaderFontPicker.jsx';

const PANEL_TITLES = {
  progress: '阅读进度',
  theme: '阅读背景',
  font: '字体与排版',
};

/**
 * 手机阅读器点击屏幕后弹出的底部面板：进度 / 阅读背景 / 字体。
 * 交互对齐微信读书：工具栏不常驻，面板从底部出现。
 */
export default function MobileReaderMenu({
  panel,
  onClose,
  prefs,
  onChange,
  chapterIndex = 0,
  chapterTotal = 0,
  labelFor,
  onJump,
  force = false,
}) {
  const [draft, setDraft] = useState(chapterIndex);

  useEffect(() => {
    if (panel === 'progress') setDraft(chapterIndex);
  }, [panel, chapterIndex]);

  if (!panel) return null;
  const total = Math.max(1, Number(chapterTotal) || 1);
  const safeDraft = Math.max(0, Math.min(total - 1, Number(draft) || 0));
  const percent = Math.round(((safeDraft + 1) / total) * 100);
  const currentLabel = labelFor?.(safeDraft) || `第 ${safeDraft + 1} 章`;
  const width = widthOf(prefs.width);
  const theme = themeOf(prefs.theme);

  return (
    <div className={`br-sheet-mask${force ? ' force' : ''}`} onClick={onClose}>
      <div className="br-sheet" role="dialog" aria-label={PANEL_TITLES[panel]}
        onClick={(event) => event.stopPropagation()}>
        <div className="br-sheet-head">
          <b>{PANEL_TITLES[panel]}</b>
          <button type="button" className="br-sheet-close" aria-label="关闭" onClick={onClose}>×</button>
        </div>
        <div className="br-sheet-body">
          {panel === 'progress' ? (
            <>
              <div className="br-progress-line">
                <b>{currentLabel}</b>
                <span>{safeDraft + 1} / {total} 章</span>
              </div>
              <input
                type="range" className="br-progress-range"
                min={1} max={total} value={safeDraft + 1} disabled={total <= 1}
                onChange={(event) => setDraft(Number(event.target.value) - 1)}
              />
              <div className="br-progress-foot">
                <span>已读 {percent}%</span>
                <button type="button" className="btn pri mini"
                  disabled={safeDraft === chapterIndex}
                  onClick={() => { onJump?.(safeDraft); onClose?.(); }}>跳转到本章</button>
              </div>
            </>
          ) : null}

          {panel === 'theme' ? (
            <div className="br-theme-panel">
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
              <p className="br-sheet-hint">当前：{theme.label}背景。夜间模式适合关灯阅读。</p>
            </div>
          ) : null}

          {panel === 'font' ? (
            <>
              <ReaderFontPicker
                value={prefs.fontFamily}
                onChange={(fontFamily) => onChange({ fontFamily })}
              />

              <section className="reader-panel-sec">
                <div className="reader-panel-label">字号<span>{prefs.fontSize}px</span></div>
                <div className="reader-panel-row">
                  <button type="button" className="reader-step" disabled={prefs.fontSize <= FONT_MIN}
                    onClick={() => onChange({ fontSize: clampFont(prefs.fontSize - 1) })}>A−</button>
                  <div className="reader-font-track">
                    <i style={{ width: `${((prefs.fontSize - FONT_MIN) / (FONT_MAX - FONT_MIN)) * 100}%` }} />
                  </div>
                  <button type="button" className="reader-step" disabled={prefs.fontSize >= FONT_MAX}
                    onClick={() => onChange({ fontSize: clampFont(prefs.fontSize + 1) })}>A+</button>
                </div>
              </section>

              <section className="reader-panel-sec">
                <div className="reader-panel-label">版心<span>{width.label}</span></div>
                <div className="reader-panel-row">
                  {READER_WIDTHS.map((item) => (
                    <button type="button" key={item.value}
                      className={`reader-choice${prefs.width === item.value ? ' on' : ''}`}
                      onClick={() => onChange({ width: item.value })}>{item.label}</button>
                  ))}
                </div>
              </section>

              <section className="reader-panel-sec">
                <div className="reader-panel-label">行距</div>
                <div className="reader-panel-row">
                  {[{ value: 1.7, label: '紧凑' }, { value: 1.95, label: '标准' }, { value: 2.2, label: '宽松' }].map((item) => (
                    <button type="button" key={item.value}
                      className={`reader-choice${Math.abs(prefs.lineHeight - item.value) < 0.01 ? ' on' : ''}`}
                      onClick={() => onChange({ lineHeight: item.value })}>{item.label}</button>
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
                <div className="reader-panel-label">阅读方式</div>
                <div className="reader-panel-row">
                  {READER_PAGE_MODES.map((item) => (
                    <button type="button" key={item.value}
                      className={`reader-choice grow${prefs.pageMode === item.value ? ' on' : ''}`}
                      onClick={() => onChange({ pageMode: item.value })}>{item.label}</button>
                  ))}
                </div>
              </section>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
