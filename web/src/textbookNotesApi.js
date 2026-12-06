import { auth } from './api.js';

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

export const textbookNotesApi = {
  list: (learnerId, textbookId) => request(
    `/learners/${encodeURIComponent(learnerId)}/textbooks/${encodeURIComponent(textbookId)}/notes`,
  ),
  save: (learnerId, textbookId, page, note) => request(
    `/learners/${encodeURIComponent(learnerId)}/textbooks/${encodeURIComponent(textbookId)}/notes`,
    { method: 'PUT', body: { page, note } },
  ),
};
