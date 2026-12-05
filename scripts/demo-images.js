// Draws the demo-data illustrations in public/img/demo (request photos and notice images) with plain code: a tiny
// rasteriser (rectangles, circles, polygons, thick lines, a 5x7 pixel font) and a PNG encoder on node's zlib.
// Nothing is downloaded and no photos of people are used. Run: node scripts/demo-images.js
// The PNGs are committed, so this only needs to run again when a picture changes.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SS = 2; // supersampling: draw at 2x, then average down for smooth edges

function canvas(w, h, bg) {
  const W = w * SS, H = h * SS, px = new Float32Array(W * H * 3);
  const c = { w, h, W, H, px };
  const blend = (i, col, a) => { const k = i * 3; px[k] += (col[0] - px[k]) * a; px[k + 1] += (col[1] - px[k + 1]) * a; px[k + 2] += (col[2] - px[k + 2]) * a; };
  const span = (y, x0, x1, col) => {
    if (y < 0 || y >= H) return;
    const a = col[3] == null ? 1 : col[3];
    for (let x = Math.max(0, Math.ceil(x0)); x < Math.min(W, Math.ceil(x1)); x++) blend(y * W + x, col, a);
  };
  // Even-odd scanline fill of a polygon given in logical coordinates.
  c.poly = (pts, col) => {
    const P = pts.map(([x, y]) => [x * SS, y * SS]);
    const ys = P.map(p => p[1]), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5, xs = [];
      for (let i = 0; i < P.length; i++) {
        const [ax, ay] = P[i], [bx, by] = P[(i + 1) % P.length];
        if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) span(y, xs[i] - 0.5, xs[i + 1] - 0.5, col);
    }
  };
  c.rect = (x, y, w2, h2, col) => c.poly([[x, y], [x + w2, y], [x + w2, y + h2], [x, y + h2]], col);
  c.ellipse = (cx, cy, rx, ry, col) => {
    const n = Math.max(24, Math.round((rx + ry) * 1.5));
    c.poly(Array.from({ length: n }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]), col);
  };
  c.circle = (cx, cy, r, col) => c.ellipse(cx, cy, r, r, col);
  c.round = (x, y, w2, h2, r, col) => {
    const pts = [], seg = 8;
    for (const [cx, cy, a0] of [[x + w2 - r, y + r, -90], [x + w2 - r, y + h2 - r, 0], [x + r, y + h2 - r, 90], [x + r, y + r, 180]])
      for (let i = 0; i <= seg; i++) { const a = ((a0 + (i / seg) * 90) * Math.PI) / 180; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    c.poly(pts, col);
  };
  c.line = (x1, y1, x2, y2, wd, col, cap = true) => {
    const dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * wd / 2, ny = (dx / l) * wd / 2;
    c.poly([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]], col);
    if (cap) { c.circle(x1, y1, wd / 2, col); c.circle(x2, y2, wd / 2, col); }
  };
  c.vgrad = (top, bottom) => {
    for (let y = 0; y < H; y++) { const t = y / (H - 1); const col = top.map((v, i) => v + (bottom[i] - v) * t); for (let x = 0; x < W; x++) { const k = (y * W + x) * 3; px[k] = col[0]; px[k + 1] = col[1]; px[k + 2] = col[2]; } }
  };
  c.drop = (x, y, r, col) => { c.circle(x, y, r, col); c.poly([[x - r * 0.92, y - r * 0.4], [x, y - r * 2.4], [x + r * 0.92, y - r * 0.4]], col); };
  c.text = (str, x, y, scale, col, align = 'left') => {
    const s = String(str).toUpperCase(), adv = 6 * scale, wdt = s.length * adv - scale;
    let cx = align === 'center' ? x - wdt / 2 : x;
    for (const ch of s) {
      const g = FONT[ch] || FONT[' '];
      g.forEach((row, ry) => { for (let rx = 0; rx < 5; rx++) if (row[rx] === '1') c.rect(cx + rx * scale, y + ry * scale, scale + 0.2, scale + 0.2, col); });
      cx += adv;
    }
  };
  c.fit = (str, maxW, maxScale) => Math.max(2, Math.min(maxScale, Math.floor((maxW + 1) / (String(str).length * 6))));
  if (bg) c.vgrad(bg, bg);
  return c;
}

