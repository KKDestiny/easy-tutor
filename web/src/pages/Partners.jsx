import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Modal, PageHead, Select, useToast } from '../components.jsx';
import { IconMessages, IconPencil, IconPlus, IconSparkles, IconUpload } from '../icons.jsx';

const SOURCE_LABEL = { builtin_expert: '内置', custom: '自定义', imported: '导入' };

export default function Partners({ initialLearnerId = '' }) {
  const toast = useToast();
  const [personas, setPersonas] = useState([]);
  const [learners, setLearners] = useState([]);
  const [learnerId, setLearnerId] = useState(initialLearnerId || '');
  const [personaKey, setPersonaKey] = useState('');
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [directiveOpen, setDirectiveOpen] = useState(false);
  const [directiveSubject, setDirectiveSubject] = useState('');
  const [directiveDraft, setDirectiveDraft] = useState(null);
  const [directiveGoal, setDirectiveGoal] = useState('');
  const [directiveBusy, setDirectiveBusy] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);
  const [skillMode, setSkillMode] = useState('create');
  const [skillTarget, setSkillTarget] = useState(null);
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillForm, setSkillForm] = useState({ name: '', description: '', systemPrompt: '', content: '' });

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
      const out = await api.partnerPersonas();
      const items = out.items || [];
      setPersonas(items);
      setPersonaKey((current) => (
        items.some((item) => item.key === current) ? current : (items[0]?.key || '')
      ));
    } catch (e) {
      toast(e.message);
    }
  }, [toast]);

  useEffect(() => {
    loadPersonas();
    api.learners().then((rows) => setLearners(rows || [])).catch(() => setLearners([]));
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
      setText('');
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
      setText('');
    } catch (e) {
      toast(e.message);
    }
  }

  async function send() {
    const value = text.trim();
    if (!value || busy || !active) return;
    setBusy(true);
    try {
      const out = await api.partnerSend(active.id, value);
      setActive(out.thread);
      setText('');
      await loadThreads();
    } catch (e) {
      toast(e.message);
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

  function openSkillCreate() {
    setSkillMode('create');
    setSkillTarget(null);
    setSkillForm({ name: '', description: '', systemPrompt: '', content: '' });
    setSkillOpen(true);
  }

  function openSkillImport() {
    setSkillMode('import');
    setSkillTarget(null);
    setSkillForm({ name: '', description: '', systemPrompt: '', content: '' });
    setSkillOpen(true);
  }

  function openSkillEdit() {
    if (!persona) return;
    setSkillMode('edit');
    setSkillTarget(persona);
    setSkillForm({
      name: persona.name,
      description: persona.description || '',
      systemPrompt: persona.systemPrompt || '',
      content: '',
    });
    setSkillOpen(true);
  }

  async function readSkillFile(file) {
    if (!file) return;
    try {
      const content = await file.text();
      setSkillForm((cur) => ({
        ...cur,
        content,
        name: cur.name || file.name.replace(/\.(md|txt|zip)$/i, ''),
      }));
    } catch {
      toast('Skill 文件读取失败');
    }
  }

  async function submitSkill() {
    if (skillMode === 'import') {
      const content = skillForm.content.trim();
      if (!content) { toast('请上传或粘贴 SKILL.md 内容'); return; }
      setSkillBusy(true);
      try {
        const created = await api.partnerImportPersona({
          name: skillForm.name.trim(),
          description: skillForm.description.trim(),
          prompt: content,
        });
        await loadPersonas();
        setPersonaKey(created.key);
        setSkillOpen(false);
        toast(`已导入专家 Skill「${created.name}」`);
      } catch (e) {
        toast(e.message);
      } finally {
        setSkillBusy(false);
      }
      return;
    }
    if (!skillForm.name.trim() || !skillForm.systemPrompt.trim()) {
      toast('请填写专家名称和 Skill 内容');
      return;
    }
    setSkillBusy(true);
    try {
      const body = {
        name: skillForm.name.trim(),
        description: skillForm.description.trim(),
        systemPrompt: skillForm.systemPrompt.trim(),
      };
      const saved = skillMode === 'edit'
        ? await api.partnerUpdatePersona(skillTarget.key, body)
        : await api.partnerCreatePersona(body);
      await loadPersonas();
      setPersonaKey(saved.key);
      setSkillOpen(false);
      toast(skillMode === 'edit' ? '专家 Skill 已更新' : '专家 Agent 已创建');
    } catch (e) {
      toast(e.message);
    } finally {
      setSkillBusy(false);
    }
  }

  return (
    <>
      <PageHead
        icon={IconMessages}
        title="AI 教育专家"
        desc="每个专家是独立的 Agent Definition，拥有自己的 Skill；可新建、导入或编辑，再与家长协作生成教学方针。"
      />
      <div className="card">
        <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          {personas.map((item) => (
            <button
              key={item.key}
              className={`btn ${personaKey === item.key ? 'pri' : 'ghost'} mini`}
              onClick={() => setPersonaKey(item.key)}
            >
              {item.name}
            </button>
          ))}
          <span className="spacer" />
          <button type="button" className="btn ghost mini" onClick={openSkillCreate}>
            <IconPlus size={13} />新建专家
          </button>
          <button type="button" className="btn ghost mini" onClick={openSkillImport}>
            <IconUpload size={13} />导入 Skill
          </button>
          {persona ? (
            <button type="button" className="btn ghost mini" onClick={openSkillEdit}>
              <IconPencil size={13} />编辑 Skill
            </button>
          ) : null}
        </div>
        <p className="muted" style={{ fontSize: '.78rem', marginBottom: 8 }}>
          {persona?.description}
          {persona ? ` · ${SOURCE_LABEL[persona.source] || persona.source} · v${persona.version || 1}` : ''}
        </p>
        <div className="teacher-toolbar">
          <Select
            value={learnerId}
            onChange={setLearnerId}
            options={[{ value: '', label: '不绑定孩子' }, ...learners.map((l) => ({ value: l.id, label: `${l.name} · ${l.grade}` }))]}
            ariaLabel="专家对话绑定的孩子"
            className="ug-select"
          />
          <button className="btn pri mini" onClick={createThread} disabled={busy || !personaKey}>新建对话</button>
        </div>
      </div>

      <div className="lr-columns" style={{ alignItems: 'flex-start' }}>
        <div className="card" style={{ flex: '0 0 300px', minWidth: 260 }}>
          <div className="card-head"><h3>对话</h3><span className="muted">{threads.length} 个</span></div>
          {threads.map((thread) => (
            <button
              type="button"
              key={thread.id}
              className={`side-link${active?.id === thread.id ? ' on' : ''}`}
              onClick={() => openThread(thread.id)}
              style={{ display: 'block', width: '100%', textAlign: 'left' }}
            >
              <b style={{ display: 'block', fontSize: '.8rem' }}>{thread.title}</b>
              <span className="muted" style={{ fontSize: '.68rem' }}>{thread.lastMessage || '还没有消息'}</span>
            </button>
          ))}
          {!threads.length ? <p className="muted">还没有对话。选一个专家，再点「新建对话」。</p> : null}
        </div>

        <div className="card" style={{ flex: 1, minWidth: 320 }}>
          {active ? (
            <>
              <div className="card-head">
                <h3>{active.title}</h3>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn ghost mini" onClick={openDirectiveModal}
                    disabled={!active.learnerId}
                    title={active.learnerId ? '把这轮专家建议转成给 AI 老师的教学方针' : '这个对话没有绑定孩子'}>
                    <IconSparkles size={13} />生成教学方针
                  </button>
                  <button className="btn ghost danger mini" onClick={removeThread} disabled={busy}>删除</button>
                </div>
              </div>
              <div style={{ maxHeight: 420, overflowY: 'auto', padding: '4px 0' }}>
                {active.messages.map((message) => (
                  <div key={message.id} style={{ marginBottom: 10, textAlign: message.role === 'user' ? 'right' : 'left' }}>
                    <span className={`pill ${message.role === 'user' ? '' : 'pen'}`}>{message.role === 'user' ? '我' : '专家'}</span>
                    <div
                      style={{
                        display: 'inline-block', maxWidth: '86%', marginTop: 4, padding: '8px 10px',
                        borderRadius: 10, background: message.role === 'user' ? 'var(--pen-tint)' : 'var(--card-2)', color: 'var(--ink)', border: '1px solid var(--rule)',
                        whiteSpace: 'pre-wrap', lineHeight: 1.7, fontSize: '.84rem', textAlign: 'left', wordBreak: 'break-word',
                      }}
                    >
                      {message.content}
                    </div>
                  </div>
                ))}
                {!active.messages.length ? <p className="muted">先说说你现在最想解决的一个问题。</p> : null}
              </div>
              <div className="row" style={{ marginTop: 10 }}>
                <input
                  className="i"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="例如：这周数学怎么安排？"
                  style={{ flex: 1 }}
                  onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
                />
                <button className="btn pri mini" onClick={send} disabled={busy || !text.trim()}>{busy ? '思考中…' : '发送'}</button>
              </div>
              <p className="hint"><IconSparkles size={13} /> 专家会读取这个孩子已确认的记忆与薄弱点，但不会把对话展示给孩子。</p>
            </>
          ) : <p className="muted">选择左侧对话，或新建一个。专家只给成人建议，不替代老师或专业支持。</p>}
        </div>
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
      {skillOpen ? (
        <Modal
          title={skillMode === 'import' ? '导入专家 Skill' : (skillMode === 'edit' ? '编辑专家 Skill' : '新建专家 Agent')}
          onClose={() => { if (!skillBusy) setSkillOpen(false); }}
          wide
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini" disabled={skillBusy}
                onClick={() => setSkillOpen(false)}>取消</button>
              <button type="button" className="btn pri mini" disabled={skillBusy} onClick={submitSkill}>
                {skillBusy ? '保存中…' : (skillMode === 'edit' ? '保存 Skill' : (skillMode === 'import' ? '导入' : '创建 Agent'))}
              </button>
            </div>
          )}
        >
          {skillMode === 'import' ? (
            <>
              <p className="hint" style={{ marginTop: 0 }}>
                支持上传 SKILL.md、Markdown 或文本文件，也可以直接粘贴内容。导入后会成为独立专家 Agent，可继续编辑。
              </p>
              <label className="f"><span>Skill 文件</span>
                <input className="i" type="file" accept=".md,.txt,text/markdown,text/plain"
                  onChange={(e) => readSkillFile(e.target.files?.[0])} />
              </label>
              <label className="f"><span>或粘贴 SKILL.md 内容</span>
                <textarea className="i" rows={14} value={skillForm.content}
                  onChange={(e) => setSkillForm((cur) => ({ ...cur, content: e.target.value }))}
                  placeholder={'---\nname: 学习规划师\ndescription: ...\n---\n\n# 学习规划师\n\n你的任务...'} />
              </label>
              <label className="f"><span>名称（选填，默认从 Skill 读取）</span>
                <input className="i" value={skillForm.name} maxLength={80}
                  onChange={(e) => setSkillForm((cur) => ({ ...cur, name: e.target.value }))} />
              </label>
              <label className="f"><span>简介（选填）</span>
                <input className="i" value={skillForm.description} maxLength={300}
                  onChange={(e) => setSkillForm((cur) => ({ ...cur, description: e.target.value }))} />
              </label>
            </>
          ) : (
            <>
              <label className="f"><span>专家名称</span>
                <input className="i" value={skillForm.name} maxLength={80}
                  onChange={(e) => setSkillForm((cur) => ({ ...cur, name: e.target.value }))}
                  placeholder="例如：学习规划师" />
              </label>
              <label className="f"><span>一句话简介</span>
                <input className="i" value={skillForm.description} maxLength={300}
                  onChange={(e) => setSkillForm((cur) => ({ ...cur, description: e.target.value }))}
                  placeholder="这个专家帮家长解决什么问题" />
              </label>
              <label className="f"><span>Skill 内容（系统提示词）</span>
                <textarea className="i" rows={16} value={skillForm.systemPrompt}
                  onChange={(e) => setSkillForm((cur) => ({ ...cur, systemPrompt: e.target.value }))}
                  placeholder="写明角色、服务对象、任务边界、输出格式和不能做的事。" />
              </label>
              {skillMode === 'edit' && skillTarget ? (
                <p className="hint">
                  当前来源：{SOURCE_LABEL[skillTarget.source] || skillTarget.source} · v{skillTarget.version || 1}。
                  保存后会生成新版本，已有对话保留原记录。
                </p>
              ) : null}
            </>
          )}
        </Modal>
      ) : null}
    </>
  );
}
