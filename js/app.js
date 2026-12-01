// 起動・画面の切り替え・更新の確認
import './features.js';
import { matchRoute } from './core/registry.js';
import { h } from './core/ui.js';
import { checkUpdate } from './core/update.js';

const root = document.getElementById('app');
let cleanup = null;
let seq = 0;

async function route() {
  const my = ++seq;
  const path = location.hash.replace(/^#/, '') || '/';
  const m = matchRoute(path) || matchRoute('/');
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  root.replaceChildren();
  window.scrollTo(0, 0);
  try {
    const c = await m.view(root, m.params);
    if (my !== seq) { if (typeof c === 'function') c(); return; }
    if (typeof c === 'function') cleanup = c;
  } catch (e) {
    console.error(e);
    if (my !== seq) return;
    root.replaceChildren(h('div', { class: 'empty' },
      h('p', null, 'エラーが起きました：' + (e.message || e)),
      h('p', null, h('a', { href: '#/' }, '本棚へ戻る'))));
  }
}
window.addEventListener('hashchange', route);
route();

// ---------- オフライン対応 ----------
const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
if ('serviceWorker' in navigator && secure) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}

// ---------- 更新の確認 ----------
setTimeout(checkUpdate, 2500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
