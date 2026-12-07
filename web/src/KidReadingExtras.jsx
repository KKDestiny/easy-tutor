import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LearnerAvatar, Modal } from './components.jsx';
import {
  IconBookMarked, IconClose, IconPencil, IconTrash, IconUsers,
} from './icons.jsx';

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function snippet(value, max = 90) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function noteAuthor(note, coRead) {
  if (note.authorKind === 'learner' || !note.authorKind) {
    const learner = coRead?.learner;
    return {
      name: learner?.name || note.authorName || '孩子',
      avatar: learner?.avatar || note.authorAvatar || '',
      initial: learner?.initial || Array.from(note.authorName || '孩子')[0],
      role: '孩子',
    };
  }
  const profile = (coRead?.profiles || []).find((item) => item.id === note.parentProfileId);
  return {
    name: profile?.name || note.authorName || '家长',
    avatar: profile?.avatar || note.authorAvatar || '',
    initial: Array.from(profile?.name || note.authorName || '家长')[0],
    role: '家长',
  };
}

/** 书签 / 划线笔记列表。两者是不同东西：书签存位置，笔记存原文和文字。 */
export function KidReadingLibrary({
  open,
  inline = false,
  tab = 'bookmarks',
  onTabChange,
  onClose,
  bookmarks = [],
  annotations = [],
  onAddBookmark,
  onJumpBookmark,
  onDeleteBookmark,
  onJumpAnnotation,
  onEditAnnotation,
  onDeleteAnnotation,
  busy = false,
  coRead = null,
  coReadNotes = [],
  onAddCoReadNote,
  onJumpCoRead,
  onEditCoRead,
  onDeleteCoReadNote,
  onRefreshCoRead,
}) {
  const [coReadTab, setCoReadTab] = useState('notes');
  if (!open) return null;
  const coReadParents = coRead?.parents || [];
  const coReadLearners = coRead?.learners?.length
    ? coRead.learners
    : (coRead?.learner ? [coRead.learner] : []);
  const coReadRoom = coRead?.room;
  const coReadTime = !coReadRoom ? ''
    : coReadRoom.dateStatus === 'active'
      ? (coReadRoom.daysLeft == null
        ? '本次共读进行中。'
        : (coReadRoom.daysLeft === 0 ? '今天是共读最后一天。' : `本次共读还剩 ${coReadRoom.daysLeft} 天。`))
      : (coReadRoom.dateStatus === 'upcoming'
        ? `共读将在 ${coReadRoom.daysUntilStart || 0} 天后开始。`
        : '本次共读已结束。');
  const content = tab === 'bookmarks' ? (
        <div className="kid-reading-list">
          <button type="button" className="btn pri mini kid-reading-add" disabled={busy}
            onClick={onAddBookmark}>
            <IconBookMarked size={14} />{busy ? '保存中…' : '添加当前位置书签'}
          </button>
          {bookmarks.length ? bookmarks.map((item) => (
            <div className="kid-reading-row" key={item.id}>
              <button type="button" className="kid-reading-row-main" onClick={() => onJumpBookmark?.(item)}>
                <span className="kid-reading-row-title">{item.chapterTitle || `第 ${item.chapterIndex + 1} 章`}</span>
                <span className="kid-reading-row-meta">
                  第 {item.chapterIndex + 1} 章 · {item.pageIndex > 0
                    ? `第 ${item.pageIndex + 1} 页`
                    : `${Math.round((Number(item.scrollRatio) || 0) * 100)}%`}
                  {item.createdAt ? ` · ${when(item.createdAt)}` : ''}
                </span>
                {item.excerpt ? <span className="kid-reading-row-quote">{snippet(item.excerpt)}</span> : null}
              </button>
              <button type="button" className="kid-reading-row-del" aria-label="删除书签"
                onClick={() => onDeleteBookmark?.(item)}>
                <IconTrash size={15} />
              </button>
            </div>
          )) : (
            <p className="kid-reading-empty">还没有书签。读到哪里想记住，点上面的按钮存一下。</p>
          )}
        </div>
      ) : tab === 'coread' ? (
        <div className="kid-reading-list">
          <div className="kid-coread-subtabs" role="tablist" aria-label="共读信息">
            <button type="button" role="tab" aria-selected={coReadTab === 'notes'}
              className={coReadTab === 'notes' ? 'on' : ''}
              onClick={() => setCoReadTab('notes')}>
              共读笔记 <em>{coReadNotes.length}</em>
            </button>
            <button type="button" role="tab" aria-selected={coReadTab === 'members'}
              className={coReadTab === 'members' ? 'on' : ''}
              onClick={() => setCoReadTab('members')}>
              家庭成员 <em>{coReadParents.length + coReadLearners.length}</em>
            </button>
          </div>
          {coReadTab === 'notes' ? (
            <>
          <div className="kid-coread-toolbar">
            <button type="button" className="btn pri mini kid-reading-add" disabled={busy}
              onClick={onAddCoReadNote}>
              <IconUsers size={14} />写一条共读笔记
            </button>
            <button type="button" className="btn ghost mini" onClick={onRefreshCoRead} disabled={busy}>
              刷新
            </button>
          </div>
          <p className="kid-coread-hint">
            {coReadTime}
            {' '}
            {coReadRoom?.status === 'archived'
              ? '这次共读已经结束，已进入历史共读；笔记仍可查看、修改和继续补充。'
              : '共读笔记会同时出现在家长和孩子的阅读记录里；选中正文点「共读」也可以写。'}
          </p>
          {coReadNotes.length ? coReadNotes.map((item) => {
            const author = noteAuthor(item, coRead);
            const own = item.authorKind === 'learner';
            return (
              <div className="kid-reading-row note kid-coread-note" key={item.id}>
                <button type="button" className="kid-reading-row-main" onClick={() => onJumpCoRead?.(item)}>
                  <span className="kid-coread-author">
                    <LearnerAvatar learner={author} className="xs" />
                    <b>{author.name}</b>
                    <em>{author.role}</em>
                    <span>{item.chapterTitle || `第 ${item.chapterIndex + 1} 章`}</span>
                  </span>
                  {item.quote ? (
                    <span className="kid-reading-row-quote">
                      <em>原文</em>“{item.quote}”
                    </span>
                  ) : null}
                  {item.note ? <span className="kid-reading-row-note">笔记：{snippet(item.note, 120)}</span> : null}
                  {item.thought ? <span className="kid-reading-row-thought">心得：{snippet(item.thought, 120)}</span> : null}
                  <span className="kid-reading-row-meta">{when(item.updatedAt || item.createdAt)}</span>
                </button>
                {own ? (
                  <div className="kid-reading-row-tools">
                    <button type="button" aria-label="编辑共读笔记" onClick={() => onEditCoRead?.(item)}>
                      <IconPencil size={15} />
                    </button>
                    <button type="button" aria-label="删除共读笔记" onClick={() => onDeleteCoReadNote?.(item)}>
                      <IconTrash size={15} />
                    </button>
                  </div>
                ) : null}
              </div>
            );
          }) : (
            <p className="kid-reading-empty">还没有共读笔记。和家长一起读到有意思的地方，写一条吧。</p>
          )}
            </>
          ) : (
            <div className="cr-member-panel kid-coread-member-panel">
              <section>
                <h4>家长 · {coReadParents.length} 位</h4>
                {coReadParents.length ? coReadParents.map((profile) => (
                  <div className="cr-member-row" key={profile.id}>
                    <LearnerAvatar
                      learner={{ name: profile.name, avatar: profile.avatar || '', initial: Array.from(profile.name || '家')[0] }}
                      className="sm"
                    />
                    <div className="cr-member-row-copy">
                      <b>{profile.name}</b>
                      <small>家长 · 参与共读</small>
                    </div>
                  </div>
                )) : <p className="kid-reading-empty">还没有选择家长。</p>}
              </section>
              <section>
                <h4>孩子 · {coReadLearners.length} 位</h4>
                {coReadLearners.length ? coReadLearners.map((learner) => {
                  const percent = learner.progress?.percent || 0;
                  return (
                    <div className="cr-member-row" key={learner.id}>
                      <LearnerAvatar learner={learner} className="sm" />
                      <div className="cr-member-row-copy">
                        <b>{learner.name}</b>
                        <small>孩子 · 阅读进度 {percent}%</small>
                      </div>
                      <span className="cr-member-bar" aria-hidden="true">
                        <i style={{ width: `${percent}%` }} />
                      </span>
                    </div>
                  );
                }) : <p className="kid-reading-empty">还没有选择孩子。</p>}
              </section>
            </div>
          )}
        </div>
      ) : (
        <div className="kid-reading-list">
          {annotations.length ? annotations.map((item) => (
            <div className="kid-reading-row note" key={item.id}>
              <button type="button" className="kid-reading-row-main" onClick={() => onJumpAnnotation?.(item)}>
                <span className="kid-reading-row-title">{item.chapterTitle || `第 ${item.chapterIndex + 1} 章`}</span>
                <span className="kid-reading-row-quote">
                  <em>原文</em>“{item.quote}”
                </span>
                {item.note ? <span className="kid-reading-row-note">笔记：{snippet(item.note, 120)}</span> : null}
                {item.thought ? <span className="kid-reading-row-thought">心得：{snippet(item.thought, 120)}</span> : null}
                <span className="kid-reading-row-meta">{when(item.updatedAt || item.createdAt)}</span>
              </button>
              <div className="kid-reading-row-tools">
                <button type="button" aria-label="编辑笔记" onClick={() => onEditAnnotation?.(item)}>
                  <IconPencil size={15} />
                </button>
                <button type="button" aria-label="删除笔记" onClick={() => onDeleteAnnotation?.(item)}>
                  <IconTrash size={15} />
                </button>
              </div>
            </div>
          )) : (
            <p className="kid-reading-empty">还没有划线笔记。选中正文里的句子，就能划线并写笔记、记心得。</p>
          )}
        </div>
      );

  if (inline) return <div className="kid-reading-inline">{content}</div>;

  return (
    <Modal
      title="阅读记录"
      onClose={onClose}
      sheetClassName="kid-reading-library-sheet"
      sheetStyle={{ height: 'min(680px, 88dvh)' }}
      bodyClassName="kid-reading-library-body"
      footer={(
        <div className="kid-reading-tabs">
          <button type="button" className={tab === 'bookmarks' ? 'on' : ''}
            onClick={() => onTabChange?.('bookmarks')}>
            <IconBookMarked size={15} />书签 {bookmarks.length}
          </button>
          <button type="button" className={tab === 'notes' ? 'on' : ''}
            onClick={() => onTabChange?.('notes')}>
            <IconPencil size={15} />划线笔记 {annotations.length}
          </button>
          {coRead?.room ? (
            <button type="button" className={tab === 'coread' ? 'on' : ''}
              onClick={() => onTabChange?.('coread')}>
              <IconUsers size={15} />{coRead?.room?.status === 'archived' ? '历史共读' : '共读'} {coReadNotes.length}
            </button>
          ) : null}
        </div>
      )}
    >
      {content}
    </Modal>
  );
}

