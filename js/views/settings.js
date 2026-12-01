// 設定：保存容量・画質・既定の補正・補正エンジン・版
import { addRoute, addSettingsSection, getSettingsSections, getFilters } from '../core/registry.js';
import { h, btn, topbar, toast, fmtBytes } from '../core/ui.js';
import * as db from '../core/db.js';
import { getSettings, saveSettings } from '../core/settings.js';
import { loadCV, cvState } from '../scan/detect.js';
import { APP_VERSION, checkUpdate, applyUpdate } from '../core/update.js';

addSettingsSection({
  id: 'storage', order: 10,
  async render(el) {
    const info = await db.storageInfo();
    const mags = await db.listMagazines();
    const pages = mags.reduce((s, m) => s + m.pageOrder.length, 0);
    const pct = info.quota ? Math.min(100, (info.usage / info.quota) * 100) : 0;
    const persistLine = h('p', { class: 'small' });
    const drawPersist = (p) => persistLine.replaceChildren(p
      ? '✓ 消されにくい保存になっています'
      : h('span', null, '⚠ 容量が足りないときや、しばらく開かないと端末がデータを消すことがあります。 ',
        btn('消されにくくする', async () => { const ok = await db.requestPersist(); drawPersist(ok); if (!ok) toast('この環境では許可されませんでした。ホーム画面に追加して使うと消えにくくなります', 5000); }, { cls: 'small' })));
    drawPersist(info.persisted);
    el.append(h('div', { class: 'card' },
      h('h3', null, '保存しているデータ'),
      h('p', null, `${mags.length}冊・${pages}ページ　使用 ${fmtBytes(info.usage)}${info.quota ? ` / 上限 約${fmtBytes(info.quota)}` : ''}`),
      info.quota ? h('div', { class: 'meter' }, h('div', { style: { width: pct.toFixed(1) + '%' } })) : null,
      persistLine,
      h('p', { class: 'small muted' }, 'iPhone・iPad では Safari の「ホーム画面に追加」から開くと、7日間開かなくてもデータが消されません。大事な雑誌はバックアップも取っておいてください。')));
  },
});

addSettingsSection({
  id: 'quality', order: 20,
  async render(el) {
    const st = await getSettings();
    const seg = (key, opts) => {
      const wrap = h('div', { class: 'seg' });
      const drawSeg = () => wrap.replaceChildren(...opts.map(([v, l]) =>
        h('button', { type: 'button', class: st[key] === v ? 'on' : '', onclick: async () => { st[key] = v; await saveSettings({ [key]: v }); drawSeg(); } }, l)));
      drawSeg();
      return wrap;
    };
    const filterSel = h('select', { onchange: async () => { await saveSettings({ filter: filterSel.value }); toast('保存しました'); } },
      getFilters().map((f) => h('option', { value: f.id }, f.label)));
    filterSel.value = st.filter;
    el.append(h('div', { class: 'card' },
      h('h3', null, '取り込みの設定'),
      h('div', { class: 'field' }, h('span', null, '仕上がりの画質（大きいほど細かい文字まで読めるが容量が増える）'),
        seg('outMax', [[1600, '標準'], [2200, '高画質'], [3000, '最高']])),
      h('label', { class: 'field' }, h('span', null, '取り込み時の補正'), filterSel),
      h('div', { class: 'field' }, h('span', null, '元の写真を残す（あとで輪郭を合わせ直せる。容量は約2倍）'),
        seg('keepRaw', [[true, '残す'], [false, '残さない']])),
      h('p', { class: 'small muted' }, '変更はこれから取り込むページに使われます。')));
  },
});

addSettingsSection({
  id: 'engine', order: 40,
  async render(el) {
    const status = h('span');
    const draw = () => (status.textContent = { idle: '未読み込み', loading: '読み込み中…', ready: '準備済み', failed: '読み込み失敗' }[cvState] || cvState);
    draw();
    el.append(h('div', { class: 'card' },
      h('h3', null, '紙面の自動検出（補正エンジン）'),
      h('p', { class: 'small' }, '状態：', status),
      h('p', { class: 'small muted' }, '初回だけ約9MBを読み込みます。外出先で通信量を使いたくないときは、Wi‑Fi のある所で一度「準備する」を押しておくと、以後は端末に保存されたものを使います。'),
      btn('準備する', async () => { const p = loadCV(); draw(); try { await p; toast('準備できました'); } catch (e) { toast(e.message, 5000); } draw(); }, { cls: 'small' })));
  },
});

addSettingsSection({
  id: 'about', order: 90,
  render(el) {
    const line = h('p', { class: 'small' }, `版：${APP_VERSION}`);
    el.append(h('div', { class: 'card' },
      h('h3', null, 'このアプリについて'),
      line,
      btn('更新を確認', async () => {
        const v = await checkUpdate();
        if (v) line.replaceChildren(`版：${APP_VERSION} → 新しい版 ${v} があります `, btn('更新する', applyUpdate, { cls: 'primary small' }));
        else toast('最新の版です');
      }, { cls: 'small' }),
      h('p', { class: 'small muted' }, '撮影した雑誌は個人で楽しむ範囲で使ってください。記事を家族など身近な人以外へ送ると、著作権の問題になることがあります。')));
  },
});

addRoute(/^\/settings$/, async (root) => {
  const body = h('div', { class: 'settings' });
  root.append(topbar({ back: '#/', title: '設定' }), body);
  for (const sec of getSettingsSections()) {
    const el = h('div');
    body.append(el);
    try { await sec.render(el); } catch (e) { console.error(e); el.append(h('div', { class: 'card' }, `「${sec.id}」を表示できませんでした`)); }
  }
});
