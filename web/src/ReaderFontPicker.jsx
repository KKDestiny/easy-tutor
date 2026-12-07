import React from 'react';
import {
  BUNDLED_FONT_FAMILY, BUNDLED_FONT_LABEL, fontFamilyOf, fontLabel, useReaderFonts,
} from './readerFonts.js';
import './readerFonts.css';

function FontOptions({ commonOptions, systemOptions, current }) {
  return (
    <>
      <option value="">默认宋体</option>
      <option value={BUNDLED_FONT_FAMILY}>{BUNDLED_FONT_LABEL}</option>
      {commonOptions.length ? (
        <optgroup label="常见中文字体">
          {commonOptions.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </optgroup>
      ) : null}
      {systemOptions.length ? (
        <optgroup label="系统已安装">
          {systemOptions.map((item) => (
            <option key={item.value} value={item.value}>{item.label}</option>
          ))}
        </optgroup>
      ) : null}
      {current && current !== BUNDLED_FONT_FAMILY
        && !commonOptions.some((item) => item.value === current)
        && !systemOptions.some((item) => item.value === current) ? (
          <option value={current}>{current}</option>
        ) : null}
    </>
  );
}

/**
 * 阅读器字体选择：内置霞鹜文楷、常见中文字体，并支持扫描本机已安装字体。
 * compact 用于教材等窄工具栏，只保留下拉框和扫描按钮。
 */
export default function ReaderFontPicker({ value = '', onChange, compact = false }) {
  const { commonOptions, systemOptions, scanning, scanState, scan } = useReaderFonts();
  const current = String(value || '');
  const select = (
    <select className="reader-font-select" value={current}
      aria-label="阅读字体"
      onChange={(event) => onChange?.(event.target.value)}>
      <FontOptions commonOptions={commonOptions} systemOptions={systemOptions} current={current} />
    </select>
  );

  if (compact) {
    return (
      <span className="reader-font-compact">
        {select}
        <button type="button" className="reader-font-scan-btn" onClick={scan} disabled={scanning}
          title={scanState === 'unsupported' ? '当前浏览器不支持自动扫描系统字体' : '扫描系统字体'}>
          {scanning ? '扫描中…' : '扫描字体'}
        </button>
      </span>
    );
  }

  return (
    <section className="reader-panel-sec reader-font-sec">
      <div className="reader-panel-label">字体<span>{fontLabel(current)}</span></div>
      <div className="reader-font-select-row">
        {select}
        <button type="button" className="reader-font-scan-btn" onClick={scan} disabled={scanning}
          title={scanState === 'unsupported' ? '当前浏览器不支持自动扫描系统字体' : '读取本机已安装的中文字体'}>
          {scanning ? '扫描中…' : '扫描字体'}
        </button>
      </div>
      <div className="reader-font-preview" style={{ fontFamily: fontFamilyOf(current) }}>
        永和九年，岁在癸丑，暮春之初。
      </div>
      <div className="reader-font-foot">
        {scanState === 'unsupported' ? (
          <small>当前浏览器不支持自动扫描，已列出常见中文字体。</small>
        ) : null}
        {scanState === 'denied' ? (
          <small>没有获得系统字体访问权限，已列出常见中文字体。</small>
        ) : null}
        {scanState === 'done' ? (
          <small>已找到 {systemOptions.length} 个可用的系统中文字体。</small>
        ) : null}
      </div>
    </section>
  );
}
