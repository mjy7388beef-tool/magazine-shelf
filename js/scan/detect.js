// =====================================================================
// 紙面の輪郭を自動で見つける（OpenCV.js を初回だけ読み込む・約9MB）
// ---------------------------------------------------------------------
// 1) 縮小→白黒→ぼかし
// 2) 2通りで候補を探す：エッジ（Canny）と、明るさで2値化（大津の方法）
// 3) 一番大きくて形のまとまった輪郭を選び、4つの角を決める
// 4) 角と角の間の輪郭線をたどって、各辺の途中の点を取る（＝曲がった辺をそのまま拾う）
// 見つからなければ null を返す（呼び出し側は写真全体を使う）。
// =====================================================================
import { orderCorners, isConvexQuad, quadArea, straighten, EDGE_T, dist } from './geometry.js';
import { toCanvas, freeCanvas } from '../core/images.js';

// docs.opencv.org は他サイトからの読み込みを拒否することがあるので CDN を先にする
const CV_URLS = [
  'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
  'https://unpkg.com/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js',
];
let cvPromise = null;
export let cvState = 'idle'; // idle | loading | ready | failed

export function cvReady() {
  return !!(window.cv && window.cv.Mat);
}

export function loadCV() {
  if (cvReady()) { cvState = 'ready'; return Promise.resolve(true); }
  if (cvPromise) return cvPromise;
  cvState = 'loading';
  cvPromise = new Promise((resolve, reject) => {
    let i = 0;
    const tryNext = () => {
      if (i >= CV_URLS.length) {
        cvState = 'failed';
        cvPromise = null;
        reject(new Error('補正エンジンを読み込めませんでした（通信環境を確認してください）'));
        return;
      }
      const sc = document.createElement('script');
      sc.src = CV_URLS[i++];
      sc.async = true;
      sc.onload = () => {
        let settled = false;
        const ok = () => { if (settled || !cvReady()) return; settled = true; clearInterval(timer); cvState = 'ready'; resolve(true); };
        const c = window.cv;
        if (!c) return tryNext();
        // 版によって「すぐ使える／初期化を待つ／Promise を返す」が違うのでどれでも拾う
        if (typeof c.then === 'function' && !c.Mat) {
          // thenable をそのまま resolve すると無限ループする版があるので、中身だけ取り出す
          c.then((m) => { if (m && m.Mat) window.cv = m; ok(); });
        } else if (!c.Mat) {
          c.onRuntimeInitialized = ok;
        }
        const timer = setInterval(ok, 100);
        ok();
        setTimeout(() => { if (!settled) { clearInterval(timer); settled = true; sc.remove(); tryNext(); } }, 60000);
      };
      sc.onerror = () => { sc.remove(); tryNext(); };
      document.head.appendChild(sc);
    };
    tryNext();
  });
  return cvPromise;
}

// src: canvas / video / img。返り値は 0〜1 座標の geometry と信頼度、または null
export async function detectPage(src, { maxSide = 640 } = {}) {
  await loadCV();
  const small = toCanvas(src, maxSide);
  try { return detectOnCanvas(small); } finally { freeCanvas(small); }
}

// OpenCV が既に読めている前提の同期版（撮影中のプレビューで使う）
export function detectSync(src, { maxSide = 360 } = {}) {
  if (!cvReady()) return null;
  const small = toCanvas(src, maxSide);
  try { return detectOnCanvas(small); } finally { freeCanvas(small); }
}

function detectOnCanvas(canvas) {
  const cv = window.cv;
  const W = canvas.width, H = canvas.height, imgArea = W * H;
  const mats = [];
  const M = (m) => (mats.push(m), m);
  try {
    const src = M(cv.imread(canvas));
    const gray = M(new cv.Mat());
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);

    const candidates = [];
    const collect = (bin, how) => {
      const contours = M(new cv.MatVector());
      const hier = M(new cv.Mat());
      cv.findContours(bin, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
      for (let i = 0; i < contours.size(); i++) {
        const cnt = contours.get(i);
        const area = cv.contourArea(cnt);
        if (area < imgArea * 0.12 || area > imgArea * 0.995) { cnt.delete(); continue; }
        const hull = new cv.Mat();
        cv.convexHull(cnt, hull, false, true);
        const hullArea = cv.contourArea(hull);
        const solidity = area / (hullArea || 1);
        const corners = findCorners(cv, hull);
        hull.delete();
        if (!corners || !isConvexQuad(corners)) { cnt.delete(); continue; }
        const fill = area / (quadArea(corners) || 1); // 四角形らしさ
        const score = (area / imgArea) * solidity * Math.min(1, fill) ** 2;
        const pts = [];
        const d = cnt.data32S;
        for (let k = 0; k < d.length; k += 2) pts.push([d[k], d[k + 1]]);
        cnt.delete();
        candidates.push({ score, corners, pts, how, solidity, fill });
      }
    };

    // A: エッジ
    const edges = M(new cv.Mat());
    cv.Canny(gray, edges, 30, 110);
    const k5 = M(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, k5);
    cv.dilate(edges, edges, M(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3))));
    collect(edges, 'edge');

    // B: 明るさで2値化（紙が背景より明るい場合に強い）
    const bin = M(new cv.Mat());
    cv.threshold(gray, bin, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    const k9 = M(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
    cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, k9);
    cv.morphologyEx(bin, bin, cv.MORPH_OPEN, k9);
    collect(bin, 'otsu');

    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (best.solidity < 0.75 || best.fill < 0.7) return null;

    const g = buildGeometry(best.corners, best.pts, W, H);
    return { geometry: g, confidence: Math.min(1, best.score * 1.6), method: best.how };
  } finally {
    for (const m of mats) { try { m.delete(); } catch {} }
  }
}

