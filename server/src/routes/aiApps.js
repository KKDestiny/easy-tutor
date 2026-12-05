import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { db, getSchoolDb, logEvent, nowIso, paths, uid } from '../db.js';
import { auth, requireParent, resolveSession } from '../auth.js';
import { chat, modelStatus, getLlmSettings, saveLlmSettings, testLlmProvider } from '../llm.js';
import { createRun, finishRun } from '../agent/runs.js';
import { runAppAgent, abortAppAgent } from '../appAgent/engine.js';
import { normalizeSkillIds, resolveChatSkills, skillPromptBlock } from '../chatSkills.js';
import { tenantOf } from '../tenant.js';
import { generateCoverDesign } from '../aiAppCover.js';
import {
  AI_APP_MIME, appSummaryRow, filesOfVersion, findAiApp, findFile,
  safeFilePath, uniqueSlug, versionsFor,
} from '../aiApps.js';

const r = Router();
const THINKING_LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high']);
const thinkingOf = (value, fallback = 'medium') => (
  THINKING_LEVELS.has(String(value || '')) ? String(value) : fallback
);
/** 当前正在生成的应用（内存态，不落库）；跨标签页重新打开列表时据此恢复「生成中」。 */
const generatingApps = new Set();
const withGenerating = (app) => (app ? { ...app, generating: generatingApps.has(app.id) } : app);

function hashFiles(files) {
  return crypto.createHash('sha1').update(JSON.stringify(files)).digest('hex');
}

/** 用户消息里编码的页面元素清单（与 web 端 elementRefs.js 对齐）。 */
const ELEMENT_REFS_MARK = '\u0001REFS\u0001';
function stripElementRefs(text) {
  const raw = String(text || '');
  const at = raw.indexOf(ELEMENT_REFS_MARK);
  if (at < 0) return raw;
  const end = raw.indexOf('\u0001', at + ELEMENT_REFS_MARK.length);
  return (end < 0 ? raw.slice(0, at) : raw.slice(0, at) + raw.slice(end + 1)).trim();
}

/** 发给模型时去掉气泡展示用的引用行与不可见编码。 */
function modelMessageText(text) {
  return stripElementRefs(text)
    .replace(/\n?⌖\s*引用\s*\d+\s*个页面元素/g, '')
    .replace(/\n?⌖\s*引用\s*\d+\s*条对话/g, '')
    .trim();
}

function latestVersion(appId) {
  return db.prepare(
    'SELECT * FROM ai_app_versions WHERE app_id=? ORDER BY version_no DESC LIMIT 1',
  ).get(appId);
}

function cleanFiles(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const files = [];
  let total = 0;
  for (const raw of value.slice(0, 24)) {
    const path = safeFilePath(raw?.path);
    const content = String(raw?.content ?? '');
    if (!path || seen.has(path)) continue;
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > 300 * 1024) continue;
    total += bytes;
    if (total > 3 * 1024 * 1024) break;
    seen.add(path);
    files.push({ path, content });
  }
  return files;
}

function parseGeneration(text) {
  const raw = String(text || '').trim();
  const unfenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型返回的内容不是应用 JSON');
  let obj;
  try { obj = JSON.parse(unfenced.slice(start, end + 1)); } catch { throw new Error('模型返回的应用 JSON 无法解析'); }
  const files = cleanFiles(obj?.files);
  const reply = String(obj?.reply || '').trim().slice(0, 2000);
  if (files.length && !files.some((f) => f.path === 'index.html')) {
    throw new Error('生成结果缺少 index.html');
  }
  return { reply: reply || (files.length ? '已生成应用文件。' : '已回复。'), files };
}

function fileResponse(res, file) {
  if (!file) return res.status(404).type('text/plain; charset=utf-8').send('没有找到这个文件');
  const mime = AI_APP_MIME[('.'.concat(file.path.split('.').pop() || '')).toLowerCase()] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'no-store');
  res.send(file.content);
}

/** 把脚本/页脚塞到 </body> 前；生成代码没写闭合标签时直接追加，不能因此整段注入失效。 */
function injectHtml(html, snippet) {
  const text = String(html || '');
  if (/<\/body\s*>/i.test(text)) return text.replace(/<\/body\s*>/i, `${snippet}</body>`);
  if (/<\/html\s*>/i.test(text)) return text.replace(/<\/html\s*>/i, `${snippet}</html>`);
  return `${text}${snippet}`;
}

