import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconChevronDown, IconCode, IconFile, IconFolder, IconImage,
} from '../../icons.jsx';
import { ancestorPaths, buildFileTree, visibleRows } from './fileTree.js';
import { formatBytes } from './format.js';

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'bmp']);

function FileIcon({ name }) {
  const ext = String(name || '').split('.').pop()?.toLowerCase();
  if (IMAGE_EXT.has(ext)) return <IconImage size={13} />;
  if (['html', 'htm', 'css', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'md'].includes(ext)) {
    return <IconCode size={13} />;
  }
  return <IconFile size={13} />;
}

/** 源码页签的文件树：文件夹在前、文件在后，点击文件夹展开，点击文件打开。 */
export default function FileTree({ files = [], activePath = '', onSelect, versionId = '' }) {
  const tree = useMemo(() => buildFileTree(files), [files]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [focusPath, setFocusPath] = useState(activePath || '');
  const rowRefs = useRef(new Map());
  const pendingFocus = useRef(false);
  const rows = useMemo(() => visibleRows(tree, collapsed), [tree, collapsed]);

  useEffect(() => { setCollapsed(new Set()); }, [versionId]);

  useEffect(() => {
    if (!activePath) return;
    setFocusPath(activePath);
    setCollapsed((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const path of ancestorPaths(activePath)) if (next.delete(path)) changed = true;
      return changed ? next : prev;
    });
  }, [activePath]);

  useEffect(() => {
    if (!rows.length) return;
    if (!rows.some((row) => row.path === focusPath)) {
      pendingFocus.current = false;
      setFocusPath(rows[0].path);
    }
  }, [rows, focusPath]);

  useEffect(() => {
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    rowRefs.current.get(focusPath)?.focus();
  }, [focusPath]);

  const toggle = (path) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const focusAt = (index) => {
    const row = rows[index];
    if (!row) return;
    pendingFocus.current = true;
    setFocusPath(row.path);
  };

  const onKeyDown = (e, row) => {
    const index = rows.findIndex((item) => item.path === row.path);
    if (index < 0) return;
    const isFolder = row.type === 'folder';
    const open = isFolder && !collapsed.has(row.path);
    if (e.key === 'ArrowDown') { e.preventDefault(); focusAt(Math.min(rows.length - 1, index + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusAt(Math.max(0, index - 1)); }
    else if (e.key === 'ArrowRight' && isFolder && !open) { e.preventDefault(); toggle(row.path); }
    else if (e.key === 'ArrowLeft' && isFolder && open) { e.preventDefault(); toggle(row.path); }
    else if (e.key === 'ArrowLeft' && row.parentPath) {
      e.preventDefault();
      focusAt(rows.findIndex((item) => item.path === row.parentPath));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (isFolder) toggle(row.path); else onSelect?.(row.path);
    }
  };

  return (
    <div className="apps-src-tree" role="tree" aria-label="版本文件">
      {rows.map((row) => {
        const isFolder = row.type === 'folder';
        const open = isFolder && !collapsed.has(row.path);
        return (
          <button
            type="button"
            key={row.path}
            ref={(el) => { if (el) rowRefs.current.set(row.path, el); else rowRefs.current.delete(row.path); }}
            className={`apps-src-row${row.path === activePath ? ' on' : ''}${isFolder ? ' is-folder' : ''}`}
            style={{ paddingLeft: `${8 + row.depth * 12}px` }}
            role="treeitem"
            aria-expanded={isFolder ? open : undefined}
            title={row.path}
            onClick={() => (isFolder ? toggle(row.path) : onSelect?.(row.path))}
            onKeyDown={(e) => onKeyDown(e, row)}
          >
            <span className="apps-src-caret">
              {isFolder ? (open ? <IconChevronDown size={12} /> : <span className="apps-src-caret-right">▸</span>) : null}
            </span>
            <span className="apps-src-ico">{isFolder ? <IconFolder size={13} /> : <FileIcon name={row.name} />}</span>
            <span className="apps-src-name">{row.name}</span>
            {!isFolder && row.size ? <span className="apps-src-size">{formatBytes(row.size)}</span> : null}
          </button>
        );
      })}
      {!rows.length ? <p className="apps-src-none">这个版本没有文件。</p> : null}
    </div>
  );
}
