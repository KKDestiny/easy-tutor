import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ConfirmDialog, LearnerAvatar, PageHead, Select, useToast,
} from '../components.jsx';
import { rewardsApi, rewardPhotoUrl } from '../rewardsApi.js';
import { stageLabel, stageOfGrade } from '../aiStages.js';
import {
  IconCalendar, IconCheck, IconCheckCircle, IconChevronLeft, IconClock, IconFile, IconGift,
  IconList, IconMedal, IconPencil, IconPlus, IconRefresh, IconStar, IconTarget, IconTrash,
  IconTrophy, IconAlert,
} from '../icons.jsx';
import '../rewards.css';

const STATUS_LABELS = {
  active: '进行中',
  achieved: '待发放',
  fulfilled: '已发放',
  ended: '已结束',
  cancelled: '已取消',
  expired: '已过期',
};

const KIND_LABELS = { reward: '奖励任务', penalty: '惩罚记录' };
const RESULT_LABELS = { done: '完成', missed: '未完成', excused: '请假' };
const REDEMPTION_LABELS = {
  requested: '待确认',
  approved: '待发放',
  rejected: '已拒绝',
  fulfilled: '已发放',
  cancelled: '已取消',
};

const PENALTY_LABELS = {
  points: '扣星星',
  privilege: '暂停特权',
  repair: '补做责任',
  custom: '自定义说明',
};
const FREQ_LABELS = {
  daily: '每天一次',
  weekly: '每周',
  once: '一次性',
};
const AUTO_LABELS = {
  manual: '家长手动记录',
  reading: '阅读后自动提醒',
  practice: '练习完成后自动提醒',
  homework: '作业提交后自动提醒',
};
const GOAL_LABELS = {
  consecutive: '连续完成',
  total: '累计完成',
};

function todayInput() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function datetimeInput(value = new Date()) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtDate(value, withTime = false) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(d);
}

function contractLearner(contract, learners) {
  const found = learners.find((item) => item.id === contract.learnerId);
  if (found) return found;
  const name = contract.learnerName || '孩子';
  return {
    id: contract.learnerId,
    name,
    avatar: contract.learnerAvatar || '',
    initial: Array.from(name)[0] || '学',
  };
}

