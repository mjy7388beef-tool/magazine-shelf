// ページを読む：スワイプでめくる・つまんで拡大・見開き表示
import { addRoute, addAction, getActions } from '../core/registry.js';
import { h, btn, topbar, sheet } from '../core/ui.js';
import * as db from '../core/db.js';
import { openExport, pageItems, printItems } from '../export/exporters.js';

addAction('page', { id: 'crop', label: '切り抜き', icon: 'crop', order: 10, run: (ctx) => (location.hash = `#/crop/${ctx.page.id}`) });
addAction('page', { id: 'edit', label: '補正', icon: 'wand', order: 20, run: (ctx) => (location.hash = `#/edit/${ctx.page.id}`) });
addAction('page', {
  id: 'share', label: '書き出す', icon: 'share', order: 30,
  run: (ctx) => openExport(pageItems(ctx.magazine, ctx.visiblePages), { magazine: ctx.magazine, pages: ctx.visiblePages }),
});
addAction('page', {
  id: 'print', label: '印刷', icon: 'print', order: 40,
  run: (ctx) => printItems(pageItems(ctx.magazine, ctx.visiblePages)),
});

const prefs = { spread: null };

addRoute(/^\/view\/([^/]+)\/(\d+)$/, async (root, [magId, idxStr]) => {
  const magazine = await db.getMagazine(magId);
  const pages = await db.getPages(magId);
  if (!magazine || !pages.length) { location.hash = magazine ? `#/mag/${magId}` : '#/'; return; }
  let index = Math.min(pages.length - 1, Math.max(0, +idxStr));
  const rtl = magazine.binding === 'right'; // 右綴じ：次のページは左側
  const wide = () => innerWidth > innerHeight && innerWidth >= 700;
  if (prefs.spread === null) prefs.spread = wide();

  // 見開きのまとまり：表紙は単独、以降は2ページずつ
  const groups = () => {
    if (!prefs.spread) return pages.map((_, i) => [i]);
    const g = [[0]];
    for (let i = 1; i < pages.length; i += 2) g.push(i + 1 < pages.length ? [i, i + 1] : [i]);
    return g;
  };
  const groupOf = (i) => groups().findIndex((g) => g.includes(i));

  const wrap = h('div', { class: 'full viewer' });
  const stage = h('div', { class: 'stage' });
  const spreadEl = h('div', { class: 'spread one' });
  stage.append(spreadEl);
  const titleSub = h('div', { class: 'sub' });
  const bar = h('div', { class: 'bottombar' });
  const spreadBtn = btn('見開き', () => { prefs.spread = !prefs.spread; spreadBtn.classList.toggle('on', prefs.spread); show(); }, { icon: 'spread', cls: 'icon' + (prefs.spread ? ' on' : '') });
  const tb = topbar({ back: `#/mag/${magId}`, title: magazine.title, right: [spreadBtn] });
  tb.querySelector('.title').append(titleSub);
  const navL = h('div', { class: 'navzone l', onclick: () => step(rtl ? 1 : -1) });
  const navR = h('div', { class: 'navzone r', onclick: () => step(rtl ? -1 : 1) });
  wrap.append(stage, navL, navR, tb, bar);
  root.append(wrap);

  let visible = [];
  const ctx = {
    magazine,
    get page() { return pages[index]; },
    get visiblePages() { return visible.map((i) => pages[i]); },
  };

  function drawBar() {
    const acts = getActions('page', ctx);
    bar.replaceChildren(...acts.map((a) => btn(a.label, () => runPageAction(a), { icon: a.icon })));
  }
  async function runPageAction(a) {
    // 見開き表示中に「切り抜き・補正」を押したら、どちらのページか聞く
    if (visible.length > 1 && (a.id === 'crop' || a.id === 'edit')) {
      const order = rtl ? visible.slice().reverse() : visible;
      const which = await sheet('どちらのページ？', order.map((i, k) => ({ id: i, label: `${k === 0 ? '左' : '右'}のページ（${i + 1}）` })));
      if (which == null) return;
      index = which;
    }
    a.run(ctx);
  }

  // ---------- 拡大・移動 ----------
  let scale = 1, tx = 0, ty = 0;
  const apply = () => { spreadEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; };
  const resetZoom = () => { scale = 1; tx = 0; ty = 0; apply(); };
  // 拡大前の見開き領域を基準にした座標（transform の影響を受けない offset 系で測る）
  const local = (clientX, clientY) => {
    const r = stage.getBoundingClientRect();
    return [clientX - r.left - spreadEl.offsetLeft, clientY - r.top - spreadEl.offsetTop];
  };
  const clampPan = () => {
    const w = spreadEl.offsetWidth, hh = spreadEl.offsetHeight;
    const minX = w - w * scale, minY = hh - hh * scale;
    tx = Math.min(0, Math.max(minX, tx));
    ty = Math.min(0, Math.max(minY, ty));
  };
  const zoomAt = (cx, cy, next) => {
    next = Math.min(6, Math.max(1, next));
    tx = cx - ((cx - tx) * next) / scale;
    ty = cy - ((cy - ty) * next) / scale;
    scale = next;
    if (scale === 1) { tx = 0; ty = 0; }
    clampPan(); apply();
  };

  async function show() {
    const gs = groups();
    const gi = Math.max(0, groupOf(index));
    visible = gs[gi];
    index = visible[0];
    history.replaceState(null, '', `#/view/${magId}/${index}`);
    const ordered = rtl ? visible.slice().reverse() : visible;
    const imgs = await Promise.all(ordered.map(async (i) => {
      const im = h('img', { alt: `${i + 1}ページ`, draggable: 'false' });
      im.src = await db.blobURL(db.pageImgKey(pages[i].id));
      return im;
    }));
    spreadEl.className = 'spread ' + (imgs.length > 1 ? 'two' : 'one');
    spreadEl.replaceChildren(...imgs);
    resetZoom();
    titleSub.textContent = visible.length > 1 ? `${visible[0] + 1}–${visible[1] + 1} / ${pages.length}` : `${index + 1} / ${pages.length}`;
    drawBar();
    // 前後を先読み
    for (const g of [gs[gi - 1], gs[gi + 1]]) if (g) for (const i of g) db.blobURL(db.pageImgKey(pages[i].id)).then((u) => { if (u) { const p = new Image(); p.src = u; } });
  }
  function step(dir) {
    const gs = groups();
    const gi = groupOf(index) + dir;
    if (gi < 0 || gi >= gs.length) return;
    index = gs[gi][0];
    show();
  }

  // ---------- 指の操作 ----------
  const pts = new Map();
  let start = null, pinch = null, moved = false, lastTap = 0;
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    moved = false;
    if (pts.size === 1) start = { x: e.clientX, y: e.clientY, tx, ty, t: Date.now() };
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const [cx, cy] = local((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), s: scale, cx, cy };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2 && pinch) {
      const [a, b] = [...pts.values()];
      zoomAt(pinch.cx, pinch.cy, (pinch.s * Math.hypot(a[0] - b[0], a[1] - b[1])) / pinch.d);
      moved = true;
    } else if (pts.size === 1 && start) {
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      if (scale > 1) { tx = start.tx + dx; ty = start.ty + dy; clampPan(); apply(); }
      else spreadEl.style.transform = `translateX(${dx * 0.5}px)`;
    }
  });
  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size === 0 && start) {
      const dx = e.clientX - start.x, dt = Date.now() - start.t;
      if (scale <= 1) {
        apply();
        if (moved && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - start.y)) {
          // 指を左へ動かす＝右側を引き寄せる。左綴じなら次へ、右綴じなら前へ
          step(dx < 0 ? (rtl ? -1 : 1) : (rtl ? 1 : -1));
        }
      }
      if (!moved && dt < 300) {
        const now = Date.now();
        if (now - lastTap < 300) { zoomAt(...local(e.clientX, e.clientY), scale > 1 ? 1 : 2.5); lastTap = 0; clearTimeout(tapTimer); }
        else { lastTap = now; tapTimer = setTimeout(() => { wrap.classList.toggle('chrome-hidden'); resetZoom(); }, 300); }
      }
      start = null;
    }
  };
  let tapTimer;
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  // Mac：トラックパッドのピンチ（ctrl+ホイール）と2本指スクロール
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey) zoomAt(...local(e.clientX, e.clientY), scale * Math.exp(-e.deltaY * 0.01));
    else if (scale > 1) { tx -= e.deltaX; ty -= e.deltaY; clampPan(); apply(); }
    else if (Math.abs(e.deltaX) > 40 && Math.abs(e.deltaX) > Math.abs(e.deltaY) && !wheelLock) {
      wheelLock = true; setTimeout(() => (wheelLock = false), 500);
      step(e.deltaX > 0 ? (rtl ? -1 : 1) : (rtl ? 1 : -1));
    }
  }, { passive: false });
  let wheelLock = false;
  // Mac の Safari はピンチを独自の gesture イベントで送る（指での操作中は pointer 側で処理済み）
  let gestureStart = 1;
  stage.addEventListener('gesturestart', (e) => { e.preventDefault(); gestureStart = scale; });
  stage.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (pts.size >= 2) return;
    const r = stage.getBoundingClientRect();
    zoomAt(...local(e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 2), gestureStart * e.scale);
  });
  const onKey = (e) => {
    if (e.key === 'ArrowRight') step(rtl ? -1 : 1);
    else if (e.key === 'ArrowLeft') step(rtl ? 1 : -1);
    else if (e.key === 'Escape') location.hash = `#/mag/${magId}`;
  };
  addEventListener('keydown', onKey);
  const onResize = () => resetZoom();
  addEventListener('resize', onResize);

  await show();
  return () => { removeEventListener('keydown', onKey); removeEventListener('resize', onResize); clearTimeout(tapTimer); };
});
