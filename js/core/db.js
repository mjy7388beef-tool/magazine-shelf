// =====================================================================
// データ保存（端末内の IndexedDB）
// ---------------------------------------------------------------------
// magazines : { id, title, issue, tags[], binding:'left'|'right', pageOrder:[pageId], coverPageId, createdAt, updatedAt }
// pages     : { id, magazineId, rawKey, geometry, filter, rotation, split:'none'|'left'|'right', needsReview, w, h, createdAt, updatedAt }
// clips     : { id, magazineId, pageId, rect:{x,y,w,h}(0〜1), memo, w, h, createdAt }
// blobs     : キー → Blob   （画像本体。一覧の読み込みを軽くするため記録と分けている）
//             raw:{id}      … 元の写真（補正し直しに使う。見開き分割した2ページで共有することがある）
//             p:{id}:img    … 補正済みのページ画像
//             p:{id}:thumb  … 一覧用の小さい画像
//             c:{id}:img / c:{id}:thumb … 切り抜き
// meta      : キー → 値（設定など）
//
// 版を上げるときは DB_VER を増やし、onupgradeneeded に「oldVersion < 新版」の移行を足す。
// =====================================================================
import { emit } from './registry.js';

const DB_NAME = 'magazine-shelf';
const DB_VER = 1;
let dbPromise;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (e.oldVersion < 1) {
        db.createObjectStore('magazines', { keyPath: 'id' });
        db.createObjectStore('pages', { keyPath: 'id' }).createIndex('magazineId', 'magazineId');
        db.createObjectStore('clips', { keyPath: 'id' }).createIndex('magazineId', 'magazineId');
        db.createObjectStore('blobs');
        db.createObjectStore('meta');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => console.warn('DB upgrade blocked');
  });
  return dbPromise;
}

const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

// Safari は取引の途中で IndexedDB 以外の await をすると自動確定してしまう。
// fn の中では同期的に要求を出すだけにし、Blob などは事前に用意しておくこと。
async function tx(stores, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('保存が中断されました（容量不足の可能性）'));
    const os = Object.fromEntries([].concat(stores).map((n) => [n, t.objectStore(n)]));
    Promise.resolve(fn(os, t)).then((r) => { result = r; }, (e) => { try { t.abort(); } catch {} reject(e); });
  });
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ---------- 画像の一時URL（表示用。差し替え時に破棄する） ----------
const urlCache = new Map();
export async function blobURL(key) {
  if (urlCache.has(key)) return urlCache.get(key);
  const b = await getBlob(key);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  urlCache.set(key, u);
  return u;
}
function dropURL(key) {
  const u = urlCache.get(key);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(key); }
}

// ---------- blobs ----------
export async function getBlob(key) {
  return tx('blobs', 'readonly', (s) => reqP(s.blobs.get(key)));
}
export const pageImgKey = (id) => `p:${id}:img`;
export const pageThumbKey = (id) => `p:${id}:thumb`;
export const clipImgKey = (id) => `c:${id}:img`;
export const clipThumbKey = (id) => `c:${id}:thumb`;

// ---------- meta ----------
export async function getMeta(key, fallback) {
  const v = await tx('meta', 'readonly', (s) => reqP(s.meta.get(key)));
  return v === undefined ? fallback : v;
}
export async function setMeta(key, value) {
  await tx('meta', 'readwrite', (s) => { s.meta.put(value, key); });
}

