import React, { useEffect, useState } from 'react';
import { auth } from './api.js';
import { IconRefresh, IconStop, IconVolume } from './icons.jsx';

/**
 * 孩子端朗读：优先调用服务端 TTS（模型生成朗读稿 + Edge 神经网络语音），
 * 服务不可用时回退到浏览器 Web Speech API。
 */

const listeners = new Set();
let state = { id: '', loading: false };
let runToken = 0;
let controller = null;
let audioEl = null;
let audioUrl = '';
let audioDone = null;
let voices = [];

function emit() {
  for (const listener of listeners) listener({ ...state });
}

function setState(id, loading = false) {
  state = { id, loading };
  emit();
}

function loadVoices() {
  try {
    voices = window.speechSynthesis?.getVoices() || [];
  } catch {
    voices = [];
  }
}

function pickChineseVoice() {
  if (!voices.length) loadVoices();
  return voices.find((voice) => /^zh[-_]?(CN|Hans)/i.test(voice.lang))
    || voices.find((voice) => /^zh/i.test(voice.lang))
    || null;
}

function browserSpeech() {
  return typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof window.SpeechSynthesisUtterance === 'function';
}

function splitText(text, max = 150) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const sentences = clean.match(/[^。！？；!?;]+[。！？；!?;]?/g) || [clean];
  const chunks = [];
  let buffer = '';
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if ((buffer + sentence).length > max) {
      if (buffer) chunks.push(buffer);
      if (sentence.length > max) {
        for (let i = 0; i < sentence.length; i += max) chunks.push(sentence.slice(i, i + max));
        buffer = '';
      } else {
        buffer = sentence;
      }
    } else {
      buffer += sentence;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks;
}

export function stopReading() {
  runToken += 1;
  if (controller) {
    try { controller.abort(); } catch { /* ignore */ }
    controller = null;
  }
  if (audioDone) {
    const done = audioDone;
    audioDone = null;
    done();
  }
  if (audioEl) {
    try { audioEl.pause(); } catch { /* ignore */ }
    audioEl.src = '';
    audioEl = null;
  }
  if (audioUrl) {
    try { URL.revokeObjectURL(audioUrl); } catch { /* ignore */ }
    audioUrl = '';
  }
  if (browserSpeech()) {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  }
  setState('');
}

function playAudio(url, token) {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    audioEl = audio;
    audioDone = resolve;
    audio.onended = () => {
      audioDone = null;
      if (audioEl === audio) audioEl = null;
      resolve();
    };
    audio.onerror = () => {
      audioDone = null;
      if (audioEl === audio) audioEl = null;
      reject(new Error('音频播放失败'));
    };
    audio.play().catch((error) => {
      audioDone = null;
      if (audioEl === audio) audioEl = null;
      reject(error);
    });
    if (token !== runToken) resolve();
  });
}

async function serveWithServer(id, text, options, token) {
  const textbook = options.mode === 'textbook';
  const scope = options.scope === 'lesson' ? 'lesson' : 'page';
  const chunks = textbook ? [text] : splitText(text, 1200);
  const ac = new AbortController();
  controller = ac;
  for (const chunk of chunks) {
    if (token !== runToken) return;
    const body = {
      mode: options.mode || 'plain',
      scope,
      lessonId: options.lessonId || '',
      page: options.page || '',
      grade: options.grade || '',
      subject: options.subject || '',
    };
    // 整课讲解由服务端按 lessonId 读取完整课时内容，一次生成一份连贯讲稿。
    if (!(textbook && scope === 'lesson' && body.lessonId)) body.text = chunk;
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    if (!response.ok) throw new Error(`服务器朗读失败 (${response.status})`);
    const blob = await response.blob();
    if (token !== runToken) return;
    if (state.loading) setState(id, false);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = URL.createObjectURL(blob);
    await playAudio(audioUrl, token);
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      audioUrl = '';
    }
    if (token !== runToken) return;
  }
  if (token === runToken) {
    controller = null;
    setState('');
  }
}

