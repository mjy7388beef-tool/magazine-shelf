// 切り抜き一覧：保存した切り抜きを見る・探す・まとめて書き出す
import { addRoute, addAction, getActions } from '../core/registry.js';
import { h, btn, icon, topbar, modal, confirmDialog, toast } from '../core/ui.js';
import * as db from '../core/db.js';
import { openExport, shareFiles, printItems, safeName } from '../export/exporters.js';

addAction('clipSelection', {
  id: 'export', label: '書き出す', icon: 'share', order: 10, primary: true,
  run: (ctx) => openExport(ctx.items(), { title: ctx.exportTitle(), unit: '件' }),
});
addAction('clipSelection', {
  id: 'delete', label: '削除', icon: 'trash', order: 90, danger: true,
  async run(ctx) {
    if (!(await confirmDialog(`${ctx.selected.length}件の切り抜きを削除します。元に戻せません。`, { ok: '削除する', danger: true }))) return;
    await db.deleteClips(ctx.selected);
    ctx.exitSelect(); ctx.refresh();
  },
});

addRoute(/^\/clips(?:\/([^/]+))?$/, async (root, [magId]) => {
  const mags = new Map((await db.listMagazines()).map((m) => [m.id, m]));
  const only = magId ? mags.get(magId) : null;
  let clips = [];
  let q = '';
  let selecting = false;
  const selected = new Set();

  const label = (c) => {
    const m = mags.get(c.magazineId);
    const no = m ? m.pageOrder.indexOf(c.pageId) + 1 : 0;
    return [m?.title, m?.issue, no > 0 ? `${no}ページ` : null].filter(Boolean).join(' ');
  };
  const visible = () => clips.filter((c) => !q || [c.memo, label(c)].join(' ').toLowerCase().includes(q.toLowerCase()));

  const ctx = {
    get selected() { return [...selected]; },
    items: () => clips.filter((c) => selected.has(c.id)).map((c) => ({ key: db.clipImgKey(c.id), name: safeName(`${c.memo || '切り抜き'} ${label(c)}`) })),
    exportTitle: () => (only ? `${only.title} 切り抜き` : '切り抜き'),
    exitSelect: () => setSelecting(false),
    refresh: () => load(),
  };

  const grid = h('div', { class: 'clips' });
  const bar = h('div', { class: 'bottombar hidden' });
  const selBtn = btn('選択', () => setSelecting(!selecting), { icon: 'select' });
  const search = h('input', { type: 'search', placeholder: 'メモ・雑誌名で探す', oninput: () => { q = search.value; draw(); } });

  root.append(
    topbar({ back: only ? `#/mag/${only.id}` : '#/', title: only ? `切り抜き：${only.title}` : '切り抜き', right: [selBtn] }),
    h('div', { class: 'shelf-tools' }, h('label', { class: 'search' }, icon('search'), search)),
    grid, bar);

  function setSelecting(v) {
    selecting = v;
    if (!v) selected.clear();
    selBtn.classList.toggle('on', v);
    selBtn.lastChild.textContent = v ? '完了' : '選択';
    grid.classList.toggle('selecting', v);
    draw();
  }
  function drawBar() {
    bar.classList.toggle('hidden', !selecting);
    if (!selecting) return;
    const acts = selected.size ? getActions('clipSelection', ctx) : [];
    bar.replaceChildren(h('span', { class: 'count' }, `${selected.size}件`),
      ...acts.map((a) => btn(a.label, () => a.run(ctx), { icon: a.icon, cls: (a.primary ? 'primary ' : '') + (a.danger ? 'danger' : '') })));
  }
  function draw() {
    const list = visible();
    grid.replaceChildren(...list.map((c) => {
      const img = h('img', { alt: '', loading: 'lazy' });
      db.blobURL(db.clipThumbKey(c.id)).then((u) => { if (u) img.src = u; });
      const el = h('div', {
        class: 'clip' + (selected.has(c.id) ? ' sel' : ''), role: 'button', tabindex: 0,
        onclick: () => {
          if (selecting) { selected.has(c.id) ? selected.delete(c.id) : selected.add(c.id); el.classList.toggle('sel'); drawBar(); }
          else openClip(c);
        },
      }, h('div', { class: 'im' }, img), h('span', { class: 'check' }, icon('check')),
      c.memo ? h('div', { class: 'memo' }, c.memo) : null,
      h('div', { class: 'cap' }, label(c)));
      return el;
    }));
    if (!list.length) grid.append(h('div', { class: 'empty', style: { gridColumn: '1 / -1' } },
      clips.length ? '見つかりませんでした' : 'まだ切り抜きがありません。ページを開いて「切り抜き」から作れます。'));
    drawBar();
  }

  async function openClip(c) {
    const url = await db.blobURL(db.clipImgKey(c.id));
    const memo = h('input', { type: 'text', value: c.memo || '', placeholder: 'メモ' });
    const res = await modal({
      title: label(c),
      body: h('div', null,
        h('img', { src: url, alt: '', style: { width: '100%', maxHeight: '55vh', objectFit: 'contain', background: 'var(--surface-2)', borderRadius: '8px' } }),
        h('label', { class: 'field', style: { marginTop: '10px' } }, h('span', null, 'メモ'), memo)),
      actions: [
        { label: '元のページ', value: 'page' },
        { label: '印刷', value: 'print' },
        { label: '共有', value: 'share', primary: true },
      ],
      dismissValue: 'close',
    });
    if (memo.value.trim() !== (c.memo || '')) { await db.updateClip({ ...c, memo: memo.value.trim() }); c.memo = memo.value.trim(); draw(); }
    if (res === 'share') {
      const b = await db.getBlob(db.clipImgKey(c.id));
      await shareFiles([new File([b], safeName(`${c.memo || '切り抜き'} ${label(c)}`) + '.jpg', { type: 'image/jpeg' })]);
    } else if (res === 'print') {
      await printItems([{ key: db.clipImgKey(c.id) }]);
    } else if (res === 'page') {
      const m = mags.get(c.magazineId);
      const idx = m ? m.pageOrder.indexOf(c.pageId) : -1;
      if (idx >= 0) location.hash = `#/view/${m.id}/${idx}`;
      else toast('元のページは削除されています');
    }
  }

  async function load() {
    clips = await db.listClips(magId || undefined);
    for (const id of [...selected]) if (!clips.some((c) => c.id === id)) selected.delete(id);
    draw();
  }
  await load();
});
