// =====================================================================
// バックアップ：雑誌を1つのファイル（.zip）に書き出し／読み込み。
// 別の端末（iPad・Mac）へ移す手段にもなる：iPhone で書き出して「ファイルに保存」→ iCloud Drive、
// iPad/Mac でこのアプリを開いて「バックアップから読み込む」。
// =====================================================================
import { addAction, addSettingsSection } from '../core/registry.js';
import { h, btn, busy, toast, modal, pickFiles } from '../core/ui.js';
import * as db from '../core/db.js';
import { buildZip, readZip } from './zip.js';
import { shareFiles, safeName } from './exporters.js';

const MANIFEST = 'magazine-shelf.json';
const zipName = (key) => 'blobs/' + key.replace(/[^a-zA-Z0-9_-]/g, '_') + '.jpg';

export async function exportBackup(magIds, title) {
  const b = busy('バックアップを作成中…');
  try {
    const mags = [];
    const blobMap = {};
    const entries = [];
    for (const id of magIds) {
      const dump = await db.dumpMagazine(id);
      if (!dump.magazine) continue;
      mags.push(dump);
      const keys = [];
      for (const p of dump.pages) keys.push(p.rawKey, db.pageImgKey(p.id), db.pageThumbKey(p.id));
      for (const c of dump.clips) keys.push(db.clipImgKey(c.id), db.clipThumbKey(c.id));
      for (const k of new Set(keys.filter(Boolean))) {
        if (blobMap[zipName(k)]) continue;
        const blob = await db.getBlob(k);
        if (!blob) continue;
        blobMap[zipName(k)] = k;
        entries.push({ name: zipName(k), data: blob });
      }
    }
    const manifest = { app: 'magazine-shelf', format: 1, exportedAt: new Date().toISOString(), magazines: mags, blobs: blobMap };
    entries.unshift({ name: MANIFEST, data: JSON.stringify(manifest) });
    const zip = await buildZip(entries, (i, n) => b.set(`バックアップを作成中… ${i} / ${n}`));
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    b.close();
    await shareFiles([new File([zip], `${safeName(title)} バックアップ ${stamp}.zip`, { type: 'application/zip' })]);
  } catch (e) {
    console.error(e);
    toast('バックアップに失敗しました：' + e.message, 5000);
  } finally { b.close(); }
}

export async function importBackup(file) {
  if (!file) [file] = await pickFiles({ accept: '.zip,application/zip', multiple: false });
  if (!file) return 0;
  const b = busy('読み込み中…');
  try {
    const files = await readZip(file);
    const mf = files.get(MANIFEST);
    if (!mf) throw new Error('このアプリのバックアップではありません');
    const manifest = JSON.parse(await mf.text());
    const existing = new Set((await db.listMagazines()).map((m) => m.id));
    const dup = manifest.magazines.filter((m) => existing.has(m.magazine.id));
    let overwrite = true;
    if (dup.length) {
      b.close();
      const ans = await modal({
        title: '同じ雑誌があります',
        body: `${dup.map((d) => `「${d.magazine.title}」`).join('')} はすでに本棚にあります。バックアップの内容で置き換えますか？`,
        actions: [{ label: 'キャンセル', value: null }, { label: '飛ばす', value: 'skip' }, { label: '置き換える', value: 'replace', primary: true, danger: true }],
      });
      if (!ans) return 0;
      overwrite = ans === 'replace';
    }
    const b2 = busy('読み込み中…');
    try {
      let n = 0;
      for (const m of manifest.magazines) {
        if (existing.has(m.magazine.id)) {
          if (!overwrite) continue;
          await db.deleteMagazine(m.magazine.id);
        }
        const blobs = new Map();
        const keys = [];
        for (const p of m.pages) keys.push(p.rawKey, db.pageImgKey(p.id), db.pageThumbKey(p.id));
        for (const c of m.clips) keys.push(db.clipImgKey(c.id), db.clipThumbKey(c.id));
        for (const k of keys) {
          if (!k) continue;
          const f = files.get(zipName(k));
          // IndexedDB には型付きで入れたいので作り直す（slice は型が空になる）
          if (f) blobs.set(k, new Blob([f], { type: 'image/jpeg' }));
        }
        await db.restoreMagazine(m, blobs);
        n++;
        b2.set(`読み込み中… ${n} / ${manifest.magazines.length}`);
      }
      toast(`${n}冊を読み込みました`);
      return n;
    } finally { b2.close(); }
  } catch (e) {
    console.error(e);
    toast('読み込めませんでした：' + e.message, 5000);
    return 0;
  } finally { b.close(); }
}

addAction('magazine', {
  id: 'backup', label: 'バックアップを書き出す', icon: 'download', order: 50,
  run: (ctx) => exportBackup([ctx.magazine.id], [ctx.magazine.title, ctx.magazine.issue].filter(Boolean).join(' ')),
});

addSettingsSection({
  id: 'backup', order: 30,
  async render(el) {
    const mags = await db.listMagazines();
    el.append(h('div', { class: 'card' },
      h('h3', null, 'バックアップ・別の端末へ移す'),
      h('p', { class: 'small muted' }, 'データはこの端末の中にだけ保存されています。書き出したファイルを「ファイルに保存」→ iCloud Drive に置けば、iPad や Mac でこのアプリを開いて読み込めます。'),
      h('div', { class: 'toolbar', style: { padding: '6px 0 0' } },
        btn(`すべて書き出す（${mags.length}冊）`, () => exportBackup(mags.map((m) => m.id), '雑誌本棚 すべて'), { icon: 'download', disabled: !mags.length }),
        btn('バックアップから読み込む', async () => { if (await importBackup()) location.hash = '#/'; }, { icon: 'upload' }))));
  },
});

