/**
 * SPDX-License-Identifier: Apache-2.0
 * Sandboxed iframe helpers for AI-generated interactive HTML.
 *
 * Adapted from HKUDS/DeepTutor (Apache-2.0):
 * https://github.com/HKUDS/DeepTutor
 * Source: web/lib/iframe-html.ts
 */

const KATEX_RESOURCES = [
  '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css" crossorigin="anonymous">',
  '<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js" crossorigin="anonymous"><' + '/script>',
  '<script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/contrib/auto-render.min.js" crossorigin="anonymous"><' + '/script>',
].join('\n  ');

const KATEX_INIT_SCRIPT = `<script data-katex-init>
(function () {
  var options = {
    delimiters: [
      { left: "$$", right: "$$", display: true },
      { left: "$", right: "$", display: false },
      { left: "\\\\(", right: "\\\\)", display: false },
      { left: "\\\\[", right: "\\\\]", display: true }
    ],
    ignoredClasses: ["katex"],
    throwOnError: false
  };
  var observed = { characterData: true, childList: true, subtree: true };
  var observer = null;
  var scheduled = 0;
  function render() {
    try { renderMathInElement(document.body, options); } catch (error) {}
  }
  function rerender() {
    scheduled = 0;
    if (!observer) return;
    observer.disconnect();
    render();
    observer.takeRecords();
    observer.observe(document.body, observed);
  }
  function start() {
    render();
    if (typeof MutationObserver === "undefined") return;
    observer = new MutationObserver(function () {
      if (!scheduled) scheduled = setTimeout(rerender, 80);
    });
    observer.observe(document.body, observed);
  }
  document.addEventListener("DOMContentLoaded", function () {
    var tries = 0;
    var timer = setInterval(function () {
      if (typeof renderMathInElement === "function") {
        clearInterval(timer);
        start();
      } else if (++tries > 50) {
        clearInterval(timer);
      }
    }, 100);
  });
})();
<` + '/script>';

const KATEX_HEAD = KATEX_RESOURCES + '\n  ' + KATEX_INIT_SCRIPT;

function injectKateX(html) {
  const lower = String(html || '').toLowerCase();
  if (
    lower.includes('katex.min.css')
    || lower.includes('katex.min.js')
    || lower.includes('katex@')
    || lower.includes('cdn.jsdelivr.net/npm/katex')
    || lower.includes('unpkg.com/katex')
  ) {
    return html;
  }
  if (html.includes('</head>')) return html.replace('</head>', () => KATEX_HEAD + '\n</head>');
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, (_tag, attributes) => `<head${attributes}>\n` + KATEX_HEAD);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(
      /(<html[^>]*>)/i,
      (tag) => tag
        + '\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
        + KATEX_HEAD
        + '\n</head>',
    );
  }
  return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  ${KATEX_HEAD}\n</head>\n<body>\n${html}\n</body>\n</html>`;
}

function sanitizeIframeHtml(html) {
  return String(html || '')
    .replace(/\s(href|src|formaction)\s*=\s*(['"])\s*javascript:[\s\S]*?\2/gi, '')
    .replace(/\starget\s*=\s*(['"])_(top|parent)\1/gi, ' target="_self"');
}

function declaresColorScheme(html) {
  const lower = html.toLowerCase();
  return lower.includes('name="color-scheme"')
    || lower.includes("name='color-scheme'")
    || /color-scheme\s*:/.test(lower);
}

function injectColorScheme(html, scheme) {
  if (declaresColorScheme(html)) return html;
  const content = scheme === 'dark' ? 'dark' : 'light';
  const meta = `<meta name="color-scheme" content="${content}">`;
  if (html.includes('</head>')) return html.replace('</head>', `${meta}\n</head>`);
  if (/<head[^>]*>/i.test(html)) return html.replace(/(<head[^>]*>)/i, `$1\n  ${meta}`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/(<html[^>]*>)/i, `$1\n<head>\n  ${meta}\n</head>`);
  return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  ${meta}\n</head>\n<body>\n${html}\n</body>\n</html>`;
}

const BRIDGE_SCRIPT = `<script data-et-bridge>
(function () {
  window.sendPrompt = function (text) {
    try {
      parent.postMessage({ type: "et:visualize-prompt", text: String(text || "") }, "*");
    } catch (error) {}
  };
  function reportHeight() {
    try {
      var body = document.body;
      var root = document.documentElement;
      var height = body && body.scrollHeight > 0 ? body.scrollHeight : root.scrollHeight;
      if (!height || !isFinite(height)) height = root.scrollHeight || 0;
      parent.postMessage({ type: "et:visualize-height", height: height }, "*");
    } catch (error) {}
  }
  var scheduledFrame = 0;
  function scheduleHeightReport() {
    if (scheduledFrame) return;
    var run = function () { scheduledFrame = 0; reportHeight(); };
    scheduledFrame = typeof requestAnimationFrame === "function"
      ? requestAnimationFrame(run)
      : setTimeout(run, 0);
  }
  function startHeightObservers() {
    try {
      var body = document.body;
      if (body && typeof ResizeObserver !== "undefined") {
        new ResizeObserver(scheduleHeightReport).observe(body);
      }
      if (body && typeof MutationObserver !== "undefined") {
        new MutationObserver(scheduleHeightReport).observe(body, {
          attributes: true, characterData: true, childList: true, subtree: true
        });
      }
      scheduleHeightReport();
    } catch (error) {
      reportHeight();
    }
  }
  if (document.body) startHeightObservers();
  else document.addEventListener("DOMContentLoaded", startHeightObservers, { once: true });
  window.addEventListener("load", scheduleHeightReport);
})();
<` + '/script>';

function injectBridge(html) {
  if (html.includes('</body>')) return html.replace('</body>', BRIDGE_SCRIPT + '\n</body>');
  if (html.includes('</html>')) return html.replace('</html>', BRIDGE_SCRIPT + '\n</html>');
  return html + '\n' + BRIDGE_SCRIPT;
}

export function prepareIframeHtml(html, scheme = 'light') {
  const sanitized = sanitizeIframeHtml(injectKateX(String(html || '')));
  return injectBridge(injectColorScheme(sanitized, scheme));
}
