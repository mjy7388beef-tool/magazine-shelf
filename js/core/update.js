// 更新の確認（ホーム画面に追加したアプリは古いまま残りやすいので自分で確かめる）
import { emit } from './registry.js';

export const APP_VERSION = self.APP_VERSION;
export let latestVersion = null;

export async function checkUpdate() {
  try {
    const res = await fetch('version.js?t=' + Date.now(), { cache: 'no-store' });
    const m = (await res.text()).match(/APP_VERSION\s*=\s*'([^']+)'/);
    if (m && m[1] !== APP_VERSION) {
      latestVersion = m[1];
      emit('update:available', m[1]);
      return m[1];
    }
  } catch {}
  return null;
}

// 新しい版を読み込み直す（オフライン用キャッシュも捨てる）
export async function applyUpdate() {
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
    await Promise.all(regs.map((r) => r.update().catch(() => {})));
    for (const k of await caches.keys()) if (k.startsWith('magshelf-shell-')) await caches.delete(k);
  } catch {}
  location.reload();
}
