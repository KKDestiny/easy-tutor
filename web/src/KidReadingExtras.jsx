import React, { useEffect, useState } from 'react';
import { Modal } from './components.jsx';
import {
  IconBookMarked, IconClose, IconPencil, IconTrash,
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

/** 书签 / 划线笔记列表。两者是不同东西：书签存位置，笔记存原文和文字。 */
export function KidReadingLibrary({
  open,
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
}) {
  if (!open) return null;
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
        </div>
      )}
    >
      {tab === 'bookmarks' ? (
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
      ) : (
        <div className="kid-reading-list">
          {annotations.length ? annotations.map((item) => (
            <div className="kid-reading-row note" key={item.id}>
              <button type="button" className="kid-reading-row-main" onClick={() => onJumpAnnotation?.(item)}>
                <span className="kid-reading-row-title">{item.chapterTitle || `第 ${item.chapterIndex + 1} 章`}</span>
                <span className="kid-reading-row-quote">“{snippet(item.quote, 120)}”</span>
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
      )}
    </Modal>
  );
}

/** 选中文字后的操作条。 */
export function SelectionToolbar({ selection, onHighlight, onNote, onCancel }) {
  if (!selection) return null;
  return (
    <div className="kid-selection-bar" role="toolbar" aria-label="选中文字操作"
      onMouseDown={(event) => event.preventDefault()}>
      <span className="kid-selection-quote">“{snippet(selection.quote, 60)}”</span>
      <button type="button" className="kid-selection-btn highlight" onClick={onHighlight}>
        划线
      </button>
      <button type="button" className="kid-selection-btn" onClick={onNote}>
        <IconPencil size={14} />写笔记
      </button>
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
      title={draft.id ? '划线笔记' : (draft.mode === 'note' ? '写笔记' : '保存划线')}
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
      <blockquote className="kid-annotation-quote">“{snippet(draft.quote, 220)}”</blockquote>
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
