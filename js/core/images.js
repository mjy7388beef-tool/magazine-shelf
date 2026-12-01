// 画像の読み込み・縮小・書き出しの共通処理

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// iOS は canvas の合計メモリに上限があるので、使い終わったら縮めて解放する
export function freeCanvas(c) {
  if (c && c.width) { c.width = 1; c.height = 1; }
}

// Blob/File → 画像要素（写真の向き情報はブラウザが反映する）
export async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch {
    await new Promise((res, rej) => {
      if (img.complete && img.naturalWidth) return res();
      img.onload = res;
      img.onerror = () => rej(new Error('この画像は読み込めませんでした（形式が未対応の可能性があります）'));
    });
  }
  img._url = url;
  return img;
}
export function releaseImage(img) {
  if (img?._url) URL.revokeObjectURL(img._url);
}

// 画像・動画・canvas を長辺 maxSide 以下の canvas に描く
export function toCanvas(src, maxSide = Infinity) {
  const w = src.naturalWidth || src.videoWidth || src.width;
  const h = src.naturalHeight || src.videoHeight || src.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = makeCanvas(w * k, h * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export async function blobToCanvas(blob, maxSide) {
  const img = await loadImage(blob);
  try { return toCanvas(img, maxSide); } finally { releaseImage(img); }
}

export function canvasToBlob(c, type = 'image/jpeg', q = 0.86) {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('画像の書き出しに失敗しました'))), type, q));
}

export async function thumbBlob(c, maxSide = 360) {
  const t = toCanvas(c, maxSide);
  try { return await canvasToBlob(t, 'image/jpeg', 0.8); } finally { freeCanvas(t); }
}

export function rotateCanvas(c, deg) {
  deg = ((deg % 360) + 360) % 360;
  if (!deg) return c;
  const swap = deg === 90 || deg === 270;
  const out = makeCanvas(swap ? c.height : c.width, swap ? c.width : c.height);
  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(c, -c.width / 2, -c.height / 2);
  return out;
}

export function cropCanvas(c, x, y, w, h) {
  const out = makeCanvas(w, h);
  out.getContext('2d').drawImage(c, x, y, w, h, 0, 0, out.width, out.height);
  return out;
}
