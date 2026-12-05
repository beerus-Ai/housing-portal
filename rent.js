// Rent over UPI (2026-12-05, contract docs/rent-api.md). Node, web, /m/ and Flutter only (the Java port does not have it).
// There is no payment gateway: money moves in the tenant's own UPI app (Google Pay, PhonePe, Paytm, BHIM...).
//   1. The flat owner saves a payee: UPI ID (VPA) and name, optionally their UPI QR image (we try to read the UPI ID
//      from it). Never a bank account or IFSC.
//   2. Rent amount and due day sit on the tenant's lease (owner or committee). A bill per tenant and month is created
//      lazily, when someone looks (idempotent: UNIQUE(tenant_id, period); months are IST).
//   3. The tenant pays from our screen (a upi://pay link with the amount filled in, or our QR) and comes back to
//      "Add your receipt": UTR, paid-on date, screenshot -> status submitted. Self-reported: nothing here can see the
//      bank. The UPI app's own answer (Flutter on Android) only pre-fills the form; it is stored as unverified.
//   4. The owner checks their bank or UPI app and confirms (paid) or rejects with a reason (back to due).
// The committee sees a read-only overview; receipt images only for the head or sysadmin. Every change is audited.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const U = require('./lib/upi-qr');

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = p => `${MON[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const nextPeriod = p => { const y = Number(p.slice(0, 4)), m = Number(p.slice(5, 7)); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const money = v => Math.round(Number(v) * 100) / 100;
const rupees = n => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const STATUSES = ['due', 'submitted', 'paid'];
const APP_STATUS = ['success', 'failure', 'submitted', 'cancelled'];
const MAX_MONTHS = 24; // never back-fill more than this many bills in one go
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
// The real file signature, not the declared type.
const sniff = b => (b.length >= 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? '.jpg'
  : b.length >= 12 && b.readUInt32BE(0) === 0x89504e47 ? '.png'
    : b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? '.webp' : null);

module.exports = function mountRent(app, c) {
  const { q, one, run, log, notify, auth, str, committeeIds, isGov, istNow } = c;
  const basePath = c.basePath || '';
  const uploadDir = c.uploadDir;
  const clock = c.clock || (() => new Date());
  const today = () => istNow(clock()).date;

  // ---- schema (kept here so other branches editing db.js do not collide)
  run(`CREATE TABLE IF NOT EXISTS rent_payees(
    flat TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id), vpa TEXT NOT NULL, payee_name TEXT NOT NULL,
    qr_file TEXT, qr_read INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  run(`CREATE TABLE IF NOT EXISTS rent_bills(
    id INTEGER PRIMARY KEY, tenant_id INTEGER NOT NULL REFERENCES users(id), flat TEXT NOT NULL, period TEXT NOT NULL,
    amount REAL NOT NULL, due_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'due', utr TEXT, paid_on TEXT, receipt_file TEXT,
    app_status TEXT, submitted_at TEXT, confirmed_by INTEGER REFERENCES users(id), confirmed_at TEXT, reject_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(tenant_id, period))`);
  run('CREATE UNIQUE INDEX IF NOT EXISTS rent_bills_utr ON rent_bills(utr) WHERE utr IS NOT NULL');
  run('CREATE INDEX IF NOT EXISTS rent_bills_flat ON rent_bills(flat, status)');
  const leaseCols = q('PRAGMA table_info(leases)').map(x => x.name);
  for (const [name, type] of [['rent_amount', 'REAL'], ['rent_due_day', 'INTEGER'], ['rent_start', 'TEXT']]) if (!leaseCols.includes(name)) run(`ALTER TABLE leases ADD COLUMN ${name} ${type}`);

  // ---- uploads: kept in memory, checked, then written with a random name
  const mem = (field, max, label) => (req, res, next) => multer({ storage: multer.memoryStorage(), limits: { fileSize: max, files: 1 },
    fileFilter: (r, f, cb) => cb(EXT[f.mimetype] ? null : new Error('Only JPEG, PNG or WebP images are allowed'), !!EXT[f.mimetype]) })
    .single(field)(req, res, err => {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `${label} must be ${max / 1048576} MB or smaller` : err.code === 'LIMIT_UNEXPECTED_FILE' ? 'One image only' : err.message });
      if (req.file && !sniff(req.file.buffer)) return res.status(400).json({ error: 'File is not a valid JPEG, PNG or WebP image' });
      next();
    });
  const save = buf => { const name = crypto.randomUUID() + sniff(buf); fs.writeFileSync(path.join(uploadDir, name), buf); return name; };
  const drop = name => { if (name) try { fs.unlinkSync(path.join(uploadDir, path.basename(name))); } catch { /* gone */ } };
  const send = (res, name) => res.set('Cache-Control', 'private, max-age=600').sendFile(path.join(uploadDir, path.basename(name)), err => { if (err && !res.headersSent) res.status(404).end(); });

  // ---- who is who
  const approvedRes = "role='resident' AND status='approved'";
  const ownersOf = flat => q(`SELECT id, name FROM users WHERE ${approvedRes} AND resident_type='owner' AND flat=?`, flat);
  const tenantsOf = flat => q(`SELECT id, name, flat FROM users WHERE ${approvedRes} AND resident_type='tenant' AND flat=? ORDER BY id`, flat);
  const isOwnerOf = (u, flat) => u.role === 'resident' && u.resident_type === 'owner' && !!u.flat && u.flat === flat;
  const resident = (req, res, next) => (req.user.role === 'resident' && req.user.flat ? next() : res.status(403).json({ error: 'Rent is for flat owners and tenants' }));
  const ownerOnly = (req, res, next) => (req.user.role === 'resident' && req.user.resident_type === 'owner' && req.user.flat ? next() : res.status(403).json({ error: 'Only the flat owner can do this' }));
  const tenantOnly = (req, res, next) => (req.user.role === 'resident' && req.user.resident_type === 'tenant' && req.user.flat ? next() : res.status(403).json({ error: 'Only the tenant pays rent here' }));
  const admin = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only' }));
  // Tell the flat owner(s); if the flat has no approved owner, the committee hears instead.
  const tellOwners = (flat, msg) => { const os = ownersOf(flat); for (const o of os.length ? os : committeeIds().map(id => ({ id }))) notify(o.id, msg); };

  // ---- bills
  const dueDateOf = (period, day) => `${period}-${String(Math.min(28, Math.max(1, day))).padStart(2, '0')}`;
  // Months a tenant owes rent for, up to today: from rent_start (or the lease start, whichever is later) to the
  // current IST month, capped at the lease end.
  const periodsFor = (lease, cur) => {
    if (!lease || !(lease.rent_amount > 0) || !lease.rent_due_day) return [];
    let from = lease.rent_start && PERIOD.test(lease.rent_start) ? lease.rent_start : cur;
    if (lease.start_date && lease.start_date.slice(0, 7) > from) from = lease.start_date.slice(0, 7);
    const to = lease.end_date && lease.end_date.slice(0, 7) < cur ? lease.end_date.slice(0, 7) : cur;
    const out = [];
    for (let p = from; p <= to && out.length < MAX_MONTHS; p = nextPeriod(p)) out.push(p);
    return out.slice(-MAX_MONTHS);
  };
  // Idempotent: INSERT OR IGNORE on (tenant_id, period). actorId = whoever was looking (audit).
  const ensureBills = (tenant, actorId) => {
    const lease = one('SELECT * FROM leases WHERE user_id=?', tenant.id);
    for (const p of periodsFor(lease, today().slice(0, 7))) {
      const r = run('INSERT OR IGNORE INTO rent_bills(tenant_id,flat,period,amount,due_date) VALUES(?,?,?,?,?)', tenant.id, tenant.flat, p, money(lease.rent_amount), dueDateOf(p, lease.rent_due_day));
      if (r.changes) log(actorId || null, 'rent_bill', Number(r.lastInsertRowid), 'created', `flat ${tenant.flat} ${p} ${rupees(lease.rent_amount)}`);
    }
    return lease;
  };
  const payeeOf = flat => one('SELECT * FROM rent_payees WHERE flat=?', flat);
  const note = b => `Rent ${b.flat} ${monthLabel(b.period)}`;
  // receipts: the tenant who paid, an owner of the flat, the head or sysadmin
  const canSeeReceipt = (u, b) => u.id === b.tenant_id || isOwnerOf(u, b.flat) || (u.role === 'admin' && isGov(u));
  const view = (b, u, payee) => {
    if (!b) return null;
    const t = today(), by = b.confirmed_by ? one('SELECT name FROM users WHERE id=?', b.confirmed_by) : null;
    const tn = one('SELECT name FROM users WHERE id=?', b.tenant_id);
    return {
      id: b.id, tenant_id: b.tenant_id, tenant_name: tn ? tn.name : '', flat: b.flat, period: b.period, month: monthLabel(b.period), amount: b.amount,
      due_date: b.due_date, status: b.status, overdue: b.status === 'due' && t > b.due_date, utr: b.utr, paid_on: b.paid_on,
      app_status: b.app_status, app_status_verified: false, submitted_at: b.submitted_at, confirmed_at: b.confirmed_at, confirmed_by_name: by ? by.name : null,
      reject_reason: b.status === 'due' ? b.reject_reason : null,
      receipt_url: b.receipt_file && u && canSeeReceipt(u, b) ? `${basePath}/api/rent/bills/${b.id}/receipt` : null,
      // the link the tenant pays with (only while it is due and a payee is set)
      upi_link: payee && b.status === 'due' && u && u.id === b.tenant_id ? U.upiLink({ vpa: payee.vpa, name: payee.payee_name, amount: b.amount, note: note(b) }) : null,
      note: note(b),
    };
  };
  const terms = l => (l ? { rent_amount: l.rent_amount, rent_due_day: l.rent_due_day, rent_start: l.rent_start, lease_start: l.start_date, lease_end: l.end_date } : null);
  const payeeView = (p, full) => (p ? { payee_name: p.payee_name, vpa: full ? p.vpa : U.maskVpa(p.vpa), has_qr: !!p.qr_file, qr_read: !!p.qr_read,
    qr_url: full && p.qr_file ? `${basePath}/api/rent/payee/qr` : null, updated_at: p.updated_at } : null);
  const bills = (where, ...p) => q(`SELECT * FROM rent_bills WHERE ${where} ORDER BY period DESC, id DESC`, ...p);
  // the bill to pay now: the oldest one not paid yet, else the newest
  const currentOf = list => [...list].reverse().find(b => b.status !== 'paid') || list[0] || null;

  // ---- GET /api/rent: the tenant's or the owner's rent page
  app.get('/api/rent', auth, resident, (req, res) => {
    const u = req.user, t = today();
    if (u.resident_type === 'tenant') {
      const lease = ensureBills(u, u.id), payee = payeeOf(u.flat), list = bills('tenant_id=?', u.id);
      const cur = currentOf(list);
      return res.json({ role: 'tenant', flat: u.flat, today: t, terms: terms(lease), payee: payeeView(payee, true),
        current: view(cur, u, payee), bills: list.map(b => view(b, u, payee)) });
    }
    if (u.resident_type !== 'owner') return res.status(403).json({ error: 'The flat owner and the tenant see rent' });
    const payee = payeeOf(u.flat);
    const tenants = tenantsOf(u.flat).map(tn => {
      const lease = ensureBills(tn, u.id), list = bills('tenant_id=?', tn.id).slice(0, 12);
      return { id: tn.id, name: tn.name, terms: terms(lease), has_lease: !!lease, current: view(currentOf(list), u, payee), bills: list.map(b => view(b, u, payee)) };
    });
    res.json({ role: 'owner', flat: u.flat, today: t, payee: payeeView(payee, true), tenants,
      to_confirm: bills("flat=? AND status='submitted'", u.flat).map(b => view(b, u, payee)) });
  });

  // ---- owner: the payee for the flat (multipart: vpa, payee_name, optional image "qr", optional remove_qr=1)
  app.put('/api/rent/payee', auth, ownerOnly, mem('qr', 2 * 1048576, 'The QR image'), (req, res) => {
    const u = req.user, b = req.body || {}, old = payeeOf(u.flat);
    let decoded = null, qrRead = false;
    if (req.file) {
      const text = U.readQr(req.file.buffer);
      decoded = text ? U.parseUpi(text) : null;
      qrRead = !!(decoded && U.validVpa(decoded.pa));
    }
    const typed = U.normVpa(str(b.vpa, 60));
    if (typed && qrRead && typed !== U.normVpa(decoded.pa)) return res.status(400).json({ error: `The QR code pays ${decoded.pa}, but the UPI ID typed is ${typed}. Check which one is right.` });
    const vpa = typed || (qrRead ? U.normVpa(decoded.pa) : '');
    if (!vpa) return res.status(400).json({ error: req.file ? 'We could not read a UPI ID from that image. Type the UPI ID too.' : 'Type the UPI ID, for example name@okaxis' });
    const bad = U.vpaProblem(vpa);
    if (bad) return res.status(400).json({ error: bad });
    const name = str(b.payee_name, 100) || (qrRead && str(decoded.pn, 100)) || (old && old.payee_name) || u.name;
    if (name.length < 2) return res.status(400).json({ error: 'Payee name must be at least 2 characters' });
    if (/\d{9,}/.test(name.replace(/\s/g, ''))) return res.status(400).json({ error: 'Payee name cannot hold account numbers' });
    let qrFile = old ? old.qr_file : null, qrFlag = old ? old.qr_read : 0;
    if (req.file) { qrFile = save(req.file.buffer); qrFlag = qrRead ? 1 : 0; }
    else if (b.remove_qr === '1' || b.remove_qr === true) { qrFile = null; qrFlag = 0; }
    run(`INSERT INTO rent_payees(flat,owner_id,vpa,payee_name,qr_file,qr_read,updated_at) VALUES(?,?,?,?,?,?,datetime('now'))
      ON CONFLICT(flat) DO UPDATE SET owner_id=excluded.owner_id, vpa=excluded.vpa, payee_name=excluded.payee_name, qr_file=excluded.qr_file, qr_read=excluded.qr_read, updated_at=excluded.updated_at`,
    u.flat, u.id, vpa, name, qrFile, qrFlag);
    if (old && old.qr_file && old.qr_file !== qrFile) drop(old.qr_file);
    log(u.id, 'rent_payee', u.id, old ? 'payee_updated' : 'payee_set', `flat ${u.flat} vpa ${vpa} name ${name}${req.file ? ` qr ${qrRead ? 'read' : 'not read'}` : ''}${!req.file && qrFile === null && old && old.qr_file ? ' qr removed' : ''}`);
    // no UPI ID in notifications
    if (!old || old.vpa !== vpa) for (const tn of tenantsOf(u.flat)) notify(tn.id, `The flat owner ${old ? 'changed' : 'set'} where rent for flat ${u.flat} is paid (payee: ${name})`);
    res.json({ payee: payeeView(payeeOf(u.flat), true), qr_read: qrRead, from_qr: !typed && qrRead });
  });
  // the owner's uploaded QR image: the owner and the tenants of that flat
  app.get('/api/rent/payee/qr', auth, resident, (req, res) => {
    const p = payeeOf(req.user.flat);
    if (!p || !p.qr_file || !['owner', 'tenant'].includes(req.user.resident_type)) return res.status(404).json({ error: 'No QR image' });
    send(res, p.qr_file);
  });

  // ---- rent amount and due day on the tenant's lease: an owner of that flat, or the committee
  app.put('/api/rent/terms/:tenantId', auth, (req, res) => {
    const u = req.user;
    const tn = one(`SELECT id, name, flat FROM users WHERE id=? AND ${approvedRes} AND resident_type='tenant'`, Number(req.params.tenantId) || 0);
    if (u.role !== 'admin' && !(tn && isOwnerOf(u, tn.flat))) return res.status(403).json({ error: 'Only the owner of the flat or the committee sets the rent' });
    if (!tn) return res.status(404).json({ error: 'Tenant not found' });
    const lease = one('SELECT * FROM leases WHERE user_id=?', tn.id);
    if (!lease) return res.status(409).json({ error: 'The committee records the lease first (Leases)' });
    const b = req.body || {}, amount = Number(b.rent_amount), day = Number(b.rent_due_day), cur = today().slice(0, 7);
    if (!Number.isFinite(amount) || amount < 1 || amount > 1e7) return res.status(400).json({ error: 'Rent must be a number of rupees from 1' });
    if (!Number.isInteger(day) || day < 1 || day > 28) return res.status(400).json({ error: 'Due day must be a day of the month from 1 to 28' });
    const start = b.rent_start == null || b.rent_start === '' ? (lease.rent_start || cur) : String(b.rent_start);
    if (!PERIOD.test(start)) return res.status(400).json({ error: 'Rent starts must be a month like 2026-12' });
    if (start < lease.start_date.slice(0, 7) || start > lease.end_date.slice(0, 7)) return res.status(400).json({ error: 'Rent must start within the lease' });
    run('UPDATE leases SET rent_amount=?, rent_due_day=?, rent_start=? WHERE user_id=?', money(amount), day, start, tn.id);
    // bills not paid or submitted yet from this month on follow the new terms
    for (const x of bills("tenant_id=? AND status='due' AND period>=?", tn.id, cur)) run('UPDATE rent_bills SET amount=?, due_date=? WHERE id=?', money(amount), dueDateOf(x.period, day), x.id);
    log(u.id, 'lease', tn.id, 'rent_terms_set', `${rupees(amount)} due on day ${day} from ${start}`);
    notify(tn.id, `Your rent is ${rupees(amount)} a month, due on day ${day} (from ${monthLabel(start)})`);
    if (u.role === 'admin') for (const o of ownersOf(tn.flat)) notify(o.id, `The committee set the rent for ${tn.name} (flat ${tn.flat}): ${rupees(amount)}, due on day ${day}`);
    res.json({ terms: terms(one('SELECT * FROM leases WHERE user_id=?', tn.id)) });
  });

  // ---- tenant: "I paid" (multipart: utr, paid_on, image "receipt", optional app_status from the UPI app)
  app.post('/api/rent/bills/:id/submit', auth, tenantOnly, mem('receipt', 5 * 1048576, 'The receipt'), (req, res) => {
    const u = req.user, b = one('SELECT * FROM rent_bills WHERE id=? AND tenant_id=?', Number(req.params.id) || 0, u.id);
    if (!b) return res.status(404).json({ error: 'Rent bill not found' });
    if (b.status !== 'due') return res.status(409).json({ error: b.status === 'paid' ? 'This rent is already paid' : 'Already sent. Waiting for the owner to confirm.' });
    const body = req.body || {};
    const utr = String(body.utr == null ? '' : body.utr).replace(/[\s-]/g, '').toUpperCase().slice(0, 40);
    if (!/^[A-Z0-9]{6,35}$/.test(utr)) return res.status(400).json({ error: 'UTR / UPI reference must be 6 to 35 letters or digits (usually 12 digits)' });
    const paidOn = String(body.paid_on || '');
    if (!validDate(paidOn) || paidOn > today()) return res.status(400).json({ error: 'Paid on must be a date, not in the future' });
    if (paidOn < addDays(`${b.period}-01`, -60)) return res.status(400).json({ error: `Paid on is too long before ${monthLabel(b.period)}` });
    if (!req.file) return res.status(400).json({ error: 'Add a screenshot of the payment receipt' });
    const appStatus = APP_STATUS.includes(String(body.app_status || '').toLowerCase()) ? String(body.app_status).toLowerCase() : null;
    if (one('SELECT id FROM rent_bills WHERE utr=?', utr)) return res.status(409).json({ error: 'This UTR was already used for a rent payment. Check the reference.' });
    const file = save(req.file.buffer);
    try {
      const r = run(`UPDATE rent_bills SET status='submitted', utr=?, paid_on=?, receipt_file=?, app_status=?, submitted_at=datetime('now'), reject_reason=NULL WHERE id=? AND status='due'`, utr, paidOn, file, appStatus, b.id);
      if (!r.changes) { drop(file); return res.status(409).json({ error: 'Already sent. Waiting for the owner to confirm.' }); }
    } catch (e) { drop(file); return res.status(409).json({ error: 'This UTR was already used for a rent payment. Check the reference.' }); }
    log(u.id, 'rent_bill', b.id, 'submitted', `UTR ${utr} ${rupees(b.amount)} paid on ${paidOn}${appStatus ? ` (UPI app said ${appStatus}, unverified)` : ''}`);
    tellOwners(b.flat, `${u.name} says rent for ${monthLabel(b.period)} (${rupees(b.amount)}) is paid. Check your bank and confirm it.`);
    res.json(view(one('SELECT * FROM rent_bills WHERE id=?', b.id), u, null));
  });

  // ---- owner: confirm or reject
  const ownerBill = (req, res) => {
    const b = one('SELECT * FROM rent_bills WHERE id=?', Number(req.params.id) || 0);
    if (!b || !isOwnerOf(req.user, b.flat)) { res.status(404).json({ error: 'Rent bill not found' }); return null; }
    if (b.status !== 'submitted') { res.status(409).json({ error: b.status === 'paid' ? 'Already confirmed' : 'The tenant has not sent this payment yet' }); return null; }
    return b;
  };
  app.post('/api/rent/bills/:id/confirm', auth, ownerOnly, (req, res) => {
    const b = ownerBill(req, res); if (!b) return;
    run("UPDATE rent_bills SET status='paid', confirmed_by=?, confirmed_at=datetime('now') WHERE id=? AND status='submitted'", req.user.id, b.id);
    log(req.user.id, 'rent_bill', b.id, 'confirmed', `UTR ${b.utr} ${rupees(b.amount)} ${b.period}`);
    notify(b.tenant_id, `Rent for ${monthLabel(b.period)} (${rupees(b.amount)}) is confirmed by the flat owner`);
    res.json(view(one('SELECT * FROM rent_bills WHERE id=?', b.id), req.user, null));
  });
  app.post('/api/rent/bills/:id/reject', auth, ownerOnly, (req, res) => {
    const reason = str(req.body && req.body.reason, 200);
    if (reason.length < 3) return res.status(400).json({ error: 'Say why, so the tenant can fix it (3 to 200 characters)' });
    const b = ownerBill(req, res); if (!b) return;
    run("UPDATE rent_bills SET status='due', utr=NULL, paid_on=NULL, receipt_file=NULL, app_status=NULL, submitted_at=NULL, reject_reason=? WHERE id=?", reason, b.id);
    drop(b.receipt_file);
    log(req.user.id, 'rent_bill', b.id, 'rejected', `UTR ${b.utr}: ${reason}`);
    notify(b.tenant_id, `The flat owner could not confirm rent for ${monthLabel(b.period)}: ${reason}. Please check and send it again.`);
    res.json(view(one('SELECT * FROM rent_bills WHERE id=?', b.id), req.user, null));
  });

  // ---- receipt image (same rule as the receipt_url field)
  app.get('/api/rent/bills/:id/receipt', auth, (req, res) => {
    const b = one('SELECT * FROM rent_bills WHERE id=?', Number(req.params.id) || 0);
    if (!b || !b.receipt_file || !canSeeReceipt(req.user, b)) return res.status(404).json({ error: 'Receipt not found' });
    send(res, b.receipt_file);
  });

  // ---- committee: read-only overview per tenant (flat), receipts only for the head or sysadmin
  app.get('/api/admin/rent', auth, admin, (req, res) => {
    const gov = isGov(req.user), cur = today().slice(0, 7);
    const ts = q(`SELECT id, name, flat FROM users WHERE ${approvedRes} AND resident_type='tenant' AND flat IS NOT NULL AND flat!='' ORDER BY flat, id`);
    const rows = ts.map(tn => {
      const lease = ensureBills(tn, req.user.id), p = payeeOf(tn.flat), list = bills('tenant_id=?', tn.id);
      const now = list.find(b => b.period === cur), paid = list.filter(b => b.status === 'paid');
      return { tenant_id: tn.id, tenant_name: tn.name, flat: tn.flat, has_lease: !!lease, rent_amount: lease ? lease.rent_amount : null, rent_due_day: lease ? lease.rent_due_day : null,
        payee: payeeView(p, false), this_month: now ? { period: now.period, status: now.status, overdue: now.status === 'due' && today() > now.due_date, amount: now.amount } : null,
        unpaid: list.filter(b => b.status !== 'paid').length, waiting: list.filter(b => b.status === 'submitted').length, last_paid: paid[0] ? paid[0].period : null,
        receipts: gov ? list.filter(b => b.receipt_file).slice(0, 6).map(b => ({ id: b.id, period: b.period, utr: b.utr, url: `${basePath}/api/rent/bills/${b.id}/receipt` })) : undefined };
    });
    res.json({ month: cur, rows, totals: { tenants: rows.length, with_rent: rows.filter(r => r.rent_amount).length, without_payee: rows.filter(r => r.rent_amount && !r.payee).length,
      overdue: rows.filter(r => r.this_month && r.this_month.overdue).length, waiting: rows.reduce((s, r) => s + r.waiting, 0) } });
  });
};

