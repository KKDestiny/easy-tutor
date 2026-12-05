import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../components.jsx';
import { stageLabel } from '../aiStages.js';
import ElementCapsule from './ElementCapsule.jsx';
import { encodeElementRefs } from '../pages/aiApps/elementRefs.js';
import {
  IconArrowUp, IconChevronLeft, IconPlus, IconSettings, IconSparkles, IconStop, IconUpload,
} from '../icons.jsx';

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
  const requestedModel = app?.model
    || provider?.currentModel
    || provider?.models?.[0]?.id
    || models?.active?.model
    || '';
  const modelConf = provider?.models?.find((m) => m.id === requestedModel) || null;
  const modelId = modelConf
    ? requestedModel
    : (provider?.currentModel || provider?.models?.[0]?.id || models?.active?.model || '');
  return {
    providers,
    provider,
    modelId,
    modelConf,
    global: !explicit,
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
 * 交互结构对齐个人网站的 Apps ChatComposer，按易生花的模型与应用级配置适配。
 */
export default function AIAppComposer({
  app = null, models = null, messages = [], versions = [], busy = false, onSend, onStop = null, onUpdateApp, onManageModels,
  elements = [], onRemoveElement = null, onClearElements = null, onHoverElement = null,
  conversationKey = '',
  focusSignal = 0,
  placeholder = '描述要构建或调整的功能',
  busyPlaceholder = '正在生成，可继续输入排队发送',
  inputAriaLabel = '',
  showAttachments = true,
  showContext = true,
  showModel = true,
  showThinking = true,
  showModelManage = true,
  contextFileLabel = '应用文件',
  skills = [],
  excludeSkillIds = [],
  onManageSkills = null,
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [selectedSkills, setSelectedSkills] = useState([]);
  const [elementsOpen, setElementsOpen] = useState(false);
  const [elementsPinned, setElementsPinned] = useState(false);
  const elementCloseTimer = useRef(null);
  const elementsRef = useRef(null);
  const pinnedRef = useRef(false);
  pinnedRef.current = elementsPinned;
  const [plusOpen, setPlusOpen] = useState(false);
  const [plusPanel, setPlusPanel] = useState('root');
  const [menu, setMenu] = useState(null);
  const [draftOffer, setDraftOffer] = useState(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  const textareaRef = useRef(null);
  const draftKey = conversationKey || (app?.id ? `et:ai-app-draft:${app.id}` : '');
  const draftKeyRef = useRef(draftKey);
  const lastDraftKeyRef = useRef(null);
  const textRef = useRef(text);

  draftKeyRef.current = draftKey;
  textRef.current = text;

  const availableSkills = useMemo(() => {
    const excluded = new Set(Array.isArray(excludeSkillIds) ? excludeSkillIds : []);
    return (Array.isArray(skills) ? skills : []).filter((skill) => skill?.id && !excluded.has(skill.id));
  }, [skills, excludeSkillIds]);
  const skillGroups = useMemo(() => {
    const labels = {
      tutor: 'AI 老师',
      expert: '教育专家',
      planner: '规划师',
      reviewer: '教研员',
    };
    const order = ['tutor', 'expert', 'planner', 'reviewer'];
    const groups = new Map();
    for (const skill of availableSkills) {
      const key = skill.type || 'other';
      if (!groups.has(key)) groups.set(key, { key, label: labels[key] || '其他技能', items: [] });
      groups.get(key).items.push(skill);
    }
    return [...groups.values()].sort((a, b) => {
      const ai = order.indexOf(a.key);
      const bi = order.indexOf(b.key);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
  }, [availableSkills]);
  const info = useMemo(() => modelState(app, models), [app, models]);
  const context = useMemo(
    () => contextEstimate(app, models, messages, versions),
    [app, models, messages, versions],
  );
  const thinking = THINKING_LEVELS.find((item) => item.value === (app?.thinkingLevel || 'medium')) || THINKING_LEVELS[3];
  const canSend = Boolean(text.trim() || attachments.length || selectedSkills.length || elements.length) && !uploading;
  const providerName = info.provider?.name || '';
  const modelLabel = info.modelId || '未配置模型';

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(56, el.scrollHeight))}px`;
  }, [text, app?.id]);

  // 外部要求聚焦输入框时（例如从老师档案新建对话）主动聚焦。
  useEffect(() => {
    if (!focusSignal) return undefined;
    const raf = requestAnimationFrame(() => textareaRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [focusSignal]);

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
    setSelectedSkills([]);
    setPlusOpen(false);
    setPlusPanel('root');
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

  useEffect(() => {
    if (!plusOpen) return undefined;
    const close = () => { setPlusOpen(false); setPlusPanel('root'); };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [plusOpen]);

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
    const skillNote = selectedSkills.length
      ? `使用技能：${selectedSkills.map((skill) => skill.name).join('、')}`
      : '';
    const elementNote = elements.length
      ? `【页面元素引用】\n${elements.map((el, index) => (
        `${index + 1}. ${el.selector}（${el.tag}${el.text ? `，文本：${el.text.slice(0, 80)}` : ''}）\n${el.html || ''}`
      )).join('\n\n')}`
      : '';
    let body = [skillNote, elementNote, text.trim()].filter(Boolean).join('\n');
    if (!attachments.length) return body;
    const blocks = attachments.map((file) => (
      `--- 附件：${file.name} ---\n${file.content}`
    ));
    return `${body || '请参考以下附件。'}\n\n${blocks.join('\n\n')}`.trim();
  }

  /** 气泡里看到的正文：元素清单编码进一行不可见标记，历史加载后仍能展开并 hover 高亮。 */
  function composeDisplay() {
    const skillNote = selectedSkills.length
      ? `使用技能：${selectedSkills.map((skill) => skill.name).join('、')}`
      : '';
    const refLine = elements.length ? `⌖ 引用 ${elements.length} 个页面元素` : '';
    const encoded = elements.length ? encodeElementRefs(elements) : '';
    let body = [skillNote, text.trim(), refLine, encoded].filter(Boolean).join('\n');
    if (!attachments.length) return body;
    const blocks = attachments.map((file) => (
      `--- 附件：${file.name} ---\n${file.content}`
    ));
    return `${body || '请参考以下附件。'}\n\n${blocks.join('\n\n')}`.trim();
  }

  function toggleSkill(skill) {
    setSelectedSkills((current) => {
      if (current.some((item) => item.id === skill.id)) {
        return current.filter((item) => item.id !== skill.id);
      }
      if (current.length >= 3) {
        toast('最多同时选择 3 个技能');
        return current;
      }
      return [...current, skill];
    });
  }

  async function submit() {
    if (!canSend) return;
    const value = composeMessage();
    const display = composeDisplay();
    if (!value) return;
    if (value.length > MAX_MESSAGE_CHARS) {
      toast(`消息约 ${value.length} 字，超过 ${MAX_MESSAGE_CHARS} 字上限，请精简附件或内容`);
      return;
    }
    /* 发送即清空：用户按下发送后输入框立刻回到空白，等待结果时不再挂着旧内容。
       发送失败再把草稿还回去。 */
    const draft = {
      text,
      attachments: [...attachments],
      selectedSkills: [...selectedSkills],
      elements: [...elements],
    };
    setText('');
    setAttachments([]);
    setSelectedSkills([]);
    onClearElements?.();
    setPlusOpen(false);
    setPlusPanel('root');
    clearDraft();
    setMenu(null);
    let ok = false;
    try {
      ok = await onSend?.(value, { skillIds: draft.selectedSkills.map((skill) => skill.id), display });
    } catch {
      ok = false;
    }
    if (!ok) {
      setText(draft.text);
      setAttachments(draft.attachments);
      setSelectedSkills(draft.selectedSkills);
      toast('发送失败，内容已保留');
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

  const openElements = () => {
    if (elementCloseTimer.current) clearTimeout(elementCloseTimer.current);
    elementCloseTimer.current = null;
    setElementsOpen(true);
  };
  const scheduleCloseElements = () => {
    if (pinnedRef.current) return;
    if (elementCloseTimer.current) clearTimeout(elementCloseTimer.current);
    elementCloseTimer.current = setTimeout(() => {
      setElementsOpen(false);
      onHoverElement?.('');
    }, 180);
  };
  const togglePinElements = (event) => {
    event.stopPropagation();
    if (elementsPinned) {
      setElementsPinned(false);
      setElementsOpen(false);
      onHoverElement?.('');
      return;
    }
    setElementsPinned(true);
    setElementsOpen(true);
  };

  useEffect(() => {
    if (!elementsPinned) return undefined;
    const onDown = (e) => {
      if (elementsRef.current && !elementsRef.current.contains(e.target)) {
        setElementsPinned(false);
        setElementsOpen(false);
        onHoverElement?.('');
      }
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [elementsPinned, onHoverElement]);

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

      {elements.length ? (
        <ElementCapsule
          rootRef={elementsRef}
          elements={elements}
          open={elementsOpen}
          onMouseEnter={openElements}
          onMouseLeave={scheduleCloseElements}
          onCapClick={togglePinElements}
          onHoverElement={onHoverElement}
          onRemoveElement={onRemoveElement}
          onClearElements={onClearElements}
        />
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

      {selectedSkills.length ? (
        <div className="ai-composer-skills">
          {selectedSkills.map((skill) => (
            <span className="ai-skill-chip" key={skill.id} title={skill.description || skill.name}>
              <IconSparkles size={12} />{skill.name}
              <button type="button" aria-label={`移除技能 ${skill.name}`}
                onClick={() => setSelectedSkills((list) => list.filter((item) => item.id !== skill.id))}>×</button>
            </span>
          ))}
        </div>
      ) : null}

      {menu ? <div className="ai-composer-backdrop" aria-hidden="true" /> : null}

      <textarea
        ref={textareaRef}
        className="ai-composer-input"
        value={text}
        rows={2}
        placeholder={busy ? busyPlaceholder : placeholder}
        aria-label={inputAriaLabel || placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            // 中文输入法用 Enter 选词时不能提交，否则会在生成过程中误发消息。
            if (event.nativeEvent?.isComposing || event.isComposing) return;
            event.preventDefault();
            submit();
          }
        }}
      />

      <div className="ai-composer-bar">
        {showAttachments ? (
          <>
            <input ref={fileRef} type="file" multiple hidden
              accept=".txt,.md,.markdown,.json,.js,.mjs,.cjs,.jsx,.ts,.tsx,.css,.html,.htm,.csv,.log,.yaml,.yml,.xml,.svg,text/*"
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = '';
              }} />
            <span className="ai-composer-anchor ai-composer-plus-wrap" onClick={(event) => event.stopPropagation()}>
              <button type="button" className="ai-composer-plus" title="添加文件或技能"
                aria-label="添加文件或技能" aria-haspopup="menu" aria-expanded={plusOpen}
                disabled={busy || uploading}
                onClick={(event) => {
                  event.stopPropagation();
                  setPlusOpen((open) => !open);
                  setPlusPanel('root');
                }}>
                <IconPlus size={15} />
              </button>
              {plusOpen ? (
                <div className="ai-plus-menu" role="menu" onClick={(event) => event.stopPropagation()}>
                  {plusPanel === 'root' ? (
                    <>
                      <button type="button" className="ai-plus-item" role="menuitem"
                        onClick={() => { setPlusOpen(false); fileRef.current?.click(); }}>
                        <IconUpload size={15} />
                        <span>添加文件</span>
                        <small>文本 / 代码</small>
                      </button>
                      <button type="button" className="ai-plus-item" role="menuitem"
                        onClick={() => setPlusPanel('skills')}>
                        <IconSparkles size={15} />
                        <span>技能</span>
                        <small>{availableSkills.length}</small>
                      </button>
                      {onManageSkills ? (
                        <>
                          <span className="ai-plus-divider" />
                          <button type="button" className="ai-plus-item" role="menuitem"
                            onClick={() => { setPlusOpen(false); setPlusPanel('root'); onManageSkills(); }}>
                            <IconSettings size={15} />
                            <span>管理技能</span>
                          </button>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <div className="ai-plus-head">
                        <button type="button" className="ai-plus-back" aria-label="返回"
                          onClick={() => setPlusPanel('root')}>
                          <IconChevronLeft size={14} />
                        </button>
                        <b>选择技能</b>
                        <span>{selectedSkills.length} 已选</span>
                      </div>
                      <div className="ai-plus-scroll">
                        {skillGroups.map((group) => (
                          <div className="ai-plus-group" key={group.key}>
                            <div className="ai-plus-group-title">
                              {group.label}<span>{group.items.length}</span>
                            </div>
                            {group.items.map((skill) => {
                              const selected = selectedSkills.some((item) => item.id === skill.id);
                              return (
                                <button type="button" key={skill.id}
                                  className={`ai-plus-skill${selected ? ' on' : ''}`}
                                  onClick={() => {
                                    toggleSkill(skill);
                                    setPlusOpen(false);
                                    setPlusPanel('root');
                                  }}>
                                  <span className="ai-plus-skill-main">
                                    <b>{skill.name}</b>
                                    <small>{[skill.subject, skill.stage && skill.stage !== 'all' ? stageLabel(skill.stage) : ''].filter(Boolean).join(' · ') || skill.description || '技能'}</small>
                                  </span>
                                  <span className="ai-plus-skill-mark">{selected ? '已选' : '＋'}</span>
                                </button>
                              );
                            })}
                          </div>
                        ))}
                        {!availableSkills.length ? <p className="ai-plus-empty">暂无可选技能</p> : null}
                      </div>
                      {onManageSkills ? (
                        <button type="button" className="ai-plus-manage"
                          onClick={() => { setPlusOpen(false); setPlusPanel('root'); onManageSkills(); }}>
                          <IconSettings size={14} />管理技能
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </span>
          </>
        ) : null}
        <span className="ai-composer-spacer" />

        {showContext ? (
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
                    {context.files ? <div><span>{contextFileLabel}</span><em>{fmtNum(context.files)}</em></div> : null}
                    <div><span>系统提示</span><em>{fmtNum(context.system)}</em></div>
                  </div>
                ) : null}
                <p>按最近 14 条消息、当前版本文件和系统提示估算；实际用量以模型返回为准。</p>
              </div>
            ) : null}
          </span>
        ) : null}

        {showModel ? (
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
                <div className="ai-composer-menu-scroll">
                  <button type="button" className={`ai-composer-global${info.global ? ' on' : ''}`} onClick={() => pickModel('', '')}>
                    <span className="ai-composer-global-label">跟随全局默认</span>
                    <small>{info.globalLabel || '未配置'}</small>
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
                {showModelManage ? (
                  <div className="ai-composer-menu-footer">
                    <button type="button" className="ai-composer-manage" onClick={() => { setMenu(null); onManageModels?.(); }}>
                      <IconSettings size={13} />管理模型
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </span>
        ) : null}

        {showThinking ? (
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
        ) : null}

        <button type="button" className="ai-composer-send" disabled={busy ? !onStop : !canSend}
          title={busy ? (onStop ? '停止生成' : '正在生成') : '发送（Enter）'}
          aria-label={busy ? (onStop ? '停止生成' : '正在生成') : '发送'}
          onClick={busy ? onStop : submit}>
          {busy
            ? (onStop ? <IconStop size={14} /> : <span className="ai-composer-spin" aria-hidden="true" />)
            : <IconArrowUp size={15} strokeWidth={2.4} />}
        </button>
      </div>
    </div>
  );
}
