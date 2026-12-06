import React, { useMemo, useRef, useState } from 'react';
import {
  IconChevronDown, IconChevronRight, IconClock, IconFolderPlus, IconGrid,
  IconList, IconModel, IconPlus, IconSparkles,
} from '../../icons.jsx';
import ContextMenu from './ContextMenu.jsx';
import { statusMeta, thumbUrl } from './format.js';

const UNGROUPED = '__ungrouped__';
const SORT_KEY = 'et:ai-apps-sort';

export const APP_SORTS = [
  { key: 'updated', label: '最近更新', icon: <IconClock size={13} /> },
  { key: 'created', label: '创建时间', icon: <IconPlus size={13} /> },
  { key: 'name', label: '应用名称', icon: <IconList size={13} /> },
  { key: 'status', label: '上线状态', icon: <IconGrid size={13} /> },
];

function readSort() {
  try {
    const v = localStorage.getItem(SORT_KEY);
    if (APP_SORTS.some((s) => s.key === v)) return v;
  } catch { /* 忽略 */ }
  return 'updated';
}

function sortApps(apps, key) {
  const list = [...apps];
  const t = (v) => new Date(v || 0).getTime() || 0;
  if (key === 'name') return list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'));
  if (key === 'created') return list.sort((a, b) => t(b.createdAt) - t(a.createdAt));
  if (key === 'status') {
    const rank = { online: 0, draft: 1, offline: 2 };
    return list.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || t(b.updatedAt) - t(a.updatedAt));
  }
  return list.sort((a, b) => t(b.updatedAt) - t(a.updatedAt));
}

