import { auth } from './api.js';

/**
 * 孩子端阅读会话接口：自动进度、书签、划线笔记。
 * 单独成文件，避免和孩子端其他 API 改动互相影响。
 */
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

function queryLearner(learnerId) {
  return learnerId ? `?learnerId=${encodeURIComponent(learnerId)}` : '';
}

export const readingSessionApi = {
  state: (bookId, learnerId = '') => request(`/reading/${bookId}/state${queryLearner(learnerId)}`),
  saveProgress: (bookId, body) => request(`/reading/${bookId}/progress`, { method: 'POST', body }),

  bookmarks: (bookId, learnerId = '') => request(`/reading/${bookId}/bookmarks${queryLearner(learnerId)}`),
  createBookmark: (bookId, body) => request(`/reading/${bookId}/bookmarks`, { method: 'POST', body }),
  deleteBookmark: (bookId, bookmarkId, learnerId = '') => request(
    `/reading/${bookId}/bookmarks/${bookmarkId}${queryLearner(learnerId)}`,
    { method: 'DELETE' },
  ),

  annotations: (bookId, learnerId = '') => request(`/reading/${bookId}/annotations${queryLearner(learnerId)}`),
  createAnnotation: (bookId, body) => request(`/reading/${bookId}/annotations`, { method: 'POST', body }),
  updateAnnotation: (bookId, annotationId, body) => request(
    `/reading/${bookId}/annotations/${annotationId}`,
    { method: 'PATCH', body },
  ),
  deleteAnnotation: (bookId, annotationId, learnerId = '') => request(
    `/reading/${bookId}/annotations/${annotationId}${queryLearner(learnerId)}`,
    { method: 'DELETE' },
  ),
};
