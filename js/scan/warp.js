// =====================================================================
// 紙面を平らな長方形に引き伸ばす（遠近＋よれ・曲がりの補正）
// ---------------------------------------------------------------------
// 1) 4つの角から射影変換を求め、遠近（斜めから撮った歪み）を先に取り除いた空間へ移す
// 2) その空間で、4辺の曲線から Coons パッチ（4辺で囲まれた曲面を内側へ滑らかに補間する方法）を作り、
//    出力画像の各点が元写真のどこに当たるかを求める
// 辺がまっすぐなら 2) は何もしないのと同じになり、ふつうの台形補正と一致する。
// 速さのため、対応点は 8px ごとの格子で計算し、その間は補間する。
// =====================================================================
import { homography, applyH, makeCurve, edgePoints, isConvexQuad, defaultGeometry } from './geometry.js';
import { makeCanvas } from '../core/images.js';

const UNIT = [[0, 0], [1, 0], [1, 1], [0, 1]];

export function warpPage(src, geometry, maxSide = 2200) {
  const W0 = src.width, H0 = src.height;
  const g = isConvexQuad(geometry.corners) ? geometry : defaultGeometry();
  const px = (p) => [p[0] * W0, p[1] * H0];
  const cornersPx = g.corners.map(px);

  const Hf = homography(cornersPx, UNIT);   // 元写真 → 正規化空間
  const Hb = homography(UNIT, cornersPx);   // 正規化空間 → 元写真

  const rawEdge = (k) => edgePoints(g, k).map(px);
  const normEdge = (k) => rawEdge(k).map((p) => applyH(Hf, p[0], p[1]));
  const T = makeCurve(normEdge('top')), B = makeCurve(normEdge('bottom'));
  const L = makeCurve(normEdge('left')), R = makeCurve(normEdge('right'));

  // 出力の大きさ：元写真上での各辺の長さ（曲線に沿った長さ）から決める
  const lenTop = makeCurve(rawEdge('top')).length, lenBottom = makeCurve(rawEdge('bottom')).length;
  const lenLeft = makeCurve(rawEdge('left')).length, lenRight = makeCurve(rawEdge('right')).length;
  let outW = Math.max(lenTop, lenBottom), outH = Math.max(lenLeft, lenRight);
  const k = Math.min(1, maxSide / Math.max(outW, outH));
  outW = Math.max(16, Math.round(outW * k));
  outH = Math.max(16, Math.round(outH * k));

  // 格子点ごとの対応先
  const STEP = 8;
  const gw = Math.ceil((outW - 1) / STEP) + 1, gh = Math.ceil((outH - 1) / STEP) + 1;
  const mapX = new Float32Array(gw * gh), mapY = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    const v = Math.min(1, (j * STEP) / (outH - 1));
    const l = L.at(v), r = R.at(v);
    for (let i = 0; i < gw; i++) {
      const u = Math.min(1, (i * STEP) / (outW - 1));
      const t = T.at(u), b = B.at(u);
      // Coons パッチ：角は (0,0)(1,0)(1,1)(0,1) なので双一次の補正項は x→u, y→v になる
      const x = (1 - v) * t[0] + v * b[0] + (1 - u) * l[0] + u * r[0] - u;
      const y = (1 - v) * t[1] + v * b[1] + (1 - u) * l[1] + u * r[1] - v;
      const q = applyH(Hb, x, y);
      mapX[j * gw + i] = q[0];
      mapY[j * gw + i] = q[1];
    }
  }

  const sctx = src.getContext('2d', { willReadFrequently: true });
  const sd = sctx.getImageData(0, 0, W0, H0).data;
  const out = makeCanvas(outW, outH);
  const octx = out.getContext('2d');
  const od = octx.createImageData(outW, outH);
  const o = od.data;
  const rowStride = W0 * 4;
  const maxX = W0 - 1.001, maxY = H0 - 1.001;

  for (let y = 0; y < outH; y++) {
    const gy = y / STEP, j0 = Math.min(gh - 2, Math.floor(gy)), fy = gy - j0;
    for (let x = 0; x < outW; x++) {
      const gx = x / STEP, i0 = Math.min(gw - 2, Math.floor(gx)), fx = gx - i0;
      const a = j0 * gw + i0, b = a + 1, c = a + gw, d = c + 1;
      let sx = (mapX[a] * (1 - fx) + mapX[b] * fx) * (1 - fy) + (mapX[c] * (1 - fx) + mapX[d] * fx) * fy;
      let sy = (mapY[a] * (1 - fx) + mapY[b] * fx) * (1 - fy) + (mapY[c] * (1 - fx) + mapY[d] * fx) * fy;
      if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
      if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;
      const x0 = sx | 0, y0 = sy | 0, ax = sx - x0, ay = sy - y0;
      const p = y0 * rowStride + x0 * 4;
      const w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
      const q = (y * outW + x) * 4;
      o[q] = sd[p] * w00 + sd[p + 4] * w10 + sd[p + rowStride] * w01 + sd[p + rowStride + 4] * w11;
      o[q + 1] = sd[p + 1] * w00 + sd[p + 5] * w10 + sd[p + rowStride + 1] * w01 + sd[p + rowStride + 5] * w11;
      o[q + 2] = sd[p + 2] * w00 + sd[p + 6] * w10 + sd[p + rowStride + 2] * w01 + sd[p + rowStride + 6] * w11;
      o[q + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}