function money(cents) {
  if (!cents) return '';
  return `¥${(Number(cents) / 100).toFixed(2).replace(/\.00$/, '')}`;
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function shiftDateKey(dateKey, days) {
  const d = new Date(`${dateKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayDiff(fromKey, toKey) {
  const from = new Date(`${fromKey}T12:00:00`);
  const to = new Date(`${toKey}T12:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  return Math.round((to - from) / 86400000);
}

// 低龄打印版的天空装饰：太阳、云朵和星星，纯 SVG，不依赖字体或外部图片。
const PLAY_SKY_SVG = `<svg class="play-sky" viewBox="0 0 640 70" aria-hidden="true">
  <circle cx="42" cy="36" r="14" fill="#FFD166"/>
  <g stroke="#F4B942" stroke-width="3" stroke-linecap="round">
    <path d="M42 12v7M42 53v7M18 36h7M59 36h7M25 19l5 5M54 48l5 5M59 19l-5 5M30 43l-5 5"/>
  </g>
  <path d="M108 26l4.7 9.5 10.5 1.5-7.6 7.4 1.8 10.5-9.4-5-9.4 5 1.8-10.5-7.6-7.4 10.5-1.5z" fill="#F6C453"/>
  <path d="M150 45c0-8 6-13 13-13 2-8 18-8 21 0 8-2 14 4 14 12 0 7-6 10-13 10h-26c-6 0-9-4-9-9z" fill="#EAF6FF" stroke="#BEE0F5" stroke-width="2"/>
  <path d="M232 22l3.6 7.3 8 1.2-5.8 5.7 1.4 8-7.2-3.8-7.2 3.8 1.4-8-5.8-5.7 8-1.2z" fill="#FFB4C6"/>
  <path d="M290 45c0-8 6-13 13-13 2-8 18-8 21 0 8-2 14 4 14 12 0 7-6 10-13 10h-26c-6 0-9-4-9-9z" fill="#FFF4D6" stroke="#F5DEA2" stroke-width="2"/>
  <path d="M380 22l3.6 7.3 8 1.2-5.8 5.7 1.4 8-7.2-3.8-7.2 3.8 1.4-8-5.8-5.7 8-1.2z" fill="#B9E6C9"/>
  <path d="M430 45c0-8 6-13 13-13 2-8 18-8 21 0 8-2 14 4 14 12 0 7-6 10-13 10h-26c-6 0-9-4-9-9z" fill="#EAF6FF" stroke="#BEE0F5" stroke-width="2"/>
  <path d="M520 22l3.6 7.3 8 1.2-5.8 5.7 1.4 8-7.2-3.8-7.2 3.8 1.4-8-5.8-5.7 8-1.2z" fill="#F6C453"/>
  <path d="M575 45c0-8 6-13 13-13 2-8 18-8 21 0 8-2 14 4 14 12 0 7-6 10-13 10h-26c-6 0-9-4-9-9z" fill="#FFF4D6" stroke="#F5DEA2" stroke-width="2"/>
</svg>`;

function printContract(contract, checkins = []) {
  if (!contract) return;
  const status = STATUS_LABELS[contract.status] || contract.status;
  const stage = contract.stage || stageOfGrade(contract.learnerGrade || '');
  const playful = contract.kind === 'reward' && (stage === 'pre_k' || stage === 'primary_low');
  const growth = !playful && (stage === 'pre_k' || stage === 'primary_low' || stage === 'primary_high');
  const theme = playful ? 'playful' : growth ? 'growth' : 'focus';
  const goalUnit = contract.goalMode === 'consecutive' ? '天' : '次';
  const targetCount = Math.max(1, Number(contract.targetCount) || 1);
  const progressValue = Number(contract.progress?.value) || 0;
  const progressDone = Number(contract.progress?.doneCount) || 0;
  const progressStreak = Number(contract.progress?.streak) || 0;
  const progressPercent = Math.min(100, Math.round((progressValue / targetCount) * 100));
  const printCopy = playful ? {
    giftLabel: '完成后可以得到',
    progress: '我的小星星',
    checkin: '我的打卡小星星',
    checkinHint: `完成一${goalUnit === '天' ? '天' : '次'}就涂满一颗星，一共 ${targetCount} ${goalUnit}`,
    footer: '和爸爸妈妈一起完成，就很棒！',
  } : growth ? {
    giftLabel: contract.kind === 'penalty' ? '约定后果' : '挑战奖励',
    progress: '我的进度',
    checkin: '打卡记录',
    checkinHint: '',
    footer: '本页为家庭内部记录',
  } : {
    giftLabel: contract.kind === 'penalty' ? '约定后果' : '约定奖励',
    progress: '进度',
    checkin: '打卡记录',
    checkinHint: '',
    footer: '本页为家庭内部记录',
  };
  const resultLabel = (item) => RESULT_LABELS[item.result] || item.result;
  const checkinStatus = (item) => item.status === 'pending' ? '待确认' : item.status === 'rejected' ? '已退回' : item.revokedAt ? '已撤销' : '已确认';
  const rewardLine = contract.kind === 'reward'
    ? `${escapeHtml(contract.reward?.name || '约定奖励')}${contract.reward?.priceCents ? `（${escapeHtml(money(contract.reward.priceCents))}）` : ''}`
    : `${escapeHtml(PENALTY_LABELS[contract.penalty?.type] || '约定后果')}`;
  const headerMeta = [
    contract.learnerName ? escapeHtml(contract.learnerName) : '',
    contract.learnerGrade ? escapeHtml(contract.learnerGrade) : '',
    `${escapeHtml(contract.startDate)}${contract.endDate ? ` 至 ${escapeHtml(contract.endDate)}` : ' 起'}`,
    status,
  ].filter(Boolean).join(' · ');

  // 打印出来是贴在墙上勾打的完整表：按目标天数铺满日期，已打卡的填内容，未打卡的留白。
  const planned = contract.kind !== 'penalty' || contract.penalty?.type === 'repair';
  const byDate = new Map();
  for (const item of checkins) {
    if (!item.date) continue;
    if (!byDate.has(item.date)) byDate.set(item.date, []);
    byDate.get(item.date).push(item);
  }
  const checkinOfDate = (date) => {
    const list = byDate.get(date) || [];
    return list.find((item) => !item.revokedAt) || list[0] || null;
  };
  let checkinSlots = [];
  if (planned && contract.goalMode === 'consecutive') {
    const start = contract.startDate || todayInput();
    const recordedDates = checkins.map((item) => item.date).filter(Boolean).sort();
    const lastDate = recordedDates[recordedDates.length - 1] || start;
    const slotCount = Math.max(targetCount, dayDiff(start, lastDate) + 1);
    for (let i = 0; i < slotCount; i += 1) {
      const date = shiftDateKey(start, i);
      checkinSlots.push({ date, item: checkinOfDate(date) });
    }
  } else if (planned) {
    const recorded = checkins.slice().sort((a, b) => (
      String(a.date || '').localeCompare(String(b.date || ''))
      || String(a.recordedAt || '').localeCompare(String(b.recordedAt || ''))
    ));
    const slotCount = Math.max(targetCount, recorded.length);
    for (let i = 0; i < slotCount; i += 1) {
      checkinSlots.push({ date: recorded[i]?.date || '', item: recorded[i] || null });
    }
  } else {
    checkinSlots = checkins.map((item) => ({ date: item.date, item }));
  }
  const checkinRows = checkinSlots.map((slot, index) => {
    const done = Boolean(
      slot.item && slot.item.result === 'done' && slot.item.status === 'approved' && !slot.item.revokedAt,
    );
    const firstCell = playful
      ? `<td class="idx star${done ? ' on' : ''}">${done ? '★' : '☆'}</td>`
      : `<td class="idx">${index + 1}</td>`;
    return `
    <tr${slot.item ? '' : ' class="blank"'}>
      ${firstCell}
      <td>${escapeHtml(slot.date)}</td>
      <td>${slot.item ? escapeHtml(resultLabel(slot.item)) : ''}</td>
      <td>${slot.item ? escapeHtml(slot.item.note || '') : ''}</td>
      ${playful ? '' : `<td>${slot.item ? escapeHtml(checkinStatus(slot.item)) : ''}</td>`}
    </tr>
  `;
  }).join('');
  const checkinPhotos = checkins.flatMap((item) => (item.photos || []).slice(0, 1).map((photo) => rewardPhotoUrl(photo))).slice(0, 6);
  const filledStars = contract.goalMode === 'consecutive' ? progressStreak : progressDone;
  const starTrack = playful && targetCount <= 20
    ? `<div class="star-track">${Array.from({ length: targetCount }).map((_, index) => (
      `<span class="${index < filledStars ? 'on' : ''}">${index < filledStars ? '★' : '☆'}</span>`
    )).join('')}</div>`
    : '';
  const fulfillment = contract.fulfillment;
  const fulfillmentPhotos = fulfillment?.photos || [];
  const rewardImage = contract.reward?.image ? rewardPhotoUrl(contract.reward.image) : '';
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${escapeHtml(contract.title)} · 家庭约定</title>
<style>
  :root { color-scheme: light only; }
  @page { size: A4 portrait; margin: 14mm 15mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff !important; color: #1f2a33 !important; }
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif; font-size: 11pt; line-height: 1.7; }
  .sheet { width: 100%; max-width: 180mm; margin: 0 auto; }
  .brand { color: #8a96a3; font-size: 8.5pt; letter-spacing: .18em; }
  h1 { margin: 5mm 0 1.5mm; font-size: 21pt; line-height: 1.25; font-weight: 700; color: #16232c; }
  .meta { color: #64717e; font-size: 9.5pt; }
  .rule { height: 1.5pt; background: #1f2a33; margin: 5mm 0; }
  .grid { display: flex; gap: 6mm; align-items: flex-start; }
  .gift { flex: none; width: 34mm; height: 34mm; border-radius: 3mm; overflow: hidden; background: #f7f4eb; display: grid; place-items: center; border: 1px solid #e1ddd2; }
  .gift img { width: 100%; height: 100%; object-fit: cover; }
  .gift-empty { color: #9a7b42; font-size: 9pt; }
  .gift-copy { flex: 1; min-width: 0; }
  .eyebrow { color: #8a96a3; font-size: 8.5pt; font-weight: 700; }
  .gift-name { margin: 1mm 0; font-size: 16pt; font-weight: 700; }
  .gift-note { color: #4c5966; font-size: 10pt; }
  .box { margin-top: 5mm; padding: 4mm 5mm; border: 1px solid #dce1e6; border-radius: 2.5mm; page-break-inside: avoid; background: #fbfcfd; }
  .box h2 { margin: 0 0 2mm; font-size: 11pt; color: #1f2a33; }
  .progress { display: flex; gap: 6mm; flex-wrap: wrap; }
  .progress div { min-width: 28mm; }
  .progress b { display: block; font-size: 15pt; }
  .progress span { color: #64717e; font-size: 9pt; }
  table { width: 100%; border-collapse: collapse; margin-top: 2mm; font-size: 9.5pt; }
  th, td { padding: 2.2mm 1.5mm; border-bottom: 1px solid #e3e8ec; text-align: left; vertical-align: top; }
  th { color: #64717e; font-size: 8.5pt; font-weight: 600; background: #f4f6f8; }
  tr:last-child td { border-bottom: 0; }
  .box h2 .hint { margin-left: 2mm; color: #8a96a3; font-size: 9pt; font-weight: 400; }
  th.idx, td.idx { width: 10mm; color: #8a96a3; }
  .box.rec { break-inside: auto; page-break-inside: auto; }
  .rec thead { display: table-header-group; }
  .rec tr { break-inside: avoid; page-break-inside: avoid; }
  .rec tr.blank td { height: 8mm; }
  .photos { display: flex; gap: 2mm; flex-wrap: wrap; margin-top: 2mm; }
  .photos img { width: 22mm; height: 22mm; object-fit: cover; border-radius: 1.5mm; border: 1px solid #dce1e6; }
  .foot { margin-top: 7mm; padding-top: 3mm; border-top: 1px solid #dce1e6; color: #8a96a3; font-size: 8.5pt; }
  .empty { color: #8a96a3; font-size: 9.5pt; }

  /* 低龄：圆角、星星、太阳云朵和更大的手写空间 */
  .theme-playful { --accent: #ef8a2b; --accent-deep: #b96416; --accent-soft: #fff1d9; --gold: #f2a93b; }
  .theme-playful.stage-primary_low { --accent: #3e8fd3; --accent-deep: #2266a4; --accent-soft: #e8f4ff; }
  .theme-playful .brand { color: var(--accent-deep); letter-spacing: .12em; }
  .theme-playful h1, .theme-playful .gift-name, .theme-playful .box h2 {
    font-family: "Yuanti SC", "YouYuan", "Hiragino Sans GB", "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  .theme-playful h1 { margin: 2.5mm 0 1.5mm; font-size: 23pt; color: #26384a; letter-spacing: .01em; }
  .theme-playful .meta { color: #6b5a44; font-size: 9.5pt; }
  .theme-playful .rule { height: 1.2mm; margin: 3mm 0 4mm; background: repeating-linear-gradient(90deg, var(--accent) 0 7mm, transparent 7mm 11mm); border-radius: 999px; }
  .play-sky { display: block; width: 100%; height: 15mm; margin-top: 2mm; }
  .play-cheer { display: flex; align-items: center; justify-content: center; gap: 3mm; margin: 3mm 0 0; padding: 2mm 4mm; border-radius: 999px; background: var(--accent-soft); color: var(--accent-deep); font-size: 10.5pt; font-weight: 700; }
  .play-cheer span { color: var(--gold); font-size: 12pt; }
  .play-cheer p { margin: 0; }
  .theme-playful .grid { align-items: center; gap: 7mm; }
  .theme-playful .gift { width: 34mm; height: 34mm; border-radius: 6mm; border: 2.5px solid var(--accent-soft); background: #fffaf0; transform: rotate(-2deg); }
  .theme-playful .eyebrow { display: inline-block; padding: .8mm 3mm; border-radius: 999px; background: var(--accent-soft); color: var(--accent-deep); font-size: 9pt; }
  .theme-playful .gift-name { margin: 1.5mm 0; font-size: 19pt; color: var(--accent-deep); }
  .theme-playful .gift-note { color: #6b5a44; font-size: 10.5pt; }
  .theme-playful .box { padding: 3.5mm 4.5mm; border: 1.5px solid var(--accent-soft); border-radius: 6mm; background: #fffdf8; }
  .theme-playful .box h2 { color: var(--accent-deep); font-size: 13pt; }
  .theme-playful .box h2 .hint { color: #9a8a73; }
  .star-track { display: flex; flex-wrap: wrap; gap: 1.2mm; margin: 1mm 0 2mm; }
  .star-track span { color: #e4dccb; font-size: 17pt; line-height: 1.15; }
  .star-track span.on { color: var(--gold); }
  .star-bar { height: 5mm; margin: 3mm 0; border-radius: 999px; background: var(--accent-soft); overflow: hidden; }
  .star-bar i { display: block; height: 100%; border-radius: 999px; background: var(--gold); }
  .play-progress-copy { display: flex; align-items: baseline; gap: 4mm; flex-wrap: wrap; }
  .play-progress-copy b { font-size: 16pt; color: var(--accent-deep); }
  .play-progress-copy span { color: #7a6a55; font-size: 9.5pt; }
  .theme-playful table { border-collapse: separate; border-spacing: 0 1.6mm; margin-top: 1.5mm; }
  .theme-playful th { border: 0; background: transparent; color: var(--accent-deep); padding: 0 2mm .6mm; }
  .theme-playful td { height: 7mm; padding: 1.8mm 2mm; border-top: 1px solid #ffe6c4; border-bottom: 1px solid #ffe6c4; background: #fff; }
  .theme-playful td:first-child { border-left: 1px solid #ffe6c4; border-radius: 4mm 0 0 4mm; }
  .theme-playful td:last-child { border-right: 1px solid #ffe6c4; border-radius: 0 4mm 4mm 0; }
  .theme-playful tr.blank td { background: #fffaf1; }
  .theme-playful tr:last-child td { border-bottom: 1px solid #ffe6c4; }
  .theme-playful td.idx { width: 12mm; text-align: center; color: #c9bca6; font-size: 12pt; }
  .theme-playful td.idx.star { color: #e4dccb; font-size: 15pt; }
  .theme-playful td.idx.star.on { color: var(--gold); }
  .theme-playful .foot { border-top-style: dashed; border-top-color: var(--accent-soft); color: var(--accent-deep); }

  /* 小学中高年级：保留信息密度，用成长蓝和更轻的圆角 */
  .theme-growth { --accent: #3b7dc4; --accent-deep: #245d94; --accent-soft: #eaf3ff; }
  .theme-growth .brand { color: #5b7894; }
  .theme-growth .rule { height: 1pt; background: linear-gradient(90deg, var(--accent), #9cc8ea 65%, #e3f1fb); }
  .theme-growth .gift { border-radius: 4mm; border-color: #cfe2f4; background: #f5faff; }
  .theme-growth .eyebrow { display: inline-block; padding: .6mm 2.6mm; border-radius: 999px; background: var(--accent-soft); color: var(--accent-deep); }
  .theme-growth .gift-name { color: #22384f; }
  .theme-growth .box { border-color: #d6e6f5; border-radius: 3.5mm; background: #fbfdff; }
  .theme-growth .box h2 { color: #2b5f92; }
  .theme-growth .progress b { color: #245d94; }
  .theme-growth th { background: #eff6fc; color: #46688a; }

  /* 初高中：保留更克制的正式版式 */
  .theme-focus.stage-senior h1 { font-family: "Songti SC", "STSong", "Noto Serif SC", serif; }

  @media print { .sheet { max-width: none; } .box { break-inside: avoid; } .box.rec { break-inside: auto; page-break-inside: auto; } }
</style>
</head>
<body>
  <main class="sheet theme-${theme} stage-${stage}">
    <div class="brand">${playful ? '易生花 · 我的奖励约定' : '易生花 · 家庭奖励约定'}</div>
    ${playful ? PLAY_SKY_SVG : ''}
    <h1>${escapeHtml(contract.title)}</h1>
    <div class="meta">${headerMeta}</div>
    <div class="rule"></div>
    ${playful ? `<div class="play-cheer"><span aria-hidden="true">★</span><p>${escapeHtml(contract.learnerName || '小朋友')}，完成一天就给自己贴一颗小星星吧！</p><span aria-hidden="true">★</span></div>` : ''}

    <div class="grid">
      <div class="gift">${rewardImage ? `<img src="${rewardImage}" alt="">` : '<span class="gift-empty">奖励图片</span>'}</div>
      <div class="gift-copy">
        <div class="eyebrow">${printCopy.giftLabel}</div>
        <div class="gift-name">${rewardLine}</div>
        <div class="gift-note">${escapeHtml(contract.kind === 'penalty' ? (contract.penalty?.childMessage || '') : (contract.description || contract.reward?.note || ''))}</div>
        ${contract.kind === 'penalty' && contract.penalty?.reason ? `<div class="gift-note">家长记录：${escapeHtml(contract.penalty.reason)}</div>` : ''}
      </div>
    </div>

    ${playful ? `<div class="box">
      <h2>${printCopy.progress}</h2>
      ${starTrack || `<div class="star-bar"><i style="width:${progressPercent}%"></i></div>`}
      <div class="play-progress-copy">
        <b>${progressValue} / ${targetCount} ${goalUnit}</b>
        <span>${contract.goalMode === 'consecutive' ? `已经连续 ${progressStreak} 天啦` : `已经完成 ${progressDone} 次啦`} · 每次 +${contract.pointsPerCheckin || 0} 颗星</span>
      </div>
    </div>` : `<div class="box">
      <h2>${printCopy.progress}</h2>
      <div class="progress">
        <div><b>${progressValue} / ${targetCount}</b><span>${contract.goalMode === 'consecutive' ? '连续完成' : '累计完成'}</span></div>
        <div><b>${progressStreak} 天</b><span>当前连续</span></div>
        <div><b>${progressDone} 次</b><span>累计完成</span></div>
        <div><b>+${contract.pointsPerCheckin || 0}</b><span>每次星星</span></div>
      </div>
    </div>`}

    <div class="box rec">
      <h2>${printCopy.checkin}${planned ? `<span class="hint">${playful ? printCopy.checkinHint : `目标 ${targetCount} ${goalUnit}${contract.goalMode === 'consecutive' ? '，按日期逐天勾打' : '，完成一次勾一格'}`}</span>` : ''}</h2>
      ${checkinRows ? `<table><thead><tr><th class="idx">${playful ? '星星' : '序号'}</th><th>日期</th><th>结果</th><th>备注</th>${playful ? '' : '<th>状态</th>'}</tr></thead><tbody>${checkinRows}</tbody></table>` : '<p class="empty">暂无打卡记录</p>'}
      ${checkinPhotos.length ? `<div class="photos">${checkinPhotos.map((src) => `<img src="${src}" alt="">`).join('')}</div>` : ''}
    </div>

    ${fulfillment ? `<div class="box">
      <h2>${playful ? '奖励发放' : '发放记录'}</h2>
      <div class="meta">发放时间：${escapeHtml(fulfillment.fulfilledAt || '')}</div>
      ${fulfillment.note ? `<p>${escapeHtml(fulfillment.note)}</p>` : ''}
      ${fulfillmentPhotos.length ? `<div class="photos">${fulfillmentPhotos.map((photo) => `<img src="${rewardPhotoUrl(photo)}" alt="">`).join('')}</div>` : ''}
    </div>` : ''}

    <div class="foot">打印时间：${escapeHtml(new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date()))} · ${printCopy.footer}</div>
  </main>
</body>
</html>`;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  const doc = win?.document;
  if (!win || !doc) { iframe.remove(); return; }
  doc.open();
  doc.write(html);
  doc.close();
  const run = () => {
    try {
      win.focus();
      win.print();
    } finally {
      window.setTimeout(() => iframe.remove(), 2000);
    }
  };
  if (doc.readyState === 'complete') window.setTimeout(run, 350);
  else iframe.addEventListener('load', () => window.setTimeout(run, 350), { once: true });
}

function StatusChip({ status, kind }) {
  return (
    <span className={`rw-status rw-status-${status}${kind === 'penalty' ? ' penalty' : ''}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

function ProgressRing({ value, target, active = true }) {
  const pct = target ? Math.min(100, Math.round((value / target) * 100)) : 0;
  const size = 96;
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className={`rw-ring${active ? '' : ' muted'}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke} className="rw-ring-track" />
        <circle
          cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="currentColor" strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={circumference}
          strokeDashoffset={circumference - (circumference * pct) / 100}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          className="rw-ring-value"
        />
      </svg>
      <span><b>{value}/{target}</b><small>{pct}%</small></span>
    </div>
  );
}

function Drawer({ title, subtitle, onClose, children, footer, wide = false }) {
  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, []);
  return (
    <div className="rw-mask" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <aside className={`rw-drawer${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="rw-drawer-head">
          <div>
            <b>{title}</b>
            {subtitle ? <span>{subtitle}</span> : null}
          </div>
          <button type="button" className="iconbtn" onClick={onClose} aria-label="关闭">
            <span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="rw-drawer-body">{children}</div>
        {footer ? <footer className="rw-drawer-foot">{footer}</footer> : null}
      </aside>
    </div>
  );
}

function PhotoInput({ label = '添加照片', multiple = true, value, onChange, hint = '最多 4 张，支持 JPG/PNG/WebP' }) {
  const ref = useRef(null);
  const files = Array.isArray(value) ? value : (value ? [value] : []);
  return (
    <div className="rw-photo-field">
      <span className="rw-field-label">{label}</span>
      <div className="rw-photo-row">
        {files.map((file, index) => (
          <span className="rw-photo-chip" key={`${file.name}-${index}`} title={file.name}>
            <span>{file.name.slice(0, 10)}</span>
            <button type="button" onClick={() => onChange(files.filter((_, i) => i !== index))} aria-label="移除照片">×</button>
          </span>
        ))}
        <button type="button" className="rw-photo-add" onClick={() => ref.current?.click()}>
          <IconPlus size={16} />{files.length ? '继续添加' : '选择照片'}
        </button>
      </div>
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={multiple}
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files || [])];
          const next = multiple ? [...files, ...picked].slice(0, 4) : picked.slice(0, 1);
          onChange(next);
          event.target.value = '';
        }}
      />
      <small>{hint}</small>
    </div>
  );
}

function TemplateChip({ item, onPick }) {
  return (
    <button type="button" className={`rw-template-chip${item.kind === 'penalty' ? ' penalty' : ''}`} onClick={() => onPick(item)}>
      {item.kind === 'penalty' ? <IconAlert size={13} /> : <IconStar size={13} />}
      <b>{item.title}</b>
      <em>{item.targetCount} {item.goalMode === 'consecutive' ? '天' : '次'}</em>
    </button>
  );
}

function TemplatePicker({ templates, kind = 'reward', onPick }) {
  const [open, setOpen] = useState(false);
  const items = templates.filter((item) => item.kind === kind);
  if (!items.length) return null;
  const groups = [];
  for (const item of items) {
    const category = item.category || '其他';
    let group = groups.find((entry) => entry.category === category);
    if (!group) {
      group = { category, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  const collapsedItems = items.slice(0, 4);
  return (
    <div className="rw-templates">
      <div className="rw-templates-head">
        <span>从模板库里选一个（可选）</span>
        <small>{items.length} 个适合当前学段的模板</small>
      </div>
      {open ? (
        <div className="rw-template-groups">
          {groups.map((group) => (
            <div className="rw-template-group" key={group.category}>
              <span className="rw-template-category">{group.category}</span>
              <div className="rw-template-chips">
                {group.items.map((item) => <TemplateChip key={item.id} item={item} onPick={onPick} />)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rw-template-chips">
          {collapsedItems.map((item) => <TemplateChip key={item.id} item={item} onPick={onPick} />)}
        </div>
      )}
      {items.length > 4 ? (
        <button type="button" className="rw-template-more" onClick={() => setOpen((value) => !value)}>
          {open ? '收起模板库' : `查看更多模板（${items.length - 4}）`}
        </button>
      ) : null}
    </div>
  );
}

function CreateForm({ learners, defaultLearnerId, defaultKind = 'reward', initial, mode = 'create', locked = false, onClose, onSaved, toast }) {
  const isEdit = mode === 'edit';
  const initialKind = initial?.kind || defaultKind;
  const [kind, setKind] = useState(initialKind);
  const [learnerId, setLearnerId] = useState(initial?.learnerId || defaultLearnerId || learners[0]?.id || '');
  const learner = learners.find((item) => item.id === learnerId);
  const stage = stageOfGrade(learner?.grade);
  const [templates, setTemplates] = useState([]);
  const [form, setForm] = useState(() => ({
    title: initial?.title || '',
    description: initial?.description || '',
    goalMode: initial?.goalMode || 'consecutive',
    targetCount: initial?.targetCount || (initialKind === 'penalty' ? 3 : 7),
    checkinFrequency: initial?.checkinFrequency || 'daily',
    startDate: initial?.startDate || todayInput(),
    endDate: initial?.endDate || '',
    autoSource: initial?.autoSource || 'manual',
    pointsPerCheckin: initial?.pointsPerCheckin ?? (initialKind === 'penalty' ? 0 : 1),
    bonusPoints: initial?.bonusPoints ?? 0,
    rewardName: initial?.reward?.name || '',
    rewardPrice: initial?.reward?.priceCents ? String(initial.reward.priceCents / 100) : '',
    rewardPriceVisible: Boolean(initial?.reward?.priceVisible),
    rewardNote: initial?.reward?.note || '',
    penaltyType: initial?.penalty?.type || 'repair',
    penaltyAmount: initial?.penalty?.amount || 1,
    penaltyPrivilege: initial?.penalty?.privilege || '',
    penaltyDurationDays: initial?.penalty?.durationDays || 1,
    penaltyReason: initial?.penalty?.reason || '',
    childMessage: initial?.penalty?.childMessage || '',
  }));
  const [gift, setGift] = useState(null);
  const [evidence, setEvidence] = useState([]);
  const [saveTemplate, setSaveTemplate] = useState(false);
  const [busy, setBusy] = useState(false);
  const patch = (key, value) => setForm((cur) => ({ ...cur, [key]: value }));

  useEffect(() => {
    if (isEdit) return;
    rewardsApi.templates(stage)
      .then((out) => setTemplates(out.items || []))
      .catch(() => setTemplates([]));
  }, [stage, isEdit]);

  function pickTemplate(template) {
    const nextKind = template.kind === 'penalty' ? 'penalty' : 'reward';
    setKind(nextKind);
    setForm((cur) => ({
      ...cur,
      title: template.title || '',
      description: template.description || '',
      goalMode: template.goalMode || 'consecutive',
      targetCount: template.targetCount || (nextKind === 'penalty' ? 3 : 7),
      checkinFrequency: template.checkinFrequency || 'daily',
      autoSource: template.autoSource || 'manual',
      pointsPerCheckin: template.pointsPerCheckin ?? 1,
      rewardName: template.rewardName || '',
      penaltyType: template.penaltyType || 'repair',
      childMessage: template.childMessage || '',
    }));
  }

  async function submit() {
    if (!learnerId) { toast('请先选择孩子'); return; }
    if (!form.title.trim()) { toast('请填写约定标题'); return; }
    if (kind === 'reward' && !form.rewardName.trim()) { toast('请填写礼物或奖励名称'); return; }
    if (kind === 'penalty' && !form.penaltyReason.trim()) { toast('请填写原因，孩子需要知道为什么'); return; }
    if (kind === 'penalty' && !form.childMessage.trim()) { toast('请填写给孩子看的说明'); return; }
    if (kind === 'penalty' && form.penaltyType === 'privilege' && !form.penaltyPrivilege.trim()) {
      toast('请填写暂停哪项特权'); return;
    }
    if (kind === 'penalty' && form.penaltyType === 'points' && Number(form.penaltyAmount) < 1) {
      toast('扣星星数量至少为 1'); return;
    }
    setBusy(true);
    try {
      const fields = {
        learnerId,
        kind,
        ...form,
        targetCount: form.targetCount,
        weeklyTarget: 0,
        rewardPrice: form.rewardPrice || '',
        rewardPriceVisible: form.rewardPriceVisible ? '1' : '0',
        bonusPoints: form.bonusPoints,
        pointsPerCheckin: form.pointsPerCheckin,
        saveAsTemplate: saveTemplate ? '1' : '0',
      };
      const files = { gift, photos: evidence };
      const out = isEdit
        ? await rewardsApi.updateContract(initial.id, fields, files)
        : await rewardsApi.createContract(fields, files);
      toast(isEdit
        ? '约定已更新'
        : (out.template ? '已创建并加入模板库' : (kind === 'penalty' ? '后果已记录' : '奖励任务已创建')));
      onSaved?.(out.contract?.id || initial?.id);
      onClose?.();
    } catch (e) {
      toast(e.message || '保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      title={isEdit ? '编辑约定' : (kind === 'penalty' ? '记录一次后果' : '发起一个奖励')}
      subtitle="把口头约定变成孩子看得见的进度"
      onClose={onClose}
      wide
      footer={(
        <div className="rw-drawer-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri" onClick={submit} disabled={busy}>
            {busy ? '保存中…' : (isEdit ? '保存修改' : (kind === 'penalty' ? '记录后果' : '开始奖励'))}
          </button>
        </div>
      )}
    >
      {!isEdit ? (
        <div className="rw-kind-switch" role="tablist" aria-label="约定类型">
          <button type="button" role="tab" aria-selected={kind === 'reward'} className={kind === 'reward' ? 'on' : ''} onClick={() => { setKind('reward'); if (!Number(form.pointsPerCheckin)) patch('pointsPerCheckin', 1); }}>
            <IconGift size={15} />奖励
          </button>
          <button type="button" role="tab" aria-selected={kind === 'penalty'} className={kind === 'penalty' ? 'on penalty' : ''} onClick={() => { setKind('penalty'); patch('pointsPerCheckin', 0); }}>
            <IconAlert size={15} />后果
          </button>
        </div>
      ) : null}

      {!isEdit ? <TemplatePicker templates={templates} kind={kind} onPick={pickTemplate} /> : null}

      <div className="rw-form-grid">
        {locked ? null : (
          <label className="f">
            <span>孩子</span>
            <Select
              value={learnerId}
              onChange={(value) => setLearnerId(value)}
              options={learners.map((item) => ({
                value: item.id,
                label: `${item.name}${item.grade ? ` · ${item.grade}` : ''}`,
              }))}
              ariaLabel="选择孩子"
              disabled={isEdit}
            />
          </label>
        )}
        <label className="f">
          <span>目标方式</span>
          <Select
            value={form.goalMode}
            onChange={(value) => patch('goalMode', value)}
            options={[
              { value: 'consecutive', label: '连续完成' },
              { value: 'total', label: '累计完成' },
            ]}
            ariaLabel="目标方式"
          />
        </label>
        <label className="f rw-span-2">
          <span>约定标题</span>
          <input className="i" value={form.title} onChange={(e) => patch('title', e.target.value)}
            placeholder={kind === 'penalty' ? '例如：本周三次没有整理书包' : '例如：连续 7 天早上不迟到'} maxLength={120} />
        </label>
        <label className="f rw-span-2">
          <span>说明</span>
          <textarea className="i" rows={2} value={form.description} onChange={(e) => patch('description', e.target.value)}
            placeholder="孩子需要做什么、家长怎么记录" maxLength={2000} />
        </label>
        {kind === 'reward' || form.penaltyType === 'repair' ? (
          <>
            <label className="f">
              <span>{form.goalMode === 'consecutive' ? '连续天数' : '累计次数'}</span>
              <input className="i" type="number" min="1" max="365" value={form.targetCount}
                onChange={(e) => patch('targetCount', e.target.value)} />
            </label>
            <label className="f">
              <span>打卡频率</span>
              <Select
                value={form.checkinFrequency}
                onChange={(value) => patch('checkinFrequency', value)}
                options={Object.entries(FREQ_LABELS).map(([value, label]) => ({ value, label }))}
                ariaLabel="打卡频率"
              />
            </label>
          </>
        ) : null}
        <label className="f">
          <span>开始日期</span>
          <input className="i" type="date" value={form.startDate} onChange={(e) => patch('startDate', e.target.value)} />
        </label>
        <label className="f">
          <span>结束日期（可选）</span>
          <input className="i" type="date" value={form.endDate} onChange={(e) => patch('endDate', e.target.value)} />
        </label>
        {kind === 'reward' ? (
          <>
            <label className="f">
              <span>打卡来源</span>
              <Select
                value={form.autoSource}
                onChange={(value) => patch('autoSource', value)}
                options={Object.entries(AUTO_LABELS).map(([value, label]) => ({ value, label }))}
                ariaLabel="打卡来源"
              />
            </label>
            <label className="f">
              <span>每次完成奖励星星</span>
              <input className="i" type="number" min="0" max="100" value={form.pointsPerCheckin}
                onChange={(e) => patch('pointsPerCheckin', e.target.value)} />
            </label>
          </>
        ) : null}
      </div>

      {kind === 'reward' ? (
        <section className="rw-form-section">
          <header><IconGift size={16} /><b>礼物与奖励</b></header>
          <div className="rw-form-grid">
            <label className="f">
              <span>礼物名称</span>
              <input className="i" value={form.rewardName} onChange={(e) => patch('rewardName', e.target.value)}
                placeholder="例如：一套乐高、一次周末外出" maxLength={120} />
            </label>
            <label className="f">
              <span>参考价格（元，仅家长可见）</span>
              <input className="i" type="number" min="0" step="0.01" value={form.rewardPrice}
                onChange={(e) => patch('rewardPrice', e.target.value)} placeholder="可不填" />
            </label>
            <label className="f rw-span-2">
              <span>礼物备注</span>
              <input className="i" value={form.rewardNote} onChange={(e) => patch('rewardNote', e.target.value)}
                placeholder="例如：周末去商场一起挑颜色" maxLength={500} />
            </label>
            <label className="rw-check rw-span-2">
              <input type="checkbox" checked={form.rewardPriceVisible}
                onChange={(e) => patch('rewardPriceVisible', e.target.checked)} />
              <span>让孩子在奖励页看到价格</span>
            </label>
          </div>
          <PhotoInput label="礼物图片（可选）" multiple={false} value={gift} onChange={setGift} hint="1 张，建议 1:1" />
        </section>
      ) : (
        <section className="rw-form-section penalty">
          <header><IconAlert size={16} /><b>后果与修复</b></header>
          <div className="rw-form-grid">
            <label className="f">
              <span>后果类型</span>
              <Select
                value={form.penaltyType}
                onChange={(value) => patch('penaltyType', value)}
                options={Object.entries(PENALTY_LABELS).map(([value, label]) => ({ value, label }))}
                ariaLabel="后果类型"
              />
            </label>
            {form.penaltyType === 'points' ? (
              <label className="f">
                <span>扣星星数量</span>
                <input className="i" type="number" min="1" max="100" value={form.penaltyAmount}
                  onChange={(e) => patch('penaltyAmount', e.target.value)} />
              </label>
            ) : null}
            {form.penaltyType === 'privilege' ? (
              <label className="f">
                <span>暂停什么特权</span>
                <input className="i" value={form.penaltyPrivilege} onChange={(e) => patch('penaltyPrivilege', e.target.value)}
                  placeholder="例如：周末游戏" maxLength={120} />
              </label>
            ) : null}
            {form.penaltyType === 'privilege' ? (
              <label className="f">
                <span>持续天数</span>
                <input className="i" type="number" min="1" max="365" value={form.penaltyDurationDays}
                  onChange={(e) => patch('penaltyDurationDays', e.target.value)} />
              </label>
            ) : null}
            <label className="f rw-span-2">
              <span>家长记录的原因</span>
              <textarea className="i" rows={2} value={form.penaltyReason}
                onChange={(e) => patch('penaltyReason', e.target.value)}
                placeholder="具体行为、发生时间；避免写「不乖」" maxLength={1000} />
            </label>
            <label className="f rw-span-2">
              <span>给孩子看的说明</span>
              <textarea className="i" rows={2} value={form.childMessage}
                onChange={(e) => patch('childMessage', e.target.value)}
                placeholder="因为……，所以……；做到……就可以结束/恢复" maxLength={1000} />
            </label>
          </div>
          <PhotoInput label="证据照片（仅家长可见，可选）" value={evidence} onChange={setEvidence} />
        </section>
      )}

      {!isEdit ? (
        <label className="rw-check rw-save-template">
          <input type="checkbox" checked={saveTemplate} onChange={(event) => setSaveTemplate(event.target.checked)} />
          <span>保存到模板库，下次可以直接使用</span>
        </label>
      ) : null}
    </Drawer>
  );
}

function CheckinForm({ contract, onClose, onSaved, toast }) {
  const [date, setDate] = useState(todayInput());
  const [result, setResult] = useState('done');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      await rewardsApi.checkin(contract.id, { date, result, note }, photos);
      toast(result === 'done' ? '打卡已记录' : '已记录今天的情况');
      onSaved?.();
      onClose?.();
    } catch (e) {
      toast(e.message || '打卡失败');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer
      title="记录今天的打卡"
      subtitle={contract.title}
      onClose={onClose}
      footer={(
        <div className="rw-drawer-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri" onClick={submit} disabled={busy}>{busy ? '保存中…' : '保存打卡'}</button>
        </div>
      )}
    >
      <div className="rw-checkin-quick">
        {[
          ['done', '完成', IconCheck],
          ['missed', '未完成', IconAlert],
          ['excused', '请假', IconCalendar],
        ].map(([value, label, Icon]) => (
          <button key={value} type="button" className={`rw-result${result === value ? ' on' : ''} ${value}`}
            onClick={() => setResult(value)}>
            <Icon size={17} />{label}
          </button>
        ))}
      </div>
      <div className="rw-form-grid">
        <label className="f">
          <span>日期</span>
          <input className="i" type="date" value={date} max={todayInput()} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="f rw-span-2">
          <span>备注（可选）</span>
          <textarea className="i" rows={3} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="今天做到了什么、有什么小插曲" maxLength={1000} />
        </label>
      </div>
      <PhotoInput label="打卡照片（可选）" value={photos} onChange={setPhotos} />
    </Drawer>
  );
}

function FulfillForm({ contract, onClose, onSaved, toast }) {
  const [fulfilledAt, setFulfilledAt] = useState(datetimeInput());
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState([]);
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      await rewardsApi.fulfill(contract.id, {
        fulfilledAt: fulfilledAt ? new Date(fulfilledAt).toISOString() : new Date().toISOString(),
        note,
      }, photos);
      toast('奖励已发放');
      onSaved?.();
      onClose?.();
    } catch (e) {
      toast(e.message || '发放失败');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer
      title="发放奖励"
      subtitle={contract.reward?.name || contract.title}
      onClose={onClose}
      footer={(
        <div className="rw-drawer-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn pri" onClick={submit} disabled={busy}>{busy ? '发放中…' : '确认已发放'}</button>
        </div>
      )}
    >
      <div className="rw-fulfill-gift">
        {contract.reward?.image
          ? <img src={rewardPhotoUrl(contract.reward.image)} alt="" />
          : <span><IconGift size={34} /></span>}
        <div><b>{contract.reward?.name || '约定奖励'}</b><span>{contract.title}</span></div>
      </div>
      <div className="rw-form-grid">
        <label className="f">
          <span>发放时间</span>
          <input className="i" type="datetime-local" value={fulfilledAt} onChange={(e) => setFulfilledAt(e.target.value)} />
        </label>
        <label className="f rw-span-2">
          <span>发放备注（可选）</span>
          <textarea className="i" rows={3} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="例如：周末一起去挑的颜色" maxLength={1000} />
        </label>
      </div>
      <PhotoInput label="发放照片（可选）" value={photos} onChange={setPhotos} />
    </Drawer>
  );
}

function LedgerModal({ learner, onClose }) {
  const [data, setData] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    Promise.all([
      rewardsApi.ledger(learner.id),
      rewardsApi.monthlyReport(learner.id),
    ]).then(([ledger, monthly]) => {
      if (!alive) return;
      setData(ledger);
      setReport(monthly);
    }).catch((e) => { if (alive) setError(e.message || '读取失败'); });
    return () => { alive = false; };
  }, [learner.id]);
  return (
    <Drawer title="星星流水" subtitle={`${learner.name} · ${learner.grade || ''}`} onClose={onClose} wide>
      {error ? <div className="rw-error">{error}</div> : null}
      <div className="rw-balance-card">
        <span><IconStar size={18} />当前星星</span>
        <b>{data?.balance ?? '—'}</b>
        <small>用一颗颗小星星记录每一次做到</small>
      </div>
      {report ? (
        <div className="rw-report-tiles">
          <div><span>本月完成</span><b>{report.doneCount}</b></div>
          <div><span>本月获得</span><b>+{report.earned}</b></div>
          <div><span>本月消耗</span><b>-{report.spent}</b></div>
          <div><span>本月发放</span><b>{report.fulfilledCount}</b></div>
        </div>
      ) : null}
      <div className="rw-ledger-list">
        {(data?.items || []).map((item) => (
          <div className="rw-ledger-row" key={item.id}>
            <span className={`rw-ledger-dot${item.delta < 0 ? ' minus' : ''}`}>{item.delta > 0 ? '+' : '−'}</span>
            <div><b>{item.reason}</b><small>{fmtDate(item.createdAt, true)}</small></div>
            <strong className={item.delta < 0 ? 'minus' : ''}>{item.delta > 0 ? `+${item.delta}` : item.delta}</strong>
            <em>{item.balanceAfter}</em>
          </div>
        ))}
        {!data && !error ? <p className="rw-muted">正在读取流水…</p> : null}
        {data && !data.items.length ? <p className="rw-muted">还没有星星记录，完成一次打卡就会开始累计。</p> : null}
      </div>
    </Drawer>
  );
}

function StoreModal({ learner, onClose, toast }) {
  const [items, setItems] = useState([]);
  const [redemptions, setRedemptions] = useState([]);
  const [form, setForm] = useState({ name: '', description: '', priceStars: '', stock: 5 });
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removing, setRemoving] = useState(false);
  const load = () => {
    Promise.all([
      rewardsApi.items(),
      rewardsApi.redemptions({ learnerId: learner.id, status: 'all' }),
    ]).then(([itemOut, redemptionOut]) => {
      setItems(itemOut.items || []);
      setRedemptions(redemptionOut.items || []);
    }).catch((e) => toast(e.message));
  };
  useEffect(() => { load(); }, [learner.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function createItem() {
    if (!form.name.trim()) { toast('请填写奖励名称'); return; }
    setBusy(true);
    try {
      await rewardsApi.createItem(form, image);
      setForm({ name: '', description: '', priceStars: '', stock: 5 });
      setImage(null);
      toast('奖励已上架');
      load();
    } catch (e) { toast(e.message || '上架失败'); } finally { setBusy(false); }
  }
  async function act(id, action) {
    try {
      if (action === 'approve') await rewardsApi.approveRedemption(id);
      if (action === 'reject') await rewardsApi.rejectRedemption(id);
      if (action === 'fulfill') await rewardsApi.fulfillRedemption(id);
      toast(action === 'approve' ? '已通过' : action === 'reject' ? '已拒绝' : '已发放');
      load();
    } catch (e) { toast(e.message); }
  }
  async function removeItem() {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await rewardsApi.deleteItem(removeTarget.id);
      toast('奖励已下架');
      setRemoveTarget(null);
      load();
    } catch (e) {
      toast(e.message || '下架失败');
    } finally {
      setRemoving(false);
    }
  }
  return (
    <>
      <Drawer title="奖励商店" subtitle="用星星兑换孩子真正期待的小奖励" onClose={onClose} wide>
      <div className="rw-store-grid">
        {items.map((item) => (
          <div className="rw-store-card" key={item.id}>
            {item.image ? <img src={rewardPhotoUrl(item.image)} alt="" /> : <span><IconGift size={24} /></span>}
            <b>{item.name}</b>
            <small>{item.description || '家庭奖励'}</small>
            <strong><IconStar size={13} />{item.priceStars}</strong>
            <button type="button" className="rw-store-del" onClick={() => setRemoveTarget(item)} aria-label="下架奖励"><IconTrash size={13} /></button>
          </div>
        ))}
        {!items.length ? <p className="rw-muted">还没有上架奖励。先加一个孩子会期待的小奖励。</p> : null}
      </div>
      <section className="rw-form-section">
        <header><IconPlus size={16} /><b>上架一个新奖励</b></header>
        <div className="rw-form-grid">
          <label className="f"><span>名称</span><input className="i" value={form.name} onChange={(e) => setForm((cur) => ({ ...cur, name: e.target.value }))} placeholder="例如：周末多玩 30 分钟" /></label>
          <label className="f"><span>需要星星</span><input className="i" type="number" min="0" value={form.priceStars} onChange={(e) => setForm((cur) => ({ ...cur, priceStars: e.target.value }))} /></label>
          <label className="f"><span>库存（-1 不限）</span><input className="i" type="number" min="-1" value={form.stock} onChange={(e) => setForm((cur) => ({ ...cur, stock: e.target.value }))} /></label>
          <label className="f"><span>说明</span><input className="i" value={form.description} onChange={(e) => setForm((cur) => ({ ...cur, description: e.target.value }))} /></label>
        </div>
        <PhotoInput label="奖励图片（可选）" multiple={false} value={image} onChange={setImage} hint="1 张，建议 1:1" />
        <div className="rw-form-actions"><button type="button" className="btn pri mini" onClick={createItem} disabled={busy}>上架奖励</button></div>
      </section>
      <section className="rw-redemptions">
        <header><b>兑换申请</b><span>{redemptions.length} 条</span></header>
        {redemptions.map((item) => (
          <div className={`rw-redemption${item.status !== 'requested' ? ' muted' : ''}`} key={item.id}>
            <span className="rw-redemption-icon">{item.image ? <img src={rewardPhotoUrl(item.image)} alt="" /> : <IconStar size={16} />}</span>
            <div><b>{item.itemName}</b><small>{item.priceStars} 颗星 · {fmtDate(item.requestedAt, true)} · {REDEMPTION_LABELS[item.status] || item.status}</small></div>
            {item.status === 'requested' ? (
              <div className="rw-redemption-actions">
                <button type="button" className="btn ghost mini" onClick={() => act(item.id, 'reject')}>拒绝</button>
                <button type="button" className="btn pri mini" onClick={() => act(item.id, 'approve')}>通过</button>
              </div>
            ) : null}
            {item.status === 'approved' ? <button type="button" className="btn pri mini" onClick={() => act(item.id, 'fulfill')}>已发放</button> : null}
          </div>
        ))}
        {!redemptions.length ? <p className="rw-muted">还没有兑换申请。</p> : null}
      </section>
      </Drawer>
      {removeTarget ? (
        <ConfirmDialog
          title="下架奖励"
          message={`下架「${removeTarget.name}」？孩子端将不再显示这个奖励，已经兑换的记录会保留。`}
          confirmText="下架"
          danger
          busy={removing}
          onCancel={() => { if (!removing) setRemoveTarget(null); }}
          onConfirm={removeItem}
        />
      ) : null}
    </>
  );
}

function TemplateLibrary({ stage, onClose, toast }) {
  const [items, setItems] = useState(null);
  const [kind, setKind] = useState('reward');
  const [busyId, setBusyId] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removing, setRemoving] = useState(false);
  const load = () => {
    setItems(null);
    rewardsApi.templates(stage)
      .then((out) => setItems(out.items || []))
      .catch((e) => { toast(e.message || '读取模板库失败'); setItems([]); });
  };
  useEffect(() => { load(); }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = items || [];
  const list = all.filter((item) => item.kind === kind);
  const custom = list.filter((item) => !item.builtin);
  const builtin = list.filter((item) => item.builtin);
  const groups = [];
  for (const item of builtin) {
    const category = item.category || '其他';
    let group = groups.find((entry) => entry.category === category);
    if (!group) {
      group = { category, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  async function removeTemplate() {
    if (!removeTarget) return;
    const item = removeTarget;
    setRemoving(true);
    setBusyId(item.id);
    try {
      await rewardsApi.deleteTemplate(item.id);
      toast('模板已删除');
      setRemoveTarget(null);
      load();
    } catch (e) {
      toast(e.message || '删除失败');
    } finally {
      setRemoving(false);
      setBusyId('');
    }
  }
  function row(item) {
    return (
      <div className="rw-tpl-row" key={item.id}>
        <span className={`rw-tpl-badge${item.builtin ? '' : ' custom'}`}>{item.builtin ? '系统' : '我的'}</span>
        <div className="rw-tpl-copy">
          <b>{item.title}</b>
          <small>{item.category || '其他'} · {item.targetCount} {item.goalMode === 'consecutive' ? '天' : '次'} · {item.kind === 'penalty' ? (PENALTY_LABELS[item.penaltyType] || '后果') : (item.rewardName || '奖励')}</small>
        </div>
        {item.builtin ? null : (
          <button type="button" className="iconbtn" title="删除模板" disabled={busyId === item.id} onClick={() => setRemoveTarget(item)}>
            <IconTrash size={14} />
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <Drawer title="模板库" subtitle={`${stageLabel(stage)} · 系统模板与我的模板`} onClose={onClose} wide>
      <div className="rw-kind-switch" role="tablist" aria-label="模板类型">
        <button type="button" role="tab" aria-selected={kind === 'reward'} className={kind === 'reward' ? 'on' : ''} onClick={() => setKind('reward')}>
          <IconGift size={15} />奖励模板
        </button>
        <button type="button" role="tab" aria-selected={kind === 'penalty'} className={kind === 'penalty' ? 'on penalty' : ''} onClick={() => setKind('penalty')}>
          <IconAlert size={15} />后果模板
        </button>
      </div>
      {items === null ? <p className="rw-muted">正在读取模板库…</p> : null}
      {items !== null ? (
        <section className="rw-tpl-section">
          <header><b>我的模板</b><span>{custom.length} 个</span></header>
          {custom.length ? custom.map(row) : <p className="rw-muted">还没有自定义模板。创建约定时勾选「保存到模板库」，或在约定详情里点「存为模板」。</p>}
        </section>
      ) : null}
      {items !== null ? (
        <section className="rw-tpl-section">
          <header><b>系统模板</b><span>{builtin.length} 个</span></header>
          {groups.map((group) => (
            <div className="rw-tpl-group" key={group.category}>
              <span>{group.category}</span>
              {group.items.map(row)}
            </div>
          ))}
          {!builtin.length ? <p className="rw-muted">这个类型还没有系统模板。</p> : null}
        </section>
      ) : null}
      </Drawer>
      {removeTarget ? (
        <ConfirmDialog
          title="删除模板"
          message={`从模板库删除「${removeTarget.title}」？已经用这个模板创建的约定不会受影响。`}
          confirmText="删除"
          danger
          busy={removing}
          onCancel={() => { if (!removing) setRemoveTarget(null); }}
          onConfirm={removeTemplate}
        />
      ) : null}
    </>
  );
}

export default function Rewards({ learners = [], learner, lid, setLid, embedded = false, locked = false }) {
  const toast = useToast();
  const [learnerId, setLearnerId] = useState(learner?.id || lid || learners[0]?.id || '');
  const fixedLearnerId = learner?.id || '';
  const [kind, setKind] = useState('all');
  const [status, setStatus] = useState('open');
  const [data, setData] = useState({ items: [], summary: null });
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [create, setCreate] = useState(null);
  const [checkin, setCheckin] = useState(null);
  const [fulfill, setFulfill] = useState(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const currentLearner = learners.find((item) => item.id === learnerId) || learner || null;

  useEffect(() => {
    if (fixedLearnerId && fixedLearnerId !== learnerId) setLearnerId(fixedLearnerId);
  }, [fixedLearnerId]); // eslint-disable-line react-hooks/exhaustive-deps

  function selectLearner(id) {
    if (locked) return;
    setLearnerId(id);
    setLid?.(id);
    setSelectedId('');
    setDetail(null);
  }

  const load = async () => {
    if (!learnerId) { setLoading(false); return; }
    setLoading(true);
    try {
      const out = await rewardsApi.contracts({ learnerId, kind: kind === 'all' ? '' : kind, status });
      setData(out);
      if (selectedId && !(out.items || []).some((item) => item.id === selectedId)) {
        setSelectedId('');
        setDetail(null);
      }
    } catch (e) {
      toast(e.message || '读取奖励失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [learnerId, kind, status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedId) { setDetail(null); return undefined; }
    let alive = true;
    setDetailLoading(true);
    rewardsApi.contract(selectedId)
      .then((out) => { if (alive) setDetail(out); })
      .catch((e) => { if (alive) toast(e.message || '读取详情失败'); })
      .finally(() => { if (alive) setDetailLoading(false); });
    return () => { alive = false; };
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selectedId && typeof window !== 'undefined' && window.innerWidth <= 760) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [selectedId]);

  const summary = data.summary || {};
  const items = data.items || [];
  const selectedContract = detail?.contract || items.find((item) => item.id === selectedId) || null;

  async function actConfirm() {
    if (!confirm) return;
    try {
      if (confirm.type === 'cancel') await rewardsApi.cancelContract(confirm.id);
      if (confirm.type === 'end') await rewardsApi.endContract(confirm.id);
      if (confirm.type === 'revoke') await rewardsApi.revokeCheckin(confirm.id, confirm.checkinId);
      if (confirm.type === 'untemplate') await rewardsApi.deleteTemplate(confirm.templateId);
      const doneText = {
        cancel: '已撤销', end: '已结束', revoke: '打卡已撤销', untemplate: '已从模板库移除',
      }[confirm.type] || '已处理';
      toast(doneText);
      setConfirm(null);
      await load();
      if (selectedId) {
        const out = await rewardsApi.contract(selectedId);
        setDetail(out);
      }
    } catch (e) {
      toast(e.message || '操作失败');
    }
  }

  const primaryActions = (
    <>
      <button type="button" className="btn pri mini" onClick={() => setCreate({ kind: 'reward', mode: 'create' })}>
        <IconPlus size={14} />发起奖励
      </button>
      <button type="button" className="btn ghost mini rw-action-consequence" onClick={() => setCreate({ kind: 'penalty', mode: 'create' })}>
        <IconAlert size={14} />记录后果
      </button>
    </>
  );
  const utilityActions = (
    <>
      <button type="button" className="btn ghost mini" onClick={() => setLibraryOpen(true)}>
        <IconList size={14} />模板库
      </button>
      <button type="button" className="btn ghost mini" onClick={() => setStoreOpen(true)}>
        <IconGift size={14} />奖励商店
      </button>
      <button type="button" className="btn ghost mini" onClick={() => setLedgerOpen(true)}>
        <IconStar size={14} />星星流水
      </button>
    </>
  );

  if (!learners.length) {
    return (
      <div className="rewards-page">
        <PageHead icon={IconMedal} title="奖励与惩罚" desc="把家庭约定变成看得见的进度，完成后记得兑现。" />
        <div className="card empty-state"><b>还没有孩子档案</b><p className="muted">先在「孩子」里创建档案，再来发起奖励。</p></div>
      </div>
    );
  }

  return (
    <div className={`rewards-page${selectedId ? ' has-selection' : ''}${embedded ? ' embedded' : ''}`}>
      {embedded ? (
        <div className="rw-actionbar">
          <div className="rw-actionbar-main">{primaryActions}</div>
          <div className="rw-actionbar-tools">{utilityActions}</div>
        </div>
      ) : (
        <PageHead icon={IconMedal} title="奖励与惩罚" desc="把家庭约定变成看得见的进度，完成后记得兑现。">
          {primaryActions}
          {utilityActions}
        </PageHead>
      )}

      <div className="rw-summary">
        <div className="rw-summary-card"><span>进行中</span><b>{summary.active ?? 0}</b><small>奖励和修复计划</small></div>
        <div className="rw-summary-card gold"><span>待发放</span><b>{summary.pending ?? 0}</b><small>达成后等兑现</small></div>
        <div className="rw-summary-card"><span>本月已发放</span><b>{summary.fulfilledMonth ?? 0}</b><small>已经兑现的奖励</small></div>
        <div className="rw-summary-card star"><span>星星余额</span><b>{summary.balance ?? 0}</b><small>{locked ? '可积累与兑换' : (currentLearner?.name || '当前孩子')}</small></div>
      </div>

      <div className="rw-toolbar">
        {locked ? null : (
          <div className="rw-learner-select">
            <LearnerAvatar learner={currentLearner} />
            <Select
              value={learnerId}
              onChange={selectLearner}
              options={learners.map((item) => ({ value: item.id, label: `${item.name}${item.grade ? ` · ${item.grade}` : ''}` }))}
              ariaLabel="选择孩子"
            />
          </div>
        )}
        <div className="rw-seg" role="tablist" aria-label="约定类型">
          {[['all', '全部'], ['reward', '奖励任务'], ['penalty', '惩罚记录']].map(([value, label]) => (
            <button key={value} type="button" className={kind === value ? 'on' : ''} onClick={() => setKind(value)}>{label}</button>
          ))}
        </div>
        <div className="rw-status-filter">
          <Select
            value={status}
            onChange={setStatus}
            options={[
              { value: 'open', label: '进行中 / 待发放' },
              { value: 'all', label: '全部状态' },
              { value: 'achieved', label: '待发放' },
              { value: 'fulfilled', label: '已发放' },
              { value: 'ended', label: '已结束' },
            ]}
            ariaLabel="状态筛选"
          />
        </div>
        <button type="button" className="iconbtn rw-refresh" title="刷新" onClick={load}><IconRefresh size={16} /></button>
      </div>

      <div className="rw-layout">
        <aside className="rw-list" aria-label="约定列表">
          {loading ? <div className="rw-list-loading">正在读取约定…</div> : null}
          {!loading && !items.length ? (
            <div className="rw-empty">
              <span><IconStar size={24} /></span>
              <b>还没有约定</b>
              <p>先和孩子定一个 7 天小目标，比一次给一个大礼物更容易坚持。</p>
              <button type="button" className="btn pri mini" onClick={() => setCreate({ kind: 'reward', mode: 'create' })}>
                <IconPlus size={14} />发起第一个奖励
              </button>
            </div>
          ) : null}
          {items.map((item) => {
            const child = contractLearner(item, learners);
            return (
              <button
                key={item.id}
                type="button"
                className={`rw-card${selectedId === item.id ? ' on' : ''}${item.kind === 'penalty' ? ' penalty' : ''}`}
                onClick={() => setSelectedId(item.id)}
              >
                {locked ? null : <span className="rw-card-avatar"><LearnerAvatar learner={child} /></span>}
                <span className="rw-card-main">
                  <span className="rw-card-title"><b>{item.title}</b><StatusChip status={item.status} kind={item.kind} /></span>
                  <span className="rw-card-meta">
                    {item.kind === 'penalty' && item.penalty?.type !== 'repair' ? (
                      item.penalty?.type === 'points' ? `扣 ${item.penalty.amount} 颗星` :
                        item.penalty?.durationDays ? `暂停 ${item.penalty.durationDays} 天` :
                          (PENALTY_LABELS[item.penalty?.type] || '约定后果')
                    ) : (
                      <>
                        {item.kind === 'penalty' ? '补做责任' : `还差 ${Math.max(0, item.targetCount - item.progress.value)} ${item.goalMode === 'consecutive' ? '天' : '次'}`}
                        <i>·</i>
                        {item.progress.value}/{item.targetCount}
                      </>
                    )}
                  </span>
                  {item.kind === 'penalty' && item.penalty?.type !== 'repair' ? null : (
                    <span className="rw-card-bar"><i style={{ width: `${item.progress.percent}%` }} /></span>
                  )}
                </span>
                <span className="rw-card-side">
                  {item.reward?.image
                    ? <img src={rewardPhotoUrl(item.reward.image)} alt="" />
                    : <span className="rw-card-gift">{item.kind === 'penalty' ? <IconAlert size={16} /> : <IconGift size={16} />}</span>}
                  {item.progress.pendingCount ? <em>{item.progress.pendingCount} 待审</em> : null}
                </span>
              </button>
            );
          })}
        </aside>

        <section className="rw-detail" aria-label="约定详情">
          <button type="button" className="rw-mobile-back" onClick={() => setSelectedId('')}>
            <IconChevronLeft size={16} />返回列表
          </button>
          {!selectedId ? (
            <div className="rw-detail-empty">
              <span><IconTarget size={26} /></span>
              <b>选择一条约定</b>
              <p>查看进度、打卡和发放记录；也可以在左侧直接记录今天的完成情况。</p>
            </div>
          ) : detailLoading && !selectedContract ? (
            <div className="rw-detail-empty"><p>正在读取详情…</p></div>
          ) : selectedContract ? (
            <>
              <header className="rw-detail-head">
                <div>
                  <span className="rw-detail-kind">{KIND_LABELS[selectedContract.kind]}</span>
                  <h3>{selectedContract.title}</h3>
                  {locked ? null : (
                    <span className="rw-detail-child">
                      <LearnerAvatar learner={contractLearner(selectedContract, learners)} />
                      {selectedContract.learnerName || currentLearner?.name}
                      {selectedContract.learnerGrade ? ` · ${selectedContract.learnerGrade}` : ''}
                    </span>
                  )}
                </div>
                <div className="rw-detail-head-actions">
                  <StatusChip status={selectedContract.status} kind={selectedContract.kind} />
                  <button type="button" className="btn ghost mini" onClick={() => printContract(selectedContract, detail?.checkins || [])}>
                    <IconFile size={13} />打印
                  </button>
                  <button type="button" className="btn ghost mini" onClick={() => setCreate({ kind: selectedContract.kind, mode: 'edit', initial: selectedContract })}>
                    <IconPencil size={13} />编辑
                  </button>
                </div>
              </header>

              <div className={`rw-hero${selectedContract.kind === 'penalty' ? ' penalty' : ''}`}>
                <div className="rw-gift-art">
                  {selectedContract.reward?.image
                    ? <img src={rewardPhotoUrl(selectedContract.reward.image)} alt="" />
                    : selectedContract.kind === 'penalty'
                      ? <IconAlert size={38} />
                      : <IconGift size={38} />}
                </div>
                <div className="rw-hero-copy">
                  {selectedContract.kind === 'reward' ? (
                    <>
                      <span className="rw-eyebrow">约定奖励</span>
                      <b>{selectedContract.reward?.name || '待填写奖励'}</b>
                      <span className="rw-hero-meta">
                        {selectedContract.reward?.priceCents ? money(selectedContract.reward.priceCents) : '价格未填写'}
                        {selectedContract.reward?.priceVisible ? ' · 孩子可见价格' : ' · 孩子只看礼物'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="rw-eyebrow">约定后果</span>
                      <b>{PENALTY_LABELS[selectedContract.penalty?.type] || '需要补上的约定'}</b>
                      <span className="rw-hero-meta">{selectedContract.penalty?.childMessage || '给孩子看的说明'}</span>
                    </>
                  )}
                  <span className="rw-detail-dates">
                    <IconCalendar size={13} />{selectedContract.startDate}{selectedContract.endDate ? ` – ${selectedContract.endDate}` : ' 起'}
                    {selectedContract.kind === 'reward' ? <><i>·</i>每次 +{selectedContract.pointsPerCheckin} 星</> : null}
                  </span>
                </div>
                <div className="rw-progress-block">
                  {selectedContract.kind === 'penalty' && selectedContract.penalty?.type !== 'repair' ? (
                    <div className="rw-penalty-stat"><b>{selectedContract.penalty?.type === 'points' ? `-${selectedContract.penalty?.amount}` : selectedContract.penalty?.durationDays ? `${selectedContract.penalty.durationDays} 天` : '—'}</b><span>{selectedContract.penalty?.type === 'points' ? '已扣星星' : '后果时长'}</span></div>
                  ) : (
                    <ProgressRing value={selectedContract.progress.value} target={selectedContract.targetCount} active={selectedContract.status === 'active' || selectedContract.status === 'achieved'} />
                  )}
                  <span className="rw-progress-caption">
                    {selectedContract.goalMode === 'consecutive' ? `连续 ${selectedContract.progress.streak} 天` : `累计 ${selectedContract.progress.doneCount} 次`}
                    {selectedContract.progress.pendingCount ? ` · ${selectedContract.progress.pendingCount} 条待审核` : ''}
                  </span>
                </div>
              </div>

              <div className="rw-detail-actions">
                {selectedContract.kind === 'penalty' && selectedContract.penalty?.type !== 'repair' ? null : (
                  <button type="button" className="btn pri" onClick={() => setCheckin(selectedContract)}
                    disabled={selectedContract.status !== 'active' || Boolean(selectedContract.progress?.today)}>
                    <IconCheckCircle size={16} />
                    {selectedContract.progress?.today
                      ? (selectedContract.progress.today.status === 'pending' ? '今天待审核' : '今天已记录')
                      : '记录今天'}
                  </button>
                )}
                {selectedContract.kind === 'reward' && selectedContract.status === 'achieved' ? (
                  <button type="button" className="btn pri gold" onClick={() => setFulfill(selectedContract)}>
                    <IconGift size={16} />发放奖励
                  </button>
                ) : null}
                {selectedContract.kind === 'penalty' && selectedContract.status === 'active' ? (
                  <button type="button" className="btn ghost" onClick={() => setConfirm({ type: 'end', id: selectedContract.id, title: '结束这个后果？', message: '结束后孩子端不再显示这条约定。' })}>结束后果</button>
                ) : null}
                <button type="button" className="btn ghost" onClick={async () => {
                  if (selectedContract.templateId) {
                    setConfirm({
                      type: 'untemplate',
                      id: selectedContract.id,
                      templateId: selectedContract.templateId,
                      title: '从模板库移除？',
                      message: '只会移除模板库里的这条模板，当前约定和已有打卡都不会被删除。',
                    });
                    return;
                  }
                  try {
                    await rewardsApi.saveContractTemplate(selectedContract.id);
                    toast('已设为模板');
                    await load();
                    const out = await rewardsApi.contract(selectedContract.id);
                    setDetail(out);
                  } catch (e) { toast(e.message || '模板操作失败'); }
                }}>
                  <IconList size={14} />{selectedContract.templateId ? '从模板库移除' : '设为模板'}
                </button>
                <button type="button" className="btn ghost danger-text" onClick={() => setConfirm({
                  type: 'cancel', id: selectedContract.id,
                  title: selectedContract.kind === 'penalty' ? '撤销这个后果？' : '撤销这个奖励？',
                  message: selectedContract.kind === 'penalty' ? '已扣的星星会自动退回。' : '已产生的打卡和星星会保留，但孩子端不再显示这个奖励。',
                })}>撤销</button>
              </div>

              {selectedContract.description ? <p className="rw-description">{selectedContract.description}</p> : null}
              {selectedContract.kind === 'penalty' && selectedContract.penalty?.reason ? (
                <div className="rw-admin-note"><b>家长记录</b><p>{selectedContract.penalty.reason}</p></div>
              ) : null}

              <div className="rw-sections">
                <section className="rw-panel">
                  <header><b>打卡记录</b><span>{detail?.checkins?.length || 0} 条</span></header>
                  <div className="rw-checkin-list">
                    {(detail?.checkins || []).map((item) => (
                      <div className={`rw-checkin-row${item.status === 'pending' ? ' pending' : ''}${item.revokedAt ? ' revoked' : ''}`} key={item.id}>
                        <span className={`rw-checkin-mark ${item.result}`}><IconCheck size={14} /></span>
                        <div className="rw-checkin-main">
                          <b>{item.date} · {RESULT_LABELS[item.result] || item.result}</b>
                          <small>
                            {item.status === 'pending' ? '待家长确认' : item.status === 'rejected' ? '已退回' : item.revokedAt ? '已撤销' : '已确认'}
                            {item.note ? ` · ${item.note}` : ''}
                          </small>
                          <div className="rw-checkin-photos">
                            {(item.photos || []).map((photo) => <a key={photo} href={rewardPhotoUrl(photo)} target="_blank" rel="noreferrer"><img src={rewardPhotoUrl(photo)} alt="" /></a>)}
                          </div>
                        </div>
                        <div className="rw-checkin-actions">
                          {item.status === 'pending' ? (
                            <>
                              <button type="button" className="btn ghost mini" onClick={async () => { try { await rewardsApi.rejectCheckin(selectedContract.id, item.id); toast('已退回'); load(); const out = await rewardsApi.contract(selectedContract.id); setDetail(out); } catch (e) { toast(e.message); } }}>退回</button>
                              <button type="button" className="btn pri mini" onClick={async () => { try { await rewardsApi.approveCheckin(selectedContract.id, item.id); toast('已确认'); load(); const out = await rewardsApi.contract(selectedContract.id); setDetail(out); } catch (e) { toast(e.message); } }}>确认</button>
                            </>
                          ) : !item.revokedAt ? (
                            <button type="button" className="iconbtn" title="撤销打卡" onClick={() => setConfirm({
                              type: 'revoke', id: selectedContract.id, checkinId: item.id,
                              title: '撤销这次打卡？', message: '进度和星星会回滚，记录会保留为「已撤销」。',
                            })}><IconTrash size={14} /></button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                    {!detail?.checkins?.length ? <p className="rw-muted">还没有打卡记录。</p> : null}
                  </div>
                </section>

                <section className="rw-panel">
                  <header><b>发放与流水</b><span>星星余额 {summary.balance ?? 0}</span></header>
                  {detail?.fulfillment ? (
                    <div className="rw-fulfillment">
                      <div className="rw-fulfillment-head"><IconGift size={18} /><b>已发放</b><span>{fmtDate(detail.fulfillment.fulfilledAt, true)}</span></div>
                      {detail.fulfillment.note ? <p>{detail.fulfillment.note}</p> : null}
                      <div className="rw-checkin-photos">
                        {(detail.fulfillment.photos || []).map((photo) => <a key={photo} href={rewardPhotoUrl(photo)} target="_blank" rel="noreferrer"><img src={rewardPhotoUrl(photo)} alt="" /></a>)}
                      </div>
                    </div>
                  ) : null}
                  <div className="rw-mini-ledger">
                    {(detail?.ledger || []).slice(0, 8).map((item) => (
                      <div className="rw-ledger-row" key={item.id}>
                        <span className={`rw-ledger-dot${Number(item.delta) < 0 ? ' minus' : ''}`}>{Number(item.delta) > 0 ? '+' : '−'}</span>
                        <div><b>{item.reason}</b><small>{fmtDate(item.created_at, true)}</small></div>
                        <strong className={Number(item.delta) < 0 ? 'minus' : ''}>{Number(item.delta) > 0 ? `+${item.delta}` : item.delta}</strong>
                      </div>
                    ))}
                    {!detail?.ledger?.length ? <p className="rw-muted">还没有星星流水。</p> : null}
                  </div>
                  <button type="button" className="btn ghost mini" onClick={() => setLedgerOpen(true)}><IconStar size={13} />查看全部流水</button>
                </section>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {create ? (
        <CreateForm
          key={`${create.mode}-${create.kind}-${create.initial?.id || 'new'}`}
          learners={learners}
          defaultLearnerId={learnerId}
          defaultKind={create.kind}
          initial={create.initial || null}
          mode={create.mode}
          locked={locked}
          onClose={() => setCreate(null)}
          onSaved={async (id) => {
            await load();
            if (id) {
              setSelectedId(id);
              try {
                const out = await rewardsApi.contract(id);
                setDetail(out);
              } catch { /* 详情刷新失败时保留列表 */ }
            }
          }}
          toast={toast}
        />
      ) : null}
      {checkin ? (
        <CheckinForm
          contract={checkin}
          onClose={() => setCheckin(null)}
          onSaved={async () => { await load(); if (selectedId) { const out = await rewardsApi.contract(selectedId); setDetail(out); } }}
          toast={toast}
        />
      ) : null}
      {fulfill ? (
        <FulfillForm
          contract={fulfill}
          onClose={() => setFulfill(null)}
          onSaved={async () => { await load(); if (selectedId) { const out = await rewardsApi.contract(selectedId); setDetail(out); } }}
          toast={toast}
        />
      ) : null}
      {ledgerOpen && currentLearner ? <LedgerModal learner={currentLearner} onClose={() => setLedgerOpen(false)} /> : null}
      {storeOpen && currentLearner ? <StoreModal learner={currentLearner} onClose={() => setStoreOpen(false)} toast={toast} /> : null}
      {libraryOpen && currentLearner ? (
        <TemplateLibrary stage={stageOfGrade(currentLearner.grade)} onClose={() => setLibraryOpen(false)} toast={toast} />
      ) : null}
      {confirm ? (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          confirmText={confirm.type === 'untemplate' ? '移除' : '确认'}
          danger={confirm.type === 'cancel' || confirm.type === 'untemplate'}
          onConfirm={actConfirm}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}