function serveVersion(req, res, versionRow, rest = '', opts = {}) {
  const files = filesOfVersion(versionRow);
  const target = String(rest || '').replace(/^\/+/, '') || 'index.html';
  const file = findFile(files, target.endsWith('/') ? `${target}index.html` : target);
  if (file && /\.html?$/i.test(file.path) && (opts.picker || opts.injectFooter)) {
    let html = String(file.content || '');
    if (opts.picker) {
      const highlight = `<script data-easy-tutor-hl="1">(function(){
var box=null,style=null,paintEl=null;
function ensureStyle(){
  if(style)return;
  style=document.createElement('style');style.id='et-hl-style';
  style.textContent='#et-hl-box{position:fixed;pointer-events:none;z-index:2147483646;border-radius:1px;outline:1px solid rgba(111,168,220,.95);animation:et-hl-flash .9s ease-in-out infinite}@keyframes et-hl-flash{0%,100%{background:rgba(111,168,220,.42)}50%{background:rgba(111,168,220,.08)}}@media (prefers-reduced-motion: reduce){#et-hl-box{animation:none;background:rgba(111,168,220,.3)}}';
  (document.head||document.documentElement).appendChild(style);
}
function paint(){if(!paintEl||!box)return;var r=paintEl.getBoundingClientRect();box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px';}
function clear(){
  if(box&&box.parentNode)box.parentNode.removeChild(box);box=null;paintEl=null;
  window.removeEventListener('scroll',paint,true);window.removeEventListener('resize',paint);
}
function show(sel){
  clear();
  if(!sel)return;
  var found=null;try{found=document.querySelector(sel);}catch(e){found=null;}
  if(!found)return;
  ensureStyle();
  paintEl=found;box=document.createElement('div');box.id='et-hl-box';
  (document.body||document.documentElement).appendChild(box);
  try{found.scrollIntoView({block:'center',behavior:'smooth'});}catch(e){}
  paint();window.addEventListener('scroll',paint,true);window.addEventListener('resize',paint);
}
window.addEventListener('message',function(e){if(!e.data||e.data.type!=='__et_highlight')return;show(String(e.data.selector||''));});
})();</script>`;
      html = injectHtml(html, highlight);
      const picker = `<script data-easy-tutor-picker="1">(function(){
var on=/(?:^|[?&])pick=1(?:&|$)/.test(location.search),hovered=null,box=null,label=null,style=null;
function esc(v){return (window.CSS&&CSS.escape)?CSS.escape(String(v)):String(v).replace(/[^a-zA-Z0-9_-]/g,function(c){return '\\\\'+c;});}
function buildSelector(el){
  if(!el||el.nodeType!==1)return '';
  if(el.id)return '#'+esc(el.id);
  var parts=[],cur=el,depth=0;
  while(cur&&cur.nodeType===1&&depth<4&&cur.tagName.toLowerCase()!=='html'){
    var tag=cur.tagName.toLowerCase();
    if(cur.id){parts.unshift('#'+esc(cur.id));break;}
    var seg=tag;
    var cls=[].slice.call(cur.classList||[]).filter(Boolean).slice(0,2);
    if(cls.length)seg+='.'+cls.map(esc).join('.');
    var parent=cur.parentElement;
    if(parent){var same=[].filter.call(parent.children,function(c){return c.tagName===cur.tagName;});
      if(same.length>1)seg+=':nth-of-type('+(same.indexOf(cur)+1)+')';}
    parts.unshift(seg);cur=parent;depth+=1;
  }
  return parts.join(' > ');
}
function labelOf(el){
  var tag=el.tagName.toLowerCase();
  var cls=[].slice.call(el.classList||[]).slice(0,2).join('.');
  return cls?tag+'.'+cls:tag;
}
function ensureUi(){
  if(style)return;
  style=document.createElement('style');style.id='et-pick-style';
  style.textContent='html,body,body *{cursor:crosshair !important}#et-pick-box{position:fixed;pointer-events:none;z-index:2147483647;background:rgba(111,168,220,.35);outline:1px solid rgba(111,168,220,.9);border-radius:1px}#et-pick-label{position:fixed;pointer-events:none;z-index:2147483647;max-width:60vw;padding:2px 6px;border-radius:3px;background:rgba(32,33,36,.92);color:#fff;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';
  (document.head||document.documentElement).appendChild(style);
  box=document.createElement('div');box.id='et-pick-box';box.style.display='none';document.body.appendChild(box);
  label=document.createElement('div');label.id='et-pick-label';label.style.display='none';document.body.appendChild(label);
}
function hideBox(){if(box)box.style.display='none';if(label)label.style.display='none';}
function paint(el){
  if(!el||el.nodeType!==1||el===document.body||el===document.documentElement){hideBox();return;}
  ensureUi();
  var r=el.getBoundingClientRect();
  box.style.display='block';box.style.left=r.left+'px';box.style.top=r.top+'px';box.style.width=r.width+'px';box.style.height=r.height+'px';
  label.style.display='block';label.textContent=labelOf(el)+'  '+Math.round(r.width)+' × '+Math.round(r.height);
  var top=r.top-20<0?r.top+r.height+4:r.top-20;
  label.style.left=Math.max(2,r.left)+'px';label.style.top=top+'px';
}
function hint(show){
  var id='et-pick-hint',el=document.getElementById(id);
  if(!show){if(el)el.remove();return;}
  if(el)return;
  el=document.createElement('div');el.id=id;el.textContent='点击要引用的元素';
  el.style.cssText='position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483647;padding:7px 14px;border-radius:999px;background:#2c5f8a;color:#fff;font:13px/1.4 system-ui,-apple-system,"PingFang SC",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);pointer-events:none';
  document.body.appendChild(el);
}
function cleanup(){
  hideBox();
  if(style&&style.parentNode)style.parentNode.removeChild(style);style=null;
  if(box&&box.parentNode)box.parentNode.removeChild(box);box=null;
  if(label&&label.parentNode)label.parentNode.removeChild(label);label=null;
  hint(false);
  document.documentElement.style.cursor=on?'crosshair':'';
}
function setMode(next){
  on=!!next;document.documentElement.style.cursor=on?'crosshair':'';
  hint(on);
  if(on){ensureUi();}else{hovered=null;cleanup();}
}
if(on){ensureUi();document.documentElement.style.cursor='crosshair';document.addEventListener('DOMContentLoaded',function(){hint(true);});}
try{window.parent.postMessage({type:'__et_picker_ready'},'*');}catch(err){}
window.addEventListener('message',function(e){if(!e.data||e.data.type!=='__et_pick_mode')return;setMode(!!e.data.enabled);});
document.addEventListener('mouseover',function(e){
  if(!on)return;var el=e.target;if(!el||el.nodeType!==1||el.id==='et-pick-box'||el.id==='et-pick-label')return;
  hovered=el;paint(hovered);
},true);
window.addEventListener('scroll',function(){if(on&&hovered)paint(hovered);},true);
document.addEventListener('click',function(e){
  if(!on)return;e.preventDefault();e.stopPropagation();
  var el=e.target;
  if(el&&el.nodeType===1&&el!==document.body&&el!==document.documentElement&&el.id!=='et-pick-box'&&el.id!=='et-pick-label'){
    var info={selector:buildSelector(el),tag:(el.tagName||'').toLowerCase(),role:el.getAttribute('role')||'',pageTitle:String(document.title||'').slice(0,120),text:String(el.innerText||el.textContent||'').replace(/\\s+/g,' ').trim().slice(0,200),html:String(el.outerHTML||'').slice(0,2000)};
    if(info.selector){try{window.parent.postMessage({type:'__et_picked',element:info},'*');}catch(err){}}
  }
  setMode(false);
},true);
})();</script>`;
      html = injectHtml(html, picker);
    }
    if (opts.injectFooter && opts.app?.ai_enabled !== 0) {
      const bridge = `<script data-easy-tutor-ai="1">(function(){var p=location.pathname.split("/");var i=p.indexOf("host");var base=(i>=0?p.slice(0,i+2).join("/"):location.pathname.replace(/[^/]*$/,""))+"/";async function chat(payload){var r=await fetch(base+"ai/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload||{})});var d=await r.json().catch(function(){return{};});if(!r.ok)throw new Error(d.message||d.error||"AI 请求失败");return d;}window.EasyTutorAI={chat:chat};window.aiChat=chat;})();</script>`;
      html = injectHtml(html, bridge);
    }
    if (opts.injectFooter && opts.app?.ai_notice !== 0) {
      const footer = '<footer data-ai-notice="1" style="padding:14px 16px;text-align:center;color:#66727e;font:12px/1.6 system-ui,-apple-system,\'PingFang SC\',sans-serif;border-top:1px solid rgba(128,128,128,.18);background:rgba(128,128,128,.04)">本应用由 AI 生成</footer>';
      html = injectHtml(html, footer);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(html);
  }
  return fileResponse(res, file);
}

function accessPasswords(app) {
  try {
    const rows = JSON.parse(app?.access_passwords || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function passwordValid(app, input) {
  if (!app?.access_locked) return true;
  const now = Date.now();
  return accessPasswords(app).some((p) => (
    p?.value && String(p.value) === String(input || '')
    && (!p.expiresAt || new Date(p.expiresAt).getTime() > now)
  ));
}

function cookieOf(req, name) {
  const raw = String(req.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      try { return decodeURIComponent(rest.join('=')); } catch { return rest.join('='); }
    }
  }
  return '';
}

function appAccessInput(req, app) {
  return String(req.query?.pwd || '') || cookieOf(req, `et_app_${app.id}`);
}

function grantAppAccess(res, app, pwd) {
  if (!pwd) return;
  res.setHeader(
    'Set-Cookie',
    `et_app_${app.id}=${encodeURIComponent(String(pwd))}; Path=/api/ai-apps/; HttpOnly; SameSite=Lax; Max-Age=86400`,
  );
}

/** 加锁应用的访问页：直接给一个输密码表单，提交后带 ?pwd= 重新请求。 */
function sendPasswordPage(req, res, error = '') {
  const action = String(req.originalUrl || req.url || '').split('?')[0];
  res.status(401).setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>需要访问密码</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f5f7;color:#18222d;font:15px/1.7 system-ui,-apple-system,"PingFang SC",sans-serif}.card{width:min(360px,88vw);padding:26px;border:1px solid #dce3e9;border-radius:14px;background:#fff;box-shadow:0 20px 50px -30px rgba(0,0,0,.4)}h1{margin:0 0 6px;font-size:18px}p{margin:0 0 16px;color:#5f6c79;font-size:13px}input{box-sizing:border-box;width:100%;height:40px;padding:0 12px;border:1px solid #dce3e9;border-radius:8px;font:inherit}button{margin-top:12px;width:100%;height:40px;border:0;border-radius:8px;background:#2c5f8a;color:#fff;font:inherit;font-weight:600;cursor:pointer}.err{margin:10px 0 0;color:#b1463a;font-size:12px}</style>
<div class="card"><h1>这个应用需要访问密码</h1><p>请输入管理员提供的密码后继续。</p><form method="get" action="${action.replace(/"/g, '&quot;')}"><input name="pwd" type="password" autofocus autocomplete="current-password" placeholder="访问密码"><button type="submit">进入应用</button></form>${error ? `<p class="err">${error}</p>` : ''}</div>`);
}

/* ---------------- 封面 / Logo / 分享背景 ---------------- */
const IMAGE_KINDS = {
  cover: { column: 'cover_file', label: '封面' },
  logo: { column: 'logo_file', label: 'Logo' },
  share: { column: 'share_file', label: '分享背景' },
};
const IMAGE_TYPES = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

function assetDir(appId) {
  const dir = path.join(paths.AI_APPS_DIR, String(appId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function removeAssetFile(appId, filename) {
  const name = path.basename(String(filename || ''));
  if (!name || name !== filename) return;
  try { fs.unlinkSync(path.join(assetDir(appId), name)); } catch { /* 不存在的旧文件忽略 */ }
}

/** 图片头校验：只接受真实图片字节，不信任浏览器声明的 Content-Type。 */
function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}

function imageMimeOf(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return Object.entries(IMAGE_TYPES).find(([, suffix]) => suffix === ext)?.[0] || 'application/octet-stream';
}

r.post(
  '/:id/cover',
  auth,
  requireParent,
  express.raw({ type: () => true, limit: '3mb' }),
  (req, res) => {
    const app = findAiApp(req.params.id);
    if (!app) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
    const kindKey = String(req.query.kind || req.body?.kind || 'cover');
    const meta = IMAGE_KINDS[kindKey];
    if (!meta) return res.status(400).json({ error: 'bad_request', message: '不支持的图片类型' });
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf || !buf.length) return res.status(400).json({ error: 'bad_request', message: '请选择图片文件' });
    if (buf.length > 2 * 1024 * 1024) {
      return res.status(400).json({ error: 'bad_request', message: '图片请控制在 2MB 以内' });
    }
    const mime = sniffImage(buf);
    if (!mime) return res.status(400).json({ error: 'bad_request', message: '只支持 png / jpg / webp / gif 图片' });
    const ext = IMAGE_TYPES[mime];
    const dir = assetDir(app.id);
    const filename = `${kindKey}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(dir, filename), buf);
    removeAssetFile(app.id, app[meta.column]);
    db.prepare(`UPDATE ai_apps SET ${meta.column}=?, updated_at=? WHERE id=?`)
      .run(filename, nowIso(), app.id);
    logEvent({ actor: 'parent', type: 'ai_app.cover', payload: { appId: app.id, kind: kindKey, bytes: buf.length } });
    res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)));
  },
);

r.delete('/:id/cover', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const meta = IMAGE_KINDS[String(req.query.kind || 'cover')];
  if (!meta) return res.status(400).json({ error: 'bad_request', message: '不支持的图片类型' });
  removeAssetFile(app.id, app[meta.column]);
  db.prepare(`UPDATE ai_apps SET ${meta.column}='', updated_at=? WHERE id=?`).run(nowIso(), app.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)));
});

/** 模型出设计 JSON（封面/Logo/分享背景），前端用 canvas 画成 PNG 再走封面上传。 */
r.post('/:id/cover/design', auth, requireParent, async (req, res, next) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const kind = ['cover', 'logo', 'share'].includes(String(req.body?.kind)) ? String(req.body.kind) : 'cover';
  try {
    const design = await generateCoverDesign(app, {
      kind,
      prompt: String(req.body?.prompt || '').slice(0, 300),
      palette: req.body?.palette || null,
    });
    res.json({ design });
  } catch (e) {
    e.status = e.status || 502;
    next(e);
  }
});

/** 图片走路径里的 token（<img> 带不了 Authorization），与预览/孩子端托管同一套会话解析。 */
r.get('/:id/asset/:kind/:token', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (session.role === 'learner' && (!app.learner_visible || app.status !== 'online' || app.access_locked)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  const meta = IMAGE_KINDS[String(req.params.kind || '')];
  if (!meta) return res.status(404).json({ error: 'not_found' });
  const filename = app[meta.column] || '';
  if (!filename) return res.status(404).json({ error: 'not_found' });
  const full = path.join(paths.AI_APPS_DIR, app.id, path.basename(filename));
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Content-Type', imageMimeOf(filename));
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(full);
});

/* ---------------- 后台：分组 ---------------- */
r.get('/', auth, requireParent, (req, res) => {
  const groups = db.prepare('SELECT * FROM ai_app_groups ORDER BY sort, created_at').all()
    .map((g) => ({ id: g.id, name: g.name, sort: g.sort }));
  const apps = db.prepare('SELECT * FROM ai_apps ORDER BY updated_at DESC').all()
    .map(appSummaryRow).map(withGenerating);
  res.json({ groups, apps });
});

r.post('/groups', auth, requireParent, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '分组名称不能为空' });
  if (db.prepare('SELECT 1 FROM ai_app_groups WHERE name=?').get(name)) {
    return res.status(400).json({ error: 'bad_request', message: '已有同名分组' });
  }
  const id = uid('ag_');
  const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM ai_app_groups').get().s || 0) + 1;
  db.prepare('INSERT INTO ai_app_groups(id,name,sort,created_at) VALUES(?,?,?,?)').run(id, name, sort, nowIso());
  res.status(201).json({ id, name, sort });
});

r.patch('/groups/:groupId', auth, requireParent, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '分组名称不能为空' });
  const cur = db.prepare('SELECT * FROM ai_app_groups WHERE id=?').get(req.params.groupId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  db.prepare('UPDATE ai_app_groups SET name=? WHERE id=?').run(name, cur.id);
  res.json({ id: cur.id, name, sort: cur.sort });
});

r.delete('/groups/:groupId', auth, requireParent, (req, res) => {
  db.prepare('UPDATE ai_apps SET group_id=NULL WHERE group_id=?').run(req.params.groupId);
  db.prepare('DELETE FROM ai_app_groups WHERE id=?').run(req.params.groupId);
  res.json({ ok: true });
});

r.put('/groups/order', auth, requireParent, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  ids.forEach((id, i) => db.prepare('UPDATE ai_app_groups SET sort=? WHERE id=?').run(i + 1, String(id)));
  res.json({ ok: true });
});

/* ---------------- 后台：模型配置（与应用页共用全局模型设置） ---------------- */
r.get('/llm-config', auth, requireParent, (req, res) => {
  res.json(getLlmSettings());
});

r.put('/llm-config', auth, requireParent, (req, res) => {
  try { res.json(saveLlmSettings(req.body || {})); }
  catch (e) { res.status(e.status || 400).json({ error: 'bad_request', message: e.message }); }
});

r.post('/llm-config/test', auth, requireParent, async (req, res) => {
  try { res.json(await testLlmProvider(req.body || {})); }
  catch (e) { res.status(e.status || 400).json({ error: 'test_failed', message: e.message }); }
});

r.get('/skills', auth, requireParent, (req, res) => {
  let rows = [];
  try {
    rows = db.prepare(
      "SELECT id,name,profession,description,type,subject,stage,status FROM agent_definitions WHERE status='active' ORDER BY subject, name",
    ).all();
  } catch { rows = []; }
  res.json({
    skills: rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description || '',
      profession: row.profession || '',
      type: row.type || '',
      subject: row.subject || '',
      stage: row.stage || 'all',
      enabled: true,
    })),
  });
});

r.get('/export-batch', auth, requireParent, (req, res) => {
  const withData = ['1', 'true', 'yes'].includes(String(req.query?.withData || req.query?.data || '').toLowerCase());
  const apps = db.prepare('SELECT * FROM ai_apps ORDER BY updated_at DESC').all()
    .map((row) => appBundleOf(row, { withData }));
  res.json({ kind: 'easy-tutor-ai-app-batch', version: 1, exportedAt: nowIso(), apps });
});

/* ---------------- 后台：应用 ---------------- */
r.post('/', auth, requireParent, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '应用名称不能为空' });
  const description = String(req.body?.description || '').trim().slice(0, 300);
  const groupId = req.body?.groupId ? String(req.body.groupId) : null;
  if (groupId && !db.prepare('SELECT 1 FROM ai_app_groups WHERE id=?').get(groupId)) {
    return res.status(400).json({ error: 'bad_request', message: '分组不存在' });
  }
  const id = uid('app_');
  const slug = uniqueSlug(req.body?.slug || '');
  const providerId = String(req.body?.providerId || '').slice(0, 64);
  const model = String(req.body?.model || '').slice(0, 160);
  const thinkingLevel = thinkingOf(req.body?.thinkingLevel, 'medium');
  const learnerVisible = req.body?.learnerVisible === true ? 1 : 0;
  const now = nowIso();
  db.prepare(
    `INSERT INTO ai_apps(id,group_id,name,slug,description,status,learner_visible,provider_id,model,thinking_level,current_version_id,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, groupId, name, slug, description, 'draft', learnerVisible, providerId, model, thinkingLevel, '', now, now);
  logEvent({ actor: 'parent', type: 'ai_app.create', payload: { appId: id, name } });
  res.status(201).json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(id)));
});

