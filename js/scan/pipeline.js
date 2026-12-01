// =====================================================================
// 元写真 → 仕上がりページ の一連の処理
//   自動検出 → 平らに引き伸ばし → 回転 → 見開きなら左右に分割 → 色の補正
// 処理を足したいときはここに段を足す（例：文字認識、傾きの微調整など）。
// =====================================================================
import { detectPage } from './detect.js';
import { warpPage } from './warp.js';
import { defaultGeometry } from './geometry.js';
import { getFilter } from '../core/registry.js';
import { rotateCanvas, cropCanvas, freeCanvas } from '../core/images.js';
import './enhance.js';

export async function autoGeometry(raw) {
  try {
    const r = await detectPage(raw, { maxSide: 720 });
    if (r) return { geometry: r.geometry, detected: true, confidence: r.confidence };
  } catch (e) {
    console.warn('detect failed', e);
  }
  return { geometry: defaultGeometry(), detected: false, confidence: 0 };
}

// parts: ['none'] / ['left','right'] / ['right'] など。部分ごとの canvas を返す
export function renderParts(raw, { geometry, filter = 'auto', rotation = 0 }, parts = ['none'], { outMax = 2200 } = {}) {
  const isSplit = parts.some((p) => p !== 'none');
  let c = warpPage(raw, geometry, isSplit ? Math.round(outMax * 1.6) : outMax);
  if (rotation) { const r = rotateCanvas(c, rotation); if (r !== c) { freeCanvas(c); c = r; } }
  const out = [];
  for (const part of parts) {
    let piece;
    if (part === 'left') piece = cropCanvas(c, 0, 0, Math.floor(c.width / 2), c.height);
    else if (part === 'right') piece = cropCanvas(c, Math.floor(c.width / 2), 0, c.width - Math.floor(c.width / 2), c.height);
    else piece = parts.length > 1 ? cropCanvas(c, 0, 0, c.width, c.height) : c;
    applyFilter(piece, filter);
    out.push(piece);
  }
  if (!out.includes(c)) freeCanvas(c);
  return out;
}

export function applyFilter(canvas, filterId) {
  const f = getFilter(filterId);
  if (!f || f.id === 'none') return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  f.apply(img);
  ctx.putImageData(img, 0, 0);
}
