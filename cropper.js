// ตัวจัดกรอบรูปอเนกประสงค์ (รองรับทั้งกรอบสี่เหลี่ยม 1:1 และกรอบวงกลม + เมาส์/นิ้วลาก + ซูม)
const STAGE_SIZE = 280;

const cropState = {
  img: null,
  objectUrl: '',
  shape: 'square',
  outputSize: 600,
  quality: 0.84,
  fitScale: 1,
  fillScale: 1,
  minScale: 0.5,
  maxScale: 3,
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  dragging: false,
  startX: 0,
  startY: 0,
  startOffX: 0,
  startOffY: 0,
  eventsBound: false,
  resolver: null
};

function clampOffsets() {
  if (!cropState.img) return;
  const drawW = cropState.img.naturalWidth * cropState.scale;
  const drawH = cropState.img.naturalHeight * cropState.scale;
  const maxX = Math.max(0, (drawW + STAGE_SIZE) / 2 - 24);
  const maxY = Math.max(0, (drawH + STAGE_SIZE) / 2 - 24);
  cropState.offsetX = Math.max(-maxX, Math.min(maxX, cropState.offsetX));
  cropState.offsetY = Math.max(-maxY, Math.min(maxY, cropState.offsetY));
}

function syncZoomSlider() {
  const slider = document.getElementById('cropper-zoom-slider');
  const pctEl = document.getElementById('cropper-zoom-pct');
  if (!slider) return;
  const ratio = (cropState.scale - cropState.minScale) / Math.max(0.0001, cropState.maxScale - cropState.minScale);
  slider.value = String(Math.round(Math.max(0, Math.min(1, ratio)) * 100));
  if (pctEl) {
    const base = cropState.fitScale || 1;
    pctEl.textContent = `${Math.round((cropState.scale / base) * 100)}%`;
  }
}

function drawPreview() {
  const canvas = document.getElementById('cropper-canvas');
  if (!canvas || !cropState.img) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetPx = Math.round(STAGE_SIZE * dpr);
  if (canvas.width !== targetPx || canvas.height !== targetPx) {
    canvas.width = targetPx;
    canvas.height = targetPx;
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetPx, targetPx);

  const drawW = cropState.img.naturalWidth * cropState.scale;
  const drawH = cropState.img.naturalHeight * cropState.scale;
  const x = (STAGE_SIZE - drawW) / 2 + cropState.offsetX;
  const y = (STAGE_SIZE - drawH) / 2 + cropState.offsetY;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cropState.img, x * dpr, y * dpr, drawW * dpr, drawH * dpr);
  ctx.restore();
}