r.patch('/:id', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const name = req.body?.name != null ? String(req.body.name).trim().slice(0, 60) : cur.name;
  if (!name) return res.status(400).json({ error: 'bad_request', message: '应用名称不能为空' });
  const description = req.body?.description != null ? String(req.body.description).trim().slice(0, 300) : cur.description;
  const groupId = req.body?.groupId !== undefined ? (req.body.groupId ? String(req.body.groupId) : null) : cur.group_id;
  if (groupId && !db.prepare('SELECT 1 FROM ai_app_groups WHERE id=?').get(groupId)) {
    return res.status(400).json({ error: 'bad_request', message: '分组不存在' });
  }
  const learnerVisible = req.body?.learnerVisible !== undefined ? (req.body.learnerVisible ? 1 : 0) : cur.learner_visible;
  const providerId = req.body?.providerId !== undefined ? String(req.body.providerId).slice(0, 64) : cur.provider_id;
  const model = req.body?.model !== undefined ? String(req.body.model).slice(0, 160) : cur.model;
  const thinkingLevel = req.body?.thinkingLevel !== undefined
    ? thinkingOf(req.body.thinkingLevel, cur.thinking_level || 'medium')
    : (cur.thinking_level || 'medium');
  db.prepare(
    `UPDATE ai_apps SET name=?, description=?, group_id=?, learner_visible=?, provider_id=?, model=?, thinking_level=?, updated_at=?
      WHERE id=?`,
  ).run(name, description, groupId, learnerVisible, providerId, model, thinkingLevel, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

/* ---------------- 后台：单字段管理（创建时间 / 地址 / 会话） ---------------- */
r.put('/:id/started-at', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  let startedAt = '';
  if (req.body?.startedAt) {
    const d = new Date(String(req.body.startedAt));
    if (Number.isNaN(d.getTime())) {
      return res.status(400).json({ error: 'bad_request', message: '创建时间格式不正确' });
    }
    startedAt = d.toISOString();
  }
  db.prepare('UPDATE ai_apps SET started_at=?, updated_at=? WHERE id=?').run(startedAt, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

r.put('/:id/slug', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const raw = String(req.body?.slug || '').trim().toLowerCase();
  if (raw && !/^[a-z0-9][a-z0-9-]{1,40}$/.test(raw)) {
    return res.status(400).json({ error: 'bad_request', message: '地址只能用 2-41 位小写字母、数字、连字符，且以字母或数字开头' });
  }
  const slug = uniqueSlug(raw || cur.slug, cur.id);
  db.prepare('UPDATE ai_apps SET slug=?, updated_at=? WHERE id=?').run(slug, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

/** 加锁 / 解锁：加锁时没有密码会自动生成一个 6 位密码返回给前端展示。 */
r.put('/:id/access', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const locked = req.body?.locked ? 1 : 0;
  let passwords = accessPasswords(cur);
  let generatedPassword = '';
  if (locked && !passwords.length) {
    generatedPassword = crypto.randomBytes(3).toString('hex');
    passwords = [{ id: uid('pwd_'), value: generatedPassword, label: '自动生成', expiresAt: null }];
  }
  db.prepare('UPDATE ai_apps SET access_locked=?, access_passwords=?, updated_at=? WHERE id=?')
    .run(locked, JSON.stringify(passwords), nowIso(), cur.id);
  res.json({
    app: appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)),
    generatedPassword,
  });
});

/** 整批保存访问密码（管理密码弹窗）。 */
r.put('/:id/passwords', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const rows = Array.isArray(req.body?.passwords) ? req.body.passwords.slice(0, 30) : [];
  const passwords = rows.map((p) => ({
    id: String(p?.id || uid('pwd_')).slice(0, 40),
    value: String(p?.value || '').trim().slice(0, 80),
    label: String(p?.label || '').trim().slice(0, 40),
    expiresAt: p?.expiresAt ? String(p.expiresAt) : null,
  })).filter((p) => p.value);
  db.prepare('UPDATE ai_apps SET access_passwords=?, updated_at=? WHERE id=?')
    .run(JSON.stringify(passwords), nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

r.put('/:id/ai-notice', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const enabled = req.body?.enabled !== false ? 1 : 0;
  db.prepare('UPDATE ai_apps SET ai_notice=?, updated_at=? WHERE id=?').run(enabled, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

/** 应用内 AI 能力开关：关掉后托管页里的 ai/chat 返回 404。 */
r.put('/:id/ai', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const enabled = req.body?.enabled !== false ? 1 : 0;
  db.prepare('UPDATE ai_apps SET ai_enabled=?, updated_at=? WHERE id=?').run(enabled, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

/** 开启新会话：旧对话保留在库里，但不再参与上下文与页面展示。 */
r.post('/:id/new-session', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const sessionId = uid('sess_');
  db.prepare('UPDATE ai_apps SET session_id=?, updated_at=? WHERE id=?').run(sessionId, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

/** 估算当前会话上下文：消息 + 应用文件 + 系统提示，给前端显示用量与明细。 */
function appContextUsage(app) {
  const sessionId = app.session_id || '';
  const rows = db.prepare(
    'SELECT role,content FROM ai_app_messages WHERE app_id=? AND session_id=? ORDER BY created_at DESC LIMIT 30',
  ).all(app.id, sessionId).reverse();
  const version = latestVersion(app.id);
  const files = filesOfVersion(version);
  const conversationChars = rows.reduce((sum, m) => sum + modelMessageText(m.content).length, 0);
  const fileBytes = files.reduce((sum, f) => sum + Buffer.byteLength(f.content || ''), 0);
  const conversationTokens = Math.ceil(conversationChars / 2.2);
  const fileTokens = Math.ceil(fileBytes / 4);
  const systemTokens = 1800;
  const tokens = conversationTokens + fileTokens + systemTokens;
  const contextWindow = 128000;
  const percent = Math.min(100, Math.round((tokens / contextWindow) * 100));
  const rowsBreakdown = [
    { key: 'messages', label: '消息', tokens: conversationTokens },
    { key: 'files', label: '应用文件', tokens: fileTokens },
    { key: 'system', label: '系统提示词', tokens: systemTokens },
  ].map((row) => ({ ...row, percent: tokens > 0 ? (row.tokens / tokens) * 100 : 0 }));
  return { tokens, contextWindow, percent, breakdown: rowsBreakdown, cacheHitRate: null };
}

r.get('/:id/context', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  res.json({ usage: appContextUsage(app), generating: generatingApps.has(app.id) });
});

/** 手动压缩：把当前会话压成确定性摘要，后续只带摘要 + 最近几条消息。 */
r.post('/:id/context/compact', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (generatingApps.has(app.id)) {
    return res.status(400).json({ error: 'compact_failed', message: '正在生成中，等这一轮结束再压缩' });
  }
  const sessionId = app.session_id || '';
  const rows = db.prepare(
    'SELECT role,content,created_at FROM ai_app_messages WHERE app_id=? AND session_id=? ORDER BY created_at ASC',
  ).all(app.id, sessionId);
  if (!rows.length) {
    return res.status(400).json({ error: 'compact_failed', message: '还没有会话可压缩：先发一条消息让它建立会话' });
  }
  const firstUser = rows.find((m) => m.role === 'user');
  const lastUser = [...rows].reverse().find((m) => m.role === 'user');
  const lastAssistant = [...rows].reverse().find((m) => m.role === 'assistant');
  const summary = [
    `本会话共 ${rows.length} 条消息。`,
    app.goal ? `会话目标：${app.goal}。` : '',
    firstUser ? `最早问题：${modelMessageText(firstUser.content).slice(0, 160)}` : '',
    lastUser && lastUser !== firstUser ? `最近问题：${modelMessageText(lastUser.content).slice(0, 160)}` : '',
    lastAssistant ? `最近回复：${String(lastAssistant.content).slice(0, 240)}` : '',
  ].filter(Boolean).join('');
  db.prepare('UPDATE ai_apps SET context_summary=?, updated_at=? WHERE id=?')
    .run(summary.slice(0, 2000), nowIso(), app.id);
  res.json({ ok: true, summary, usage: appContextUsage(findAiApp(app.id)) });
});

r.put('/:id/goal', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const goal = String(req.body?.goal || '').trim().slice(0, 500);
  db.prepare('UPDATE ai_apps SET goal=?, updated_at=? WHERE id=?').run(goal, nowIso(), app.id);
  res.json(appSummaryRow(findAiApp(app.id)));
});

r.post('/:id/stop', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const stopped = abortAppAgent(app.id);
  res.json({ ok: true, stopped });
});

r.get('/:id/preview-ticket', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const versionId = String(req.query.versionId || app.current_version_id || '');
  if (!versionId) return res.status(400).json({ error: 'bad_request', message: '还没有可预览的版本' });
  const version = db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(versionId, app.id);
  if (!version) return res.status(404).json({ error: 'not_found', message: '版本不存在' });
  const token = String(req.token || '');
  res.json({
    url: `/api/ai-apps/${app.id}/preview/${version.id}/${encodeURIComponent(token)}/`,
    expiresAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
  });
});

r.post('/:id/btw', auth, requireParent, async (req, res, next) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const question = String(req.body?.question || '').trim().slice(0, 4000);
  if (!question) return res.status(400).json({ error: 'bad_request', message: '问题不能为空' });
  try {
    const system = [
      '你是易生花工作台里的「顺便一问」助手：这是与当前生成任务无关的独立提问，直接、简洁地回答。',
      app.goal ? `当前应用目标（仅供背景参考）：${app.goal}` : '',
    ].filter(Boolean).join('\n');
    const answer = await chat({
      system,
      user: question,
      temperature: 0.4,
      timeoutMs: 60000,
      providerId: app.provider_id || '',
      modelId: app.model || '',
      trace: { feature: 'btw', scope: 'app', refId: app.id, refTitle: app.name, meta: { appId: app.id } },
    });
    if (!answer) throw Object.assign(new Error('当前没有可用的大模型'), { status: 503 });
    res.json({ answer });
  } catch (e) { next(e); }
});

r.get('/:id/conversation-stats', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const row = db.prepare(
    `SELECT COUNT(*) AS c, COALESCE(SUM(LENGTH(content)),0) AS bytes,
            MIN(created_at) AS first_at, MAX(created_at) AS last_at
       FROM ai_app_messages WHERE app_id=?`,
  ).get(cur.id);
  res.json({
    messages: { count: Number(row?.c) || 0, bytes: Number(row?.bytes) || 0 },
    attachments: { count: 0, bytes: 0 },
    firstAt: row?.first_at || null,
    lastAt: row?.last_at || null,
    sessionId: cur.session_id || '',
  });
});

r.delete('/:id/messages', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const beforeRaw = String(req.query.before || '').trim();
  let info;
  if (beforeRaw) {
    const d = new Date(beforeRaw);
    if (Number.isNaN(d.getTime())) {
      return res.status(400).json({ error: 'bad_request', message: '日期格式不正确' });
    }
    info = db.prepare('DELETE FROM ai_app_messages WHERE app_id=? AND created_at<?').run(cur.id, d.toISOString());
  } else {
    info = db.prepare('DELETE FROM ai_app_messages WHERE app_id=?').run(cur.id);
  }
  logEvent({ actor: 'parent', type: 'ai_app.messages.clear', payload: { appId: cur.id, deleted: Number(info.changes) || 0 } });
  res.json({ ok: true, deleted: Number(info.changes) || 0 });
});

r.delete('/:id', auth, requireParent, (req, res) => {
  const cur = findAiApp(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  // 封面/Logo/分享图跟着应用一起清掉
  for (const meta of Object.values(IMAGE_KINDS)) removeAssetFile(cur.id, cur[meta.column]);
  try { fs.rmSync(path.join(paths.AI_APPS_DIR, cur.id), { recursive: true, force: true }); } catch { /* 忽略 */ }
  db.prepare('DELETE FROM ai_apps WHERE id=?').run(cur.id);
  logEvent({ actor: 'parent', type: 'ai_app.delete', payload: { appId: cur.id, name: cur.name } });
  res.json({ ok: true });
});

r.get('/:id', auth, requireParent, (req, res) => {
  const row = findAiApp(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  res.json({ app: withGenerating(appSummaryRow(row)), versions: versionsFor(row.id) });
});

r.get('/:id/messages', auth, requireParent, (req, res) => {
  const row = findAiApp(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const sessionId = row.session_id || '';
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 30));
  const before = String(req.query.before || '').trim();
  const rows = before
    ? db.prepare(
      'SELECT * FROM ai_app_messages WHERE app_id=? AND session_id=? AND created_at<? ORDER BY created_at DESC LIMIT ?',
    ).all(row.id, sessionId, before, limit + 1)
    : db.prepare(
      'SELECT * FROM ai_app_messages WHERE app_id=? AND session_id=? ORDER BY created_at DESC LIMIT ?',
    ).all(row.id, sessionId, limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  const messages = page.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    versionId: m.version_id,
    tools: (() => {
      try { return JSON.parse(m.tools || '[]'); } catch { return []; }
    })(),
    createdAt: m.created_at,
  }));
  res.json({ messages, sessionId, hasMore });
});

/* ---------------- 后台：生成对话 ---------------- */
/**
 * 跑一轮应用对话。JSON 接口与 SSE 接口共用这套逻辑：
 * onDelta 收到模型增量文本，onTool 收到工具开始/结束，onReset 用来清掉失败前已吐出的半截内容。
 */
async function runAppChatRound({
  app, message, displayMessage = '', skillIds = [], tenantId = '', onDelta = null, onTool = null, onReset = null,
}) {
  const appliedSkills = resolveChatSkills({
    tenantId,
    skillIds: normalizeSkillIds(skillIds),
  });
  const appliedSkillBlock = skillPromptBlock(appliedSkills);

  const userId = uid('am_');
  const now = nowIso();
  const sessionId = app.session_id || '';
  db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,tools,session_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(userId, app.id, 'user', String(displayMessage || message).slice(0, 20000), '', '[]', sessionId, now);

  const contextSummary = String(app.context_summary || '').slice(0, 2000);
  const historyLimit = contextSummary ? 6 : 14;
  const history = db.prepare(
    'SELECT role,content FROM ai_app_messages WHERE app_id=? AND session_id=? AND role IN (\'user\',\'assistant\') ORDER BY created_at DESC LIMIT ?',
  ).all(app.id, sessionId, historyLimit).reverse()
    .map((item) => ({ ...item, content: modelMessageText(item.content) }));
  const prev = latestVersion(app.id);
  const prevFiles = filesOfVersion(prev);
  const fileText = prevFiles.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, 100000);
  const transcript = [
    contextSummary ? `会话摘要：${contextSummary}` : '',
    ...history.map((m) => `${m.role === 'user' ? '管理员' : '助手'}：${m.content}`),
  ].filter(Boolean).join('\n');
  const aiAbility = app.ai_enabled === 0
    ? 'AI 能力已关闭：不要生成任何 EasyTutorAI / ai/chat 调用，也不要在界面上放 AI 对话或生成入口。'
    : 'AI 能力已开启：应用内需要 AI 对话或生成时，调用 window.EasyTutorAI.chat({ messages:[{role:"user",content:"…"}], system:"可选的角色说明" })，返回 { text }。只在真正需要时调用，不要伪造调用结果。';
  const system = `你是一个面向家庭学习场景的前端应用生成器。根据管理员需求，创建或修改一个可直接在浏览器运行的小应用。
只输出一个 JSON 对象，不要 Markdown 代码围栏，不要输出 JSON 之外的文字。
JSON 格式：{"reply":"给管理员看的简短说明","files":[{"path":"index.html","content":"完整 HTML"}]}
规则：
- 必须包含 index.html，可从 index.html 使用相对路径引用 style.css、script.js 等。
- 最多 24 个文件，单文件不超过 300KB，总大小不超过 3MB。
- 只使用原生 HTML/CSS/JavaScript，不依赖 npm、构建工具或后端接口。
- 不访问外网 API；图片可用内联 SVG 或 CSS 绘制。
- 界面使用中文，适合孩子使用；不要使用 emoji，图标用简单 SVG 或 CSS。
- 适配手机、平板和电脑；同时支持浅色和深色系统主题。
- 若用户只是提问或讨论，不改文件，files 返回空数组。
- 回复要具体、简洁。
- ${aiAbility}${appliedSkillBlock ? `

【本轮附加技能】
${appliedSkillBlock}` : ''}`;
  const user = `应用名称：${app.name}\n应用简介：${app.description || '（暂无）'}${app.goal ? `\n应用目标：${app.goal}` : ''}\n\n当前文件：\n${fileText || '（还没有文件）'}\n\n最近对话：\n${transcript || '（无）'}\n\n本次需求：\n${message}`;

  // 第一优先：PI Agent（工具 + 自检 + 多轮修改，可流出 token）。失败再回退单次调用。
  let piOut = null;
  let piRun = null;
  /** 记录已经流给前端的正文与工具，生成失败时把这段内容落库，避免消息卡片凭空消失。 */
  let streamedText = '';
  const capturedTools = [];
  const trackDelta = (text, full) => {
    if (full != null) streamedText = String(full);
    else if (text) streamedText += String(text);
    try { onDelta?.(text, full); } catch { /* SSE 断流忽略 */ }
  };
  const trackTool = (tool) => {
    if (tool?.id) {
      const index = capturedTools.findIndex((item) => item.id === tool.id);
      if (index < 0) capturedTools.push({ ...tool });
      else capturedTools[index] = { ...capturedTools[index], ...tool };
    }
    try { onTool?.(tool); } catch { /* SSE 断流忽略 */ }
  };

  let assistantSaved = false;
  try {
    try {
      piRun = createRun({
        runtime: 'pi',
        capability: 'app.generate',
        space: db === getSchoolDb() ? 'school' : 'family',
        input: { appId: app.id, message },
        traceId: uid('trace_'),
        providerId: app.provider_id || '',
      });
      piOut = await runAppAgent({
        app,
        message,
        history: history.slice(0, -1),
        previousFiles: prevFiles,
        runId: piRun.id,
        thinkingLevel: app.thinking_level || 'medium',
        extraSystem: [appliedSkillBlock ? `【本轮附加技能】
${appliedSkillBlock}` : '', aiAbility].filter(Boolean).join('\n\n'),
        onDelta: trackDelta,
        onTool: trackTool,
      });
      finishRun(piRun.id, {
        status: 'done',
        output: { reply: piOut.reply, files: piOut.files.length, turns: piOut.turns || 0 },
      });
    } catch (e) {
      if (piRun) finishRun(piRun.id, { status: 'failed', error: e.message || 'PI 生成失败' });
      console.warn(`[ai-apps] PI 生成失败，回退单次调用: ${e.message}`);
      // 先保留已经流出的正文，等回退成功再重置；回退也失败时前端不会突然清空。
    }

    let out;
    if (piOut) {
      out = { reply: piOut.reply, files: piOut.files, tools: piOut.tools || [] };
    } else {
      const text = await chat({
        system,
        user,
        temperature: 0.25,
        timeoutMs: 180000,
        providerId: app.provider_id,
        modelId: app.model,
        trace: {
          feature: 'app',
          scope: 'app',
          refId: app.id,
          refTitle: app.name,
          meta: { appId: app.id, providerId: app.provider_id || '', model: app.model || '' },
        },
      });
      if (!text) throw new Error('当前没有可用的大模型，请先在「大模型设置」中完成配置');
      out = { ...parseGeneration(text), tools: [] };
      // 回退成功后再清掉 PI 留下的半截内容，换成完整回复。
      try { onReset?.(); } catch { /* SSE 断流忽略 */ }
      trackDelta(out.reply, out.reply);
    }

    let version = null;
    if (out.files.length) {
      const hash = hashFiles(out.files);
      const prevHash = prev ? hashFiles(prevFiles) : '';
      if (hash !== prevHash) {
        const versionNo = Number(prev?.version_no || 0) + 1;
        const versionId = uid('av_');
        const model = app.model || modelStatus().model || '';
        db.prepare(
          `INSERT INTO ai_app_versions(id,app_id,version_no,files,reply,model,created_at)
           VALUES(?,?,?,?,?,?,?)`,
        ).run(versionId, app.id, versionNo, JSON.stringify(out.files), out.reply, model, nowIso());
        version = { id: versionId, versionNo, fileCount: out.files.length, reply: out.reply, model };
      }
    }
    const assistantId = uid('am_');
    const tools = Array.isArray(out.tools) ? out.tools : [];
    const createdAt = nowIso();
    db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,tools,session_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(assistantId, app.id, 'assistant', out.reply, version?.id || '', JSON.stringify(tools), sessionId, createdAt);
    db.prepare('UPDATE ai_apps SET updated_at=? WHERE id=?').run(nowIso(), app.id);
    assistantSaved = true;
    return {
      reply: out.reply,
      version,
      message: {
        id: assistantId, role: 'assistant', content: out.reply, versionId: version?.id || '', tools, createdAt,
      },
      app: appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)),
    };
  } catch (e) {
    if (!assistantSaved) {
      const reason = String(e?.message || '生成失败');
      const partial = streamedText.trim();
      const content = partial
        ? `${partial}\n\n（本轮生成中断：${reason}。以上保留了中断前已显示的内容，可以稍后重试。）`
        : `本轮生成中断：${reason}。可以稍后重试。`;
      try {
        db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,tools,session_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
          .run(uid('am_'), app.id, 'assistant', content.slice(0, 20000), '', JSON.stringify(capturedTools), sessionId, nowIso());
        db.prepare('UPDATE ai_apps SET updated_at=? WHERE id=?').run(nowIso(), app.id);
      } catch { /* 失败记录也写不进去时，至少保留原始错误 */ }
    }
    console.warn(`[ai-apps] 应用生成失败 app=${app.id}: ${e?.message || e}`);
    throw e;
  }
}

