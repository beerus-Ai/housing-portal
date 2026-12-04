// Photo carousels (docs/attachments-api.md): up to 6 photos per request or notice, each validated like a single
// photo, served behind the parent's visibility rule. Synthetic data only; the images are generated solid-colour PNGs.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { createApp } = require('../app');

const ADMIN = { email: 'admin@society.test', password: 'Admin@1234' };
const PW = 'Passw0rd!';

// A real (tiny) PNG of one colour, so the files are valid images and not just magic bytes.
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
function png(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => [r, g, b][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const COLOURS = [[200, 40, 40], [40, 160, 60], [40, 80, 200], [220, 180, 30], [120, 40, 160], [20, 150, 150], [90, 90, 90]];
const pngBlob = i => new Blob([png(8, 6, COLOURS[i % COLOURS.length])], { type: 'image/png' });

test('multi-photo requests and notices: limits, validation, visibility, cleanup', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-att-'));
  const up = path.join(dir, 'up');
  const app = createApp({ dbFile: path.join(dir, 'a.db'), uploadDir: up, noTimers: true });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => { let cookie = ''; return async (method, url, body) => {
    const form = body instanceof FormData;
    const res = await fetch(base + url, { method, headers: { cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let json; try { json = JSON.parse(buf.toString('utf8')); } catch { json = null; }
    return { status: res.status, body: json, buf, type: res.headers.get('content-type') };
  }; };
  const files = () => fs.readdirSync(up).length;
  const form = (fields, n, field = 'photos', from = 0) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); for (let i = 0; i < n; i++) f.append(field, pngBlob(from + i), `p${i}.png`); return f; };
  try {
    const admin = client(); assert.equal((await admin('POST', '/api/login', ADMIN)).status, 200);
    const person = async (email, flat, type = 'owner') => {
      assert.equal((await client()('POST', '/api/register', { name: 'P ' + email, email, flat, resident_type: type, password: PW, consent: true })).status, 201);
      const p = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === email);
      assert.equal((await admin('POST', `/api/admin/users/${p.id}/approve`)).status, 200);
      const c = client(); assert.equal((await c('POST', '/api/login', { email, password: PW })).status, 200); return c;
    };
    const own = await person('own@x.test', 'A-101');
    const fam = await person('fam@x.test', 'A-101', 'tenant');
    const other = await person('oth@x.test', 'B-202');

    // ---- requests: 6 photos ok, in order; requests.photo is the first one (old /photo route still works)
    const r6 = await own('POST', '/api/requests', form({ category: 'plumbing', title: 'Tap leaking in kitchen', description: 'Six photos' }, 6));
    assert.equal(r6.status, 201);
    assert.equal(files(), 6);
    const d = (await own('GET', `/api/requests/${r6.body.id}`)).body;
    assert.deepEqual(d.photos, [0, 1, 2, 3, 4, 5].map(i => `/api/requests/${r6.body.id}/photos/${i}`));
    assert.equal(d.has_photo, true);
    assert.ok(!('photo' in d));
    const p0 = await own('GET', d.photos[0]), p3 = await own('GET', d.photos[3]);
    assert.equal(p0.status, 200); assert.equal(p0.type, 'image/png');
    assert.ok(p0.buf.equals(png(8, 6, COLOURS[0])) && p3.buf.equals(png(8, 6, COLOURS[3])), 'photos come back in upload order');
    assert.ok((await own('GET', `/api/requests/${r6.body.id}/photo`)).buf.equals(p0.buf), 'legacy /photo is the first photo');
    assert.equal((await own('GET', `/api/requests/${r6.body.id}/photos/6`)).status, 404);
    assert.equal((await own('GET', `/api/requests/${r6.body.id}/photos/x`)).status, 404);
    // the audit entry records the count
    assert.ok(d.history.some(h => h.action === 'created' && /\(6 photos\)$/.test(h.detail)));
    // list items carry photos too
    const listed = (await own('GET', '/api/requests')).body.find(r => r.id === r6.body.id);
    assert.equal(listed.photos.length, 6);

    // ---- access: same flat sees them, another flat gets 404, the committee sees them
    assert.equal((await fam('GET', d.photos[2])).status, 200);
    assert.equal((await other('GET', d.photos[2])).status, 404);
    assert.equal((await other('GET', `/api/requests/${r6.body.id}/photos/0`)).status, 404);
    assert.equal((await client()('GET', d.photos[0])).status, 401);
    assert.equal((await admin('GET', d.photos[5])).status, 200);

    // ---- 7 photos refused, nothing kept
    const r7 = await own('POST', '/api/requests', form({ category: 'electrical', title: 'Seven photos' }, 7));
    assert.equal(r7.status, 400);
    assert.match(r7.body.error, /Up to 6 photos/);
    assert.equal(files(), 6);
    // ---- one bad file among good ones: refused, nothing kept (fake bytes with an image type, then a wrong type)
    const bad = form({ category: 'electrical', title: 'Bad file' }, 2);
    bad.append('photos', new Blob([Buffer.from('not an image at all')], { type: 'image/jpeg' }), 'x.jpg');
    const rb = await own('POST', '/api/requests', bad);
    assert.equal(rb.status, 400);
    assert.match(rb.body.error, /not a valid JPEG, PNG or WebP/);
    assert.equal(files(), 6);
    const gif = form({ category: 'electrical', title: 'Gif file' }, 1);
    gif.append('photos', new Blob([Buffer.from('GIF89a')], { type: 'image/gif' }), 'x.gif');
    assert.equal((await own('POST', '/api/requests', gif)).status, 400);
    assert.equal(files(), 6);
    // invalid fields with good photos: 400 and the photos are removed
    assert.equal((await own('POST', '/api/requests', form({ category: 'nope', title: 'x' }, 2))).status, 400);
    assert.equal(files(), 6);
    assert.equal((await own('GET', '/api/requests')).body.length, 1, 'no request was created by the refused uploads');

    // ---- the old single "photo" field still works and becomes photos[0]
    const r1 = await own('POST', '/api/requests', form({ category: 'lift', title: 'Lift door noisy' }, 1, 'photo'));
    assert.equal(r1.status, 201);
    assert.deepEqual((await own('GET', `/api/requests/${r1.body.id}`)).body.photos, [`/api/requests/${r1.body.id}/photos/0`]);
    assert.equal(files(), 7);
    // no photos: empty list
    const r0 = await own('POST', '/api/requests', { category: 'other', title: 'Corridor bulb out' });
    assert.deepEqual((await own('GET', `/api/requests/${r0.body.id}`)).body.photos, []);

    // ---- duplicate guard: the second report gets the first id back and its uploads are deleted
    const dup = await fam('POST', '/api/requests', form({ category: 'plumbing', title: 'Tap leaking in kitchen' }, 3));
    assert.equal(dup.status, 200);
    assert.deepEqual(dup.body, { id: r6.body.id, duplicate: true });
    assert.equal(files(), 7);

    // ---- notices: JSON without photos still works
    const n0 = await admin('POST', '/api/notices', { title: 'Water cut Tuesday', body: 'Tank cleaning 10 to 2.' });
    assert.equal(n0.status, 201);
    // multipart with 3 photos
    const n3 = await admin('POST', '/api/notices', form({ title: 'Diwali lights', body: 'Courtyard lighting this weekend.' }, 3));
    assert.equal(n3.status, 201);
    assert.equal(files(), 10);
    // residents cannot post (and nothing is stored), 7 photos refused, a bad file refused
    assert.equal((await own('POST', '/api/notices', form({ title: 'x', body: 'y' }, 2))).status, 403);
    assert.equal((await admin('POST', '/api/notices', form({ title: 'Too many', body: 'y' }, 7))).status, 400);
    const nb = form({ title: 'Bad', body: 'y' }, 1); nb.append('photos', new Blob([Buffer.from('nope nope nope')], { type: 'image/png' }), 'b.png');
    assert.equal((await admin('POST', '/api/notices', nb)).status, 400);
    assert.equal((await admin('POST', '/api/notices', form({ title: '', body: 'y' }, 2))).status, 400);
    assert.equal(files(), 10);
    // multipart without photos works too
    assert.equal((await admin('POST', '/api/notices', form({ title: 'AGM Sunday', body: 'Clubhouse, 11 am.' }, 0))).status, 201);

    const ns = (await own('GET', '/api/notices')).body;
    const lights = ns.find(n => n.id === n3.body.id), water = ns.find(n => n.id === n0.body.id);
    assert.deepEqual(lights.photos, [0, 1, 2].map(i => `/api/notices/${n3.body.id}/photos/${i}`));
    assert.deepEqual(water.photos, []);
    // residents (any flat) can see notice photos; anonymous cannot
    const np = await other('GET', lights.photos[1]);
    assert.equal(np.status, 200); assert.ok(np.buf.equals(png(8, 6, COLOURS[1])));
    assert.equal((await client()('GET', lights.photos[1])).status, 401);
    assert.equal((await own('GET', `/api/notices/${n3.body.id}/photos/3`)).status, 404);
    assert.equal((await own('GET', `/api/notices/${n0.body.id}/photos/0`)).status, 404);
    const audit = (await admin('GET', '/api/admin/audit')).body;
    assert.ok(audit.some(a => a.entity === 'notice' && a.action === 'posted' && a.detail === 'Diwali lights (3 photos)'));
    // when notices are switched off, residents cannot fetch the photos either
    const st = (await admin('GET', '/api/admin/settings')).body;
    assert.equal((await admin('PUT', '/api/admin/settings', { features: { ...(st.features || {}), notices: false } })).status, 200);
    assert.equal((await own('GET', lights.photos[0])).status, 403);
    assert.equal((await admin('PUT', '/api/admin/settings', { features: { ...(st.features || {}), notices: true } })).status, 200);

    // ---- deleting a notice removes its photo files
    assert.equal((await admin('DELETE', `/api/notices/${n3.body.id}`)).status, 200);
    assert.equal(files(), 7);
    assert.equal((await own('GET', lights.photos[0])).status, 404);
  } finally { server.close(); }
});
