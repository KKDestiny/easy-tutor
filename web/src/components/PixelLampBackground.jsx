import React, { useEffect, useRef } from 'react';
import './pixel-lamp-bg.css';

/**
 * 登录/配对页的全屏灯场背景。
 * 像素点阵 + 一盏跟着鼠标走的灯：灯下的点变亮、变暖；点击扩散一圈波纹；
 * 鼠标静止时灯会自己缓慢游走。prefers-reduced-motion 下只画一张静态图。
 */
const PALETTES = {
  dark: { bg: '#071615', ink: '244,234,214', glow: '237,178,76', halo: .13, haloMid: .05, vignette: '3,10,9', vignetteAlpha: .46 },
  light: { bg: '#f3f5f7', ink: '24,34,45', glow: '169,111,18', halo: .1, haloMid: .04, vignette: '24,34,45', vignetteAlpha: .06 },
};
const CELL = 24;
const DOT = 1.7;

export default function PixelLampBackground({ theme = 'dark' }) {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return undefined;
    const palette = PALETTES[theme] || PALETTES.dark;
    const { bg, ink, glow } = palette;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let raf = 0;
    let last = 0;
    let running = true;
    const lamp = { x: 0, y: 0 };
    const target = { x: 0, y: 0 };
    const pointer = { active: false, movedAt: 0 };
    const ripples = [];

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!lamp.x) {
        lamp.x = width / 2;
        lamp.y = height / 2;
        target.x = lamp.x;
        target.y = lamp.y;
      }
      if (reduce) draw(0);
    }

    function draw(time) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const radius = Math.min(400, Math.max(240, Math.min(width, height) * 0.58));
      const halo = ctx.createRadialGradient(lamp.x, lamp.y, 0, lamp.x, lamp.y, radius);
      halo.addColorStop(0, `rgba(${glow},${palette.halo})`);
      halo.addColorStop(0.52, `rgba(${glow},${palette.haloMid})`);
      halo.addColorStop(1, `rgba(${glow},0)`);
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);

      const lightR = Math.min(260, Math.max(160, Math.min(width, height) * 0.38));
      const now = time * 0.001;
      const cols = Math.ceil(width / CELL) + 1;
      const rows = Math.ceil(height / CELL) + 1;
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          const x = col * CELL + CELL / 2;
          const y = row * CELL + CELL / 2;
          const dx = x - lamp.x;
          const dy = y - lamp.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const near = Math.max(0, 1 - dist / lightR);
          const light = near * near;
          const wave = 0.5 + 0.5 * Math.sin(now * 0.55 + x * 0.034 + y * 0.048);
          let ring = 0;
          for (let i = 0; i < ripples.length; i += 1) {
            const r = ripples[i];
            const gap = Math.abs(Math.hypot(x - r.x, y - r.y) - r.r);
            if (gap < 20) ring = Math.max(ring, r.life * (1 - gap / 20));
          }
          const alpha = 0.12 + wave * 0.06 + light * 0.5 + ring * 0.85;
          if (alpha < 0.02) continue;
          const size = DOT + light * 1.5 + ring * 2.4;
          const lit = light > 0.15 || ring > 0.18;
          ctx.fillStyle = `rgba(${lit ? glow : ink},${Math.min(0.92, alpha)})`;
          ctx.fillRect(x - size / 2, y - size / 2, size, size);
        }
      }

      const vignette = ctx.createRadialGradient(
        width / 2, height / 2, Math.min(width, height) * 0.22,
        width / 2, height / 2, Math.max(width, height) * 0.74,
      );
      vignette.addColorStop(0, `rgba(${palette.vignette},0)`);
      vignette.addColorStop(1, `rgba(${palette.vignette},${palette.vignetteAlpha})`);
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    }

    function frame(t) {
      if (!running) return;
      const dt = Math.min(48, last ? t - last : 16);
      last = t;
      const idle = !pointer.active || (t - pointer.movedAt > 3200);
      if (idle) {
        target.x = width / 2 + Math.cos(t * 0.00013) * Math.min(width * 0.3, 430);
        target.y = height / 2 + Math.sin(t * 0.00019) * Math.min(height * 0.2, 190);
      }
      const ease = 1 - Math.pow(1 - 0.075, dt / 16.67);
      lamp.x += (target.x - lamp.x) * ease;
      lamp.y += (target.y - lamp.y) * ease;
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const r = ripples[i];
        r.r += dt * 0.3;
        r.life -= dt * 0.0007;
        if (r.life <= 0) ripples.splice(i, 1);
      }
      draw(t);
      raf = requestAnimationFrame(frame);
    }

    function onMove(e) {
      pointer.active = true;
      pointer.movedAt = performance.now();
      target.x = e.clientX;
      target.y = e.clientY;
    }
    function onDown(e) {
      ripples.push({ x: e.clientX, y: e.clientY, r: 0, life: 1 });
      if (ripples.length > 6) ripples.shift();
    }
    function onLeave() {
      pointer.active = false;
    }
    function onVisibility() {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!reduce) {
        running = true;
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    }

    resize();
    if (reduce) {
      draw(0);
    } else {
      window.addEventListener('resize', resize);
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerdown', onDown, { passive: true });
      window.addEventListener('pointerout', (e) => { if (!e.relatedTarget) onLeave(); });
      window.addEventListener('blur', onLeave);
      document.addEventListener('visibilitychange', onVisibility);
      raf = requestAnimationFrame(frame);
    }

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('blur', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [theme]);

  return <canvas ref={ref} className={`pixel-lamp-bg${theme === 'light' ? ' pixel-lamp-bg--light' : ''}`} aria-hidden="true" />;
}
