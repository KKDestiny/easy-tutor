import React from 'react';

/**
 * 把一段正文按划线区间切成普通文本 + mark。
 * annotations 的 startOffset/endOffset 是相对整章正文的字符偏移；
 * offset 用于分页阅读时指定当前页在整章中的起点。
 */
export function renderHighlightedText(text, annotations = [], { offset = 0, onAnnotationClick } = {}) {
  const source = String(text || '');
  if (!source || !annotations.length) return source;
  const start = Math.max(0, Number(offset) || 0);
  const end = start + source.length;
  const ranges = annotations
    .map((item) => ({
      ...item,
      start: Number(item.startOffset),
      end: Number(item.endOffset),
    }))
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
    .filter((item) => item.end > start && item.start < end)
    .map((item) => ({
      ...item,
      start: Math.max(0, item.start - start),
      end: Math.min(source.length, item.end - start),
    }))
    .filter((item) => item.end > item.start)
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const parts = [];
  let cursor = 0;
  ranges.forEach((item) => {
    if (item.start < cursor) return;
    if (item.start > cursor) parts.push(source.slice(cursor, item.start));
    parts.push(
      <mark
        key={`${item.id}-${item.start}`}
        className={`reading-highlight ${item.color || 'yellow'}${item.shared ? ' shared' : ''}`}
        data-annotation-id={item.id}
        title={item.shared && item.authorName
          ? `${item.authorName}：${item.note || item.thought || item.quote || '共读笔记'}`
          : (item.note || item.thought || item.quote || '查看笔记')}
        onClick={(event) => {
          event.stopPropagation();
          onAnnotationClick?.(item.id);
        }}
      >
        {source.slice(item.start, item.end)}
      </mark>,
    );
    cursor = item.end;
  });
  if (cursor < source.length) parts.push(source.slice(cursor));
  return parts.length ? parts : source;
}
