import { auth } from './api.js';

const ACTIVE_PROFILE_KEY = 'et_parent_profile_id';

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

export function profileInitial(profile) {
  return Array.from(String(profile?.name || '家长'))[0] || '家';
}

export const coReadingApi = {
  profiles: () => request('/parent-profiles'),
  createProfile: (body) => request('/parent-profiles', { method: 'POST', body }),
  updateProfile: (id, body) => request(`/parent-profiles/${id}`, { method: 'PATCH', body }),
  deleteProfile: (id) => request(`/parent-profiles/${id}`, { method: 'DELETE' }),

  rooms: (learnerId = '') => request(`/co-reads${learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : ''}`),
  createRoom: (body) => request('/co-reads', { method: 'POST', body }),
  room: (id) => request(`/co-reads/${id}`),
  roomByBook: (bookId, learnerId = '') => request(
    `/co-reads/by-book/${bookId}${learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : ''}`,
  ),
  archiveRoom: (id) => request(`/co-reads/${id}`, { method: 'DELETE' }),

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
