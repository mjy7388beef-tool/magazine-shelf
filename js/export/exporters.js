// =====================================================================
// 書き出し：PDF・画像・印刷。共有（LINE・メール・AirDrop・ファイルに保存）は端末の共有シートで行う。
// 新しい書き出し方は addExporter で足す（例：ZIP、Googleドライブへ送る など）。
// items: [{ key: 画像のblobキー, name: ファイル名（拡張子なし）, no?: ページ番号 }]
// =====================================================================
import { addExporter, getExporters } from '../core/registry.js';
import { h, modal, sheet, busy, toast, fmtBytes, nextFrame } from '../core/ui.js';
import * as db from '../core/db.js';
import { buildPDF } from './pdf.js';

export const safeName = (s) => String(s).replace(/[\\/:*?"<>|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'magazine';

function rangeLabel(nums) {
  const s = [...new Set(nums)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(i === j ? `${s[i]}` : `${s[i]}-${s[j]}`);
    i = j;
  }
  return 'p' + out.join(',');
}

export function pageItems(magazine, pages) {
  const base = safeName([magazine.title, magazine.issue].filter(Boolean).join(' '));
  return pages.map((p) => {
    const no = magazine.pageOrder.indexOf(p.id) + 1;
    return { key: db.pageImgKey(p.id), name: `${base} p${no}`, no, base };
  });
}

function baseName(items, ctx) {
  if (ctx?.title) return safeName(ctx.title);
  const base = items[0]?.base || 'export';
  const nums = items.map((i) => i.no).filter(Boolean);
  if (ctx?.pages && ctx.magazine && ctx.pages.length === ctx.magazine.pageOrder.length) return base;
  return nums.length ? `${base} ${rangeLabel(nums)}` : base;
}

async function blobsOf(items) {
  const out = [];
  for (const it of items) {
    const b = await db.getBlob(it.key);
    if (b) out.push(b);
  }
  return out;
}

// ---------- 書き出し方 ----------
addExporter({
  id: 'pdf', label: 'PDF（読む・送る用）', desc: 'ページの形のまま1つのPDFに。iPad・Mac で読む、チャットで送る', icon: 'book', order: 10,
  async build(items, ctx) {
    const blob = await buildPDF(await blobsOf(items), { fit: 'image', title: baseName(items, ctx) });
    return { files: [new File([blob], baseName(items, ctx) + '.pdf', { type: 'application/pdf' })] };
  },
});
addExporter({
  id: 'pdf-a4', label: 'PDF（A4で印刷する用）', desc: 'A4用紙に余白つきで収めたPDF。コンビニ印刷などに', icon: 'print', order: 20,
  async build(items, ctx) {
    const blob = await buildPDF(await blobsOf(items), { fit: 'a4', title: baseName(items, ctx) });
    return { files: [new File([blob], baseName(items, ctx) + ' A4.pdf', { type: 'application/pdf' })] };
  },
});
addExporter({
  id: 'jpeg', label: '画像（JPEG）', desc: '1ページ＝1枚の画像。LINEで写真として送るときに', icon: 'image', order: 30,
  async build(items) {
    const blobs = await blobsOf(items);
    return { files: blobs.map((b, i) => new File([b], safeName(items[i].name) + '.jpg', { type: 'image/jpeg' })) };
  },
});
addExporter({
  id: 'print', label: '今すぐ印刷', desc: 'この端末から AirPrint などで印刷', icon: 'print', order: 40,
  async build(items) { return { print: true, items }; },
});

// ---------- 流れ：選ぶ → 作る → 共有/保存 ----------
export async function openExport(items, ctx = {}) {
  if (!items.length) return toast('ページが選ばれていません');
  const exps = getExporters(ctx);
  const id = await sheet(`${items.length}${ctx.unit || 'ページ'}を書き出す`, exps.map((e) => ({ id: e.id, label: e.label, desc: e.desc, icon: e.icon })));
  const exp = exps.find((e) => e.id === id);
  if (!exp) return;
  if (exp.id === 'print') return printItems(items);
  const b = busy('作成中…');
  let result;
  try {
    await nextFrame();
    result = await exp.build(items, ctx);
  } catch (e) {
    console.error(e);
    toast('書き出しに失敗しました：' + e.message, 5000);
    return;
  } finally { b.close(); }
  if (result.print) return printItems(result.items || items);
  if (result.files?.length) return shareFiles(result.files);
}

// iOS は「ボタンを押した直後」でないと共有シートを開けないので、
// ファイルを作り終えてから改めてボタンを押してもらう
export async function shareFiles(files) {
  const size = files.reduce((s, f) => s + f.size, 0);
  const canShare = !!navigator.canShare && navigator.canShare({ files });
  const label = files.length === 1 ? files[0].name : `${files.length}個のファイル`;
  const dl = () => {
    for (const f of files) {
      const a = h('a', { href: URL.createObjectURL(f), download: f.name });
      document.body.append(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
    }
  };
  await modal({
    title: '準備ができました',
    body: h('div', null,
      h('p', null, label),
      h('p', { class: 'muted small' }, fmtBytes(size) + (canShare ? '　「共有」から LINE・メール・AirDrop・「ファイルに保存」などを選べます' : ''))),
    actions: [
      { label: 'ダウンロード', run: () => { dl(); } },
      ...(canShare ? [{
        label: '共有', primary: true,
        run: async () => {
          try { await navigator.share({ files }); }
          catch (e) { if (e.name !== 'AbortError') { toast('共有できませんでした。ダウンロードを試してください'); return false; } }
        },
      }] : []),
    ],
  });
}

// 印刷：画像を印刷専用の領域に並べてから印刷画面を開く
export async function printItems(items) {
  const area = document.getElementById('print-area');
  const b = busy('印刷の準備中…');
  try {
    area.replaceChildren();
    for (const it of items) {
      const img = h('img', { alt: '' });
      img.src = it.url || (await db.blobURL(it.key));
      area.append(h('div', { class: 'pp' }, img));
    }
    await Promise.all([...area.querySelectorAll('img')].map((im) => im.decode().catch(() => {})));
  } finally { b.close(); }
  await modal({
    title: '印刷の準備ができました',
    body: `${items.length}枚を、用紙1枚に1ページずつ印刷します。`,
    actions: [
      { label: 'キャンセル', value: false },
      { label: '印刷する', primary: true, run: () => { window.print(); } },
    ],
  });
  // iOS は印刷画面が閉じるまで中身を参照するので、消すのは印刷後（または次回の準備時）
  addEventListener('afterprint', () => area.replaceChildren(), { once: true });
}
