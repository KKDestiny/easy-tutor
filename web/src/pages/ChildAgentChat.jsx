import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, Loading, useToast } from '../components.jsx';
import AIAvatar from '../components/AIAvatar.jsx';
import AIAppComposer from '../components/AIAppComposer.jsx';
import ChatMessages from '../components/ChatMessages.jsx';
import { stageLabel } from '../aiStages.js';
import { IconPlus, IconRefresh, IconSettings, IconSparkles, IconTeacher, IconTrash } from '../icons.jsx';

function fmtTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  return date.toDateString() === now.toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function ChildAgentChat({ learner, onManageTeachers = null, chatRequest = null, onChatHandled = null }) {
  const toast = useToast();
  const [teachers, setTeachers] = useState([]);
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [teacherLoading, setTeacherLoading] = useState(true);
  const [threads, setThreads] = useState([]);
  const [activeId, setActiveId] = useState('');
  const [thread, setThread] = useState(null);
  const [models, setModels] = useState(null);
  const [chatSkills, setChatSkills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  const [scrollSignal, setScrollSignal] = useState(0);
  const [threadMenu, setThreadMenu] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const scrollRef = useRef(null);
  const layoutRef = useRef(null);
  const chatHandledRef = useRef(0);
  const chatStartPendingRef = useRef(false);

  /* 三栏高度按「布局顶部到视口底部」实时算：页面有 Hero/提示条时也不会只剩一小截；
     滚动、窗口尺寸变化都重算，底部留 24px，不贴边。 */
  useEffect(() => {
    const el = layoutRef.current;
    if (!el) return undefined;
    const measure = () => {
      if (window.innerWidth <= 900) { el.style.height = ''; return; }
      const top = el.getBoundingClientRect().top;
      const height = Math.max(320, Math.min(window.innerHeight - 24, window.innerHeight - top - 24));
      el.style.height = `${Math.round(height)}px`;
    };
    measure();
    const raf = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, []);

  const loadThreads = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.agentPlatformThreads({ learnerId: learner.id });
      setThreads(out?.items || []);
    } catch (e) {
      toast(e.message);
      setThreads([]);
    } finally {
      setLoading(false);
    }
  }, [learner.id, toast]);

  useEffect(() => { loadThreads(); }, [loadThreads]);

  useEffect(() => {
    let alive = true;
    api.models().then((out) => { if (alive) setModels(out); }).catch(() => { if (alive) setModels(null); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    setTeacherLoading(true);
    Promise.all([
      api.learnerAiTeachers(learner.id),
      api.agentPlatformDefinitions({ status: 'active' }),
    ]).then(([assignment, definitions]) => {
      if (!alive) return;
      const chatSkillItems = definitions?.items || [];
      setChatSkills(chatSkillItems);
      const defBySource = new Map(chatSkillItems.map((item) => [item.sourceTeacherId, item]));
      const list = [];
      for (const group of assignment?.subjects || []) {
        for (const teacher of group.teachers || []) {
          if (list.some((item) => item.id === teacher.id)) continue;
          list.push({
            ...teacher,
            subject: teacher.subject || group.subject,
            definitionId: defBySource.get(teacher.id)?.id || '',
          });
        }
      }
      setTeachers(list);
      setSelectedTeacherId((current) => (
        list.some((item) => item.id === current) ? current : (list[0]?.id || '')
      ));
    }).catch((e) => {
      if (alive) toast(e.message);
    }).finally(() => {
      if (alive) setTeacherLoading(false);
    });
    return () => { alive = false; };
  }, [learner.id, toast]);

  const selectedTeacher = teachers.find((item) => item.id === selectedTeacherId) || null;
  const visibleThreads = threads.filter((item) => {
    if (!selectedTeacher) return false;
    if (item.definitionId && selectedTeacher.definitionId) {
      return item.definitionId === selectedTeacher.definitionId;
    }
    return item.subject === selectedTeacher.subject;
  });

  useEffect(() => {
    if (!activeId) return;
    if (!visibleThreads.some((item) => item.id === activeId)) {
      setActiveId('');
      setThread(null);
    }
  }, [visibleThreads, activeId]);

  function selectTeacher(id) {
    setSelectedTeacherId(id);
    setActiveId('');
    setThread(null);
  }

  const openThread = useCallback(async (id) => {
    if (!id) { setActiveId(''); setThread(null); return; }
    setActiveId(id);
    setThreadLoading(true);
    try {
      setThread(await api.agentPlatformThread(id));
    } catch (e) {
      toast(e.message);
      setThread(null);
    } finally {
      setThreadLoading(false);
    }
  }, [toast]);

  // 从老师档案点「与老师对话」：选中该老师、新建对话，并把焦点放到输入框。
  useEffect(() => {
    if (!chatRequest?.teacherId) return;
    if (chatHandledRef.current === chatRequest.nonce) return;
    if (teacherLoading) return;
    chatHandledRef.current = chatRequest.nonce;
    const target = teachers.find((item) => item.id === chatRequest.teacherId)
      || teachers.find((item) => item.name === chatRequest.teacherName && item.subject === chatRequest.subject);
    onChatHandled?.();
    if (!target) {
      toast('这位老师当前不可用，请先在「管理授权」中启用');
      return;
    }
    chatStartPendingRef.current = true;
    selectTeacher(target.id);
    (async () => {
      const created = await createThreadFor(target);
      chatStartPendingRef.current = false;
      if (created) setFocusSignal((value) => value + 1);
    })();
  }, [chatRequest, teacherLoading, teachers]);

  useEffect(() => {
    if (chatStartPendingRef.current) return;
    if (threadLoading) return;
    if (activeId) return;
    if (visibleThreads[0]) openThread(visibleThreads[0].id);
    else setThread(null);
  }, [visibleThreads, activeId, threadLoading, openThread]);

  async function createThreadFor(target) {
    if (!target) { toast('请先选择一个 AI 老师'); return null; }
    setBusy(true);
    try {
      const created = await api.agentPlatformCreateThread({
        learnerId: learner.id,
        subject: target.subject,
        definitionId: target.definitionId,
        title: '老师协作',
      });
      setThread(created);
      setActiveId(created.id);
      await loadThreads();
      toast('已开启新的老师协作');
      return created;
    } catch (e) {
      toast(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  function createThread() { return createThreadFor(selectedTeacher); }

  async function updateThreadModel(patch = {}) {
    if (!thread?.id) return null;
    try {
      const updated = await api.agentPlatformUpdateThread(thread.id, {
        providerId: patch.providerId || '',
        modelId: patch.model || '',
      });
      setThread(updated);
      return updated;
    } catch (e) {
      toast(e.message);
      return null;
    }
  }

  async function send(value, meta = {}) {
    const content = String(value || '').trim();
    if (!content || !thread || busy) return false;
    setScrollSignal((value) => value + 1);
    setBusy(true);
    setStreamText('');
    try {
      let streamed = '';
      const out = await api.agentPlatformSendStream(thread.id, content, {
        providerId: thread.providerId || '',
        modelId: thread.modelId || '',
        skillIds: meta.skillIds || [],
      }, {
        delta: (data) => {
          if (data?.reset) { streamed = ''; setStreamText(''); return; }
          if (data?.text) {
            streamed += data.text;
            setStreamText(streamed);
          }
        },
      });
      setThread(out.thread);
      await loadThreads();
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    } finally {
      setStreamText('');
      setBusy(false);
    }
  }

  async function extractMemory(id = thread?.id) {
    if (!id || memoryBusy) return;
    setMemoryBusy(true);
    try {
      const out = await api.agentPlatformMemoryCandidates(id);
      if (out?.created) {
        toast(`已生成 ${out.created} 条记忆候选，请到「学习画像」确认`);
      } else if (out?.reason === 'no_focus_signal') {
        toast('这次对话还没有可整理的教学重点');
      } else {
        toast('没有新的记忆候选，已有标签不会重复生成');
      }
    } catch (e) {
      toast(e.message);
    } finally {
      setMemoryBusy(false);
    }
  }

  async function summarize(id = thread?.id) {
    if (!id || summarizing) return;
    setSummarizing(true);
    try {
      await api.agentPlatformSummarize(id);
      if (thread?.id === id) setThread(await api.agentPlatformThread(id));
      toast('当前对话已压缩为摘要');
    } catch (e) {
      toast(e.message);
    } finally {
      setSummarizing(false);
    }
  }

  function openThreadMenu(event, item) {
    event.preventDefault();
    event.stopPropagation();
    const pad = 8;
    const menuWidth = 152;
    const menuHeight = 132;
    setThreadMenu({
      id: item.id,
      title: item.title,
      x: Math.min(event.clientX, window.innerWidth - menuWidth - pad),
      y: Math.min(event.clientY, window.innerHeight - menuHeight - pad),
    });
  }

  async function removeThread(item) {
    if (deleteBusy) return;
    setDeleteBusy(true);
    try {
      await api.agentPlatformDeleteThread(item.id);
      setDeleteTarget(null);
      setThreadMenu(null);
      if (thread?.id === item.id) { setThread(null); setActiveId(''); }
      await loadThreads();
      toast('对话已删除');
    } catch (e) {
      toast(e.message);
    } finally {
      setDeleteBusy(false);
    }
  }

  // 右键菜单：点页面任意处或按 Esc 关闭。
  useEffect(() => {
    if (!threadMenu) return undefined;
    const close = () => setThreadMenu(null);
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [threadMenu]);

  return (
    <>
      <div className="child-msg-context">
        <b>家长协作视角</b>
        <span>你在这里和 AI 老师讨论怎么教、检查老师是否执行教学方针；孩子在孩子端有自己的学习对话，不共用这里的消息。</span>
      </div>
      <div className="child-msg-layout" ref={layoutRef}>
        <section className="card child-msg-teacher-pane">
          <div className="child-msg-list-head">
            <div>
              <h3>AI 老师</h3>
              <p className="muted">{teachers.length} 位可用</p>
            </div>
            {onManageTeachers ? (
              <button type="button" className="btn ghost mini" onClick={onManageTeachers}>
                <IconSettings size={13} />管理授权
              </button>
            ) : null}
          </div>
          <div className="child-msg-list-scroll">
            <div className="collab-teacher-list">
              {teachers.map((teacher) => (
                <button type="button" key={teacher.id}
                  className={`collab-teacher${teacher.id === selectedTeacherId ? ' on' : ''}`}
                  onClick={() => selectTeacher(teacher.id)}>
                  <AIAvatar name={teacher.name} subject={teacher.subject} stage={teacher.stage}
                    avatar={teacher.avatar} size="sm" />
                  <span className="collab-teacher-copy">
                    <b>{teacher.name}</b>
                    <small>{teacher.subject} · {stageLabel(teacher.stage)}</small>
                  </span>
                </button>
              ))}
              {teacherLoading && !teachers.length ? <Loading text="正在读取 AI 老师…" /> : null}
              {!teacherLoading && !teachers.length ? (
                <div className="collab-teacher-empty">
                  <span>还没有授权 AI 老师</span>
                  {onManageTeachers ? (
                    <button type="button" className="btn ghost mini" onClick={onManageTeachers}>去管理授权</button>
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
                {selectedTeacher ? `${selectedTeacher.name} · ${selectedTeacher.subject}` : '先选择一位 AI 老师'}
                {' · '}{visibleThreads.length} 个
              </p>
            </div>
            <div className="row" style={{ padding: 0, gap: 4, flex: 'none' }}>
              <button type="button" className="btn ghost mini" onClick={createThread}
                disabled={busy || !selectedTeacher}>
                <IconPlus size={13} />新建
              </button>
              <button type="button" className="iconbtn" title="刷新" aria-label="刷新对话"
                onClick={loadThreads} disabled={loading}>
                <IconRefresh size={15} />
              </button>
            </div>
          </div>
          <div className="child-msg-list-scroll">
            {loading && !threads.length ? <Loading text="正在读取老师对话…" /> : null}
            {!loading && selectedTeacher && !visibleThreads.length ? (
              <div className="child-msg-empty">
                <span className="empty-icon"><IconTeacher size={22} /></span>
                <b>还没有老师协作对话</b>
                <p className="muted">这是家长和 AI 老师的协作台：讨论怎么教、检查老师是否执行教学方针。孩子端的学习对话不在这里。</p>
                <button type="button" className="btn pri mini" onClick={createThread} disabled={busy}>
                  <IconPlus size={14} />新建协作对话
                </button>
              </div>
            ) : null}
            {visibleThreads.length ? (
              <div className="msg-list child-msg-list">
                {visibleThreads.map((item) => {
                  // 左侧已按老师分组，标题里再带老师名是重复信息；旧数据兼容去掉名字前缀。
                  const titleParts = item.title.split(' · ').filter((part) => part && part !== selectedTeacher?.name);
                  const displayTitle = titleParts.join(' · ') || '老师协作';
                  return (
                    <button type="button" key={item.id}
                      className={`msg-card${item.id === activeId ? ' selected' : ''}`}
                      onClick={() => openThread(item.id)}
                      onContextMenu={(event) => openThreadMenu(event, item)}
                      title={`${displayTitle}（右键：删除 / 压缩上下文 / 整理记忆）`}>
                      <span className="msg-card-dot" aria-hidden="true" />
                      <span className="msg-card-main">
                        <span className="msg-card-top">
                          <span className="pill">{item.subject}</span>
                          <b>{displayTitle}</b>
                        </span>
                        <span className="msg-card-meta">
                          <span>{fmtTime(item.lastMessageAt || item.updatedAt)}</span>
                          {item.definitionVersion ? (
                            <>
                              <span>·</span>
                              <span>定义 v{item.definitionVersion}</span>
                            </>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </section>

      <section className="card child-msg-reader">
        {threadLoading && !thread ? <div className="child-msg-placeholder"><Loading text="正在打开对话…" /></div> : null}
        {!threadLoading && !thread ? (
          <div className="child-msg-placeholder">
            <span className="empty-icon"><IconTeacher size={22} /></span>
            <b>选择或新建一条老师对话</b>
            <p className="muted">老师会先确认卡点，再给一个小步骤；不会直接给作业答案。</p>
          </div>
        ) : null}
        {thread ? (
          <>
            <div className="child-msg-reader-head">
              <span className="pill pen">{thread.definition?.name || 'AI 老师'}</span>
              <span className="pill">{thread.subject}</span>
              <span className={`pill ${thread.status === 'open' ? 'ok' : ''}`}>{thread.status === 'open' ? '进行中' : thread.status}</span>
              <span className="spacer" />
              <button type="button" className="btn ghost mini" onClick={() => summarize()}
                disabled={summarizing || !thread.messages.length}>
                <IconSparkles size={13} />{summarizing ? '压缩中…' : '压缩上下文'}
              </button>
              <button type="button" className="btn ghost mini" onClick={() => extractMemory()}
                disabled={memoryBusy || !thread.messages.length}>
                <IconSparkles size={13} />{memoryBusy ? '整理中…' : '整理记忆'}
              </button>
            </div>
            {thread.directive ? (
              <div className="row" style={{ alignItems: 'flex-start', padding: '8px 0 0' }}>
                <span className="pill warn">教学方针</span>
                <span className="grow" style={{ fontSize: '.76rem', lineHeight: 1.6 }}>
                  {thread.directive.goal}
                  {thread.directive.focusSkills?.length ? ` · 重点：${thread.directive.focusSkills.join('、')}` : ''}
                </span>
              </div>
            ) : null}
            <p className="hint" style={{ margin: '6px 0 0' }}>
              这个对话会保存；下次打开可以继续。新对话不会清空孩子的长期记忆。
            </p>
            <ChatMessages
              key={thread.id}
              listRef={scrollRef}
              scrollSignal={scrollSignal}
              messages={thread.messages}
              busy={busy}
              streamingText={streamText}
              typingText="老师正在整理思路…"
              roleLabels={{ user: '家长', assistant: '老师' }}
              empty={(
                <div className="child-msg-placeholder" style={{ minHeight: 180 }}>
                  <span className="empty-icon"><IconTeacher size={22} /></span>
                  <b>先说说你卡在哪里</b>
                  <p className="muted">老师会先听你的思路，再决定给什么提示。</p>
                </div>
              )}
              renderExtra={(message) => (
                message.citations?.length ? (
                  <div className="ai-msg-cites">
                    {message.citations.slice(0, 3).map((cite, index) => (
                      <span key={`${message.id}-${index}`}>
                        {cite.page || cite.ref || cite.sourceTitle || '引用'}
                      </span>
                    ))}
                  </div>
                ) : null
              )}
            />
            <AIAppComposer
              app={{ id: thread.id, providerId: thread.providerId, model: thread.modelId }}
              models={models}
              messages={thread.messages}
              busy={busy}
              onSend={send}
              onUpdateApp={updateThreadModel}
              focusSignal={focusSignal}
              conversationKey={`et:agent-thread-draft:${thread.id}`}
              placeholder={`问${thread.definition?.name || '老师'}：你卡在哪一步？`}
              busyPlaceholder="老师正在思考，完成后再继续"
              showThinking={false}
              showModelManage={false}
              contextFileLabel="对话附件"
              skills={chatSkills}
              excludeSkillIds={thread.definition?.id ? [thread.definition.id] : []}
              onManageSkills={onManageTeachers}
            />
          </>
        ) : null}
      </section>
      </div>
      {threadMenu ? (
        <div className="thread-ctx-menu" style={{ left: threadMenu.x, top: threadMenu.y }} role="menu">
          <button type="button" role="menuitem" onClick={() => { const id = threadMenu.id; setThreadMenu(null); summarize(id); }} disabled={summarizing}>
            <IconSparkles size={13} />{summarizing ? '压缩中…' : '压缩上下文'}
          </button>
          <button type="button" role="menuitem" onClick={() => { const id = threadMenu.id; setThreadMenu(null); extractMemory(id); }} disabled={memoryBusy}>
            <IconSparkles size={13} />{memoryBusy ? '整理中…' : '整理记忆'}
          </button>
          <button type="button" role="menuitem" className="danger" onClick={() => { setDeleteTarget(threadMenu); setThreadMenu(null); }}>
            <IconTrash size={13} />删除对话
          </button>
        </div>
      ) : null}
      {deleteTarget ? (
        <ConfirmDialog
          title="删除这段对话？"
          message={`「${deleteTarget.title || '老师协作'}」的聊天记录、压缩摘要都会一并删除，删除后无法恢复。`}
          confirmText="删除" danger busy={deleteBusy}
          onCancel={() => { if (!deleteBusy) setDeleteTarget(null); }}
          onConfirm={() => removeThread(deleteTarget)}
        />
      ) : null}
    </>
  );
}
