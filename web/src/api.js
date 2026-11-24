const TOKEN_KEY = 'et_token';
const ROLE_KEY = 'et_role';
const LEARNER_KEY = 'et_learner';

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY) || ''; },
  get role() { return localStorage.getItem(ROLE_KEY) || ''; },
  get learner() {
    try { return JSON.parse(localStorage.getItem(LEARNER_KEY) || 'null'); } catch { return null; }
  },
  set({ token, role, learner }) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (role) localStorage.setItem(ROLE_KEY, role);
    if (learner !== undefined) localStorage.setItem(LEARNER_KEY, JSON.stringify(learner));
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(ROLE_KEY);
    localStorage.removeItem(LEARNER_KEY);
  },
};

async function request(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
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

export const api = {
  health: () => request('/health'),
  setupStatus: () => request('/setup/status'),
  setup: (body) => request('/setup', { method: 'POST', body }),
  setupMath: () => request('/setup/math', { method: 'POST', body: {} }),
  pair: (code) => request('/auth/pair', { method: 'POST', body: { code } }),
  parentLogin: (password) => request('/auth/parent', { method: 'POST', body: { password } }),
  switchLearner: (learnerId) => request('/auth/switch', { method: 'POST', body: { learnerId } }),
  me: () => request('/auth/me'),

  learners: () => request('/learners'),
  createLearner: (body) => request('/learners', { method: 'POST', body }),
  patchLearner: (id, body) => request(`/learners/${id}`, { method: 'PATCH', body }),
  pairCode: (id) => request(`/learners/${id}/pair-code`, { method: 'POST' }),
  today: (id) => request(`/learners/${id}/today`),
  heartbeat: (id) => request(`/learners/${id}/heartbeat`, { method: 'POST', body: {} }),
  curriculum: (id) => request(`/learners/${id}/curriculum`),
  library: (edition) => request(`/library?edition=${encodeURIComponent(edition || '人教版')}`),
  textbookDetail: (id) => request(`/textbooks/${id}`),
  textbookPages: (id) => request(`/textbooks/${id}/pages`),
  deleteTextbook: (id) => request(`/textbooks/${id}`, { method: 'DELETE' }),
  renameTextbook: (id, title) => request(`/textbooks/${id}`, { method: 'PATCH', body: { title } }),

  lesson: (id) => request(`/lessons/${id}`),
  checkin: (id, stars = 2) => request(`/lessons/${id}/checkin`, { method: 'POST', body: { stars } }),

  practice: (id) => request(`/learners/${id}/practice`),
  attempt: (id, questionId, choice) => request(`/learners/${id}/attempts`, { method: 'POST', body: { questionId, choice } }),
  mistakes: (id) => request(`/learners/${id}/mistakes`),

  reading: (id) => request(`/learners/${id}/reading`),
  readingInfo: (bookId) => request(`/reading/${bookId}`),
  readingFileUrl: (bookId) => `/api/reading/${bookId}/file?token=${encodeURIComponent(auth.token)}`,
  readingLibrary: (band = '') => request(`/reading-library${band ? `?band=${encodeURIComponent(band)}` : ''}`),
  readingChapter: (bookId, idx) => request(`/reading/${bookId}/chapter/${idx}`),
  chapterDone: (bookId) => request(`/reading/${bookId}/chapter-done`, { method: 'POST', body: {} }),
  recommended: (band) => request(`/recommended${band ? `?band=${encodeURIComponent(band)}` : ''}`),
  addRecommended: (recId) => request('/reading-library/from-recommended', { method: 'POST', body: { recId } }),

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

  ask: (id, text, lessonId) => request(`/learners/${id}/ask`, { method: 'POST', body: { text, lessonId } }),
  qaList: (id, subject) => request(`/learners/${id}/qa${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`),

  prepLessons: (id, subject) => request(`/learners/${id}/prep${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`),
  prepCard: (id, lessonId) => request(`/learners/${id}/prep/${lessonId}`),
  prepGenerate: (id, lessonId) => request(`/learners/${id}/prep/${lessonId}/generate`, { method: 'POST', body: {} }),
  prepNote: (id, lessonId, note) => request(`/learners/${id}/prep/${lessonId}/note`, { method: 'PUT', body: { note } }),

  report: (id, period = 'week') => request(`/learners/${id}/report?period=${period}`),

  models: () => request('/parent/models'),
  saveModels: (body) => request('/parent/models', { method: 'PUT', body }),
  testModel: (body) => request('/parent/models/test', { method: 'POST', body }),
  usageOverview: (q = {}) => request(`/parent/usage/overview?${new URLSearchParams(q)}`),
  usageEntities: (q = {}) => request(`/parent/usage/entities?${new URLSearchParams(q)}`),
  usageOptions: () => request('/parent/usage/options'),
  usageDaily: (days = 365) => request(`/parent/usage/daily?days=${days}`),
  usageEntity: (q = {}) => request(`/parent/usage/entity?${new URLSearchParams(q)}`),
  audit: () => request('/parent/audit?limit=50'),
};
