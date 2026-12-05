// Demo data (2026-12-05, docs/demo-data.md). The free host wipes the SQLite file on every deploy and sleep, so this
// rebuilds a lived-in, entirely SYNTHETIC society at boot: households (fictional names, @example.test emails),
// notices, requests at every stage, tuck shop and laundry orders, wallets, parcels, events, amenities and bookings,
// dues and payments, inventory, waste, vehicles and parking, domestic workers, gate passes and cards, business
// listings, daycare, carpool, chat, contacts, a tenant lease and staff shifts.
//
// How: every item goes through the app's own HTTP routes over loopback, acting as the right account (email-desk.js
// loopHeaders: a resident places the order, the shop owner marks it ready, the committee approves). So validation,
// audit and in-app notifications are exactly those of a person using the portal, and schema changes on other
// branches are picked up for free. The calls are marked quiet: no committee email, Telegram, WhatsApp, verification
// email or LLM call goes out. Raw SQL only where no route exists (past events, back-dating, demo passwords, the
// marker), each with an audit line.
//
// Idempotent: settings key demo_seeded_v1 marks a finished run; each item also checks a natural key first (title,
// email, plate...), so a half-finished run continues without duplicates. With the marker set, only the
// time-relative items (upcoming events, carpool rides, amenity bookings) are topped up so the demo never looks stale.
// One failing item logs one line and is skipped; the boot never fails.
//
// Env: SEED_PASSWORD (the demo accounts' password; turns this on), DEMO_DATA=0 turns it off, DEMO_DATA=1 turns it on
// without SEED_PASSWORD.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { istNow } = require('./modules');

const MARKER = 'demo_seeded_v1';
const IMG = path.join(__dirname, 'public', 'img', 'demo');

const enabled = (env = process.env) => env.DEMO_DATA !== '0' && (env.DEMO_DATA === '1' || String(env.SEED_PASSWORD || '').length >= 6);

const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const istIso = (ymd, hm) => new Date(`${ymd}T${hm}:00+05:30`).toISOString(); // an India time as an absolute instant
const weekdayOf = ymd => new Date(ymd + 'T00:00:00Z').getUTCDay(); // 0 = Sunday

// ---- the synthetic households (fictional names; the "Sample/Demo/Example" surnames make that obvious)
const HOUSEHOLDS = [
  { key: 'ananya', name: 'Ananya Sample', email: 'ananya.sample@example.test', flat: 'A-101', phone: '+91 90000 10101' },
  { key: 'rohan', name: 'Rohan Demo', email: 'rohan.demo@example.test', flat: 'A-203', phone: '+91 90000 10203' },
  { key: 'kavya', name: 'Kavya Example', email: 'kavya.example@example.test', flat: 'A-304', phone: '+91 90000 10304' },
  { key: 'vikram', name: 'Vikram Testkar', email: 'vikram.testkar@example.test', flat: 'B-201', phone: '+91 90000 20201' },
  { key: 'neha', name: 'Neha Sampleton', email: 'neha.sampleton@example.test', flat: 'B-305', phone: '+91 90000 20305' },
  { key: 'arjun', name: 'Arjun Demowala', email: 'arjun.demowala@example.test', flat: 'C-102', phone: '+91 90000 30102' },
  { key: 'ishita', name: 'Ishita Placeholder', email: 'ishita.placeholder@example.test', flat: 'C-204', phone: '+91 90000 30204' },
  { key: 'siddharth', name: 'Siddharth Fictional', email: 'siddharth.fictional@example.test', flat: 'C-401', phone: '+91 90000 30401' },
];
// Role accounts db.js seeds with SEED_PASSWORD; created here (bulk-upload kinds) when DEMO_DATA=1 runs without it.
const ACCOUNTS = [
  ['head', 'head1@sahyadri.test', 'Committee Head', 'head'], ['member', 'member1@sahyadri.test', 'Committee Member', 'member'],
  ['guard', 'guard1@sahyadri.test', 'Guard One', 'guard'], ['staff', 'staff1@sahyadri.test', 'Staff One', 'maintenance'],
  ['cleaner', 'cleaner1@sahyadri.test', 'Cleaner One', 'cleaner'], ['shop', 'shop1@sahyadri.test', 'Tuck Shop', 'shop'],
  ['laundry', 'laundry1@sahyadri.test', 'Laundry Service', 'laundry'],
];
const VENDORS = [['AquaFix Plumbing', 'plumbing', '+91 98200 11001'], ['Voltas Electricals', 'electrical', '+91 98200 11002'], ['OtisCare Lifts', 'lift', '+91 98200 11003'],
  ['SparkleClean Services', 'housekeeping', '+91 98200 11004'], ['SecureGuard Systems', 'security', '+91 98200 11005'], ['FixItAll Handyman', 'other', '+91 98200 11006']];

