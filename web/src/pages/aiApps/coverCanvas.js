/**
 * 把「封面设计 JSON」画成 1200×630 的 PNG（浏览器 canvas）。
 *
 * 为什么不调图像生成 API：当前只配了文本模型，而且封面是排版活（标题/副标/配色），
 * canvas 画出来的风格可控、可复现、零额外成本。
 */
const W = 1200;
const H = 630;

/** 按宽度折行（中文按字符、英文按空格，简单可靠） */
function wrapText(ctx, text, maxWidth) {
  const out = [];
  let line = "";
  for (const ch of String(text || "")) {
    const next = line + ch;
    if (ctx.measureText(next).width > maxWidth && line) {
      out.push(line);
      line = ch;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out.slice(0, 3);
}

/** 背景纹理：提示词要的「网格 / 圆点 / 波浪 / 放射光」在这里落到画布上 */
function paintPattern(ctx, w, h, design) {
  const pattern = design.pattern || "none";
  if (pattern === "none") return;
  const accent = design.accent || "#6d85ff";
  ctx.save();
  if (pattern === "grid") {
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  } else if (pattern === "dots") {
    ctx.fillStyle = "rgba(255,255,255,0.09)";
    for (let y = 0; y <= h; y += 36) {
      for (let x = 0; x <= w; x += 36) {
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (pattern === "wave") {
    ctx.strokeStyle = `${accent}40`;
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i += 1) {
      const baseY = h * 0.72 + i * 34;
      ctx.beginPath();
      ctx.moveTo(-40, baseY);
      ctx.bezierCurveTo(w * 0.25, baseY - 70, w * 0.6, baseY + 70, w + 40, baseY - 30);
      ctx.stroke();
    }
  } else if (pattern === "rays") {
    const cx = w * 0.92;
    const cy = -h * 0.1;
    ctx.fillStyle = `${accent}1f`;
    for (let i = 0; i < 8; i += 1) {
      const a0 = Math.PI * (0.55 + i * 0.06);
      const a1 = a0 + Math.PI * 0.035;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a0) * w * 1.6, cy + Math.sin(a0) * w * 1.6);
      ctx.lineTo(cx + Math.cos(a1) * w * 1.6, cy + Math.sin(a1) * w * 1.6);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 点缀 emoji：位置由调用方给（避免压住主图形） */
function paintDecor(ctx, list, spots, size = 64) {
  (list || []).slice(0, spots.length).forEach((emoji, i) => {
    if (!emoji) return;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(emoji, spots[i].x, spots[i].y);
    ctx.restore();
  });
}

export function drawCover(canvas, design) {
  // 1200×630（分享卡标准尺寸）：2 倍图会到 2400×1260、PNG 逼近 2MB 上限，
  // 被服务端配额直接拒掉（2026-10-29 实测），这里用 1 倍图，清晰度对缩略图足够
  const dpr = 1;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = "100%";
  canvas.style.height = "auto";
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  // 背景：主色渐变 + 一点柔光，避免纯色板
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, design.bgFrom || "#141821");
  bg.addColorStop(1, design.bgTo || "#2b3446");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.78, H * 0.2, 0, W * 0.78, H * 0.2, W * 0.6);
  glow.addColorStop(0, `${design.accent || "#6d85ff"}33`);
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  paintPattern(ctx, W, H, design);

  const pad = 84;
  const layout = design.layout === "center" || design.layout === "right" ? design.layout : "left";
  const textX = layout === "left" ? pad : layout === "right" ? W - pad : W / 2;
  const textWidth = layout === "center" ? W - pad * 2 - 120 : W - pad * 2 - 220;
  ctx.textAlign = layout;

  // 强调条
  ctx.fillStyle = design.accent || "#6d85ff";
  ctx.fillRect(pad, pad + 6, 56, 6);

  // 标题（最多 3 行，字号按行数收敛）
  const titleColor = design.titleColor || "#f5f7fb";
  let size = 72;
  ctx.font = `600 ${size}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`;
  let lines = wrapText(ctx, design.title, textWidth);
  if (lines.length > 2) {
    size = 58;
    ctx.font = `600 ${size}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`;
    lines = wrapText(ctx, design.title, textWidth);
  }
  ctx.fillStyle = titleColor;
  ctx.textBaseline = "top";
  let y = pad + 58;
  for (const line of lines) {
    ctx.fillText(line, textX, y);
    y += size * 1.24;
  }

  // 副标题
  if (design.subtitle) {
    ctx.font = '400 26px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillStyle = `${titleColor}b0`;
    const subLines = wrapText(ctx, design.subtitle, textWidth);
    let sy = y + 10;
    for (const line of subLines) {
      ctx.fillText(line, textX, sy);
      sy += 38;
    }
  }

  /* 图形元素（emoji）：默认右下；文案居中时挪到右上，靠右时挪到左下，别和文字抢地盘 */
  if (design.glyph) {
    const glyphSize = layout === "center" ? 150 : 200;
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.font = `${glyphSize}px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif`;
    if (layout === "right") {
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(design.glyph, pad, H - pad);
    } else if (layout === "center") {
      ctx.textAlign = "right";
      ctx.textBaseline = "top";
      ctx.fillText(design.glyph, W - pad, pad);
    } else {
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(design.glyph, W - pad, H - pad);
    }
    ctx.restore();
  }

  // 点缀：避开主图形所在的角（left→右下、center→右上、right→左下）
  const spotMap = {
    left: [
      { x: W - pad - 40, y: pad + 30 },
      { x: pad + 40, y: H - pad - 40 },
      { x: W * 0.52, y: H - pad - 40 },
    ],
    center: [
      { x: pad + 40, y: H - pad - 40 },
      { x: W - pad - 40, y: H - pad - 40 },
      { x: pad + 40, y: H * 0.62 },
    ],
    right: [
      { x: W - pad - 40, y: pad + 30 },
      { x: pad + 40, y: pad + 30 },
      { x: W - pad - 40, y: H - pad - 40 },
    ],
  };
  paintDecor(ctx, design.decor, spotMap[layout], 58);
}

/** canvas → PNG File（走既有封面上传接口） */
export function canvasToFile(canvas, filename = "cover.png") {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) return reject(new Error("导出图片失败"));
        resolve(new File([blob], filename, { type: "image/png" }));
      },
      "image/png",
      0.95
    );
  });
}

