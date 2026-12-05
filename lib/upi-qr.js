// UPI helpers for rent (rent.js, docs/rent-api.md): read a UPI QR image, check a UPI ID, build a upi://pay link.
// Pure JS, nothing downloaded: PNG is decoded here on node's zlib, the QR itself by jsQR (vendored, Apache-2.0,
// public/vendor/jsqr/). JPEG and WebP are not decoded on the server; the web app reads those in the browser with
// the same jsQR and fills the UPI ID before saving, and otherwise the owner types it.
const zlib = require('zlib');

let jsQR = null;
const loadJsQR = () => jsQR || (jsQR = require('../public/vendor/jsqr/jsQR.js'));

// A UPI ID (VPA) is name@handle. 3 to 50 characters. Bank account + IFSC addresses (<account>@<ifsc>.ifsc.npci)
// are refused: the portal never stores or shows bank account or IFSC numbers.
const VPA_RE = /^[a-z0-9][a-z0-9._-]{0,44}@[a-z][a-z0-9.]{1,29}$/;
const normVpa = v => String(v == null ? '' : v).trim().toLowerCase();
const vpaProblem = v => {
  const s = normVpa(v);
  if (!s) return 'Type the UPI ID, for example name@okaxis';
  if (s.length < 3 || s.length > 50 || !VPA_RE.test(s)) return 'A UPI ID looks like name@bank (3 to 50 letters, digits, dots or dashes)';
  if (/\.ifsc\.npci$/.test(s) || /^\d{11,18}@/.test(s)) return 'Use your UPI ID, not a bank account number or IFSC';
  return null;
};
const validVpa = v => !vpaProblem(v);
// ow***@okaxis: enough for the committee to see a payee is set, not enough to pay it.
const maskVpa = v => { const [n, h] = normVpa(v).split('@'); return h ? `${n.slice(0, 2)}${'*'.repeat(Math.max(3, n.length - 2))}@${h}` : ''; };

// upi://pay?pa=..&pn=..&am=..  -> { pa, pn, am, tn, cu } (lower-case keys), or null if it is not a UPI pay link.
function parseUpi(text) {
  const s = String(text || '').trim();
  const m = /^upi:\/\/pay\?(.*)$/i.exec(s);
  if (!m) return null;
  const out = {};
  for (const part of m[1].split('&')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).toLowerCase();
    let v = part.slice(i + 1).replace(/\+/g, ' ');
    try { v = decodeURIComponent(v); } catch { /* keep it raw */ }
    if (!(k in out)) out[k] = v.trim();
  }
  return out.pa ? out : null;
}

// The link every client opens or shows as a QR. '@' stays readable in pa (some UPI apps do not decode %40).
const enc = v => encodeURIComponent(String(v)).replace(/%40/g, '@');
const upiLink = ({ vpa, name, amount, note }) =>
  `upi://pay?pa=${enc(normVpa(vpa))}&pn=${enc(name || '')}&am=${Number(amount).toFixed(2)}&cu=INR&tn=${enc(note || '')}`;

// ---- PNG -> grey pixels (8/16-bit and 1/2/4-bit palette or grey, alpha over white). Interlaced PNGs: null.
function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let p = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0, palette = null, trns = null;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; type = d[9]; interlace = d[12]; }
    else if (t === 'PLTE') palette = d;
    else if (t === 'tRNS') trns = d;
    else if (t === 'IDAT') idat.push(d);
    else if (t === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!w || !h || !ch || interlace || w * h > 40e6 || ![1, 2, 4, 8, 16].includes(depth) || (type === 3 && !palette)) return null;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bitsPx = ch * depth, stride = Math.ceil((w * bitsPx) / 8), bpp = Math.max(1, bitsPx >> 3);
  if (raw.length < (stride + 1) * h) return null;
  const cur = Buffer.alloc(stride), prev = Buffer.alloc(stride), grey = new Uint8Array(w * h);
  const sample = (row, i) => { // i-th sample of a row, scaled to 0..255 (palette: the index)
    if (depth === 8) return row[i];
    if (depth === 16) return row[i * 2];
    const bit = i * depth, v = (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    return type === 3 ? v : Math.round((v * 255) / ((1 << depth) - 1));
  };
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1), f = raw[o];
    for (let i = 0; i < stride; i++) {
      const x = raw[o + 1 + i], a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v;
      if (f === 0) v = x; else if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      let r, g, bl, al = 255;
      if (type === 3) { const k = sample(cur, x); r = palette[k * 3]; g = palette[k * 3 + 1]; bl = palette[k * 3 + 2]; if (trns && k < trns.length) al = trns[k]; }
      else if (type === 0 || type === 4) { r = g = bl = sample(cur, x * ch); if (type === 4) al = sample(cur, x * ch + 1); }
      else { r = sample(cur, x * ch); g = sample(cur, x * ch + 1); bl = sample(cur, x * ch + 2); if (type === 6) al = sample(cur, x * ch + 3); }
      const lum = (r * 299 + g * 587 + bl * 114) / 1000;
      grey[y * w + x] = Math.round((lum * al + 255 * (255 - al)) / 255);
    }
    cur.copy(prev);
  }
  return { width: w, height: h, grey };
}

// Grey pixels -> RGBA for jsQR, shrunk (box average) so a big photo still decodes quickly.
function toRgba({ width, height, grey }, maxPx = 1.2e6) {
  const k = Math.max(1, Math.ceil(Math.sqrt((width * height) / maxPx)));
  const w = Math.floor(width / k) || 1, h = Math.floor(height / k) || 1, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) s += grey[(y * k + dy) * width + x * k + dx];
    const v = Math.round(s / (k * k)), i = (y * w + x) * 4;
    out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

// QR text in an uploaded image, or null (not a PNG, no QR, unreadable). Never throws.
function readQr(buf) {
  try {
    const img = decodePng(buf);
    if (!img) return null;
    const { data, width, height } = toRgba(img);
    const r = loadJsQR()(data, width, height);
    return r && r.data ? String(r.data) : null;
  } catch { return null; }
}

// ---- QR code -> PNG (demo data and tests): uses the vendored generator (public/vendor/qr/qrcode.js, MIT).
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
function greyPng(w, h, px) { // px(x, y) -> 0..255
  const rows = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rows[y * (w + 1) + 1 + x] = px(x, y);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
function qrPng(text, scale = 6, margin = 4) {
  const qrcode = require('../public/vendor/qr/qrcode.js');
  const qr = qrcode(0, 'M'); qr.addData(String(text)); qr.make();
  const n = qr.getModuleCount(), size = (n + margin * 2) * scale;
  return greyPng(size, size, (x, y) => {
    const c = Math.floor(x / scale) - margin, r = Math.floor(y / scale) - margin;
    return r >= 0 && c >= 0 && r < n && c < n && qr.isDark(r, c) ? 0 : 255;
  });
}

module.exports = { VPA_RE, normVpa, vpaProblem, validVpa, maskVpa, parseUpi, upiLink, decodePng, readQr, qrPng, greyPng };