// ---- demo data (demo.js): owner C-401 (Siddharth Fictional) and tenant Rahul Rentkar. Idempotent on every boot:
// a payee with a clearly fake UPI ID, rent terms, last month paid and confirmed (with a drawn receipt), this month due.
module.exports.demo = async ({ A, call, must, one, prevPeriod, imgDir }) => {
  const owner = A.siddharth, tenant = A.rahul;
  if (!owner || !tenant) throw new Error('account missing');
  const form = (fields, files) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.append(k, String(v)); for (const [k, buf, n] of files || []) fd.append(k, new Blob([buf], { type: 'image/png' }), n); return fd; };
  if (!one('SELECT 1 AS x FROM rent_payees WHERE flat=?', owner.flat)) {
    const vpa = 'owner.demo@demoupi', name = 'Siddharth Fictional'; // fictional handle: no bank answers to it
    const qr = U.qrPng(`upi://pay?pa=${vpa}&pn=${encodeURIComponent(name)}&cu=INR`);
    must(await call(owner, 'PUT', '/api/rent/payee', form({ vpa, payee_name: name }, [['qr', qr, 'upi-qr.png']])), 'rent payee');
  }
  const lease = one('SELECT * FROM leases WHERE user_id=?', tenant.id);
  if (!lease) throw new Error('tenant lease missing');
  if (!lease.rent_amount) {
    const start = prevPeriod < lease.start_date.slice(0, 7) ? lease.start_date.slice(0, 7) : prevPeriod;
    must(await call(owner, 'PUT', `/api/rent/terms/${tenant.id}`, { rent_amount: 18500, rent_due_day: 5, rent_start: start }), 'rent terms');
  }
  const page = must(await call(tenant, 'GET', '/api/rent'), 'rent page');
  const last = (page.bills || []).find(b => b.period === prevPeriod);
  if (last && last.status === 'due') {
    const fs2 = require('fs'), path2 = require('path');
    const img = fs2.readFileSync(path2.join(imgDir, 'rent-receipt.png'));
    must(await call(tenant, 'POST', `/api/rent/bills/${last.id}/submit`, form({ utr: `DEMO${prevPeriod.replace('-', '')}0001`, paid_on: `${prevPeriod}-04` }, [['receipt', img, 'receipt.png']])), 'rent submitted');
  }
  const again = one('SELECT id, status FROM rent_bills WHERE tenant_id=? AND period=?', tenant.id, prevPeriod);
  if (again && again.status === 'submitted') must(await call(owner, 'POST', `/api/rent/bills/${again.id}/confirm`), 'rent confirmed');
};
module.exports.monthLabel = monthLabel;
