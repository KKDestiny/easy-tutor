import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useUiState } from '../../uiState.js';
import {
  ConfirmDialog, Loading, Modal, Select, useToast,
} from '../../components.jsx';
import {
  IconClock, IconCode, IconCopy, IconDatabase, IconDownload, IconEye,
  IconEyeOff, IconGrip, IconImage, IconKey, IconLink, IconLock, IconModel,
  IconPlus, IconRefresh, IconRocket, IconSettings, IconSparkles, IconTarget, IconTrash,
  IconUpload, IconUsage,
} from '../../icons.jsx';
import AIAppComposer from '../../components/AIAppComposer.jsx';
import ChatMessages from '../../components/ChatMessages.jsx';
import ModelSettings from '../ModelSettings.jsx';
import AppList from './AppList.jsx';
import ContextMenu from './ContextMenu.jsx';
import SourceViewer from './SourceViewer.jsx';
import {
  AppCoverDialog, AppFieldDialog, AppLockResultDialog, AppPasswordDialog, AppSettingsDialog,
  AppSlugDialog, AppTimeDialog, ConversationDataDialog, ImportDataDialog, ShareDialog,
  UsageDialog, VersionManagerModal,
} from './Dialogs.jsx';
import {
  assetUrl, copyText, downloadJson, formatDateTime, hostUrl, normalizeApp,
  normalizeMessage, normalizeVersion, readJsonFile, statusMeta,
} from './format.js';
import { useColWidths } from './useColWidths.js';
import './apps.css';

const TOOL_LABELS = {
  file_read: '读文件',
  file_write: '写文件',
  file_edit: '改文件',
  file_delete: '删文件',
  file_move: '移动文件',
  file_copy: '复制文件',
  file_glob: '找文件',
  file_grep: '搜内容',
  check_app: '自检',
};
const FILE_TOOLS = new Set(['file_read', 'file_write', 'file_edit', 'file_delete', 'file_move', 'file_copy']);

function formatToolMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '';
  return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`;
}

function ToolDiff({ text }) {
  const lines = String(text || '').split('\n').filter((line) => line !== '');
  const [open, setOpen] = useState(false);
  const limit = 6;
  const shown = open ? lines : lines.slice(0, limit);
  const more = lines.length > limit;
  return (
    <div className="ai-tool-diff">
      <pre>
        {shown.map((line, i) => {
          const kind = line.startsWith('+ ')
            ? 'add'
            : line.startsWith('- ')
              ? 'del'
              : line.startsWith('…')
                ? 'meta'
                : 'ctx';
          return <span key={i} className={`ai-diff-${kind}`}>{line}{'\n'}</span>;
        })}
      </pre>
      {more ? (
        <button type="button" className="ai-tool-diff-toggle" onClick={() => setOpen((v) => !v)}>
          {open ? '收起改动' : `展开改动（${lines.length} 行）`}
        </button>
      ) : null}
    </div>
  );
}

function ToolTimeline({ tools }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(tools) || !tools.length) return null;
  const fileCount = new Set(
    tools.filter((row) => FILE_TOOLS.has(row.tool) && row.target).map((row) => row.target),
  ).size;
  return (
    <div className="ai-tools">
      <button type="button" className="ai-tools-head" onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        已执行 {tools.length} 个步骤
        {fileCount ? <em>{fileCount} 个文件</em> : null}
      </button>
      {open ? (
        <div className="ai-tools-body">
          {tools.map((row, index) => {
            const state = row.status === 'start' || row.status === 'error' ? row.status : 'ok';
            return (
              <div className="ai-tool-row" key={row.id || `${row.tool}-${index}`}>
                <span className={`ai-tool-state ${state}`} aria-hidden="true">
                  {state === 'start' ? '…' : state === 'error' ? '✕' : '✓'}
                </span>
                <span className="ai-tool-name">{TOOL_LABELS[row.tool] || row.tool || '工具'}</span>
                {row.target ? <code className="ai-tool-target">{row.target}</code> : null}
                {row.ms != null ? <code className="ai-tool-ms">{formatToolMs(row.ms)}</code> : null}
                {(row.tool === 'file_write' || row.tool === 'file_edit') && row.snippet ? (
                  <ToolDiff text={row.snippet} />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function useNarrow(breakpoint = 780) {
  const [narrow, setNarrow] = useState(() => (typeof window === 'undefined' ? false : window.innerWidth <= breakpoint));
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth <= breakpoint);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [breakpoint]);
  return narrow;
}

export default function AppWorkbench({ onManageSkills = null }) {
  const toast = useToast();
  const [groups, setGroups] = useState([]);
  const [apps, setApps] = useState([]);
  const [models, setModels] = useState(null);
  const [chatSkills, setChatSkills] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selId, setSelId] = useUiState('aiApps:selected', null);
  const [detail, setDetail] = useState(null);
  const [messages, setMessages] = useState([]);
  const [scrollSignal, setScrollSignal] = useState(0);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [versions, setVersions] = useState([]);
  const [previewVersionId, setPreviewVersionId] = useState('');
  const [previewTab, setPreviewTab] = useState('preview');
  const [pickingElement, setPickingElement] = useState(false);
  /** iframe 是否带 ?pick=1 加载：只在第一次进入选择模式时置 true，选中后不再切回，避免 iframe 重载白光 */
  const [pickArmed, setPickArmed] = useState(false);
  const [pickedElements, setPickedElements] = useState([]);
  const previewFrameRef = useRef(null);
  const pickingRef = useRef(false);
  const frameReadyRef = useRef(false);
  const pendingHighlightRef = useRef('');
  const [liveByApp, setLiveByApp] = useState({});
  const [pendingByApp, setPendingByApp] = useState({});
  const streamAbortRef = useRef(new Map());
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [menu, setMenu] = useState(null);
  const [newMenu, setNewMenu] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [mobilePane, setMobilePane] = useState('list');

  const [settingsApp, setSettingsApp] = useState(null);
  const [groupDialog, setGroupDialog] = useState(null);
  const [fieldDialog, setFieldDialog] = useState(null);
  const [goalApp, setGoalApp] = useState(null);
  const [timeApp, setTimeApp] = useState(null);
  const [slugApp, setSlugApp] = useState(null);
  const [coverApp, setCoverApp] = useState(null);
  const [versionOpen, setVersionOpen] = useState(false);
  const [convApp, setConvApp] = useState(null);
  const [usageApp, setUsageApp] = useState(null);
  const [shareApp, setShareApp] = useState(null);
  const [pwdApp, setPwdApp] = useState(null);
  const [lockResult, setLockResult] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [dataImport, setDataImport] = useState(null);
  const [importBusy, setImportBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [modelSettingsOpen, setModelSettingsOpen] = useState(false);

  const isNarrow = useNarrow();
  const colsWrapRef = useRef(null);
  const { widths, startDrag, resetSide } = useColWidths(colsWrapRef);
  const seqRef = useRef(0);
  const msgRef = useRef(null);
  const bundleInputRef = useRef(null);
  const batchInputRef = useRef(null);
  const dataInputRef = useRef(null);

  useEffect(() => { setNarrow(isNarrow); }, [isNarrow]);

  const loadAll = useCallback(async () => {
    const [data, modelData] = await Promise.all([
      api.aiApps().catch((e) => { toast(e.message); return { groups: [], apps: [] }; }),
      api.models().catch(() => null),
    ]);
    const rows = (data.apps || []).map(normalizeApp);
    setGroups(data.groups || []);
    setApps(rows);
    setModels(modelData);
    setSelId((cur) => (rows.some((a) => a.id === cur) ? cur : (rows[0]?.id || null)));
    setLoading(false);
  }, [toast, setSelId]);

  useEffect(() => { loadAll(); }, [loadAll]);

  /* 另一个标签页在生成时，列表靠服务端 generating 状态恢复并轮询到结束 */
  useEffect(() => {
    if (!apps.some((item) => item.generating)) return undefined;
    const timer = setInterval(() => { loadAll(); }, 3000);
    return () => clearInterval(timer);
  }, [apps, loadAll]);

  useEffect(() => {
    let alive = true;
    api.agentPlatformDefinitions({ status: 'active' })
      .then((out) => { if (alive) setChatSkills(out?.items || []); })
      .catch(() => { if (alive) setChatSkills([]); });
    return () => { alive = false; };
  }, []);

  const loadApp = useCallback(async (id) => {
    if (!id) return;
    const seq = ++seqRef.current;
    try {
      const [d, m] = await Promise.all([api.aiAppDetail(id), api.aiAppMessages(id, { limit: 30 })]);
      if (seq !== seqRef.current) return;
      const app = normalizeApp(d.app);
      const vs = (d.versions || []).map(normalizeVersion);
      setDetail(app);
      setVersions(vs);
      setMessages((m.messages || []).map(normalizeMessage));
      setHasMoreMessages(Boolean(m.hasMore));
      setPreviewVersionId((cur) => (vs.some((v) => v.id === cur) ? cur : (vs[0]?.id || '')));
      setPreviewTab('preview');
    } catch (e) {
      toast(e.message);
    }
  }, [toast]);

  useEffect(() => {
    setDetail(null);
    setMessages([]);
    setVersions([]);
    if (selId) loadApp(selId);
  }, [selId, loadApp]);

  const app = detail || apps.find((a) => a.id === selId) || null;
  const selectedVersion = versions.find((v) => v.id === previewVersionId) || versions[0] || null;
  const busy = Boolean(app && busyIds.has(app.id));
  const live = (app && liveByApp[app.id]) || { text: '', tools: [] };
  const pendingCount = (app && pendingByApp[app.id]?.length) || 0;
  const selIdRef = useRef(selId);
  const appsRef = useRef(apps);
  const busyIdsRef = useRef(busyIds);
  const pendingRef = useRef(pendingByApp);
  selIdRef.current = selId;
  appsRef.current = apps;
  busyIdsRef.current = busyIds;
  pendingRef.current = pendingByApp;

  const selectApp = useCallback((id) => {
    setSelId(id);
    setMobilePane('chat');
  }, [setSelId]);

  /** 对齐个人网站：新应用不先弹表单，直接开一段空对话，第一句话就是应用描述。 */
  const startCreateApp = async () => {
    setActionBusy(true);
    try {
      const created = await api.createAiApp({ name: '新应用', description: '', learnerVisible: false });
      await loadAll();
      setSelId(created.id);
      await loadApp(created.id);
      setMobilePane('chat');
      toast('直接说一句要做什么，第一句话会创建应用');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const patchLocalApp = useCallback((id, patch) => {
    setApps((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    setDetail((cur) => (cur?.id === id ? { ...cur, ...patch } : cur));
  }, []);

  const updateAppConfig = useCallback(async (patch) => {
    if (!app) return null;
    try {
      const out = await api.patchAiApp(app.id, patch);
      const next = normalizeApp(out);
      patchLocalApp(app.id, next);
      setApps((list) => list.map((item) => (item.id === next.id ? { ...item, ...next } : item)));
      return next;
    } catch (e) {
      toast(e.message);
      return null;
    }
  }, [app, patchLocalApp, toast]);

  function patchLive(appId, updater) {
    setLiveByApp((prev) => {
      const cur = prev[appId] || { text: '', tools: [] };
      return { ...prev, [appId]: updater(cur) };
    });
  }

  async function startRound(targetApp, value, meta = {}) {
    const id = targetApp.id;
    const controller = new AbortController();
    streamAbortRef.current.set(id, controller);
    setLiveByApp((prev) => ({ ...prev, [id]: { text: '', tools: [] } }));
    setBusyIds((prev) => new Set(prev).add(id));
    if (selIdRef.current === id) {
      setMessages((list) => [...list, {
        id: `local-${Date.now()}`, role: 'user', content: meta.display || value, createdAt: new Date().toISOString(),
      }]);
      setScrollSignal((value) => value + 1);
    }
    try {
      /* 第一句话创建应用：个人网站里「新应用」不弹表单，名字和简介都来自这句话。 */
      if (targetApp.name === '新应用' && !targetApp.messageCount) {
        const name = value.split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 30) || '新应用';
        const description = value.slice(0, 300);
        const renamed = await api.patchAiApp(id, { name, description });
        const next = normalizeApp(renamed);
        patchLocalApp(id, { name: next.name, description: next.description });
      }
      const out = await api.aiAppChatStream(
        id,
        value,
        { skillIds: meta.skillIds || [], display: meta.display || '', signal: controller.signal },
        {
          delta: (data) => {
            if (data?.reset) {
              patchLive(id, () => ({ text: '', tools: [] }));
              return;
            }
            if (data?.text) patchLive(id, (cur) => ({ ...cur, text: cur.text + data.text }));
          },
          tool: (data) => {
            if (!data?.id) return;
            patchLive(id, (cur) => {
              const index = cur.tools.findIndex((item) => item.id === data.id);
              if (index < 0) return { ...cur, tools: [...cur.tools, { ...data }] };
              const tools = cur.tools.slice();
              tools[index] = { ...tools[index], ...data };
              return { ...cur, tools };
            });
          },
        },
      );
      setLiveByApp((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadAll();
      if (selIdRef.current === id) await loadApp(id);
      if (out?.version?.id) {
        if (selIdRef.current === id) {
          setPreviewVersionId(out.version.id);
          setPreviewTab('preview');
        }
        toast(selIdRef.current === id ? `已生成版本 v${out.version.versionNo}` : `「${targetApp.name}」已生成版本 v${out.version.versionNo}`);
      } else {
        toast(selIdRef.current === id ? '已回复' : `「${targetApp.name}」已回复`);
      }
    } catch (e) {
      if (e?.name === 'AbortError') {
        toast('已停止接收生成结果；服务器可能仍会完成本轮');
        setTimeout(() => { if (selIdRef.current === id) loadApp(id); }, 2500);
      } else {
        toast(e.message);
        await loadAll();
        if (selIdRef.current === id) await loadApp(id);
      }
    } finally {
      streamAbortRef.current.delete(id);
      setLiveByApp((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      /* 上一轮结束，自动发送这个应用排队中的下一条 */
      const queue = pendingRef.current[id] || [];
      if (queue.length) {
        const [next, ...rest] = queue;
        const nextPending = { ...pendingRef.current, [id]: rest };
        pendingRef.current = nextPending;
        setPendingByApp(nextPending);
        const nextApp = appsRef.current.find((item) => item.id === id) || targetApp;
        setTimeout(() => { startRound(nextApp, next.message, next.meta); }, 0);
      }
    }
  }

  async function send(message, meta = {}) {
    const value = String(message || '').trim();
    if (!value || !app) return false;
    if (busyIdsRef.current.has(app.id)) {
      const nextPending = {
        ...pendingRef.current,
        [app.id]: [...(pendingRef.current[app.id] || []), { message: value, meta }],
      };
      pendingRef.current = nextPending;
      setPendingByApp(nextPending);
      toast(`已加入排队，前面完成后自动发送（${nextPending[app.id].length} 条）`);
      return true;
    }
    startRound(app, value, meta);
    return true;
  }

  const stopGeneration = () => {
    if (!app?.id) return;
    api.stopAiApp(app.id).catch(() => undefined);
    streamAbortRef.current.get(app.id)?.abort();
  };

  useEffect(() => {
    const postMode = (enabled) => {
      try { previewFrameRef.current?.contentWindow?.postMessage({ type: '__et_pick_mode', enabled }, '*'); } catch { /* 忽略 */ }
    };
    const onMessage = (event) => {
      if (event.data?.type === '__et_picker_ready') {
        frameReadyRef.current = true;
        if (pickingRef.current) postMode(true);
        if (pendingHighlightRef.current) {
          previewFrameRef.current?.contentWindow?.postMessage(
            { type: '__et_highlight', selector: pendingHighlightRef.current }, '*',
          );
          pendingHighlightRef.current = '';
        }
        return;
      }
      if (event.data?.type !== '__et_picked' || !event.data.element) return;
      const element = event.data.element;
      pickingRef.current = false;
      setPickingElement(false);
      postMode(false);
      setPickedElements((list) => {
        if (list.some((item) => item.selector === element.selector)) return list;
        return [...list, { ...element, id: `el-${Date.now()}` }].slice(0, 8);
      });
      toast('已引用页面元素');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [toast]);

  useEffect(() => {
    setPickedElements([]);
    pickingRef.current = false;
    setPickingElement(false);
    setPickArmed(false);
    frameReadyRef.current = false;
    pendingHighlightRef.current = '';
  }, [selId, previewVersionId]);

  useEffect(() => {
    if (previewTab === 'preview') return;
    pickingRef.current = false;
    setPickingElement(false);
    setPickArmed(false);
  }, [previewTab]);

  const postPickMode = (enabled) => {
    try { previewFrameRef.current?.contentWindow?.postMessage({ type: '__et_pick_mode', enabled }, '*'); } catch { /* 忽略 */ }
  };

  const postHighlight = (selector) => {
    pendingHighlightRef.current = selector || '';
    const send = () => {
      if (!frameReadyRef.current) return;
      try {
        previewFrameRef.current?.contentWindow?.postMessage(
          { type: '__et_highlight', selector: pendingHighlightRef.current }, '*',
        );
      } catch { /* 忽略 */ }
    };
    send();
    requestAnimationFrame(send);
    setTimeout(send, 300);
  };

  const toggleElementPicker = () => {
    if (previewTab !== 'preview') return;
    const next = !pickingRef.current;
    pickingRef.current = next;
    setPickingElement(next);
    if (next) setPickArmed(true);
    postPickMode(next);
    requestAnimationFrame(() => { if (pickingRef.current === next) postPickMode(next); });
    setTimeout(() => { if (pickingRef.current === next) postPickMode(next); }, 250);
    if (next) toast('在右侧预览里点击要引用的元素');
  };

  useEffect(() => {
    if (!pickingElement) return undefined;
    postPickMode(true);
    const timer = setTimeout(() => postPickMode(true), 400);
    return () => clearTimeout(timer);
  }, [pickingElement, previewVersionId, previewTab]);

  async function loadEarlierMessages() {
    if (!app || loadingEarlier || !hasMoreMessages || !messages.length) return;
    setLoadingEarlier(true);
    const listEl = msgRef.current;
    const prevHeight = listEl?.scrollHeight || 0;
    try {
      const page = await api.aiAppMessages(app.id, { before: messages[0].createdAt, limit: 30 });
      const older = (page.messages || []).map(normalizeMessage);
      setMessages((list) => {
        const seen = new Set(list.map((m) => m.id));
        return [...older.filter((m) => !seen.has(m.id)), ...list];
      });
      setHasMoreMessages(Boolean(page.hasMore));
      requestAnimationFrame(() => {
        if (msgRef.current) {
          msgRef.current.scrollTop += msgRef.current.scrollHeight - prevHeight;
        }
      });
    } catch (e) {
      toast(e.message);
    } finally {
      setLoadingEarlier(false);
    }
  }

  async function deploy(versionId) {
    if (!app) return;
    setActionBusy(true);
    try {
      await api.deployAiApp(app.id, versionId || selectedVersion?.id);
      await loadAll();
      await loadApp(app.id);
      toast('应用已上线');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  }

  async function offline(target = app) {
    if (!target) return;
    setActionBusy(true);
    try {
      await api.offlineAiApp(target.id);
      await loadAll();
      if (target.id === selId) await loadApp(target.id);
      toast('应用已下线');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  }

  const askOffline = (target = app) => {
    if (!target) return;
    setConfirmAction({
      message: `下线「${target.name || '这个应用'}」？孩子端会立即看不到它，随时可以重新部署恢复。`,
      label: '下线',
      run: () => offline(target),
    });
  };

  async function removeApp() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await api.deleteAiApp(deleteTarget.id);
      setDeleteTarget(null);
      await loadAll();
      toast('应用已删除');
    } catch (e) { toast(e.message); }
    finally { setDeleteBusy(false); }
  }

  /* ---------------- 分组 ---------------- */
  const submitGroup = async (name) => {
    if (!groupDialog) return;
    setActionBusy(true);
    try {
      if (groupDialog.mode === 'create') {
        await api.createAiAppGroup(name);
        toast(`已新建分组「${name}」`);
      } else {
        await api.patchAiAppGroup(groupDialog.group.id, name);
        toast('分组已重命名');
      }
      setGroupDialog(null);
      await loadAll();
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const removeGroup = async (group) => {
    if (!group?.id) return;
    setActionBusy(true);
    try {
      await api.deleteAiAppGroup(group.id);
      toast(`已删除分组「${group.name}」，组内应用移到未分组`);
      await loadAll();
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const moveAppToGroup = async (appId, groupId) => {
    try {
      await api.patchAiApp(appId, { groupId: groupId || null });
      patchLocalApp(appId, { groupId: groupId || null });
    } catch (e) { toast(e.message); }
  };

  const reorderGroups = async (ids) => {
    try {
      await api.reorderAiAppGroups(ids);
      setGroups((list) => list.map((g) => ({ ...g, sort: ids.indexOf(g.id) + 1 })));
    } catch (e) { toast(e.message); }
  };

  /* ---------------- 管理动作 ---------------- */
  const renameApp = async (value) => {
    if (!fieldDialog?.app) return;
    setActionBusy(true);
    try {
      const out = await api.patchAiApp(fieldDialog.app.id, { name: value });
      const next = normalizeApp(out);
      patchLocalApp(next.id, { name: next.name, updatedAt: next.updatedAt });
      setFieldDialog(null);
      toast('已重命名');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const saveIntro = async (value) => {
    if (!fieldDialog?.app) return;
    setActionBusy(true);
    try {
      const out = await api.patchAiApp(fieldDialog.app.id, { description: value });
      const next = normalizeApp(out);
      patchLocalApp(next.id, { description: next.description, updatedAt: next.updatedAt });
      setFieldDialog(null);
      toast('已更新简介');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const saveGoal = async (value) => {
    if (!goalApp) return;
    setActionBusy(true);
    try {
      const out = await api.setAiAppGoal(goalApp.id, value);
      const next = normalizeApp(out);
      patchLocalApp(next.id, { goal: next.goal });
      setGoalApp(null);
      toast(value ? '已更新应用目标' : '已清除应用目标');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const saveStartedAt = async ({ startedAt }) => {    if (!timeApp) return;
    setActionBusy(true);
    try {
      const out = await api.updateAiAppStartedAt(timeApp.id, startedAt);
      const next = normalizeApp(out);
      patchLocalApp(next.id, { startedAt: next.startedAt });
      setTimeApp(null);
      toast(startedAt ? '创建时间已更新' : '已恢复默认创建时间');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const saveSlug = async ({ slug }) => {
    if (!slugApp) return;
    setActionBusy(true);
    try {
      const out = await api.updateAiAppSlug(slugApp.id, slug);
      const next = normalizeApp(out);
      patchLocalApp(next.id, { slug: next.slug });
      setSlugApp(null);
      toast('地址已更新');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const toggleLearnerVisible = async (target) => {
    if (!target) return;
    try {
      const next = !target.learnerVisible;
      const out = await api.patchAiApp(target.id, { learnerVisible: next });
      patchLocalApp(target.id, { learnerVisible: Boolean(normalizeApp(out).learnerVisible) });
      toast(next ? '已对孩子开放（需已上线）' : '已从孩子端隐藏');
    } catch (e) { toast(e.message); }
  };

  const toggleLock = async (target) => {
    if (!target) return;
    if (target.access?.locked) {
      setConfirmAction({
        message: `解锁「${target.name || '这个应用'}」？解锁后拿到地址的人可以直接打开。`,
        label: '解锁',
        run: async () => {
          try {
            const out = await api.updateAiAppAccess(target.id, false);
            const next = normalizeApp(out.app);
            patchLocalApp(target.id, { access: next.access });
            toast('已解锁');
          } catch (e) { toast(e.message); }
        },
      });
      return;
    }
    try {
      const out = await api.updateAiAppAccess(target.id, true);
      const next = normalizeApp(out.app);
      patchLocalApp(target.id, { access: next.access });
      if (out.generatedPassword) setLockResult({ app: next, password: out.generatedPassword });
      else toast('已加锁：打开应用需要访问密码');
    } catch (e) { toast(e.message); }
  };

  const savePasswords = async (rows) => {
    if (!pwdApp) return;
    setActionBusy(true);
    try {
      const out = await api.updateAiAppPasswords(pwdApp.id, rows);
      const next = normalizeApp(out);
      patchLocalApp(next.id, { access: next.access });
      setPwdApp(null);
      toast('访问密码已保存');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const toggleAiNotice = async (target) => {
    if (!target) return;
    try {
      const next = target.aiNotice === false;
      const out = await api.updateAiAppNotice(target.id, next);
      const appNext = normalizeApp(out);
      patchLocalApp(target.id, { aiNotice: appNext.aiNotice });
      toast(next
        ? '已开启：应用页面底部会显示「本应用由 AI 生成」（刷新应用页面生效）'
        : '已关闭：应用页面底部不再显示 AI 生成声明（刷新应用页面生效）');
    } catch (e) { toast(e.message); }
  };

  const toggleAi = async (target) => {
    if (!target) return;
    try {
      const next = target.aiEnabled === false;
      const out = await api.updateAiAppAi(target.id, next);
      const appNext = normalizeApp(out);
      patchLocalApp(target.id, { aiEnabled: appNext.aiEnabled });
      toast(next
        ? '已开启 AI 能力：应用内可用 EasyTutorAI.chat 调用模型'
        : '已关闭 AI 能力：应用内 ai/chat 现在返回 404');
    } catch (e) { toast(e.message); }
  };

  const accessUrlOf = (target) => {
    const base = `${window.location.origin}${hostUrl(target)}`;
    const pwd = target?.access?.locked ? target.access.passwords?.[0]?.value : '';
    return pwd ? `${base}${base.includes('?') ? '&' : '?'}pwd=${encodeURIComponent(pwd)}` : base;
  };

  const newSession = async (target = app) => {
    if (!target) return;
    setActionBusy(true);
    try {
      await api.newAiAppSession(target.id);
      await loadApp(target.id);
      toast('已开启新会话；历史记录仍保留在数据库中');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const uploadCover = async (file, kind) => {
    if (!coverApp) return;
    setActionBusy(true);
    try {
      const out = await api.uploadAiAppCover(coverApp.id, kind, file);
      const next = normalizeApp(out);
      patchLocalApp(next.id, {
        coverFile: next.coverFile, logoFile: next.logoFile, shareFile: next.shareFile, updatedAt: next.updatedAt,
      });
      setCoverApp(null);
      toast(kind === 'logo' ? 'Logo 已更新' : kind === 'share' ? '分享背景已更新' : '封面已更新');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const removeCover = async (kind) => {
    if (!coverApp) return;
    setActionBusy(true);
    try {
      const out = await api.deleteAiAppCover(coverApp.id, kind);
      const next = normalizeApp(out);
      patchLocalApp(next.id, {
        coverFile: next.coverFile, logoFile: next.logoFile, shareFile: next.shareFile, updatedAt: next.updatedAt,
      });
      setCoverApp(null);
      toast('图片已移除');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const createVersion = async () => {
    if (!app) return;
    setActionBusy(true);
    try {
      const out = await api.createAiAppVersion(app.id);
      setVersions((out.versions || []).map(normalizeVersion));
      toast('已新建版本');
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const deleteVersion = async (version) => {
    if (!app || !version) return;
    if (version.id === app.currentVersionId) { toast('线上正在用的版本不能删'); return; }
    setActionBusy(true);
    try {
      const out = await api.deleteAiAppVersion(app.id, version.id);
      setVersions((out.versions || []).map(normalizeVersion));
      toast(`已删除 v${version.versionNo}`);
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const exportApp = async (withData = false, target = app) => {
    if (!target) return;
    try {
      const bundle = await api.exportAiApp(target.id, withData);
      const name = String(target.name || 'ai-app').replace(/[\\/:*?"<>|\n\r]+/g, '-').slice(0, 40);
      downloadJson(`${name}${withData ? '-含数据' : ''}.json`, bundle);
      toast(withData ? '已导出应用与数据' : '已导出应用');
    } catch (e) { toast(e.message); }
  };

  const pickImportData = (target = app) => {
    if (!target) return;
    setDataImport({ app: target, file: null, bundle: null });
    dataInputRef.current?.click();
  };

  const onDataFilePicked = async (file) => {
    if (!file || !dataImport?.app) return;
    try {
      const bundle = await readJsonFile(file);
      setDataImport((cur) => (cur ? { ...cur, file, bundle } : cur));
    } catch (e) {
      toast(e.message);
      setDataImport(null);
    }
  };

  const confirmImportData = async () => {
    if (!dataImport?.app || !dataImport?.bundle) return;
    setImportBusy(true);
    try {
      const out = await api.importAiAppData(dataImport.app.id, dataImport.bundle);
      const importedApp = dataImport.app;
      setDataImport(null);
      if (importedApp.id === app?.id) await loadApp(importedApp.id);
      await loadAll();
      toast(`已导入 ${out.imported || 0} 条对话消息`);
    } catch (e) { toast(e.message); }
    finally { setImportBusy(false); }
  };

  const onBundlePicked = async (file) => {
    if (!file) return;
    setActionBusy(true);
    try {
      const bundle = await readJsonFile(file);
      const created = await api.importAiApp(bundle);
      await loadAll();
      setSelId(created.id);
      toast(`已导入应用「${created.name}」`);
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const exportBatch = async (withData = false) => {
    if (!apps.length) { toast('还没有可导出的应用'); return; }
    setActionBusy(true);
    try {
      const bundles = [];
      for (const item of apps) {
        bundles.push(await api.exportAiApp(item.id, withData));
      }
      downloadJson(
        `ai-apps-${withData ? '含数据' : '仅应用'}-${new Date().toISOString().slice(0, 10)}.json`,
        { kind: 'easy-tutor-ai-app-batch', version: 1, exportedAt: new Date().toISOString(), apps: bundles },
      );
      toast(`已导出 ${bundles.length} 个应用${withData ? '（含数据）' : ''}`);
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const onBatchPicked = async (file) => {
    if (!file) return;
    setActionBusy(true);
    try {
      const parsed = await readJsonFile(file);
      const list = Array.isArray(parsed?.apps) ? parsed.apps : [parsed];
      let imported = 0;
      for (const bundle of list) {
        if (!bundle || typeof bundle !== 'object') continue;
        await api.importAiApp(bundle);
        imported += 1;
      }
      await loadAll();
      toast(`已批量导入 ${imported} 个应用`);
    } catch (e) { toast(e.message); }
    finally { setActionBusy(false); }
  };

  const copyHostUrl = async (target) => {
    const abs = accessUrlOf(target);
    const ok = await copyText(abs);
    toast(ok ? '地址已复制' : '复制失败，请手动选中地址');
  };

  const openHost = (target) => {
    const url = accessUrlOf(target);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const menuItemsFor = useCallback((target) => {
    const online = target.status === 'online';
    const upToDate = online && target.currentVersionNo != null
      && target.latestVersionNo != null && target.currentVersionNo === target.latestVersionNo;
    return [
      { key: 'rename', label: '重命名', icon: <IconPencil />, run: () => setFieldDialog({ app: target, mode: 'name' }) },
      { key: 'intro', label: '简介', icon: <IconCode />, run: () => setFieldDialog({ app: target, mode: 'intro' }) },
      { key: 'cover', label: '修改封面图', icon: <IconImage size={14} />, run: () => setCoverApp(target) },
      { key: 'started-at', label: '修改创建时间', icon: <IconClock size={14} />, run: () => setTimeApp(target) },
      { group: '发布' },
      ...(upToDate ? [] : [{
        key: 'deploy',
        label: online ? '重新部署最新版本' : '部署最新版本',
        icon: <IconRocket size={14} />,
        run: async () => {
          setActionBusy(true);
          try {
            await api.deployAiApp(target.id);
            await loadAll();
            if (target.id === selId) await loadApp(target.id);
            toast('已部署');
          } catch (e) { toast(e.message); }
          finally { setActionBusy(false); }
        },
      }]),
      ...(online ? [{
        key: 'offline',
        label: '下线',
        icon: <IconEyeOff size={14} />,
        run: () => askOffline(target),
      }] : []),
      {
        key: 'versions',
        label: '版本',
        icon: <IconGrip size={14} />,
        run: async () => {
          if (target.id !== selId) {
            setSelId(target.id);
            await loadApp(target.id);
          }
          setVersionOpen(true);
        },
      },
      {
        key: 'visibility',
        label: target.learnerVisible ? '设为私密' : '设为公开',
        icon: target.learnerVisible ? <IconEyeOff size={14} /> : <IconEye size={14} />,
        run: () => toggleLearnerVisible(target),
      },
      {
        key: 'lock',
        label: target.access?.locked ? '解锁' : '加锁',
        icon: <IconLock size={14} />,
        run: () => toggleLock(target),
      },
      ...(target.access?.locked ? [{
        key: 'passwords',
        label: '管理密码',
        icon: <IconKey size={14} />,
        run: () => setPwdApp(target),
      }] : []),
      { group: '分享' },
      ...(online ? [
        { key: 'open', label: '打开页面', icon: <IconLink size={14} />, run: () => openHost(target) },
        { key: 'copy-url', label: '复制地址', icon: <IconCopy size={14} />, run: () => copyHostUrl(target) },
        { key: 'share', label: '分享二维码', icon: <IconImage size={14} />, run: () => setShareApp(target) },
      ] : []),
      { group: '管理' },
      {
        key: 'ai',
        label: target.aiEnabled === false ? '开启 AI 能力' : '关闭 AI 能力',
        icon: <IconModel size={14} />,
        run: () => toggleAi(target),
      },
      {
        key: 'goal',
        label: target.goal ? '修改应用目标' : '设置应用目标',
        icon: <IconTarget size={14} />,
        run: () => setGoalApp(target),
      },
      {
        key: 'ai-notice',
        label: target.aiNotice === false ? '显示 AI 生成声明' : '隐藏 AI 生成声明',
        icon: target.aiNotice === false ? <IconEyeOff size={14} /> : <IconEye size={14} />,
        run: () => toggleAiNotice(target),
      },
      { key: 'usage', label: 'Token 用量统计', icon: <IconUsage size={14} />, run: () => setUsageApp(target) },
      { key: 'new-session', label: '开启新会话', icon: <IconRefresh size={14} />, run: async () => {
        if (target.id !== selId) { setSelId(target.id); await loadApp(target.id); }
        await newSession(target);
      } },
      { key: 'conv-data', label: '对话数据', icon: <IconDatabase size={14} />, run: () => setConvApp(target) },
      {
        key: 'migrate',
        label: '迁移',
        icon: <IconDownload size={14} />,
        submenu: [
          {
            key: 'export-app',
            label: '导出该应用',
            run: async () => {
              if (target.id !== selId) { setSelId(target.id); await loadApp(target.id); }
              await exportApp(false, target);
            },
          },
          {
            key: 'export-data',
            label: '导出该应用的数据',
            run: async () => {
              if (target.id !== selId) { setSelId(target.id); await loadApp(target.id); }
              await exportApp(true, target);
            },
          },
          { key: 'import-data', label: '导入数据到该应用', run: () => pickImportData(target) },
        ],
      },
      { key: 'slug', label: '修改地址', icon: <IconKey size={14} />, danger: true, run: () => setSlugApp(target) },
      { key: 'delete', label: '删除', icon: <IconTrash size={14} />, danger: true, run: () => setDeleteTarget(target) },
    ];
  }, [
    selId, loadAll, loadApp, setSelId, toast, toggleLearnerVisible, newSession,
    exportApp, pickImportData,
  ]);

  if (loading) return <Loading text="正在读取 AI 应用…" />;

  const groupsWithApps = groups;
  const online = app?.status === 'online';

  return (
    <div className="apps-wrap">
      <div className="apps-topbar">
        <h2 className="apps-title">AI应用</h2>
        <span className="apps-sub">一句话生成网页小应用，部署即得家庭内访问地址</span>
      </div>

      {narrow ? (
        <div className="apps-mtabs" role="tablist" aria-label="切换视图">
          {[
            { key: 'list', label: '应用', icon: <IconSparkles size={13} /> },
            { key: 'chat', label: '对话', icon: <IconModel size={13} /> },
            { key: 'preview', label: '预览', icon: <IconCode size={13} /> },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={mobilePane === t.key}
              disabled={t.key !== 'list' && !selId}
              className={`apps-mtab${mobilePane === t.key ? ' on' : ''}`}
              onClick={() => setMobilePane(t.key)}
            >
              {t.icon}{t.label}
              {t.key === 'chat' && busy ? <span className="apps-mtab-dot" aria-label="正在生成" /> : null}
            </button>
          ))}
        </div>
      ) : null}

      <div
        className={`apps-cols${narrow ? ' is-pane' : ''}`}
        data-pane={narrow ? mobilePane : undefined}
        ref={colsWrapRef}
        style={{ '--col-list-w': `${widths.list}px`, '--col-preview-w': `${widths.preview}px` }}
      >
        <AppList
          apps={apps}
          groups={groupsWithApps}
          selectedId={selId}
          busyIds={busyIds}
          onSelect={selectApp}
          onCreate={(rect) => setNewMenu({ x: rect.left, y: rect.bottom + 4 })}
          onCreateGroup={() => setGroupDialog({ mode: 'create', group: null })}
          onRenameGroup={(group) => setGroupDialog({ mode: 'rename', group })}
          onDeleteGroup={removeGroup}
          onMoveApp={moveAppToGroup}
          onReorderGroups={reorderGroups}
          onItemMenu={(target, x, y) => setMenu({ app: target, x, y })}
        />

        <div
          className="apps-colresizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整应用列表宽度（双击恢复默认）"
          title="拖动调整宽度 · 双击恢复默认"
          onPointerDown={startDrag('list')}
          onDoubleClick={resetSide('list')}
        />

        <section className="apps-col apps-col--chat ai-chatpane">
          {!app ? (
            <div className="ai-pane-empty">
              <IconSparkles size={26} /><b>选择或创建一个 AI 应用</b>
              <p>描述想要的小应用，AI 会生成可预览的网页。</p>
            </div>
          ) : (
            <>
              <div className="ai-chathead apps-chathead">
                <div className="apps-chathead-row">
                  <div className="ai-chat-title">
                    <b>{app.name}</b>
                    <span className={`pill ${statusMeta(app).cls}`}>{statusMeta(app).label}</span>
                    {pendingCount ? <span className="pill warn">{pendingCount} 条排队</span> : null}
                  </div>
                  <span className="apps-preview-spacer" />
                  <button className="btn ghost mini apps-headbtn" title="应用设置" aria-label="应用设置"
                    onClick={() => setSettingsApp(app)}>
                    <IconSettings size={14} />
                  </button>
                  {online ? (
                    <button className="btn ghost mini apps-headbtn" title="下线" aria-label="下线"
                      onClick={() => askOffline(app)} disabled={actionBusy}>
                      <IconEyeOff size={14} />
                    </button>
                  ) : (
                    <button className="btn pri mini apps-headbtn" title="部署最新版本" aria-label="部署最新版本"
                      onClick={() => deploy()} disabled={!versions.length || actionBusy}>
                      <IconRocket size={14} />
                    </button>
                  )}
                  <button
                    className="btn ghost mini apps-headbtn"
                    title="更多操作"
                    aria-label="更多操作"
                    onClick={(e) => {
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenu({ app, x: r.left, y: r.bottom + 4 });
                    }}
                  >
                    ⋯
                  </button>
                </div>
                <div className="apps-chat-sub">
                  {app.description || '还没有简介'}
                  <span> · 创建于 {formatDateTime(app.startedAt || app.firstMessageAt || app.createdAt)}</span>
                </div>
              </div>
              <ChatMessages
                key={app.id}
                listRef={msgRef}
                scrollSignal={scrollSignal}
                messages={messages}
                busy={busy}
                hasMore={hasMoreMessages}
                loadingEarlier={loadingEarlier}
                onLoadEarlier={loadEarlierMessages}
                onHoverElement={postHighlight}
                streamingText={live.text}
                streamingTools={live.tools.map((tool) => ({
                  ...tool,
                  label: TOOL_LABELS[tool.tool] || tool.tool || '工具',
                }))}
                typingText="正在生成应用，请稍候…"
                roleLabels={{ user: '管理员', assistant: '助手' }}
                empty={(
                  <div className="ai-chat-empty">
                    <span className="ai-chat-empty-ic"><IconSparkles size={22} /></span>
                    <b>从一句话开始</b>
                    <p>例如：做一个给孩子练口算的卡片应用，点击卡片显示答案，支持重新出题。</p>
                  </div>
                )}
                renderExtra={(message) => {
                  const version = message.versionId ? versions.find((item) => item.id === message.versionId) : null;
                  return (
                    <>
                      <ToolTimeline tools={message.tools} />
                      {version ? (
                        <button className="ai-version-chip" onClick={() => {
                          setPreviewVersionId(version.id);
                          setPreviewTab('preview');
                          if (narrow) setMobilePane('preview');
                        }}>
                          <IconRocket size={13} />生成版本 v{version.versionNo}<span>{version.fileCount} 个文件</span>
                        </button>
                      ) : null}
                    </>
                  );
                }}
              />
              <AIAppComposer
                app={app}
                models={models}
                messages={messages}
                versions={versions}
                busy={busy}
                onSend={send}
                onStop={stopGeneration}
                elements={pickedElements}
                onRemoveElement={(id) => setPickedElements((list) => list.filter((item) => item.id !== id))}
                onClearElements={() => setPickedElements([])}
                onHoverElement={postHighlight}
                onUpdateApp={updateAppConfig}
                onManageModels={() => setModelSettingsOpen(true)}
                skills={chatSkills}
                onManageSkills={onManageSkills}
              />
            </>
          )}
        </section>

        <div
          className="apps-colresizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整预览宽度（双击恢复默认）"
          title="拖动调整宽度 · 双击恢复默认"
          onPointerDown={startDrag('preview')}
          onDoubleClick={resetSide('preview')}
        />

        <aside className="apps-col apps-col--preview ai-previewpane">
          <div className="ai-preview-tabs">
            {[['preview', '预览', IconRocket], ['source', '源码', IconCode]].map(([key, label, Icon]) => (
              <button key={key} className={previewTab === key ? 'on' : ''} onClick={() => setPreviewTab(key)}>
                <Icon size={14} />{label}
              </button>
            ))}
            <span className="apps-preview-spacer" />
            {previewTab === 'preview' && selectedVersion ? (
              <button type="button" className={`btn ghost mini${pickingElement ? ' on' : ''}`}
                title="在预览里点击元素，引用到对话"
                onClick={toggleElementPicker}>
                <IconTarget size={13} />{pickingElement ? '选元素中' : '选元素'}
              </button>
            ) : null}
            {app ? (
              <>
                <button className="btn ghost mini" title="版本管理" onClick={() => setVersionOpen(true)}>
                  <IconGrip size={13} />管理
                </button>
                {online ? (
                  <>
                    <button className="btn ghost mini" title="打开页面" onClick={() => openHost(app)}>
                      <IconLink size={13} />
                    </button>
                    <button className="btn ghost mini" title="分享二维码" onClick={() => setShareApp(app)}>
                      <IconImage size={13} />
                    </button>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
          {app && versions.length ? (
            <div className="ai-version-bar">
              <span>版本</span>
              <Select
                className="ai-version-select"
                value={selectedVersion?.id || ''}
                onChange={setPreviewVersionId}
                options={versions.map((v) => ({
                  value: v.id,
                  label: `v${v.versionNo}${v.id === app.currentVersionId ? ' · 已部署' : ''}`,
                }))}
                ariaLabel="预览版本"
                menuWidth={180}
              />
              {previewTab === 'preview' ? (
                <button className="btn pri mini" onClick={() => deploy(selectedVersion.id)} disabled={actionBusy}>
                  部署此版本
                </button>
              ) : null}
            </div>
          ) : null}
          {app && previewTab === 'preview' ? (
            selectedVersion ? (
              <iframe
                key={`${selectedVersion.id}-${pickArmed ? 'pick' : 'view'}`}
                ref={previewFrameRef}
                className="ai-preview-frame"
                title={`${app.name} 预览`}
                sandbox="allow-scripts allow-forms allow-modals allow-popups"
                src={`${api.aiAppPreviewUrl(app.id, selectedVersion.id)}${pickArmed ? '?pick=1' : ''}`}
                onLoad={() => {
                  frameReadyRef.current = true;
                  previewFrameRef.current?.contentWindow?.postMessage({
                    type: '__et_pick_mode',
                    enabled: Boolean(pickingElement),
                  }, '*');
                  if (pendingHighlightRef.current) {
                    previewFrameRef.current?.contentWindow?.postMessage(
                      { type: '__et_highlight', selector: pendingHighlightRef.current }, '*',
                    );
                  }
                }}
              />
            ) : (
              <div className="ai-pane-empty">
                <IconRocket size={24} /><b>还没有版本</b>
                <p>在左侧对话里描述应用，生成后即可预览。</p>
              </div>
            )
          ) : null}
          {app && previewTab === 'source' ? (
            selectedVersion ? (
              <SourceViewer appId={app.id} version={selectedVersion} />
            ) : <div className="ai-pane-empty"><b>还没有源码</b></div>
          ) : null}
          {!app ? (
            <div className="ai-pane-empty">
              <IconCode size={24} /><b>预览与源码</b><p>选择应用后在这里查看。</p>
            </div>
          ) : null}
        </aside>
      </div>

      {menu ? (
        <ContextMenu
          menu={{ x: menu.x, y: menu.y, items: menuItemsFor(menu.app) }}
          onClose={() => setMenu(null)}
        />
      ) : null}

      {newMenu ? (
        <ContextMenu
          menu={{
            x: newMenu.x || 120,
            y: newMenu.y || 120,
            items: [
              { key: 'create', label: '创建新应用', icon: <IconPlus size={14} />, run: startCreateApp },
              { key: 'import', label: '导入 AI 应用包', icon: <IconUpload size={14} />, run: () => bundleInputRef.current?.click() },
              { separator: true },
              { key: 'export-batch', label: '批量导出（仅应用）', icon: <IconDownload size={14} />, run: () => exportBatch(false) },
              { key: 'import-batch', label: '批量导入（仅应用）', icon: <IconUpload size={14} />, run: () => batchInputRef.current?.click() },
              { separator: true },
              { key: 'export-batch-full', label: '批量导出全量数据', icon: <IconDatabase size={14} />, run: () => exportBatch(true) },
              { key: 'import-batch-full', label: '批量导入全量数据', icon: <IconDatabase size={14} />, run: () => batchInputRef.current?.click() },
            ],
          }}
          onClose={() => setNewMenu(null)}
        />
      ) : null}

      <input
        ref={bundleInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onBundlePicked(file);
        }}
      />
      <input
        ref={batchInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onBatchPicked(file);
        }}
      />
      <input
        ref={dataInputRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onDataFilePicked(file);
        }}
      />

      {settingsApp ? (
        <AppSettingsDialog
          app={settingsApp}
          groups={groups}
          models={models}
          onClose={() => setSettingsApp(null)}
          onSaved={async (saved) => {
            setSettingsApp(null);
            await loadAll();
            setSelId(saved.id);
            await loadApp(saved.id);
          }}
        />
      ) : null}

      {groupDialog ? (
        <AppFieldDialog
          title={groupDialog.mode === 'create' ? '新建分组' : '重命名分组'}
          label="分组名称"
          initialValue={groupDialog.group?.name || ''}
          maxLength={30}
          busy={actionBusy}
          placeholder="例如：工具、游戏、实验"
          onSubmit={submitGroup}
          onClose={() => setGroupDialog(null)}
        />
      ) : null}

      {fieldDialog ? (
        fieldDialog.mode === 'name' ? (
          <AppFieldDialog
            title="重命名应用"
            label="应用名称（地址不变）"
            initialValue={fieldDialog.app.name}
            maxLength={60}
            busy={actionBusy}
            placeholder="给应用起个好认的名字"
            onSubmit={renameApp}
            onClose={() => setFieldDialog(null)}
          />
        ) : (
          <AppFieldDialog
            title="应用简介"
            label="一句话介绍这个应用（列表与分享时展示）"
            initialValue={fieldDialog.app.description}
            multiline
            maxLength={300}
            busy={actionBusy}
            placeholder="它是做什么的、适合谁用"
            onSubmit={saveIntro}
            onClose={() => setFieldDialog(null)}
          />
        )
      ) : null}

      {goalApp ? (
        <AppFieldDialog
          title="应用目标"
          label="这个应用当前要解决的问题（每轮生成都会带上）"
          initialValue={goalApp.goal || ''}
          multiline
          maxLength={500}
          busy={actionBusy}
          placeholder="例如：先做出一个能用的口算卡片，再加计时和错题本"
          onSubmit={saveGoal}
          onClose={() => setGoalApp(null)}
        />
      ) : null}

      {timeApp ? (
        <AppTimeDialog app={timeApp} busy={actionBusy} onSubmit={saveStartedAt} onClose={() => setTimeApp(null)} />
      ) : null}

      {slugApp ? (
        <AppSlugDialog app={slugApp} busy={actionBusy} onSubmit={saveSlug} onClose={() => setSlugApp(null)} />
      ) : null}

      {coverApp ? (
        <AppCoverDialog
          app={coverApp}
          busy={actionBusy}
          onSubmit={uploadCover}
          onRemove={removeCover}
          onClose={() => setCoverApp(null)}
        />
      ) : null}

      {versionOpen && app ? (
        <VersionManagerModal
          app={app}
          versions={versions}
          deployedVersionId={app.currentVersionId}
          busy={actionBusy}
          onCreateVersion={createVersion}
          onDeployVersion={(v) => deploy(v.id)}
          onDeleteVersion={deleteVersion}
          onPreviewVersion={(v) => {
            setPreviewVersionId(v.id);
            setPreviewTab('preview');
            setVersionOpen(false);
            if (narrow) setMobilePane('preview');
          }}
          onClose={() => setVersionOpen(false)}
        />
      ) : null}

      {convApp ? (
        <ConversationDataDialog
          app={convApp}
          onChanged={async (msg) => {
            toast(msg);
            if (convApp.id === app?.id) await loadApp(convApp.id);
            await loadAll();
          }}
          onNewSession={async () => {
            if (convApp.id !== app?.id) {
              await api.newAiAppSession(convApp.id);
            } else {
              await newSession();
            }
            setConvApp(null);
          }}
          onClose={() => setConvApp(null)}
        />
      ) : null}

      {usageApp ? <UsageDialog app={usageApp} onClose={() => setUsageApp(null)} /> : null}

      {shareApp ? (
        <ShareDialog
          app={shareApp}
          url={`${window.location.origin}${hostUrl(shareApp)}`}
          passwords={shareApp.access?.locked ? (shareApp.access.passwords || []) : []}
          onClose={() => setShareApp(null)}
        />
      ) : null}

      {pwdApp ? (
        <AppPasswordDialog
          app={pwdApp}
          busy={actionBusy}
          onSubmit={savePasswords}
          onClose={() => setPwdApp(null)}
        />
      ) : null}

      {lockResult ? (
        <AppLockResultDialog
          app={lockResult.app}
          password={lockResult.password}
          onClose={() => setLockResult(null)}
        />
      ) : null}

      {dataImport ? (
        <ImportDataDialog
          app={dataImport.app}
          file={dataImport.file}
          busy={importBusy}
          onConfirm={confirmImportData}
          onClose={() => !importBusy && setDataImport(null)}
        />
      ) : null}

      {modelSettingsOpen ? (
        <Modal
          title="管理模型"
          onClose={() => { setModelSettingsOpen(false); loadAll(); }}
          wide
          sheetClassName="ai-model-settings-sheet"
          bodyClassName="ai-model-settings-body"
          bodyStyle={{ padding: '14px 16px' }}
          footer={(
            <div className="modal-actions">
              <button type="button" className="btn ghost mini"
                onClick={() => { setModelSettingsOpen(false); loadAll(); }}>关闭</button>
            </div>
          )}
        >
          <ModelSettings embedded />
        </Modal>
      ) : null}

      {confirmAction ? (
        <ConfirmDialog
          title="请确认"
          message={confirmAction.message}
          confirmText={confirmAction.label || '确认'}
          busy={actionBusy}
          onCancel={() => { if (!actionBusy) setConfirmAction(null); }}
          onConfirm={() => {
            const run = confirmAction.run;
            setConfirmAction(null);
            run?.();
          }}
        />
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="删除 AI 应用"
          message={`删除「${deleteTarget.name}」？应用的对话、版本、封面与生成文件会一起删除，且无法恢复。`}
          confirmText="删除"
          danger
          busy={deleteBusy}
          onCancel={() => { if (!deleteBusy) setDeleteTarget(null); }}
          onConfirm={removeApp}
        />
      ) : null}
    </div>
  );
}

function IconPencil() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}
