// 端末ごとの設定（画質・既定の補正など）
import { getMeta, setMeta } from './db.js';

export const DEFAULTS = {
  rawMax: 3200,      // 元写真を保存する長辺(px)。補正し直しに使う
  outMax: 2200,      // 補正後ページの長辺(px)
  quality: 0.86,     // JPEG 品質
  filter: 'auto',    // 既定の補正
  keepRaw: true,     // 元写真を残す（容量は増えるが、あとで補正し直せる）
};

let cache;
export async function getSettings() {
  if (!cache) cache = { ...DEFAULTS, ...(await getMeta('settings', {})) };
  return cache;
}
export async function saveSettings(patch) {
  cache = { ...(await getSettings()), ...patch };
  await setMeta('settings', cache);
  return cache;
}
