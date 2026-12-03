import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../components.jsx';
import { IconArrowUp, IconPlus } from '../icons.jsx';

export const THINKING_LEVELS = [
  { value: 'off', label: '关' },
  { value: 'minimal', label: '最低' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

const TEXT_FILE_RE = /\.(txt|md|markdown|json|js|mjs|cjs|jsx|ts|tsx|css|html|htm|csv|log|yaml|yml|xml|svg)$/i;
const MAX_MESSAGE_CHARS = 20000;
const MAX_FILE_CHARS = 8000;
const MAX_ATTACHMENTS = 4;

function fmtNum(value) {
  return new Intl.NumberFormat('zh-CN').format(Math.max(0, Math.round(Number(value) || 0)));
}

function modelState(app, models) {
  const providers = (models?.providers || []).filter((p) => p.enabled !== false);
  const explicit = providers.find((p) => p.id === app?.providerId) || null;
  const globalProvider = providers.find((p) => p.id === models?.currentId) || providers[0] || null;
  const provider = explicit || globalProvider;
  const modelId = app?.model
    || provider?.currentModel
    || provider?.models?.[0]?.id
    || models?.active?.model
    || '';
  const modelConf = provider?.models?.find((m) => m.id === modelId) || null;
  return {
    providers,
    provider,
    modelId,
    modelConf,
    global: !app?.providerId && !app?.model,
    globalLabel: models?.active
      ? `${models.active.providerName || ''}${models.active.model ? ` / ${models.active.model}` : ''}`
      : '',
  };
}

function contextEstimate(app, models, messages, versions) {
  const info = modelState(app, models);
  const contextWindow = Math.max(1000, Number(info.modelConf?.contextWindow) || 128000);
  const recent = (messages || []).slice(-14);
  const conversationChars = recent.reduce((sum, item) => sum + String(item.content || '').length, 0);
  const fileBytes = (versions?.[0]?.files || []).reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  const systemChars = 4500;
  const conversation = Math.ceil(conversationChars / 2.2);
  const files = Math.ceil(fileBytes / 4);
  const system = Math.ceil(systemChars / 2.2);
  const tokens = conversation + files + system;
  return {
    contextWindow,
    conversation,
    files,
    system,
    tokens,
    percent: Math.min(100, Math.round((tokens / contextWindow) * 100)),
    hasData: Boolean(recent.length || versions?.length),
  };
}

function ContextRing({ context, open, onClick }) {
  const pct = context.hasData ? context.percent : null;
  const size = 18;
  const r = 7;
  const c = 2 * Math.PI * r;
  const filled = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  const tone = filled >= 85 ? 'var(--mark)' : filled >= 60 ? 'var(--warn)' : 'var(--pen)';
  return (
    <button type="button" className={`ai-context-ring${open ? ' on' : ''}`} onClick={onClick}
      title="上下文用量估算" aria-label="上下文用量估算" aria-expanded={open}>
      <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r={r} fill="none" stroke="var(--rule)" strokeWidth="2" />
        {pct != null ? (
          <circle cx="9" cy="9" r={r} fill="none" stroke={tone} strokeWidth="2" strokeLinecap="round"
            strokeDasharray={`${(filled / 100) * c} ${c}`} transform="rotate(-90 9 9)" />
        ) : null}
      </svg>
      <span>{pct == null ? '—' : `${pct}%`}</span>
    </button>
  );
}

/**
 * AI 应用对话输入区：输入在上，底部操作条包含附件、上下文、模型、思考档和发送。
 * 交互结构对齐个人网站的 Apps ChatComposer，按易启学的模型与应用级配置适配。
 */
export default function AIAppComposer({
  app, models, messages = [], versions = [], busy = false, onSend, onUpdateApp,
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [menu, setMenu] = useState(null);
  const [draftOffer, setDraftOffer] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const textareaRef = useRef(null);
  const draftKey = app?.id ? `et:ai-app-draft:${app.id}` : '';
  const draftKeyRef = useRef(draftKey);
  const lastDraftKeyRef = useRef(null);
  const textRef = useRef(text);

  draftKeyRef.current = draftKey;
  textRef.current = text;

  const info = useMemo(() => modelState(app, models), [app, models]);
  const context = useMemo(
    () => contextEstimate(app, models, messages, versions),
    [app, models, messages, versions],
  );
  const thinking = THINKING_LEVELS.find((item) => item.value === (app?.thinkingLevel || 'medium')) || THINKING_LEVELS[3];
  const canSend = Boolean(text.trim() || attachments.length) && !busy && !uploading;
  const providerName = info.provider?.name || '';
  const modelLabel = info.modelId || '未配置模型';

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(56, el.scrollHeight))}px`;
  }, [text, app?.id]);

  // 按应用保存草稿：切应用时先落盘上一份，再检查新应用是否有旧草稿。
  useEffect(() => {
    const previous = lastDraftKeyRef.current;
    if (previous === draftKey) return;
    lastDraftKeyRef.current = draftKey;
    if (previous) {
      if (textRef.current.trim()) localStorage.setItem(previous, textRef.current);
      else localStorage.removeItem(previous);
    }
    setText('');
    setAttachments([]);
    setDraftOffer(null);
    if (draftKey) {
      try {
        const cached = localStorage.getItem(draftKey);
        if (cached?.trim()) setDraftOffer({ text: cached });
      } catch { /* 隐私模式忽略 */ }
    }
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || (draftOffer && !text)) return undefined;
    const timer = setTimeout(() => {
      try {
        if (text.trim()) localStorage.setItem(draftKey, text);
        else localStorage.removeItem(draftKey);
      } catch { /* 隐私模式忽略 */ }
    }, 250);
    return () => clearTimeout(timer);
  }, [text, draftKey, draftOffer]);

  useEffect(() => {
    const flush = () => {
      if (!textRef.current.trim() || !draftKeyRef.current) return;
      try { localStorage.setItem(draftKeyRef.current, textRef.current); } catch { /* ignore */ }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menu]);

  function clearDraft() {
    try { if (draftKey) localStorage.removeItem(draftKey); } catch { /* ignore */ }
    setDraftOffer(null);
  }

  function restoreDraft() {
    if (!draftOffer) return;
    setText(draftOffer.text);
    setDraftOffer(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  function discardDraft() {
    clearDraft();
  }

  async function addFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    const room = MAX_ATTACHMENTS - attachments.length;
    if (room <= 0) { toast(`最多添加 ${MAX_ATTACHMENTS} 个附件`); return; }
    setUploading(true);
    const added = [];
    try {
      for (const file of files.slice(0, room)) {
        if (!TEXT_FILE_RE.test(file.name) && !String(file.type || '').startsWith('text/')) {
          toast(`${file.name} 不是文本/代码文件，暂不支持`);
          continue;
        }
        let content = await file.text();
        if (content.length > MAX_FILE_CHARS) content = content.slice(0, MAX_FILE_CHARS);
        added.push({ id: `${file.name}-${file.size}-${Date.now()}-${added.length}`, name: file.name, content, size: file.size });
      }
      if (added.length) setAttachments((current) => [...current, ...added].slice(0, MAX_ATTACHMENTS));
    } catch {
      toast('读取附件失败');
    } finally {
      setUploading(false);
    }
  }

  function composeMessage() {
    const body = text.trim();
    if (!attachments.length) return body;
    const blocks = attachments.map((file) => (
      `--- 附件：${file.name} ---\n${file.content}`
    ));
    return `${body || '请参考以下附件。'}\n\n${blocks.join('\n\n')}`.trim();
  }

  async function submit() {
    if (!canSend) return;
    const value = composeMessage();
    if (!value) return;
    if (value.length > MAX_MESSAGE_CHARS) {
      toast(`消息约 ${value.length} 字，超过 ${MAX_MESSAGE_CHARS} 字上限，请精简附件或内容`);
      return;
    }
    const ok = await onSend?.(value);
    if (ok) {
      setText('');
      setAttachments([]);
      clearDraft();
      setMenu(null);
    }
  }

  async function pickModel(providerId, model) {
    setMenu(null);
    if (!onUpdateApp) return;
    await onUpdateApp({ providerId, model });
  }

  async function pickThinking(value) {
    setMenu(null);
    if (!onUpdateApp) return;
    await onUpdateApp({ thinkingLevel: value });
  }

  return (
    <div className="ai-composer">
      {draftOffer ? (
        <div className="ai-composer-draft">
          <span>发现一条未发送的草稿（{draftOffer.text.length} 字）</span>
          <span className="ai-composer-draft-ops">
            <button type="button" className="ai-draft-btn discard" onClick={discardDraft}>丢弃</button>
            <button type="button" className="ai-draft-btn restore" onClick={restoreDraft}>恢复</button>
          </span>
        </div>
      ) : null}

      {attachments.length ? (
        <div className="ai-composer-attachments">
          {attachments.map((file) => (
            <span className="ai-attach-chip" key={file.id}>
              <b>{file.name}</b>
              <small>{file.content.length} 字</small>
              <button type="button" aria-label={`移除 ${file.name}`}
                onClick={() => setAttachments((list) => list.filter((item) => item.id !== file.id))}>×</button>
            </span>
          ))}
          {uploading ? <span className="ai-attach-chip loading">读取中…</span> : null}
        </div>
      ) : null}

      {menu ? <div className="ai-composer-backdrop" aria-hidden="true" /> : null}

      <textarea
        ref={textareaRef}
        className="ai-composer-input"
        value={text}
        rows={2}
        placeholder={busy ? '正在生成，完成后再继续' : '描述要构建或调整的功能'}
        aria-label="描述要构建或调整的功能"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
      />

      <div className="ai-composer-bar">
        <input ref={fileRef} type="file" multiple hidden
          accept=".txt,.md,.markdown,.json,.js,.mjs,.cjs,.jsx,.ts,.tsx,.css,.html,.htm,.csv,.log,.yaml,.yml,.xml,.svg,text/*"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = '';
          }} />
        <button type="button" className="ai-composer-plus" title="添加文本/代码附件"
          aria-label="添加文本/代码附件" disabled={busy || uploading}
          onClick={(event) => { event.stopPropagation(); fileRef.current?.click(); }}>
          <IconPlus size={15} />
        </button>
        <span className="ai-composer-spacer" />

        <span className="ai-composer-anchor">
          <ContextRing context={context} open={menu === 'context'}
            onClick={(event) => { event.stopPropagation(); setMenu((cur) => (cur === 'context' ? null : 'context')); }} />
          {menu === 'context' ? (
            <div className="ai-context-pop" onClick={(event) => event.stopPropagation()}>
              <div className="ai-context-head">
                <b>上下文估算</b>
                <span>{context.hasData ? `${fmtNum(context.tokens)} / ${fmtNum(context.contextWindow)}` : '还没有数据'}</span>
              </div>
              <div className="ai-context-meter"><i style={{ width: `${context.hasData ? context.percent : 0}%` }} /></div>
              {context.hasData ? (
                <div className="ai-context-rows">
                  <div><span>最近对话</span><em>{fmtNum(context.conversation)}</em></div>
                  <div><span>应用文件</span><em>{fmtNum(context.files)}</em></div>
                  <div><span>系统提示</span><em>{fmtNum(context.system)}</em></div>
                </div>
              ) : null}
              <p>按最近 14 条消息、当前版本文件和系统提示估算；实际用量以模型返回为准。</p>
            </div>
          ) : null}
        </span>

        <span className="ai-composer-anchor">
          <button type="button" className="ai-composer-model" disabled={busy}
            title={providerName ? `${providerName} / ${modelLabel}` : modelLabel}
            onClick={(event) => { event.stopPropagation(); setMenu((cur) => (cur === 'model' ? null : 'model')); }}>
            {info.global ? <i>默认</i> : null}
            {providerName ? <><i>{providerName}</i><span className="ai-model-sep">/</span></> : null}
            <b>{modelLabel}</b>
            <span className="ai-picker-caret">▾</span>
          </button>
          {menu === 'model' ? (
            <div className="ai-composer-menu ai-composer-menu-model" onClick={(event) => event.stopPropagation()}>
              <button type="button" className={info.global ? 'on' : ''} onClick={() => pickModel('', '')}>
                <span>跟随全局默认</span><small>{info.globalLabel || '未配置'}</small>
              </button>
              {info.providers.map((provider) => (
                <div className="ai-composer-menu-group" key={provider.id}>
                  <div className="ai-composer-menu-title">{provider.name}</div>
                  {(provider.models || []).map((model) => {
                    const active = !info.global && app?.providerId === provider.id && info.modelId === model.id;
                    return (
                      <button type="button" key={`${provider.id}:${model.id}`}
                        className={active ? 'on' : ''} onClick={() => pickModel(provider.id, model.id)}>
                        <span>{model.id}</span>
                        {active ? <small>当前</small> : null}
                      </button>
                    );
                  })}
                </div>
              ))}
              {!info.providers.length ? <p className="ai-composer-menu-empty">还没有可用模型，请先在「大模型设置」中配置。</p> : null}
            </div>
          ) : null}
        </span>

        <span className="ai-composer-anchor">
          <button type="button" className="ai-composer-think" disabled={busy}
            title={`思考档：${thinking.label}（只影响当前应用）`}
            onClick={(event) => { event.stopPropagation(); setMenu((cur) => (cur === 'thinking' ? null : 'thinking')); }}>
            {thinking.label}<span className="ai-picker-caret">▾</span>
          </button>
          {menu === 'thinking' ? (
            <div className="ai-composer-menu ai-composer-menu-think" onClick={(event) => event.stopPropagation()}>
              {THINKING_LEVELS.map((item) => (
                <button type="button" key={item.value}
                  className={thinking.value === item.value ? 'on' : ''} onClick={() => pickThinking(item.value)}>
                  <span>{item.label}</span>
                  {thinking.value === item.value ? <small>当前</small> : null}
                </button>
              ))}
            </div>
          ) : null}
        </span>

        <button type="button" className="ai-composer-send" disabled={!canSend}
          title={busy ? '正在生成' : '发送（Enter）'} aria-label={busy ? '正在生成' : '发送'}
          onClick={submit}>
          {busy ? <span className="ai-composer-spin" aria-hidden="true" /> : <IconArrowUp size={15} strokeWidth={2.4} />}
        </button>
      </div>
    </div>
  );
}
