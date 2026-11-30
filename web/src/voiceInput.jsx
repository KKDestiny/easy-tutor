import React, { useEffect, useRef, useState } from 'react';
import { IconMic } from './icons.jsx';

/**
 * 浏览器原生语音识别（Web Speech API）。Chrome / Edge / Safari 支持中文识别；
 * 不支持时按钮保留为禁用态，避免用户以为已经打开麦克风。
 */
export function useSpeechInput() {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const recognitionRef = useRef(null);
  const onTextRef = useRef(null);

  useEffect(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return undefined;
    setSupported(true);
    const rec = new Recognition();
    rec.lang = 'zh-CN';
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const text = Array.from(event.results || [])
        .map((result) => result[0]?.transcript || '')
        .join('')
        .trim();
      if (text) onTextRef.current?.(text);
    };
    rec.onerror = (event) => {
      const code = event?.error || '';
      const message = code === 'not-allowed'
        ? '没有麦克风权限，请在浏览器设置中允许麦克风'
        : code === 'no-speech'
          ? '没有听到声音，请再说一次'
          : code === 'audio-capture'
            ? '找不到麦克风，请检查设备'
            : '语音输入失败，请稍后再试';
      setError(message);
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    return () => {
      try { rec.abort(); } catch { /* ignore */ }
      recognitionRef.current = null;
    };
  }, []);

  function start(onText) {
    const rec = recognitionRef.current;
    if (!rec || listening) return;
    onTextRef.current = onText;
    setError('');
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
      setError('麦克风正在被其他程序使用，请稍后再试');
    }
  }

  function stop() {
    try { recognitionRef.current?.stop(); } catch { /* ignore */ }
    setListening(false);
  }

  return { supported, listening, start, stop, error };
}

export function VoiceButton({ onText, onError, disabled = false, className = '' }) {
  const speech = useSpeechInput();
  useEffect(() => {
    if (speech.error) onError?.(speech.error);
  }, [speech.error, onError]);
  const title = !speech.supported
    ? '当前浏览器不支持语音输入'
    : speech.listening
      ? '正在听，再点一次停止'
      : '语音输入';
  return (
    <button type="button"
      className={`voice-btn${speech.listening ? ' listening' : ''}${className ? ` ${className}` : ''}`}
      disabled={disabled || !speech.supported}
      aria-label={title}
      title={title}
      onClick={() => {
        if (speech.listening) speech.stop();
        else speech.start(onText);
      }}>
      <IconMic size={17} />
    </button>
  );
}
