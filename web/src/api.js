const TOKEN_KEY = 'et_token';
const ROLE_KEY = 'et_role';
const LEARNER_KEY = 'et_learner';
const STAFF_KEY = 'et_staff';

// 请求级学校上下文：家庭模式固定绑定家庭空间，学校模式不附带（跟随管理端当前学校）。
let schoolScope = '';
export function setSchoolScope(id) { schoolScope = String(id || ''); }

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY) || ''; },
  get role() { return localStorage.getItem(ROLE_KEY) || ''; },
  get learner() {
    try { return JSON.parse(localStorage.getItem(LEARNER_KEY) || 'null'); } catch { return null; }
  },
  get staff() {
    try { return JSON.parse(localStorage.getItem(STAFF_KEY) || 'null'); } catch { return null; }
  },
  set({ token, role, learner, staff }) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (role) localStorage.setItem(ROLE_KEY, role);
    if (learner !== undefined) localStorage.setItem(LEARNER_KEY, JSON.stringify(learner));
    if (staff !== undefined) localStorage.setItem(STAFF_KEY, JSON.stringify(staff));
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ROLE_KEY);
    localStorage.removeItem(LEARNER_KEY);
    localStorage.removeItem(STAFF_KEY);
  },
};

async function request(path, { method = 'GET', body, form } = {}) {
  const headers = {
    ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    ...(schoolScope ? { 'x-et-school': schoolScope } : {}),
  };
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

async function requestBlob(path) {
  const res = await fetch(`/api${path}`, {
    headers: {
      ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
      ...(schoolScope ? { 'x-et-school': schoolScope } : {}),
    },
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
  setupMath: () => request('/setup/math', { method: 'POST', body: {} }),
  pair: (code) => request('/auth/pair', { method: 'POST', body: { code } }),
  parentLogin: (username, password) => request('/auth/parent', { method: 'POST', body: { username, password } }),
  staffLogin: (username, password) => request('/auth/staff', { method: 'POST', body: { username, password } }),
  guardianLogin: (code) => request('/auth/guardian', { method: 'POST', body: { code } }),
  switchLearner: (learnerId) => request('/auth/switch', { method: 'POST', body: { learnerId } }),
  me: () => request('/auth/me'),

  learners: (q = {}) => request(`/learners?${new URLSearchParams(q)}`),
  learnerGroups: (q = {}) => request(`/learner-groups?${new URLSearchParams(q)}`),
  createLearnerGroup: (body) => request('/learner-groups', { method: 'POST', body }),
  patchLearnerGroup: (id, body) => request(`/learner-groups/${id}`, { method: 'PATCH', body }),
  deleteLearnerGroup: (id) => request(`/learner-groups/${id}`, { method: 'DELETE' }),
  createLearner: (body) => request('/learners', { method: 'POST', body }),
  patchLearner: (id, body) => request(`/learners/${id}`, { method: 'PATCH', body }),
  deleteLearner: (id) => request(`/learners/${id}`, { method: 'DELETE' }),
  pairCode: (id, kind = 'learner') => request(`/learners/${id}/pair-code`, { method: 'POST', body: { kind } }),
  today: (id) => request(`/learners/${id}/today`),
  heartbeat: (id) => request(`/learners/${id}/heartbeat`, { method: 'POST', body: {} }),
  curriculum: (id) => request(`/learners/${id}/curriculum`),
  library: (edition) => request(`/library?edition=${encodeURIComponent(edition || '人教版')}`),
  textbookDetail: (id) => request(`/textbooks/${id}`),
  textbookPages: (id) => request(`/textbooks/${id}/pages`),
  deleteTextbook: (id) => request(`/textbooks/${id}`, { method: 'DELETE' }),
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
  attempt: (id, questionId, choice) => request(`/learners/${id}/attempts`, { method: 'POST', body: { questionId, choice } }),
  mistakes: (id) => request(`/learners/${id}/mistakes`),

  reading: (id) => request(`/learners/${id}/reading`),
  readingInfo: (bookId) => request(`/reading/${bookId}`),
  readingFileUrl: (bookId) => `/api/reading/${bookId}/file?token=${encodeURIComponent(auth.token)}`,
  readingLibrary: (band = '') => request(`/reading-library${band ? `?band=${encodeURIComponent(band)}` : ''}`),
  specials: () => request('/specials'),
  createSpecial: (body) => request('/specials', { method: 'POST', body }),
  patchSpecial: (id, body) => request(`/specials/${id}`, { method: 'PATCH', body }),
  deleteSpecial: (id) => request(`/specials/${id}`, { method: 'DELETE' }),
  learnerSpecials: (id) => request(`/learners/${id}/specials`),
  completeSpecial: (id, moduleId) => request(`/learners/${id}/specials/${moduleId}/complete`, { method: 'POST', body: {} }),
  readingChapter: (bookId, idx) => request(`/reading/${bookId}/chapter/${idx}`),
  chapterDone: (bookId) => request(`/reading/${bookId}/chapter-done`, { method: 'POST', body: {} }),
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
  aiAppMessages: (id) => request(`/ai-apps/${id}/messages`),
  aiAppChat: (id, message) => request(`/ai-apps/${id}/chat`, { method: 'POST', body: { message } }),
  aiAppVersions: (id) => request(`/ai-apps/${id}/versions`),
  deployAiApp: (id, versionId) => request(`/ai-apps/${id}/deploy`, { method: 'POST', body: { versionId } }),
  offlineAiApp: (id) => request(`/ai-apps/${id}/offline`, { method: 'POST', body: {} }),
  aiAppFile: (id, versionId, path) => request(`/ai-apps/${id}/file?${new URLSearchParams({ versionId: versionId || '', path: path || 'index.html' })}`),
  createAiAppGroup: (name) => request('/ai-apps/groups', { method: 'POST', body: { name } }),
  patchAiAppGroup: (id, name) => request(`/ai-apps/groups/${id}`, { method: 'PATCH', body: { name } }),
  deleteAiAppGroup: (id) => request(`/ai-apps/groups/${id}`, { method: 'DELETE' }),
  reorderAiAppGroups: (ids) => request('/ai-apps/groups/order', { method: 'PUT', body: { ids } }),
  learnerAiApps: (id) => request(`/learners/${id}/ai-apps`),
  aiAppPreviewUrl: (id, versionId) => `/api/ai-apps/${id}/preview/${versionId}/${encodeURIComponent(auth.token)}/`,
  aiAppHostUrl: (id) => `/api/ai-apps/${id}/host/${encodeURIComponent(auth.token)}/`,

  ask: (id, text, lessonId) => request(`/learners/${id}/ask`, { method: 'POST', body: { text, lessonId } }),
  qaList: (id, date) => request(`/learners/${id}/qa${date ? `?date=${encodeURIComponent(date)}` : ''}`),

  prepLessons: (id, subject) => request(`/learners/${id}/prep${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`),
  prepCard: (id, lessonId) => request(`/learners/${id}/prep/${lessonId}`),
  prepGenerate: (id, lessonId) => request(`/learners/${id}/prep/${lessonId}/generate`, { method: 'POST', body: {} }),
  prepNote: (id, lessonId, note) => request(`/learners/${id}/prep/${lessonId}/note`, { method: 'PUT', body: { note } }),

  report: (id, period = 'week') => request(`/learners/${id}/report?period=${period}`),
  groupReport: (id, period = 'week') => request(`/learner-groups/${id}/report?period=${period}`),

  changeParentPassword: (currentPassword, newPassword) => request('/parent/password', { method: 'PUT', body: { currentPassword, newPassword } }),
  models: () => request('/parent/models'),
  saveModels: (body) => request('/parent/models', { method: 'PUT', body }),
  testModel: (body) => request('/parent/models/test', { method: 'POST', body }),
  usageOverview: (q = {}) => request(`/parent/usage/overview?${new URLSearchParams(q)}`),
  usageEntities: (q = {}) => request(`/parent/usage/entities?${new URLSearchParams(q)}`),
  usageApps: (q = {}) => request(`/parent/usage/apps?${new URLSearchParams(q)}`),
  usageOptions: () => request('/parent/usage/options'),
  usageDaily: (days = 365) => request(`/parent/usage/daily?days=${days}`),
  usageEntity: (q = {}) => request(`/parent/usage/entity?${new URLSearchParams(q)}`),
  audit: () => request('/parent/audit?limit=50'),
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
