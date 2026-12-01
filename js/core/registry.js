// =====================================================================
// 拡張ポイント（機能を後から足すための登録口）
// ---------------------------------------------------------------------
// 新しい機能は js/views/ か js/export/ にファイルを作り、ここの関数で
// 自分を登録し、js/features.js に import を1行足すだけで組み込まれる。
//
//   addRoute(/^\/foo\/([^/]+)$/, async (root, [id]) => { ...; return cleanup })
//   addAction('page' | 'magazine' | 'selection' | 'clipSelection' | 'shelf', {
//       id, label, icon, order, primary?, danger?, when?(ctx) => bool, run(ctx) })
//   addExporter({ id, label, desc, icon, order, build(items, ctx) => { files?, print? } })
//   addFilter({ id, label, order, apply(imageData) })
//   addSettingsSection({ id, order, render(el) })
//   on('page:saved', fn) / emit(...)   ← 将来のクラウド同期などはイベントを聞いて動く
// =====================================================================

const routes = [];
const actions = {};
const exporters = [];
const filters = [];
const settingsSections = [];
const listeners = new Map();

const byOrder = (a, b) => (a.order ?? 100) - (b.order ?? 100);

export function addRoute(pattern, view) {
  routes.push({ pattern, view });
}
export function matchRoute(path) {
  for (const r of routes) {
    const m = path.match(r.pattern);
    if (m) return { view: r.view, params: m.slice(1).map((v) => (v == null ? v : decodeURIComponent(v))) };
  }
  return null;
}

export function addAction(place, action) {
  (actions[place] ||= []).push(action);
  actions[place].sort(byOrder);
}
export function getActions(place, ctx) {
  return (actions[place] || []).filter((a) => !a.when || a.when(ctx));
}

export function addExporter(e) {
  exporters.push(e);
  exporters.sort(byOrder);
}
export function getExporters(ctx) {
  return exporters.filter((e) => !e.when || e.when(ctx));
}

export function addFilter(f) {
  filters.push(f);
  filters.sort(byOrder);
}
export function getFilters() {
  return filters;
}
export function getFilter(id) {
  return filters.find((f) => f.id === id) || filters[0];
}

export function addSettingsSection(s) {
  settingsSections.push(s);
  settingsSections.sort(byOrder);
}
export function getSettingsSections() {
  return settingsSections;
}

export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}
export function emit(evt, data) {
  for (const fn of listeners.get(evt) || []) {
    try { fn(data); } catch (e) { console.error(evt, e); }
  }
}