r.post('/:id/chat', auth, requireParent, async (req, res, next) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const message = String(req.body?.message || '').trim().slice(0, 20000);
  if (!message) return res.status(400).json({ error: 'bad_request', message: '请输入应用需求' });
  generatingApps.add(app.id);
  try {
    const out = await runAppChatRound({
      app,
      message,
      displayMessage: req.body?.display,
      skillIds: req.body?.skillIds,
      tenantId: tenantOf(req),
    });
    res.json(out);
  } catch (e) {
    e.status = e.status || 502;
    next(e);
  } finally {
    generatingApps.delete(app.id);
  }
});

/** SSE：模型每吐一段就发一条 delta，最后发 version/done；前端据此逐字渲染。 */
r.post('/:id/chat/stream', auth, requireParent, async (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const message = String(req.body?.message || '').trim().slice(0, 20000);
  if (!message) return res.status(400).json({ error: 'bad_request', message: '请输入应用需求' });

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  let closed = false;
  /* 注意听 res 的 close，不能听 req：POST 的请求体读完后 req 也会 close，
     那会让整个 SSE 通道误判为断开、所有事件被静默丢掉。 */
  res.on('close', () => { closed = true; });
  const send = (event, data) => {
    if (closed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const ping = setInterval(() => send('ping', { at: Date.now() }), 15000);
  generatingApps.add(app.id);

  try {
    const out = await runAppChatRound({
      app,
      message,
      displayMessage: req.body?.display,
      skillIds: req.body?.skillIds,
      tenantId: tenantOf(req),
      onDelta: (text, full) => send('delta', { text, full }),
      onTool: (tool) => send('tool', tool),
      onReset: () => send('delta', { reset: true }),
    });
    send('done', out);
  } catch (e) {
    send('error', { message: e.message || '生成失败' });
  } finally {
    generatingApps.delete(app.id);
    clearInterval(ping);
    if (!closed) res.end();
  }
});

/* ---------------- 后台：版本 / 部署 / 预览 ---------------- */
r.get('/:id/versions', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  res.json({ versions: versionsFor(app.id), deployedId: app.current_version_id || null });
});

/** 以最新版本为起点复制一份，作为新的回滚点（当前生成逻辑仍写最新版本）。 */
r.post('/:id/versions', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const latest = latestVersion(app.id);
  if (!latest) return res.status(400).json({ error: 'bad_request', message: '还没有可复制的版本' });
  const versionNo = Number(latest.version_no) + 1;
  const versionId = uid('av_');
  db.prepare(
    `INSERT INTO ai_app_versions(id,app_id,version_no,files,reply,model,created_at)
     VALUES(?,?,?,?,?,?,?)`,
  ).run(versionId, app.id, versionNo, latest.files, `复制自 v${latest.version_no}`, latest.model || '', nowIso());
  db.prepare('UPDATE ai_apps SET updated_at=? WHERE id=?').run(nowIso(), app.id);
  res.status(201).json({ versions: versionsFor(app.id), versionId });
});

