// =====================================================================
// 補正：紙面の輪郭（4つの角＋各辺の途中の点）を指で合わせる
// 曲がった辺は途中の点を辺に沿わせると、平らに伸ばして直る。
// =====================================================================
import { addRoute } from '../core/registry.js';
import { h, s, btn, toast, busy, nextFrame } from '../core/ui.js';
import * as db from '../core/db.js';
import { getSettings } from '../core/settings.js';
import { getFilters } from '../core/registry.js';
import { blobToCanvas, canvasToBlob, thumbBlob, freeCanvas } from '../core/images.js';
import { cloneGeometry, straighten, defaultGeometry, moveCorner, EDGE_DEF, edgePoints, catmullRom } from '../scan/geometry.js';
import { autoGeometry, renderParts } from '../scan/pipeline.js';

addRoute(/^\/edit\/([^/]+)$/, async (root, [pageId]) => {
  const page = await db.getPage(pageId);
  if (!page) { location.hash = '#/'; return; }
  const magazine = await db.getMagazine(page.magazineId);
  const st = await getSettings();
  const back = () => (history.length > 1 ? history.back() : (location.hash = `#/mag/${page.magazineId}`));

  const b = busy('読み込み中…');
  let raw, hasRaw = true;
  try {
    const rawBlob = page.rawKey ? await db.getBlob(page.rawKey) : null;
    if (rawBlob) raw = await blobToCanvas(rawBlob, st.rawMax);
    else { hasRaw = false; raw = await blobToCanvas(await db.getBlob(db.pageImgKey(page.id)), st.rawMax); }
  } finally { b.close(); }

  let geom = hasRaw ? cloneGeometry(page.geometry) : defaultGeometry();
  let rotation = hasRaw ? page.rotation || 0 : 0;
  let filter = page.filter || st.filter;
  let previewing = false;

  const rawURL = await new Promise((r) => raw.toBlob((bl) => r(URL.createObjectURL(bl)), 'image/jpeg', 0.85));
  const img = h('img', { src: rawURL, alt: '', draggable: 'false' });
  const svg = s('svg', { class: 'ov' });
  const loupe = h('canvas', { class: 'loupe hidden', width: 260, height: 260 });
  const previewImg = h('img', { class: 'preview-img hidden', alt: '' });
  const stage = h('div', { class: 'stage' }, img, svg, loupe, previewImg);

  const filterSel = h('select', { onchange: () => { filter = filterSel.value; if (previewing) renderPreview(); } },
    getFilters().map((f) => h('option', { value: f.id, selected: f.id === filter }, f.label)));
  filterSel.value = filter;
  const previewBtn = btn('仕上がりを見る', () => togglePreview(), {});
  const splitBtn = page.split === 'none' && hasRaw ? btn('見開きを2ページに', () => splitSpread(), { icon: 'split' }) : null;

  const controls = h('div', { class: 'controls' },
    h('div', { class: 'row' },
      btn('自動検出', autoDetect, { icon: 'wand' }),
      btn('辺を直線に', () => { geom = straighten(geom); drawOverlay(); }, { icon: 'flatten' }),
      btn('写真全体', () => { geom = defaultGeometry(); drawOverlay(); }, { icon: 'full' }),
      btn('回転', () => { rotation = (rotation + 90) % 360; toast(`仕上がりを ${rotation}° 回転`); if (previewing) renderPreview(); }, { icon: 'rotate' }),
      splitBtn),
    h('div', { class: 'row' }, filterSel, previewBtn));

  const wrap = h('div', { class: 'full editor' },
    h('header', { class: 'topbar' },
      btn('キャンセル', back, { icon: 'x', cls: 'icon ghost' }),
      h('div', { class: 'title' }, h('h1', null, '補正'), h('div', { class: 'sub' },
        hasRaw ? '角と辺の点を紙面の端に合わせてください' : '元写真が残っていないため、今のページ画像を元に補正します')),
      btn('保存', save, { cls: 'primary' })),
    stage, controls);
  root.append(wrap);

  // ---------- 表示位置 ----------
  let box = { x: 0, y: 0, w: 1, h: 1 };
  function layout() {
    const r = stage.getBoundingClientRect();
    const m = 28;
    const k = Math.min((r.width - m * 2) / raw.width, (r.height - m * 2) / raw.height);
    box = { w: raw.width * k, h: raw.height * k };
    box.x = (r.width - box.w) / 2; box.y = (r.height - box.h) / 2;
    Object.assign(img.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
    drawOverlay();
  }
  const toD = (p) => [box.x + p[0] * box.w, box.y + p[1] * box.h];
  const fromD = (x, y) => [Math.min(1, Math.max(0, (x - box.x) / box.w)), Math.min(1, Math.max(0, (y - box.y) / box.h))];

  // ---------- 輪郭とつまみ ----------
  function drawOverlay() {
    const ring = [...catmullRom(edgePoints(geom, 'top')), ...catmullRom(edgePoints(geom, 'right')),
      ...catmullRom(edgePoints(geom, 'bottom')).reverse(), ...catmullRom(edgePoints(geom, 'left')).reverse()];
    const d = ring.map((p, i) => (i ? 'L' : 'M') + toD(p).map((v) => v.toFixed(1)).join(',')).join(' ') + 'Z';
    const els = [
      s('path', { d: `M0,0H${stage.clientWidth}V${stage.clientHeight}H0Z ${d}`, fill: 'rgba(0,0,0,.45)', 'fill-rule': 'evenodd' }),
      s('path', { d, fill: 'none', stroke: '#3cd07a', 'stroke-width': 2.5 }),
    ];
    // 見開き分割の目安
    if (page.split !== 'none') {
      const a = toD(geom.edges.top[1]), c = toD(geom.edges.bottom[1]);
      els.push(s('line', { x1: a[0], y1: a[1], x2: c[0], y2: c[1], stroke: '#3cd07a', 'stroke-dasharray': '6 5', 'stroke-width': 1.5 }));
    }
    for (const [key] of Object.entries(EDGE_DEF)) {
      geom.edges[key].forEach((p, i) => els.push(handle(toD(p), 'mid', { edge: key, i })));
    }
    geom.corners.forEach((p, i) => els.push(handle(toD(p), 'corner', { corner: i })));
    svg.replaceChildren(...els);
  }
  function handle([x, y], kind, ref) {
    const g = s('g', { style: 'cursor:grab' },
      s('circle', { cx: x, cy: y, r: kind === 'corner' ? 26 : 20, fill: 'transparent' }),
      s('circle', { cx: x, cy: y, r: kind === 'corner' ? 11 : 7, class: 'handle ' + kind }));
    g.addEventListener('pointerdown', (e) => startDrag(e, ref));
    return g;
  }

  let drag = null;
  function startDrag(e, ref) {
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    const r = stage.getBoundingClientRect();
    const cur = ref.corner != null ? geom.corners[ref.corner] : geom.edges[ref.edge][ref.i];
    const d = toD(cur);
    // 指の位置とつまみの中心のずれを保つ（指でつまみが隠れても位置が飛ばない）
    drag = { id: e.pointerId, ref, offX: d[0] - (e.clientX - r.left), offY: d[1] - (e.clientY - r.top) };
    loupe.classList.remove('hidden');
    moveLoupe(d, e.clientX - r.left);
  }
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = stage.getBoundingClientRect();
    const x = e.clientX - r.left + drag.offX, y = e.clientY - r.top + drag.offY;
    const [nx, ny] = fromD(x, y);
    if (drag.ref.corner != null) moveCorner(geom, drag.ref.corner, nx, ny);
    else geom.edges[drag.ref.edge][drag.ref.i] = [nx, ny];
    drawOverlay();
    moveLoupe(toD([nx, ny]), e.clientX - r.left);
  });
  const endDrag = (e) => { if (drag && e.pointerId === drag.id) { drag = null; loupe.classList.add('hidden'); } };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  // 拡大鏡：指と反対側の上に出す
  function moveLoupe([dx, dy], fingerX) {
    const left = fingerX < stage.clientWidth / 2;
    loupe.style.left = left ? '' : '10px';
    loupe.style.right = left ? '10px' : '';
    const ctx = loupe.getContext('2d');
    const sx = ((dx - box.x) / box.w) * raw.width, sy = ((dy - box.y) / box.h) * raw.height;
    const zoom = 3 * (box.w / raw.width) * 2; // 表示の3倍（canvas は2倍解像度）
    const half = 130 / zoom;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 260, 260);
    ctx.drawImage(raw, sx - half, sy - half, half * 2, half * 2, 0, 0, 260, 260);
    ctx.strokeStyle = '#3cd07a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(130, 100); ctx.lineTo(130, 160); ctx.moveTo(100, 130); ctx.lineTo(160, 130); ctx.stroke();
  }

  // ---------- 操作 ----------
  async function autoDetect() {
    const bz = busy('紙面を探しています…');
    try {
      const r = await autoGeometry(raw);
      geom = r.geometry;
      if (!r.detected) toast('見つけられませんでした。角を指で合わせてください', 3500);
      drawOverlay();
    } finally { bz.close(); }
  }

  async function renderPreview() {
    const bz = busy('仕上がりを作成中…');
    try {
      await nextFrame();
      const [c] = renderParts(raw, { geometry: geom, filter, rotation }, [page.split], { outMax: 1200 });
      const blob = await canvasToBlob(c, 'image/jpeg', 0.85);
      freeCanvas(c);
      if (previewImg.src) URL.revokeObjectURL(previewImg.src);
      previewImg.src = URL.createObjectURL(blob);
    } finally { bz.close(); }
  }
  async function togglePreview() {
    previewing = !previewing;
    previewBtn.classList.toggle('on', previewing);
    previewBtn.lastChild.textContent = previewing ? '輪郭に戻る' : '仕上がりを見る';
    if (previewing) await renderPreview();
    previewImg.classList.toggle('hidden', !previewing);
    img.classList.toggle('hidden', previewing);
    svg.classList.toggle('hidden', previewing);
  }

  // 同じ元写真を共有する見開きの相方も同じ輪郭で作り直す
  async function siblings() {
    if (!page.rawKey || page.split === 'none') return [page];
    const all = await db.getPages(page.magazineId);
    return all.filter((p) => p.rawKey === page.rawKey);
  }

  async function save() {
    const bz = busy('保存中…');
    try {
      await nextFrame();
      const targets = await siblings();
      for (const p of targets) {
        const [c] = renderParts(raw, { geometry: geom, filter, rotation }, [p.split], st);
        const imgBlob = await canvasToBlob(c, 'image/jpeg', st.quality);
        const thumb = await thumbBlob(c);
        await db.updatePage({ ...p, geometry: hasRaw ? geom : p.geometry, filter, rotation: hasRaw ? rotation : p.rotation, needsReview: false, w: c.width, h: c.height }, { img: imgBlob, thumb });
        freeCanvas(c);
      }
      toast(targets.length > 1 ? '見開きの2ページを保存しました' : '保存しました');
      back();
    } catch (e) {
      console.error(e);
      toast('保存できませんでした：' + e.message, 5000);
    } finally { bz.close(); }
  }

  async function splitSpread() {
    const bz = busy('2ページに分けています…');
    try {
      await nextFrame();
      const parts = magazine.binding === 'right' ? ['right', 'left'] : ['left', 'right'];
      const canv = renderParts(raw, { geometry: geom, filter, rotation }, parts, st);
      const blobs = [];
      for (const c of canv) { blobs.push({ img: await canvasToBlob(c, 'image/jpeg', st.quality), thumb: await thumbBlob(c), w: c.width, h: c.height }); freeCanvas(c); }
      await db.updatePage({ ...page, geometry: geom, filter, rotation, split: parts[0], needsReview: false, w: blobs[0].w, h: blobs[0].h }, blobs[0]);
      await db.addPages(page.magazineId, [{
        page: { id: db.uid(), rawKey: page.rawKey, geometry: geom, filter, rotation, split: parts[1], needsReview: false, w: blobs[1].w, h: blobs[1].h },
        img: blobs[1].img, thumb: blobs[1].thumb,
      }], { afterPageId: page.id });
      toast('2ページに分けました');
      location.hash = `#/mag/${page.magazineId}`;
    } catch (e) {
      console.error(e);
      toast('分けられませんでした：' + e.message, 5000);
    } finally { bz.close(); }
  }

  const ro = new ResizeObserver(() => layout());
  ro.observe(stage);
  layout();
  if (!hasRaw) toast('元写真が残っていないページです。今の画像を元に補正します', 4000);

  return () => {
    ro.disconnect();
    URL.revokeObjectURL(rawURL);
    if (previewImg.src) URL.revokeObjectURL(previewImg.src);
    freeCanvas(raw);
  };
});
