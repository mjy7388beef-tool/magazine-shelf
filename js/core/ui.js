// 画面部品（要素づくり・アイコン・ダイアログ・通知・処理中表示）

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let deferredValue;
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') deferredValue = v;
      else if (k === 'checked' || k === 'disabled' || k === 'multiple' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  if (deferredValue !== undefined) el.value = deferredValue;
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid) el.append(kid);
  return el;
}

// 線で描くシンプルなアイコン（24x24）
const ICONS = {
  back: 'M15 18l-6-6 6-6',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  image: 'M4 4h16v16H4z M4 16l5-5 4 4 3-3 4 4 M15.5 8.5h.01',
  select: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M8 12l3 3 5-6',
  check: 'M5 12l5 5 9-10',
  share: 'M12 3v12 M7 8l5-5 5 5 M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6',
  print: 'M7 9V3h10v6 M7 18H5a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2 M7 14h10v7H7z',
  crop: 'M6 2v14a2 2 0 0 0 2 2h14 M18 22V8a2 2 0 0 0-2-2H2',
  wand: 'M15 4V2 M15 10V8 M11 6h2 M17 6h2 M18.5 2.5l-1 1 M12.5 8.5l-1 1 M3 21l11-11 1 1L4 22z',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  more: 'M4 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0 M10.8 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0 M17.6 12a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
  plus: 'M12 5v14 M5 12h14',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M20 4L8.1 15.9 M14.5 14.5L20 20 M8.1 8.1L12 12',
  x: 'M6 6l12 12 M18 6L6 18',
  rotate: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M21 21l-4.3-4.3',
  download: 'M12 3v12 M7 10l5 5 5-5 M5 21h14',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  left: 'M15 18l-6-6 6-6',
  right: 'M9 18l6-6-6-6',
  spread: 'M2 5h8a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H2z M22 5h-8a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h8z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  auto: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 6v6l4 2',
  flatten: 'M3 7c6-4 12 4 18 0 M3 17h18',
  full: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  upload: 'M12 21V9 M7 14l5-5 5 5 M5 3h14',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 16v-4 M12 8h.01',
  edit: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
  split: 'M12 3v18 M4 5h5v14H4z M15 5h5v14h-5z',
};
export function icon(name) {
  const svg = s('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  svg.append(s('path', { d: ICONS[name] || ICONS.info }));
  return svg;
}

export function btn(label, onclick, { icon: ic, cls = '', title, disabled } = {}) {
  return h('button', { class: 'btn ' + cls, onclick, title: title || (cls.includes('icon') ? label : null), 'aria-label': label, disabled, type: 'button' },
    ic && icon(ic), cls.includes('icon') ? null : label);
}

export function topbar({ back, title, sub, right = [], brand = false }) {
  return h('header', { class: 'topbar' },
    back && btn('戻る', typeof back === 'function' ? back : () => (location.hash = back), { icon: 'back', cls: 'icon ghost' }),
    h('div', { class: 'title' }, h('h1', { class: brand ? 'brand' : null }, title), sub && h('div', { class: 'sub' }, sub)),
    right);
}

let toastTimer;
export function toast(msg, ms = 2600) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), ms);
}

// actions: [{label, value, primary, danger, run?: async () => false で閉じない}]
export function modal({ title, body, actions = [{ label: '閉じる', value: null }], dismissValue = null, onOpen }) {
  return new Promise((resolve) => {
    let done = false;
    const close = (v) => {
      if (done) return;
      done = true;
      back.remove();
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const bodyEl = typeof body === 'string' ? h('p', null, body) : body;
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
      title && h('h2', null, title),
      bodyEl,
      actions.length > 0 && h('div', { class: 'modal-actions' }, actions.map((a) =>
        h('button', {
          type: 'button',
          class: 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : ''),
          onclick: async (e) => {
            if (a.run) {
              const r = await a.run(e);
              if (r === false) return;
              if (r !== undefined && a.value === undefined) return close(r);
            }
            close(a.value);
          },
        }, a.label))));
    const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(dismissValue); } }, box);
    const onKey = (e) => { if (e.key === 'Escape') close(dismissValue); };
    document.addEventListener('keydown', onKey);
    document.body.append(back);
    onOpen?.(box, close);
  });
}

export function confirmDialog(message, { ok = 'OK', danger = false, title } = {}) {
  return modal({
    title, body: message, dismissValue: false,
    actions: [{ label: 'キャンセル', value: false }, { label: ok, value: true, primary: true, danger }],
  });
}

// 下から出る選択肢。items: [{id, label, desc, icon, primary, danger}]
export function sheet(title, items) {
  return modal({
    title,
    body: h('div', { class: 'sheet-list' }, items.map((it) =>
      h('button', {
        type: 'button', class: 'btn' + (it.primary ? ' primary' : '') + (it.danger ? ' danger' : ''),
        onclick: () => it._close(it.id),
      }, it.icon && icon(it.icon), h('span', { class: 'lbl' }, it.label, it.desc && h('span', { class: 'desc' }, it.desc))))),
    actions: [{ label: 'キャンセル', value: null }],
    onOpen: (box, close) => items.forEach((it) => (it._close = close)),
  });
}

export function busy(text) {
  const label = h('div', null, text);
  const el = h('div', { class: 'busy' }, h('div', { class: 'box' }, h('div', { class: 'spinner' }), label));
  document.body.append(el);
  return {
    set(t) { label.textContent = t; },
    close() { el.remove(); },
  };
}

// 画面の再描画が追いつくのを待つ（重い処理の前に「処理中」を見せるため）
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

export function fmtBytes(n) {
  if (!n && n !== 0) return '-';
  if (n < 1024) return n + ' B';
  if (n < 1024 ** 2) return (n / 1024).toFixed(0) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(1) + ' MB';
  return (n / 1024 ** 3).toFixed(2) + ' GB';
}

export function pickFiles({ accept = 'image/*', multiple = true } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: { position: 'fixed', left: '-9999px' } });
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    // キャンセル（Safari 16.4+/Chrome 113+）。iOS は写真の変換に時間がかかるので focus での判定はしない
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}