// ---------- magazines ----------
export async function listMagazines() {
  const all = await tx('magazines', 'readonly', (s) => reqP(s.magazines.getAll()));
  return all.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
export async function getMagazine(id) {
  return tx('magazines', 'readonly', (s) => reqP(s.magazines.get(id)));
}
export async function createMagazine({ title, issue = '', tags = [], binding = 'left' }) {
  const now = Date.now();
  const m = { id: uid(), title, issue, tags, binding, pageOrder: [], coverPageId: null, createdAt: now, updatedAt: now };
  await tx('magazines', 'readwrite', (s) => { s.magazines.put(m); });
  emit('magazine:saved', m);
  return m;
}
export async function updateMagazine(id, patch) {
  const m = await tx('magazines', 'readwrite', async (s) => {
    const cur = await reqP(s.magazines.get(id));
    if (!cur) throw new Error('雑誌が見つかりません');
    const next = { ...cur, ...patch, updatedAt: Date.now() };
    s.magazines.put(next);
    return next;
  });
  emit('magazine:saved', m);
  return m;
}
export async function deleteMagazine(id) {
  const pages = await getPagesRaw(id);
  const clips = await listClips(id);
  const keys = [];
  for (const p of pages) keys.push(pageImgKey(p.id), pageThumbKey(p.id), p.rawKey);
  for (const c of clips) keys.push(clipImgKey(c.id), clipThumbKey(c.id));
  await tx(['magazines', 'pages', 'clips', 'blobs'], 'readwrite', (s) => {
    s.magazines.delete(id);
    for (const p of pages) s.pages.delete(p.id);
    for (const c of clips) s.clips.delete(c.id);
    for (const k of new Set(keys)) if (k) s.blobs.delete(k);
  });
  keys.forEach(dropURL);
  emit('magazine:deleted', { id });
}

// ---------- pages ----------
async function getPagesRaw(magazineId) {
  return tx('pages', 'readonly', (s) => reqP(s.pages.index('magazineId').getAll(magazineId)));
}
// 雑誌のページを並び順どおりに返す
export async function getPages(magazineId) {
  const [m, pages] = await Promise.all([getMagazine(magazineId), getPagesRaw(magazineId)]);
  if (!m) return [];
  const map = new Map(pages.map((p) => [p.id, p]));
  const ordered = m.pageOrder.map((id) => map.get(id)).filter(Boolean);
  // 並び順に載っていないページ（中断などで発生しうる）は末尾に足す
  for (const p of pages) if (!m.pageOrder.includes(p.id)) ordered.push(p);
  return ordered;
}
export async function getPage(id) {
  return tx('pages', 'readonly', (s) => reqP(s.pages.get(id)));
}

// ページを追加。entries: [{ page, img:Blob, thumb:Blob }]、raw: { key, blob }（新しい元写真のときだけ）
// afterPageId を渡すとその直後に、無ければ末尾に入れる
export async function addPages(magazineId, entries, { raw, afterPageId } = {}) {
  const now = Date.now();
  const pages = await tx(['magazines', 'pages', 'blobs'], 'readwrite', async (s) => {
    const m = await reqP(s.magazines.get(magazineId));
    if (!m) throw new Error('雑誌が見つかりません');
    if (raw) s.blobs.put(raw.blob, raw.key);
    const ids = [];
    const out = [];
    for (const e of entries) {
      const p = { createdAt: now, updatedAt: now, ...e.page, magazineId };
      s.pages.put(p);
      s.blobs.put(e.img, pageImgKey(p.id));
      s.blobs.put(e.thumb, pageThumbKey(p.id));
      ids.push(p.id);
      out.push(p);
    }
    const order = m.pageOrder.slice();
    const at = afterPageId ? order.indexOf(afterPageId) : -1;
    if (at >= 0) order.splice(at + 1, 0, ...ids); else order.push(...ids);
    s.magazines.put({ ...m, pageOrder: order, coverPageId: m.coverPageId || order[0], updatedAt: now });
    return out;
  });
  for (const p of pages) emit('page:saved', p);
  return pages;
}

// 補正し直したページの保存
export async function updatePage(page, { img, thumb } = {}) {
  const next = { ...page, updatedAt: Date.now() };
  await tx(['pages', 'blobs', 'magazines'], 'readwrite', async (s) => {
    s.pages.put(next);
    if (img) s.blobs.put(img, pageImgKey(page.id));
    if (thumb) s.blobs.put(thumb, pageThumbKey(page.id));
    const m = await reqP(s.magazines.get(page.magazineId));
    if (m) s.magazines.put({ ...m, updatedAt: Date.now() });
  });
  if (img) dropURL(pageImgKey(page.id));
  if (thumb) dropURL(pageThumbKey(page.id));
  emit('page:saved', next);
  return next;
}

export async function setPageOrder(magazineId, order) {
  return updateMagazine(magazineId, { pageOrder: order });
}

export async function deletePages(magazineId, ids) {
  const all = await getPagesRaw(magazineId);
  const del = new Set(ids);
  const removed = all.filter((p) => del.has(p.id));
  const stillUsedRaw = new Set(all.filter((p) => !del.has(p.id)).map((p) => p.rawKey));
  const keys = [];
  for (const p of removed) {
    keys.push(pageImgKey(p.id), pageThumbKey(p.id));
    if (p.rawKey && !stillUsedRaw.has(p.rawKey)) keys.push(p.rawKey);
  }
  await tx(['magazines', 'pages', 'blobs'], 'readwrite', async (s) => {
    for (const p of removed) s.pages.delete(p.id);
    for (const k of new Set(keys)) s.blobs.delete(k);
    const m = await reqP(s.magazines.get(magazineId));
    if (m) {
      const order = m.pageOrder.filter((id) => !del.has(id));
      const cover = del.has(m.coverPageId) ? order[0] || null : m.coverPageId;
      s.magazines.put({ ...m, pageOrder: order, coverPageId: cover, updatedAt: Date.now() });
    }
  });
  keys.forEach(dropURL);
  emit('pages:deleted', { magazineId, ids });
}

// ---------- clips ----------
export async function listClips(magazineId) {
  const all = await tx('clips', 'readonly', (s) =>
    reqP(magazineId ? s.clips.index('magazineId').getAll(magazineId) : s.clips.getAll()));
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
export async function addClip(clip, { img, thumb }) {
  const c = { id: uid(), createdAt: Date.now(), ...clip };
  await tx(['clips', 'blobs'], 'readwrite', (s) => {
    s.clips.put(c);
    s.blobs.put(img, clipImgKey(c.id));
    s.blobs.put(thumb, clipThumbKey(c.id));
  });
  emit('clip:saved', c);
  return c;
}
export async function updateClip(c) {
  await tx('clips', 'readwrite', (s) => { s.clips.put(c); });
  emit('clip:saved', c);
}
export async function deleteClips(ids) {
  await tx(['clips', 'blobs'], 'readwrite', (s) => {
    for (const id of ids) {
      s.clips.delete(id);
      s.blobs.delete(clipImgKey(id));
      s.blobs.delete(clipThumbKey(id));
    }
  });
  ids.forEach((id) => { dropURL(clipImgKey(id)); dropURL(clipThumbKey(id)); });
  emit('clips:deleted', { ids });
}

// ---------- バックアップ用：まるごと読み書き ----------
export async function dumpMagazine(id) {
  const m = await getMagazine(id);
  const pages = await getPagesRaw(id);
  const clips = await listClips(id);
  return { magazine: m, pages, clips };
}
export async function restoreMagazine({ magazine, pages, clips }, blobs /* Map key→Blob */) {
  await tx(['magazines', 'pages', 'clips', 'blobs'], 'readwrite', (s) => {
    s.magazines.put(magazine);
    for (const p of pages) s.pages.put(p);
    for (const c of clips) s.clips.put(c);
    for (const [k, b] of blobs) s.blobs.put(b, k);
  });
  for (const k of blobs.keys()) dropURL(k);
  emit('magazine:saved', magazine);
}

// ---------- 容量 ----------
export async function storageInfo() {
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : {};
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  return { usage: est.usage, quota: est.quota, persisted };
}
export async function requestPersist() {
  if (!navigator.storage?.persist) return false;
  return navigator.storage.persist();
}