r.delete('/:id/versions/:versionId', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?')
    .get(req.params.versionId, app.id);
  if (!version) return res.status(404).json({ error: 'not_found', message: '版本不存在' });
  if (version.id === app.current_version_id) {
    return res.status(400).json({ error: 'bad_request', message: '线上正在用的版本不能删除' });
  }
  db.prepare('DELETE FROM ai_app_versions WHERE id=?').run(version.id);
  db.prepare('UPDATE ai_apps SET updated_at=? WHERE id=?').run(nowIso(), app.id);
  res.json({ versions: versionsFor(app.id) });
});

r.post('/:id/deploy', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const versionId = String(req.body?.versionId || app.current_version_id || '');
  let version = versionId
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(versionId, app.id)
    : latestVersion(app.id);
  if (!version) return res.status(400).json({ error: 'bad_request', message: '还没有可部署的版本' });
  db.prepare('UPDATE ai_apps SET status=?, current_version_id=?, updated_at=? WHERE id=?')
    .run('online', version.id, nowIso(), app.id);
  logEvent({ actor: 'parent', type: 'ai_app.deploy', payload: { appId: app.id, versionId: version.id } });
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)));
});

r.post('/:id/offline', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  db.prepare('UPDATE ai_apps SET status=?, updated_at=? WHERE id=?').run('offline', nowIso(), app.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)));
});

