/**
 * 版本文件清单 → 文件树（源码页签的「资源管理器」用）。
 *
 * 版本的 files 是扁平的 [{path,size}]，这里按 `/` 拆成树：
 *   - 文件夹在前、文件在后，各自按名称自然排序（和 VS Code 的默认排序一致）；
 *   - 只做展示结构，不碰请求；选中/展开状态留在组件里。
 */

const byName = (a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });

function sortNodes(nodes) {
  nodes.sort((a, b) => (a.type === b.type ? byName(a, b) : a.type === "folder" ? -1 : 1));
  for (const n of nodes) if (n.type === "folder") sortNodes(n.children);
}

export function buildFileTree(files = []) {
  const root = { type: "folder", name: "", path: "", children: [] };
  const seenFiles = new Set();

  for (const f of files || []) {
    const rel = String(f?.path || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!rel) continue;
    const parts = rel.split("/").filter(Boolean);
    let cur = root;

    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      const p = parts.slice(0, i + 1).join("/");
      if (last) {
        if (seenFiles.has(rel)) return;
        seenFiles.add(rel);
        cur.children.push({ type: "file", name: part, path: rel, size: Number(f?.size) || 0 });
        return;
      }
      let next = cur.children.find((c) => c.type === "folder" && c.name === part);
      if (!next) {
        next = { type: "folder", name: part, path: p, children: [] };
        cur.children.push(next);
      }
      cur = next;
    });
  }

  sortNodes(root.children);
  return root;
}

/** 按当前折叠状态摊平成可见行（键盘上下移动、缩进层级都靠它） */
export function visibleRows(tree, collapsed) {
  const rows = [];
  const walk = (nodes, depth, parentPath) => {
    for (const n of nodes) {
      rows.push({
        type: n.type,
        name: n.name,
        path: n.path,
        size: n.size,
        depth,
        parentPath,
      });
      if (n.type === "folder" && !collapsed.has(n.path)) walk(n.children, depth + 1, n.path);
    }
  };
  walk(tree?.children || [], 0, null);
  return rows;
}

/** 文件路径的所有祖先文件夹（用于自动展开到当前选中的文件） */
export function ancestorPaths(filePath) {
  const parts = String(filePath || "").split("/").filter(Boolean);
  parts.pop();
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}
