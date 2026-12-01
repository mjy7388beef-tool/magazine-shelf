// JPEG 画像を並べた PDF を作る（外部ライブラリなし）
// fit: 'image' … ページ＝画像の形（画面で読む向け） / 'a4' … A4 用紙に余白つきで収める（印刷向け）

const enc = new TextEncoder();

// JPEG の SOF から幅・高さを読む
export function jpegSize(bytes) {
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8], comps: bytes[i + 9] };
    }
    i += 2 + len;
  }
  throw new Error('JPEG の大きさを読めませんでした');
}

function pdfText(s) {
  // UTF-16BE の16進文字列（日本語のタイトル用）
  let hex = 'FEFF';
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    if (cp > 0xffff) {
      const v = cp - 0x10000;
      hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
    } else hex += cp.toString(16).padStart(4, '0');
  }
  return `<${hex.toUpperCase()}>`;
}

export async function buildPDF(blobs, { fit = 'image', title = '' } = {}) {
  const parts = [];
  let offset = 0;
  const offsets = [];
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); offset += b.length; };
  const n = blobs.length;
  // 番号：1 カタログ, 2 ページ群, 3 情報, 以降 1ページにつき 3つ（ページ・画像・描画命令）
  const pageObj = (i) => 4 + i * 3;
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const obj = (num, body) => { offsets[num] = offset; push(`${num} 0 obj\n`); body(); push('\nendobj\n'); };

  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${blobs.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>`));
  obj(3, () => push(`<< /Title ${pdfText(title)} /Producer (Magazine Shelf) >>`));

  for (let i = 0; i < n; i++) {
    const bytes = new Uint8Array(await blobs[i].arrayBuffer());
    const { w, h, comps } = jpegSize(bytes);
    let PW, PH, dw, dh, dx, dy;
    if (fit === 'a4') {
      const land = w > h;
      PW = land ? 841.89 : 595.28; PH = land ? 595.28 : 841.89;
      const m = 22;
      const k = Math.min((PW - m * 2) / w, (PH - m * 2) / h);
      dw = w * k; dh = h * k; dx = (PW - dw) / 2; dy = (PH - dh) / 2;
    } else {
      PW = 595.28; PH = (595.28 * h) / w;
      dw = PW; dh = PH; dx = 0; dy = 0;
    }
    const p = pageObj(i), im = p + 1, ct = p + 2;
    const f = (v) => v.toFixed(2);
    obj(p, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PW)} ${f(PH)}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`));
    obj(im, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /${comps === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`);
      push(bytes);
      push('\nendstream');
    });
    const content = `q ${f(dw)} 0 0 ${f(dh)} ${f(dx)} ${f(dy)} cm /Im0 Do Q`;
    obj(ct, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  }

  const total = 4 + n * 3;
  const xref = offset;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
