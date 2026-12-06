import { auth } from './api.js';

async function request(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  if (!form) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: form || (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `请求失败（${res.status}）`);
    err.status = res.status;
    err.code = data?.error || '';
    err.data = data;
    throw err;
  }
  return data;
}

function formOf(fields, files = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) value.forEach((item) => form.append(key, item));
    else form.append(key, value);
  }
  for (const [key, value] of Object.entries(files || {})) {
    const list = Array.isArray(value) ? value : (value ? [value] : []);
    list.filter(Boolean).forEach((file) => form.append(key, file));
  }
  return form;
}

export function rewardPhotoUrl(path) {
  if (!path) return '';
  return `/api/rewards/photo?path=${encodeURIComponent(path)}&token=${encodeURIComponent(auth.token)}`;
}

export const rewardsApi = {
  contracts: (params = {}) => request(`/rewards/contracts?${new URLSearchParams(params)}`),
  contract: (id) => request(`/rewards/contracts/${encodeURIComponent(id)}`),
  createContract: (fields, files) => request('/rewards/contracts', { method: 'POST', form: formOf(fields, files) }),
  updateContract: (id, fields, files) => request(`/rewards/contracts/${encodeURIComponent(id)}`, { method: 'PATCH', form: formOf(fields, files) }),
  cancelContract: (id) => request(`/rewards/contracts/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} }),
  endContract: (id) => request(`/rewards/contracts/${encodeURIComponent(id)}/end`, { method: 'POST', body: {} }),
  archiveContract: (id) => request(`/rewards/contracts/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),

  checkin: (id, fields, photos = []) => request(`/rewards/contracts/${encodeURIComponent(id)}/checkins`, { method: 'POST', form: formOf(fields, { photos }) }),
  approveCheckin: (id, checkinId, note = '') => request(`/rewards/contracts/${encodeURIComponent(id)}/checkins/${encodeURIComponent(checkinId)}/approve`, { method: 'POST', body: { note } }),
  rejectCheckin: (id, checkinId, note = '') => request(`/rewards/contracts/${encodeURIComponent(id)}/checkins/${encodeURIComponent(checkinId)}/reject`, { method: 'POST', body: { note } }),
  revokeCheckin: (id, checkinId, note = '') => request(`/rewards/contracts/${encodeURIComponent(id)}/checkins/${encodeURIComponent(checkinId)}`, { method: 'DELETE', body: { note } }),
  fulfill: (id, fields, photos = []) => request(`/rewards/contracts/${encodeURIComponent(id)}/fulfill`, { method: 'POST', form: formOf(fields, { photos }) }),

  ledger: (learnerId) => request(`/rewards/ledger?learnerId=${encodeURIComponent(learnerId)}`),
  monthlyReport: (learnerId, month = '') => request(`/rewards/reports/monthly?learnerId=${encodeURIComponent(learnerId)}&month=${encodeURIComponent(month)}`),
  templates: (stage = '') => request(`/rewards/templates?stage=${encodeURIComponent(stage)}`),
  deleteTemplate: (id) => request(`/rewards/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  saveContractTemplate: (id, category = '') => request(`/rewards/contracts/${encodeURIComponent(id)}/save-template`, { method: 'POST', body: { category } }),

  items: (all = false) => request(`/rewards/items${all ? '?all=1' : ''}`),
  createItem: (fields, image) => request('/rewards/items', { method: 'POST', form: formOf(fields, { image }) }),
  updateItem: (id, fields, image) => request(`/rewards/items/${encodeURIComponent(id)}`, { method: 'PATCH', form: formOf(fields, { image }) }),
  deleteItem: (id) => request(`/rewards/items/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  redemptions: (params = {}) => request(`/rewards/redemptions?${new URLSearchParams(params)}`),
  approveRedemption: (id) => request(`/rewards/redemptions/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} }),
  rejectRedemption: (id, note = '') => request(`/rewards/redemptions/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { note } }),
  fulfillRedemption: (id, note = '') => request(`/rewards/redemptions/${encodeURIComponent(id)}/fulfill`, { method: 'POST', body: { note } }),

  childHome: (learnerId) => request(`/learners/${encodeURIComponent(learnerId)}/rewards`),
  childContract: (learnerId, contractId) => request(`/learners/${encodeURIComponent(learnerId)}/rewards/${encodeURIComponent(contractId)}`),
  childRequestCheckin: (learnerId, contractId, note, photos = []) => request(
    `/learners/${encodeURIComponent(learnerId)}/rewards/${encodeURIComponent(contractId)}/checkins`,
    { method: 'POST', form: formOf({ note }, { photos }) },
  ),
  childRedeem: (learnerId, itemId, note = '') => request(
    `/learners/${encodeURIComponent(learnerId)}/rewards/redemptions`,
    { method: 'POST', body: { itemId, note } },
  ),
  childLedger: (learnerId) => request(`/learners/${encodeURIComponent(learnerId)}/rewards/ledger`),
};
