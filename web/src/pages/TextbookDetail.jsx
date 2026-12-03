import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { ConfirmDialog, useToast } from '../components.jsx';
import { IconArrowUpRight, IconRefresh, IconTrash } from '../icons.jsx';
import TextbookPanel from '../components/TextbookPanel.jsx';

const SOURCE_LABELS = {
  seed: '内置示例',
  smartedu: '智慧教育平台',
  url: 'PDF 直链',
  upload: '上传',
};

function firstLesson(toc) {
  const unit = toc?.[0];
  const lesson = unit?.ls?.[0];
  return unit && lesson ? { u: unit.u, l: lesson } : null;
}

function isActive(active, unit, lesson) {
  return Boolean(active
    && active.u === unit.u
    && active.l?.no === lesson.no
    && active.l?.t === lesson.t);
}

/**
 * 教材详情：左侧目录、中间原文预览、右侧教材信息，底部操作。
 * 管理后台用 Modal 打开；独立标签页复用同一个组件。
 */
export default function TextbookDetail({
  bookId = '', initialBook = null, standalone = false, onClose, onChanged, onLoaded,
}) {
  const toast = useToast();
  const [detail, setDetail] = useState(initialBook || null);
  const [loading, setLoading] = useState(!initialBook);
  const [error, setError] = useState('');
  const [active, setActive] = useState(() => firstLesson(initialBook?.toc));
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmReparse, setConfirmReparse] = useState(false);
  const [reparsing, setReparsing] = useState(false);

  useEffect(() => {
    if (initialBook?.id) {
      setDetail(initialBook);
      setActive(firstLesson(initialBook.toc));
      setLoading(false);
      return undefined;
    }
    if (!bookId) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    api.textbookDetail(bookId)
      .then((out) => {
        if (!alive) return;
        setDetail(out);
        setActive(firstLesson(out.toc));
      })
      .catch((e) => { if (alive) setError(e.message || '读取教材失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [bookId, initialBook?.id]);

  useEffect(() => {
    if (detail) onLoaded?.(detail);
  }, [detail, onLoaded]);

  const lesson = active?.l || null;
  const previewLesson = useMemo(() => {
    if (!detail) return null;
    const page = lesson?.p || 'P1';
    return {
      id: `${detail.id}:${active?.u || 'all'}:${lesson?.no || '0'}`,
      textbookId: detail.id,
      book: detail.title,
      unit: active?.u || '',
      no: lesson?.no || '',
      title: lesson?.t || '整本教材',
      pageFrom: page,
      pageTo: page,
    };
  }, [detail, active, lesson]);

  async function renameBook() {
    if (!detail) return;
    const title = nameDraft.trim();
    if (!title) { toast('教材名称不能为空'); return; }
    setSavingName(true);
    try {
      const out = await api.renameTextbook(detail.id, title);
      setDetail((cur) => (cur ? { ...cur, title: out.title } : cur));
      setRenaming(false);
      toast('教材名称已更新');
      onChanged?.();
    } catch (e) {
      toast(e.message);
    } finally {
      setSavingName(false);
    }
  }

  async function reparseToc() {
    if (!detail) return;
    setReparsing(true);
    try {
      const out = await api.reparseTextbookToc(detail.id);
      const full = await api.textbookDetail(detail.id);
      setDetail(full);
      setActive(firstLesson(full.toc));
      setConfirmReparse(false);
      onChanged?.();
      toast(`目录已重新解析：${out.totalLessons} 课（${out.resolver === 'ai' ? 'AI' : '本地规则'}）${out.aiError ? `；AI 未采用：${out.aiError}` : ''}`);
    } catch (e) {
      toast(e.message);
    } finally {
      setReparsing(false);
    }
  }

  async function removeBook() {
    if (!detail) return;
    setRemoving(true);
    try {
      await api.deleteTextbook(detail.id);
      setConfirmRemove(false);
      onChanged?.();
      onClose?.();
      toast('已从教材库移除，课时与孩子的学习进度已保留');
    } catch (e) {
      toast(e.message);
    } finally {
      setRemoving(false);
    }
  }

  if (loading) return <div className="td-state">正在打开教材…</div>;
  if (error) {
    return (
      <div className="td-state">
        <b>打不开这本教材</b>
        <p>{error}</p>
        <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
      </div>
    );
  }
  if (!detail) return null;

  const importedAt = detail.importedAt ? new Date(detail.importedAt).toLocaleString('zh-CN', { hour12: false }) : '—';
  const originalUrl = detail.sourceUrl || detail.pdfUrl || '';

  return (
    <div className={`textbook-detail-shell${standalone ? ' standalone' : ''}`}>
      <div className="textbook-detail-body">
        <aside className="td-toc" aria-label="教材目录">
          <div className="td-toc-head">
            <b>目录</b>
            <span>{detail.toc?.length || 0} 个单元</span>
          </div>
          <div className="td-toc-scroll">
            {detail.toc?.length ? detail.toc.map((unit) => (
              <div className="td-toc-unit" key={unit.u}>
                <div className="td-toc-unit-title">{unit.u}</div>
                {unit.ls.map((item) => (
                  <button type="button" key={`${unit.u}-${item.no}-${item.t}`}
                    className={`td-toc-lesson${isActive(active, unit, item) ? ' on' : ''}`}
                    onClick={() => setActive({ u: unit.u, l: item })}>
                    <span>{item.no} {item.t}</span>
                    <em>{item.p}</em>
                  </button>
                ))}
              </div>
            )) : <p className="td-toc-empty">目录尚未解析。</p>}
          </div>
        </aside>

        <section className="td-preview" aria-label="教材内容预览">
          {previewLesson ? (
            <TextbookPanel lesson={previewLesson} openInNewTab={false} />
          ) : null}
        </section>

        <aside className="td-meta" aria-label="教材信息">
          <div className="td-meta-head">教材信息</div>
          <div className="td-meta-summary">
            {detail.edition} · {detail.grade}{detail.term}册 · {detail.subject}
          </div>

          <div className="td-meta-block">
            <span>教材名称</span>
            {renaming ? (
              <div className="td-rename">
                <input className="i" value={nameDraft} autoFocus maxLength={120}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') renameBook();
                    if (e.key === 'Escape') setRenaming(false);
                  }} />
                <div className="td-rename-actions">
                  <button type="button" className="btn pri mini" onClick={renameBook} disabled={savingName}>
                    {savingName ? '保存中…' : '保存'}
                  </button>
                  <button type="button" className="btn ghost mini" onClick={() => setRenaming(false)}>取消</button>
                </div>
              </div>
            ) : (
              <div className="td-title-line">
                <b title={detail.title}>{detail.title}</b>
                <button type="button" className="btn ghost mini"
                  onClick={() => { setNameDraft(detail.title); setRenaming(true); }}>修改</button>
              </div>
            )}
          </div>

          <div className="td-meta-row"><span>课时</span><b>{detail.totalLessons}</b></div>
          <div className="td-meta-row"><span>来源</span><span>{SOURCE_LABELS[detail.source] || detail.source || '本地'}</span></div>
          <div className="td-meta-row column">
            <span>原始链接</span>
            {originalUrl ? (
              <a href={originalUrl} target="_blank" rel="noopener noreferrer" title={originalUrl}>{originalUrl}</a>
            ) : <em>本地文件上传（无链接）</em>}
          </div>
          {detail.pdfUrl && detail.pdfUrl !== detail.sourceUrl ? (
            <div className="td-meta-row column">
              <span>PDF 地址</span>
              <a href={detail.pdfUrl} target="_blank" rel="noopener noreferrer" title={detail.pdfUrl}>{detail.pdfUrl}</a>
            </div>
          ) : null}
          <div className="td-meta-row"><span>导入时间</span><span>{importedAt}</span></div>
          <div className="td-meta-row"><span>状态</span><span>{detail.hasPdf ? '含 PDF 原件' : '仅提取文本'}</span></div>
        </aside>
      </div>

      <div className="textbook-detail-foot">
        <a className="btn pri mini" style={{ textDecoration: 'none' }} href={`/read/${detail.id}`} target="_blank" rel="noopener noreferrer">
          阅读教材 <IconArrowUpRight size={14} />
        </a>
        <span className="spacer" />
        <button type="button" className="btn ghost mini" disabled={reparsing} onClick={() => setConfirmReparse(true)}>
          <IconRefresh size={14} />{reparsing ? '解析中…' : '重新解析目录'}
        </button>
        <button type="button" className="btn ghost mini danger" onClick={() => setConfirmRemove(true)}>
          <IconTrash size={14} />从教材库移除
        </button>
        <button type="button" className="btn ghost mini" onClick={onClose}>关闭</button>
      </div>

      {confirmRemove ? (
        <ConfirmDialog
          title="从教材库移除"
          message={`移除「${detail.title}」？课本会从教材库和孩子端隐藏，但课时与孩子的学习进度会完整保留，可在「已移除教材」中恢复。`}
          confirmText="移出教材库"
          danger
          busy={removing}
          onCancel={() => { if (!removing) setConfirmRemove(false); }}
          onConfirm={removeBook}
        />
      ) : null}

      {confirmReparse ? (
        <ConfirmDialog
          title="重新解析教材目录"
          message={`让 AI 重新读取「${detail.title}」的 PDF 目录并重写单元、课时和页码。课时会按序号保留现有学习进度；如果新目录顺序变化，进度可能对应到不同课时。`}
          confirmText="开始解析"
          busy={reparsing}
          onCancel={() => { if (!reparsing) setConfirmReparse(false); }}
          onConfirm={reparseToc}
        />
      ) : null}
    </div>
  );
}