r.get('/:id/file', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = req.query.versionId
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(String(req.query.versionId), app.id)
    : latestVersion(app.id);
  if (!version) return res.status(404).json({ error: 'not_found' });
  const file = findFile(filesOfVersion(version), String(req.query.path || 'index.html'));
  if (!file) return res.status(404).json({ error: 'not_found' });
  res.json({ path: file.path, content: file.content, versionNo: version.version_no });
});

/* ---------------- 迁移：导出 / 导入 ---------------- */
function appBundleOf(app, { withData = false } = {}) {
  const rows = db.prepare('SELECT * FROM ai_app_versions WHERE app_id=? ORDER BY version_no').all(app.id);
  const versionNoById = new Map(rows.map((v) => [v.id, Number(v.version_no)]));
  const versions = rows.map((v) => ({
    versionNo: Number(v.version_no),
    files: filesOfVersion(v),
    reply: v.reply || '',
    model: v.model || '',
    createdAt: v.created_at,
  }));
  const messages = withData
    ? db.prepare('SELECT * FROM ai_app_messages WHERE app_id=? ORDER BY created_at').all(app.id).map((m) => {
        let tools = [];
        try { tools = JSON.parse(m.tools || '[]'); } catch { tools = []; }
        return {
          role: m.role,
          content: m.content,
          versionNo: versionNoById.get(m.version_id) || null,
          tools,
          createdAt: m.created_at,
        };
      })
    : [];
  return {
    kind: withData ? 'easy-tutor-ai-app-data' : 'easy-tutor-ai-app',
    version: 1,
    exportedAt: nowIso(),
    app: {
      name: app.name,
      slug: app.slug,
      description: app.description || '',
      status: app.status,
      learnerVisible: Boolean(app.learner_visible),
      providerId: app.provider_id || '',
      model: app.model || '',
      thinkingLevel: app.thinking_level || 'medium',
      currentVersionNo: versionNoById.get(app.current_version_id) || null,
      startedAt: app.started_at || null,
      aiEnabled: app.ai_enabled !== 0,
      aiNotice: app.ai_notice !== 0,
    },
    versions,
    messages,
  };
}

