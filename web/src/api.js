const TOKEN_KEY = 'et_token';
const ROLE_KEY = 'et_role';
const LEARNER_KEY = 'et_learner';
const STAFF_KEY = 'et_staff';
const MODE_KEY = 'et_mode';
const TAB_PREFIX = 'et_tab_';

function tabGet(key) {
  try { return sessionStorage.getItem(TAB_PREFIX + key); } catch { return null; }
}

function tabSet(key, value) {
  try { sessionStorage.setItem(TAB_PREFIX + key, value); } catch { /* ignore */ }
}

function tabRemove(key) {
  try { sessionStorage.removeItem(TAB_PREFIX + key); } catch { /* ignore */ }
}

function clearTabSession() {
  tabRemove('token');
  tabRemove('role');
  tabRemove('learner');
  tabRemove('staff');
}

function hasTabSession() {
  return Boolean(tabGet('token') || tabGet('role'));
}

function parseJson(raw) {
  try { return JSON.parse(raw || 'null'); } catch { return null; }
}

/**
 * 管理员会话固定在 localStorage，跨标签共享；
 * 孩子、教师、家长查看等非管理员会话写在 sessionStorage，按标签页隔离。
 * 这样后台打开孩子端/教师端的新标签页时，不会互相覆盖登录身份。
 */
export const auth = {
  get token() {
    return tabGet('token') || localStorage.getItem(TOKEN_KEY) || '';
  },
  get role() {
    return tabGet('role') || localStorage.getItem(ROLE_KEY) || '';
  },
  get learner() {
    return parseJson(tabGet('learner')) || parseJson(localStorage.getItem(LEARNER_KEY));
  },
  get staff() {
    return parseJson(tabGet('staff')) || parseJson(localStorage.getItem(STAFF_KEY));
  },
  get mode() {
    return localStorage.getItem(MODE_KEY) || 'family';
  },
  set({ token, role, learner, staff, mode }) {
    const parentStored = localStorage.getItem(ROLE_KEY) === 'parent'
      && Boolean(localStorage.getItem(TOKEN_KEY));
    const tabScoped = role ? (role !== 'parent' && parentStored) : hasTabSession();
    // 管理员登录、或独立设备登录孩子/教师端时写本地存储；从管理员后台打开的新标签页用 sessionStorage 隔离。
    if (role === 'parent' || (role && !tabScoped)) clearTabSession();
    const set = (shortKey, localKey, value) => {
      if (tabScoped) tabSet(shortKey, value);
      else localStorage.setItem(localKey, value);
    };
    if (token) set('token', TOKEN_KEY, token);
    if (role) set('role', ROLE_KEY, role);
    if (learner !== undefined) set('learner', LEARNER_KEY, JSON.stringify(learner));
    if (staff !== undefined) set('staff', STAFF_KEY, JSON.stringify(staff));
    if (mode) localStorage.setItem(MODE_KEY, mode);
  },
  clear() {
    if (hasTabSession()) {
      clearTabSession();
      return;
    }
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ROLE_KEY);
    localStorage.removeItem(LEARNER_KEY);
    localStorage.removeItem(STAFF_KEY);
  },
};

async function request(path, { method = 'GET', body, form } = {}) {
  const headers = { ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) };
  if (!form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: form || (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    if (res.status === 401) auth.clear();
    throw err;
  }
  return data;
}

async function requestText(path) {
  const res = await fetch(`/api${path}`, {
    headers: { ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) },
  });
  const text = await res.text();
  if (!res.ok) {
    let data = null;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    if (res.status === 401) auth.clear();
    throw err;
  }
  return text;
}

async function requestBlob(path) {
  const res = await fetch(`/api${path}`, {
    headers: { ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) },
  });
  if (!res.ok) {
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    if (res.status === 401) auth.clear();
    throw err;
  }
  const disposition = res.headers.get('Content-Disposition') || '';
  let filename = '';
  const utfName = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfName) {
    try { filename = decodeURIComponent(utfName[1]); } catch { filename = ''; }
  }
  if (!filename) {
    const plain = disposition.match(/filename="?([^";]+)"?/i);
    if (plain) filename = plain[1];
  }
  return { blob: await res.blob(), filename };
}

