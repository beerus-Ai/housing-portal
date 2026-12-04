// Duplicate guard (2026-12-05): the same flat reporting the same thing again within 5 minutes gets the first one back
// (200 {id, duplicate: true}), with no second record and no second round of committee alerts. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { createApp } = require('../app');

const ADMIN = { email: 'admin@society.test', password: 'Admin@1234' };
const PW = 'Passw0rd!';

test('requests and emergencies: no duplicates from the same flat within 5 minutes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-dup-'));
  const app = createApp({ dbFile: path.join(dir, 'd.db'), uploadDir: path.join(dir, 'up'), noTimers: true });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://localhost:${server.address().port}`;
  const client = () => { let cookie = ''; return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  }; };
  try {
    const admin = client(); assert.equal((await admin('POST', '/api/login', ADMIN)).status, 200);
    const person = async (email, flat, type = 'owner') => {
      assert.equal((await client()('POST', '/api/register', { name: 'P ' + email, email, flat, resident_type: type, password: PW, consent: true })).status, 201);
      const p = (await admin('GET', '/api/admin/users?status=pending')).body.find(u => u.email === email);
      assert.equal((await admin('POST', `/api/admin/users/${p.id}/approve`)).status, 200);
      const c = client(); assert.equal((await c('POST', '/api/login', { email, password: PW })).status, 200); return c;
    };
    const own = await person('own@x.test', 'A-101');
    const ten = await person('ten@x.test', 'A-101', 'tenant');
    const other = await person('oth@x.test', 'B-202');
    const notes = async () => (await admin('GET', '/api/notifications')).body.length;

    // emergency: "fire" twice from the same flat -> one record, one alert; another flat still gets through
    const e1 = await own('POST', '/api/emergencies', { type: 'fire' });
    assert.equal(e1.status, 201);
    const n1 = await notes();
    const e2 = await ten('POST', '/api/emergencies', { type: 'fire', note: 'fire again' });
    assert.equal(e2.status, 200); assert.deepEqual(e2.body, { id: e1.body.id, duplicate: true });
    assert.equal(await notes(), n1, 'no second alert to the committee');
    assert.equal((await own('POST', '/api/emergencies', { type: 'medical' })).status, 201, 'a different emergency type is new');
    assert.equal((await other('POST', '/api/emergencies', { type: 'fire' })).status, 201, 'another flat is not a duplicate');
    assert.equal((await admin('GET', '/api/emergencies')).body.filter(e => e.type === 'fire').length, 2);

    // request: same category and same (or contained) title -> duplicate; a different issue is new
    const r1 = await own('POST', '/api/requests', { category: 'plumbing', title: 'Kitchen tap leaking', description: 'drip' });
    assert.equal(r1.status, 201);
    const r2 = await ten('POST', '/api/requests', { category: 'plumbing', title: 'kitchen tap leaking!', description: 'again' });
    assert.equal(r2.status, 200); assert.deepEqual(r2.body, { id: r1.body.id, duplicate: true });
    assert.equal((await own('POST', '/api/requests', { category: 'plumbing', title: 'Tap leaking' })).body.id, r1.body.id, 'contained title is the same issue');
    assert.equal((await own('POST', '/api/requests', { category: 'plumbing', title: 'Bathroom drain blocked' })).status, 201, 'a different issue is new');
    assert.equal((await own('POST', '/api/requests', { category: 'electrical', title: 'Kitchen tap leaking' })).status, 201, 'another category is new');
    assert.equal((await other('POST', '/api/requests', { category: 'plumbing', title: 'Kitchen tap leaking' })).status, 201, 'another flat is new');

    // after 5 minutes it is a new report again
    const db = new (require('node:sqlite').DatabaseSync)(path.join(dir, 'd.db'));
    db.prepare("UPDATE requests SET created_at=datetime('now','-6 minutes') WHERE id=?").run(r1.body.id);
    db.prepare("UPDATE emergencies SET created_at=datetime('now','-6 minutes') WHERE id=?").run(e1.body.id);
    db.close();
    assert.equal((await own('POST', '/api/requests', { category: 'plumbing', title: 'Kitchen tap leaking' })).status, 201);
    assert.equal((await own('POST', '/api/emergencies', { type: 'fire' })).status, 201);

    // audited
    const audit = (await admin('GET', '/api/admin/audit')).body;
    assert.ok(audit.filter(a => a.action === 'duplicate_ignored').length >= 3);
  } finally { server.close(); }
});