r.get('/:id/export', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const withData = ['1', 'true', 'yes'].includes(String(req.query.data || '').toLowerCase());
  const bundle = appBundleOf(app, { withData });
  const safeName = String(app.name || 'ai-app').replace(/[\\/:*?"<>|\n\r]+/g, '-').slice(0, 40);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(safeName)}.json"`);
  res.json(bundle);
});

r.post('/:id/import-data', auth, requireParent, (req, res) => {
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const bundle = req.body?.bundle && typeof req.body.bundle === 'object' ? req.body.bundle : req.body;
  const messages = Array.isArray(bundle?.messages) ? bundle.messages : [];
  if (!messages.length) {
    return res.status(400).json({ error: 'bad_request', message: '导入文件里没有对话数据' });
  }
  const versions = db.prepare('SELECT id,version_no FROM ai_app_versions WHERE app_id=?').all(app.id);
  const idByNo = new Map(versions.map((v) => [Number(v.version_no), v.id]));
  const sessionId = app.session_id || '';
  db.prepare('DELETE FROM ai_app_messages WHERE app_id=?').run(app.id);
  let imported = 0;
  for (const m of messages.slice(0, 5000)) {
    const role = m?.role === 'assistant' ? 'assistant' : m?.role === 'user' ? 'user' : '';
    const content = String(m?.content || '').slice(0, 100000);
    if (!role || !content) continue;
    db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,tools,session_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(
        uid('am_'),
        app.id,
        role,
        content,
        m?.versionNo ? (idByNo.get(Number(m.versionNo)) || '') : '',
        JSON.stringify(Array.isArray(m?.tools) ? m.tools : []),
        sessionId,
        m?.createdAt ? String(m.createdAt) : nowIso(),
      );
    imported += 1;
  }
  db.prepare('UPDATE ai_apps SET updated_at=? WHERE id=?').run(nowIso(), app.id);
  res.json({ ok: true, imported });
});

/** 从应用包恢复为一个新应用（左栏「+ 新应用 → 导入 AI 应用包」）。 */
r.post('/import', auth, requireParent, (req, res) => {
  const bundle = req.body?.bundle && typeof req.body.bundle === 'object' ? req.body.bundle : req.body;
  const meta = bundle?.app && typeof bundle.app === 'object' ? bundle.app : {};
  const name = String(meta.name || bundle?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '应用包缺少应用名称' });
  const id = uid('app_');
  const slug = uniqueSlug(String(meta.slug || ''));
  const now = nowIso();
  db.prepare(
    `INSERT INTO ai_apps(id,group_id,name,slug,description,status,learner_visible,provider_id,model,thinking_level,current_version_id,cover_file,logo_file,share_file,started_at,session_id,ai_enabled,ai_notice,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    null,
    name,
    slug,
    String(meta.description || '').trim().slice(0, 300),
    'draft',
    meta.learnerVisible === false ? 0 : 1,
    String(meta.providerId || '').slice(0, 64),
    String(meta.model || '').slice(0, 160),
    thinkingOf(meta.thinkingLevel, 'medium'),
    '',
    '',
    '',
    '',
    meta.startedAt ? String(meta.startedAt) : '',
    '',
    meta.aiEnabled === false ? 0 : 1,
    meta.aiNotice === false ? 0 : 1,
    now,
    now,
  );

  const versionRows = Array.isArray(bundle?.versions) ? bundle.versions : [];
  const idByNo = new Map();
  let versionNo = 0;
  for (const raw of versionRows.slice(0, 100)) {
    const files = cleanFiles(raw?.files);
    if (!files.length) continue;
    versionNo += 1;
    const versionId = uid('av_');
    idByNo.set(Number(raw?.versionNo) || versionNo, versionId);
    db.prepare(
      `INSERT INTO ai_app_versions(id,app_id,version_no,files,reply,model,created_at)
       VALUES(?,?,?,?,?,?,?)`,
    ).run(
      versionId,
      id,
      versionNo,
      JSON.stringify(files),
      String(raw?.reply || '').slice(0, 2000),
      String(raw?.model || '').slice(0, 160),
      raw?.createdAt ? String(raw.createdAt) : now,
    );
  }
  const currentVersionNo = Number(meta.currentVersionNo);
  if (currentVersionNo && idByNo.has(currentVersionNo)) {
    const currentId = idByNo.get(currentVersionNo);
    db.prepare('UPDATE ai_apps SET current_version_id=?, status=? WHERE id=?')
      .run(currentId, meta.status === 'online' ? 'online' : 'offline', id);
  }

  const messages = Array.isArray(bundle?.messages) ? bundle.messages : [];
  for (const m of messages.slice(0, 5000)) {
    const role = m?.role === 'assistant' ? 'assistant' : m?.role === 'user' ? 'user' : '';
    const content = String(m?.content || '').slice(0, 100000);
    if (!role || !content) continue;
    db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,tools,session_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(
        uid('am_'),
        id,
        role,
        content,
        m?.versionNo ? (idByNo.get(Number(m.versionNo)) || '') : '',
        JSON.stringify(Array.isArray(m?.tools) ? m.tools : []),
        '',
        m?.createdAt ? String(m.createdAt) : now,
      );
  }

  logEvent({ actor: 'parent', type: 'ai_app.import', payload: { appId: id, name, versions: versionNo } });
  res.status(201).json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(id)));
});

