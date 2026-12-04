/**
 * 代码高亮（Prism）：源码预览与对话里的代码块共用。
 *
 * 只按需加载常见语言，避免把 Prism 的全量语言包打进产物：
 * javascript / jsx / typescript / tsx / css / html(markup) / markdown / sql / bash / json。
 * 未知语言一律回退为纯文本（转义后原样输出），不会因为语言名不认识而报错。
 */
import Prism from "prismjs";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-css";
import "prismjs/components/prism-clike";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-typescript";
import "prismjs/components/prism-jsx";
import "prismjs/components/prism-tsx";
import "prismjs/components/prism-json";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-sql";
import "prismjs/components/prism-markdown";

/** 别名归一：写成 ts / html / sh 这些也认 */
const ALIAS = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  html: "markup",
  htm: "markup",
  xml: "markup",
  svg: "markup",
  md: "markdown",
  markdown: "markdown",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  bash: "bash",
  sql: "sql",
  json: "json",
  css: "css",
};

const EXT = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  tsx: "tsx",
  css: "css",
  scss: "css",
  html: "markup",
  htm: "markup",
  xml: "markup",
  svg: "markup",
  md: "markdown",
  markdown: "markdown",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  json: "json",
};

export function langFromPath(path) {
  const ext = String(path || "").split(".").pop()?.toLowerCase() || "";
  return EXT[ext] || "plain";
}

export function normalizeLang(lang) {
  const key = String(lang || "").toLowerCase().trim();
  return ALIAS[key] || (Prism.languages[key] ? key : "");
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** 返回可直接放进 dangerouslySetInnerHTML 的高亮 HTML（无语言就给转义后的原文） */
export function highlightCode(code, lang) {
  const text = String(code ?? "");
  const id = normalizeLang(lang);
  if (!id || !Prism.languages[id]) return escapeHtml(text);
  try {
    return Prism.highlight(text, Prism.languages[id], id);
  } catch {
    return escapeHtml(text);
  }
}
