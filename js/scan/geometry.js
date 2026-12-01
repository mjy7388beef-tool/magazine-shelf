// =====================================================================
// 紙面の輪郭の表し方と、そのための計算
// ---------------------------------------------------------------------
// 輪郭（geometry）は元写真に対する 0〜1 の座標で持つ（解像度に依存しない）。
//   corners: [左上, 右上, 右下, 左下]
//   edges:   各辺の途中の点 3つ（辺の 1/4・1/2・3/4 あたり）。曲がった紙面はここが直線から外れる
//     top: 左上→右上 / right: 右上→右下 / bottom: 左下→右下 / left: 左上→左下
// =====================================================================

export const EDGE_DEF = { top: [0, 1], right: [1, 2], bottom: [3, 2], left: [0, 3] };
export const EDGE_T = [0.25, 0.5, 0.75];

const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function straighten(g) {
  const corners = g.corners.map((p) => [p[0], p[1]]);
  const edges = {};
  for (const [k, [a, b]] of Object.entries(EDGE_DEF)) edges[k] = EDGE_T.map((t) => lerp2(corners[a], corners[b], t));
  return { corners, edges };
}

export function defaultGeometry(inset = 0) {
  const i = inset, j = 1 - inset;
  return straighten({ corners: [[i, i], [j, i], [j, j], [i, j]] });
}

export const cloneGeometry = (g) => JSON.parse(JSON.stringify(g));

export function edgePoints(g, key) {
  const [a, b] = EDGE_DEF[key];
  return [g.corners[a], ...g.edges[key], g.corners[b]];
}

// 角を動かしたら、隣の辺の途中の点も近い順に一緒に動かす（曲がり具合を保つ）
export function moveCorner(g, k, nx, ny) {
  const dx = nx - g.corners[k][0], dy = ny - g.corners[k][1];
  g.corners[k] = [nx, ny];
  for (const [key, [a, b]] of Object.entries(EDGE_DEF)) {
    if (a !== k && b !== k) continue;
    g.edges[key] = g.edges[key].map((p, i) => {
      const t = EDGE_T[i];
      const w = a === k ? 1 - t : t;
      return [p[0] + dx * w, p[1] + dy * w];
    });
  }
}

// 4点が凸の四角形か（自己交差や潰れを弾く）
export function isConvexQuad(c) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4], d = c[(i + 2) % 4];
    const cross = (b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0]);
    if (Math.abs(cross) < 1e-9) return false;
    const sg = Math.sign(cross);
    if (sign && sg !== sign) return false;
    sign = sg;
  }
  return true;
}

export function quadArea(c) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const p = c[i], q = c[(i + 1) % 4]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}

// 4点を 左上・右上・右下・左下 の順に並べる
export function orderCorners(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const sorted = pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let start = 0, best = Infinity;
  sorted.forEach((p, i) => { if (p[0] + p[1] < best) { best = p[0] + p[1]; start = i; } });
  return [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]);
}

// ---------- 曲線（Catmull-Rom を弧長でたどれるようにしたもの） ----------
export function catmullRom(points, seg = 16) {
  const n = points.length;
  if (n < 2) return points.slice();
  const P = [lerp2(points[0], points[1], -1), ...points, lerp2(points[n - 1], points[n - 2], -1)];
  const out = [];
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    for (let s = 0; s < seg; s++) {
      const t = s / seg, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push(points[n - 1].slice());
  return out;
}

export function makeCurve(points, lutSize = 513) {
  const dense = catmullRom(points);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + dist(dense[i - 1], dense[i]));
  const total = cum[cum.length - 1] || 1e-9;
  const xs = new Float64Array(lutSize), ys = new Float64Array(lutSize);
  let j = 0;
  for (let i = 0; i < lutSize; i++) {
    const target = (i / (lutSize - 1)) * total;
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const seg = cum[j + 1] - cum[j] || 1e-9;
    const t = Math.min(1, Math.max(0, (target - cum[j]) / seg));
    xs[i] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t;
    ys[i] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t;
  }
  return {
    length: total,
    at(u) {
      const f = Math.min(1, Math.max(0, u)) * (lutSize - 1);
      const i = Math.min(lutSize - 2, Math.floor(f)), t = f - i;
      return [xs[i] + (xs[i + 1] - xs[i]) * t, ys[i] + (ys[i + 1] - ys[i]) * t];
    },
  };
}

// ---------- 射影変換（遠近の補正） ----------
// src の4点を dst の4点へ写す 3x3 行列
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  return [...h, 1];
}
export function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) throw new Error('輪郭の点が一直線上にあります');
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}
