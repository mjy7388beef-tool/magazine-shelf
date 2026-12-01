// =====================================================================
// 写真（撮影 or 手持ちの写真）を雑誌のページとして取り込む
// 撮影中も止まらないよう、順番待ちの列で1枚ずつ処理する。
// =====================================================================
import { autoGeometry, renderParts } from './pipeline.js';
import { getSettings } from '../core/settings.js';
import { addPages, uid } from '../core/db.js';
import { blobToCanvas, toCanvas, canvasToBlob, thumbBlob, freeCanvas } from '../core/images.js';

// source: Blob/File または canvas。spread=true なら見開きとして左右2ページにする
export async function ingest(magazine, source, { spread = false, afterPageId } = {}) {
  const st = await getSettings();
  let raw, ownRaw = true;
  if (source instanceof Blob) raw = await blobToCanvas(source, st.rawMax);
  else if (Math.max(source.width, source.height) > st.rawMax) raw = toCanvas(source, st.rawMax);
  else { raw = source; ownRaw = false; }
  try {
    const auto = await autoGeometry(raw);
    const rawKey = 'raw:' + uid();
    const rawBlob = st.keepRaw ? await canvasToBlob(raw, 'image/jpeg', 0.9) : null;
    // 左綴じ（横書き）は左ページが先、右綴じ（縦書き）は右ページが先
    const parts = spread ? (magazine.binding === 'right' ? ['right', 'left'] : ['left', 'right']) : ['none'];
    const opts = { geometry: auto.geometry, filter: st.filter, rotation: 0 };
    const canvases = renderParts(raw, opts, parts, st);
    const entries = [];
    for (let i = 0; i < canvases.length; i++) {
      const c = canvases[i];
      entries.push({
        page: {
          id: uid(), rawKey: rawBlob ? rawKey : null,
          geometry: auto.geometry, filter: st.filter, rotation: 0, split: parts[i],
          needsReview: !auto.detected, w: c.width, h: c.height,
        },
        img: await canvasToBlob(c, 'image/jpeg', st.quality),
        thumb: await thumbBlob(c),
      });
      freeCanvas(c);
    }
    return await addPages(magazine.id, entries, { raw: rawBlob ? { key: rawKey, blob: rawBlob } : null, afterPageId });
  } finally {
    if (ownRaw) freeCanvas(raw);
  }
}

// 順番待ちの列。onChange(pending) で残り枚数を知らせる
export function createQueue(magazine, { onChange, onDone, onError } = {}) {
  const jobs = [];
  let running = false;
  let idle = Promise.resolve();
  let resolveIdle = null;
  const notify = () => onChange?.(jobs.length + (running ? 1 : 0));
  async function run() {
    if (running) return;
    running = true;
    idle = new Promise((r) => (resolveIdle = r));
    while (jobs.length) {
      const job = jobs.shift();
      notify();
      try {
        const pages = await ingest(magazine, job.source, job.opts);
        onDone?.(pages, job);
      } catch (e) {
        console.error(e);
        onError?.(e, job);
      } finally {
        if (job.source && job.source.getContext) freeCanvas(job.source);
      }
    }
    running = false;
    notify();
    resolveIdle?.();
  }
  return {
    push(source, opts) { jobs.push({ source, opts }); notify(); run(); },
    get pending() { return jobs.length + (running ? 1 : 0); },
    whenIdle() { return running || jobs.length ? idle : Promise.resolve(); },
  };
}
