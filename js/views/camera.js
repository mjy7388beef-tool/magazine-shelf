// =====================================================================
// 連続撮影：ページをめくっては撮る、を続けるだけで順に取り込む
// ・画面上に見つけた紙面の輪郭を緑で表示
// ・オート：紙面が止まって1秒たつと自動で撮る（めくる→止める→撮れる）
// ・見開き：開いた状態で撮って左右2ページに分ける
// 撮った写真は裏で1枚ずつ補正・保存されるので、待たずに次を撮れる。
// =====================================================================
import { addRoute } from '../core/registry.js';
import { h, btn, toast, busy } from '../core/ui.js';
import * as db from '../core/db.js';
import { loadCV, detectSync, cvReady } from '../scan/detect.js';
import { createQueue } from '../scan/ingest.js';
import { makeCanvas } from '../core/images.js';
import { importPhotos } from './magazine.js';

const prefs = { auto: false, spread: false };

addRoute(/^\/camera\/([^/]+)$/, async (root, [magId]) => {
  const magazine = await db.getMagazine(magId);
  if (!magazine) { location.hash = '#/'; return; }

  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  video.muted = true;
  const overlay = h('canvas', { class: 'overlay' });
  const flash = h('div', { class: 'flash' });
  const hint = h('div', { class: 'hint' }, 'カメラを起動中…');
  const stage = h('div', { class: 'stage' }, video, overlay, flash, hint);
  const lastImg = h('img', { alt: '' });
  const countEl = h('span', { class: 'n' }, '0');
  const last = h('div', { class: 'last', onclick: () => finish() }, lastImg, countEl);
  const shutter = h('button', { class: 'shutter' + (prefs.auto ? ' auto' : ''), 'aria-label': '撮影', onclick: () => capture() });
  const doneBtn = btn('完了', () => finish(), { cls: 'primary' });
  const autoBtn = btn('オート', () => { prefs.auto = !prefs.auto; autoBtn.classList.toggle('on', prefs.auto); shutter.classList.toggle('auto', prefs.auto); armed = true; }, { icon: 'auto', cls: prefs.auto ? 'on' : '' });
  const spreadBtn = btn('見開き', () => { prefs.spread = !prefs.spread; spreadBtn.classList.toggle('on', prefs.spread); toast(prefs.spread ? '見開きで撮影：左右2ページに分けます' : '1ページずつ撮影'); }, { icon: 'spread', cls: prefs.spread ? 'on' : '' });
  const torchBtn = btn('ライト', () => toggleTorch(), { icon: 'bolt', cls: 'icon hidden' });

  const top = h('header', { class: 'topbar' },
    btn('閉じる', () => finish(), { icon: 'x', cls: 'icon ghost' }),
    h('div', { class: 'title' }, h('h1', null, magazine.title), h('div', { class: 'sub' }, '撮影')),
    torchBtn, spreadBtn, autoBtn);
  const row = h('div', { class: 'shutter-row' }, last, shutter, doneBtn);
  const wrap = h('div', { class: 'full camera' }, top, stage, row);
  root.append(wrap);

  let stream = null, track = null, wakeLock = null, timer = null, closed = false;
  let captured = 0;

  const queue = createQueue(magazine, {
    onChange: (n) => setHint(n ? `補正中… 残り${n}枚` : null),
    onDone: async (pages) => {
      const p = pages[pages.length - 1];
      if (p) {
        const u = await db.blobURL(db.pageThumbKey(p.id));
        if (u) lastImg.src = u;
      }
    },
    onError: (e) => toast('1枚保存できませんでした：' + e.message, 4000),
  });

  let hintOverride = null;
  function setHint(t) { hintOverride = t; renderHint(); }
  let liveMsg = '';
  function renderHint() {
    const t = hintOverride || liveMsg;
    hint.textContent = t || '';
    hint.classList.toggle('hidden', !t);
  }

  // ---------- カメラ ----------
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      return noCamera('この環境ではカメラを使えません（https で開く必要があります）');
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
      });
    } catch (e) {
      return noCamera(e.name === 'NotAllowedError' ? 'カメラの使用が許可されていません。設定で許可してください。' : 'カメラを起動できませんでした：' + e.message);
    }
    if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
    track = stream.getVideoTracks()[0];
    video.srcObject = stream;
    await video.play().catch(() => {});
    try { if (track.getCapabilities?.().torch) torchBtn.classList.remove('hidden'); } catch {}
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
    liveMsg = '補正エンジンを準備中…';
    renderHint();
    loadCV().then(() => { liveMsg = ''; renderHint(); }).catch(() => { liveMsg = '自動検出なしで撮影します'; renderHint(); });
    loop();
  }
  function noCamera(msg) {
    hint.textContent = msg;
    stage.append(h('div', { style: { position: 'absolute', inset: '40% 20px auto', textAlign: 'center' } },
      btn('写真から取り込む', async () => { const n = await importPhotos(magazine); if (n) location.hash = `#/mag/${magId}`; }, { icon: 'image', cls: 'primary' })));
  }
  let torchOn = false;
  async function toggleTorch() {
    torchOn = !torchOn;
    try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); torchBtn.classList.toggle('on', torchOn); } catch { toast('ライトを使えません'); }
  }

  // ---------- 輪郭の表示とオート撮影 ----------
  let liveGeom = null;
  let stableSince = 0, prevCorners = null, armed = true, lastShot = 0;
  function loop() {
    if (closed) return;
    timer = setTimeout(loop, 280);
    if (!video.videoWidth || !cvReady()) return;
    let r = null;
    try { r = detectSync(video, { maxSide: 360 }); } catch (e) { console.warn(e); }
    liveGeom = r?.geometry || null;
    draw();
    // オート撮影：紙面が見つかって一度動いた（めくった）あと、1秒止まったら撮る
    const now = Date.now();
    if (!liveGeom) { stableSince = 0; prevCorners = null; if (prefs.auto) { liveMsg = '紙面が見つかりません'; renderHint(); } return; }
    const c = liveGeom.corners;
    const move = prevCorners ? Math.max(...c.map((p, i) => Math.hypot(p[0] - prevCorners[i][0], p[1] - prevCorners[i][1]))) : 1;
    prevCorners = c;
    if (move > 0.015) { stableSince = 0; if (now - lastShot > 600) armed = true; }
    else if (!stableSince) stableSince = now;
    if (prefs.auto) {
      liveMsg = armed ? (stableSince ? 'そのまま…' : '紙面を止めてください') : 'ページをめくってください';
      renderHint();
      if (armed && stableSince && now - stableSince > 1000 && queue.pending < 4) { armed = false; capture(); }
    }
  }
  function draw() {
    const W = overlay.clientWidth, H = overlay.clientHeight;
    const dpr = devicePixelRatio || 1;
    if (overlay.width !== W * dpr) { overlay.width = W * dpr; overlay.height = H * dpr; }
    const ctx = overlay.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!liveGeom || !video.videoWidth) return;
    // object-fit: contain の表示領域
    const k = Math.min(W / video.videoWidth, H / video.videoHeight);
    const vw = video.videoWidth * k, vh = video.videoHeight * k, ox = (W - vw) / 2, oy = (H - vh) / 2;
    const P = (p) => [ox + p[0] * vw, oy + p[1] * vh];
    const g = liveGeom;
    const path = [g.corners[0], ...g.edges.top, g.corners[1], ...g.edges.right, g.corners[2], ...g.edges.bottom.slice().reverse(), g.corners[3], ...g.edges.left.slice().reverse()].map(P);
    ctx.beginPath();
    path.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(60, 200, 120, .18)';
    ctx.strokeStyle = '#3cd07a';
    ctx.lineWidth = 3;
    ctx.fill(); ctx.stroke();
    if (prefs.spread) {
      const a = P([(g.edges.top[1][0]), g.edges.top[1][1]]), b = P([g.edges.bottom[1][0], g.edges.bottom[1][1]]);
      ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  // ---------- 撮影 ----------
  function capture() {
    if (!video.videoWidth) return;
    const c = makeCanvas(video.videoWidth, video.videoHeight);
    c.getContext('2d').drawImage(video, 0, 0);
    lastShot = Date.now();
    flash.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => flash.classList.remove('on')));
    captured++;
    countEl.textContent = String(captured);
    // 末尾に追加していく（列が1枚ずつ処理するので撮った順に並ぶ）
    queue.push(c, { spread: prefs.spread });
  }

  async function finish() {
    if (closed) return;
    if (queue.pending) {
      const b = busy(`残り${queue.pending}枚を補正中…`);
      const t = setInterval(() => b.set(`残り${queue.pending}枚を補正中…`), 300);
      await queue.whenIdle();
      clearInterval(t);
      b.close();
    }
    stop();
    if (captured) toast(`${captured}枚を取り込みました`);
    location.hash = `#/mag/${magId}`;
  }
  function stop() {
    closed = true;
    clearTimeout(timer);
    stream?.getTracks().forEach((t) => t.stop());
    wakeLock?.release?.().catch(() => {});
  }
  const onKey = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); capture(); } };
  addEventListener('keydown', onKey);

  start();
  return () => {
    removeEventListener('keydown', onKey);
    if (!closed) {
      // 戻るボタンなどで離れた場合：撮影は止めるが、補正中の写真は裏で保存を続ける
      stop();
    }
  };
});
