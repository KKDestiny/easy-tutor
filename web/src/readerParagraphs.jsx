import React from 'react';
import { renderHighlightedText } from './annotationText.jsx';

/**
 * 按段落渲染正文，同时保留原文里的换行文本节点。
 * 这样 textContent 仍与 normalizeParagraphText / 分页文本完全一致，
 * 划线偏移、书签定位和自动进度不会因为段间距改成块元素而错位。
 */
export function renderReaderParagraphs(text, annotations = [], { offset = 0, onAnnotationClick } = {}) {
  const source = String(text || '');
  if (!source) return source;
  const paragraphs = source.split('\n');
  const parts = [];
  let cursor = Math.max(0, Number(offset) || 0);
  paragraphs.forEach((paragraph, index) => {
    if (index > 0) parts.push('\n');
    if (paragraph) {
      parts.push(
        <p className="reader-paragraph" key={`p-${index}`}>
          {renderHighlightedText(paragraph, annotations, {
            offset: cursor,
            onAnnotationClick,
          })}
        </p>,
      );
    }
    cursor += paragraph.length + (index < paragraphs.length - 1 ? 1 : 0);
  });
  return parts;
}
