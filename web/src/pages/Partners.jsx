import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Modal, PageHead, Select, useToast } from '../components.jsx';
import AIAvatar from '../components/AIAvatar.jsx';
import AIAppComposer from '../components/AIAppComposer.jsx';
import ChatMessages from '../components/ChatMessages.jsx';
import { IconMessages, IconPlus, IconSettings, IconSparkles } from '../icons.jsx';

const SOURCE_LABEL = { builtin_expert: '内置', custom: '自定义', imported: '导入' };

function fmtTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function Partners({ initialLearnerId = '', embedded = false, onManageExperts = null }) {
  const toast = useToast();
  const [personas, setPersonas] = useState([]);
  const [learners, setLearners] = useState([]);
  const [models, setModels] = useState(null);
  const [chatSkills, setChatSkills] = useState([]);
  const [learnerId, setLearnerId] = useState(initialLearnerId || '');
  const [personaKey, setPersonaKey] = useState('');
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [directiveOpen, setDirectiveOpen] = useState(false);
  const [directiveSubject, setDirectiveSubject] = useState('');
  const [directiveDraft, setDirectiveDraft] = useState(null);
  const [directiveGoal, setDirectiveGoal] = useState('');
  const [directiveBusy, setDirectiveBusy] = useState(false);
  const msgRef = useRef(null);
  const [scrollSignal, setScrollSignal] = useState(0);

  const loadThreads = useCallback(async () => {
    try {
      const out = await api.partnerThreads(learnerId ? { learnerId } : {});
      setThreads(out.items || []);
    } catch (e) {
      toast(e.message);
    }
  }, [learnerId, toast]);

  const loadPersonas = useCallback(async () => {
    try {
      const out = await api.partnerPersonas(embedded && learnerId ? { learnerId } : {});
      const items = out.items || [];
      setPersonas(items);
      setPersonaKey((current) => (
        items.some((item) => item.key === current) ? current : (items[0]?.key || '')
      ));
    } catch (e) {
      toast(e.message);
    }
  }, [toast, embedded, learnerId]);

  useEffect(() => {
    loadPersonas();
    api.learners().then((rows) => setLearners(rows || [])).catch(() => setLearners([]));
    api.models().then(setModels).catch(() => setModels(null));
    api.agentPlatformDefinitions({ status: 'active' })
      .then((out) => setChatSkills(out?.items || []))
      .catch(() => setChatSkills([]));
  }, [loadPersonas]);

  useEffect(() => { loadThreads(); }, [loadThreads]);

  useEffect(() => {
    if (initialLearnerId) setLearnerId(initialLearnerId);
  }, [initialLearnerId]);

  async function createThread() {
    setBusy(true);
    try {
      const thread = await api.partnerCreateThread({ personaKey, learnerId });
      setActive(thread);
      await loadThreads();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openThread(id) {
    try {
      setActive(await api.partnerThread(id));
    } catch (e) {
      toast(e.message);
    }
  }

  async function updateActiveThreadModel(patch = {}) {
    if (!active?.id) return null;
    try {
      const updated = await api.partnerUpdateThread(active.id, {
        providerId: patch.providerId || '',
        modelId: patch.model || '',
      });
      setActive(updated);
      return updated;
    } catch (e) {
      toast(e.message);
      return null;
    }
  }

  async function send(value, meta = {}) {
    const content = String(value || '').trim();
    if (!content || busy || !active) return false;
    setScrollSignal((value) => value + 1);
    setBusy(true);
    try {
      const out = await api.partnerSend(active.id, content, {
        providerId: active.providerId || '',
        modelId: active.modelId || '',
        skillIds: meta.skillIds || [],
      });
      setActive(out.thread);
      await loadThreads();
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function removeThread() {
    if (!active) return;
    setBusy(true);
    try {
      await api.partnerDeleteThread(active.id);
      setActive(null);
      await loadThreads();
      toast('对话已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  }

  const persona = personas.find((item) => item.key === personaKey)
    || personas.find((item) => item.builtinKey === personaKey);
  const visibleThreads = threads.filter((thread) => thread.personaKey === personaKey);

  function selectPersona(key) {
    setPersonaKey(key);
    setActive(null);
  }

  const activeId = active?.id;

  useEffect(() => {
    if (!visibleThreads.length) {
      if (activeId) setActive(null);
      return;
    }
    if (!activeId || !visibleThreads.some((item) => item.id === activeId)) {
      openThread(visibleThreads[0].id);
    }
    // 选中的专家变化或对话列表刷新时，自动落到第一条对话
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaKey, threads, activeId]);

  const activeLearner = learners.find((item) => item.id === active?.learnerId);
  const subjectOptions = ((activeLearner?.subjects || [])
    .filter((item) => item.on !== false)
    .map((item) => item.label || item.key)
    .filter(Boolean));
  const resolvedSubjectOptions = (subjectOptions.length ? subjectOptions : ['数学'])
    .map((item) => ({ value: item, label: item }));

  function openDirectiveModal() {
    if (!active?.learnerId) { toast('这个专家对话还没有绑定孩子，先选择孩子再新建对话'); return; }
    setDirectiveSubject(resolvedSubjectOptions[0]?.value || '数学');
    setDirectiveDraft(null);
    setDirectiveGoal('');
    setDirectiveOpen(true);
  }

  async function generateDirectiveDraft() {
    if (!active?.learnerId) return;
    setDirectiveBusy(true);
    try {
      const out = await api.agentPlatformDraftDirective({
        learnerId: active.learnerId,
        subject: directiveSubject,
        threadId: active.id,
      });
      setDirectiveDraft(out);
      setDirectiveGoal(out.goal || '');
    } catch (e) {
      toast(e.message);
    } finally {
      setDirectiveBusy(false);
    }
  }

  async function approveDirectiveDraft() {
    if (!directiveDraft || !active?.learnerId) return;
    setDirectiveBusy(true);
    try {
      const created = await api.agentPlatformCreateDirective({
        learnerId: active.learnerId,
        subject: directiveSubject,
        goal: directiveGoal.trim() || directiveDraft.goal,
        focusSkills: directiveDraft.focusSkills,
        strategy: directiveDraft.strategy,
        cadence: directiveDraft.cadence,
        durationDays: directiveDraft.durationDays,
        successCriteria: directiveDraft.successCriteria,
        boundaries: directiveDraft.boundaries,
      });
      await api.agentPlatformApproveDirective(created.id);
      toast('教学方针已交给 AI 老师');
      setDirectiveOpen(false);
      setDirectiveDraft(null);
    } catch (e) {
      toast(e.message);
    } finally {
      setDirectiveBusy(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconMessages}
        title="AI 教育专家"
        desc={embedded
          ? '选择一位教育专家协作；专家授权与 Skill 管理在「管理」里。'
          : '每个专家是独立的 Agent Definition，拥有自己的 Skill；可新建、导入或编辑，再与家长协作生成教学方针。'}
      />

      <div className="child-msg-layout">
        <section className="card child-msg-teacher-pane">
          <div className="child-msg-list-head">
            <div>
              <h3>教育专家</h3>
              <p className="muted">{personas.length} 位可用</p>
            </div>
            {embedded && onManageExperts ? (
              <button type="button" className="btn ghost mini" onClick={onManageExperts}>
                <IconSettings size={13} />管理
              </button>
            ) : null}
          </div>
          <div className="child-msg-list-scroll">
            <div className="collab-teacher-list">
              {personas.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  className={`collab-teacher${personaKey === item.key ? ' on' : ''}`}
                  onClick={() => selectPersona(item.key)}
                >
                  <AIAvatar kind="expert" name={item.name} builtinKey={item.builtinKey}
                    avatar={item.avatar} size="sm" />
                  <span className="collab-teacher-copy">
                    <b>{item.name}</b>
                    <small>{item.description || '教育专家'}</small>
                  </span>
                </button>
              ))}
              {!personas.length ? (
                <div className="collab-teacher-empty">
                  <span>还没有授权教育专家</span>
                  {embedded && onManageExperts ? (
                    <button type="button" className="btn ghost mini" onClick={onManageExperts}>
                      去管理授权
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <section className="card child-msg-thread-pane">
          <div className="child-msg-list-head">
            <div>
              <h3>对话</h3>
              <p className="muted">
                {persona ? `${persona.name} · ${SOURCE_LABEL[persona.source] || persona.source}` : '先选择一位专家'}
                {' · '}{visibleThreads.length} 个
              </p>
            </div>
            <div className="row" style={{ padding: 0, gap: 4, flex: 'none' }}>
              {!embedded ? (
                <Select
                  value={learnerId}
                  onChange={setLearnerId}
                  options={[{ value: '', label: '不绑定孩子' }, ...learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))]}
                  ariaLabel="专家对话绑定的孩子"
                  className="ug-select"
                />
              ) : null}
              <button type="button" className="btn ghost mini" onClick={createThread} disabled={busy || !personaKey}>
                <IconPlus size={13} />新建
              </button>
            </div>
          </div>
          <div className="child-msg-list-scroll">
            {visibleThreads.length ? (
              <div className="msg-list child-msg-list">
                {visibleThreads.map((thread) => (
                  <button
                    type="button"
                    key={thread.id}
                    className={`msg-card${active?.id === thread.id ? ' selected' : ''}`}
                    onClick={() => openThread(thread.id)}
                  >
                    <span className="msg-card-dot" aria-hidden="true" />
                    <span className="msg-card-main">
                      <span className="msg-card-top">
                        <b>{thread.title}</b>
                        <span className="spacer" />
                        <span className="msg-time">{fmtTime(thread.updatedAt)}</span>
                      </span>
                      <span className="msg-card-meta">{thread.lastMessage || '还没有消息'}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="child-msg-empty">
                <span className="empty-icon"><IconMessages size={22} /></span>
                <b>还没有专家对话</b>
                <p className="muted">选择左侧专家，再点「新建」开始讨论。</p>
                <button type="button" className="btn pri mini" onClick={createThread} disabled={busy || !personaKey}>
                  <IconPlus size={14} />新建对话
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="card child-msg-reader">
          {active ? (
            <>
              <div className="child-msg-reader-head">
                <span className="pill pen">{active.title}</span>
                <span className="spacer" />
                <button className="btn ghost mini" onClick={openDirectiveModal}
                  disabled={!active.learnerId}
                  title={active.learnerId ? '把这轮专家建议转成给 AI 老师的教学方针' : '这个对话没有绑定孩子'}>
                  <IconSparkles size={13} />生成教学方针
                </button>
                <button className="btn ghost danger mini" onClick={removeThread} disabled={busy}>删除</button>
              </div>
              <ChatMessages
                key={active.id}
                listRef={msgRef}
                scrollSignal={scrollSignal}
                messages={active.messages}
                busy={busy}
                typingText="专家正在思考…"
                roleLabels={{ user: '家长', assistant: '专家' }}
                empty={(
                  <div className="child-msg-placeholder" style={{ minHeight: 180 }}>
                    <span className="empty-icon"><IconMessages size={22} /></span>
                    <b>先说说你现在最想解决的一个问题</b>
                    <p className="muted">专家会先理解孩子的情况，再给可执行的建议。</p>
                  </div>
                )}
              />
              <AIAppComposer
                app={{ id: active.id, providerId: active.providerId, model: active.modelId }}
                models={models}
                messages={active.messages}
                busy={busy}
                onSend={send}
                onUpdateApp={updateActiveThreadModel}
                conversationKey={`et:expert-thread-draft:${active.id}`}
                placeholder="例如：这周数学怎么安排？"
                busyPlaceholder="专家正在思考，完成后再继续"
                showThinking={false}
                showModelManage={false}
                contextFileLabel="对话附件"
                skills={chatSkills}
                excludeSkillIds={[
                  active.personaKey,
                  ...chatSkills
                    .filter((skill) => active.personaName && skill.name === active.personaName)
                    .map((skill) => skill.id),
                ].filter(Boolean)}
                onManageSkills={onManageExperts}
              />
              <p className="hint"><IconSparkles size={13} /> 专家会读取这个孩子已确认的记忆与薄弱点，但不会把对话展示给孩子。</p>
            </>
          ) : (
            <div className="child-msg-placeholder">
              <span className="empty-icon"><IconMessages size={22} /></span>
              <b>选择或新建一条专家对话</b>
              <p className="muted">专家只给成人建议，不替代老师或专业支持。</p>
            </div>
          )}
        </section>
      </div>

      {directiveOpen ? (
        <Modal title="生成教学方针" wide
          onClose={() => { if (!directiveBusy) setDirectiveOpen(false); }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={directiveBusy}
                onClick={() => setDirectiveOpen(false)}>取消</button>
              {directiveDraft ? (
                <>
                  <button type="button" className="btn ghost mini" disabled={directiveBusy}
                    onClick={() => setDirectiveDraft(null)}>重新选择</button>
                  <button type="button" className="btn pri mini" disabled={directiveBusy}
                    onClick={approveDirectiveDraft}>
                    {directiveBusy ? '提交中…' : '批准并交给老师'}
                  </button>
                </>
              ) : (
                <button type="button" className="btn pri mini" disabled={directiveBusy}
                  onClick={generateDirectiveDraft}>
                  {directiveBusy ? '生成中…' : '生成草案'}
                </button>
              )}
            </div>
          )}>
          {!directiveDraft ? (
            <>
              <p className="hint" style={{ marginTop: 0 }}>
                从当前专家对话生成一份给 AI 老师执行的方针。会读取孩子的已确认记忆，并把专家最后一条建议作为背景。
              </p>
              <label className="f"><span>学科</span>
                <Select value={directiveSubject} onChange={setDirectiveSubject}
                  options={resolvedSubjectOptions} ariaLabel="教学方针学科" />
              </label>
              <p className="hint">生成后可以调整目标，再批准生效。</p>
            </>
          ) : (
            <>
              <div className="row" style={{ paddingTop: 0 }}>
                <span className="pill pen">{directiveDraft.subject}</span>
                <span className="muted">{directiveDraft.origin === 'teacher_review' ? '已读取老师反馈与专家对话，等待家长确认' : '由专家对话生成，等待家长确认'}</span>
              </div>
              {directiveDraft.review ? (
                <div className="card" style={{ margin: 0, boxShadow: 'none' }}>
                  <div className="row"><b style={{ minWidth: 64 }}>老师反馈</b><span className="grow">{directiveDraft.review.threadCount} 个对话 · {directiveDraft.review.messageCount} 条消息 · {directiveDraft.review.runCount} 次执行</span></div>
                  {directiveDraft.review.activeDirective ? (
                    <div className="row"><b style={{ minWidth: 64 }}>上一轮</b><span className="grow">{directiveDraft.review.activeDirective.goal}</span></div>
                  ) : null}
                  {directiveDraft.review.weakSkills?.length ? (
                    <div className="row"><b style={{ minWidth: 64 }}>薄弱点</b><span className="grow">{directiveDraft.review.weakSkills.map((item) => item.skill).join('、')}</span></div>
                  ) : null}
                </div>
              ) : null}
              <label className="f"><span>目标</span>
                <input className="i" value={directiveGoal} maxLength={300}
                  onChange={(e) => setDirectiveGoal(e.target.value)} />
              </label>
              <div className="card" style={{ margin: 0, boxShadow: 'none' }}>
                <div className="row"><b style={{ minWidth: 64 }}>重点</b><span className="grow">{directiveDraft.focusSkills.join('、')}</span></div>
                <div className="row"><b style={{ minWidth: 64 }}>策略</b><span className="grow">{directiveDraft.strategy.join('；')}</span></div>
                <div className="row"><b style={{ minWidth: 64 }}>节奏</b><span className="grow">{directiveDraft.cadence}</span></div>
                <div className="row"><b style={{ minWidth: 64 }}>成功标准</b><span className="grow">{directiveDraft.successCriteria.join('；')}</span></div>
                <div className="row"><b style={{ minWidth: 64 }}>边界</b><span className="grow">{directiveDraft.boundaries.join('；')}</span></div>
              </div>
              <p className="hint">批准后，AI 老师会在下一次对话中加载这份方针；孩子的长期记忆不会被清空。</p>
            </>
          )}
        </Modal>
      ) : null}
    </>
  );
}