const FONT = Object.fromEntries(Object.entries({
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110', C: '01110 10001 10000 10000 10000 10001 01110',
  D: '11110 10001 10001 10001 10001 10001 11110', E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001', I: '01110 00100 00100 00100 00100 00100 01110',
  J: '00111 00010 00010 00010 00010 10010 01100', K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 10001 11001 10101 10011 10001 10001', O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000', Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100', U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100', W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110', 2: '01110 10001 00001 00010 00100 01000 11111',
  3: '11111 00010 00100 00010 00001 10001 01110', 4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 11110 00001 00001 10001 01110',
  6: '00110 01000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000', 8: '01110 10001 10001 01110 10001 10001 01110',
  9: '01110 10001 10001 01111 00001 00010 01100', '-': '00000 00000 00000 11111 00000 00000 00000', '&': '01100 10010 10100 01000 10101 10010 01101',
  ':': '00000 01100 01100 00000 01100 01100 00000', '.': '00000 00000 00000 00000 00000 01100 01100', ',': '00000 00000 00000 00000 01100 00100 01000',
  '!': '00100 00100 00100 00100 00100 00000 00100', '/': '00001 00010 00010 00100 01000 01000 10000', ' ': '00000 00000 00000 00000 00000 00000 00000',
}).map(([k, v]) => [k, v.split(' ')]));

// ---- PNG encoding (8-bit RGB, filter "Up" per row: small files for flat illustrations)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
function png(c) {
  const { w, h, W, px } = c, rows = Buffer.alloc((w * 3 + 1) * h), prev = Buffer.alloc(w * 3), cur = Buffer.alloc(w * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) for (let ch = 0; ch < 3; ch++) {
      let s = 0; for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) s += px[((y * SS + dy) * W + x * SS + dx) * 3 + ch];
      cur[x * 3 + ch] = Math.max(0, Math.min(255, Math.round(s / (SS * SS))));
    }
    const o = y * (w * 3 + 1); rows[o] = 2; // Up filter
    for (let i = 0; i < w * 3; i++) rows[o + 1 + i] = (cur[i] - prev[i]) & 0xff;
    cur.copy(prev);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- palette (design tokens in public/css/tokens.css)
const hex = (s, a) => { const v = parseInt(s.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255, a]; };
const C = {
  ink: hex('#201e1d'), navy: hex('#0a303e'), teal: hex('#0088b0'), teal7: hex('#006786'), sky: hex('#cbeeff'), sky1: hex('#e9f8ff'), pink: hex('#d6006c'),
  white: hex('#ffffff'), cream: hex('#fbf7ef'), sun: hex('#ffd96a'), grey: hex('#d7d3d3'), grey2: hex('#9e9a99'), steel: hex('#b9c3c9'), steelD: hex('#7d8a92'),
  water: hex('#5ec8f0'), green: hex('#2e9e6a'), brown: hex('#8a6a4a'), orange: hex('#f28c28'), red: hex('#d8332b'),
};

// Notice card: navy title band with the heading in pixel type, an illustration area below, a small footer line.
function notice(title, sub, draw) {
  const c = canvas(800, 450, C.cream);
  c.vgrad(hex('#fdfaf3'), hex('#f1ece2'));
  c.round(24, 24, 752, 116, 22, C.navy);
  const s = c.fit(title, 700, 7);
  c.text(title, 400, 82 - (7 * s) / 2, s, C.white, 'center');
  draw(c);
  if (sub) { c.round(24, 392, 752, 40, 14, C.sky); const s2 = c.fit(sub, 700, 3); c.text(sub, 400, 412 - (7 * s2) / 2, s2, C.teal7, 'center'); }
  return c;
}