function StatusBadge({ app }) {
  const meta = statusMeta(app);
  return (
    <span className={`pill ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

export default function AppList({
  apps = [], groups = [], selectedId, busyIds, onSelect,
  onCreate, onCreateGroup, onRenameGroup, onDeleteGroup, onMoveApp, onReorderGroups, onItemMenu,
}) {
  const [sortKey, setSortKey] = useState(readSort);
  const [query, setQuery] = useState('');
  const [sortMenu, setSortMenu] = useState(null);
  const [groupMenu, setGroupMenu] = useState(null);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [draggingId, setDraggingId] = useState('');
  const [draggingGroupId, setDraggingGroupId] = useState('');
  const [groupDropId, setGroupDropId] = useState('');
  const [dropKey, setDropKey] = useState('');
  const draggedRef = useRef(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((a) => [a.name, a.description, a.slug]
      .some((v) => String(v || '').toLowerCase().includes(q)));
  }, [apps, query]);

  const sorted = useMemo(() => sortApps(filtered, sortKey), [filtered, sortKey]);
  const currentSort = APP_SORTS.find((s) => s.key === sortKey) || APP_SORTS[0];

  const orderedGroups = useMemo(() => [...groups].sort(
    (a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0)
      || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'),
  ), [groups]);
  const hasGroups = orderedGroups.length > 0;

  const { byGroup, ungrouped } = useMemo(() => {
    const map = new Map(orderedGroups.map((g) => [g.id, []]));
    const rest = [];
    for (const app of sorted) {
      const bucket = app.groupId ? map.get(app.groupId) : null;
      if (bucket) bucket.push(app);
      else rest.push(app);
    }
    return { byGroup: map, ungrouped: rest };
  }, [sorted, orderedGroups]);

  const toggleGroup = (key) => setCollapsed((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  const isGroupDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('application/x-ai-app-group');

  const dropProps = (key, groupId) => ({
    onDragOver: (e) => {
      if (isGroupDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      setDropKey(key);
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setDropKey((cur) => (cur === key ? '' : cur));
    },
    onDrop: (e) => {
      if (isGroupDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const appId = e.dataTransfer?.getData('text/plain') || draggingId;
      setDropKey('');
      setDraggingId('');
      draggedRef.current = false;
      if (appId) onMoveApp?.(appId, groupId);
    },
  });

  const groupDragStart = (e, group) => {
    draggedRef.current = true;
    setDraggingId('');
    setDraggingGroupId(group.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-ai-app-group', group.id);
  };

  const groupDragEnd = () => {
    setDraggingGroupId('');
    setGroupDropId('');
    setTimeout(() => { draggedRef.current = false; }, 0);
  };

  const groupDragOver = (e, group) => {
    if (!isGroupDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    if (draggingGroupId && draggingGroupId !== group.id) setGroupDropId(group.id);
  };

  const groupDrop = (e, target) => {
    if (!isGroupDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const dragId = e.dataTransfer?.getData('application/x-ai-app-group') || draggingGroupId;
    setGroupDropId('');
    setDraggingGroupId('');
    draggedRef.current = false;
    if (!dragId || dragId === target.id) return;
    const ids = orderedGroups.map((g) => g.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(target.id);
    if (from < 0 || to < 0) return;
    const next = orderedGroups.slice();
    const [moved] = next.splice(from, 1);
    const targetIndex = next.findIndex((g) => g.id === target.id);
    next.splice(from < to ? targetIndex + 1 : targetIndex, 0, moved);
    onReorderGroups?.(next.map((g) => g.id));
  };

  const openItemMenu = (app, x, y) => onItemMenu?.(app, x, y);

  const renderApp = (app) => {
    const generating = Boolean(busyIds?.has(app.id) || app.generating);
    const thumb = thumbUrl(app);
    return (
      <div
        key={app.id}
        role="button"
        tabIndex={0}
        draggable
        className={`apps-appitem${app.id === selectedId ? ' on' : ''}${app.id === draggingId ? ' is-dragging' : ''}`}
        aria-current={app.id === selectedId ? 'true' : undefined}
        onClick={() => { if (!draggedRef.current) onSelect(app.id); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(app.id);
          }
        }}
        onDragStart={(e) => {
          draggedRef.current = true;
          setDraggingGroupId('');
          setDraggingId(app.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', app.id);
        }}
        onDragEnd={() => {
          setDraggingId('');
          setDropKey('');
          setTimeout(() => { draggedRef.current = false; }, 0);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openItemMenu(app, e.clientX, e.clientY);
        }}
      >
        {thumb ? (
          <img className="apps-appitem-cover" src={thumb} alt="" loading="lazy" draggable={false} />
        ) : (
          <span className="apps-appitem-cover apps-appitem-cover--empty"><IconSparkles size={16} /></span>
        )}
        <span className="apps-appitem-main">
          <span className="apps-appitem-status">
            <StatusBadge app={app} />
            {app.learnerVisible ? <span className="apps-appitem-flag">孩子可见</span> : null}
            {app.access?.locked ? <span className="apps-appitem-flag">已加锁</span> : null}
            <span className={`apps-appitem-ai${app.aiEnabled !== false ? ' is-on' : ' is-off'}`}
              title={app.aiEnabled !== false ? 'AI 能力：已开启' : 'AI 能力：已关闭'}
              aria-label={app.aiEnabled !== false ? 'AI 能力已开启' : 'AI 能力已关闭'}>
              <IconModel size={11} />
            </span>
            <span className="apps-appitem-tail">
              {generating ? (
                <span className="apps-appitem-busy" aria-label="正在生成">
                  <span className="apps-spin" />生成中
                </span>
              ) : app.status === 'online' && app.currentVersionNo != null ? (
                <span className="apps-appitem-ver">v{app.currentVersionNo}</span>
              ) : null}
            </span>
          </span>
          <span className="apps-appitem-name">{app.name || app.slug || '未命名应用'}</span>
          {app.description ? <span className="apps-appitem-desc">{app.description}</span> : null}
        </span>
        <button
          type="button"
          className="apps-appitem-more"
          aria-label={`「${app.name || '未命名应用'}」的操作菜单`}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            openItemMenu(app, r.left, r.bottom + 4);
          }}
        >
          ⋯
        </button>
      </div>
    );
  };

  return (
    <nav className="apps-col apps-col--list" aria-label="应用列表">
      <div className="apps-applist-head">
        <span title={`共 ${apps.length} 个应用`}>{apps.length} 个应用</span>
        <span className="apps-applist-ops">
          <button type="button" className="apps-iconbtn" title="新建分组" aria-label="新建分组"
            onClick={() => onCreateGroup?.()}>
            <IconFolderPlus size={14} />
          </button>
          <button type="button" className="apps-iconbtn" title={`排序：${currentSort.label}`}
            aria-label={`排序：${currentSort.label}`} aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setSortMenu({ x: r.left, y: r.bottom + 4 });
            }}>
            <IconList size={14} />
          </button>
          <button type="button" className="btn pri mini apps-newbtn"
            aria-haspopup="menu"
            onClick={(e) => onCreate?.(e.currentTarget.getBoundingClientRect())}>
            <IconPlus size={14} />新应用
          </button>
        </span>
      </div>

      <div className="apps-applist-search">
        <IconSearchInline />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索应用"
          aria-label="搜索应用"
        />
        {query ? (
          <button type="button" onClick={() => setQuery('')} aria-label="清空搜索" title="清空搜索">×</button>
        ) : null}
      </div>

      <div className="apps-applist-body">
        {!hasGroups ? (
          sorted.map(renderApp)
        ) : (
          <>
            {orderedGroups.map((group) => {
              const items = byGroup.get(group.id) || [];
              if (query.trim() && !items.length) return null;
              const isCollapsed = collapsed.has(group.id);
              return (
                <section
                  key={group.id}
                  className={`apps-group${dropKey === group.id ? ' is-drop' : ''}`}
                  {...dropProps(group.id, group.id)}
                >
                  <div
                    className={`apps-group-head${draggingGroupId === group.id ? ' is-dragging' : ''}${groupDropId === group.id ? ' is-drop' : ''}`}
                    draggable
                    onDragStart={(e) => groupDragStart(e, group)}
                    onDragEnd={groupDragEnd}
                    onDragOver={(e) => groupDragOver(e, group)}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget)) setGroupDropId((cur) => (cur === group.id ? '' : cur));
                    }}
                    onDrop={(e) => groupDrop(e, group)}
                  >
                    <button type="button" className="apps-group-toggle" onClick={() => { if (!draggedRef.current) toggleGroup(group.id); }}>
                      {isCollapsed ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}
                      <span>{group.name}</span>
                      <em>{items.length}</em>
                    </button>
                    <button type="button" className="apps-group-more" aria-label={`${group.name} 分组菜单`}
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setGroupMenu({ x: r.left, y: r.bottom + 4, group });
                      }}>
                      ⋯
                    </button>
                  </div>
                  {!isCollapsed || query.trim() ? (
                    items.length ? items.map(renderApp) : <p className="apps-group-empty">把应用拖到这里</p>
                  ) : null}
                </section>
              );
            })}

            {ungrouped.length > 0 || (draggingId && !query.trim()) ? (
              <section
                className={`apps-group apps-group--ungrouped${dropKey === UNGROUPED ? ' is-drop' : ''}`}
                {...dropProps(UNGROUPED, null)}
              >
                <div className="apps-group-head">
                  <button type="button" className="apps-group-toggle" onClick={() => toggleGroup(UNGROUPED)}>
                    {collapsed.has(UNGROUPED) ? <IconChevronRight size={13} /> : <IconChevronDown size={13} />}
                    <span>未分组</span>
                    <em>{ungrouped.length}</em>
                  </button>
                </div>
                {!collapsed.has(UNGROUPED) || query.trim() ? (
                  ungrouped.length ? ungrouped.map(renderApp) : <p className="apps-group-empty">把应用拖到这里移出分组</p>
                ) : null}
              </section>
            ) : null}
          </>
        )}

        {!filtered.length ? (
          <p className="apps-applist-empty">
            {apps.length ? `没有匹配「${query.trim()}」的应用` : '还没有应用。点「新应用」创建第一个。'}
          </p>
        ) : null}
      </div>

      {sortMenu ? (
        <ContextMenu
          menu={{
            x: sortMenu.x,
            y: sortMenu.y,
            items: APP_SORTS.map((s) => ({
              key: s.key,
              label: (s.key === sortKey ? '✓ ' : '') + s.label,
              icon: s.icon,
              run: () => {
                setSortKey(s.key);
                try { localStorage.setItem(SORT_KEY, s.key); } catch { /* 忽略 */ }
              },
            })),
          }}
          onClose={() => setSortMenu(null)}
        />
      ) : null}

      {groupMenu ? (
        <ContextMenu
          menu={{
            x: groupMenu.x,
            y: groupMenu.y,
            items: [
              { key: 'rename-group', label: '重命名分组', run: () => onRenameGroup?.(groupMenu.group) },
              { key: 'delete-group', label: '删除分组', danger: true, run: () => onDeleteGroup?.(groupMenu.group) },
            ],
          }}
          onClose={() => setGroupMenu(null)}
        />
      ) : null}
    </nav>
  );
}

function IconSearchInline() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}