export const api = {
  health: () => request('/health'),
  setupStatus: () => request('/setup/status'),
  setup: (body) => request('/setup', { method: 'POST', body }),
  pair: (code) => request('/auth/pair', { method: 'POST', body: { code } }),
  parentLogin: (username, password) => request('/auth/parent', { method: 'POST', body: { username, password } }),
  switchMode: (mode) => request('/auth/mode', { method: 'POST', body: { mode } }),
  staffLogin: (username, password) => request('/auth/staff', { method: 'POST', body: { username, password } }),
  guardianLogin: (code) => request('/auth/guardian', { method: 'POST', body: { code } }),
  switchLearner: (learnerId) => request('/auth/switch', { method: 'POST', body: { learnerId } }),
  me: () => request('/auth/me'),
  logout: () => request('/auth/logout', { method: 'POST' }),

  learners: (q = {}) => request(`/learners?${new URLSearchParams(q)}`),
  reorderLearners: (ids) => request('/learners/order', { method: 'PATCH', body: { ids } }),
  learnerGroups: (q = {}) => request(`/learner-groups?${new URLSearchParams(q)}`),
  createLearnerGroup: (body) => request('/learner-groups', { method: 'POST', body }),
  patchLearnerGroup: (id, body) => request(`/learner-groups/${id}`, { method: 'PATCH', body }),
  deleteLearnerGroup: (id) => request(`/learner-groups/${id}`, { method: 'DELETE' }),
  createLearner: (body) => request('/learners', { method: 'POST', body }),
  patchLearner: (id, body) => request(`/learners/${id}`, { method: 'PATCH', body }),
  learnerAiTeachers: (id) => request(`/learners/${id}/ai-teachers`),
  learnerSchoolTeachers: (id, q = {}) => request(`/learners/${id}/school-teachers?${new URLSearchParams(q)}`),
  createSchoolTeacher: (learnerId, body) => request(`/learners/${learnerId}/school-teachers`, { method: 'POST', body }),
  importSchoolTeachers: (learnerId, body) => request(`/learners/${learnerId}/school-teachers/import`, { method: 'POST', body }),
  updateSchoolTeacher: (id, body) => request(`/school-teachers/${id}`, { method: 'PATCH', body }),
  deleteSchoolTeacher: (id) => request(`/school-teachers/${id}`, { method: 'DELETE' }),
  createSchoolTeacherNote: (teacherId, body) => request(`/school-teachers/${teacherId}/notes`, { method: 'POST', body }),
  updateSchoolTeacherNote: (id, body) => request(`/school-teacher-notes/${id}`, { method: 'PATCH', body }),
  deleteSchoolTeacherNote: (id) => request(`/school-teacher-notes/${id}`, { method: 'DELETE' }),
  saveLearnerAiTeachers: (id, assignments) => request(`/learners/${id}/ai-teachers`, { method: 'PUT', body: { assignments } }),
  switchLearnerAiTeachers: (id, action) => request(`/learners/${id}/ai-teachers/stage-switch`, { method: 'POST', body: { action } }),
  deleteLearner: (id) => request(`/learners/${id}`, { method: 'DELETE' }),
  learnerPairCode: (id, kind = 'learner') => request(`/learners/${id}/pair-code?kind=${encodeURIComponent(kind)}`),
  resetLearnerPairCode: (id, kind = 'learner') => request(`/learners/${id}/pair-code`, { method: 'POST', body: { kind } }),
  today: (id) => request(`/learners/${id}/today`),
  aiStatus: () => request('/ai-status'),
  heartbeat: (id, body = {}) => request(`/learners/${id}/heartbeat`, { method: 'POST', body }),
  learnerUsage: (id) => request(`/learners/${id}/usage`),
  learnerUsageHistory: (id, days = 7) => request(`/learners/${id}/usage/history?days=${days}`),
  semesterOverview: (id, grade, term) => request(`/learners/${id}/semester-overview?${new URLSearchParams({ grade, term })}`),
  setTextbookProgress: (id, body) => request(`/learners/${id}/textbook-progress`, { method: 'PUT', body }),
  learnerExams: (id, grade, term) => request(`/learners/${id}/exams?${new URLSearchParams({ grade, term })}`),
  createExam: (id, body) => request(`/learners/${id}/exams`, { method: 'POST', body }),
  updateExam: (id, body) => request(`/exams/${id}`, { method: 'PATCH', body }),
  deleteExam: (id) => request(`/exams/${id}`, { method: 'DELETE' }),
  mistakeBooks: (id) => request(`/learners/${id}/mistake-books`),
  createMistakeBook: (id, body) => request(`/learners/${id}/mistake-books`, { method: 'POST', body }),
  mistakeBook: (id) => request(`/mistake-books/${id}`),
  updateMistakeBook: (id, body) => request(`/mistake-books/${id}`, { method: 'PATCH', body }),
  addMistakeEntry: (bookId, body) => request(`/mistake-books/${bookId}/entries`, { method: 'POST', body }),
  addMistakePhoto: (bookId, form) => request(`/mistake-books/${bookId}/entries/photo`, { method: 'POST', form }),
  mistakeEntryImageUrl: (id) => `/api/mistake-entries/${encodeURIComponent(id)}/image?token=${encodeURIComponent(auth.token)}`,
  updateMistakeEntry: (id, body) => request(`/mistake-entries/${id}`, { method: 'PATCH', body }),
  deleteMistakeEntry: (id) => request(`/mistake-entries/${id}`, { method: 'DELETE' }),
  resetLearnerUsage: (id, category = '') => request(`/learners/${id}/usage/reset`, { method: 'POST', body: { category } }),
  requestMoreTime: (id, category, minutes) => request(`/learners/${id}/usage/request`, {
    method: 'POST', body: { category, ...(minutes ? { minutes } : {}) },
  }),
  mailSettings: () => request('/parent/mail'),
  saveMailSettings: (body) => request('/parent/mail', { method: 'PUT', body }),
  testMail: (toEmail = '') => request('/parent/mail/test', { method: 'POST', body: { toEmail } }),
  messages: (q = {}) => request(`/messages?${new URLSearchParams(q)}`),
  messageUnread: () => request('/messages/unread'),
  aiActivity: () => request('/ai-activity'),
  sendMessage: (body) => request('/messages', { method: 'POST', body }),
  readMessage: (id) => request(`/messages/${id}/read`, { method: 'POST' }),
  readAllMessages: () => request('/messages/read-all', { method: 'POST' }),
  myMessages: () => request('/messages/my'),
  myMessageUnread: () => request('/messages/my/unread'),
  readMyMessage: (id) => request(`/messages/my/${id}/read`, { method: 'POST' }),
  readAllMyMessages: () => request('/messages/my/read-all', { method: 'POST' }),
  migrationModules: () => request('/migration/modules'),
  migrationExportUrl: () => `/api/migration/export?token=${encodeURIComponent(auth.token)}`,
  inspectMigration: (form) => request('/migration/inspect', { method: 'POST', form }),
  importMigration: (body) => request('/migration/import', { method: 'POST', body }),
  curriculum: (id, q = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
    return request(`/learners/${id}/curriculum${params.toString() ? `?${params}` : ''}`);
  },
  semesterPlan: (id, q = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
    return request(`/learners/${id}/plan${params.toString() ? `?${params}` : ''}`);
  },
  addSemesterGoal: (id, body) => request(`/learners/${id}/plan/goals`, { method: 'POST', body }),
  updateSemesterGoal: (id, goalId, body) => request(`/learners/${id}/plan/goals/${goalId}`, { method: 'PATCH', body }),
  deleteSemesterGoal: (id, goalId, q = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
    return request(`/learners/${id}/plan/goals/${goalId}${params.toString() ? `?${params}` : ''}`, { method: 'DELETE' });
  },
  generateSemesterPlan: (id, body = {}) => request(`/learners/${id}/plan/ai`, { method: 'POST', body }),
  previewSemesterPlan: (id, body = {}) => request(`/learners/${id}/plan/ai/preview`, { method: 'POST', body }),
  bulkSemesterGoals: (id, body = {}) => request(`/learners/${id}/plan/goals/bulk`, { method: 'POST', body }),
  learnerAudit: (id, q = {}) => request(`/learners/${id}/audit?${new URLSearchParams(q)}`),
  kidPrefs: (id, body) => request(`/learners/${id}/kid-prefs`, { method: 'PUT', body }),
  library: (edition, scope = '') => {
    const q = new URLSearchParams({ edition: edition || '人教版' });
    if (scope) q.set('scope', scope);
    return request(`/library?${q}`);
  },
  textbookDetail: (id) => request(`/textbooks/${id}`),
  textbookPages: (id) => request(`/textbooks/${id}/pages`),
  textbookPdfUrl: (id) => `/api/textbooks/${id}/pdf?token=${encodeURIComponent(auth.token)}`,
  learnerTextbookPages: (learnerId, id) => request(`/learners/${learnerId}/textbooks/${id}/pages`),
  learnerTextbookPdfUrl: (learnerId, id) => `/api/learners/${learnerId}/textbooks/${id}/pdf?token=${encodeURIComponent(auth.token)}`,
  deleteTextbook: (id) => request(`/textbooks/${id}`, { method: 'DELETE' }),
  archivedTextbooks: (edition = '') => request(`/textbooks/archived${edition ? `?edition=${encodeURIComponent(edition)}` : ''}`),
  restoreTextbook: (id) => request(`/textbooks/${id}/restore`, { method: 'POST' }),
  reparseTextbookToc: (id) => request(`/textbooks/${id}/reparse-toc`, { method: 'POST' }),
  renameTextbook: (id, title) => request(`/textbooks/${id}`, { method: 'PATCH', body: { title } }),
  exportTextbooks: (edition = 'all') => requestBlob(`/imports/textbooks/export?edition=${encodeURIComponent(edition)}`),
  inspectTextbookPackage: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/imports/textbooks/inspect', { method: 'POST', form });
  },
  commitTextbookPackage: (body) => request('/imports/textbooks/commit', { method: 'POST', body }),
  exportReadingPackage: (band = 'all') => requestBlob(`/imports/reading/export?band=${encodeURIComponent(band)}`),
  inspectReadingPackage: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/imports/reading/inspect', { method: 'POST', form });
  },
  commitReadingPackage: (body) => request('/imports/reading/commit', { method: 'POST', body }),
  exportSpecialPackage: (category = 'all') => requestBlob(`/imports/specials/export?category=${encodeURIComponent(category)}`),
  inspectSpecialPackage: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/imports/specials/inspect', { method: 'POST', form });
  },
  commitSpecialPackage: (body) => request('/imports/specials/commit', { method: 'POST', body }),

  lesson: (id) => request(`/lessons/${id}`),
  checkin: (id, stars = 2) => request(`/lessons/${id}/checkin`, { method: 'POST', body: { stars } }),

  practice: (id) => request(`/learners/${id}/practice`),
  practiceGenerate: (id, body = {}) => request(`/learners/${id}/practice/generate`, { method: 'POST', body }),
  attempt: (id, questionId, choice) => request(`/learners/${id}/attempts`, { method: 'POST', body: { questionId, choice } }),
  mistakes: (id) => request(`/learners/${id}/mistakes`),

  reading: (id) => request(`/learners/${id}/reading`),
  readingInfo: (bookId) => request(`/reading/${bookId}`),
  readingText: (bookId) => requestText(`/reading/${bookId}/text`),
  reparseReadingBook: (bookId) => request(`/reading/${bookId}/reparse`, { method: 'POST', body: {} }),
  readingFileUrl: (bookId) => `/api/reading/${bookId}/file?token=${encodeURIComponent(auth.token)}`,
  readingLibrary: (band = '') => request(`/reading-library${band ? `?band=${encodeURIComponent(band)}` : ''}`),
  readingGroups: () => request('/reading-library/groups'),
  createReadingGroup: (body) => request('/reading-library/groups', { method: 'POST', body }),
  patchReadingGroup: (id, body) => request(`/reading-library/groups/${id}`, { method: 'PATCH', body }),
  deleteReadingGroup: (id, mode = 'keep') => request(`/reading-library/groups/${id}?mode=${encodeURIComponent(mode)}`, { method: 'DELETE' }),
  moveReadingBook: (id, groupId) => request(`/reading-library/${id}`, { method: 'PATCH', body: { groupId } }),
  updateReadingBook: (id, body) => request(`/reading-library/${id}`, { method: 'PATCH', body }),
  mediaGroups: (kind) => request(`/media/groups?kind=${encodeURIComponent(kind)}`),
  createMediaGroup: (body) => request('/media/groups', { method: 'POST', body }),
  patchMediaGroup: (id, body) => request(`/media/groups/${id}`, { method: 'PATCH', body }),
  deleteMediaGroup: (id, mode = 'keep') => request(`/media/groups/${id}?mode=${encodeURIComponent(mode)}`, { method: 'DELETE' }),
  mediaFolderDetail: (id) => request(`/media/groups/${id}/detail`),
  mediaItems: (q = {}) => request(`/media/items?${new URLSearchParams(q)}`),
  createMediaLink: (body) => request('/media/items/link', { method: 'POST', body }),
  uploadMedia: (form) => request('/media/items/upload', { method: 'POST', form }),
  patchMediaItem: (id, body) => request(`/media/items/${id}`, { method: 'PATCH', body }),
  deleteMediaItem: (id) => request(`/media/items/${id}`, { method: 'DELETE' }),
  mediaFileUrl: (id) => `/api/media/items/${id}/file?token=${encodeURIComponent(auth.token)}`,
  inspectMediaDownload: (body) => request('/media/items/inspect', { method: 'POST', body }),
  mediaDownload: (body) => request('/media/items/download', { method: 'POST', body }),
  mediaToolsStatus: () => request('/media/tools/status'),
  installMediaTools: () => request('/media/tools/install', { method: 'POST', body: {} }),
  mediaJob: (id) => request(`/media/jobs/${id}`),
  mediaJobs: () => request('/media/jobs'),
  mediaCoverUrl: (id) => `/api/media/items/${id}/cover?token=${encodeURIComponent(auth.token)}`,
  myMedia: () => request('/media/my'),
  mediaStudy: (itemId, learnerId) => request(`/media/items/${itemId}/study?learnerId=${encodeURIComponent(learnerId || '')}`),
  mediaStudyGenerate: (itemId, learnerId) => request(`/media/items/${itemId}/study/generate`, { method: 'POST', body: { learnerId } }),
  mediaStudyProgress: (itemId, body) => request(`/media/items/${itemId}/study/progress`, { method: 'POST', body }),
  mediaPlayInfo: (id) => request(`/media/items/${id}/play`),
  mediaGrants: (sourceType, sourceId) => request(`/media/grants?sourceType=${encodeURIComponent(sourceType)}&sourceId=${encodeURIComponent(sourceId)}`),
  saveMediaGrants: (body) => request('/media/grants', { method: 'PUT', body }),
  mediaGrantSummary: (kind) => request(`/media/grant-summary?kind=${encodeURIComponent(kind)}`),
  mediaMoveCheck: (body) => request('/media/move-check', { method: 'POST', body }),

  activities: () => request('/activities'),
  createActivity: (body) => request('/activities', { method: 'POST', body }),
  updateActivity: (id, body) => request(`/activities/${id}`, { method: 'PATCH', body }),
  deleteActivity: (id) => request(`/activities/${id}`, { method: 'DELETE' }),
  activityFull: (id) => request(`/activities/${id}/full`),
  createActivityDay: (id, body) => request(`/activities/${id}/days`, { method: 'POST', body }),
  updateActivityDay: (id, dayId, body) => request(`/activities/${id}/days/${dayId}`, { method: 'PATCH', body }),
  deleteActivityDay: (id, dayId) => request(`/activities/${id}/days/${dayId}`, { method: 'DELETE' }),
  createActivityItem: (id, body) => request(`/activities/${id}/items`, { method: 'POST', body }),
  updateActivityItem: (id, itemId, body) => request(`/activities/${id}/items/${itemId}`, { method: 'PATCH', body }),
  deleteActivityItem: (id, itemId) => request(`/activities/${id}/items/${itemId}`, { method: 'DELETE' }),
  createActivityLog: (id, body) => request(`/activities/${id}/logs`, { method: 'POST', body }),
  deleteActivityLog: (id, logId) => request(`/activities/${id}/logs/${logId}`, { method: 'DELETE' }),
  uploadActivityMedia: (id, form) => request(`/activities/${id}/media`, { method: 'POST', form }),
  updateActivityMedia: (id, mediaId, body) => request(`/activities/${id}/media/${mediaId}`, { method: 'PATCH', body }),
  deleteActivityMedia: (id, mediaId) => request(`/activities/${id}/media/${mediaId}`, { method: 'DELETE' }),
  activityMediaUrl: (id, mediaId) => `/api/activities/${id}/media/${mediaId}/file?token=${encodeURIComponent(auth.token)}`,
  uploadActivityCover: (id, form) => request(`/activities/${id}/cover`, { method: 'POST', form }),
  activityCoverUrl: (id, version = '') => `/api/activities/${id}/cover/file?token=${encodeURIComponent(auth.token)}${version ? `&v=${encodeURIComponent(version)}` : ''}`,
  aiActivityItinerary: (id, body) => request(`/activities/${id}/ai/itinerary`, { method: 'POST', body }),
  aiActivityCaption: (id, body) => request(`/activities/${id}/ai/caption`, { method: 'POST', body }),
  createActivityVideo: (id, body) => request(`/activities/${id}/videos`, { method: 'POST', body }),
  activityVideoStatus: (id, videoId) => request(`/activities/${id}/videos/${videoId}/status`),
  deleteActivityVideo: (id, videoId) => request(`/activities/${id}/videos/${videoId}`, { method: 'DELETE' }),
  activityVideoUrl: (id, videoId) => `/api/activities/${id}/videos/${videoId}/file?token=${encodeURIComponent(auth.token)}`,
  regenerateMediaCover: (id) => request(`/media/items/${id}/cover`, { method: 'POST', body: {} }),

  mcpClients: () => request('/mcp-clients'),
  mcpScopes: () => request('/mcp-clients/scopes'),
  createMcpClient: (body) => request('/mcp-clients', { method: 'POST', body }),
  rotateMcpClient: (id, body) => request(`/mcp-clients/${id}/rotate`, { method: 'POST', body }),
  revokeOldMcpToken: (id) => request(`/mcp-clients/${id}/revoke-old`, { method: 'POST', body: {} }),
  setMcpClientDisabled: (id, disabled) => request(`/mcp-clients/${id}/${disabled ? 'disable' : 'enable'}`, { method: 'POST', body: {} }),
  deleteMcpClient: (id) => request(`/mcp-clients/${id}`, { method: 'DELETE' }),
  downloadMcpBundle: async (id, body = {}) => {
    const res = await fetch(`/api/mcp-clients/${id}/bundle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      if (res.status === 401) auth.clear();
      throw new Error(data?.message || data?.error || `下载失败（HTTP ${res.status}）`);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = match ? decodeURIComponent(match[1]) : 'easy-tutor-mcp.zip';
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return filename;
  },

  appCredentials: () => request('/app-credentials'),
  appCredentialScopes: () => request('/app-credentials/scopes'),
  createAppCredential: (body) => request('/app-credentials', { method: 'POST', body }),
  updateAppCredential: (appId, body) => request(`/app-credentials/${appId}`, { method: 'PUT', body }),
  resetAppCredentialKey: (appId, body) => request(`/app-credentials/${appId}/reset`, { method: 'POST', body }),
  deleteAppCredential: (appId) => request(`/app-credentials/${appId}`, { method: 'DELETE' }),
  appCredentialLogs: (appId, q = {}) => request(`/app-credentials/${appId}/logs?${new URLSearchParams(q)}`),

  homeworkList: (learnerId, q = {}) => request(`/learners/${learnerId}/homework?${new URLSearchParams(q)}`),
  homeworkSummary: (learnerId, q = {}) => request(`/learners/${learnerId}/homework/summary?${new URLSearchParams(q)}`),
  createHomework: (learnerId, body) => request(`/learners/${learnerId}/homework`, { method: 'POST', body }),
  importHomework: (learnerId, form) => request(`/learners/${learnerId}/homework/import`, { method: 'POST', form }),
  patchHomework: (id, body) => request(`/homework/${id}`, { method: 'PATCH', body }),
  setHomeworkAiHelp: (id, enabled) => request(`/homework/${id}/ai-help`, { method: 'PATCH', body: { enabled } }),
  reviewHomework: (id, body) => request(`/homework/${id}/review`, { method: 'PATCH', body }),
  deleteHomework: (id) => request(`/homework/${id}`, { method: 'DELETE' }),
  homeworkFileUrl: (id) => `/api/homework/${id}/file?token=${encodeURIComponent(auth.token)}`,
  homeworkTutorHistory: (learnerId, homeworkId) => request(`/learners/${learnerId}/homework/${homeworkId}/tutor`),
  askHomeworkTutor: (learnerId, homeworkId, body) => request(`/learners/${learnerId}/homework/${homeworkId}/tutor`, { method: 'POST', body }),
  askHomeworkTutorStream: async (learnerId, homeworkId, body, handlers = {}) => {
    const res = await fetch(`/api/learners/${learnerId}/homework/${homeworkId}/tutor?stream=1`, {
      method: 'POST',
      headers: {
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let doneData = null;
    let streamError = null;
    const dispatch = (block) => {
      let event = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) return;
      let data = null;
      try { data = JSON.parse(dataLines.join('\n')); } catch { return; }
      if (event === 'delta') handlers.delta?.(data);
      else if (event === 'done') doneData = data;
      else if (event === 'error') streamError = new Error(data?.message || 'AI 老师暂时无法回答');
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        dispatch(block);
        index = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) dispatch(buffer);
    if (streamError) throw streamError;
    return doneData;
  },
  homeworkEvaluations: (homeworkId) => request(`/homework/${homeworkId}/evaluations`),
  evaluateHomework: (homeworkId, form) => request(`/homework/${homeworkId}/evaluations`, { method: 'POST', form }),
  submitHomeworkPhotos: (learnerId, homeworkId, form) => request(`/learners/${learnerId}/homework/${homeworkId}/submissions`, { method: 'POST', form }),
  evaluateHomeworkSubmission: (homeworkId, submissionId) => request(`/homework/${homeworkId}/submissions/${submissionId}/evaluate`, { method: 'POST', body: {} }),
  homeworkEvaluationFileUrl: (homeworkId, evaluationId, index) => `/api/homework/${homeworkId}/evaluations/${evaluationId}/files/${index}/file?token=${encodeURIComponent(auth.token)}`,

  aiTeachers: () => request('/ai-teachers'),
  aiTeacherAssignLearners: (id, learnerIds) => request(`/ai-teachers/${id}/learners`, { method: 'PUT', body: { learnerIds } }),
  createAiTeacher: (body) => request('/ai-teachers', { method: 'POST', body }),
  patchAiTeacher: (id, body) => request(`/ai-teachers/${id}`, { method: 'PATCH', body }),
  cloneAiTeacher: (id) => request(`/ai-teachers/${id}/clone`, { method: 'POST', body: {} }),
  resetAiTeacher: (id) => request(`/ai-teachers/${id}/reset`, { method: 'POST', body: {} }),
  deleteAiTeacher: (id) => request(`/ai-teachers/${id}`, { method: 'DELETE' }),
  importAiTeacher: (form) => request('/ai-teachers/import', { method: 'POST', form }),
  importAiTeacherUrl: (body) => request('/ai-teachers/import', { method: 'POST', body }),

  specials: () => request('/specials'),
  createSpecial: (body) => request('/specials', { method: 'POST', body }),
  patchSpecial: (id, body) => request(`/specials/${id}`, { method: 'PATCH', body }),
  deleteSpecial: (id) => request(`/specials/${id}`, { method: 'DELETE' }),
  learnerSpecials: (id) => request(`/learners/${id}/specials`),
  childContentOverview: (id) => request(`/learners/${id}/content-overview`),
  completeSpecial: (id, moduleId) => request(`/learners/${id}/specials/${moduleId}/complete`, { method: 'POST', body: {} }),
  readingBook: (bookId, learnerId = '') => request(`/reading/${bookId}${learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : ''}`),
  readingChapter: (bookId, idx) => request(`/reading/${bookId}/chapter/${idx}`),
  chapterDone: (bookId, chapterIndex) => request(`/reading/${bookId}/chapter-done`, { method: 'POST', body: { chapterIndex } }),
  recommended: (band) => request(`/recommended${band ? `?band=${encodeURIComponent(band)}` : ''}`),

  previewFile: async (formData) => {
    const res = await fetch('/api/imports/preview', {
      method: 'POST',
      headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {},
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.data = data;
      throw err;
    }
    return data;
  },
  previewUrl: (body) => request('/imports/preview', { method: 'POST', body }),
  commitImport: (body) => request('/imports/commit', { method: 'POST', body }),
  deleteBook: (id) => request(`/books/${id}`, { method: 'DELETE' }),
  deleteReading: (id) => request(`/reading-library/${id}`, { method: 'DELETE' }),

  aiApps: () => request('/ai-apps'),
  createAiApp: (body) => request('/ai-apps', { method: 'POST', body }),
  patchAiApp: (id, body) => request(`/ai-apps/${id}`, { method: 'PATCH', body }),
  deleteAiApp: (id) => request(`/ai-apps/${id}`, { method: 'DELETE' }),
  aiAppDetail: (id) => request(`/ai-apps/${id}`),
  aiAppMessages: (id, params = {}) => {
    const qs = new URLSearchParams();
    if (params.before) qs.set('before', params.before);
    if (params.limit) qs.set('limit', String(params.limit));
    return request(`/ai-apps/${id}/messages${qs.toString() ? `?${qs}` : ''}`);
  },
  aiAppChat: (id, message, options = {}) => request(`/ai-apps/${id}/chat`, { method: 'POST', body: { message, ...options } }),
  stopAiApp: (id) => request(`/ai-apps/${id}/stop`, { method: 'POST', body: {} }),
  aiAppContext: (id) => request(`/ai-apps/${id}/context`),
  compactAiAppContext: (id) => request(`/ai-apps/${id}/context/compact`, { method: 'POST', body: {} }),
  setAiAppGoal: (id, goal) => request(`/ai-apps/${id}/goal`, { method: 'PUT', body: { goal } }),
  /** SSE 流式生成：逐段回调 delta，最后回调 done；返回 done 数据。 */
  aiAppChatStream: async (id, message, options = {}, handlers = {}) => {    const { signal, ...rest } = options;
    const res = await fetch(`/api/ai-apps/${id}/chat/stream`, {
      method: 'POST',
      headers: {
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message, ...rest }),
      signal,
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let doneData = null;
    let streamError = null;
    const dispatch = (block) => {
      let event = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) return;
      let data = null;
      try { data = JSON.parse(dataLines.join('\n')); } catch { return; }
      if (event === 'delta') handlers.delta?.(data);
      else if (event === 'tool') handlers.tool?.(data);
      else if (event === 'done') doneData = data;
      else if (event === 'error') streamError = new Error(data?.message || '生成失败');
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        dispatch(block);
        index = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) dispatch(buffer);
    if (streamError) throw streamError;
    return doneData;
  },
  aiAppVersions: (id) => request(`/ai-apps/${id}/versions`),
  createAiAppVersion: (id) => request(`/ai-apps/${id}/versions`, { method: 'POST', body: {} }),
  deleteAiAppVersion: (id, versionId) => request(`/ai-apps/${id}/versions/${versionId}`, { method: 'DELETE' }),
  deployAiApp: (id, versionId) => request(`/ai-apps/${id}/deploy`, { method: 'POST', body: { versionId } }),
  offlineAiApp: (id) => request(`/ai-apps/${id}/offline`, { method: 'POST', body: {} }),
  aiAppFile: (id, versionId, path) => request(`/ai-apps/${id}/file?${new URLSearchParams({ versionId: versionId || '', path: path || 'index.html' })}`),
  updateAiAppStartedAt: (id, startedAt) => request(`/ai-apps/${id}/started-at`, { method: 'PUT', body: { startedAt } }),
  updateAiAppSlug: (id, slug) => request(`/ai-apps/${id}/slug`, { method: 'PUT', body: { slug } }),
  updateAiAppAccess: (id, locked) => request(`/ai-apps/${id}/access`, { method: 'PUT', body: { locked } }),
  updateAiAppPasswords: (id, passwords) => request(`/ai-apps/${id}/passwords`, { method: 'PUT', body: { passwords } }),
  updateAiAppNotice: (id, enabled) => request(`/ai-apps/${id}/ai-notice`, { method: 'PUT', body: { enabled } }),
  updateAiAppAi: (id, enabled) => request(`/ai-apps/${id}/ai`, { method: 'PUT', body: { enabled } }),
  newAiAppSession: (id) => request(`/ai-apps/${id}/new-session`, { method: 'POST', body: {} }),
  aiAppConversationStats: (id) => request(`/ai-apps/${id}/conversation-stats`),
  clearAiAppMessages: (id, before = '') => request(`/ai-apps/${id}/messages${before ? `?before=${encodeURIComponent(before)}` : ''}`, { method: 'DELETE' }),
  exportAiApp: (id, withData = false) => request(`/ai-apps/${id}/export${withData ? '?data=1' : ''}`),
  importAiAppData: (id, bundle) => request(`/ai-apps/${id}/import-data`, { method: 'POST', body: bundle }),
  importAiApp: (bundle) => request('/ai-apps/import', { method: 'POST', body: bundle }),
  /** 封面/Logo/分享背景：直接发原始文件字节，避免 base64 撑爆 2MB JSON 限制 */
  uploadAiAppCover: async (id, kind, file) => {
    const res = await fetch(`/api/ai-apps/${id}/cover?kind=${encodeURIComponent(kind)}`, {
      method: 'POST',
      headers: {
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        'Content-Type': file.type || 'application/octet-stream',
      },
      body: file,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  },
  deleteAiAppCover: (id, kind) => request(`/ai-apps/${id}/cover?kind=${encodeURIComponent(kind)}`, { method: 'DELETE' }),
  generateAiAppCoverDesign: (id, body) => request(`/ai-apps/${id}/cover/design`, { method: 'POST', body }),
  aiAppAssetUrl: (id, kind) => `/api/ai-apps/${id}/asset/${kind}/${encodeURIComponent(auth.token)}`,
  createAiAppGroup: (name) => request('/ai-apps/groups', { method: 'POST', body: { name } }),
  patchAiAppGroup: (id, name) => request(`/ai-apps/groups/${id}`, { method: 'PATCH', body: { name } }),
  deleteAiAppGroup: (id) => request(`/ai-apps/groups/${id}`, { method: 'DELETE' }),
  reorderAiAppGroups: (ids) => request('/ai-apps/groups/order', { method: 'PUT', body: { ids } }),
  learnerAiApps: (id) => request(`/learners/${id}/ai-apps`),
  aiAppPreviewUrl: (id, versionId) => `/api/ai-apps/${id}/preview/${versionId}/${encodeURIComponent(auth.token)}/`,
  aiAppHostUrl: (idOrSlug) => `/api/ai-apps/${encodeURIComponent(idOrSlug)}/host/${encodeURIComponent(auth.token)}/`,
  usageEntity: (params) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
    }
    return request(`/usage/entity?${qs.toString()}`);
  },

  agentHealth: () => request('/agent/health'),
  agentRuns: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent/runs${qs.toString() ? `?${qs}` : ''}`);
  },
  agentRun: (id) => request(`/agent/runs/${id}`),
  agentRestart: (name) => request(`/agent/runtimes/${name}/restart`, { method: 'POST' }),

  agentPlatformDefinitions: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent-platform/definitions${qs.toString() ? `?${qs}` : ''}`);
  },
  agentPlatformInstances: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent-platform/instances${qs.toString() ? `?${qs}` : ''}`);
  },
  agentPlatformThreads: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent-platform/threads${qs.toString() ? `?${qs}` : ''}`);
  },
  agentPlatformCreateThread: (body) => request('/agent-platform/threads', { method: 'POST', body }),
  agentPlatformThread: (id) => request(`/agent-platform/threads/${id}`),
  agentPlatformDeleteThread: (id) => request(`/agent-platform/threads/${id}`, { method: 'DELETE' }),
  agentPlatformUpdateThread: (id, body) => request(`/agent-platform/threads/${id}`, { method: 'PATCH', body }),
  agentPlatformSend: (id, content, options = {}) => request(`/agent-platform/threads/${id}/messages`, { method: 'POST', body: { content, ...options } }),
  agentPlatformSendStream: async (id, content, options = {}, handlers = {}) => {
    const res = await fetch(`/api/agent-platform/threads/${id}/messages?stream=1`, {
      method: 'POST',
      headers: {
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content, ...options }),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let doneData = null;
    let streamError = null;
    const dispatch = (block) => {
      let event = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) return;
      let data = null;
      try { data = JSON.parse(dataLines.join('\n')); } catch { return; }
      if (event === 'delta') handlers.delta?.(data);
      else if (event === 'done') doneData = data;
      else if (event === 'error') streamError = new Error(data?.message || 'AI 老师暂时无法回答');
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        dispatch(block);
        index = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) dispatch(buffer);
    if (streamError) throw streamError;
    return doneData;
  },
  agentPlatformSummarize: (id) => request(`/agent-platform/threads/${id}/summarize`, { method: 'POST', body: {} }),
  agentPlatformQuota: (learnerId) => request(`/agent-platform/quotas/${encodeURIComponent(learnerId)}`),
  agentPlatformReview: (learnerId, subject = '') => request(`/agent-platform/learners/${encodeURIComponent(learnerId)}/review${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`),
  agentPlatformDirectives: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent-platform/directives${qs.toString() ? `?${qs}` : ''}`);
  },
  agentPlatformCreateDirective: (body) => request('/agent-platform/directives', { method: 'POST', body }),
  agentPlatformDraftDirective: (body) => request('/agent-platform/directives/draft', { method: 'POST', body }),
  agentPlatformApproveDirective: (id) => request(`/agent-platform/directives/${id}/approve`, { method: 'POST', body: {} }),
  agentPlatformRevokeDirective: (id) => request(`/agent-platform/directives/${id}/revoke`, { method: 'POST', body: {} }),
  agentPlatformEvalCases: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent-platform/eval/cases${qs.toString() ? `?${qs}` : ''}`);
  },
  agentPlatformCreateEvalCase: (body) => request('/agent-platform/eval/cases', { method: 'POST', body }),
  agentPlatformUpdateEvalCase: (id, body) => request(`/agent-platform/eval/cases/${id}`, { method: 'PATCH', body }),
  agentPlatformDeleteEvalCase: (id) => request(`/agent-platform/eval/cases/${id}`, { method: 'DELETE' }),
  agentPlatformEvalBatches: (limit = 20) => request(`/agent-platform/eval/batches?limit=${limit}`),
  agentPlatformEvalRuns: (batchId, limit = 100) => request(`/agent-platform/eval/batches/${batchId}/runs?limit=${limit}`),
  agentPlatformRunEval: (body) => request('/agent-platform/eval/run', { method: 'POST', body }),
  agentPlatformEvalSummary: (days = 7) => request(`/agent-platform/eval/summary?days=${days}`),
  agentPlatformCanary: () => request('/agent-platform/canary'),
  agentPlatformSaveCanary: (body) => request('/agent-platform/canary', { method: 'PUT', body }),
  agentPlans: (learnerId, params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/agent-platform/learners/${encodeURIComponent(learnerId)}/plans${qs.toString() ? `?${qs}` : ''}`);
  },
  agentPlanGenerate: (learnerId, body) => request(`/agent-platform/learners/${encodeURIComponent(learnerId)}/plans`, { method: 'POST', body }),
  agentPlan: (id) => request(`/agent-platform/plans/${id}`),
  agentPlanCollaboration: (id) => request(`/agent-platform/plans/${id}/collaboration`),
  agentPlanSetAutonomy: (id, level) => request(`/agent-platform/plans/${id}/autonomy`, { method: 'PUT', body: { level } }),
  agentPlanDailyReport: (learnerId, date = '') => request(`/agent-platform/learners/${encodeURIComponent(learnerId)}/plans/daily-report${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  agentSchedulerRun: () => request('/agent-platform/scheduler/run', { method: 'POST', body: {} }),
  agentPlanApprove: (id) => request(`/agent-platform/plans/${id}/approve`, { method: 'POST', body: {} }),
  agentPlanDelete: (id) => request(`/agent-platform/plans/${id}`, { method: 'DELETE' }),
  agentPlanPause: (id) => request(`/agent-platform/plans/${id}/pause`, { method: 'POST', body: {} }),
  agentPlanResume: (id) => request(`/agent-platform/plans/${id}/resume`, { method: 'POST', body: {} }),
  agentPlanSync: (id) => request(`/agent-platform/plans/${id}/sync`, { method: 'POST', body: {} }),
  agentPlanActivateStep: (id, stepId) => request(`/agent-platform/plans/${id}/steps/${stepId}/activate`, { method: 'POST', body: {} }),
  agentPlanPractice: (id, stepId, body = {}) => request(`/agent-platform/plans/${id}/steps/${stepId}/practice`, { method: 'POST', body }),
  agentPlanTaskQuestions: (id, taskId) => request(`/agent-platform/plans/${id}/tasks/${taskId}/questions`),
  agentPlanApproveTask: (id, taskId) => request(`/agent-platform/plans/${id}/tasks/${taskId}/approve`, { method: 'POST', body: {} }),
  agentPlanDiscardTask: (id, taskId) => request(`/agent-platform/plans/${id}/tasks/${taskId}/discard`, { method: 'POST', body: {} }),

  visualCatalog: () => request('/visuals/catalog'),
  visualGenerate: (body) => request('/visuals/generate', { method: 'POST', body }),
  researchCreate: (body) => request('/research', { method: 'POST', body }),
  researchList: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/research${qs.toString() ? `?${qs}` : ''}`);
  },
  researchGet: (id) => request(`/research/${id}`),
  creativeProjects: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/creative/projects${qs.toString() ? `?${qs}` : ''}`);
  },
  creativeCreate: (body) => request('/creative/projects', { method: 'POST', body }),
  creativeGet: (id) => request(`/creative/projects/${id}`),
  creativeArt: (id, index) => request(`/creative/projects/${id}/scenes/${index}/art`, { method: 'POST', body: {} }),
  creativeDelete: (id) => request(`/creative/projects/${id}`, { method: 'DELETE' }),
  partnerPersonas: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/partners/personas${qs.toString() ? `?${qs}` : ''}`);
  },
  learnerExperts: (learnerId) => request(`/partners/learners/${encodeURIComponent(learnerId)}/experts`),
  saveLearnerExperts: (learnerId, expertIds) => request(`/partners/learners/${encodeURIComponent(learnerId)}/experts`, {
    method: 'PUT', body: { expertIds },
  }),
  partnerCreatePersona: (body) => request('/partners/personas', { method: 'POST', body }),
  partnerImportPersona: (body) => request('/partners/personas/import', { method: 'POST', body }),
  partnerUpdatePersona: (id, body) => request(`/partners/personas/${id}`, { method: 'PATCH', body }),
  partnerDeletePersona: (id) => request(`/partners/personas/${id}`, { method: 'DELETE' }),
  partnerAssignExpertLearners: (id, learnerIds) => request(`/partners/experts/${id}/learners`, { method: 'PUT', body: { learnerIds } }),
  partnerThreads: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/partners/threads${qs.toString() ? `?${qs}` : ''}`);
  },
  partnerThread: (id) => request(`/partners/threads/${id}`),
  partnerCreateThread: (body) => request('/partners/threads', { method: 'POST', body }),
  partnerUpdateThread: (id, body) => request(`/partners/threads/${id}`, { method: 'PATCH', body }),
  partnerSend: (id, content, options = {}) => request(`/partners/threads/${id}/messages`, { method: 'POST', body: { content, ...options } }),
  partnerDeleteThread: (id) => request(`/partners/threads/${id}`, { method: 'DELETE' }),
  kbOverview: () => request('/kb/overview'),
  kbSources: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== '' && value !== undefined && value !== null) qs.set(key, String(value));
    }
    return request(`/kb/sources${qs.toString() ? `?${qs}` : ''}`);
  },
  kbSource: (id, params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== '' && value !== undefined && value !== null) qs.set(key, String(value));
    }
    return request(`/kb/sources/${encodeURIComponent(id)}${qs.toString() ? `?${qs}` : ''}`);
  },
  kbChunks: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== '' && value !== undefined && value !== null) qs.set(key, String(value));
    }
    return request(`/kb/chunks${qs.toString() ? `?${qs}` : ''}`);
  },
  kbRebuild: () => request('/kb/rebuild', { method: 'POST', body: {} }),
  kbScopes: () => request('/kb/scopes'),
  kbFiles: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== '' && value !== undefined && value !== null) qs.set(key, String(value));
    }
    return request(`/kb/files${qs.toString() ? `?${qs}` : ''}`);
  },
  kbUploadDocument: (form) => request('/kb/documents', { method: 'POST', form }),
  kbDeleteDocument: (id) => request(`/kb/documents/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  kbDocumentFileUrl: (id) => `/api/kb/documents/${encodeURIComponent(id)}/file?token=${encodeURIComponent(auth.token)}`,
  kbMyDocuments: () => request('/kb/my/documents'),
  kbMyFamilySources: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== '' && value !== undefined && value !== null) qs.set(key, String(value));
    }
    return request(`/kb/my/family-sources${qs.toString() ? `?${qs}` : ''}`);
  },
  kbStudentDocuments: (learnerId) => request(`/kb/student-documents?learnerId=${encodeURIComponent(learnerId)}`),
  kbUploadStudentDocument: (form) => request('/kb/student-documents', { method: 'POST', form }),
  kbFileReindex: ({ kind, refId }) => request('/kb/files/reindex', { method: 'POST', body: { kind, refId } }),
  kbSourceReindex: (id) => request(`/kb/sources/${encodeURIComponent(id)}/reindex`, { method: 'POST', body: {} }),
  kbSourceRemove: (id) => request(`/kb/sources/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  kbSearch: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/kb/search?${qs}`);
  },
  kbCoverage: () => request('/kb/coverage'),
  kbReview: () => request('/kb/review'),
  kbEvalCases: () => request('/kb/eval/cases'),
  kbEvalCreate: (body) => request('/kb/eval/cases', { method: 'POST', body }),
  kbEvalDelete: (id) => request(`/kb/eval/cases/${id}`, { method: 'DELETE' }),
  kbEvalRun: () => request('/kb/eval/run', { method: 'POST', body: {} }),
  kbEvalRuns: () => request('/kb/eval/runs'),
  kbCards: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
    return request(`/kb/cards${qs.toString() ? `?${qs}` : ''}`);
  },
  kbCard: (id) => request(`/kb/cards/${id}`),
  kbCardCreate: (body) => request('/kb/cards', { method: 'POST', body }),
  kbCardUpdate: (id, body) => request(`/kb/cards/${id}`, { method: 'PATCH', body }),
  kbCardAddRef: (id, body) => request(`/kb/cards/${id}/refs`, { method: 'POST', body }),
  kbCardRemoveRef: (id, refId) => request(`/kb/cards/${id}/refs/${refId}`, { method: 'DELETE' }),
  kbCardSubmit: (id) => request(`/kb/cards/${id}/submit`, { method: 'POST', body: {} }),
  kbCardPublish: (id) => request(`/kb/cards/${id}/publish`, { method: 'POST', body: {} }),
  kbCardArchive: (id) => request(`/kb/cards/${id}/archive`, { method: 'POST', body: {} }),
  kbCardVersions: (id) => request(`/kb/cards/${id}/versions`),

  learnerMemory: (id) => request(`/learners/${id}/memory`),
  createMemoryFact: (id, body) => request(`/learners/${id}/memory/facts`, { method: 'POST', body }),
  generateMemoryCandidates: (id, body = {}) => request(`/learners/${id}/memory/candidates/generate`, { method: 'POST', body }),
  setMemoryFactStatus: (id, factId, status) => request(`/learners/${id}/memory/facts/${factId}`, { method: 'PATCH', body: { status } }),
  exportLearnerMemory: (id) => request(`/learners/${id}/memory/export`),
  clearLearnerMemory: (id, body = {}) => request(`/learners/${id}/memory`, { method: 'DELETE', body }),
  memoryEvents: (id, limit = 50) => request(`/learners/${id}/memory/events?limit=${encodeURIComponent(limit)}`),
  agentPlatformMemoryCandidates: (threadId) => request(`/agent-platform/threads/${threadId}/memory/candidates`, { method: 'POST', body: {} }),

  ask: (id, text, lessonId, teacherId = '', subject = '') => request(`/learners/${id}/ask`, { method: 'POST', body: { text, lessonId, teacherId, subject } }),
  askStream: async (id, text, lessonId, teacherId = '', subject = '', handlers = {}) => {
    const res = await fetch(`/api/learners/${id}/ask?stream=1`, {
      method: 'POST',
      headers: {
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text, lessonId, teacherId, subject }),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let doneData = null;
    let streamError = null;
    const dispatch = (block) => {
      let event = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) return;
      let data = null;
      try { data = JSON.parse(dataLines.join('\n')); } catch { return; }
      if (event === 'delta') handlers.delta?.(data);
      else if (event === 'done') doneData = data;
      else if (event === 'error') streamError = new Error(data?.message || 'AI 老师暂时无法回答');
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        dispatch(block);
        index = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) dispatch(buffer);
    if (streamError) throw streamError;
    return doneData;
  },
  readingChat: (bookId, body) => request(`/reading/${bookId}/chat`, { method: 'POST', body }),
  readingChatStream: async (bookId, body, handlers = {}) => {
    const res = await fetch(`/api/reading/${bookId}/chat?stream=1`, {
      method: 'POST',
      headers: {
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => null);
      const err = new Error(data?.message || data?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let doneData = null;
    let streamError = null;
    const dispatch = (block) => {
      let event = 'message';
      const dataLines = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) return;
      let data = null;
      try { data = JSON.parse(dataLines.join('\n')); } catch { return; }
      if (event === 'delta') handlers.delta?.(data);
      else if (event === 'done') doneData = data;
      else if (event === 'error') streamError = new Error(data?.message || '阅读老师暂时无法回答');
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        dispatch(block);
        index = buffer.indexOf('\n\n');
      }
    }
    if (buffer.trim()) dispatch(buffer);
    if (streamError) throw streamError;
    return doneData;
  },
  readingCards: (bookId, index, learnerId) => request(`/reading/${bookId}/chapter/${index}/cards?learnerId=${encodeURIComponent(learnerId)}`),
  readingCardsGenerate: (bookId, index, learnerId) => request(`/reading/${bookId}/chapter/${index}/cards/generate`, { method: 'POST', body: { learnerId } }),
  flashcardReview: (id, body) => request(`/flashcards/${id}/review`, { method: 'POST', body }),
  dueFlashcards: (id, limit = 20) => request(`/learners/${id}/flashcards?limit=${limit}`),
  qaList: (id, date, kind = '', q = {}) => {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (kind) params.set('kind', kind);
    for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
    return request(`/learners/${id}/qa${params.toString() ? `?${params}` : ''}`);
  },

  learnerPrepLessons: (id, subject = '', q = {}) => {
    const params = new URLSearchParams();
    if (subject) params.set('subject', subject);
    for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
    return request(`/learners/${id}/prep${params.toString() ? `?${params}` : ''}`);
  },
  learnerPrepCard: (id, lessonId) => request(`/learners/${id}/prep/${lessonId}`),
  learnerPrepGenerate: (id, lessonId, body = {}) => request(`/learners/${id}/prep/${lessonId}/generate`, { method: 'POST', body }),
  learnerPrepNote: (id, lessonId, note) => request(`/learners/${id}/prep/${lessonId}/note`, { method: 'PUT', body: { note } }),
  examAnalysis: (id, q = {}) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) params.set(k, v);
    return request(`/learners/${id}/exams/analysis${params.toString() ? `?${params}` : ''}`);
  },

  report: (id, period = 'week', q = {}) => request(`/learners/${id}/report?period=${period}&${new URLSearchParams(q)}`),
  groupReport: (id, period = 'week', q = {}) => request(`/learner-groups/${id}/report?period=${period}&${new URLSearchParams(q)}`),

  changeParentPassword: (currentPassword, newPassword) => request('/parent/password', { method: 'PUT', body: { currentPassword, newPassword } }),
  models: () => request('/parent/models'),
  saveModels: (body) => request('/parent/models', { method: 'PUT', body }),
  testModel: (body) => request('/parent/models/test', { method: 'POST', body }),
  restartService: () => request('/parent/restart', { method: 'POST', body: {} }),
  usageOverview: (q = {}) => request(`/parent/usage/overview?${new URLSearchParams(q)}`),
  contentOverview: () => request('/parent/overview/content'),
  networkAddresses: () => request('/parent/network'),
  adminProfile: () => request('/parent/profile'),
  updateAdminProfile: (body) => request('/parent/profile', { method: 'PUT', body }),
  adminAccounts: () => request('/parent/admins'),
  createAdminAccount: (body) => request('/parent/admins', { method: 'POST', body }),
  updateAdminAccount: (id, body) => request(`/parent/admins/${id}`, { method: 'PATCH', body }),
  deleteAdminAccount: (id) => request(`/parent/admins/${id}`, { method: 'DELETE' }),
  sessionPolicy: () => request('/parent/session-policy'),
  saveSessionPolicy: (body) => request('/parent/session-policy', { method: 'PUT', body }),
  usageEntities: (q = {}) => request(`/parent/usage/entities?${new URLSearchParams(q)}`),
  usageApps: (q = {}) => request(`/parent/usage/apps?${new URLSearchParams(q)}`),
  usageSystem: (q = {}) => request(`/parent/usage/system?${new URLSearchParams(q)}`),
  usageOptions: () => request('/parent/usage/options'),
  usageDaily: (days = 365) => request(`/parent/usage/daily?days=${days}`),
  usageEntity: (q = {}) => request(`/parent/usage/entity?${new URLSearchParams(q)}`),
  audit: (q = {}) => request(`/parent/audit?${new URLSearchParams(q)}`),
  school: () => request('/school'),
  createSchool: (body) => request('/school', { method: 'POST', body }),
  updateSchool: (body) => request('/school', { method: 'PATCH', body }),
  schoolTerms: () => request('/school/terms'),
  createSchoolTerm: (body) => request('/school/terms', { method: 'POST', body }),
  setCurrentTerm: (id) => request(`/school/terms/${id}/current`, { method: 'PATCH', body: {} }),
  staff: () => request('/school/staff'),
  createStaff: (body) => request('/school/staff', { method: 'POST', body }),
  patchStaff: (id, body) => request(`/school/staff/${id}`, { method: 'PATCH', body }),
  deleteStaff: (id) => request(`/school/staff/${id}`, { method: 'DELETE' }),
  assignments: () => request('/school/assignments'),
  createAssignment: (body) => request('/school/assignments', { method: 'POST', body }),
  deleteAssignment: (id) => request(`/school/assignments/${id}`, { method: 'DELETE' }),

  teacherOverview: () => request('/teacher/overview'),
  teacherClasses: () => request('/teacher/classes'),
  teacherClassStudents: (groupId) => request(`/teacher/classes/${groupId}/students`),
  teacherStudent: (learnerId) => request(`/teacher/students/${learnerId}`),
  teacherCreateIntervention: (body) => request('/teacher/interventions', { method: 'POST', body }),
  teacherComments: (q = {}) => request(`/teacher/comments?${new URLSearchParams(q)}`),
  teacherSaveComment: (body) => request('/teacher/comments', { method: 'POST', body }),
  teacherPatchComment: (id, body) => request(`/teacher/comments/${id}`, { method: 'PATCH', body }),
  teacherSubmitComment: (id) => request(`/teacher/comments/${id}/submit`, { method: 'POST', body: {} }),
  teacherFeedback: () => request('/teacher/feedback'),
  teacherCreateFeedback: (body) => request('/teacher/feedback', { method: 'POST', body }),
  teacherPatchFeedback: (id, body) => request(`/teacher/feedback/${id}`, { method: 'PATCH', body }),
  teacherFeedbackResults: (id) => request(`/teacher/feedback/${id}/results`),
  teacherResearch: () => request('/teacher/research'),
  teacherCreateResearchProject: (body) => request('/teacher/research/projects', { method: 'POST', body }),
  teacherResearchProject: (id) => request(`/teacher/research/projects/${id}`),
  teacherCreateResearchActivity: (id, body) => request(`/teacher/research/projects/${id}/activities`, { method: 'POST', body }),
  teacherDeleteResearchActivity: (id) => request(`/teacher/research/activities/${id}`, { method: 'DELETE' }),
  teacherCreateResearchResource: (id, form) => request(`/teacher/research/projects/${id}/resources`, { method: 'POST', form }),
  teacherResearchResourceFile: (id) => requestBlob(`/teacher/research/resources/${id}/file`),
  teacherDeleteResearchResource: (id) => request(`/teacher/research/resources/${id}`, { method: 'DELETE' }),

  adminComments: (q = {}) => request(`/admin/comments?${new URLSearchParams(q)}`),
  adminOverview: (q = {}) => request(`/admin/overview?${new URLSearchParams(q)}`),
  adminReviewComment: (id, status) => request(`/admin/comments/${id}`, { method: 'PATCH', body: { status } }),
  adminFeedback: (q = {}) => request(`/admin/feedback?${new URLSearchParams(q)}`),
  adminFeedbackResults: (id) => request(`/admin/feedback/${id}/results`),
  adminResearch: (q = {}) => request(`/admin/research?${new URLSearchParams(q)}`),

  studentComments: () => request('/student/comments'),
  studentFeedback: () => request('/student/feedback'),
  studentSubmitFeedback: (id, body) => request(`/student/feedback/${id}`, { method: 'POST', body }),

  guardianOverview: () => request('/guardian/overview'),
  researcherOverview: () => request('/researcher/overview'),
  researcherSchool: (id) => request(`/researcher/schools/${id}`),
};
