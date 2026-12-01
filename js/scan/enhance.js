// =====================================================================
// 仕上げの補正（色・明るさ）。registry の addFilter で選択肢として登録する。
// ---------------------------------------------------------------------
// 「補正（影を薄く）」の考え方：
//   紙の白い部分は本来どこも同じ明るさのはず。画面を格子に分けて各マスの「明るい側の値」を取り、
//   なめらかな曲面（3次式）を当てはめて照明ムラとみなし、それで割って均一にする。
//   写真の暗いマスに引きずられないよう、曲面より暗いマスは外して当てはめ直す。
//   ページのノド（綴じ目）付近の影や、片側だけ暗い撮影に効く。
// =====================================================================
import { addFilter } from '../core/registry.js';

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function percentileFromHist(hist, total, p) {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
  return 255;
}

// 3次の2変数多項式の項
const TERMS = (x, y) => [1, x, y, x * x, x * y, y * y, x * x * x, x * x * y, x * y * y, y * y * y];

function fitSurface(samples) {
  // samples: [{x, y, v, w}]
  const n = 10;
  let coef = null;
  let active = samples.map((s) => ({ ...s, w: 1 }));
  for (let iter = 0; iter < 4; iter++) {
    const A = Array.from({ length: n }, () => new Float64Array(n + 1));
    for (const s of active) {
      if (!s.w) continue;
      const t = TERMS(s.x, s.y);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) A[i][j] += t[i] * t[j];
        A[i][n] += t[i] * s.v;
      }
    }
    for (let i = 0; i < n; i++) A[i][i] += 1e-3; // 安定化
    coef = gauss(A, n);
    if (!coef) return null;
    // 曲面より明らかに暗いマス（写真・文字の多い所）は外す
    active = active.map((s) => ({ ...s, w: s.v >= evalSurface(coef, s.x, s.y) * 0.88 ? 1 : 0 }));
    if (active.filter((s) => s.w).length < 20) break;
  }
  return coef;
}
function evalSurface(c, x, y) {
  const t = TERMS(x, y);
  let v = 0;
  for (let i = 0; i < 10; i++) v += c[i] * t[i];
  return v;
}
function gauss(A, n) {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      if (f) for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k];
    }
  }
  return Array.from({ length: n }, (_, i) => A[i][n] / A[i][i]);
}

// 照明ムラを取り除く（色は保つ）
function flattenLighting(img, { maxGain = 2.0 } = {}) {
  const { data: d, width: W, height: H } = img;
  const G = 24;
  const cw = W / G, ch = H / G;
  const samples = [];
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      hist.fill(0);
      let total = 0;
      const x0 = Math.floor(gx * cw), x1 = Math.floor((gx + 1) * cw);
      const y0 = Math.floor(gy * ch), y1 = Math.floor((gy + 1) * ch);
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const p = (y * W + x) * 4;
          hist[lum(d[p], d[p + 1], d[p + 2]) | 0]++;
          total++;
        }
      }
      if (!total) continue;
      samples.push({ x: (gx + 0.5) / G * 2 - 1, y: (gy + 0.5) / G * 2 - 1, v: percentileFromHist(hist, total, 0.92) });
    }
  }
  const coef = fitSurface(samples);
  if (!coef) return;
  // 64x64 の格子で倍率を作り、各画素は補間する
  const N = 64;
  const gain = new Float32Array(N * N);
  let peak = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const v = evalSurface(coef, i / (N - 1) * 2 - 1, j / (N - 1) * 2 - 1);
    gain[j * N + i] = v;
    if (v > peak) peak = v;
  }
  const target = Math.min(250, Math.max(200, peak));
  for (let i = 0; i < gain.length; i++) gain[i] = Math.min(maxGain, Math.max(0.85, target / Math.max(20, gain[i])));
  for (let y = 0; y < H; y++) {
    const gy = (y / (H - 1)) * (N - 1), j0 = Math.min(N - 2, gy | 0), fy = gy - j0;
    for (let x = 0; x < W; x++) {
      const gx = (x / (W - 1)) * (N - 1), i0 = Math.min(N - 2, gx | 0), fx = gx - i0;
      const a = j0 * N + i0;
      const g = (gain[a] * (1 - fx) + gain[a + 1] * fx) * (1 - fy) + (gain[a + N] * (1 - fx) + gain[a + N + 1] * fx) * fy;
      const p = (y * W + x) * 4;
      d[p] = d[p] * g; d[p + 1] = d[p + 1] * g; d[p + 2] = d[p + 2] * g; // Uint8ClampedArray が 255 で止める
    }
  }
}

// 黒と白の位置を整えてコントラストを上げる
function levels(img, { lowP = 0.008, highP = 0.985, maxBlack = 70, minWhite = 170 } = {}) {
  const d = img.data;
  const hist = new Uint32Array(256);
  let total = 0;
  for (let p = 0; p < d.length; p += 16) { hist[lum(d[p], d[p + 1], d[p + 2]) | 0]++; total++; }
  const lo = Math.min(maxBlack, percentileFromHist(hist, total, lowP));
  const hi = Math.max(minWhite, percentileFromHist(hist, total, highP));
  if (hi - lo < 30) return;
  const k = 255 / (hi - lo);
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = (i - lo) * k;
  for (let p = 0; p < d.length; p += 4) { d[p] = lut[d[p]]; d[p + 1] = lut[d[p + 1]]; d[p + 2] = lut[d[p + 2]]; }
}

function toGray(img) {
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) { const v = lum(d[p], d[p + 1], d[p + 2]); d[p] = d[p + 1] = d[p + 2] = v; }
}

function contrastCurve(img, black = 60, white = 205, gamma = 1.15) {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const t = Math.min(1, Math.max(0, (i - black) / (white - black)));
    lut[i] = 255 * t ** gamma;
  }
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) { d[p] = lut[d[p]]; d[p + 1] = lut[d[p + 1]]; d[p + 2] = lut[d[p + 2]]; }
}

addFilter({ id: 'auto', label: '補正（影を薄く）', order: 10, apply(img) { flattenLighting(img); levels(img); } });
addFilter({ id: 'none', label: 'そのまま', order: 20, apply() {} });
addFilter({ id: 'gray', label: 'グレー', order: 30, apply(img) { flattenLighting(img); levels(img); toGray(img); } });
addFilter({ id: 'text', label: '白黒くっきり（文字向け）', order: 40, apply(img) { flattenLighting(img, { maxGain: 2.4 }); toGray(img); levels(img); contrastCurve(img); } });
