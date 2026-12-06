import { auth } from './api.js';

async function request(path, options = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

export const readingAccessApi = {
  summary: () => request('/reading-library/access-summary'),
  unauthorized: (learnerIds, bookIds) => request('/reading-library/access-check', {
    method: 'POST',
    body: { learnerIds, bookIds },
  }),
  get: (sourceType, sourceId) => request(
    `/reading-library/access?sourceType=${encodeURIComponent(sourceType)}&sourceId=${encodeURIComponent(sourceId)}`,
  ),
  save: (body) => request('/reading-library/access', { method: 'PUT', body }),
};