/* ---------------- 预览 / 孩子端托管（token 在路径里，供 iframe 与新标签页使用） ---------------- */
function sessionFromPath(token) {
  return resolveSession(String(token || ''));
}

r.get('/:id/preview/:versionId/:token', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session || session.role !== 'parent') return res.status(401).json({ error: 'unauthorized' });
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(req.params.versionId, app.id);
  if (!version) return res.status(404).json({ error: 'not_found' });
  serveVersion(req, res, version, 'index.html', { picker: true });
});

r.get('/:id/preview/:versionId/:token/*', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session || session.role !== 'parent') return res.status(401).json({ error: 'unauthorized' });
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(req.params.versionId, app.id);
  if (!version) return res.status(404).json({ error: 'not_found' });
  serveVersion(req, res, version, req.params[0] || '', { picker: true });
});

/* 托管页内 AI 能力：页面里的 EasyTutorAI.chat 打到这里，由应用自己的模型配置转发。 */
r.post('/:id/host/:token/ai/chat', async (req, res, next) => {
  const session = sessionFromPath(req.params.token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (session.role === 'learner' && (!app.learner_visible || app.status !== 'online' || app.access_locked)) {
    return res.status(403).json({ error: 'forbidden', message: '这个应用还没有开放' });
  }
  if (!passwordValid(app, appAccessInput(req, app))) {
    return res.status(401).json({ error: 'password_required', message: '需要访问密码' });
  }
  if (app.ai_enabled === 0) return res.status(404).json({ error: 'not_found', message: '这个应用没有开启 AI 能力' });

  const messages = (Array.isArray(req.body?.messages) ? req.body.messages : []).slice(-40).map((m) => ({
    role: m?.role === 'assistant' ? 'assistant' : 'user',
    content: String(m?.content || '').slice(0, 8000),
  })).filter((m) => m.content.trim());
  const prompt = String(req.body?.prompt || '').slice(0, 8000);
  const transcript = messages.length
    ? messages.map((m) => `${m.role === 'assistant' ? '助手' : '用户'}：${m.content}`).join('\n\n')
    : (prompt ? `用户：${prompt}` : '');
  if (!transcript) return res.status(400).json({ error: 'bad_request', message: 'messages 不能为空' });
  const system = String(req.body?.system || '').slice(0, 8000)
    || '你是易生花托管的 AI 应用内助手。结合应用场景，用简洁、友好的中文回答。';

  try {
    const text = await chat({
      system,
      user: transcript,
      temperature: Number.isFinite(Number(req.body?.temperature)) ? Number(req.body.temperature) : 0.5,
      timeoutMs: 120000,
      providerId: app.provider_id || '',
      modelId: app.model || '',
      trace: {
        feature: 'app',
        scope: 'app',
        refId: app.id,
        refTitle: app.name,
        meta: { appId: app.id, source: 'hosted-app', providerId: app.provider_id || '', model: app.model || '' },
      },
    });
    if (!text) throw Object.assign(new Error('当前没有可用的大模型'), { status: 503 });
    res.json({ text });
  } catch (e) {
    next(e);
  }
});

r.get('/:id/host/:token', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (session.role === 'learner' && (!app.learner_visible || app.status !== 'online' || app.access_locked)) {
    return res.status(403).send('这个应用还没有开放');
  }
  const access = appAccessInput(req, app);
  if (!passwordValid(app, access)) {
    return sendPasswordPage(req, res, req.query?.pwd ? '密码不正确，请重试。' : '');
  }
  grantAppAccess(res, app, access);
  const version = app.current_version_id
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(app.current_version_id, app.id)
    : null;
  if (!version) return res.status(404).send('应用还没有部署');
  serveVersion(req, res, version, 'index.html', { app, injectFooter: true });
});

r.get('/:id/host/:token/*', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  const app = findAiApp(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (session.role === 'learner' && (!app.learner_visible || app.status !== 'online' || app.access_locked)) {
    return res.status(403).send('这个应用还没有开放');
  }
  const access = appAccessInput(req, app);
  if (!passwordValid(app, access)) {
    return sendPasswordPage(req, res, req.query?.pwd ? '密码不正确，请重试。' : '');
  }
  grantAppAccess(res, app, access);
  const version = app.current_version_id
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(app.current_version_id, app.id)
    : null;
  if (!version) return res.status(404).send('应用还没有部署');
  serveVersion(req, res, version, req.params[0] || '', { app, injectFooter: true });
});

export default r;