const IMAGES = {
  // ---- request photos (illustrations of the problem)
  'request-tap-leak': () => {
    const c = canvas(800, 450);
    c.vgrad(hex('#eef6f8'), hex('#dbe9ee'));
    for (let x = 0; x <= 800; x += 80) c.rect(x - 1, 0, 2, 300, hex('#c7dbe2'));
    for (let y = 0; y <= 300; y += 60) c.rect(0, y - 1, 800, 2, hex('#c7dbe2'));
    c.rect(0, 300, 800, 150, hex('#c9b79c')); c.rect(0, 300, 800, 8, hex('#b39f82'));
    c.round(170, 250, 460, 60, 18, C.white); c.ellipse(400, 262, 210, 18, hex('#e6eef1'));
    c.ellipse(400, 266, 150, 10, hex('#cfdde2'));
    c.round(375, 120, 50, 70, 10, C.steel); c.round(355, 108, 90, 22, 10, C.steelD);
    c.round(392, 70, 16, 40, 6, C.steelD); c.round(360, 66, 80, 14, 7, C.steel);
    c.poly([[410, 150], [520, 150], [540, 170], [540, 196], [516, 196], [516, 176], [410, 176]], C.steel);
    c.rect(512, 196, 32, 8, C.steelD);
    c.drop(528, 230, 7, C.water); c.drop(528, 262, 5, hex('#5ec8f0', 0.8));
    c.ellipse(528, 268, 26, 5, hex('#5ec8f0', 0.55));
    c.ellipse(600, 330, 90, 14, hex('#5ec8f0', 0.45)); c.ellipse(600, 330, 50, 7, hex('#9fdcf5', 0.6));
    c.drop(250, 340, 6, hex('#5ec8f0', 0.7));
    return c;
  },
  'request-tube-light': () => {
    const c = canvas(800, 450);
    c.vgrad(hex('#2b3a42'), hex('#4a5961'));
    c.poly([[0, 0], [800, 0], [700, 80], [100, 80]], hex('#1d282e'));
    c.poly([[100, 380], [700, 380], [800, 450], [0, 450]], hex('#5d6b72'));
    c.poly([[0, 0], [100, 80], [100, 380], [0, 450]], hex('#3a4850'));
    c.poly([[800, 0], [700, 80], [700, 380], [800, 450]], hex('#3a4850'));
    for (const x of [170, 330, 470, 610]) c.round(x - 40, 170, 80, 210, 6, hex('#6b5440'));
    for (const x of [170, 330, 470, 610]) c.circle(x + 26, 280, 5, C.sun);
    c.round(250, 40, 300, 22, 11, hex('#e8f3f7')); c.rect(240, 44, 14, 14, C.steelD); c.rect(546, 44, 14, 14, C.steelD);
    c.ellipse(400, 70, 200, 30, hex('#ffffff', 0.12));
    const zig = (x, y, s) => { c.line(x, y, x + 10 * s, y + 14 * s, 4, C.sun); c.line(x + 10 * s, y + 14 * s, x - 2 * s, y + 20 * s, 4, C.sun); c.line(x - 2 * s, y + 20 * s, x + 12 * s, y + 36 * s, 4, C.sun); };
    zig(232, 72, 1); zig(560, 72, -1); zig(400, 74, 0.8);
    c.circle(680, 380, 26, hex('#ffd96a', 0.25));
    return c;
  },
  'request-wall-seepage': () => {
    const c = canvas(800, 450);
    c.vgrad(hex('#f4efe6'), hex('#e9e1d3'));
    for (let x = 0; x <= 800; x += 100) c.rect(x - 1, 0, 2, 450, hex('#ddd3c2'));
    for (let y = 0; y <= 450; y += 75) c.rect(0, y - 1, 800, 2, hex('#ddd3c2'));
    const stain = (x, y, r, a) => c.ellipse(x, y, r * 1.3, r, hex('#a88f62', a));
    [[330, 120, 90, 0.18], [380, 150, 70, 0.22], [300, 180, 60, 0.2], [420, 100, 50, 0.2], [360, 200, 40, 0.25], [470, 160, 45, 0.18]].forEach(s => stain(...s));
    [[350, 140, 40, 0.25], [400, 130, 30, 0.3], [330, 170, 26, 0.3]].forEach(s => stain(...s));
    for (const [x, len] of [[320, 140], [365, 190], [410, 120], [455, 160]]) { c.line(x, 210, x + 4, 210 + len, 6, hex('#9c835a', 0.35)); c.drop(x + 4, 214 + len + 6, 5, hex('#9c835a', 0.35)); }
    c.round(600, 280, 150, 170, 10, C.white); c.round(620, 300, 110, 30, 8, hex('#d8e4e8'));
    c.ellipse(675, 290, 50, 8, C.steel);
    c.rect(0, 420, 800, 30, hex('#cfc4b1'));
    return c;
  },
  'request-garbage': () => {
    const c = canvas(800, 450);
    c.vgrad(hex('#e9eef0'), hex('#d5dde0'));
    for (let i = 0; i < 6; i++) c.poly([[80 + i * 110, 450 - i * 60], [800, 450 - i * 60], [800, 390 - i * 60], [80 + i * 110, 390 - i * 60]], i % 2 ? hex('#c2b8a8') : hex('#cfc6b7'));
    c.rect(0, 440, 800, 10, hex('#b0a694'));
    c.line(60, 430, 640, 70, 8, C.steelD); for (let i = 0; i < 6; i++) c.line(110 + i * 105, 400 - i * 63, 110 + i * 105, 340 - i * 63, 5, C.steelD);
    const bag = (x, y, s, col) => { c.ellipse(x, y, 46 * s, 52 * s, col); c.poly([[x - 12 * s, y - 46 * s], [x + 12 * s, y - 46 * s], [x + 6 * s, y - 64 * s], [x - 6 * s, y - 64 * s]], col); c.line(x - 14 * s, y - 68 * s, x + 14 * s, y - 60 * s, 5 * s, col); c.ellipse(x - 16 * s, y - 14 * s, 10 * s, 18 * s, hex('#ffffff', 0.12)); };
    bag(170, 372, 1.15, hex('#2f3437')); bag(255, 388, 0.95, hex('#3d6b4f')); bag(330, 330, 0.9, hex('#2f3437'));
    c.round(530, 140, 220, 100, 12, C.white); c.text('NOT', 640, 160, 4, C.red, 'center'); c.text('COLLECTED', 640, 200, 3, C.red, 'center');
    return c;
  },
  'request-lift': () => {
    const c = canvas(800, 450);
    c.vgrad(hex('#e4e7ea'), hex('#cdd3d8'));
    c.round(220, 40, 360, 410, 14, hex('#8d989f'));
    c.rect(250, 90, 148, 360, C.steel); c.rect(402, 90, 148, 360, C.steel);
    c.rect(398, 90, 4, 360, C.steelD);
    c.round(330, 50, 140, 30, 8, C.ink); c.text('3', 372, 58, 2, C.red); c.poly([[408, 74], [420, 56], [432, 74]], C.red);
    c.round(600, 200, 60, 120, 12, hex('#9aa5ab')); c.circle(630, 235, 14, C.white); c.circle(630, 285, 14, hex('#ffd96a'));
    c.poly([[400, 180], [470, 300], [330, 300]], C.sun); c.poly([[400, 196], [456, 292], [344, 292]], hex('#ffcf3a'));
    c.rect(395, 220, 10, 44, C.ink); c.rect(395, 272, 10, 10, C.ink);
    return c;
  },

  // ---- rent receipt (rent.js demo): a UPI app's success screen, clearly marked as a demo
  'rent-receipt': () => {
    const c = canvas(420, 760, C.white);
    c.vgrad(hex('#f4fbf7'), hex('#ffffff'));
    c.circle(210, 170, 70, C.green); c.line(178, 172, 202, 196, 14, C.white); c.line(202, 196, 246, 146, 14, C.white);
    c.text('PAYMENT SUCCESSFUL', 210, 270, 3, C.ink, 'center');
    c.text('RS 18,500', 210, 316, 5, C.ink, 'center');
    c.text('TO SIDDHARTH FICTIONAL', 210, 382, 2, C.grey2, 'center');
    c.text('RENT C-401', 210, 410, 2, C.grey2, 'center');
    c.round(40, 460, 340, 150, 18, hex('#f1f4f5'));
    c.text('UPI REF NO', 64, 486, 2, C.grey2); c.text('DEMO RECEIPT', 200, 486, 2, C.ink);
    c.text('FROM', 64, 526, 2, C.grey2); c.text('RAHUL RENTKAR', 200, 526, 2, C.ink);
    c.text('STATUS', 64, 566, 2, C.grey2); c.text('COMPLETED', 200, 566, 2, C.green);
    c.round(40, 650, 340, 60, 14, hex('#fff4d6'));
    c.text('DEMO - NOT A REAL PAYMENT', 210, 673, 2, C.brown, 'center');
    return c;
  },
  // ---- notice images
  'notice-water-tank': () => notice('WATER TANK CLEANING', 'WATER SUPPLY OFF 10 AM - 2 PM', c => {
    c.ellipse(400, 360, 170, 16, hex('#000000', 0.08));
    c.rect(270, 190, 260, 165, C.teal); c.ellipse(400, 355, 130, 22, C.teal7); c.ellipse(400, 190, 130, 22, hex('#33a7cc'));
    c.ellipse(400, 190, 100, 14, hex('#1b6f8c'));
    for (const y of [235, 285]) c.rect(270, y, 260, 8, hex('#007799'));
    c.line(560, 160, 560, 360, 10, C.steelD); c.line(530, 160, 590, 160, 10, C.steelD);
    c.drop(180, 260, 16, C.water); c.drop(140, 320, 11, hex('#5ec8f0', 0.8)); c.drop(640, 250, 13, C.water); c.drop(680, 320, 9, hex('#5ec8f0', 0.8));
    c.circle(330, 170, 10, hex('#ffffff', 0.7)); c.circle(352, 160, 6, hex('#ffffff', 0.7)); c.circle(456, 166, 8, hex('#ffffff', 0.7));
  }),
  'notice-pest-control': () => notice('PEST CONTROL DRIVE', 'KEEP KITCHEN SHELVES CLEAR - ALL WINGS', c => {
    c.round(240, 190, 90, 180, 16, C.green); c.round(258, 160, 54, 36, 8, C.steelD); c.rect(300, 168, 40, 14, C.steelD);
    c.round(252, 240, 66, 60, 8, C.white); c.text('X', 285, 254, 5, C.green, 'center');
    for (const [x, y, r] of [[370, 170, 8], [395, 190, 6], [380, 205, 5], [410, 165, 5], [420, 205, 4]]) c.circle(x, y, r, hex('#2e9e6a', 0.45));
    const bx = 560, by = 270;
    c.ellipse(bx, by, 52, 36, C.brown); c.circle(bx - 52, by - 4, 20, hex('#6e5238'));
    for (const s of [-1, 1]) for (const dx of [-26, 0, 26]) c.line(bx + dx, by + s * 30, bx + dx + 10 * s, by + s * 58, 5, hex('#6e5238'));
    c.line(bx - 66, by - 18, bx - 90, by - 44, 4, hex('#6e5238')); c.line(bx - 60, by - 20, bx - 72, by - 52, 4, hex('#6e5238'));
    c.circle(bx, by, 92, hex('#d8332b', 0)); c.line(bx - 80, by - 80, bx + 80, by + 80, 14, C.red);
    for (let a = 0; a < 64; a++) { const t = (a / 64) * 2 * Math.PI, t2 = ((a + 1) / 64) * 2 * Math.PI; c.line(bx + 104 * Math.cos(t), by + 104 * Math.sin(t), bx + 104 * Math.cos(t2), by + 104 * Math.sin(t2), 14, C.red, false); }
  }),
  'notice-celebration': () => notice('NEW YEAR PARTY', 'CLUBHOUSE LAWN - POTLUCK - MUSIC - GAMES', c => {
    const burst = (x, y, r, col) => { for (let i = 0; i < 12; i++) { const a = (i / 12) * 2 * Math.PI; c.line(x + Math.cos(a) * r * 0.3, y + Math.sin(a) * r * 0.3, x + Math.cos(a) * r, y + Math.sin(a) * r, 5, col); } c.circle(x, y, 7, col); };
    burst(170, 230, 70, C.pink); burst(630, 215, 62, C.teal); burst(420, 205, 40, C.orange);
    for (let i = 0; i < 9; i++) { const x = 120 + i * 70; c.poly([[x, 340], [x + 50, 340], [x + 25, 380]], [C.pink, C.teal, C.sun, C.green][i % 4]); }
    c.line(100, 340, 720, 340, 3, C.ink);
    c.poly([[400, 250], [440, 330], [360, 330]], C.green); c.poly([[400, 230], [430, 290], [370, 290]], hex('#3bb37d'));
    c.rect(392, 330, 16, 22, C.brown); c.circle(400, 226, 8, C.sun);
    for (const [x, y] of [[90, 170], [720, 300], [290, 170], [530, 300], [700, 160]]) c.circle(x, y, 5, C.sun);
  }),
  'notice-lift-maintenance': () => notice('LIFT MAINTENANCE', 'B WING LIFT - PLEASE USE THE STAIRS OR A WING LIFT', c => {
    c.round(300, 160, 200, 220, 10, hex('#8d989f'));
    c.rect(318, 180, 80, 200, C.steel); c.rect(402, 180, 80, 200, C.steel);
    c.line(250, 240, 550, 340, 16, hex('#ffcf3a')); c.line(250, 340, 550, 240, 16, hex('#ffcf3a'));
    for (let i = 0; i < 6; i++) c.line(262 + i * 52, 244 + i * 17, 282 + i * 52, 251 + i * 17, 16, C.ink, false);
    const wx = 620, wy = 260;
    c.line(wx - 40, wy + 60, wx + 20, wy - 10, 18, C.steelD); c.circle(wx + 30, wy - 22, 26, C.steelD); c.circle(wx + 40, wy - 34, 14, hex('#f1ece2'));
    c.circle(170, 270, 50, C.teal); c.text('!', 170, 249, 6, C.white, 'center');
  }),
  'notice-agm': () => notice('ANNUAL GENERAL MEETING', 'CLUBHOUSE HALL - ALL MEMBERS PLEASE ATTEND', c => {
    c.round(150, 260, 500, 30, 10, C.brown); c.rect(180, 290, 14, 80, hex('#6e5238')); c.rect(606, 290, 14, 80, hex('#6e5238'));
    for (const [x, col] of [[230, C.teal], [330, C.pink], [430, C.orange], [530, C.green]]) { c.circle(x, 200, 26, col); c.round(x - 34, 228, 68, 40, 18, col); }
    c.round(640, 160, 100, 130, 8, C.white); for (let i = 0; i < 5; i++) c.rect(656, 180 + i * 20, 68 - (i % 2) * 20, 6, C.grey2);
    c.line(700, 290, 700, 330, 6, C.grey2);
    c.round(80, 170, 70, 90, 8, C.sky1); c.circle(115, 200, 16, C.teal); c.rect(100, 226, 30, 6, C.teal);
  }),
};

function main() {
  const out = path.join(__dirname, '..', 'public', 'img', 'demo');
  fs.mkdirSync(out, { recursive: true });
  for (const [name, draw] of Object.entries(IMAGES)) {
    const buf = png(draw());
    fs.writeFileSync(path.join(out, name + '.png'), buf);
    console.log(`${name}.png ${(buf.length / 1024).toFixed(1)} KB`);
  }
}
if (require.main === module) main();
module.exports = { IMAGES: Object.keys(IMAGES) };
