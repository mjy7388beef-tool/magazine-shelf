// 雑誌：ページ一覧・取り込み・選択して書き出し・並べ替え
import { addRoute, addAction, getActions } from '../core/registry.js';
import { h, btn, icon, topbar, sheet, confirmDialog, busy, toast, pickFiles, nextFrame } from '../core/ui.js';
import * as db from '../core/db.js';
import { magazineDialog } from './shelf.js';
import { openExport, pageItems } from '../export/exporters.js';
import { createQueue } from '../scan/ingest.js';
import { loadCV } from '../scan/detect.js';

// ---------- 雑誌のメニュー（⋯） ----------
addAction('magazine', {
  id: 'info', label: '雑誌の情報を編集', icon: 'edit', order: 10,
  async run(ctx) {
    const v = await magazineDialog(ctx.magazine);
    if (v) { await db.updateMagazine(ctx.magazine.id, v); ctx.refresh(); }
  },
});
addAction('magazine', {
  id: 'exportAll', label: 'すべてのページを書き出す', icon: 'share', order: 20, when: (ctx) => ctx.pages.length > 0,
  run: (ctx) => openExport(pageItems(ctx.magazine, ctx.pages), { magazine: ctx.magazine, pages: ctx.pages }),
});
addAction('magazine', {
  id: 'clips', label: 'この雑誌の切り抜き', icon: 'scissors', order: 30,
  run: (ctx) => (location.hash = `#/clips/${ctx.magazine.id}`),
});
addAction('magazine', {
  id: 'delete', label: 'この雑誌を削除', icon: 'trash', order: 90, danger: true,
  async run(ctx) {
    const ok = await confirmDialog(`「${ctx.magazine.title}」と、その${ctx.pages.length}ページ・切り抜きをすべて削除します。元に戻せません。`, { ok: '削除する', danger: true });
    if (!ok) return;
    await db.deleteMagazine(ctx.magazine.id);
    toast('削除しました');
    location.hash = '#/';
  },
});

// ---------- 選択中の操作（下のバー） ----------
const one = (ctx) => ctx.selected.length === 1;
addAction('selection', {
  id: 'export', label: '書き出す', icon: 'share', order: 10, primary: true,
  run: (ctx) => openExport(pageItems(ctx.magazine, ctx.selectedPages()), { magazine: ctx.magazine, pages: ctx.selectedPages() }),
});
addAction('selection', { id: 'earlier', label: '前へ', icon: 'left', order: 20, run: (ctx) => ctx.move(-1) });
addAction('selection', { id: 'later', label: '後へ', icon: 'right', order: 21, run: (ctx) => ctx.move(1) });
addAction('selection', {
  id: 'edit', label: '補正', icon: 'wand', order: 30, when: one,
  run: (ctx) => (location.hash = `#/edit/${ctx.selected[0]}`),
});
addAction('selection', {
  id: 'crop', label: '切り抜き', icon: 'crop', order: 31, when: one,
  run: (ctx) => (location.hash = `#/crop/${ctx.selected[0]}`),
});
addAction('selection', {
  id: 'cover', label: '表紙にする', icon: 'star', order: 40, when: one,
  async run(ctx) { await db.updateMagazine(ctx.magazine.id, { coverPageId: ctx.selected[0] }); toast('表紙にしました'); ctx.refresh(); },
});
addAction('selection', {
  id: 'delete', label: '削除', icon: 'trash', order: 90, danger: true,
  async run(ctx) {
    const ok = await confirmDialog(`${ctx.selected.length}ページを削除します。元に戻せません。`, { ok: '削除する', danger: true });
    if (!ok) return;
    await db.deletePages(ctx.magazine.id, ctx.selected);
    ctx.exitSelect();
    ctx.refresh();
  },
});

// 写真から取り込む（どの画面からでも使えるよう export）
export async function importPhotos(magazine, { spread = false, afterPageId } = {}) {
  const files = await pickFiles({ accept: 'image/*', multiple: true });
  if (!files.length) return 0;
  const b = busy(`補正エンジンを準備中…`);
  try {
    await loadCV().catch(() => toast('自動検出が使えないため、写真全体を取り込みます。あとで「補正」で調整できます', 5000));
    let done = 0, failed = 0, last = afterPageId;
    const q = createQueue(magazine, {
      onChange: () => b.set(`取り込み中… ${Math.min(done + 1, files.length)} / ${files.length}`),
      onDone: (pages) => { done++; last = pages[pages.length - 1]?.id || last; },
      onError: () => { done++; failed++; },
    });
    // 順番どおりに並べたいので1枚ずつ（直前に入れたページの後ろへ）
    for (const f of files) {
      q.push(f, { spread, afterPageId: last });
      await q.whenIdle();
      await nextFrame();
    }
    if (failed) toast(`${failed}枚は読み込めませんでした`, 4000);
    return done - failed;
  } finally {
    b.close();
  }
}

