// =====================================================================
// ページ内の切り抜き：記事の一部だけを四角で囲んで、共有・印刷・保存
// 囲み方：枠の中をドラッグで移動、角や辺のつまみで大きさ変更、枠の外をドラッグで描き直し
// =====================================================================
import { addRoute } from '../core/registry.js';
import { h, s, btn, toast, modal } from '../core/ui.js';
import * as db from '../core/db.js';
import { loadImage, releaseImage, toCanvas, cropCanvas, canvasToBlob, thumbBlob, freeCanvas } from '../core/images.js';
import { shareFiles, printItems, safeName } from '../export/exporters.js';

addRoute(/^\/crop\/([^/]+)$/, async (root, [pageId]) => {
  const page = await db.getPage(pageId);
  if (!page) { location.hash = '#/'; return; }
  const magazine = await db.getMagazine(page.magazineId);
  const pageNo = magazine.pageOrder.indexOf(page.id) + 1;
  const back = () => (history.length > 1 ? history.back() : (location.hash = `#/mag/${page.magazineId}`));

  const url = await db.blobURL(db.pageImgKey(page.id));
  const img = h('img', { src: url, alt: '', draggable: 'false' });
  await img.decode().catch(() => {});
  const W = img.naturalWidth, H = img.naturalHeight;
  const svg = s('svg', { class: 'ov' });
  const stage = h('div', { class: 'stage' }, img, svg);
  let rect = { x: 0.12, y: 0.15, w: 0.76, h: 0.4 };

  const wrap = h('div', { class: 'full crop' },
    h('header', { class: 'topbar' },
      btn('戻る', back, { icon: 'back', cls: 'icon ghost' }),
      h('div', { class: 'title' }, h('h1', null, '切り抜き'), h('div', { class: 'sub' }, `${magazine.title} ${pageNo}ページ`))),
    stage,
    h('div', { class: 'controls' }, h('div', { class: 'row' },
      btn('ページ全体', () => { rect = { x: 0, y: 0, w: 1, h: 1 }; draw(); }, { icon: 'full' }),
      h('div', { class: 'spacer' }),
      btn('印刷', doPrint, { icon: 'print' }),
      btn('共有', doShare, { icon: 'share' }),
      btn('保存', doSave, { icon: 'scissors', cls: 'primary' }))));
  root.append(wrap);

  let box = { x: 0, y: 0, w: 1, h: 1 };
  function layout() {
    const r = stage.getBoundingClientRect();
    const m = 16;
    const k = Math.min((r.width - m * 2) / W, (r.height - m * 2) / H);
    box = { w: W * k, h: H * k };
    box.x = (r.width - box.w) / 2; box.y = (r.height - box.h) / 2;
    Object.assign(img.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
    draw();
  }

  function draw() {
    const x = box.x + rect.x * box.w, y = box.y + rect.y * box.h, w = rect.w * box.w, hh = rect.h * box.h;
    const handles = [];
    const hs = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
    for (const [hx, hy] of hs) {
      const cx = x + w * hx, cy = y + hh * hy;
      const corner = hx !== 0.5 && hy !== 0.5;
      const g = s('g', null,
        s('circle', { cx, cy, r: 22, fill: 'transparent' }),
        s('circle', { cx, cy, r: corner ? 9 : 6, class: 'handle ' + (corner ? 'corner' : 'mid') }));
      g.addEventListener('pointerdown', (e) => start(e, { hx, hy }));
      handles.push(g);
    }
    const body = s('rect', { x, y, width: w, height: hh, fill: 'transparent', stroke: '#fff', 'stroke-width': 2, style: 'cursor:move' });
    body.addEventListener('pointerdown', (e) => start(e, { move: true }));
    const mask = s('path', { d: `M0,0H${stage.clientWidth}V${stage.clientHeight}H0Z M${x},${y}h${w}v${hh}h${-w}Z`, fill: 'rgba(0,0,0,.55)', 'fill-rule': 'evenodd' });
    mask.addEventListener('pointerdown', (e) => start(e, { fresh: true }));
    // 三分割の目安線
    const guides = [1, 2].flatMap((i) => [
      s('line', { x1: x + (w * i) / 3, y1: y, x2: x + (w * i) / 3, y2: y + hh, stroke: 'rgba(255,255,255,.35)' }),
      s('line', { x1: x, y1: y + (hh * i) / 3, x2: x + w, y2: y + (hh * i) / 3, stroke: 'rgba(255,255,255,.35)' }),
    ]);
    svg.replaceChildren(mask, ...guides, body, ...handles);
  }

  const toN = (e) => {
    const r = stage.getBoundingClientRect();
    return [(e.clientX - r.left - box.x) / box.w, (e.clientY - r.top - box.y) / box.h];
  };
  const clamp = (v) => Math.min(1, Math.max(0, v));
  let drag = null;
  function start(e, mode) {
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    const [nx, ny] = toN(e);
    drag = { id: e.pointerId, mode, sx: nx, sy: ny, r0: { ...rect } };
  }
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const [nx, ny] = toN(e);
    const dx = nx - drag.sx, dy = ny - drag.sy, r0 = drag.r0;
    const MIN = 0.03;
    if (drag.mode.move) {
      rect.x = Math.min(1 - r0.w, Math.max(0, r0.x + dx));
      rect.y = Math.min(1 - r0.h, Math.max(0, r0.y + dy));
    } else if (drag.mode.fresh) {
      const x0 = clamp(drag.sx), y0 = clamp(drag.sy), x1 = clamp(nx), y1 = clamp(ny);
      if (Math.abs(x1 - x0) > MIN && Math.abs(y1 - y0) > MIN) rect = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
    } else {
      const { hx, hy } = drag.mode;
      let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.w, y1 = r0.y + r0.h;
      if (hx === 0) x0 = Math.min(x1 - MIN, clamp(r0.x + dx));
      if (hx === 1) x1 = Math.max(x0 + MIN, clamp(r0.x + r0.w + dx));
      if (hy === 0) y0 = Math.min(y1 - MIN, clamp(r0.y + dy));
      if (hy === 1) y1 = Math.max(y0 + MIN, clamp(r0.y + r0.h + dy));
      rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }
    draw();
  });
  const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);

  // ---------- 切り出し ----------
  async function cut() {
    const full = await loadImage(await db.getBlob(db.pageImgKey(page.id)));
    const src = toCanvas(full);
    releaseImage(full);
    const c = cropCanvas(src, Math.round(rect.x * W), Math.round(rect.y * H), Math.max(1, Math.round(rect.w * W)), Math.max(1, Math.round(rect.h * H)));
    freeCanvas(src);
    return c;
  }
  const fileName = () => safeName(`${magazine.title} ${magazine.issue || ''} p${pageNo} 切り抜き`);

  async function doShare() {
    const c = await cut();
    const blob = await canvasToBlob(c, 'image/jpeg', 0.9);
    freeCanvas(c);
    await shareFiles([new File([blob], fileName() + '.jpg', { type: 'image/jpeg' })]);
  }
  async function doPrint() {
    const c = await cut();
    const blob = await canvasToBlob(c, 'image/jpeg', 0.92);
    freeCanvas(c);
    const u = URL.createObjectURL(blob);
    await printItems([{ url: u }]);
  }
  async function doSave() {
    const memo = h('input', { type: 'text', placeholder: '例：ハンバーグのレシピ', autocomplete: 'off' });
    setTimeout(() => memo.focus(), 50);
    const ok = await modal({
      title: '切り抜きを保存',
      body: h('label', { class: 'field' }, h('span', null, 'メモ（あとで探すとき用・空でも可）'), memo),
      actions: [{ label: 'キャンセル', value: false }, { label: '保存', value: true, primary: true }],
    });
    if (!ok) return;
    const c = await cut();
    const imgBlob = await canvasToBlob(c, 'image/jpeg', 0.9);
    const thumb = await thumbBlob(c, 480);
    await db.addClip({ magazineId: magazine.id, pageId: page.id, rect: { ...rect }, memo: memo.value.trim(), w: c.width, h: c.height }, { img: imgBlob, thumb });
    freeCanvas(c);
    toast('切り抜きに保存しました');
  }

  const ro = new ResizeObserver(() => layout());
  ro.observe(stage);
  layout();
  return () => ro.disconnect();
});