/** 选中文字后的操作条。 */
export function SelectionToolbar({
  selection, onHighlight, onNote, onShare, onCancel,
  highlightLabel = '划线', noteLabel = '写笔记',
}) {
  const barRef = useRef(null);
  const [position, setPosition] = useState(null);

  useLayoutEffect(() => {
    if (!selection) { setPosition(null); return undefined; }
    const update = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const bar = barRef.current;
      const width = bar?.offsetWidth || 360;
      const height = bar?.offsetHeight || 46;
      const gap = 10;
      const margin = 10;
      let top = rect.top - height - gap;
      if (top < margin) top = rect.bottom + gap;
      let left = rect.left + rect.width / 2 - width / 2;
      left = Math.max(margin, Math.min(window.innerWidth - width - margin, left));
      top = Math.max(margin, Math.min(window.innerHeight - height - margin, top));
      setPosition({ top, left });
    };
    update();
    const raf = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [selection]);

  if (!selection) return null;
  return (
    <div ref={barRef} className={`kid-selection-bar${position ? ' floating' : ''}`}
      style={position ? { top: position.top, left: position.left, bottom: 'auto', transform: 'none' } : undefined}
      role="toolbar" aria-label="选中文字操作"
      onMouseDown={(event) => event.preventDefault()}>
      <span className="kid-selection-quote">“{snippet(selection.quote, 60)}”</span>
      <button type="button" className="kid-selection-btn highlight" onClick={onHighlight}>
        {highlightLabel}
      </button>
      <button type="button" className="kid-selection-btn" onClick={onNote}>
        <IconPencil size={14} />{noteLabel}
      </button>
      {onShare ? (
        <button type="button" className="kid-selection-btn coread" onClick={onShare}>
          <IconUsers size={14} />共读
        </button>
      ) : null}
      <button type="button" className="kid-selection-close" aria-label="取消选择" onClick={onCancel}>
        <IconClose size={15} />
      </button>
    </div>
  );
}