/* ============ 1:1 Logo ============ */

const LOGO = 512;

/** 把「Logo 设计 JSON」画成 512×512 PNG：渐变底 + 居中图形（emoji 或首字） */
export function drawLogo(canvas, design, appName) {
  canvas.width = LOGO;
  canvas.height = LOGO;
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  const ctx = canvas.getContext("2d");

  const bg = ctx.createLinearGradient(0, 0, LOGO, LOGO);
  bg.addColorStop(0, design.bgFrom || "#141821");
  bg.addColorStop(1, design.bgTo || "#2b3446");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, LOGO, LOGO);

  const glow = ctx.createRadialGradient(LOGO * 0.3, LOGO * 0.24, 0, LOGO * 0.3, LOGO * 0.24, LOGO * 0.9);
  glow.addColorStop(0, `${design.accent || "#6d85ff"}44`);
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, LOGO, LOGO);

  paintPattern(ctx, LOGO, LOGO, design);

  const glyph = String(design.glyph || "").trim();
  const initials = String(design.initials || "").trim() || String(appName || "").trim().slice(0, 1);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (glyph) {
    ctx.font = '220px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(glyph, LOGO / 2, LOGO / 2 + 10);
  } else {
    ctx.fillStyle = design.titleColor || "#f5f7fb";
    ctx.font = '700 240px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
    ctx.fillText(initials, LOGO / 2, LOGO / 2 + 8);
  }
}

/* ============ 分享背景（1080×1440） ============ */

const SHARE_W = 1080;
const SHARE_H = 1440;

/** 二维码海报背景：渐变 + 两团柔光 + 右上角大号 emoji 水印，不放文字 */
export function drawShareBg(canvas, design) {
  canvas.width = SHARE_W;
  canvas.height = SHARE_H;
  canvas.style.width = "100%";
  canvas.style.height = "auto";
  const ctx = canvas.getContext("2d");

  const bg = ctx.createLinearGradient(0, 0, SHARE_W, SHARE_H);
  bg.addColorStop(0, design.bgFrom || "#141821");
  bg.addColorStop(1, design.bgTo || "#2b3446");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);

  const accent = design.accent || "#6d85ff";
  const glowA = ctx.createRadialGradient(SHARE_W * 0.2, SHARE_H * 0.18, 0, SHARE_W * 0.2, SHARE_H * 0.18, SHARE_W * 0.8);
  glowA.addColorStop(0, `${accent}55`);
  glowA.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);

  const glowB = ctx.createRadialGradient(SHARE_W * 0.85, SHARE_H * 0.55, 0, SHARE_W * 0.85, SHARE_H * 0.55, SHARE_W * 0.7);
  glowB.addColorStop(0, `${accent}22`);
  glowB.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);

  paintPattern(ctx, SHARE_W, SHARE_H, design);
  paintDecor(
    ctx,
    design.decor,
    [
      { x: 110, y: 130 },
      { x: SHARE_W - 110, y: 210 },
      { x: 140, y: 340 },
    ],
    58
  );

  const glyph = String(design.glyph || "").trim();
  if (glyph) {
    ctx.save();
    ctx.globalAlpha = 0.16;
    ctx.font = '420px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", system-ui, sans-serif';
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(glyph, SHARE_W - 40, 60);
    ctx.restore();
  }

  // 底部略压暗，给文字与二维码一个更稳的底（海报里还会再叠一层渐变）
  const bottom = ctx.createLinearGradient(0, SHARE_H * 0.55, 0, SHARE_H);
  bottom.addColorStop(0, "rgba(0,0,0,0)");
  bottom.addColorStop(1, "rgba(0,0,0,0.28)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, SHARE_H * 0.55, SHARE_W, SHARE_H * 0.45);
}