function findCorners(cv, hull) {
  const peri = cv.arcLength(hull, true);
  const approx = new cv.Mat();
  try {
    for (const eps of [0.02, 0.03, 0.045, 0.06, 0.08, 0.1]) {
      cv.approxPolyDP(hull, approx, eps * peri, true);
      if (approx.rows === 4) {
        const d = approx.data32S;
        return orderCorners([[d[0], d[1]], [d[2], d[3]], [d[4], d[5]], [d[6], d[7]]]);
      }
      if (approx.rows < 4) break;
    }
  } finally { approx.delete(); }
  // うまく4点にならなければ、対角方向の端の点を角とみなす
  const d = hull.data32S;
  const pts = [];
  for (let k = 0; k < d.length; k += 2) pts.push([d[k], d[k + 1]]);
  if (pts.length < 4) return null;
  const by = (f, max) => pts.reduce((a, b) => ((max ? f(b) > f(a) : f(b) < f(a)) ? b : a));
  const tl = by((p) => p[0] + p[1], false), br = by((p) => p[0] + p[1], true);
  const tr = by((p) => p[0] - p[1], true), bl = by((p) => p[0] - p[1], false);
  return [tl, tr, br, bl];
}

// 輪郭線（pts）を角から角へたどって、各辺の途中の点を取る
function buildGeometry(corners, pts, W, H) {
  const n = pts.length;
  const nearest = (c) => {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = (pts[i][0] - c[0]) ** 2 + (pts[i][1] - c[1]) ** 2; if (d < bd) { bd = d; bi = i; } }
    return bi;
  };
  const idx = corners.map(nearest);
  const fwd = (a, b) => (b - a + n) % n;
  // 輪郭の向き：左上から進んで右上に先に着くなら時計回り
  const cw = fwd(idx[0], idx[1]) < fwd(idx[0], idx[3]);
  const walk = (a, b) => {
    const out = [];
    if (cw) { for (let i = idx[a]; ; i = (i + 1) % n) { out.push(pts[i]); if (i === idx[b]) break; if (out.length > n) break; } }
    else { for (let i = idx[a]; ; i = (i - 1 + n) % n) { out.push(pts[i]); if (i === idx[b]) break; if (out.length > n) break; } }
    return out;
  };
  const sampleSide = (a, b, reverse) => {
    let path = walk(a, b);
    if (reverse) path = path.reverse();
    const A = reverse ? corners[b] : corners[a], B = reverse ? corners[a] : corners[b];
    const chord = dist(A, B);
    const straight = EDGE_T.map((t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
    if (path.length < 8) return straight;
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + dist(path[i - 1], path[i]));
    const total = cum[cum.length - 1];
    if (total > chord * 1.5 || total < chord * 0.8) return straight; // 隣の物まで拾っていそう
    const res = EDGE_T.map((t) => {
      const target = t * total;
      let i = 0;
      while (i < cum.length - 1 && cum[i] < target) i++;
      // 輪郭のギザギザをならす
      let sx = 0, sy = 0, c = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(path.length - 1, i + 4); j++) { sx += path[j][0]; sy += path[j][1]; c++; }
      return [sx / c, sy / c];
    });
    // 直線から大きく外れすぎる点は誤検出とみなす
    const off = (p, q) => {
      const ex = B[0] - A[0], ey = B[1] - A[1];
      return Math.abs((p[0] - A[0]) * ey - (p[1] - A[1]) * ex) / (chord || 1);
    };
    if (res.some((p, i) => off(p, straight[i]) > chord * 0.14)) return straight;
    return res;
  };
  // 時計回り：上(0→1) 右(1→2) 下(2→3を逆向き=3→2) 左(3→0を逆向き=0→3)
  const top = sampleSide(0, 1, false);
  const right = sampleSide(1, 2, false);
  const bottom = sampleSide(2, 3, true);
  const left = sampleSide(3, 0, true);
  const norm = (p) => [p[0] / W, p[1] / H];
  return {
    corners: corners.map(norm),
    edges: { top: top.map(norm), right: right.map(norm), bottom: bottom.map(norm), left: left.map(norm) },
  };
}

export { straighten };