/** 划线详情 / 笔记 / 心得编辑器。 */
export function AnnotationEditor({ draft, onClose, onSave, onDelete, busy = false }) {
  const [note, setNote] = useState('');
  const [thought, setThought] = useState('');

  useEffect(() => {
    setNote(draft?.note || '');
    setThought(draft?.thought || '');
  }, [draft?.id, draft?.quote, draft?.note, draft?.thought]);

  if (!draft) return null;
  return (
    <Modal
      title={draft.coread
        ? (draft.id ? '共读笔记' : '写共读笔记')
        : (draft.id ? '划线笔记' : (draft.mode === 'note' ? '写笔记' : '保存划线'))}
      onClose={onClose}
      sheetClassName="kid-annotation-sheet"
      footer={(
        <div className="modal-actions">
          {draft.id ? (
            <button type="button" className="btn ghost mini danger-text" disabled={busy}
              onClick={() => onDelete?.(draft)}>删除</button>
          ) : null}
          <span className="grow" />
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri mini" disabled={busy}
            onClick={() => onSave?.({ note, thought })}>{busy ? '保存中…' : '保存'}</button>
        </div>
      )}
    >
      {draft.authorName ? (
        <div className="kid-annotation-author">
          <LearnerAvatar
            learner={{ name: draft.authorName, avatar: draft.authorAvatar, initial: draft.authorInitial }}
            className="xs"
          />
          <div>
            <b>{draft.authorName}</b>
            <span>{draft.coread ? '共读笔记' : '笔记作者'}</span>
          </div>
        </div>
      ) : null}
      {draft.quote ? (
        <blockquote className="kid-annotation-quote">
          <em>原文</em>“{draft.quote}”
        </blockquote>
      ) : null}
      <label className="kid-annotation-field">
        <span>笔记</span>
        <textarea value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="这句话是什么意思？记下你的理解…" rows={4} maxLength={4000} />
      </label>
      <label className="kid-annotation-field">
        <span>心得</span>
        <textarea value={thought} onChange={(e) => setThought(e.target.value)}
          placeholder="读完这段，你想到什么？和自己的生活有什么联系？" rows={4} maxLength={4000} />
      </label>
    </Modal>
  );
}