async function run(app, port, opts = {}) {
  const db = app.locals.db, desk = app.locals.desk;
  const say = opts.log || (m => console.log('[demo] ' + m));
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const exec = (sql, ...p) => db.prepare(sql).run(...p);
  const audit = (actor, entity, id, action, detail) => exec('INSERT INTO audit(actor_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?)', actor || null, entity, id || null, action, detail || null);
  const stats = { created: 0, failed: 0, steps: 0, refresh_only: false };
  const t0 = Date.now();

  // ---- loopback calls as an account (quiet: no outbound channels)
  const call = async (u, method, url, body) => {
    if (!u) throw new Error('account missing');
    const form = typeof FormData !== 'undefined' && body instanceof FormData;
    const r = await fetch(`http://127.0.0.1:${port}${url}`, {
      method, headers: { ...desk.loopHeaders(u.id, { quiet: true }), ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      body: body ? (form ? body : JSON.stringify(body)) : undefined, signal: AbortSignal.timeout(90e3),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const ok = r => r.status >= 200 && r.status < 300;
  const must = (r, what) => { if (!ok(r)) throw new Error(`${what}: ${r.status} ${r.body.error || ''}`.trim()); stats.created++; return r.body; };
  // POST with pictures: several `photos` (multi-photo routes), else one `photo`, else plain JSON (route has no photos).
  const postWithPhotos = async (u, url, fields, files) => {
    const pics = (files || []).map(f => path.join(IMG, f)).filter(f => fs.existsSync(f));
    if (pics.length && typeof FormData !== 'undefined') {
      for (const field of ['photos', 'photo']) {
        const fd = new FormData();
        for (const [k, v] of Object.entries(fields)) if (v != null) fd.append(k, String(v));
        for (const f of field === 'photos' ? pics : pics.slice(0, 1)) fd.append(field, new Blob([fs.readFileSync(f)], { type: 'image/png' }), path.basename(f));
        const r = await call(u, 'POST', url, fd);
        if (r.status !== 400) return r; // created, or a real refusal (403/409): do not retry
      }
    }
    return call(u, 'POST', url, fields);
  };
  // RSVPs (the route is idempotent: INSERT OR IGNORE); only the missing ones are sent.
  const rsvps = async (eventId, keys) => {
    for (const k of keys) if (A[k] && !one('SELECT 1 AS x FROM event_rsvps WHERE event_id=? AND user_id=?', eventId, A[k].id)) must(await call(A[k], 'POST', `/api/events/${eventId}/rsvp`, { going: true }), 'rsvp');
  };
  const step = async (name, fn) => {
    stats.steps++;
    try { await fn(); } catch (e) { stats.failed++; say(`skipped ${name}: ${String(e.message || e).slice(0, 160)}`); }
  };
  const each = async (name, list, fn) => { for (const x of list) await step(`${name} (${x.title || x.name || x.key || x.note || x.by || x[0] || ''})`, () => fn(x)); };

  const user = email => one('SELECT * FROM users WHERE email=?', email);
  const firstAdmin = () => one("SELECT * FROM users WHERE role='admin' AND status='approved' AND COALESCE(position,'sysadmin')='sysadmin' ORDER BY id LIMIT 1");
  const seedPw = String(process.env.SEED_PASSWORD || '');
  const randomPw = () => crypto.randomBytes(12).toString('base64url') + 'a9';
  // New demo accounts sign in with SEED_PASSWORD like the seeded ones (routes need 8+ characters; the demo uses test123).
  const demoPassword = u => {
    if (seedPw.length < 6 || !u) return;
    exec('UPDATE users SET password_hash=? WHERE id=?', bcrypt.hashSync(seedPw, 10), u.id);
    audit(null, 'user', u.id, 'demo_password_set', 'demo account: SEED_PASSWORD');
  };

  const marked = !!one('SELECT value FROM settings WHERE key=?', MARKER);
  stats.refresh_only = marked;
  const T = istNow(); const today = T.date, nowLocal = `${T.date}T${T.time}`;
  const period = today.slice(0, 7), prevPeriod = addDays(period + '-01', -1).slice(0, 7);

  // ---- accounts: committee, staff and service accounts
  const A = {};
  const refreshAccounts = () => {
    for (const [k, email] of ACCOUNTS) A[k] = user(email);
    A.sys = firstAdmin();
    A.gov = A.head || A.sys;
    A.com = A.member || A.gov;
    A.owner1 = user('owner1@sahyadri.test'); A.tenant1 = user('tenant1@sahyadri.test'); A.family1 = user('family.test@sahyadri.test');
    for (const h of HOUSEHOLDS) A[h.key] = user(h.email);
    A.meera = user('meera.sample@example.test'); A.rahul = user('rahul.rentkar@example.test');
  };
  refreshAccounts();
  if (!A.sys && !A.gov) { say('no committee account: nothing seeded'); return stats; }

  if (!marked) {
    await each('account', ACCOUNTS, async ([k, email, name, kind]) => {
      if (A[k]) return;
      must(await call(A.sys || A.gov, 'POST', '/api/admin/accounts', { name, email, kind, password: randomPw() }), 'create account');
      demoPassword(user(email));
    });
    refreshAccounts();

    // ---- vendors, shop range and laundry prices (db.js seeds them with SEED_PASSWORD; DEMO_DATA=1 alone needs them here)
    await each('vendor', VENDORS, async ([name, trade, phone]) => {
      if (one('SELECT id FROM vendors WHERE name=?', name)) return;
      must(await call(A.gov, 'POST', '/api/vendors', { name, trade, phone }), 'vendor');
    });
    await step('shop range', async () => {
      if (one('SELECT COUNT(*) AS n FROM shop_items').n) return;
      for (const [name, category, price, stock, unit] of [['Milk', 'dairy', 30, 40, '500 ml'], ['Bread', 'groceries', 45, 20, 'loaf'], ['Eggs', 'dairy', 90, 15, 'dozen'], ['Tea', 'groceries', 140, 12, '250 g'],
        ['Biscuits', 'snacks', 30, 30, 'pack'], ['Paneer', 'dairy', 90, 12, '200 g'], ['Atta', 'groceries', 260, 10, '5 kg'], ['Sugar', 'groceries', 48, 20, '1 kg'], ['Shampoo', 'personal care', 120, 10, '180 ml']])
        must(await call(A.shop, 'POST', '/api/shop/items', { name, category, price, stock, unit, image: `/img/shop/${name.toLowerCase()}.jpg` }), 'shop item');
    });
    await step('laundry prices', async () => {
      if (one('SELECT COUNT(*) AS n FROM laundry_rates').n) return;
      for (const [item, price] of [['Shirt or top (wash and iron)', 20], ['Trousers (wash and iron)', 25], ['Saree (dry clean)', 120], ['Bedsheet', 40], ['Towel', 15], ['Suit (dry clean)', 250]])
        must(await call(A.laundry, 'POST', '/api/laundry/rates', { item, price }), 'laundry rate');
    });

    // ---- households: register, committee approves (the normal onboarding route), then family and a tenant
    await each('household', HOUSEHOLDS, async h => {
      let u = user(h.email);
      if (!u) {
        must(await call(A.gov, 'POST', '/api/register', { name: h.name, email: h.email, phone: h.phone, flat: h.flat, resident_type: 'owner', password: randomPw(), consent: true }), 'register');
        u = user(h.email); demoPassword(u);
      }
      if (u.status === 'pending') must(await call(A.gov, 'POST', `/api/admin/users/${u.id}/approve`), 'approve');
    });
    refreshAccounts();
    await each('household member', [
      { key: 'meera', by: 'ananya', name: 'Meera Sample', email: 'meera.sample@example.test', phone: '+91 90000 10102', resident_type: 'family' },
      { key: 'rahul', by: 'siddharth', name: 'Rahul Rentkar', email: 'rahul.rentkar@example.test', phone: '+91 90000 30402', resident_type: 'tenant' },
    ], async m => {
      let u = user(m.email);
      if (!u) {
        must(await call(A[m.by], 'POST', '/api/household', { name: m.name, email: m.email, phone: m.phone, resident_type: m.resident_type, password: randomPw(), consent: true }), 'add household member');
        u = user(m.email); demoPassword(u);
      }
      if (u.status === 'pending') must(await call(A.gov, 'POST', `/api/admin/users/${u.id}/approve`), 'approve');
    });
    await step('pending registration', async () => {
      if (user('tara.pending@example.test')) return;
      must(await call(A.gov, 'POST', '/api/register', { name: 'Tara Pending', email: 'tara.pending@example.test', phone: '+91 90000 30305', flat: 'C-305', resident_type: 'owner', password: randomPw(), consent: true }), 'register');
      demoPassword(user('tara.pending@example.test'));
    });
    refreshAccounts();
    await step('tenant lease', async () => {
      if (!A.rahul || one('SELECT 1 AS x FROM leases WHERE user_id=?', A.rahul.id)) return;
      must(await call(A.gov, 'PUT', `/api/admin/users/${A.rahul.id}/lease`, { start_date: addDays(period + '-01', -61).slice(0, 8) + '01', end_date: addDays(today, 300),
        owner_name: 'Siddharth Fictional', owner_phone: '+91 90000 30401', police_verified_on: addDays(today, -55), agreement: '11-month leave and licence, registered', parking: 'PA-04' }), 'lease');
    });

    // ---- contacts
    await each('contact', [
      ['Clinic - C wing', 'Doctor on call', '+91 90000 40001', 'first-aid'], ['Gas leak helpline', 'Piped gas emergency', '+91 90000 40002', 'fire'],
      ['Ward office', 'Water supply and garbage complaints', '+91 90000 40003', 'briefcase'], ['Pest control (society contract)', 'Monthly pest control', '+91 90000 40004', 'wrench'],
    ], async ([name, role, phone, icon]) => {
      if (one('SELECT id FROM contacts WHERE name=?', name)) return;
      must(await call(A.gov, 'POST', '/api/contacts', { name, role, phone, icon }), 'contact');
    });

    // ---- notices (photos when the route takes them)
    await each('notice', [
      { by: 'gov', days: 12, title: 'Water tank cleaning on Saturday', photo: 'notice-water-tank.png', body: 'The overhead and underground water tanks of all wings will be cleaned this Saturday. Water supply will be off from 10 am to 2 pm. Please store enough water the evening before. Thank you for your cooperation.' },
      { by: 'com', days: 8, title: 'Pest control drive in all wings', photo: 'notice-pest-control.png', body: 'Our pest control contractor will treat kitchens and common areas next week, wing by wing (A on Monday, B on Tuesday, C on Wednesday). Please keep kitchen shelves clear and pets indoors during the visit.' },
      { by: 'gov', days: 5, title: 'B wing lift maintenance', photo: 'notice-lift-maintenance.png', body: 'The B wing lift will be serviced on Thursday from 11 am to 4 pm. Please use the stairs or the A wing lift. Elderly residents who need help can call the security desk.' },
      { by: 'com', days: 3, title: 'New Year party on the clubhouse lawn', photo: 'notice-celebration.png', body: 'Join us on 31 December from 8 pm on the clubhouse lawn: potluck dinner, music and games for children. RSVP on the Events page so we can plan the seating.' },
      { by: 'gov', days: 1, title: 'Annual General Meeting', photo: 'notice-agm.png', body: 'The Annual General Meeting will be held in the clubhouse hall. Agenda: audited accounts, maintenance charges for next year, the solar panel proposal and committee elections. One member per flat is requested to attend.' },
    ], async n => {
      if (one('SELECT id FROM notices WHERE title=?', n.title)) return;
      const r = await postWithPhotos(A[n.by], '/api/notices', { title: n.title, body: n.body }, [n.photo]);
      const id = must(r, 'notice').id;
      if (id) { exec("UPDATE notices SET created_at=datetime('now',?) WHERE id=?", `-${n.days} days`, id); }
    });
    audit(A.gov.id, 'demo', null, 'notices_backdated', 'demo notices spread over the last two weeks');

    // ---- requests at every stage (photos are drawn illustrations from public/img/demo)
    const vendor = name => one('SELECT id FROM vendors WHERE name=?', name);
    const REQUESTS = [
      { key: 'R1', by: 'siddharth', category: 'plumbing', title: 'Kitchen tap dripping', photo: 'request-tap-leak.png', days: 9, description: 'The kitchen tap keeps dripping even when fully closed. A bucket fills up overnight.',
        flow: [['vendor', 'AquaFix Plumbing'], ['status', 'in_progress'], ['status', 'closed'], ['rate', 'siddharth', 5, 'Fixed in 20 minutes, very polite plumber. Thank you!']] },
      { key: 'R2', by: 'ananya', category: 'electrical', title: 'Corridor tube light flickering', photo: 'request-tube-light.png', days: 2, description: 'The tube light outside A-101 to A-104 on the ground floor flickers all evening.',
        flow: [['staff', 'staff'], ['accept'], ['update', 'started', 'Checked the choke; replacing the tube and starter.']] },
      { key: 'R3', by: 'rohan', category: 'lift', title: 'B wing lift stops between floors', photo: 'request-lift.png', days: 3, description: 'The B wing lift stopped between the 2nd and 3rd floor twice this week. The alarm button works.',
        flow: [['vendor', 'OtisCare Lifts'], ['status', 'in_progress'], ['comment', 'gov', 'OtisCare technician visits tomorrow between 11 am and 1 pm. Please avoid the B wing lift until then.']] },
      { key: 'R4', by: 'kavya', category: 'plumbing', title: 'Seepage on the bathroom wall', photo: 'request-wall-seepage.png', days: 1, description: 'Damp patch spreading on the bathroom wall shared with the duct. Paint is peeling.',
        flow: [['comment', 'com', 'Thanks for the photo. We will check the duct from the terrace this week.']] },
      { key: 'R5', by: 'vikram', category: 'housekeeping', title: 'Garbage bags left on the staircase', photo: 'request-garbage.png', days: 1, description: 'Three garbage bags have been left on the B wing staircase landing since morning.',
        flow: [['staff', 'cleaner']] },
      { key: 'R6', by: 'neha', category: 'security', title: 'Intercom at the main gate not working', days: 2, description: 'The intercom from the main gate does not ring in B-305. Visitors have to call my mobile.',
        flow: [['vendor', 'SecureGuard Systems']] },
      { key: 'R7', by: 'arjun', category: 'other', title: 'Balcony door hinge broken', days: 14, description: 'The lower hinge of the balcony sliding door is broken and the door drags.',
        flow: [['vendor', 'FixItAll Handyman'], ['estimate', 'com', 1800, 'New hinge set and labour'], ['status', 'in_progress'], ['status', 'closed'], ['rate', 'arjun', 4, 'Good work, took a day longer than promised.']] },
      { key: 'R8', by: 'ishita', category: 'plumbing', title: 'Overhead water pump making noise', days: 4, description: 'The C wing overhead tank pump makes a loud grinding noise when it starts.',
        flow: [['vendor', 'AquaFix Plumbing'], ['estimate', 'com', 14500, 'Bearing replacement and motor rewinding'], ['cost', 'head', 'approve', 'Approved: pump is essential'], ['status', 'in_progress']] },
      { key: 'R9', by: 'tenant1', category: 'electrical', title: 'Bedroom fan regulator faulty', days: 20, description: 'The fan runs at full speed whatever the regulator setting.',
        flow: [['vendor', 'Voltas Electricals'], ['status', 'closed'], ['rate', 'tenant1', 3, 'Fixed, but it needed two visits.']] },
      { key: 'R10', by: 'family1', category: 'housekeeping', title: 'Lobby floor not mopped today', days: 0, description: 'B wing ground floor lobby is muddy after the rain and was not mopped.', flow: [] },
    ];
    const reqIds = {};
    await each('request', REQUESTS, async x => {
      const u = A[x.by];
      if (!u) throw new Error('account missing');
      const have = one('SELECT id FROM requests WHERE user_id=? AND title=?', u.id, x.title);
      if (have) { reqIds[x.key] = have.id; return; }
      const r = await postWithPhotos(u, '/api/requests', { category: x.category, title: x.title, description: x.description }, x.photo ? [x.photo] : []);
      const id = must(r, 'request').id; reqIds[x.key] = id;
      for (const [kind, a, b, c] of x.flow) {
        const P = `/api/requests/${id}`;
        if (kind === 'vendor') must(await call(A.gov, 'POST', P + '/assign', { vendor_id: (vendor(a) || {}).id }), 'assign vendor');
        else if (kind === 'staff') must(await call(A.gov, 'POST', P + '/assign', { staff_id: (A[a] || {}).id }), 'assign staff');
        else if (kind === 'accept') must(await call(A.staff, 'POST', `/api/staff/jobs/${id}/accept`), 'staff accepts');
        else if (kind === 'update') must(await call(A.staff, 'POST', `/api/staff/jobs/${id}/update`, { progress: a, note: b }), 'job update');
        else if (kind === 'status') must(await call(A.gov, 'POST', P + '/status', { status: a }), 'status ' + a);
        else if (kind === 'comment') must(await call(A[a], 'POST', P + '/comments', { body: b }), 'comment');
        else if (kind === 'estimate') must(await call(A[a], 'POST', P + '/estimate', { amount: b, note: c }), 'estimate');
        else if (kind === 'cost') must(await call(A[a], 'POST', P + '/cost-decision', { decision: b, note: c }), 'cost decision');
        else if (kind === 'rate') must(await call(A[a], 'POST', P + '/rate', { rating: b, comment: c }), 'rate');
      }
      // Spread the requests over the last weeks so lists and charts look lived-in.
      if (x.days) exec(`UPDATE requests SET created_at=datetime('now',?), updated_at=datetime('now',?), closed_at=CASE WHEN closed_at IS NOT NULL THEN datetime('now',?) ELSE closed_at END WHERE id=?`,
        `-${x.days} days`, `-${Math.max(0, x.days - 2)} days`, `-${Math.max(0, x.days - 3)} days`, id);
    });
    audit(A.gov.id, 'demo', null, 'requests_backdated', 'demo requests spread over the last three weeks');

    await step('missed waste pickup', async () => {
      if (!A.neha || one("SELECT id FROM requests WHERE user_id=? AND title='Missed dry waste pickup'", A.neha.id)) return;
      must(await call(A.neha, 'POST', '/api/waste/missed', { kind: 'dry', note: 'Dry waste was not collected from B wing on Wednesday.' }), 'missed pickup');
    });
    await step('resolved emergency', async () => {
      if (!A.rohan || one("SELECT id FROM emergencies WHERE user_id=? AND type='lift'", A.rohan.id)) return;
      const id = must(await call(A.rohan, 'POST', '/api/emergencies', { type: 'lift', note: 'Neighbour stuck in the B wing lift between floors 2 and 3.' }), 'emergency').id;
      must(await call(A.gov, 'POST', `/api/emergencies/${id}/resolve`), 'resolve emergency');
      exec("UPDATE emergencies SET created_at=datetime('now','-3 days','-2 hours'), resolved_at=datetime('now','-3 days','-1 hours') WHERE id=?", id);
    });

    // ---- wallets: committee top-ups ({user_id} on the per-person model, {flat} before it)
    await each('wallet top-up', [['owner1', 1500, 'upi', 'UPI ref 6021 4417'], ['ananya', 1000, 'cash', 'Cash receipt 0412'], ['rohan', 2000, 'upi', 'UPI ref 6021 9932'], ['vikram', 800, 'upi', 'UPI ref 6022 1180'], ['ishita', 500, 'cash', 'Cash receipt 0415']],
      async ([k, amount, method, reference]) => {
        const u = A[k]; if (!u) throw new Error('account missing');
        if (one('SELECT id FROM wallet_tx WHERE note=?', reference)) return;
        let r = await call(A.gov, 'POST', '/api/admin/wallet/topup', { user_id: u.id, amount, method, reference });
        if (r.status === 400) r = await call(A.gov, 'POST', '/api/admin/wallet/topup', { flat: u.flat, amount, method, reference });
        must(r, 'top-up');
      });

    // ---- tuck shop orders in every state (cash, UPI and wallet)
    const items = Object.fromEntries(all('SELECT id, name FROM shop_items WHERE active=1').map(i => [i.name.toLowerCase(), i.id]));
    const lines = names => names.map(([n, qty]) => ({ id: items[n], qty })).filter(l => l.id);
    await each('shop order', [
      { by: 'owner1', note: 'Leave at the door, please', fulfilment: 'delivery', payment: 'cash', items: [['milk', 2], ['bread', 1]], to: [] },
      { by: 'ananya', note: 'Will pick up after 6 pm', fulfilment: 'pickup', payment: 'upi', items: [['eggs', 1], ['paneer', 1]], to: ['ready'] },
      { by: 'rohan', note: 'Monthly groceries', fulfilment: 'delivery', payment: 'wallet', items: [['atta', 1], ['sugar', 2], ['tea', 1]], to: ['ready', 'delivered'] },
      { by: 'vikram', note: "For the kids' party", fulfilment: 'pickup', payment: 'upi', items: [['biscuits', 3], ['potato chips', 4]], to: ['ready', 'collected'] },
      { by: 'ishita', note: 'Morning milk', fulfilment: 'delivery', payment: 'wallet', items: [['milk', 2], ['curd', 1]], to: ['ready', 'delivered'] },
      { by: 'kavya', note: 'Ordered by mistake', fulfilment: 'delivery', payment: 'cash', items: [['shampoo', 1]], to: ['cancelled'], self: true },
      { by: 'neha', note: 'Need it before 8 am', fulfilment: 'delivery', payment: 'cash', items: [['bread', 1], ['butter', 1], ['eggs', 1]], to: ['ready'] },
    ], async o => {
      const u = A[o.by]; if (!u) throw new Error('account missing');
      if (one('SELECT id FROM shop_orders WHERE user_id=? AND note=?', u.id, o.note)) return;
      const ls = lines(o.items); if (!ls.length) throw new Error('items not in the shop');
      const id = must(await call(u, 'POST', '/api/shop/orders', { items: ls, fulfilment: o.fulfilment, payment: o.payment, note: o.note }), 'order').id;
      for (const s of o.to) must(await call(o.self ? u : A.shop, 'POST', `/api/shop/orders/${id}/status`, { status: s }), 'order ' + s);
    });

    // ---- laundry through every status
    await each('laundry order', [
      { by: 'owner1', note: 'Two office shirts need extra starch', slot: 'evening', d: 1, payment: 'cash', items: [['Shirt or top (wash and iron)', 4], ['Trousers (wash and iron)', 2]], to: [] },
      { by: 'ananya', note: 'Silk saree, gentle dry clean', slot: 'morning', d: 0, payment: 'upi', items: [['Saree (dry clean)', 1]], to: ['picked_up'] },
      { by: 'arjun', note: 'Bedsheets from the guest room', slot: 'afternoon', d: 0, payment: 'cash', items: [['Bedsheet', 3], ['Towel', 4]], to: ['picked_up', 'washing'] },
      { by: 'ishita', note: 'School uniforms', slot: 'morning', d: 0, payment: 'wallet', items: [['Shirt or top (wash and iron)', 5]], to: ['picked_up', 'washing', 'ready'] },
      { by: 'vikram', note: 'Suit for the wedding on Sunday', slot: 'evening', d: 0, payment: 'wallet', items: [['Suit (dry clean)', 1]], to: ['picked_up', 'washing', 'ready', 'delivered'] },
      { by: 'kavya', note: 'Plans changed, will wash at home', slot: 'afternoon', d: 2, payment: 'cash', items: [['Towel', 6]], to: ['cancelled'], self: true },
    ], async o => {
      const u = A[o.by]; if (!u) throw new Error('account missing');
      if (one('SELECT id FROM laundry_orders WHERE user_id=? AND note=?', u.id, o.note)) return;
      const rates = Object.fromEntries(all('SELECT id, item FROM laundry_rates WHERE active=1').map(r => [r.item, r.id]));
      const ls = o.items.map(([n, qty]) => ({ id: rates[n], qty })).filter(l => l.id); if (!ls.length) throw new Error('items not on the price list');
      const id = must(await call(u, 'POST', '/api/laundry/orders', { pickup_date: addDays(today, o.d), pickup_slot: o.slot, payment: o.payment, items: ls, note: o.note }), 'laundry').id;
      for (const s of o.to) must(await call(o.self ? u : A.laundry, 'POST', `/api/laundry/orders/${id}/status`, { status: s }), 'laundry ' + s);
    });

    // ---- parcels at the gate
    await each('parcel', [
      { flat: 'B-101', carrier: 'Amazon', note: 'Medium box, kept at the security cabin', collect: '' },
      { flat: 'A-203', carrier: 'Flipkart', note: 'Small packet', collect: '' },
      { flat: 'C-102', carrier: 'Swiggy Instamart', note: 'Groceries, cold items', collect: '' },
      { flat: 'C-204', carrier: 'Blue Dart', note: 'Documents envelope', collect: 'Ishita Placeholder' },
      { flat: 'B-305', carrier: 'Myntra', note: 'Clothes, soft parcel', collect: 'Neha Sampleton' },
    ], async p => {
      if (one('SELECT id FROM parcels WHERE flat=? AND carrier=? AND note=?', p.flat, p.carrier, p.note)) return;
      const id = must(await call(A.guard, 'POST', '/api/parcels', { flat: p.flat, carrier: p.carrier, note: p.note }), 'parcel').id;
      if (p.collect) must(await call(A.guard, 'POST', `/api/parcels/${id}/collect`, { collected_by: p.collect }), 'collect');
    });

    // ---- amenities
    await each('amenity', [
      { name: 'Clubhouse', description: 'Indoor hall with carrom, table tennis and a reading corner. Shoes off inside.', capacity: 40, open_from: '08:00', open_to: '22:00', slot_minutes: 120 },
      { name: 'Gym', description: 'Treadmills, cross-trainer and free weights. Wipe the machines after use.', capacity: 12, open_from: '05:00', open_to: '23:00', slot_minutes: 60 },
      { name: 'Swimming pool', description: 'Lifeguard on duty 6-10 am and 4-8 pm. Swimming caps required; children under 12 with an adult.', capacity: 25, open_from: '06:00', open_to: '20:00', slot_minutes: 60 },
      { name: 'Party hall', description: 'Air-conditioned hall for birthdays and get-togethers, with a pantry. Music off by 10 pm.', capacity: 80, open_from: '10:00', open_to: '22:00', slot_minutes: 180 },
      { name: 'Badminton court', description: 'Indoor synthetic court. Bring your own racquets and non-marking shoes.', capacity: 4, open_from: '06:00', open_to: '22:00', slot_minutes: 60 },
    ], async a => {
      if (one('SELECT id FROM amenities WHERE lower(name)=lower(?)', a.name)) return;
      must(await call(A.gov, 'POST', '/api/amenities', a), 'amenity');
    });

    // ---- maintenance dues for the demo flats, with payments recorded by the committee
    refreshAccounts();
    const flats = [...new Set([A.owner1, A.tenant1, ...HOUSEHOLDS.map(h => A[h.key])].filter(Boolean).map(u => u.flat))];
    await each('dues', [[prevPeriod, `${prevPeriod}-10`], [period, `${period}-10`]], async ([p, due]) => {
      if (one("SELECT id FROM dues WHERE period=? AND title='Maintenance' LIMIT 1", p)) return;
      must(await call(A.gov, 'POST', '/api/admin/dues', { period: p, title: 'Maintenance', amount: 3500, due_date: due, flats }), 'dues');
    });
    await step('dues payments', async () => {
      const prevDues = all("SELECT id, flat FROM dues WHERE period=? AND title='Maintenance' ORDER BY flat", prevPeriod);
      const curDues = all("SELECT id, flat FROM dues WHERE period=? AND title='Maintenance' ORDER BY flat", period);
      if (one(`SELECT COUNT(*) AS n FROM due_payments WHERE due_id IN (${[...prevDues, ...curDues].map(d => Number(d.id)).join(',') || 0})`).n) return;
      const methods = ['upi', 'bank', 'cash', 'cheque'];
      const paidOn = d => (d <= today ? d : today);
      for (const [i, d] of prevDues.entries()) {
        if (d.flat === 'C-102') continue; // one flat still owes last month (overdue)
        const amount = d.flat === 'A-304' ? 2000 : 3500; // one part payment
        must(await call(A.gov, 'POST', `/api/admin/dues/${d.id}/payments`, { amount, method: methods[i % 4], reference: `${methods[i % 4].toUpperCase()}-${prevPeriod.replace('-', '')}-${String(i + 1).padStart(3, '0')}`, paid_on: paidOn(`${prevPeriod}-08`) }), 'payment');
      }
      for (const [i, d] of curDues.filter(x => ['A-101', 'B-101', 'C-204'].includes(x.flat)).entries())
        must(await call(A.gov, 'POST', `/api/admin/dues/${d.id}/payments`, { amount: 3500, method: methods[i % 2], reference: `${methods[i % 2].toUpperCase()}-${period.replace('-', '')}-${String(i + 1).padStart(3, '0')}`, paid_on: paidOn(`${period}-03`) }), 'payment');
    });

    // ---- inventory with stock moves (one item ends below its reorder level)
    await each('inventory item', [
      { name: 'LED tube light 20W', category: 'electrical', quantity: 24, unit: 'pcs', min_qty: 6, location: 'Store room, B wing basement' },
      { name: 'PVC insulation tape', category: 'electrical', quantity: 15, unit: 'roll', min_qty: 5, location: 'Store room, B wing basement' },
      { name: 'Teflon tape', category: 'plumbing', quantity: 20, unit: 'roll', min_qty: 5, location: 'Store room, B wing basement' },
      { name: 'Phenyl floor cleaner 5 L', category: 'cleaning', quantity: 8, unit: 'can', min_qty: 3, location: 'Housekeeping room' },
      { name: 'Garbage bags (large)', category: 'cleaning', quantity: 6, unit: 'roll', min_qty: 5, location: 'Housekeeping room' },
      { name: 'Fire extinguisher ABC 6 kg', category: 'safety', quantity: 12, unit: 'pcs', min_qty: 10, location: 'One per floor landing' },
      { name: 'Garden hose 30 m', category: 'garden', quantity: 2, unit: 'pcs', min_qty: 1, location: 'Garden shed' },
    ], async i => {
      if (one('SELECT id FROM inventory_items WHERE lower(name)=lower(?)', i.name)) return;
      must(await call(A.gov, 'POST', '/api/inventory', i), 'inventory');
    });
    await step('stock moves', async () => {
      const item = n => one('SELECT id FROM inventory_items WHERE name=?', n);
      const led = item('LED tube light 20W'), bags = item('Garbage bags (large)'), tape = item('PVC insulation tape');
      if (!led || one('SELECT COUNT(*) AS n FROM inventory_moves WHERE item_id=? AND change<0', led.id).n) return;
      must(await call(A.staff, 'POST', `/api/inventory/${led.id}/move`, { change: -2, note: 'Ground floor corridor, A wing', request_id: reqIds.R2 || undefined }), 'stock out');
      must(await call(A.gov, 'POST', `/api/inventory/${led.id}/move`, { change: 10, note: 'Purchase from the electrical wholesaler' }), 'stock in');
      if (tape) must(await call(A.staff, 'POST', `/api/inventory/${tape.id}/move`, { change: -1, note: 'Lift lobby wiring' }), 'stock out');
      if (bags) must(await call(A.gov, 'POST', `/api/inventory/${bags.id}/move`, { change: -3, note: 'Issued to housekeeping for the week' }), 'stock out');
    });

    // ---- waste: weekly schedule and the cleaners' collection log for the last week
    const WEEK = [];
    for (let d = 0; d < 7; d++) WEEK.push({ weekday: d, kind: 'wet', time: '07:30', note: 'Green bins at each wing entrance' });
    WEEK.push({ weekday: 2, kind: 'dry', time: '10:00', note: 'Blue bins' }, { weekday: 5, kind: 'dry', time: '10:00', note: 'Blue bins' },
      { weekday: 6, kind: 'recyclable', time: '11:00', note: 'Paper, plastic and glass, rinsed' }, { weekday: 6, kind: 'e-waste', time: '12:00', note: 'First Sunday of the month, near the clubhouse' });
    await each('waste schedule', WEEK.map(w => ({ ...w, name: `${w.kind} ${w.weekday}` })), async w => {
      if (one('SELECT id FROM waste_schedule WHERE weekday=? AND kind=?', w.weekday, w.kind)) return;
      must(await call(A.gov, 'POST', '/api/waste/schedule', { weekday: w.weekday, kind: w.kind, time: w.time, note: w.note }), 'schedule');
    });
    await step('waste log', async () => {
      if (!A.cleaner || one('SELECT COUNT(*) AS n FROM waste_logs WHERE user_id=?', A.cleaner.id).n) return;
      for (let d = 6; d >= 0; d--) {
        const date = addDays(today, -d), wd = (weekdayOf(date) + 6) % 7; // 0 = Monday, as in the schedule
        must(await call(A.cleaner, 'POST', '/api/waste/logs', { date, kind: 'wet', weight_kg: 85 + ((d * 17) % 30), note: 'All three wings' }), 'waste log');
        if (wd === 2 || wd === 5) must(await call(A.cleaner, 'POST', '/api/waste/logs', { date, kind: 'dry', weight_kg: 38 + d, note: 'Segregated at source' }), 'waste log');
        if (wd === 6) must(await call(A.cleaner, 'POST', '/api/waste/logs', { date, kind: 'recyclable', weight_kg: 22.5 }), 'waste log');
      }
    });

    // ---- vehicles and parking
    await each('vehicle', [['ananya', 'MH12 KL 4521', 'car', 'Hyundai i20', 'Blue'], ['rohan', 'MH12 PQ 7788', 'car', 'Tata Nexon', 'Grey'], ['vikram', 'MH14 GH 3210', 'bike', 'Royal Enfield Classic', 'Black'],
      ['arjun', 'MH12 RT 9090', 'scooter', 'TVS Jupiter', 'Silver'], ['ishita', 'MH12 ZX 1122', 'car', 'Maruti Baleno', 'Red'], ['siddharth', 'MH12 MN 5050', 'car', 'Kia Seltos', 'White']],
    async ([k, plate, type, make, color]) => {
      if (one('SELECT id FROM vehicles WHERE plate_key=?', plate.replace(/[^A-Za-z0-9]/g, '').toUpperCase())) return;
      must(await call(A[k], 'POST', '/api/vehicles', { plate, type, make, color }), 'vehicle');
    });
    await step('parking slots', async () => {
      if (!one("SELECT id FROM parking_slots WHERE code='PA-01'")) must(await call(A.gov, 'POST', '/api/parking', { prefix: 'PA-', from: 1, count: 8, kind: 'car', level: 'Basement 2' }), 'slots');
      if (!one("SELECT id FROM parking_slots WHERE code='PV-01'")) must(await call(A.gov, 'POST', '/api/parking', { prefix: 'PV-', from: 1, count: 3, kind: 'visitor', level: 'Ground' }), 'visitor slots');
      for (const [code, k, plate] of [['PA-01', 'ananya', 'MH12KL4521'], ['PA-02', 'rohan', 'MH12PQ7788'], ['PA-03', 'ishita', 'MH12ZX1122'], ['PA-04', 'siddharth', 'MH12MN5050']]) {
        const s = one('SELECT id, flat FROM parking_slots WHERE code=?', code), v = one('SELECT id FROM vehicles WHERE plate_key=?', plate);
        if (!s || s.flat || !A[k]) continue;
        must(await call(A.gov, 'POST', `/api/parking/${s.id}/assign`, { flat: A[k].flat, vehicle_id: v ? v.id : undefined }), 'assign slot');
      }
    });

    // ---- domestic workers registered with the society
    await each('worker', [
      { name: 'Kamala Example', role: 'housekeeping', phone: '+91 90000 50001', shift: 'Morning (7-11 am)', notes: 'Domestic help for A-101, A-203 and B-201. Police verification done.' },
      { name: 'Gauri Demo', role: 'housekeeping', phone: '+91 90000 50002', shift: 'Evening (5-8 pm)', notes: 'Cook for B-305 and C-204.' },
      { name: 'Prakash Sample', role: 'other', phone: '+91 90000 50003', shift: 'Day', notes: 'Driver for C-401.' },
      { name: 'Mohan Placeholder', role: 'gardener', phone: '+91 90000 50004', shift: 'Morning', notes: 'Society garden and terrace plants, Tue/Thu/Sat.' },
    ], async w => {
      if (one('SELECT id FROM workers WHERE name=?', w.name)) return;
      must(await call(A.gov, 'POST', '/api/admin/workers', { ...w, status: 'active' }), 'worker');
    });

    // ---- community cards (NFC) for residents and staff, gate taps and a staff shift
    const cardFor = ['owner1', 'tenant1', 'ananya', 'rohan', 'kavya', 'vikram', 'neha', 'arjun', 'ishita', 'siddharth', 'staff', 'cleaner', 'shop', 'laundry'];
    await each('card', cardFor.map(k => ({ key: k })), async ({ key }) => {
      const u = A[key]; if (!u) throw new Error('account missing');
      if (one('SELECT id FROM gate_cards WHERE user_id=? AND active=1', u.id)) return;
      must(await call(A.gov, 'POST', `/api/admin/users/${u.id}/card`, { serial: 'DEC0' + u.id.toString(16).toUpperCase().padStart(6, '0') }), 'card');
    });
    await step('staff shift', async () => {
      if (!A.staff || one('SELECT id FROM staff_shifts WHERE user_id=?', A.staff.id)) return;
      must(await call(A.staff, 'POST', '/api/staff/punch-in'), 'punch in');
    });
    await step('gate taps', async () => {
      if (!A.cleaner || one('SELECT id FROM gate_presence WHERE user_id=?', A.cleaner.id)) return;
      const serial = u => (one('SELECT serial FROM gate_cards WHERE user_id=? AND active=1', u.id) || {}).serial;
      for (const k of ['cleaner', 'ananya', 'rohan', 'ananya', 'shop']) if (A[k] && serial(A[k])) must(await call(A.guard, 'POST', '/api/gate/tap', { serial: serial(A[k]) }), 'tap');
    });

    // ---- visitor passes and the gate log
    await each('gate pass', [
      { by: 'ananya', visitor_name: 'Sneha (cousin)', purpose: 'Family visit', from: null, hours: 6, verify: true },
      { by: 'rohan', visitor_name: 'Dinner guests (4)', purpose: 'Dinner', from: [1, '18:00'], hours: 5 },
      { by: 'ishita', visitor_name: 'Carpenter from FixItAll', purpose: 'Wardrobe repair', from: null, hours: 4 },
      { by: 'kavya', visitor_name: 'Packers and movers', purpose: 'Sofa delivery', from: null, hours: 3, cancel: true },
    ], async p => {
      const u = A[p.by]; if (!u) throw new Error('account missing');
      if (one('SELECT id FROM gate_passes WHERE flat=? AND visitor_name=?', u.flat, p.visitor_name)) return;
      const from = p.from ? new Date(istIso(addDays(today, p.from[0]), p.from[1])) : new Date();
      const b = must(await call(u, 'POST', '/api/gate/passes', { visitor_name: p.visitor_name, purpose: p.purpose, valid_from: from.toISOString(), valid_until: new Date(from.getTime() + p.hours * 3600e3).toISOString() }), 'pass');
      if (p.verify) must(await call(A.guard, 'POST', '/api/gate/verify', { code: b.code }), 'verify pass');
      if (p.cancel) must(await call(u, 'POST', `/api/gate/passes/${b.id}/cancel`), 'cancel pass');
    });

    // ---- business directory (resident listings, committee approves; one waits for review) and reviews
    await each('business', [
      { by: 'ananya', name: "Ananya's Home Bakery", category: 'food', description: 'Eggless cakes, cookies and festive sweets made to order. Order a day ahead; delivery within the society.', phone: '+91 90000 10101', hours: 'Tue-Sun, 10 am - 8 pm', run_by_resident: true, approve: true },
      { by: 'rohan', name: 'Bright Minds Maths Tuition', category: 'tutoring', description: 'Maths and science for classes 6 to 10 (CBSE and State board). Small batches in the clubhouse study room.', phone: '+91 90000 10203', hours: 'Mon-Fri, 5 pm - 8 pm', run_by_resident: true, approve: true },
      { by: 'kavya', name: 'Stitch Studio Alterations', category: 'tailoring', description: 'Blouse stitching, alterations and fall-pico for sarees. Ready in 3 days.', phone: '+91 90000 10304', hours: 'Mon-Sat, 11 am - 7 pm', run_by_resident: true, approve: true },
      { by: 'vikram', name: 'Shree Ganesh Cycle and Bike Repairs', category: 'repairs', description: 'Puncture, servicing and battery for bikes and cycles. Two minutes from the main gate; pick-up from the parking for residents.', phone: '+91 90000 60001', hours: 'Daily, 9 am - 9 pm', run_by_resident: false, approve: true },
      { by: 'neha', name: 'Glow Home Salon', category: 'beauty', description: 'Haircuts, threading and facials at home for women and children.', phone: '+91 90000 20305', hours: 'By appointment', run_by_resident: true, approve: false },
    ], async b => {
      const u = A[b.by]; if (!u) throw new Error('account missing');
      if (one('SELECT id FROM business_listings WHERE name=?', b.name)) return;
      const { approve, by, ...body } = b; // eslint-disable-line no-unused-vars
      const id = must(await call(u, 'POST', '/api/business', body), 'listing').id;
      if (approve) must(await call(A.com, 'POST', `/api/business/${id}/decide`, { decision: 'approve' }), 'approve listing');
    });
    await each('business review', [['kavya', "Ananya's Home Bakery", 5, 'The chocolate walnut cake was a hit at our party!'], ['arjun', "Ananya's Home Bakery", 4, 'Lovely cookies, order early before festivals.'],
      ['ishita', 'Bright Minds Maths Tuition', 5, 'Patient teacher, my son finally enjoys algebra.'], ['owner1', 'Shree Ganesh Cycle and Bike Repairs', 4, 'Quick puncture repair, fair price.']],
    async ([k, name, stars, review]) => {
      const l = one("SELECT id FROM business_listings WHERE name=? AND status='approved'", name), u = A[k];
      if (!l || !u || one('SELECT 1 AS x FROM business_reviews WHERE listing_id=? AND user_id=?', l.id, u.id)) return;
      must(await call(u, 'PUT', `/api/business/${l.id}/review`, { stars, review }), 'review');
    });

    // ---- daycare: two providers, an approved place (with today's drop-off on weekdays) and a request waiting
    await each('daycare provider', [
      { name: 'Little Sprouts Daycare', age_min: 1, age_max: 5, capacity: 12, hours: 'Mon-Fri, 8:30 am - 6:30 pm', fee_month: 6500, location: 'Clubhouse ground floor, C wing side', phone: '+91 90000 70001', notes: 'Meals included. Trained carers; nap room and a covered play area.' },
      { name: 'Tiny Steps Activity Centre', age_min: 3, age_max: 8, capacity: 20, hours: 'Mon-Fri, 2 pm - 7 pm', fee_month: 4500, location: 'Party hall annexe, A wing', phone: '+91 90000 70002', notes: 'After-school care with homework help, art and outdoor games.' },
    ], async p => {
      if (one('SELECT id FROM daycare_providers WHERE name=?', p.name)) return;
      must(await call(A.gov, 'POST', '/api/daycare/providers', p), 'daycare provider');
    });
    await each('daycare enrolment', [
      { by: 'ishita', provider: 'Little Sprouts Daycare', child_name: 'Aadya', child_age: 3, start: 0, days: ['mon', 'tue', 'wed', 'thu', 'fri'], approve: true },
      { by: 'arjun', provider: 'Tiny Steps Activity Centre', child_name: 'Vihaan', child_age: 6, start: 7, days: ['mon', 'wed', 'fri'], approve: false },
    ], async e => {
      const u = A[e.by], p = one('SELECT id FROM daycare_providers WHERE name=? AND active=1', e.provider);
      if (!u || !p) throw new Error('account or provider missing');
      if (one('SELECT id FROM daycare_enrolments WHERE flat=? AND child_name=?', u.flat, e.child_name)) return;
      const id = must(await call(u, 'POST', '/api/daycare/enrolments', { provider_id: p.id, child_name: e.child_name, child_age: e.child_age, start_date: addDays(today, e.start), days: e.days }), 'enrolment').id;
      if (e.approve) {
        must(await call(A.gov, 'POST', `/api/daycare/enrolments/${id}/decide`, { decision: 'approve' }), 'approve enrolment');
        const wd = weekdayOf(today);
        if (wd >= 1 && wd <= 5 && T.time >= '08:30') { const r = await call(A.gov, 'POST', `/api/daycare/enrolments/${id}/checkin`); if (ok(r)) stats.created++; }
      }
    });

    // ---- chat: residents write to the committee desk, the committee replies; two neighbours talk
    await each('chat', [
      { by: 'kavya', body: 'Hello, could the water tank cleaning be moved to a Sunday? Many of us work from home on Saturdays.', reply: 'Thanks Kavya. The contractor only has Saturday free this month; we will ask for a Sunday next time.' },
      { by: 'owner1', body: 'When will the new car parking stickers be issued?' },
      { by: 'ishita', body: 'The C wing pump is much quieter now, thank you for the quick approval.', reply: 'Glad to hear it! Do tell us if the noise comes back.' },
    ], async m => {
      const u = A[m.by]; if (!u) throw new Error('account missing');
      if (one('SELECT id FROM chat_messages WHERE sender_id=? AND body=?', u.id, m.body)) return;
      const r = must(await call(u, 'POST', '/api/chat/desk', { body: m.body }), 'desk message');
      if (m.reply) must(await call(A.com, 'POST', `/api/chat/${r.conversation_id}/messages`, { body: m.reply }), 'desk reply');
    });
    await step('neighbour chat', async () => {
      if (!A.ananya || !A.kavya) throw new Error('account missing');
      const first = 'Hi Kavya! Are you joining the yoga session on the lawn this Sunday?';
      if (one('SELECT id FROM chat_messages WHERE sender_id=? AND body=?', A.ananya.id, first)) return;
      const r = must(await call(A.ananya, 'POST', '/api/chat/direct', { user_id: A.kavya.id, body: first }), 'direct message');
      must(await call(A.kavya, 'POST', `/api/chat/${r.conversation_id}/messages`, { body: 'Yes! I will bring an extra mat if you need one.' }), 'reply');
      must(await call(A.ananya, 'POST', `/api/chat/${r.conversation_id}/messages`, { body: 'Perfect, see you at 7. I will bring some banana muffins.' }), 'reply');
    });

    // ---- past events (no route creates an event in the past): raw insert, audited, RSVPs through the route
    await each('past event', [
      { title: 'Diwali get-together', days: -36, hm: '19:00', location: 'Clubhouse lawn', description: 'Rangoli competition, diyas and a sweets potluck.', rsvp: ['owner1', 'ananya', 'rohan', 'kavya', 'ishita', 'arjun'] },
      { title: 'Blood donation camp', days: -12, hm: '10:00', location: 'Clubhouse hall', description: 'With the city blood bank. 42 units collected, thank you!', rsvp: ['vikram', 'neha', 'siddharth'] },
    ], async e => {
      let id = (one('SELECT id FROM events WHERE title=?', e.title) || {}).id;
      if (!id) {
        id = Number(exec('INSERT INTO events(title,description,starts_at,location,created_by) VALUES(?,?,?,?,?)', e.title, e.description, `${addDays(today, e.days)}T${e.hm}`, e.location, A.com.id).lastInsertRowid);
        audit(A.com.id, 'event', id, 'created', `${e.title} (demo, past)`); stats.created++;
      }
      await rsvps(id, e.rsvp);
    });
  }

  // ---- time-relative items: also topped up on later boots so the demo never looks stale
  refreshAccounts();
  const nextSunday = addDays(today, ((7 - weekdayOf(today)) % 7) || 7);
  const nye = `${today.slice(0, 4)}-12-31`;
  await each('event', [
    { title: 'Sunday yoga on the lawn', date: nextSunday, hm: '07:00', location: 'Garden lawn', description: 'Gentle yoga for all ages with a certified instructor. Bring a mat and water.', rsvp: ['ananya', 'kavya', 'owner1'] },
    { title: "Children's drawing competition", date: addDays(today, 6), hm: '16:00', location: 'Clubhouse hall', description: 'Theme: My green society. Ages 4 to 14, three groups. Paper provided; bring your own colours.', rsvp: ['ishita', 'arjun'] },
    { title: 'Annual General Meeting', date: addDays(today, 12), hm: '11:00', location: 'Clubhouse hall', description: 'Accounts, next year\'s maintenance charges, the solar panel proposal and committee elections.', rsvp: ['owner1', 'rohan', 'vikram', 'siddharth', 'neha'] },
    ...(nye > today ? [{ title: "New Year's Eve potluck", date: nye, hm: '20:00', location: 'Clubhouse lawn', description: 'Bring one dish to share. Music, games for children and a bonfire.', rsvp: ['ananya', 'rohan', 'kavya', 'vikram', 'ishita', 'tenant1'] }] : []),
  ], async e => {
    const at = `${e.date}T${e.hm}`;
    if (at <= nowLocal) return;
    const have = one('SELECT id FROM events WHERE title=? AND starts_at>=?', e.title, nowLocal);
    if (have) { if (!marked) await rsvps(have.id, e.rsvp); return; } // a half-finished first run completes its RSVPs
    const id = must(await call(A.com, 'POST', '/api/events', { title: e.title, description: e.description, starts_at: at, location: e.location }), 'event').id;
    await rsvps(id, e.rsvp);
  });
  await each('carpool ride', [
    { by: 'rohan', to_place: 'Hinjewadi Phase 1 (IT Park)', d: 1, hm: '08:30', seats: 3, cost_per_seat: 60, note: 'Leaving from the main gate. AC car, no smoking.', rider: 'vikram' },
    { by: 'arjun', to_place: 'Pune Airport (Lohegaon)', d: 3, hm: '05:30', seats: 2, cost_per_seat: 250, note: 'Early flight, room for two small bags each.' },
  ], async c => {
    const u = A[c.by]; if (!u) throw new Error('account missing');
    if (one("SELECT id FROM carpool_rides WHERE driver_id=? AND to_place=? AND status='open' AND depart_at>?", u.id, c.to_place, nowLocal)) return;
    const id = must(await call(u, 'POST', '/api/carpool', { to_place: c.to_place, depart_at: `${addDays(today, c.d)}T${c.hm}`, seats: c.seats, cost_per_seat: c.cost_per_seat, note: c.note }), 'ride').id;
    if (c.rider && A[c.rider]) {
      const x = must(await call(A[c.rider], 'POST', `/api/carpool/${id}/request`, { seats: 1 }), 'seat request').id;
      must(await call(u, 'POST', `/api/carpool/requests/${x}/decide`, { decision: 'accept' }), 'accept seat');
    }
  });
  await each('amenity booking', [
    { by: 'ananya', amenity: 'Party hall', d: 4, start: '16:00', note: "Daughter's 8th birthday" },
    { by: 'rohan', amenity: 'Badminton court', d: 1, start: '07:00', note: 'Doubles with neighbours' },
    { by: 'kavya', amenity: 'Clubhouse', d: 2, start: '18:00', note: 'Book club meeting' },
    { by: 'vikram', amenity: 'Swimming pool', d: 1, start: '17:00' },
    { by: 'ishita', amenity: 'Gym', d: 1, start: '06:00' },
  ], async b => {
    const u = A[b.by], a = one('SELECT id FROM amenities WHERE name=? AND active=1', b.amenity);
    if (!u || !a) throw new Error('account or amenity missing');
    if (one("SELECT id FROM amenity_bookings WHERE amenity_id=? AND flat=? AND status='booked' AND date>=?", a.id, u.flat, today)) return;
    must(await call(u, 'POST', '/api/bookings', { amenity_id: a.id, date: addDays(today, b.d), start: b.start, note: b.note }), 'booking');
  });

  // rent over UPI (rent.js, docs/rent-api.md): every boot, so last month is always paid and this month due
  await step('rent over UPI', () => require('./rent').demo({ A, call, must, one, prevPeriod, imgDir: IMG }));

  if (!marked && stats.failed === 0) {
    exec('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', MARKER, new Date().toISOString());
    audit(null, 'settings', null, 'demo_seeded', `${stats.created} demo items`);
  }
  say(`${marked ? 'refreshed' : 'seeded'} ${stats.created} items in ${((Date.now() - t0) / 1000).toFixed(1)} s${stats.failed ? `, ${stats.failed} skipped (retried next boot)` : ''}`);
  return stats;
}

module.exports = { enabled, run, MARKER, HOUSEHOLDS };