function fallbackBrowser(id, text, token) {
  if (token !== runToken) return;
  if (!browserSpeech()) {
    setState('');
    return;
  }
  const chunks = splitText(text, 150);
  if (!chunks.length) {
    setState('');
    return;
  }
  setState(id, false);
  const voice = pickChineseVoice();
  chunks.forEach((chunk, index) => {
    if (token !== runToken) return;
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.lang = 'zh-CN';
    utterance.rate = 0.88;
    utterance.pitch = 1.02;
    if (voice) utterance.voice = voice;
    if (index === chunks.length - 1) {
      utterance.onend = () => {
        if (token === runToken && state.id === id) setState('');
      };
    }
    utterance.onerror = () => {
      if (token === runToken && state.id === id) setState('');
    };
    window.speechSynthesis.speak(utterance);
  });
}

/** 点击同一个朗读按钮再点一次会停止；切换内容会先停下上一段。 */
export function readAloud(id, text, options = {}) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (state.id === id) {
    stopReading();
    return;
  }
  stopReading();
  const token = runToken;
  setState(id, true);
  serveWithServer(id, clean, options, token).catch((error) => {
    if (token !== runToken || error?.name === 'AbortError') return;
    console.warn('[tts] 服务器朗读失败，回退浏览器语音:', error?.message || error);
    fallbackBrowser(id, clean, token);
  });
}

/** 作业辅导等回答是 HTML，朗读前转成纯文本。 */
export function htmlToText(html) {
  const raw = String(html || '');
  if (!raw) return '';
  if (typeof document === 'undefined') return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const holder = document.createElement('div');
  holder.innerHTML = raw;
  return (holder.textContent || holder.innerText || '').replace(/\s+/g, ' ').trim();
}

if (browserSpeech() && typeof window.speechSynthesis.addEventListener === 'function') {
  window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
}

export function useReadAloud() {
  const [snapshot, setSnapshot] = useState({ ...state });
  useEffect(() => {
    const listener = (next) => setSnapshot(next);
    listeners.add(listener);
    listener({ ...state });
    return () => { listeners.delete(listener); };
  }, []);
  return {
    supported: true,
    speakingId: snapshot.id,
    loading: snapshot.loading,
    read: readAloud,
    stop: stopReading,
  };
}

export function ReadAloudButton({
  id, text, label = '朗读', className = '', iconOnly = false, disabled = false, title = '',
  ttsMode = 'plain', ttsScope = 'page', lessonId = '', page = '', grade = '', subject = '',
}) {
  const { speakingId, loading, read, stop } = useReadAloud();
  const speaking = Boolean(id) && speakingId === id;
  const preparing = speaking && loading;
  const hint = preparing
    ? '正在准备朗读…'
    : (speaking ? '停止朗读' : (title || `朗读${label ? ` · ${label}` : ''}`));
  return (
    <button
      type="button"
      className={`read-aloud-btn${speaking && !preparing ? ' on' : ''}${preparing ? ' loading' : ''}${iconOnly ? ' icon-only' : ''}${className ? ` ${className}` : ''}`}
      disabled={disabled || !String(text || '').trim()}
      aria-label={hint}
      title={hint}
      onClick={() => {
        if (speaking) stop();
        else read(id, text, {
          mode: ttsMode, scope: ttsScope, lessonId, page, grade, subject,
        });
      }}
    >
      {preparing ? <IconRefresh size={iconOnly ? 15 : 14} className="read-aloud-spin" />
        : (speaking ? <IconStop size={iconOnly ? 15 : 14} /> : <IconVolume size={iconOnly ? 15 : 14} />)}
      {iconOnly ? null : <span>{preparing ? '准备中…' : (speaking ? '停止' : label)}</span>}
    </button>
  );
}
