import { auth } from './api.js';

const ACTIVE_PROFILE_KEY = 'et_parent_profile_id';
const SELECTED_PARENT_IDS_KEY = 'et_coread_parent_ids';

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.message || data.error || `请求失败（${res.status}）`);
    error.status = res.status;
    error.code = data.error || '';
    throw error;
  }
  return data;
}

export function readActiveParentProfileId() {
  try { return window.localStorage.getItem(ACTIVE_PROFILE_KEY) || ''; } catch { return ''; }
}

export function writeActiveParentProfileId(id) {
  try {
    if (id) window.localStorage.setItem(ACTIVE_PROFILE_KEY, id);
    else window.localStorage.removeItem(ACTIVE_PROFILE_KEY);
  } catch { /* ignore */ }
}

export function readSelectedParentIds() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SELECTED_PARENT_IDS_KEY) || '[]');
    return Array.isArray(raw) ? raw.map(String).filter(Boolean) : [];
  } catch { return []; }
}

export function writeSelectedParentIds(ids) {
  try {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
    if (list.length) window.localStorage.setItem(SELECTED_PARENT_IDS_KEY, JSON.stringify(list));
    else window.localStorage.removeItem(SELECTED_PARENT_IDS_KEY);
  } catch { /* ignore */ }
}

export function profileInitial(profile) {
  return Array.from(String(profile?.name || '家长'))[0] || '家';
}

export const coReadingApi = {
  profiles: () => request('/parent-profiles'),

  rooms: (learnerId = '') => request(`/co-reads${learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : ''}`),
  history: () => request('/co-reads/mine'),
  createRoom: (body) => request('/co-reads', { method: 'POST', body }),
  updateRoom: (id, body) => request(`/co-reads/${id}`, { method: 'PATCH', body }),
  room: (id, bookId = '') => request(
    `/co-reads/${id}${bookId ? `?bookId=${encodeURIComponent(bookId)}` : ''}`,
  ),
  roomByBook: (bookId, learnerId = '') => request(
    `/co-reads/by-book/${bookId}${learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : ''}`,
  ),
  lastBook: (roomId, bookId) => request(`/co-reads/${roomId}/last-book`, { method: 'POST', body: { bookId } }),
  archiveRoom: (id) => request(`/co-reads/${id}/archive`, { method: 'POST', body: {} }),
  deleteRoom: (id) => request(`/co-reads/${id}`, { method: 'DELETE' }),

  reportProgress: (roomId, body) => request(`/co-reads/${roomId}/progress`, { method: 'POST', body }),

  notes: (roomId) => request(`/co-reads/${roomId}/notes`),
  addNote: (roomId, body) => request(`/co-reads/${roomId}/notes`, { method: 'POST', body }),
  updateNote: (roomId, noteId, body) => request(
    `/co-reads/${roomId}/notes/${noteId}`,
    { method: 'PATCH', body },
  ),
  deleteNote: (roomId, noteId, parentProfileId = '') => request(
    `/co-reads/${roomId}/notes/${noteId}${parentProfileId ? `?parentProfileId=${encodeURIComponent(parentProfileId)}` : ''}`,
    { method: 'DELETE' },
  ),
};
