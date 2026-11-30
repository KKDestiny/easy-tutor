import React, { useRef, useState } from 'react';
import ReactCrop from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import { Modal, useToast } from '../components.jsx';
import { IconImage, IconUpload } from '../icons.jsx';

/** 头像输出最长边；再按质量递减压到目标体积以内。 */
const MAX_OUTPUT_PX = 320;
const MAX_SIZE_KB = 60;

function base64SizeKB(base64) {
  const raw = String(base64).split(',')[1] || '';
  try { return window.atob(raw).length / 1024; } catch { return 0; }
}

/**
 * 头像选择与 1:1 裁剪。
 * 裁剪框默认铺满图片中央最大正方形，可拖动、可缩放；确认后按显示尺寸与原始分辨率换算裁剪，
 * 输出先缩到最长边 320px，再按质量递减压到 60KB 以内，避免把原图塞进数据库。
 */
export default function AvatarCrop({ onClose, onCropped }) {
  const toast = useToast();
  const [src, setSrc] = useState('');
  const [crop, setCrop] = useState({ unit: 'px', x: 0, y: 0, width: 0, height: 0 });
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const imgRef = useRef(null);

  function pickFile(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/.test(file.type)) {
      toast('请选择 PNG、JPG、WebP 或 GIF 图片');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('图片不能超过 8 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setSrc(String(reader.result || ''));
    reader.readAsDataURL(file);
  }

  function onImageLoad(e) {
    const img = e.currentTarget;
    const { width, height } = img.getBoundingClientRect();
    if (!width || !height) return;
    const side = Math.min(width, height);
    setCrop({
      unit: 'px',
      x: (width - side) / 2,
      y: (height - side) / 2,
      width: side,
      height: side,
    });
  }

  async function confirm() {
    const image = imgRef.current;
    if (!image || !crop.width || !crop.height) { toast('请先选择图片并调整裁剪框'); return; }
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scaleX = image.naturalWidth / rect.width;
    const scaleY = image.naturalHeight / rect.height;
    const sourceW = crop.width * scaleX;
    const sourceH = crop.height * scaleY;
    const shrink = Math.min(1, MAX_OUTPUT_PX / Math.max(sourceW, sourceH));

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sourceW * shrink));
    canvas.height = Math.max(1, Math.round(sourceH * shrink));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(
      image,
      crop.x * scaleX, crop.y * scaleY, sourceW, sourceH,
      0, 0, canvas.width, canvas.height,
    );

    // 优先 WebP；浏览器不支持时回退 JPEG，再按质量递减压到目标体积。
    const type = canvas.toDataURL('image/webp').startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
    let quality = 0.9;
    let dataUrl = canvas.toDataURL(type, quality);
    while (base64SizeKB(dataUrl) > MAX_SIZE_KB && quality > 0.1) {
      quality = Math.round((quality - 0.1) * 10) / 10;
      dataUrl = canvas.toDataURL(type, quality);
    }
    setBusy(true);
    try {
      onCropped(dataUrl);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="设置头像"
      onClose={onClose}
      wide
      footer={(
        <div className="modal-actions">
          <button type="button" className="btn ghost mini" onClick={onClose} disabled={busy}>取消</button>
          <button type="button" className="btn ghost mini" onClick={() => inputRef.current?.click()} disabled={busy}>
            <IconImage size={14} />{src ? '重新选择' : '选择图片'}
          </button>
          <button type="button" className="btn pri mini" onClick={confirm} disabled={busy || !src}>
            {busy ? '保存中…' : '确认并保存'}
          </button>
        </div>
      )}
    >
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
        onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />

      {src ? (
        <div className="avatar-crop-stage">
          <ReactCrop crop={crop} onChange={setCrop} aspect={1} keepSelection>
            <img ref={imgRef} src={src} onLoad={onImageLoad} alt="待裁剪的头像" />
          </ReactCrop>
          <p className="hint">拖动裁剪框选择要显示的区域，可拖四角缩放。输出为正方形，自动压缩到 {MAX_SIZE_KB}KB 以内。</p>
        </div>
      ) : (
        <button type="button" className="avatar-crop-empty" onClick={() => inputRef.current?.click()}>
          <span className="avatar-crop-empty-icon"><IconUpload size={22} /></span>
          <b>选择一张图片</b>
          <span className="muted">支持 PNG、JPG、WebP、GIF，最大 8 MB</span>
        </button>
      )}
    </Modal>
  );
}
