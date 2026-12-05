import React, { useState } from 'react';
import { IconTarget } from '../icons.jsx';

/**
 * 「已选页面元素」胶囊：输入框与已发送消息共用同一份渲染。
 * 正文优先显示元素文本，meta 行显示 tag · role，再下面一行是页面标题与选择器；
 * 选择器只在 hover 展开时出现，不抢正文。输入框里可删除，历史消息里只读。
 */
export default function ElementCapsule({
  elements = [],
  inMessage = false,
  open = false,
  onMouseEnter = null,
  onMouseLeave = null,
  onCapClick = null,
  onHoverElement = null,
  onRemoveElement = null,
  onClearElements = null,
  rootRef = null,
}) {
  const [dropUp, setDropUp] = useState(false);
  if (!elements.length) return null;
  const capInteractive = Boolean(onCapClick);

  /** 消息里的弹层跟着可用空间走：底部消息向上展开，顶部消息向下展开，避免被消息列表裁掉。 */
  const decideDirection = (event) => {
    if (!inMessage) return;
    const root = rootRef?.current || event.currentTarget;
    const scroller = root?.closest?.('.ai-messages');
    if (!root || !scroller) return;
    const rootRect = root.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const above = rootRect.top - scrollerRect.top;
    const below = scrollerRect.bottom - rootRect.bottom;
    setDropUp(above > below);
  };

  return (
    <span
      ref={rootRef}
      className={`apps-elems${open ? ' is-open' : ''}${inMessage ? ' apps-elems--msg' : ''}${dropUp ? ' is-up' : ''}`}
      onMouseEnter={(event) => {
        decideDirection(event);
        onMouseEnter?.(event);
      }}
      onMouseLeave={onMouseLeave || (() => onHoverElement?.(''))}
    >
      <span
        className={`apps-elems-cap${capInteractive ? ' is-button' : ''}`}
        role={capInteractive ? 'button' : undefined}
        tabIndex={capInteractive ? 0 : undefined}
        onClick={onCapClick || undefined}
        onKeyDown={capInteractive ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onCapClick(event);
          }
        } : undefined}
      >
        <IconTarget size={12} aria-hidden="true" />
        {elements.length} 个网页元素
        {!inMessage ? (
          <button
            type="button"
            className="apps-elems-cap-x"
            title="清除全部元素"
            aria-label="清除全部元素"
            onClick={(event) => {
              event.stopPropagation();
              onClearElements?.();
            }}
          >
            ×
          </button>
        ) : null}
      </span>
      <span className="apps-elems-pop" role="list">
        {elements.map((el, index) => (
          <span
            className="apps-elems-row"
            key={el.id || `${el.selector}-${index}`}
            role="listitem"
            title={el.selector}
            onMouseEnter={() => onHoverElement?.(el.selector)}
          >
            <span className="apps-elems-text">{el.text || el.tag || el.selector}</span>
            <span className="apps-elems-meta">
              {el.tag}{el.role ? ` · role=${el.role}` : ''}
            </span>
            {el.pageTitle || el.selector ? (
              <span className="apps-elems-sub">
                {el.pageTitle ? <span className="apps-elems-page">{el.pageTitle}</span> : null}
                {el.selector ? <code className="apps-elems-sel">{el.selector}</code> : null}
              </span>
            ) : null}
            {!inMessage ? (
              <button
                type="button"
                className="apps-elems-del"
                title="移除这个元素"
                aria-label={`移除元素 ${el.selector || el.tag}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onRemoveElement?.(el.id);
                }}
              >
                ×
              </button>
            ) : null}
          </span>
        ))}
      </span>
    </span>
  );
}