function bindStageEvents() {
  if (cropState.eventsBound) return;
  const stage = document.getElementById('cropper-stage');
  if (!stage) return;
  cropState.eventsBound = true;

  stage.addEventListener('pointerdown', (e) => {
    if (!cropState.img) return;
    cropState.dragging = true;
    cropState.startX = e.clientX;
    cropState.startY = e.clientY;
    cropState.startOffX = cropState.offsetX;
    cropState.startOffY = cropState.offsetY;
    try { stage.setPointerCapture(e.pointerId); } catch {}
  });

  stage.addEventListener('pointermove', (e) => {
    if (!cropState.dragging) return;
    cropState.offsetX = cropState.startOffX + (e.clientX - cropState.startX);
    cropState.offsetY = cropState.startOffY + (e.clientY - cropState.startY);
    clampOffsets();
    drawPreview();
  });

  const endDrag = (e) => {
    if (!cropState.dragging) return;
    cropState.dragging = false;
    try { stage.releasePointerCapture(e.pointerId); } catch {}
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  stage.addEventListener('wheel', (e) => {
    if (!cropState.img) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.07 : 0.93;
    cropState.scale = Math.max(cropState.minScale, Math.min(cropState.maxScale, cropState.scale * factor));
    clampOffsets();
    syncZoomSlider();
    drawPreview();
  }, { passive: false });
}

function cleanupCropper() {
  if (cropState.objectUrl) {
    URL.revokeObjectURL(cropState.objectUrl);
    cropState.objectUrl = '';
  }
  cropState.img = null;
  cropState.dragging = false;
  document.getElementById('image-cropper-modal')?.classList.add('hidden');
}

export function openImageCropper({
  file,
  shape = 'square',
  outputSize = 600,
  quality = 0.84,
  title = '✂️ จัดกรอบรูปภาพ',
  subtitle = 'ลากรูปเพื่อจัดตำแหน่ง และเลื่อนแถบด้านล่างเพื่อซูมเข้า-ออก'
}) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);

    if (cropState.resolver) {
      cropState.resolver(null);
      cropState.resolver = null;
    }
    cleanupCropper();

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      bindStageEvents();

      const fitScale = STAGE_SIZE / Math.max(img.naturalWidth, img.naturalHeight);
      const fillScale = STAGE_SIZE / Math.min(img.naturalWidth, img.naturalHeight);

      cropState.img = img;
      cropState.objectUrl = objectUrl;
      cropState.shape = shape;
      cropState.outputSize = outputSize;
      cropState.quality = quality;
      cropState.fitScale = fitScale;
      cropState.fillScale = fillScale;
      cropState.minScale = fitScale * 0.7;
      cropState.maxScale = Math.max(fillScale * 3.5, fitScale * 4);
      // โปรไฟล์เริ่มแบบเต็มวงกลม / สินค้าและรีเควสต์เริ่มแบบเห็นเต็มซองไม่โดนตัด
      cropState.scale = shape === 'circle' ? fillScale : fitScale;
      cropState.offsetX = 0;
      cropState.offsetY = 0;
      cropState.resolver = resolve;

      document.getElementById('cropper-title').textContent = title;
      document.getElementById('cropper-subtitle').textContent = subtitle;
      document.getElementById('cropper-mask-square')?.classList.toggle('hidden', shape === 'circle');
      document.getElementById('cropper-mask-circle')?.classList.toggle('hidden', shape !== 'circle');
      document.getElementById('image-cropper-modal')?.classList.remove('hidden');

      syncZoomSlider();
      drawPreview();
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('อ่านไฟล์รูปภาพไม่สำเร็จ'));
    };
    img.src = objectUrl;
  });
}

export const cropperActions = {
  setCropperZoom(sliderVal) {
    if (!cropState.img) return;
    const t = Math.max(0, Math.min(1, Number(sliderVal) / 100));
    cropState.scale = cropState.minScale + t * (cropState.maxScale - cropState.minScale);
    clampOffsets();
    syncZoomSlider();
    drawPreview();
  },

  cropperPreset(mode) {
    if (!cropState.img) return;
    cropState.scale = mode === 'fill' ? cropState.fillScale : cropState.fitScale;
    cropState.offsetX = 0;
    cropState.offsetY = 0;
    syncZoomSlider();
    drawPreview();
  },

  cancelCropper() {
    const res = cropState.resolver;
    cropState.resolver = null;
    cleanupCropper();
    if (res) res(null);
  },

  confirmCropper() {
    if (!cropState.img) return;
    const out = document.createElement('canvas');
    out.width = cropState.outputSize;
    out.height = cropState.outputSize;
    const octx = out.getContext('2d');

    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);

    const ratio = cropState.outputSize / STAGE_SIZE;
    const drawW = cropState.img.naturalWidth * cropState.scale;
    const drawH = cropState.img.naturalHeight * cropState.scale;
    const x = (STAGE_SIZE - drawW) / 2 + cropState.offsetX;
    const y = (STAGE_SIZE - drawH) / 2 + cropState.offsetY;

    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(cropState.img, x * ratio, y * ratio, drawW * ratio, drawH * ratio);

    const dataUrl = out.toDataURL('image/jpeg', cropState.quality);
    const res = cropState.resolver;
    cropState.resolver = null;
    cleanupCropper();
    if (res) res(dataUrl);
  }
};