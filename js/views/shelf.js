// 本棚：表紙の一覧・検索・タグで絞り込み
import { addRoute, addAction, getActions, on } from '../core/registry.js';
import { h, btn, icon, topbar, modal, toast } from '../core/ui.js';
import * as db from '../core/db.js';
import { latestVersion, applyUpdate } from '../core/update.js';

const state = { q: '', tag: null };

export function parseTags(s) {
  return [...new Set(String(s || '').split(/[,、，\s]+/).map((t) => t.trim()).filter(Boolean))];
}

// 雑誌の情報（新規・編集）
export async function magazineDialog(m) {
  const title = h('input', { type: 'text', value: m?.title || '', placeholder: '例：Casa BRUTUS', autocomplete: 'off' });
  const issue = h('input', { type: 'text', value: m?.issue || '', placeholder: '例：2026年12月号', autocomplete: 'off' });
  const tags = h('input', { type: 'text', value: (m?.tags || []).join(' '), placeholder: '例：料理 インテリア（空白で区切る）', autocomplete: 'off' });
  let binding = m?.binding || 'left';
  const seg = h('div', { class: 'seg' });
  const drawSeg = () => seg.replaceChildren(
    ...[['left', '左綴じ（横書き）'], ['right', '右綴じ（縦書き）']].map(([v, l]) =>
      h('button', { type: 'button', class: binding === v ? 'on' : '', onclick: () => { binding = v; drawSeg(); } }, l)));
  drawSeg();
  const body = h('div', null,
    h('label', { class: 'field' }, h('span', null, 'タイトル'), title),
    h('label', { class: 'field' }, h('span', null, '号・発行日'), issue),
    h('label', { class: 'field' }, h('span', null, 'タグ'), tags),
    h('div', { class: 'field' }, h('span', null, '綴じ方向（ページをめくる向き・見開きの並び）'), seg));
  setTimeout(() => title.focus(), 50);
  return modal({
    title: m ? '雑誌の情報' : '新しい雑誌',
    body,
    actions: [
      { label: 'キャンセル', value: null },
      {
        label: m ? '保存' : '作成', primary: true,
        run: () => {
          if (!title.value.trim()) { title.focus(); toast('タイトルを入れてください'); return false; }
          return { title: title.value.trim(), issue: issue.value.trim(), tags: parseTags(tags.value), binding };
        },
      },
    ],
  });
}

async function newMagazine() {
  const v = await magazineDialog(null);
  if (!v) return;
  const m = await db.createMagazine(v);
  location.hash = `#/mag/${m.id}`;
}

addAction('shelf', { id: 'clips', label: '切り抜き', icon: 'scissors', order: 10, run: () => (location.hash = '#/clips') });
addAction('shelf', { id: 'settings', label: '設定', icon: 'settings', order: 90, run: () => (location.hash = '#/settings') });

addRoute(/^\/?$/, async (root) => {
  const mags = await db.listMagazines();
  const allTags = [...new Set(mags.flatMap((m) => m.tags || []))].sort();
  if (state.tag && !allTags.includes(state.tag)) state.tag = null;

  const right = getActions('shelf', {}).map((a) => btn(a.label, () => a.run({}), { icon: a.icon, cls: 'icon ghost' }));
  const grid = h('div', { class: 'shelf' });
  const banners = h('div');
  const chips = h('div', { class: 'chips' });
  const search = h('input', { type: 'search', placeholder: 'タイトル・号・タグで探す', value: state.q, oninput: () => { state.q = search.value; draw(); } });

  const drawChips = () => {
    chips.replaceChildren(...(allTags.length ? [null, ...allTags] : []).map((t) =>
      h('button', { type: 'button', class: 'chip' + (state.tag === t ? ' on' : ''), onclick: () => { state.tag = t; drawChips(); draw(); } }, t ?? 'すべて')));
  };

  async function draw() {
    const q = state.q.trim().toLowerCase();
    const list = mags.filter((m) =>
      (!state.tag || (m.tags || []).includes(state.tag)) &&
      (!q || [m.title, m.issue, ...(m.tags || [])].join(' ').toLowerCase().includes(q)));
    const cards = [];
    if (!q && !state.tag) {
      cards.push(h('div', { class: 'book add', onclick: newMagazine, role: 'button', tabindex: 0 },
        h('div', { class: 'cover' }, icon('plus')),
        h('div', { class: 'meta' }, h('div', { class: 't' }, '新しい雑誌'), h('div', { class: 'i' }, '撮影・写真から取り込み'))));
    }
    for (const m of list) {
      const coverId = m.coverPageId || m.pageOrder[0];
      const img = h('img', { alt: '', loading: 'lazy' });
      const cover = h('div', { class: 'cover' }, coverId ? img : h('div', { class: 'ph' }, m.title));
      if (coverId) db.blobURL(db.pageThumbKey(coverId)).then((u) => { if (u) img.src = u; });
      cards.push(h('div', { class: 'book', role: 'button', tabindex: 0, onclick: () => (location.hash = `#/mag/${m.id}`) },
        cover,
        h('div', { class: 'meta' },
          h('div', { class: 't' }, m.title),
          h('div', { class: 'i' }, [m.issue, `${m.pageOrder.length}ページ`].filter(Boolean).join(' · ')))));
    }
    grid.replaceChildren(...cards);
    if (!list.length && (q || state.tag)) grid.append(h('div', { class: 'empty', style: { gridColumn: '1 / -1' } }, '見つかりませんでした'));
  }

  // お知らせ
  const showUpdate = (v) => banners.prepend(h('div', { class: 'banner' },
    h('div', { class: 'grow' }, `新しい版（${v}）があります`), btn('更新する', applyUpdate, { cls: 'primary small' })));
  if (latestVersion) showUpdate(latestVersion);
  const off = on('update:available', showUpdate);

  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isApple = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document;
  if (!standalone && isApple && !(await db.getMeta('hideA2HS', false))) {
    const b = h('div', { class: 'banner' },
      h('div', { class: 'grow small' }, 'Safari の共有ボタン →「ホーム画面に追加」で使うと、全画面で開けて、保存したデータも消えにくくなります。'),
      btn('閉じる', async () => { b.remove(); await db.setMeta('hideA2HS', true); }, { icon: 'x', cls: 'icon ghost' }));
    banners.append(b);
  }

  root.append(...[
    topbar({ title: '雑誌本棚', brand: true, right }),
    banners,
    mags.length ? h('div', { class: 'shelf-tools' }, h('label', { class: 'search' }, icon('search'), search)) : null,
    chips,
    grid,
    !mags.length ? h('div', { class: 'empty' }, h('p', null, 'まだ雑誌がありません。'), h('p', null, '「新しい雑誌」から始めましょう。')) : null,
  ].filter(Boolean));
  drawChips();
  await draw();
  return () => off();
});
