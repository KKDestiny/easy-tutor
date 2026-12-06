import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import ElementCapsule from './ElementCapsule.jsx';
import { IconCheck, IconCopy } from '../icons.jsx';
import { splitElementRefs } from '../pages/aiApps/elementRefs.js';

function UserMessageBody({ content, onHoverElement }) {
  const parsed = splitElementRefs(content);
  const text = parsed.refs.length
    ? parsed.text.replace(/\n?⌖\s*引用\s*\d+\s*个页面元素/g, '').trim()
    : parsed.text;
  return (
    <>
      <div className="ai-msg-body">{text}</div>
      {parsed.refs.length ? (
        <ElementCapsule elements={parsed.refs} inMessage onHoverElement={onHoverElement} />
      ) : null}
    </>
  );
}

/**
 * 消息级操作：hover 时在消息下方出现「复制」，只取正文，不带工具与版本卡。
 * 与个人网站 Apps 对话保持一致，不额外放大或挪到消息头部。
 */
function CopyButton({ role }) {
  const [copied, setCopied] = useState(false);

  async function copy(e) {
    const root = e.currentTarget.closest('.ai-msg-row');
    const body = root?.querySelector('.ai-md') || root?.querySelector('.ai-msg-body');
    const text = String(body?.innerText || '').trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* 剪贴板不可用时静默 */
    }
  }

  return (
    <div className={`ai-msg-actions${role === 'user' ? ' user' : ''}`}>
      <button type="button" className="ai-msg-action" onClick={copy} title="复制正文" aria-label="复制这条消息的正文">
        {copied ? <IconCheck size={11} /> : <IconCopy size={11} />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
    </div>
  );
}

/**
 * 共享对话消息列表：AI 应用、AI 老师和教育专家使用同一套气泡、角色和复制交互。
 * 业务差异通过 roleLabels / empty / renderExtra 注入，不重复写消息结构。
 */
export default function ChatMessages({
  messages = [], roleLabels = {}, busy = false, typingText = '正在思考…',
  empty = null, listRef = null, className = '', renderExtra = null, streamingText = '',
  streamingTools = [], hasMore = false, loadingEarlier = false, onLoadEarlier = null,
  onHoverElement = null, scrollSignal = 0,
}) {
  const labelOf = (role) => (
    roleLabels[role] || (role === 'user' ? '管理员' : '助手')
  );
  const liveText = String(streamingText || '');
  const ownRef = useRef(null);
  const scrollRef = listRef || ownRef;
  /** 用户是否仍贴着底部：向上翻阅时暂停自动滚动，回到底部后恢复。 */
  const stickRef = useRef(true);
  const lastSignalRef = useRef(scrollSignal);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onScroll = () => {
      stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [scrollRef]);

  // 自己发出新问题时强制回到底部，并恢复自动跟随。
  useEffect(() => {
    if (scrollSignal === lastSignalRef.current) return;
    lastSignalRef.current = scrollSignal;
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    el.scrollTop = el.scrollHeight;
  }, [scrollSignal, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, busy, liveText, streamingTools, scrollRef]);

  return (
    <div className={`ai-messages${className ? ` ${className}` : ''}`} ref={scrollRef} aria-live="polite">
      {hasMore ? (
        <button type="button" className="ai-load-earlier" disabled={loadingEarlier} onClick={onLoadEarlier}>
          {loadingEarlier ? '正在加载…' : '加载更早的消息'}
        </button>
      ) : null}
      {!messages.length && !busy ? empty : null}
      {messages.map((message) => (
        <div key={message.id} className={`ai-msg-row ${message.role === 'user' ? 'user' : 'assistant'}`}>
          <div className={`ai-msg ${message.role === 'user' ? 'user' : 'assistant'}`}>
            <div className="ai-msg-head">
              <div className="ai-msg-role">{labelOf(message.role)}</div>
            </div>
            {message.role === 'assistant' ? (
              <div className="ai-msg-body ai-md">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{String(message.content || '')}</ReactMarkdown>
              </div>
            ) : (
              <UserMessageBody content={message.content} onHoverElement={onHoverElement} />
            )}
            {renderExtra ? renderExtra(message) : null}
          </div>
          <CopyButton role={message.role} />
        </div>
      ))}
      {busy ? (
        <div className="ai-msg assistant ai-msg-live">
          <div className="ai-msg-head">
            <div className="ai-msg-role">{labelOf('assistant')}</div>
          </div>
          {liveText ? (
            <div className="ai-msg-body ai-msg-streaming">{liveText}<span className="ai-caret" aria-hidden="true" /></div>
          ) : (
            <div className="ai-msg-body ai-typing">{typingText}</div>
          )}
          {streamingTools.length ? (
            <div className="ai-stream-tools">
              {streamingTools.map((tool) => (
                <span key={tool.id || `${tool.label}-${tool.target}`} className={`ai-stream-tool ${tool.status || 'start'}`}>
                  <i aria-hidden="true">{tool.status === 'error' ? '✕' : tool.status === 'ok' ? '✓' : '…'}</i>
                  <b>{tool.label}</b>
                  {tool.target ? <code>{tool.target}</code> : null}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