addRoute(/^\/mag\/([^/]+)$/, async (root, [id]) => {
  let magazine = await db.getMagazine(id);
  if (!magazine) { location.hash = '#/'; return; }
  let pages = await db.getPages(id);
  let selecting = false;
  const selected = new Set();

  const ctx = {
    get magazine() { return magazine; },
    get pages() { return pages; },
    get selected() { return pages.filter((p) => selected.has(p.id)).map((p) => p.id); },
    selectedPages: () => pages.filter((p) => selected.has(p.id)),
    refresh: () => reload(),
    exitSelect: () => setSelecting(false),
    async move(dir) {
      if (!selected.size) return;
      const order = pages.map((p) => p.id);
      const idxs = order.map((pid, i) => (selected.has(pid) ? i : -1)).filter((i) => i >= 0);
      if (dir < 0) {
        for (const i of idxs) if (i > 0 && !selected.has(order[i - 1])) [order[i - 1], order[i]] = [order[i], order[i - 1]];
      } else {
        for (const i of idxs.reverse()) if (i < order.length - 1 && !selected.has(order[i + 1])) [order[i + 1], order[i]] = [order[i], order[i + 1]];
      }
      magazine = await db.setPageOrder(id, order);
      pages = order.map((pid) => pages.find((p) => p.id === pid));
      drawGrid();
    },
  };

  const header = h('div');
  const grid = h('div', { class: 'pages' });
  const bar = h('div', { class: 'bottombar hidden' });
  const tools = h('div', { class: 'toolbar' });

  function drawHeader() {
    header.replaceChildren(topbar({
      back: '#/', title: magazine.title,
      sub: [magazine.issue, `${pages.length}ページ`].filter(Boolean).join(' · '),
      right: [btn('メニュー', openMenu, { icon: 'more', cls: 'icon ghost' })],
    }));
    tools.replaceChildren(...[
      btn('撮影する', () => (location.hash = `#/camera/${id}`), { icon: 'camera', cls: 'primary' }),
      btn('写真から', importMenu, { icon: 'image' }),
      h('div', { class: 'spacer' }),
      pages.length ? btn(selecting ? '完了' : '選択', () => setSelecting(!selecting), { icon: selecting ? 'check' : 'select', cls: selecting ? 'on' : '' }) : null,
    ].filter(Boolean));
  }

  async function importMenu() {
    const choice = await sheet('写真から取り込む', [
      { id: 'single', icon: 'image', label: '1枚 = 1ページ', desc: '1ページずつ撮った写真' },
      { id: 'spread', icon: 'spread', label: '見開き → 2ページに分ける', desc: '雑誌を開いて左右まとめて撮った写真' },
    ]);
    if (!choice) return;
    const n = await importPhotos(magazine, { spread: choice === 'spread', afterPageId: pages[pages.length - 1]?.id });
    if (n) { toast(`${n}枚を取り込みました`); reload(); }
  }

  async function openMenu() {
    const acts = getActions('magazine', ctx);
    const choice = await sheet(magazine.title, acts.map((a) => ({ id: a.id, label: a.label, icon: a.icon, danger: a.danger })));
    acts.find((a) => a.id === choice)?.run(ctx);
  }

  function setSelecting(v) {
    selecting = v;
    if (!v) selected.clear();
    grid.classList.toggle('selecting', v);
    drawHeader();
    drawGrid();
    drawBar();
  }

  function drawBar() {
    bar.classList.toggle('hidden', !selecting);
    if (!selecting) return;
    const n = selected.size;
    const acts = n ? getActions('selection', ctx) : [];
    bar.replaceChildren(
      h('span', { class: 'count' }, `${n}ページ`),
      btn(n === pages.length ? '全解除' : '全選択', () => {
        if (n === pages.length) selected.clear(); else pages.forEach((p) => selected.add(p.id));
        drawGrid(); drawBar();
      }, { cls: 'small' }),
      ...acts.map((a) => btn(a.label, () => a.run(ctx), { icon: a.icon, cls: (a.primary ? 'primary ' : '') + (a.danger ? 'danger ' : '') })));
  }

  function drawGrid() {
    grid.replaceChildren(...pages.map((p, i) => {
      const img = h('img', { alt: `${i + 1}ページ`, loading: 'lazy' });
      db.blobURL(db.pageThumbKey(p.id)).then((u) => { if (u) img.src = u; });
      const el = h('div', {
        class: 'pg' + (selected.has(p.id) ? ' sel' : ''), role: 'button', tabindex: 0,
        onclick: () => {
          if (selecting) {
            if (selected.has(p.id)) selected.delete(p.id); else selected.add(p.id);
            el.classList.toggle('sel', selected.has(p.id));
            drawBar();
          } else location.hash = `#/view/${id}/${i}`;
        },
      },
      h('div', { class: 'im' }, img),
      p.needsReview ? h('span', { class: 'badge', title: '輪郭を自動で見つけられませんでした' }, '要確認') : null,
      h('span', { class: 'check' }, icon('check')),
      h('div', { class: 'no' }, String(i + 1)));
      return el;
    }));
    if (!pages.length) {
      grid.append(h('div', { class: 'empty', style: { gridColumn: '1 / -1' } },
        h('p', null, 'ページがまだありません。'),
        h('p', { class: 'small' }, '「撮影する」で1ページずつ連続で撮るか、「写真から」で手持ちの写真を取り込めます。')));
    }
  }

  async function reload() {
    magazine = await db.getMagazine(id);
    if (!magazine) { location.hash = '#/'; return; }
    pages = await db.getPages(id);
    for (const sid of [...selected]) if (!pages.some((p) => p.id === sid)) selected.delete(sid);
    drawHeader(); drawGrid(); drawBar();
  }

  root.append(header, tools, grid, bar);
  drawHeader(); drawGrid(); drawBar();
  const reviewCount = pages.filter((p) => p.needsReview).length;
  if (reviewCount) toast(`「要確認」が${reviewCount}ページあります。ページを選んで「補正」で輪郭を合わせてください`, 4500);
});
