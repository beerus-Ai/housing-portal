const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { openDb, PERMISSIONS, ACCESS_ROLES } = require('./db');
const AI = require('./ai');
const emailDesk = require('./email-desk');

const CATEGORIES = ['plumbing', 'electrical', 'lift', 'security', 'housekeeping', 'other'];
const STATUSES = ['open', 'assigned', 'in_progress', 'closed'];
const RESIDENT_TYPES = ['owner', 'tenant', 'family'];
const FEATURES = ['emergency', 'gate', 'contacts', 'notices', 'parking'];
const SETTING_DEFAULTS = { society_name: 'Sahyadri Heights', society_kind: 'Co-operative Housing Society', google_client_id: '', approval_limit: '10000', credit_limit: '3000', maintenance: '' };
const REOPEN_DAYS = Number(process.env.REOPEN_DAYS) || 7;
const CSP_BASE = {
  'default-src': ["'self'"], 'img-src': ["'self'", 'data:'], 'style-src': ["'self'", "'unsafe-inline'"], 'script-src': ["'self'"],
  'object-src': ["'none'"], 'base-uri': ["'self'"], 'form-action': ["'self'"], 'frame-ancestors': ["'none'"],
};
const ORDER = { open: 0, assigned: 1, in_progress: 2, closed: 3 };

// opts (all optional; the defaults are the original single-society portal at '/'):
//   dbFile, uploadDir, clock, mailer, googleVerify, webauthn, noTimers: as before.
//   SaaS layer (platform/tenants.js): basePath ('/s/<slug>', used in server-built links and loopback replays),
//   cookieName / cookiePath (per-tenant session cookie), seed (false: no env admin and no SEED_PASSWORD demo data),
//   integrations (false: no live WhatsApp/Telegram delivery, webhooks 404, no committee emails; they are wired to
//   the platform's env, which belongs to the first society only).
function createApp(opts = {}) {
  const db = openDb(opts.dbFile, { seed: opts.seed !== false });
  const basePath = opts.basePath || '';
  const integrations = opts.integrations !== false;
  const uploadDir = opts.uploadDir || process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const app = express();
  app.disable('x-powered-by');
  const prod = process.env.NODE_ENV === 'production';
  if (prod && !process.env.SESSION_SECRET) throw new Error('SESSION_SECRET must be set in production');
  app.use(express.json({ limit: '100kb' }));
  app.use((req, res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });
  const getSetting = k => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); return r ? r.value : SETTING_DEFAULTS[k]; };
  const getFeatures = () => {
    let f = {};
    try { f = JSON.parse(getSetting('features') || '{}'); } catch { /* use defaults */ }
    return Object.fromEntries(FEATURES.map(k => [k, f[k] !== false]));
  };
  const getMaintenance = () => { try { const m = JSON.parse(getSetting('maintenance') || 'null'); return m && m.message ? m : null; } catch { return null; } };
  const HP_isGov = u => u && u.role === 'admin' && ['head', 'sysadmin'].includes(u.position || 'sysadmin');
  const committeeIds = () => q("SELECT id FROM users WHERE role='admin' AND status='approved'").map(r => r.id);
  const approvalLimit = () => Number(getSetting('approval_limit')) || 0;
  const creditLimit = () => { const v = Number(getSetting('credit_limit')); return Number.isFinite(v) ? v : 3000; };
  let planSource = opts.plan; // NerdiQ plan (ads.js): read on every call, so the owner's change shows without a restart
  const planOf = () => require('./ads').normPlan(typeof planSource === 'function' ? planSource() : planSource);
  const planInfo = () => { const plan = planOf(); return { plan, ads: plan === 'basic' }; };
  const publicSettings = () => ({ society_name: getSetting('society_name'), society_kind: getSetting('society_kind'), google_client_id: getSetting('google_client_id'), features: getFeatures(), maintenance: getMaintenance(), ...planInfo() });
  const cspHeader = () => {
    const d = Object.fromEntries(Object.entries(CSP_BASE).map(([k, v]) => [k, [...v]]));
    if (getSetting('google_client_id')) {
      d['script-src'].push('https://accounts.google.com/gsi/client');
      d['connect-src'] = ["'self'", 'https://accounts.google.com/gsi/'];
      d['frame-src'] = ['https://accounts.google.com/gsi/'];
      d['style-src'].push('https://accounts.google.com/gsi/style');
      d['img-src'].push('https://*.googleusercontent.com');
    }
    return Object.entries(d).map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
  };
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': cspHeader(),
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
    });
    if (prod) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    // CSRF defence in depth: reject cross-origin state-changing API calls (SameSite=Lax is the primary control).
    if (req.path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('origin')) {
      let ok = false;
      try { ok = new URL(req.get('origin')).host === req.get('host'); } catch { /* bad origin */ }
      if (!ok) return res.status(403).json({ error: 'Cross-origin request blocked' });
    }
    next();
  });
  if (prod) app.set('trust proxy', 1);
  app.use(session({
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    resave: false, saveUninitialized: false,
    ...(opts.cookieName ? { name: opts.cookieName } : {}),
    cookie: { httpOnly: true, sameSite: 'lax', secure: prod, maxAge: 8 * 3600e3, ...(opts.cookiePath ? { path: opts.cookiePath } : {}) },
  }));
  if (!integrations) {
    // A tenant society must never receive or send through the platform's own WhatsApp/Telegram numbers.
    app.use(['/api/whatsapp/webhook', '/api/telegram/webhook', '/api/admin/telegram/set-webhook'], (req, res) => res.status(404).json({ error: 'Not found' }));
  }

  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const log = (actor, entity, id, action, detail) =>
    run('INSERT INTO audit(actor_id,entity,entity_id,action,detail) VALUES(?,?,?,?,?)', actor, entity, id, action, detail || null);
  const notify = (uid, msg) => run('INSERT INTO notifications(user_id,message) VALUES(?,?)', uid, msg);
  // Email desk: emails the committee new items (with action buttons) when nobody has the dashboard open. See email-desk.js.
  const desk = emailDesk({ q, one, run, log, basePath, enabled: integrations });
  app.use(desk.quietMiddleware); // demo.js seeding: no outbound email, Telegram or WhatsApp (see email-desk.js)

  // ---- WhatsApp and AI workflows (see ai.js). Everything works with no keys: messages are logged and rules answer.
  const SLA_HOURS = Number(process.env.SLA_HOURS) || 48;
  const digits = p => String(p || '').replace(/\D/g, '');
  const phoneKey = p => digits(p).slice(-10);
  const waOut = (phone, body, userId, requestId) => {
    const r = run('INSERT INTO whatsapp_messages(direction,phone,body,user_id,request_id,status) VALUES(?,?,?,?,?,?)', 'out', digits(phone), String(body).slice(0, 1000), userId || null, requestId || null, 'logged');
    const id = Number(r.lastInsertRowid);
    const tok = process.env.WHATSAPP_TOKEN, pid = process.env.WHATSAPP_PHONE_ID;
    if (integrations && tok && pid && digits(phone) && !desk.quiet()) {
      fetch('https://graph.facebook.com/v20.0/' + pid + '/messages', {
        method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: digits(phone), type: 'text', text: { body: String(body).slice(0, 1000) } }),
      }).then(x => run('UPDATE whatsapp_messages SET status=? WHERE id=?', x.ok ? 'sent' : 'failed', id)).catch(() => run('UPDATE whatsapp_messages SET status=? WHERE id=?', 'failed', id));
    }
    return id;
  };
  // Tell the requester in the app and, when the request came in on WhatsApp, on WhatsApp too.
  const notifyReq = (r, msg) => {
    notify(r.user_id, msg);
    if (r.source === 'whatsapp') {
      const u = one('SELECT id,phone FROM users WHERE id=?', r.user_id);
      if (u && u.phone) waOut(u.phone, msg, u.id, r.id);
    }
  };
  const applyTriage = (id, text) => {
    const vendors = q('SELECT id,trade FROM vendors');
    const t = AI.triageRules(text, vendors);
    run('UPDATE requests SET ai_category=?, ai_priority=?, ai_summary=?, ai_vendor_id=?, ai_source=?, ai_confidence=?, ai_action=? WHERE id=?', t.category, t.priority, t.summary, t.vendor_id, t.source, t.confidence, t.action, id);
    if (AI.aiMode() === 'llm' && !desk.quiet()) {
      AI.triageLlm(text, vendors, t).then(b => {
        if (b) run('UPDATE requests SET ai_category=?, ai_priority=?, ai_summary=?, ai_vendor_id=?, ai_source=?, ai_confidence=? WHERE id=?', b.category, b.priority, b.summary, b.vendor_id, b.source, b.confidence, id);
      }).catch(() => {});
    }
    return t;
  };
  const escalateOverdue = () => {
    const rows = q("SELECT r.id,r.title,r.user_id,r.source,u.flat FROM requests r JOIN users u ON u.id=r.user_id WHERE r.status!='closed' AND r.escalated_at IS NULL AND (julianday('now')-julianday(r.created_at))*24 > ?", SLA_HOURS);
    for (const r of rows) {
      run("UPDATE requests SET escalated_at=datetime('now') WHERE id=?", r.id);
      log(null, 'request', r.id, 'escalated', 'open longer than ' + SLA_HOURS + 'h');
      for (const id of committeeIds()) notify(id, 'Escalated: "' + r.title + '" (flat ' + r.flat + ') has been open over ' + SLA_HOURS + ' hours');
      notifyReq(r, 'Your request "' + r.title + '" is taking longer than expected, so we escalated it to the committee');
    }
    return rows.length;
  };
  if (!opts.noTimers) setInterval(() => { try { escalateOverdue(); } catch { /* db closed */ } }, 10 * 60e3).unref();
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const publicUser = u => u && { id: u.id, name: u.name, email: u.email, phone: u.phone, flat: u.flat, resident_type: u.resident_type, role: u.role, position: u.role === 'admin' ? (u.position || 'sysadmin') : null, department: u.role === 'staff' ? (u.department || 'maintenance') : null, status: u.status, email_verified: !!u.email_verified_at };

  // Session is bound to the current password hash, so a password reset signs the user out everywhere.
  const pwFp = u => crypto.createHash('sha256').update(u.password_hash).digest('hex').slice(0, 16);
  const COMMON_PATH = (p, m) => (m === 'GET' && ['/api/me', '/api/me/card', '/api/pulse', '/api/help/guides'].includes(p)) || (m === 'POST' && (p === '/api/me/password' || p === '/api/me/card/freeze' || p === '/api/me/phone-pass')) || p === '/api/notifications' || p.startsWith('/api/notifications/') || p === '/api/support' || p.startsWith('/api/support/') || /^\/api\/me\/(2fa|passkeys)(\/|$)/.test(p) || // sign-in security (auth-2fa.js) is for every role

    p === '/api/chat' || p.startsWith('/api/chat/'); // chat (chat.js): every signed-in role; chat.js limits neighbour routes to residents
  const auth = (req, res, next) => {
    const du = desk.replayUser(req);
    if (du) { req.user = du; return next(); }
    const as = desk.replayAs(req); // demo.js over loopback: that account, with its normal allow-list below
    const u = as || (req.session.uid && one('SELECT * FROM users WHERE id=?', req.session.uid));
    if (!u || u.status !== 'approved' || (!as && req.session.pf !== pwFp(u))) return res.status(401).json({ error: 'Not signed in' });
    // Wallet desk duty (wallet.js, docs/card-wallet-api.md): a flagged non-resident account may use /api/wallet-desk/*
    // on top of its own allow-list below. The routes check the flag again; an unflagged guard or staff still gets 403.
    if (u.wallet_desk && u.role !== 'resident' && req.path.startsWith('/api/wallet-desk/')) { req.user = u; return next(); }
    // Guards get a strict allow-list so no resident/committee route can ever leak data to them.
    if (u.role === 'guard') {
      const p = req.path, m = req.method;
      const okGuard = (m === 'GET' && p === '/api/me') || (m === 'POST' && (p === '/api/me/password' || p === '/api/gate/verify')) ||
        (m === 'GET' && (p === '/api/gate/log' || p === '/api/gate/overview' || p === '/api/pulse')) || p === '/api/notifications' || p.startsWith('/api/notifications/') ||
        p === '/api/parcels' || /^\/api\/parcels\/\d+\/collect$/.test(p) ||
        // community card wallet (docs/card-wallet-api.md): card lookup, parcels by card, event check-in at the door
        p === '/api/card/lookup' || /^\/api\/parcels\/card\/[^/]+$/.test(p) || /^\/api\/events\/\d+\/checkins?$/.test(p) ||
        ['/api/gate/people', '/api/gate/cards', '/api/gate/tap', '/api/gate/presence'].includes(p) || /^\/api\/gate\/cards\/\d+$/.test(p);
      if (!okGuard && !COMMON_PATH(p, m)) return res.status(403).json({ error: 'Not allowed for guard accounts' });
    }
    // Service providers: the tuck shop owner and the laundry service see only their own shop or laundry.
    if (u.role === 'shop' || u.role === 'laundry') {
      const p = req.path, mine = u.role === 'shop' ? '/api/shop/' : '/api/laundry/';
      if (!COMMON_PATH(p, req.method) && !p.startsWith(mine) && p !== '/api/card/lookup') return res.status(403).json({ error: 'Not allowed for this account' });
    }
    // Staff and IT accounts: their own pages, the requests assigned to them (staff), help and support. Nothing else.
    if (u.role === 'staff' || u.role === 'it') {
      const p = req.path;
      // Department decides the rest: maintenance gets inventory, cleaning gets waste. Nothing else.
      const dept = u.department || 'maintenance';
      const ok = COMMON_PATH(p, req.method) || (u.role === 'staff' && (p.startsWith('/api/staff/') || (req.method === 'GET' && /^\/api\/parcels\/card\/[^/]+$/.test(p)) ||
        (dept === 'maintenance' && (p === '/api/inventory' || p.startsWith('/api/inventory/'))) || (dept === 'cleaning' && (p === '/api/waste/logs' || p === '/api/waste/schedule')) || /^\/api\/requests(\/\d+(\/(comments|photo|photos\/\d+|updates(\/\d+\/photo)?|estimate))?)?$/.test(p))) ||
        (u.role === 'it' && p.startsWith('/api/it/'));
      if (!ok) return res.status(403).json({ error: 'Not allowed for this account' });
      if (u.role === 'staff' && p === '/api/requests' && req.method !== 'GET') return res.status(403).json({ error: 'Not allowed for this account' });
    }
    req.user = u; next();
  };
  const gate = (req, res, next) => (['guard', 'admin'].includes(req.user.role) ? next() : res.status(403).json({ error: 'Gate staff only' }));
  const feat = name => (req, res, next) => (req.user.role === 'admin' || getFeatures()[name] ? next() : res.status(403).json({ error: 'This feature is turned off' }));
  const allowedKeys = u => {
    if (u.role === 'admin') return PERMISSIONS.map(p => p.key);
    if (u.role !== 'resident' || !ACCESS_ROLES.includes(u.resident_type)) return [];
    return q('SELECT permission FROM role_permissions WHERE role=? AND allowed=1', u.resident_type).map(r => r.permission).filter(k => PERMISSIONS.some(p => p.key === k));
  };
  const can = key => (req, res, next) => (allowedKeys(req.user).includes(key) ? next() : res.status(403).json({ error: 'Your role does not have access to this' }));
  const admin = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only' }));
  // Committee positions (faculty review): member, head of committee, sysadmin (older accounts with no position are sysadmin).
  const posOf = u => (u && u.role === 'admin' ? (u.position || 'sysadmin') : null);
  const isGov = u => ['head', 'sysadmin'].includes(posOf(u));
  const governance = (req, res, next) => (isGov(req.user) ? next() : res.status(403).json({ error: 'Only the head of committee or the admin can do this' }));
  const hasHead = () => !!one("SELECT 1 AS x FROM users WHERE role='admin' AND position='head' AND status='approved' LIMIT 1");
  const canApproveCost = u => posOf(u) === 'head' || (posOf(u) === 'sysadmin' && !hasHead());

  const fails = new Map();
  const WINDOW = 15 * 60e3;
  const throttled = (k, max = 5) => {
    const f = fails.get(k);
    if (!f) return false;
    if (Date.now() - f.t >= WINDOW) { fails.delete(k); return false; }
    return f.n >= max;
  };
  const fail = k => {
    if (fails.size > 10000) for (const [key, f] of fails) if (Date.now() - f.t >= WINDOW) fails.delete(key);
    const f = fails.get(k);
    fails.set(k, { n: (f && Date.now() - f.t < WINDOW ? f.n : 0) + 1, t: Date.now() });
  };
  const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10); // equalise timing for unknown emails
  const pwStr = v => (typeof v === 'string' ? v.slice(0, 128) : '');
  // Two-factor (TOTP) and passkeys: auth-2fa.js, docs/auth-api.md. Shares the sign-in throttle and session binding.
  const twofa = require('./auth-2fa')({ db, q, one, run, log, notify, auth, admin, str, throttled, fail, fails, pwFp, pwStr, publicUser, statusBlock: u => statusBlock(u), posOf, getSetting, bcrypt, clock: opts.clock, webauthn: opts.webauthn });

  // ---- auth & onboarding
  app.post('/api/register', (req, res) => {
    const b = req.body || {};
    const name = str(b.name, 100), email = str(b.email, 200).toLowerCase(), flat = str(b.flat, 20);
    const phone = str(b.phone, 20), rtype = b.resident_type, pw = typeof b.password === 'string' ? b.password : '';
    if (!name || !/^\S+@\S+\.\S+$/.test(email) || !flat) return res.status(400).json({ error: 'Name, valid email and flat are required' });
    if (!RESIDENT_TYPES.includes(rtype)) return res.status(400).json({ error: 'Choose owner, tenant or family' });
    if (pw.length < 8 || pw.length > 128) return res.status(400).json({ error: 'Password must be 8 to 128 characters' });
    if (b.consent !== true) return res.status(400).json({ error: 'Consent to data processing is required' });
    if (one('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'Email already registered' });
    const r = run("INSERT INTO users(name,email,phone,flat,resident_type,password_hash,consent_at) VALUES(?,?,?,?,?,?,datetime('now'))",
      name, email, phone, flat, rtype, bcrypt.hashSync(pw, 10));
    log(r.lastInsertRowid, 'user', r.lastInsertRowid, 'registered', `${rtype} flat ${flat}`);
    for (const id of committeeIds()) notify(id, `New registration awaiting approval: ${name} (flat ${flat})`);
    desk.alert('user', Number(r.lastInsertRowid));
    // Email verification (verify.js): a confirmation link goes to the address; the answer says whether it was sent.
    Promise.resolve(app.locals.sendVerification ? app.locals.sendVerification(Number(r.lastInsertRowid), req) : 'unavailable').catch(() => 'unavailable')
      .then(ev => res.status(201).json({ message: 'Registered. An admin will review your account.', email_verification: ev }));
  });

  // Flats a tenant or family member can join: flats with an approved owner. Flat codes only, never names.
  app.get('/api/register/flats', (req, res) => res.json({ flats: q("SELECT DISTINCT flat FROM users WHERE role='resident' AND resident_type='owner' AND status='approved' AND flat IS NOT NULL AND flat!='' ORDER BY flat").map(r => r.flat) }));

  const statusBlock = u => ({
    pending: 'Your account is awaiting admin approval',
    suspended: 'Your account is suspended. Contact the committee.',
    removed: 'This account is no longer active. Contact the committee.',
  })[u.status] || (u.status !== 'approved' ? 'Your registration was not approved' : null);
  app.post('/api/login', (req, res) => {
    const email = str(req.body && req.body.email, 200).toLowerCase();
    const key = req.ip + '|' + email, ipKey = 'ip|' + req.ip;
    if (throttled(key) || throttled(ipKey, 30)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    const u = one('SELECT * FROM users WHERE email=?', email);
    const match = bcrypt.compareSync(pwStr(req.body.password), u ? u.password_hash : DUMMY_HASH);
    const ok = u && match;
    if (!ok) {
      fail(key); fail(ipKey);
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const blocked = statusBlock(u);
    if (blocked) return res.status(403).json({ error: blocked });
    fails.delete(key);
    if (twofa.enabled(u)) return twofa.begin(req, res, u, 'password'); // 200 { needs_2fa: true }, not signed in until /api/login/2fa
    req.session.regenerate(() => { req.session.uid = u.id; req.session.pf = pwFp(u); log(u.id, 'user', u.id, 'login'); res.json(publicUser(u)); });
  });

  // Google sign-in: only ever signs in an EXISTING approved account, matched on the verified email.
  const googleVerify = opts.googleVerify || (async credential => {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential), { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error('token rejected');
    return r.json();
  });
  app.post('/api/auth/google', async (req, res) => {
    const ipKey = 'ip|' + req.ip;
    if (throttled(ipKey, 30)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    const clientId = getSetting('google_client_id');
    if (!clientId) return res.status(404).json({ error: 'Google sign-in is not set up' });
    const cred = req.body && req.body.credential;
    if (typeof cred !== 'string' || !cred || cred.length > 4096) return res.status(400).json({ error: 'Missing Google credential' });
    let c;
    try { c = await googleVerify(cred); } catch { c = null; }
    const verified = c && (c.email_verified === true || c.email_verified === 'true');
    const expOk = c && Number(c.exp) * 1000 > Date.now();
    const issOk = c && ['accounts.google.com', 'https://accounts.google.com'].includes(c.iss);
    if (!c || c.aud !== clientId || !issOk || !verified || !expOk || typeof c.email !== 'string') {
      fail(ipKey);
      return res.status(401).json({ error: 'Google sign-in could not be verified' });
    }
    const u = one('SELECT * FROM users WHERE email=?', c.email.trim().toLowerCase());
    if (!u) return res.status(404).json({ error: 'No account for this Google email. Join first, then sign in.' });
    const blocked = statusBlock(u);
    if (blocked) return res.status(403).json({ error: blocked });
    if (twofa.enabled(u)) return twofa.begin(req, res, u, 'google');
    req.session.regenerate(() => { req.session.uid = u.id; req.session.pf = pwFp(u); log(u.id, 'user', u.id, 'login', 'method google'); res.json(publicUser(u)); });
  });
  twofa.mount(app);
  app.get('/api/settings', (req, res) => res.json(publicSettings()));
  app.patch('/api/me', auth, (req, res) => {
    const name = str(req.body && req.body.name, 100) || req.user.name, phone = req.body && 'phone' in req.body ? str(req.body.phone, 20) : req.user.phone;
    run('UPDATE users SET name=?, phone=? WHERE id=?', name, phone, req.user.id);
    log(req.user.id, 'user', req.user.id, 'profile_updated');
    res.json(publicUser(one('SELECT * FROM users WHERE id=?', req.user.id)));
  });
  app.post('/api/me/password', auth, (req, res) => {
    const cur = typeof (req.body && req.body.current) === 'string' ? req.body.current : '', next = typeof (req.body && req.body.next) === 'string' ? req.body.next : '';
    const pk = 'pw|' + req.user.id;
    if (throttled(pk)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    if (!bcrypt.compareSync(cur.slice(0, 128), req.user.password_hash)) { fail(pk); return res.status(403).json({ error: 'Current password is wrong' }); }
    fails.delete(pk);
    if (next.length < 8 || next.length > 128) return res.status(400).json({ error: 'New password must be at least 8 characters' });
    const nh = bcrypt.hashSync(next, 10);
    run('UPDATE users SET password_hash=? WHERE id=?', nh, req.user.id);
    req.session.pf = pwFp({ password_hash: nh });
    log(req.user.id, 'user', req.user.id, 'password_changed');
    res.json({ ok: true });
  });
  app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
  app.get('/api/me', auth, (req, res) => res.json({ ...publicUser(req.user), wallet_desk: req.user.role !== 'resident' && !!req.user.wallet_desk, permissions: allowedKeys(req.user), features: getFeatures(), ...planInfo() }));

  // ---- admin: users
  app.get('/api/admin/users', auth, admin, (req, res) => {
    const s = typeof req.query.status === 'string' && req.query.status ? req.query.status : '';
    const term = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const where = [], p = [];
    where.push("role NOT IN ('guard','staff','it','shop','laundry')"); if (s) { where.push('status=?'); p.push(s); } // guards have their own list (/api/admin/guards)
    if (term) {
      const like = '%' + term.replace(/[\\%_]/g, m => '\\' + m) + '%';
      where.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR flat LIKE ? ESCAPE '\\')"); p.push(like, like, like);
    }
    res.json(q(`SELECT id,name,email,phone,flat,resident_type,role,status,created_at,email_verified_at FROM users WHERE ${where.join(' AND ')} ORDER BY id DESC`, ...p).map(u => ({ ...u, email_verified: !!u.email_verified_at })));
  });
  app.get('/api/admin/users/:id', auth, admin, (req, res) => {
    const u = one('SELECT id,name,email,phone,flat,resident_type,role,status,consent_at,created_at FROM users WHERE id=?', req.params.id);
    if (!u) return res.status(404).json({ error: 'User not found' });
    res.json({ ...u, lease: one('SELECT * FROM leases WHERE user_id=?', u.id) || null });
  });
  for (const [act, status] of [['approve', 'approved'], ['reject', 'rejected']]) {
    app.post(`/api/admin/users/:id/${act}`, auth, admin, (req, res) => {
      const u = one('SELECT * FROM users WHERE id=?', req.params.id);
      if (!u || u.role !== 'resident') return res.status(404).json({ error: 'User not found' });
      if (status === 'approved' && !u.email_verified_at && app.locals.emailVerificationRequired && app.locals.emailVerificationRequired()) return res.status(409).json({ error: 'This person has not confirmed their email yet. Send them a new link, or turn off "Require a confirmed email" in Settings.' });
      run('UPDATE users SET status=? WHERE id=?', status, u.id);
      log(req.user.id, 'user', u.id, act);
      res.json({ ok: true });
    });
  }

  const residentTarget = (req, includeGuard) => {
    const u = one('SELECT * FROM users WHERE id=?', req.params.id);
    return u && u.status !== 'removed' && (u.role === 'resident' || (includeGuard && u.role === 'guard')) ? u : null;
  };
  app.patch('/api/admin/users/:id', auth, admin, (req, res) => {
    const u = residentTarget(req);
    if (!u) return res.status(404).json({ error: 'User not found' });
    const b = req.body || {}, ch = {};
    if ('resident_type' in b) { if (!RESIDENT_TYPES.includes(b.resident_type)) return res.status(400).json({ error: 'Choose owner, tenant or family' }); ch.resident_type = b.resident_type; }
    if ('flat' in b) { const v = typeof b.flat === 'string' ? b.flat.trim() : ''; if (!v || v.length > 20) return res.status(400).json({ error: 'Flat is required (up to 20 characters)' }); ch.flat = v; }
    if ('name' in b) { const v = typeof b.name === 'string' ? b.name.trim() : ''; if (!v || v.length > 100) return res.status(400).json({ error: 'Name is required (up to 100 characters)' }); ch.name = v; }
    if ('phone' in b) { const v = typeof b.phone === 'string' ? b.phone.trim() : ''; if (v.length > 20) return res.status(400).json({ error: 'Phone must be 20 characters or fewer' }); ch.phone = v; }
    if ('status' in b) { if (!['approved', 'suspended'].includes(b.status)) return res.status(400).json({ error: "Status must be 'approved' or 'suspended'" }); ch.status = b.status; }
    const keys = Object.keys(ch).filter(k => ch[k] !== (u[k] == null ? '' : u[k]));
    for (const k of keys) {
      run(`UPDATE users SET ${k}=? WHERE id=?`, ch[k], u.id); // k comes from the fixed whitelist above
      log(req.user.id, 'user', u.id, k === 'status' ? (ch[k] === 'suspended' ? 'suspended' : 'reinstated') : 'updated', k === 'status' ? `${u.status} -> ${ch[k]}` : `${k}: ${u[k] == null ? '' : u[k]} -> ${ch[k]}`);
    }
    if (keys.includes('status')) notify(u.id, ch.status === 'suspended' ? 'Your account was suspended by the committee' : 'Your account was reinstated by the committee');
    res.json(one('SELECT id,name,email,phone,flat,resident_type,role,status,created_at FROM users WHERE id=?', u.id));
  });
  app.post('/api/admin/users/:id/reset-password', auth, admin, (req, res) => {
    const u = residentTarget(req, true);
    if (!u) return res.status(404).json({ error: 'User not found' });
    if (u.role === 'guard' && !HP_isGov(req.user)) return res.status(403).json({ error: 'Only the head of committee or the admin can reset a guard password' });
    const pw = req.body && typeof req.body.password === 'string' ? req.body.password : '';
    if (pw.length < 8 || pw.length > 128) return res.status(400).json({ error: 'Password must be 8 to 128 characters' });
    run('UPDATE users SET password_hash=? WHERE id=?', bcrypt.hashSync(pw, 10), u.id); // existing sessions stop matching pwFp
    fails.delete('pw|' + u.id);
    log(req.user.id, 'user', u.id, 'password_reset');
    notify(u.id, 'The committee reset your password. Sign in with the new password.');
    res.json({ ok: true });
  });
  app.delete('/api/admin/users/:id', auth, admin, (req, res) => {
    const u = residentTarget(req);
    if (!u) return res.status(404).json({ error: 'User not found' });
    run("UPDATE users SET status='removed' WHERE id=?", u.id);
    if (app.locals.retireCards) app.locals.retireCards(u.id, req.user.id);
    log(req.user.id, 'user', u.id, 'removed', `${u.name} (${u.status})`);
    res.json({ ok: true });
  });

  // ---- admin: settings & access control
  app.get('/api/admin/settings', auth, admin, (req, res) => res.json({ ...publicSettings(), approval_limit: approvalLimit(), credit_limit: creditLimit() }));
  app.put('/api/admin/settings', auth, admin, governance, (req, res) => {
    const b = req.body || {}, cur = publicSettings(), next = { ...cur, features: { ...cur.features } };
    for (const k of ['society_name', 'society_kind']) if (k in b) {
      const v = typeof b[k] === 'string' ? b[k].trim() : '';
      if (!v || v.length > 100) return res.status(400).json({ error: `${k === 'society_name' ? 'Society name' : 'Society type'} is required (up to 100 characters)` });
      next[k] = v;
    }
    if ('google_client_id' in b) {
      const v = typeof b.google_client_id === 'string' ? b.google_client_id.trim() : null;
      if (v === null || !/^[A-Za-z0-9._-]{0,200}$/.test(v)) return res.status(400).json({ error: 'Google client ID has invalid characters' });
      next.google_client_id = v;
    }
    if ('credit_limit' in b) {
      const v = Number(b.credit_limit);
      if (b.credit_limit === '' || b.credit_limit === null || !Number.isFinite(v) || v < 0 || v > 1e7) return res.status(400).json({ error: 'Credit limit must be a number of rupees (0 turns credit off)' });
      if (v !== creditLimit()) { log(req.user.id, 'settings', null, 'updated', 'credit_limit: ' + creditLimit() + ' -> ' + v); db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('credit_limit', String(v)); }
    }
    if ('approval_limit' in b) {
      const v = Number(b.approval_limit);
      if (b.approval_limit === '' || b.approval_limit === null || !Number.isFinite(v) || v < 0 || v > 1e8) return res.status(400).json({ error: 'Approval limit must be a number of rupees (0 or more)' });
      if (v !== approvalLimit()) { log(req.user.id, 'settings', null, 'updated', 'approval_limit: ' + approvalLimit() + ' -> ' + v); db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('approval_limit', String(v)); }
    }
    if ('features' in b) {
      const f = b.features;
      if (!f || typeof f !== 'object' || Array.isArray(f)) return res.status(400).json({ error: 'Features must be an object' });
      for (const [k, v] of Object.entries(f)) {
        if (!FEATURES.includes(k) || typeof v !== 'boolean') return res.status(400).json({ error: 'Features must be known names set to true or false' });
        next.features[k] = v;
      }
    }
    const put = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    for (const k of ['society_name', 'society_kind', 'google_client_id']) if (next[k] !== cur[k]) {
      put.run(k, next[k]);
      log(req.user.id, 'settings', null, 'updated', k === 'google_client_id' ? 'google_client_id changed' : `${k}: ${cur[k]} -> ${next[k]}`);
    }
    for (const k of FEATURES) if (next.features[k] !== cur.features[k]) log(req.user.id, 'settings', null, 'feature_' + (next.features[k] ? 'on' : 'off'), k);
    put.run('features', JSON.stringify(next.features));
    res.json({ ...publicSettings(), approval_limit: approvalLimit(), credit_limit: creditLimit() });
  });
  const accessMatrix = () => {
    const m = Object.fromEntries(ACCESS_ROLES.map(r => [r, Object.fromEntries(PERMISSIONS.map(p => [p.key, false]))]));
    for (const r of q('SELECT role,permission,allowed FROM role_permissions')) if (m[r.role] && r.permission in m[r.role]) m[r.role][r.permission] = r.allowed === 1;
    return m;
  };
  app.get('/api/admin/access', auth, admin, (req, res) => res.json({ roles: ACCESS_ROLES, permissions: PERMISSIONS, matrix: accessMatrix() }));
  app.put('/api/admin/access', auth, admin, governance, (req, res) => {
    const m = req.body && req.body.matrix;
    if (!m || typeof m !== 'object' || Array.isArray(m)) return res.status(400).json({ error: 'matrix is required' });
    const cur = accessMatrix(), next = JSON.parse(JSON.stringify(cur));
    for (const [role, perms] of Object.entries(m)) {
      if (!ACCESS_ROLES.includes(role) || !perms || typeof perms !== 'object' || Array.isArray(perms)) return res.status(400).json({ error: 'Unknown role' });
      for (const [k, v] of Object.entries(perms)) {
        if (!PERMISSIONS.some(p => p.key === k)) return res.status(400).json({ error: 'Unknown permission' });
        if (typeof v !== 'boolean') return res.status(400).json({ error: 'Permissions must be true or false' });
        next[role][k] = v;
      }
    }
    const diffs = [];
    db.exec('BEGIN');
    try {
      run('DELETE FROM role_permissions');
      const ins = db.prepare('INSERT INTO role_permissions(role,permission,allowed) VALUES(?,?,?)');
      for (const r of ACCESS_ROLES) for (const p of PERMISSIONS) {
        ins.run(r, p.key, next[r][p.key] ? 1 : 0);
        if (next[r][p.key] !== cur[r][p.key]) diffs.push(`${r} ${p.key}: ${cur[r][p.key]} -> ${next[r][p.key]}`);
      }
      for (const d of diffs) log(req.user.id, 'access', null, 'changed', d);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    res.json({ roles: ACCESS_ROLES, permissions: PERMISSIONS, matrix: next });
  });

  // ---- vendors
  app.get('/api/vendors', auth, admin, (req, res) => res.json(q('SELECT * FROM vendors ORDER BY trade,name')));
  app.post('/api/vendors', auth, admin, (req, res) => {
    const name = str(req.body.name, 100), trade = str(req.body.trade, 50), phone = str(req.body.phone, 20);
    if (!name || !trade) return res.status(400).json({ error: 'Name and trade are required' });
    const r = run('INSERT INTO vendors(name,trade,phone) VALUES(?,?,?)', name, trade, phone);
    log(req.user.id, 'vendor', r.lastInsertRowid, 'created', name);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  app.put('/api/vendors/:id', auth, admin, (req, res) => {
    const v = one('SELECT * FROM vendors WHERE id=?', req.params.id);
    if (!v) return res.status(404).json({ error: 'Vendor not found' });
    const name = str(req.body.name, 100) || v.name, trade = str(req.body.trade, 50) || v.trade, phone = 'phone' in req.body ? str(req.body.phone, 20) : v.phone;
    run('UPDATE vendors SET name=?, trade=?, phone=? WHERE id=?', name, trade, phone, v.id);
    log(req.user.id, 'vendor', v.id, 'updated', name);
    res.json({ ok: true });
  });
  app.delete('/api/vendors/:id', auth, admin, (req, res) => {
    const v = one('SELECT * FROM vendors WHERE id=?', req.params.id);
    if (!v) return res.status(404).json({ error: 'Vendor not found' });
    if (one('SELECT id FROM requests WHERE vendor_id=? LIMIT 1', v.id)) return res.status(409).json({ error: 'This vendor has requests on record and cannot be deleted' });
    run('DELETE FROM vendors WHERE id=?', v.id);
    log(req.user.id, 'vendor', v.id, 'deleted', v.name);
    res.json({ ok: true });
  });

  // ---- emergencies
  const EMERGENCY_TYPES = ['lift', 'medical', 'fire', 'theft', 'threat', 'violence', 'other'];
  const EMERGENCY_SELECT = `SELECT e.id, e.type, e.note, e.status, u.flat, u.name AS user_name, e.created_at, e.resolved_at
    FROM emergencies e JOIN users u ON u.id=e.user_id`;
  // Duplicate guard (2026-12-05): the same flat reporting the same thing twice within 5 minutes (e.g. "fire" and again
  // "fire" two seconds later) gets the first one back instead of a second record and a second round of alerts.
  const DUP_MINUTES = 5;
  const normTitle = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const dupEmergency = (u, type) => one(`SELECT e.id FROM emergencies e JOIN users x ON x.id=e.user_id WHERE e.type=? AND e.status='active'
    AND (e.user_id=? OR (x.flat=? AND x.flat!='')) AND e.created_at >= datetime('now','-${DUP_MINUTES} minutes') ORDER BY e.id DESC LIMIT 1`, type, u.id, u.flat || '');
  const dupRequest = (u, category, title) => {
    const t = normTitle(title);
    return q(`SELECT r.id, r.title FROM requests r JOIN users x ON x.id=r.user_id WHERE r.category=? AND r.status!='closed'
      AND (r.user_id=? OR (x.flat=? AND x.flat!='')) AND r.created_at >= datetime('now','-${DUP_MINUTES} minutes') ORDER BY r.id DESC`, category, u.id, u.flat || '')
      .find(r => { const o = normTitle(r.title); return o === t || (t.length >= 4 && o.includes(t)) || (o.length >= 4 && t.includes(o)); });
  };
  app.post('/api/emergencies', auth, feat('emergency'), can('emergency.raise'), (req, res) => {
    const type = req.body.type;
    if (!EMERGENCY_TYPES.includes(type)) return res.status(400).json({ error: 'Choose a valid emergency type' });
    if (req.body.note != null && typeof req.body.note !== 'string') return res.status(400).json({ error: 'Note must be text' });
    const note = (req.body.note || '').trim();
    if (note.length > 500) return res.status(400).json({ error: 'Note must be 500 characters or fewer' });
    const recent = one("SELECT COUNT(*) AS n FROM emergencies WHERE user_id=? AND created_at >= datetime('now','-1 hour')", req.user.id).n;
    if (recent >= 5) return res.status(429).json({ error: 'Emergency limit reached: at most 5 alerts per hour. Please call the security desk directly.' });
    const dupE = dupEmergency(req.user, type);
    if (dupE) { log(req.user.id, 'emergency', dupE.id, 'duplicate_ignored', type); return res.status(200).json({ id: dupE.id, duplicate: true }); }
    const r = run('INSERT INTO emergencies(user_id,type,note) VALUES(?,?,?)', req.user.id, type, note || null);
    const id = Number(r.lastInsertRowid);
    log(req.user.id, 'emergency', id, 'raised', type);
    const label = type.charAt(0).toUpperCase() + type.slice(1);
    const msg = `EMERGENCY (${label}) from flat ${req.user.flat || 'n/a'}${note ? ': ' + note : ''}`;
    for (const id of committeeIds()) notify(id, msg);
    desk.alert('emergency', id);
    res.status(201).json({ id });
  });
  app.get('/api/emergencies', auth, feat('emergency'), (req, res) => {
    if (req.user.role === 'admin') return res.json(q(`${EMERGENCY_SELECT} ORDER BY e.id DESC`));
    res.json(q(`${EMERGENCY_SELECT} WHERE u.flat=? ORDER BY e.id DESC`, req.user.flat));
  });
  app.post('/api/emergencies/:id/resolve', auth, admin, feat('emergency'), (req, res) => {
    const e = one('SELECT * FROM emergencies WHERE id=?', req.params.id);
    if (!e) return res.status(404).json({ error: 'Emergency not found' });
    if (e.status === 'resolved') return res.status(409).json({ error: 'Emergency is already resolved' });
    run("UPDATE emergencies SET status='resolved', resolved_at=datetime('now'), resolved_by=? WHERE id=?", req.user.id, e.id);
    log(req.user.id, 'emergency', e.id, 'resolved', e.type);
    notify(e.user_id, `Your ${e.type} emergency alert has been marked resolved by the committee`);
    res.json({ ok: true });
  });

  // ---- society contacts
  const CONTACT_ICONS = ['phone', 'briefcase', 'shield-check', 'wrench', 'elevator', 'first-aid', 'fire', 'drop'];
  app.get('/api/contacts', auth, feat('contacts'), can('contacts.read'), (req, res) => res.json(q('SELECT id,name,role,phone,icon FROM contacts ORDER BY name')));
  app.post('/api/contacts', auth, admin, (req, res) => {
    const name = str(req.body.name, 100), role = str(req.body.role, 100), phone = str(req.body.phone, 40);
    const icon = req.body.icon == null || req.body.icon === '' ? 'phone' : req.body.icon;
    if (!name || !role) return res.status(400).json({ error: 'Name and role are required' });
    if (!/^[+\d][\d\s()+-]{3,19}$/.test(phone)) return res.status(400).json({ error: 'Enter a valid phone number' });
    if (!CONTACT_ICONS.includes(icon)) return res.status(400).json({ error: 'Unknown icon' });
    const r = run('INSERT INTO contacts(name,role,phone,icon) VALUES(?,?,?,?)', name, role, phone, icon);
    log(req.user.id, 'contact', r.lastInsertRowid, 'created', name);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });
  app.delete('/api/contacts/:id', auth, admin, (req, res) => {
    const c = one('SELECT * FROM contacts WHERE id=?', req.params.id);
    if (!c) return res.status(404).json({ error: 'Contact not found' });
    run('DELETE FROM contacts WHERE id=?', c.id);
    log(req.user.id, 'contact', c.id, 'deleted', c.name);
    res.json({ ok: true });
  });

  // ---- requests
  const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
  const upload = multer({
    storage: multer.diskStorage({
      destination: uploadDir,
      filename: (req, f, cb) => cb(null, crypto.randomUUID() + EXT[f.mimetype]),
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    fileFilter: (req, f, cb) => cb(EXT[f.mimetype] ? null : new Error('Only JPEG, PNG or WebP photos are allowed'), !!EXT[f.mimetype]),
  });
  // Verify the real file signature, not just the client-declared type.
  const MAGIC = { '.jpg': [0xff, 0xd8, 0xff], '.png': [0x89, 0x50, 0x4e, 0x47] };
  const validImage = f => {
    try {
      const ext = path.extname(f.filename), b = Buffer.alloc(12), fd = fs.openSync(f.path, 'r');
      fs.readSync(fd, b, 0, 12, 0); fs.closeSync(fd);
      if (ext === '.webp') return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
      return MAGIC[ext].every((x, i) => b[i] === x);
    } catch { return false; }
  };
  // Photo carousels (docs/attachments-api.md): up to MAX_PHOTOS images in field "photos" (requests also take the old
  // single "photo"). Every file is checked like a single photo; one bad file refuses the whole upload and nothing is kept.
  const MAX_PHOTOS = 6;
  const uploadMany = multer({
    storage: multer.diskStorage({ destination: uploadDir, filename: (req, f, cb) => cb(null, crypto.randomUUID() + EXT[f.mimetype]) }),
    limits: { fileSize: 5 * 1024 * 1024, files: MAX_PHOTOS },
    fileFilter: (req, f, cb) => cb(EXT[f.mimetype] ? null : new Error('Only JPEG, PNG or WebP photos are allowed'), !!EXT[f.mimetype]),
  });
  const rmUpload = name => { if (name) try { fs.unlinkSync(path.join(uploadDir, path.basename(name))); } catch { /* already gone */ } };
  const photoFiles = req => [...((req.files && req.files.photo) || []), ...((req.files && req.files.photos) || [])];
  const dropPhotos = req => { for (const f of photoFiles(req)) rmUpload(f.filename); };
  const photoUpload = fields => (req, res, next) => uploadMany.fields(fields.map(name => ({ name, maxCount: MAX_PHOTOS })))(req, res, err => {
    if (err) {
      dropPhotos(req); // multer removes its own partial files; this catches any already handed over
      const many = err.code === 'LIMIT_FILE_COUNT' || (err.code === 'LIMIT_UNEXPECTED_FILE' && fields.includes(err.field));
      return res.status(400).json({ error: many ? `Up to ${MAX_PHOTOS} photos` : err.message });
    }
    const files = photoFiles(req);
    if (files.length > MAX_PHOTOS) { dropPhotos(req); return res.status(400).json({ error: `Up to ${MAX_PHOTOS} photos` }); }
    if (files.some(f => !validImage(f))) { dropPhotos(req); return res.status(400).json({ error: 'File is not a valid JPEG, PNG or WebP image' }); }
    next();
  });
  const addAttachments = (entity, id, files) => files.forEach((f, i) => run('INSERT INTO attachments(entity,entity_id,file,position) VALUES(?,?,?,?)', entity, Number(id), f.filename, i));
  const attachmentFiles = (entity, id) => q('SELECT file FROM attachments WHERE entity=? AND entity_id=? ORDER BY position, id', entity, Number(id)).map(a => a.file);
  const attachmentCounts = entity => new Map(q('SELECT entity_id, COUNT(*) AS n FROM attachments WHERE entity=? GROUP BY entity_id', entity).map(a => [a.entity_id, a.n]));
  const photoUrls = (base, id, n) => Array.from({ length: n }, (_, i) => `${basePath}/api/${base}/${id}/photos/${i}`); // NerdiQ: tenant prefix
  const photoCount = s => (s ? ` (${s} photo${s === 1 ? '' : 's'})` : '');
  const sendUpload = (res, name) => res.set('Cache-Control', 'private, max-age=3600').sendFile(path.join(uploadDir, path.basename(name)), err => { if (err && !res.headersSent) res.status(404).end(); });
  const REQ_SELECT = `SELECT r.*, u.name AS resident_name, u.flat, v.name AS vendor_name, sa.name AS assignee_name FROM requests r
    JOIN users u ON u.id=r.user_id LEFT JOIN vendors v ON v.id=r.vendor_id LEFT JOIN users sa ON sa.id=r.assignee_id`;
  // Residents see their own requests and any request from their own flat (owner and family share a flat view).
  const canSee = (u, r) => u.role === 'admin' || (u.role === 'staff' ? r.assignee_id === u.id : (r.user_id === u.id || (!!u.flat && r.flat === u.flat)));
  // The requester rates, except a family member's request, which the flat owner rates. Family never rates.
  const canRate = (u, r) => u.role !== 'admin' && r.status === 'closed' && !r.rating &&
    ((r.user_id === u.id && u.resident_type !== 'family') || (u.resident_type === 'owner' && r.flat === u.flat));
  // Reopen (faculty review): the requester or the flat owner, within REOPEN_DAYS of closing.
  const canReopen = (u, r) => u.role === 'resident' && r.status === 'closed' &&
    (r.user_id === u.id || (u.resident_type === 'owner' && !!u.flat && r.flat === u.flat)) &&
    (Date.now() - Date.parse(String(r.closed_at || r.updated_at).replace(' ', 'T') + 'Z')) <= REOPEN_DAYS * 864e5;
  // photos: carousel URLs in order. A request from before attachments (or from WhatsApp/Telegram) with only
  // requests.photo shows that one photo. counts: optional Map(request id -> attachment count) for lists.
  const reqPhotoCount = (r, counts) => { const n = counts ? counts.get(r.id) || 0 : one("SELECT COUNT(*) AS n FROM attachments WHERE entity='request' AND entity_id=?", r.id).n; return n || (r.photo ? 1 : 0); };
  const shape = (r, u, counts) => {
    const { photo, ai_category, ai_priority, ai_summary, ai_vendor_id, ai_source, ai_confidence, ai_action, ...rest } = r;
    const ai = u && u.role === 'admin' && ai_category ? { ai: { category: ai_category, priority: ai_priority, summary: ai_summary, vendor_id: ai_vendor_id, source: ai_source, confidence: ai_confidence, action: ai_action } } : {};
    return { ...rest, ...ai, has_photo: !!photo, photos: photoUrls('requests', r.id, reqPhotoCount(r, counts)), can_rate: !!u && canRate(u, r), can_reopen: !!u && canReopen(u, r) };
  };

  app.post('/api/requests', auth, can('request.create'),
    photoUpload(['photo', 'photos']),
    (req, res) => {
      const files = photoFiles(req);
      const category = req.body.category, title = str(req.body.title, 120), description = str(req.body.description, 2000);
      if (!CATEGORIES.includes(category) || !title) {
        dropPhotos(req);
        return res.status(400).json({ error: 'Valid category and title are required' });
      }
      const dupR = dupRequest(req.user, category, title);
      if (dupR) {
        dropPhotos(req);
        log(req.user.id, 'request', dupR.id, 'duplicate_ignored', `${category}: ${title}`);
        return res.status(200).json({ id: dupR.id, duplicate: true });
      }
      const r = run('INSERT INTO requests(user_id,category,title,description,photo) VALUES(?,?,?,?,?)',
        req.user.id, category, title, description, files.length ? files[0].filename : null);
      addAttachments('request', r.lastInsertRowid, files);
      log(req.user.id, 'request', r.lastInsertRowid, 'created', `${category}: ${title}${photoCount(files.length)}`);
      const tri = applyTriage(Number(r.lastInsertRowid), title + '. ' + description);
      for (const id of committeeIds()) notify(id, `New ${category} request from flat ${req.user.flat}: ${title}${tri.priority === 'urgent' ? ' (AI: urgent)' : ''}`);
      desk.alert('request', Number(r.lastInsertRowid));
      res.status(201).json({ id: Number(r.lastInsertRowid) });
    });

  app.get('/api/requests', auth, (req, res) => {
    const where = [], p = [];
    if (req.user.role === 'staff') { where.push('r.assignee_id=?'); p.push(req.user.id); }
    else if (req.user.role !== 'admin') { where.push('(r.user_id=? OR u.flat=?)'); p.push(req.user.id, req.user.flat || ''); }
    if (STATUSES.includes(req.query.status)) { where.push('r.status=?'); p.push(req.query.status); }
    if (CATEGORIES.includes(req.query.category)) { where.push('r.category=?'); p.push(req.query.category); }
    if (['whatsapp', 'telegram', 'app'].includes(req.query.source)) { where.push('r.source=?'); p.push(req.query.source); }
    const counts = attachmentCounts('request');
    res.json(q(`${REQ_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.id DESC`, ...p).map(r => shape(r, req.user, counts)));
  });
  app.get('/api/requests/:id', auth, (req, res) => {
    const r = one(`${REQ_SELECT} WHERE r.id=?`, req.params.id);
    if (!r || !canSee(req.user, r)) return res.status(404).json({ error: 'Request not found' });
    const history = q(`SELECT a.action,a.detail,a.created_at,u.name AS actor FROM audit a LEFT JOIN users u ON u.id=a.actor_id
      WHERE a.entity='request' AND a.entity_id=? ORDER BY a.id`, r.id);
    res.json({ ...shape(r, req.user), history });
  });
  app.get('/api/requests/:id/photo', auth, (req, res) => {
    const r = one(`${REQ_SELECT} WHERE r.id=?`, req.params.id);
    if (!r || !r.photo || !canSee(req.user, r)) return res.status(404).end();
    sendUpload(res, r.photo);
  });
  // Carousel photo n (0-based) of a request: same visibility rule as the request itself.
  app.get('/api/requests/:id/photos/:n', auth, (req, res) => {
    const r = one(`${REQ_SELECT} WHERE r.id=?`, req.params.id);
    if (!r || !canSee(req.user, r) || !/^\d+$/.test(req.params.n)) return res.status(404).end();
    const files = attachmentFiles('request', r.id), name = files.length ? files[Number(req.params.n)] : (Number(req.params.n) === 0 ? r.photo : null);
    if (!name) return res.status(404).end();
    sendUpload(res, name);
  });

  app.get('/api/requests/:id/comments', auth, (req, res) => {
    const r = one(`${REQ_SELECT} WHERE r.id=?`, req.params.id);
    if (!r || !canSee(req.user, r)) return res.status(404).json({ error: 'Request not found' });
    res.json(q('SELECT c.id,c.body,c.created_at,u.name AS author,u.role FROM comments c JOIN users u ON u.id=c.user_id WHERE c.request_id=? ORDER BY c.id', r.id));
  });
  app.post('/api/requests/:id/comments', auth, (req, res) => {
    const r = one(`${REQ_SELECT} WHERE r.id=?`, req.params.id);
    if (!r || !canSee(req.user, r)) return res.status(404).json({ error: 'Request not found' });
    const body = str(req.body && req.body.body, 1000);
    if (!body) return res.status(400).json({ error: 'Write a message first' });
    const c = run('INSERT INTO comments(request_id,user_id,body) VALUES(?,?,?)', r.id, req.user.id, body);
    log(req.user.id, 'request', r.id, 'commented', body.slice(0, 80));
    if (req.user.role === 'admin' || req.user.role === 'staff') { if (r.user_id !== req.user.id) notifyReq(r, `${req.user.role === 'staff' ? req.user.name : 'The committee'} replied on "${r.title}"`); }
    else for (const id of committeeIds()) notify(id, `New message on request "${r.title}" from flat ${req.user.flat}`);
    res.status(201).json({ id: Number(c.lastInsertRowid) });
  });
  app.post('/api/requests/:id/assign', auth, admin, (req, res) => {
    const r = one('SELECT * FROM requests WHERE id=?', req.params.id);
    if (req.body.staff_id != null) {
      const s = one("SELECT * FROM users WHERE id=? AND role='staff' AND status='approved'", req.body.staff_id);
      if (!r || !s) return res.status(404).json({ error: 'Request or staff member not found' });
      if (r.status === 'closed') return res.status(409).json({ error: 'Request is closed' });
      // Department rule (FR-RL-15): housekeeping goes to cleaning staff, repairs to maintenance; security to either.
      const need = r.category === 'housekeeping' ? 'cleaning' : r.category === 'security' ? null : 'maintenance';
      if (need && (s.department || 'maintenance') !== need) return res.status(409).json({ error: `${s.name} works in ${s.department || 'maintenance'}; this ${r.category} job needs ${need} staff` });
      run("UPDATE requests SET assignee_id=?, accepted_at=NULL, status=CASE WHEN status='open' THEN 'assigned' ELSE status END, updated_at=datetime('now') WHERE id=?", s.id, r.id);
      log(req.user.id, 'request', r.id, 'assigned', s.name + ' (staff)');
      notify(s.id, `New job assigned to you: "${r.title}"`);
      notifyReq(r, `Your request "${r.title}" was assigned to ${s.name} (society staff)`);
      return res.json({ ok: true });
    }
    const v = one('SELECT * FROM vendors WHERE id=?', req.body.vendor_id);
    if (!r || !v) return res.status(404).json({ error: 'Request or vendor not found' });
    if (r.status === 'closed') return res.status(409).json({ error: 'Request is closed' });
    run("UPDATE requests SET vendor_id=?, status=CASE WHEN status='open' THEN 'assigned' ELSE status END, updated_at=datetime('now') WHERE id=?", v.id, r.id);
    log(req.user.id, 'request', r.id, 'assigned', v.name);
    notifyReq(r, `Your request "${r.title}" was assigned to ${v.name}`);
    res.json({ ok: true });
  });
  // AI suggested action: the committee approves it with one click (assign the matching vendor, or register a vehicle from the message).
  app.post('/api/requests/:id/ai-action', auth, admin, (req, res) => {
    const r = one('SELECT * FROM requests WHERE id=?', req.params.id);
    if (!r) return res.status(404).json({ error: 'Request not found' });
    if (r.ai_action === 'register_vehicle') {
      const u = one('SELECT id,flat FROM users WHERE id=?', r.user_id);
      if (!u || !u.flat) return res.status(409).json({ error: 'The requester has no flat on record' });
      const pv = AI.parseVehicle((r.title || '') + '. ' + (r.description || ''));
      const plate = pv.plate || ('TEMP-' + r.id);
      const key = plate.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      let vr; try { vr = run('INSERT INTO vehicles(flat,user_id,plate,plate_key,type,make) VALUES(?,?,?,?,?,?)', u.flat, u.id, plate, key, pv.type || 'car', pv.make || null); }
      catch { return res.status(409).json({ error: 'A vehicle with that number is already registered' }); }
      run("UPDATE requests SET ai_action=NULL, status='closed', closed_at=datetime('now'), updated_at=datetime('now') WHERE id=?", r.id);
      log(req.user.id, 'request', r.id, 'ai_action', 'registered ' + (pv.type || 'car') + ' ' + plate + ' for flat ' + u.flat);
      log(req.user.id, 'vehicle', Number(vr.lastInsertRowid), 'created', plate + ' from request #' + r.id);
      notifyReq(r, 'Your ' + (pv.type || 'vehicle') + ' ' + plate + ' has been registered for flat ' + u.flat + '.');
      return res.json({ ok: true, action: 'register_vehicle', plate });
    }
    if (r.ai_action === 'assign_vendor') {
      const v = r.ai_vendor_id ? one('SELECT * FROM vendors WHERE id=?', r.ai_vendor_id) : null;
      if (!v) return res.status(409).json({ error: 'No suggested vendor to assign' });
      if (r.status === 'closed') return res.status(409).json({ error: 'Request is closed' });
      run("UPDATE requests SET vendor_id=?, status=CASE WHEN status='open' THEN 'assigned' ELSE status END, ai_action=NULL, updated_at=datetime('now') WHERE id=?", v.id, r.id);
      log(req.user.id, 'request', r.id, 'assigned', v.name + ' (AI action)');
      notifyReq(r, `Your request "${r.title}" was assigned to ${v.name}`);
      return res.json({ ok: true, action: 'assign_vendor', vendor: v.name });
    }
    res.status(400).json({ error: 'No suggested action for this request' });
  });
  app.post('/api/requests/:id/ai-action/dismiss', auth, admin, (req, res) => {
    const r = one('SELECT id FROM requests WHERE id=?', req.params.id);
    if (!r) return res.status(404).json({ error: 'Request not found' });
    run('UPDATE requests SET ai_action=NULL WHERE id=?', r.id);
    log(req.user.id, 'request', r.id, 'ai_action_dismissed', '');
    res.json({ ok: true });
  });
  app.post('/api/requests/:id/status', auth, admin, (req, res) => {
    const r = one('SELECT * FROM requests WHERE id=?', req.params.id);
    const s = req.body.status;
    if (!r) return res.status(404).json({ error: 'Request not found' });
    if (!STATUSES.includes(s)) return res.status(400).json({ error: 'Invalid status' });
    if (r.status === 'closed') return res.status(409).json({ error: 'Request is already closed' });
    if (ORDER[s] <= ORDER[r.status]) return res.status(409).json({ error: `Cannot move from ${r.status} to ${s}` });
    if (!r.vendor_id && !r.assignee_id) return res.status(409).json({ error: 'Assign a vendor or staff member first' });
    if (['in_progress', 'closed'].includes(s) && ['pending', 'rejected'].includes(r.cost_status)) return res.status(409).json({ error: 'Waiting for the head of committee to approve the cost' });
    run("UPDATE requests SET status=?, closed_at=CASE WHEN ?='closed' THEN datetime('now') ELSE closed_at END, updated_at=datetime('now') WHERE id=?", s, s, r.id);
    log(req.user.id, 'request', r.id, 'status', `${r.status} -> ${s}${req.body.note ? ': ' + str(req.body.note, 300) : ''}`);
    notifyReq(r, `Your request "${r.title}" is now ${s.replace('_', ' ')}`);
    res.json({ ok: true });
  });
  app.post('/api/requests/:id/rate', auth, (req, res) => {
    const r = one(`${REQ_SELECT} WHERE r.id=?`, req.params.id);
    if (!r || !canSee(req.user, r)) return res.status(404).json({ error: 'Request not found' });
    const n = Number(req.body.rating);
    if (r.status !== 'closed') return res.status(409).json({ error: 'You can rate only closed requests' });
    if (r.rating) return res.status(409).json({ error: 'Already rated' });
    if (!canRate(req.user, r)) return res.status(403).json({ error: 'The flat owner rates the work' });
    if (!Number.isInteger(n) || n < 1 || n > 5) return res.status(400).json({ error: 'Rating must be 1 to 5' });
    run('UPDATE requests SET rating=?, rating_comment=? WHERE id=?', n, str(req.body.comment, 500), r.id);
    log(req.user.id, 'request', r.id, 'rated', String(n));
    if (r.user_id !== req.user.id) notify(r.user_id, `Your request "${r.title}" was rated ${n} of 5 by the flat owner`);
    res.json({ ok: true });
  });

  // ---- household (owner adds family members / tenants to their flat; committee approves)
  app.get('/api/household', auth, (req, res) => {
    if (!req.user.flat) return res.json([]);
    res.json(q("SELECT id,name,resident_type,status,phone FROM users WHERE flat=? AND role!='admin' AND status NOT IN ('rejected','removed') ORDER BY (resident_type='owner') DESC, id", req.user.flat));
  });
  app.post('/api/household', auth, can('household.manage'), (req, res) => {
    if (req.user.resident_type !== 'owner') return res.status(403).json({ error: 'Only the flat owner can add household members' });
    const b = req.body || {};
    const name = str(b.name, 100), email = str(b.email, 200).toLowerCase(), phone = str(b.phone, 20), rtype = b.resident_type;
    const pw = typeof b.password === 'string' ? b.password : '';
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Name and a valid email are required' });
    if (!['family', 'tenant'].includes(rtype)) return res.status(400).json({ error: 'Add a family member or a tenant' });
    if (pw.length < 8 || pw.length > 128) return res.status(400).json({ error: 'Temporary password must be 8 to 128 characters' });
    if (!req.user.flat) return res.status(400).json({ error: 'Your account has no flat set' });
    if (b.consent !== true) return res.status(400).json({ error: 'Consent to data processing is required' });
    if (one('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'Email already registered' });
    const r = run("INSERT INTO users(name,email,phone,flat,resident_type,password_hash,consent_at) VALUES(?,?,?,?,?,?,datetime('now'))",
      name, email, phone, req.user.flat, rtype, bcrypt.hashSync(pw, 10));
    log(req.user.id, 'user', r.lastInsertRowid, 'household_added', `${rtype} flat ${req.user.flat}`);
    if (app.locals.sendVerification) app.locals.sendVerification(Number(r.lastInsertRowid), req).catch(() => {});
    for (const id of committeeIds()) notify(id, `${req.user.name} added ${name} (${rtype}) to flat ${req.user.flat}: awaiting approval`);
    desk.alert('user', Number(r.lastInsertRowid));
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });

  // ---- tenant lease (set by the committee, read by the tenant)
  app.get('/api/lease', auth, can('lease.view'), (req, res) => res.json(one('SELECT * FROM leases WHERE user_id=?', req.user.id) || null));
  app.put('/api/admin/users/:id/lease', auth, admin, (req, res) => {
    const u = one("SELECT * FROM users WHERE id=? AND resident_type='tenant'", req.params.id);
    if (!u) return res.status(404).json({ error: 'Tenant not found' });
    const b = req.body || {}, d = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
    const f = { start_date: d(b.start_date), end_date: d(b.end_date), owner_name: str(b.owner_name, 100), owner_phone: str(b.owner_phone, 20),
      police_verified_on: d(b.police_verified_on), agreement: str(b.agreement, 200), parking: str(b.parking, 100) };
    if (!f.start_date || !f.end_date || f.end_date <= f.start_date) return res.status(400).json({ error: 'Valid start and end dates are required' });
    run(`INSERT INTO leases(user_id,start_date,end_date,owner_name,owner_phone,police_verified_on,agreement,parking) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET start_date=excluded.start_date,end_date=excluded.end_date,owner_name=excluded.owner_name,owner_phone=excluded.owner_phone,
      police_verified_on=excluded.police_verified_on,agreement=excluded.agreement,parking=excluded.parking`,
      u.id, f.start_date, f.end_date, f.owner_name, f.owner_phone, f.police_verified_on, f.agreement, f.parking);
    log(req.user.id, 'user', u.id, 'lease_set', `${f.start_date} to ${f.end_date}`);
    notify(u.id, `Your lease details were updated (ends ${f.end_date})`);
    res.json({ ok: true });
  });
  app.get('/api/admin/leases', auth, admin, (req, res) => res.json(q(`SELECT u.id AS user_id, u.name, u.flat, u.email, u.phone, l.start_date, l.end_date, l.owner_name,
    l.owner_phone, l.police_verified_on, l.agreement, l.parking FROM users u LEFT JOIN leases l ON l.user_id=u.id
    WHERE u.resident_type='tenant' AND u.status='approved' ORDER BY (l.end_date IS NOT NULL), l.end_date, u.name`)));

  // ---- live updates: clients poll this and only redraw when the token changes (no data is returned, just a version string)
  // Sound cues for the live dashboard (ids only, never data): the newest request or order this person should hear about,
  // and the newest still-active emergency. The browser chimes when `rq` grows and sounds a siren while `em` is active.
  const alertsFor = u => {
    const em = ['admin', 'guard'].includes(u.role) ? one("SELECT COALESCE(MAX(id),0) AS m, COUNT(*) AS n FROM emergencies WHERE status='active'") : null;
    const rq = u.role === 'admin' ? one('SELECT COALESCE(MAX(id),0) AS m FROM requests').m
      : u.role === 'staff' ? one('SELECT COALESCE(MAX(id),0) AS m FROM requests WHERE assignee_id=?', u.id).m
      : u.role === 'shop' ? one('SELECT COALESCE(MAX(id),0) AS m FROM shop_orders').m
      : u.role === 'laundry' ? one('SELECT COALESCE(MAX(id),0) AS m FROM laundry_orders').m : 0;
    const ru = u.role === 'admin' ? one("SELECT COALESCE(MAX(id),0) AS m FROM requests WHERE category='security' OR ai_priority='urgent'").m : 0; // urgent requests sound the alarm too
    return { rq, ru, em: em ? em.m : 0, em_on: em ? em.n : 0 };
  };
  app.get('/api/pulse', auth, (req, res) => {
    const u = req.user;
    const json = res.json.bind(res); res.json = o => json({ ...o, chat_unread: require('./chat').unreadFor(one, u) }); // additive: unread chat messages
    if (u.role === 'staff') return res.json({ a: alertsFor(u), v: [one('SELECT COALESCE(MAX(id),0) AS m FROM notifications WHERE user_id=?', u.id).m, one("SELECT COALESCE(MAX(updated_at),'') AS m FROM requests WHERE assignee_id=?", u.id).m, one('SELECT COUNT(*) AS n FROM job_updates WHERE user_id=?', u.id).n, one('SELECT COALESCE(MAX(id),0) AS m FROM staff_shifts WHERE user_id=?', u.id).m].join('|') });
    if (u.role === 'it') return res.json({ a: alertsFor(u), v: [one('SELECT COALESCE(MAX(id),0) AS m FROM notifications WHERE user_id=?', u.id).m, one("SELECT COALESCE(MAX(updated_at),'') AS m FROM support_tickets").m, one('SELECT COUNT(*) AS n FROM support_replies').n].join('|') });
    if (u.role === 'guard') return res.json({ a: alertsFor(u), v: String(one('SELECT COALESCE(MAX(id),0) AS m FROM notifications WHERE user_id=?', u.id).m) }); // guards only see their own notification marker
    if (u.role === 'admin') {
      desk.seen();
      return res.json({ a: alertsFor(u), v: [one('SELECT COALESCE(MAX(id),0) AS m FROM audit').m, one("SELECT COUNT(*) AS n FROM users WHERE status='pending'").n, one('SELECT COALESCE(MAX(id),0) AS m FROM notices').m].join('|') });
    }
    const r = one(`SELECT COUNT(*) AS n, COALESCE(MAX(r.updated_at),'') AS m, COALESCE(SUM(r.rating IS NOT NULL),0) AS rated FROM requests r JOIN users x ON x.id=r.user_id WHERE r.user_id=? OR x.flat=?`, u.id, u.flat || '');
    res.json({ a: alertsFor(u), v: [r.n, r.m, r.rated, one('SELECT COALESCE(MAX(id),0) AS m FROM notifications WHERE user_id=?', u.id).m, one('SELECT COALESCE(MAX(id),0) AS m FROM notices').m,
      one("SELECT COUNT(*) AS n FROM users WHERE flat=? AND status='approved'", u.flat || '').n].join('|') });
  });

  // ---- dashboard, audit, export
  app.get('/api/admin/stats', auth, admin, (req, res) => {
    res.json({
      by_status: q('SELECT status, COUNT(*) AS n FROM requests GROUP BY status'),
      by_category_open: q("SELECT category, COUNT(*) AS n FROM requests WHERE status!='closed' GROUP BY category"),
      pending_users: one("SELECT COUNT(*) AS n FROM users WHERE status='pending'").n,
      avg_rating: one('SELECT ROUND(AVG(rating),2) AS a FROM requests WHERE rating IS NOT NULL').a,
      oldest_open: q("SELECT id,title,category,created_at FROM requests WHERE status!='closed' ORDER BY id LIMIT 5"),
      by_category: q(`SELECT category, SUM(status!='closed') AS open, SUM(created_at >= datetime('now','-30 days')) AS raised_30d FROM requests GROUP BY category`),
      weekly: q(`SELECT CAST((julianday(date('now')) - julianday(date(created_at))) / 7 AS INTEGER) AS weeks_ago, COUNT(*) AS n
        FROM requests WHERE created_at >= datetime('now','-56 days') GROUP BY weeks_ago`),
      vendor_ratings: q(`SELECT v.id, v.name, v.trade, ROUND(AVG(r.rating),1) AS avg, COUNT(r.rating) AS n FROM vendors v
        LEFT JOIN requests r ON r.vendor_id=v.id AND r.rating IS NOT NULL GROUP BY v.id ORDER BY avg DESC`),
      // SLA: within the 48h target if still young, or closed within 48h of being raised.
      sla: one(`SELECT COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status!='closed' AND julianday('now')-julianday(created_at) > 2 THEN 1 ELSE 0 END),0) AS overdue,
        COALESCE(SUM(CASE WHEN (status='closed' AND julianday(updated_at)-julianday(created_at) <= 2)
                   OR (status!='closed' AND julianday('now')-julianday(created_at) <= 2) THEN 1 ELSE 0 END),0) AS within FROM requests`),
      unassigned: one("SELECT COUNT(*) AS n FROM requests WHERE vendor_id IS NULL AND assignee_id IS NULL AND status!='closed'").n,
      awaiting_rating: one("SELECT COUNT(*) AS n FROM requests WHERE status='closed' AND rating IS NULL").n,
      notices_30d: one("SELECT COUNT(*) AS n FROM notices WHERE created_at >= datetime('now','-30 days')").n,
      households: one("SELECT COUNT(DISTINCT flat) AS n FROM users WHERE status='approved' AND role!='admin'").n,
    });
  });
  app.get('/api/admin/audit', auth, admin, (req, res) => {
    res.json(q(`SELECT a.id,a.entity,a.entity_id,a.action,a.detail,a.created_at,u.name AS actor FROM audit a
      LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 200`));
  });
  app.get('/api/admin/export.csv', auth, admin, (req, res) => {
    const esc = v => {
      let s = v == null ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = q(`${REQ_SELECT} ORDER BY r.id`);
    const cols = ['id', 'resident_name', 'flat', 'category', 'title', 'status', 'vendor_name', 'rating', 'created_at', 'updated_at'];
    res.type('text/csv').attachment('requests.csv').send([cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n'));
  });

  // ---- notices & notifications
  app.get('/api/notices', auth, feat('notices'), can('notice.read'), (req, res) => {
    const counts = attachmentCounts('notice');
    res.json(q('SELECT n.*,u.name AS author FROM notices n JOIN users u ON u.id=n.author_id ORDER BY n.id DESC').map(n => ({ ...n, photos: photoUrls('notices', n.id, counts.get(n.id) || 0) })));
  });
  // Notice photos: anyone who can read notices (same checks as the list).
  app.get('/api/notices/:id/photos/:n', auth, feat('notices'), can('notice.read'), (req, res) => {
    if (!/^\d+$/.test(req.params.n)) return res.status(404).end();
    const name = attachmentFiles('notice', req.params.id)[Number(req.params.n)];
    if (!name) return res.status(404).end();
    sendUpload(res, name);
  });
  // JSON { title, body } or multipart with up to 6 "photos" (docs/attachments-api.md).
  app.post('/api/notices', auth, admin, photoUpload(['photos']), (req, res) => {
    const files = photoFiles(req);
    const title = str(req.body.title, 150), body = str(req.body.body, 5000);
    if (!title || !body) { dropPhotos(req); return res.status(400).json({ error: 'Title and body are required' }); }
    const r = run('INSERT INTO notices(title,body,author_id) VALUES(?,?,?)', title, body, req.user.id);
    addAttachments('notice', r.lastInsertRowid, files);
    log(req.user.id, 'notice', r.lastInsertRowid, 'posted', title + photoCount(files.length));
    for (const u of q("SELECT id FROM users WHERE status='approved' AND role NOT IN ('guard','staff','it') AND id!=?", req.user.id)) notify(u.id, `New notice: ${title}`); // guards, staff and IT cannot read notices, so do not notify them
    // Broadcast (faculty review): residents who linked Telegram get the notice in their chat too.
    let telegram_sent = 0;
    for (const u of q("SELECT id,telegram_id FROM users WHERE role='resident' AND status='approved' AND telegram_id IS NOT NULL")) { tgSend(u.telegram_id, 'Notice: ' + title + '\n\n' + body.slice(0, 3500), u.id, null); telegram_sent++; }
    if (telegram_sent) log(req.user.id, 'notice', r.lastInsertRowid, 'broadcast', 'telegram x' + telegram_sent);
    res.status(201).json({ id: Number(r.lastInsertRowid), telegram_sent });
  });
  app.delete('/api/notices/:id', auth, admin, (req, res) => {
    const n = one('SELECT * FROM notices WHERE id=?', req.params.id);
    if (!n) return res.status(404).json({ error: 'Notice not found' });
    const files = attachmentFiles('notice', n.id);
    run('DELETE FROM notices WHERE id=?', n.id);
    run("DELETE FROM attachments WHERE entity='notice' AND entity_id=?", n.id);
    for (const f of files) rmUpload(f);
    log(req.user.id, 'notice', n.id, 'deleted', n.title + photoCount(files.length));
    res.json({ ok: true });
  });
  app.get('/api/notifications/unread-count', auth, (req, res) => res.json({ n: one('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND is_read=0', req.user.id).n }));
  app.get('/api/notifications', auth, (req, res) => res.json(q('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', req.user.id)));
  app.post('/api/notifications/read', auth, (req, res) => { run('UPDATE notifications SET is_read=1 WHERE user_id=?', req.user.id); res.json({ ok: true }); });

  // ---- guards (committee creates gate staff accounts)
  app.post('/api/admin/guards', auth, admin, governance, (req, res) => {
    const b = req.body || {};
    const name = str(b.name, 100), email = str(b.email, 200).toLowerCase(), pw = typeof b.password === 'string' ? b.password : '';
    if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Name and a valid email are required' });
    if (pw.length < 8 || pw.length > 128) return res.status(400).json({ error: 'Password must be 8 to 128 characters' });
    if (one('SELECT id FROM users WHERE email=?', email)) return res.status(409).json({ error: 'Email already registered' });
    const r = run("INSERT INTO users(name,email,password_hash,role,status,consent_at) VALUES(?,?,?,'guard','approved',datetime('now'))", name, email, bcrypt.hashSync(pw, 10));
    log(req.user.id, 'user', r.lastInsertRowid, 'guard_created', email);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });
  app.get('/api/admin/guards', auth, admin, (req, res) => res.json(q("SELECT id,name,email,status,created_at FROM users WHERE role='guard' ORDER BY id DESC")));
  app.delete('/api/admin/guards/:id', auth, admin, governance, (req, res) => {
    const g = one("SELECT * FROM users WHERE id=? AND role='guard'", req.params.id);
    if (!g) return res.status(404).json({ error: 'Guard not found' });
    run('DELETE FROM notifications WHERE user_id=?', g.id);
    run('DELETE FROM users WHERE id=?', g.id);
    log(req.user.id, 'user', g.id, 'guard_deleted', g.email);
    res.json({ ok: true });
  });

  // ---- gate access
  const ts = d => d.toISOString().slice(0, 19).replace('T', ' ');
  const parseTime = v => {
    if (typeof v !== 'string') return null;
    let s = v.trim().replace(' ', 'T');
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.test(s)) return null;
    if (!/(Z|[+-]\d{2}:\d{2})$/.test(s)) s += 'Z';
    const d = new Date(s);
    return isNaN(d) ? null : d;
  };
  const residentOnly = (req, res, next) => (req.user.role === 'resident' && req.user.flat ? next() : res.status(403).json({ error: 'Only residents with a flat can use this' }));
  const glog = (kind, subject, flat, result, reason, guardId) =>
    run('INSERT INTO gate_log(kind,subject,flat,result,reason,guard_id) VALUES(?,?,?,?,?,?)', kind, subject || null, flat || null, result, reason || null, guardId);
  const passRow = r => ({
    id: r.id, flat: r.flat, visitor_name: r.visitor_name, purpose: r.purpose, code: r.code, qr: 'HSP:' + r.token,
    valid_from: r.valid_from, valid_until: r.valid_until,
    status: r.status === 'active' && r.valid_until < ts(new Date()) ? 'expired' : r.status,
    created_by_name: r.created_by_name, used_at: r.used_at,
  });
  const PASS_SELECT = 'SELECT p.*, u.name AS created_by_name FROM gate_passes p JOIN users u ON u.id=p.created_by';
  const MAX_ACTIVE_PASSES = 10;

  app.post('/api/gate/passes', auth, feat('gate'), can('gate.pass'), residentOnly, (req, res) => {
    const b = req.body || {};
    const visitor = typeof b.visitor_name === 'string' ? b.visitor_name.trim() : '';
    if (!visitor || visitor.length > 100) return res.status(400).json({ error: 'Visitor name is required (up to 100 characters)' });
    if (b.purpose != null && typeof b.purpose !== 'string') return res.status(400).json({ error: 'Purpose must be text' });
    const purpose = (b.purpose || '').trim();
    if (purpose.length > 200) return res.status(400).json({ error: 'Purpose must be 200 characters or fewer' });
    const now = new Date();
    let from = now, until;
    if (b.valid_from != null && b.valid_from !== '') { from = parseTime(b.valid_from); if (!from) return res.status(400).json({ error: 'valid_from is not a valid date and time' }); }
    if (b.valid_until != null && b.valid_until !== '') { until = parseTime(b.valid_until); if (!until) return res.status(400).json({ error: 'valid_until is not a valid date and time' }); }
    else until = new Date(from.getTime() + 24 * 3600e3);
    if (until <= from) return res.status(400).json({ error: 'valid_until must be after valid_from' });
    if (until - from > 7 * 24 * 3600e3) return res.status(400).json({ error: 'A pass can be valid for at most 7 days' });
    const active = one("SELECT COUNT(*) AS n FROM gate_passes WHERE flat=? AND status='active' AND valid_until>=?", req.user.flat, ts(now)).n;
    if (active >= MAX_ACTIVE_PASSES) return res.status(429).json({ error: `Your flat already has ${MAX_ACTIVE_PASSES} active visitor passes. Cancel one or wait for it to expire.` });
    let code;
    do { code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); } while (one("SELECT id FROM gate_passes WHERE code=? AND status='active'", code));
    const token = crypto.randomBytes(12).toString('hex');
    const r = run('INSERT INTO gate_passes(flat,created_by,visitor_name,purpose,token,code,valid_from,valid_until) VALUES(?,?,?,?,?,?,?,?)',
      req.user.flat, req.user.id, visitor, purpose || null, token, code, ts(from), ts(until));
    const id = Number(r.lastInsertRowid);
    log(req.user.id, 'gate_pass', id, 'created', `${visitor} flat ${req.user.flat} ${ts(from)} to ${ts(until)}`);
    res.status(201).json({ id, token, code, qr: 'HSP:' + token });
  });
  app.get('/api/gate/passes', auth, feat('gate'), (req, res) => {
    if (req.user.role === 'admin') return res.json(q(`${PASS_SELECT} ORDER BY p.id DESC LIMIT 500`).map(passRow));
    if (req.user.role !== 'resident' || !req.user.flat) return res.status(403).json({ error: 'Only residents with a flat can use this' });
    res.json(q(`${PASS_SELECT} WHERE p.flat=? ORDER BY p.id DESC LIMIT 200`, req.user.flat).map(passRow));
  });
  app.post('/api/gate/passes/:id/cancel', auth, feat('gate'), (req, res) => {
    const p = one('SELECT * FROM gate_passes WHERE id=?', req.params.id);
    const u = req.user;
    if (!p || (u.role !== 'admin' && p.flat !== u.flat)) return res.status(404).json({ error: 'Pass not found' });
    if (u.role !== 'admin' && p.created_by !== u.id && u.resident_type !== 'owner') return res.status(403).json({ error: 'Only the creator, the flat owner or the committee can cancel this pass' });
    if (p.status !== 'active') return res.status(409).json({ error: `Pass is already ${p.status}` });
    const r = run("UPDATE gate_passes SET status='cancelled' WHERE id=? AND status='active'", p.id);
    if (!r.changes) return res.status(409).json({ error: 'Pass is no longer active' });
    log(u.id, 'gate_pass', p.id, 'cancelled', p.visitor_name);
    res.json({ ok: true });
  });
  const myToken = uid => {
    let t = one('SELECT token FROM resident_tokens WHERE user_id=?', uid);
    if (!t) {
      run('INSERT OR IGNORE INTO resident_tokens(user_id,token) VALUES(?,?)', uid, crypto.randomBytes(12).toString('hex'));
      t = one('SELECT token FROM resident_tokens WHERE user_id=?', uid);
    }
    return { token: t.token, qr: 'HSP:' + t.token, nfc: 'HSP:' + t.token };
  };
  app.get('/api/gate/me', auth, feat('gate'), residentOnly, (req, res) => res.json(myToken(req.user.id)));
  app.post('/api/gate/me/rotate', auth, feat('gate'), residentOnly, (req, res) => {
    const token = crypto.randomBytes(12).toString('hex');
    run(`INSERT INTO resident_tokens(user_id,token) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET token=excluded.token, created_at=datetime('now')`, req.user.id, token);
    log(req.user.id, 'resident_token', req.user.id, 'rotated');
    res.json({ token, qr: 'HSP:' + token, nfc: 'HSP:' + token });
  });

  const VERIFY_MAX_DENIED = 10;
  app.post('/api/gate/verify', auth, gate, (req, res) => {
    const gid = req.user.id, b = req.body || {};
    const hasToken = typeof b.token === 'string' && b.token.trim() !== '';
    const hasCode = (typeof b.code === 'string' || typeof b.code === 'number') && String(b.code).trim() !== '';
    if (!hasToken && !hasCode) return res.status(400).json({ error: 'Provide a code or a token' });
    if (one("SELECT COUNT(*) AS n FROM gate_log WHERE guard_id=? AND result='denied' AND created_at >= datetime('now','-10 minutes')", gid).n >= VERIFY_MAX_DENIED)
      return res.status(429).json({ error: 'Too many failed checks. Wait a few minutes and try again.' });
    const deny = (reason, p) => {
      glog(p ? 'visitor' : 'unknown', p && p.visitor_name, p && p.flat, 'denied', reason, gid);
      res.json(p ? { result: 'denied', reason, kind: 'visitor', name: p.visitor_name, flat: p.flat, purpose: p.purpose } : { result: 'denied', reason });
    };
    let pass = null;
    if (hasToken) {
      const tok = String(b.token).trim().replace(/^HSP:/i, '').trim().slice(0, 64);
      pass = one('SELECT * FROM gate_passes WHERE token=?', tok);
      if (!pass) {
        const rt = one('SELECT u.* FROM resident_tokens t JOIN users u ON u.id=t.user_id WHERE t.token=?', tok);
        if (rt && rt.status === 'approved' && rt.role === 'resident') {
          glog('resident', rt.name, rt.flat, 'allowed', null, gid);
          return res.json({ result: 'allowed', kind: 'resident', name: rt.name, flat: rt.flat });
        }
        return deny('unknown');
      }
    } else {
      const code = String(b.code).trim().slice(0, 12);
      if (!/^\d{6}$/.test(code)) return deny('unknown');
      pass = one("SELECT * FROM gate_passes WHERE code=? ORDER BY (status='active') DESC, id DESC LIMIT 1", code);
      if (!pass) return deny('unknown');
    }
    if (pass.status === 'cancelled') return deny('cancelled', pass);
    if (pass.status === 'used') return deny('used', pass);
    const now = ts(new Date());
    if (now < pass.valid_from) return deny('not_yet_valid', pass);
    if (now > pass.valid_until) return deny('expired', pass);
    const r = run("UPDATE gate_passes SET status='used', used_at=?, used_by=? WHERE id=? AND status='active'", now, gid, pass.id);
    if (!r.changes) return deny('used', pass);
    glog('visitor', pass.visitor_name, pass.flat, 'allowed', null, gid);
    log(gid, 'gate_pass', pass.id, 'used', `${pass.visitor_name} flat ${pass.flat}`);
    notify(pass.created_by, `Your visitor ${pass.visitor_name} has entered`);
    res.json({ result: 'allowed', kind: 'visitor', name: pass.visitor_name, flat: pass.flat, purpose: pass.purpose });
  });
  app.get('/api/gate/log', auth, gate, (req, res) => res.json(q(`SELECT l.id,l.kind,l.subject,l.flat,l.result,l.reason,u.name AS guard_name,l.created_at
    FROM gate_log l LEFT JOIN users u ON u.id=l.guard_id ORDER BY l.id DESC LIMIT 100`)));

  // ---- gate overview (guard or committee). "today" is the UTC calendar day (SQLite 'now'), same clock gate_log uses.
  // ---- WhatsApp intake: a resident messages the society number, the message becomes a request (flat found from their registered phone).
  const waSecret = () => {
    if (process.env.WHATSAPP_WEBHOOK_SECRET) return process.env.WHATSAPP_WEBHOOK_SECRET;
    let v = getSetting('whatsapp_secret');
    if (!v) { v = crypto.randomBytes(18).toString('hex'); run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'whatsapp_secret', v); }
    return v;
  };
  const sameSecret = given => { const a = Buffer.from(String(given || '')), b = Buffer.from(waSecret()); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  // Creates the request for a resident's message and sends the private confirmation (used by the intake and by committee approval).
  // ch.channel ('whatsapp'|'telegram') sets requests.source and the label; ch.send delivers the reply on that channel (defaults to WhatsApp).
  const createFromMessage = (u, from, body, msgId, ch = {}) => {
    const channel = ch.channel || 'whatsapp', send = ch.send || waOut, chLabel = channel === 'telegram' ? 'Telegram' : 'WhatsApp';
    const tri = AI.triageRules(body, q('SELECT id,trade FROM vendors'));
    const title = body.split(/(?<=[.!?])\s|\n/)[0].slice(0, 120);
    const dupR = dupRequest(u, tri.category, title);
    if (dupR) {
      if (msgId) run("UPDATE whatsapp_messages SET status='received', request_id=? WHERE id=?", dupR.id, msgId);
      log(u.id, 'request', dupR.id, 'duplicate_ignored', tri.category + ': ' + title + ' (via ' + chLabel + ')');
      const text = 'You already reported this a moment ago: request #' + dupR.id + '. We will update you here as it moves.';
      send(from, text, u.id, dupR.id);
      return { id: dupR.id, text, duplicate: true };
    }
    const r = run("INSERT INTO requests(user_id,category,title,description,source) VALUES(?,?,?,?,?)", u.id, tri.category, title, body.slice(0, 2000), channel);
    const id = Number(r.lastInsertRowid);
    log(u.id, 'request', id, 'created', tri.category + ': ' + title + ' (via ' + chLabel + ')');
    applyTriage(id, body);
    if (msgId) run("UPDATE whatsapp_messages SET status='received', request_id=? WHERE id=?", id, msgId);
    for (const id of committeeIds()) notify(id, 'New ' + tri.category + ' request from flat ' + u.flat + ' via ' + chLabel + ': ' + title + (tri.priority === 'urgent' ? ' (AI: urgent)' : ''));
    desk.alert('request', id);
    const text = 'Thanks, request #' + id + ' is logged as ' + tri.category + (tri.priority === 'urgent' ? ' (urgent)' : '') + '. We will update you here as it moves.';
    send(from, text, u.id, id);
    return { id, text };
  };
  // Shared pipeline once the sender is a known approved resident (same for every channel): SOS/status shortcuts, permission check, then the AI gate.
  const processMsg = async ({ u, from, body, inId, channel, send, reply, mark }) => {
    const chLabel = channel === 'telegram' ? 'Telegram' : 'WhatsApp';
    const low = body.toLowerCase();
    if (/\b(sos|emergency|fire|ambulance|gas leak|accident|intruder|break[- ]?in|robbery|burglar|assault|attack|fight|fighting|danger|trapped|injured|unconscious|threat|violence)\b|\b(help\s*(me|us|please)|please\s*help|need\s*help|someone\s*help)\b/.test(low)) {
      const etype = /\bfire\b/.test(low) ? 'fire' : /\b(theft|intruder|break|robbery|burglar)/.test(low) ? 'theft' : /\b(ambulance|injur|medical|unconscious|accident)/.test(low) ? 'medical' : /\b(fight|violen|assault|attack|threat)/.test(low) ? 'violence' : /\b(lift|elevator|trapped)\b/.test(low) ? 'lift' : 'other';
      // Flag it as a real emergency on the committee dashboard (unless this resident already has one open), not just a notification.
      const dupE = dupEmergency(u, etype);
      if (dupE) log(u.id, 'emergency', dupE.id, 'duplicate_ignored', etype + ' via ' + chLabel); // same flat, same emergency within 5 minutes: no second round of alerts
      else {
        if (!one("SELECT id FROM emergencies WHERE user_id=? AND status='active' LIMIT 1", u.id)) desk.alert('emergency', Number(run("INSERT INTO emergencies(user_id,type,note,status) VALUES(?,?,?,'active')", u.id, etype, body.slice(0, 300)).lastInsertRowid));
        for (const id of committeeIds()) notify(id, 'EMERGENCY (' + etype + ') from flat ' + u.flat + ' via ' + chLabel + ': ' + body.slice(0, 80));
      }
      mark('received');
      return { replies: [reply(u, 'If this is a real emergency, call the gate/security now or use the Emergency button in the app - ' + chLabel + ' is not monitored around the clock. The committee has been alerted and it is flagged as an emergency in the portal.')], created: null };
    }
    if (/^status\b/.test(low)) {
      const mine = q("SELECT id,title,status FROM requests WHERE user_id=? OR user_id IN (SELECT id FROM users WHERE flat=? AND flat IS NOT NULL) ORDER BY id DESC LIMIT 3", u.id, u.flat || '');
      return { replies: [reply(u, mine.length ? mine.map(r => '#' + r.id + ' ' + r.title + ': ' + r.status.replace('_', ' ')).join('\n') : 'You have no requests yet. Just describe the problem and we will log it.')], created: null };
    }
    if (!allowedKeys(u).includes('request.create')) return { replies: [reply(u, 'Your account cannot raise requests. Please contact the committee.')], created: null };
    // Gate: only real requests become tickets. Chatter is ignored silently; unsure messages wait for the committee. Neither sends a reply.
    const v = await AI.classifyMessage(body);
    if (v.decision === 'ignore') { mark('ignored'); return { replies: [], created: null, decision: 'ignore', kind: v.kind }; }
    if (v.decision === 'review') {
      mark('review');
      for (const id of committeeIds()) notify(id, chLabel + ' message needs review (flat ' + u.flat + '): ' + body.slice(0, 80));
      if (inId) desk.alert('review', inId);
      return { replies: [], created: null, decision: 'review', kind: v.kind };
    }
    const made = createFromMessage(u, from, body, inId, { channel, send });
    return { replies: [made.text], created: made.id, decision: 'create', kind: v.kind };
  };
  // opts.group: the message came from a group. Groups are public, so unknown senders get no reply and confirmations go privately to the sender.
  const handleWhatsApp = async (from, text, opts = {}) => {
    const body = String(text || '').trim().slice(0, 1000);
    if (!digits(from) || !body) return { replies: [], created: null };
    const reply = (u, t, rid) => { waOut(from, t, u && u.id, rid); return t; };
    const inId = Number(run('INSERT INTO whatsapp_messages(direction,phone,body,status) VALUES(?,?,?,?)', 'in', digits(from), body, 'received').lastInsertRowid);
    const mark = st => run('UPDATE whatsapp_messages SET status=? WHERE id=?', st, inId);
    const key = phoneKey(from);
    const u = q("SELECT * FROM users WHERE role='resident' AND status='approved' AND phone IS NOT NULL").find(x => phoneKey(x.phone) === key);
    if (!u) {
      if (opts.group) { mark('ignored'); return { replies: [], created: null, decision: 'ignore' }; }
      return { replies: [reply(null, 'Hello from ' + getSetting('society_name') + '. This number is not registered yet. Please register in the portal with this phone number, or ask the committee to add it.')], created: null };
    }
    run('UPDATE whatsapp_messages SET user_id=? WHERE id=?', u.id, inId);
    return processMsg({ u, from, body, inId, channel: 'whatsapp', send: waOut, reply, mark });
  };
  // Meta Cloud API verification handshake
  app.get('/api/whatsapp/webhook', (req, res) => {
    if (req.query['hub.mode'] === 'subscribe' && sameSecret(req.query['hub.verify_token'])) return res.status(200).send(String(req.query['hub.challenge'] || ''));
    res.status(403).json({ error: 'Bad verify token' });
  });
  // Accepts {from,text} (any gateway, or a simulator) or the Meta Cloud API payload. Secret in the x-webhook-secret header or ?secret=.
  app.post('/api/whatsapp/webhook', async (req, res) => {
    if (!sameSecret(req.get('x-webhook-secret') || req.query.secret)) return res.status(401).json({ error: 'Bad webhook secret' });
    const msgs = [];
    const b = req.body || {};
    if (typeof b.from === 'string' && typeof b.text === 'string') msgs.push([b.from, b.text, !!(b.group || b.group_id)]);
    for (const e of b.entry || []) for (const c of e.changes || []) for (const m of (c.value && c.value.messages) || []) if (m.type === 'text' && m.text) msgs.push([m.from, m.text.body, !!(m.group_id || (c.value && c.value.group_id))]);
    let created = 0, review = 0, ignored = 0;
    for (const [from, text, group] of msgs.slice(0, 20)) {
      const o = await handleWhatsApp(from, text, { group });
      if (o.created) created++; else if (o.decision === 'review') review++; else if (o.decision === 'ignore') ignored++;
    }
    res.json({ ok: true, received: msgs.length, created, review, ignored });
  });
  // ---- Telegram intake: same AI gate and request pipeline as WhatsApp, over the Telegram Bot API (no business verification, and bots can read group messages).
  const tgSecret = () => {
    if (process.env.TELEGRAM_WEBHOOK_SECRET) return process.env.TELEGRAM_WEBHOOK_SECRET;
    // Derive the webhook secret from a value that cannot change across redeploys: the bot token (fixed) or
    // SESSION_SECRET, never the wiped DB. This keeps the webhook valid after every deploy without re-registering.
    const base = process.env.TELEGRAM_BOT_TOKEN || process.env.SESSION_SECRET;
    if (base) return crypto.createHash('sha256').update('telegram-webhook:' + base).digest('hex').slice(0, 32);
    let v = getSetting('telegram_secret');
    if (!v) { v = crypto.randomBytes(18).toString('hex'); run('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)', 'telegram_secret', v); }
    return v;
  };
  const sameTgSecret = given => { const a = Buffer.from(String(given || '')), b = Buffer.from(tgSecret()); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  // Logs the outbound message and, when a bot token is set, delivers it to the chat through the Telegram Bot API.
  const tgSend = (chatId, body, userId, requestId, extra) => {
    const r = run("INSERT INTO whatsapp_messages(direction,channel,phone,body,user_id,request_id,status) VALUES('out','telegram',?,?,?,?,?)", String(chatId), String(body).slice(0, 1000), userId || null, requestId || null, 'logged');
    const id = Number(r.lastInsertRowid);
    const tok = process.env.TELEGRAM_BOT_TOKEN;
    if (integrations && tok && chatId && !desk.quiet()) {
      fetch('https://api.telegram.org/bot' + tok + '/sendMessage', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.assign({ chat_id: chatId, text: String(body).slice(0, 4000) }, extra || {})) })
        .then(x => run('UPDATE whatsapp_messages SET status=? WHERE id=?', x.ok ? 'sent' : 'failed', id)).catch(() => run('UPDATE whatsapp_messages SET status=? WHERE id=?', 'failed', id));
    }
    return id;
  };
  // A one-tap keyboard that asks the resident to share their own phone number (used to link an unlinked Telegram account).
  const tgContactKb = { reply_markup: { keyboard: [[{ text: '📱 Share my phone number', request_contact: true }]], one_time_keyboard: true, resize_keyboard: true } };
  // A registered resident links their Telegram once (by sharing their contact), then messages the bot like WhatsApp. Matching is by the linked Telegram id; replies go to the chat the message came from.
  const handleTelegram = async (chatId, fromId, text, opts = {}) => {
    const body = String(text || '').trim().slice(0, 1000), addr = String(fromId || '');
    if (!addr || !body) return { replies: [], created: null };
    const send = (a, t, uid, rid, extra) => tgSend(chatId, t, uid, rid, extra);
    const reply = (u, t, rid) => { send(addr, t, u && u.id, rid); return t; };
    const inId = Number(run("INSERT INTO whatsapp_messages(direction,channel,phone,body,status) VALUES('in','telegram',?,?,?)", addr, body, 'received').lastInsertRowid);
    const mark = st => run('UPDATE whatsapp_messages SET status=? WHERE id=?', st, inId);
    const u = one("SELECT * FROM users WHERE role='resident' AND status='approved' AND telegram_id=?", addr);
    // /start is onboarding, not a request: greet a linked resident, or prompt an unlinked one to share their number.
    if (body === '/start') {
      mark('ignored');
      if (u) send(addr, 'Hi ' + u.name + ', your Telegram is linked to flat ' + (u.flat || '') + '. Just describe any problem and we will log it as a request.', u.id, null);
      else if (!opts.group) send(chatId, 'Welcome to ' + getSetting('society_name') + '. Link your flat by sharing your phone number with the button below.', null, null, tgContactKb);
      return { replies: [], created: null, decision: 'start' };
    }
    if (!u) {
      if (opts.group) { mark('ignored'); return { replies: [], created: null, decision: 'ignore' }; }
      const t = 'Hello from ' + getSetting('society_name') + '. This Telegram account is not linked to a flat yet. Tap the button to share your phone number, or ask the committee to link it.';
      send(chatId, t, null, null, tgContactKb);
      return { replies: [t], created: null };
    }
    run('UPDATE whatsapp_messages SET user_id=? WHERE id=?', u.id, inId);
    return processMsg({ u, from: addr, body, inId, channel: 'telegram', send, reply, mark });
  };
  // Telegram posts updates here. The secret is checked via the header Telegram echoes (set with the webhook) or ?secret=.
  app.post('/api/telegram/webhook', async (req, res) => {
    if (!sameTgSecret(req.get('x-telegram-bot-api-secret-token') || req.query.secret)) return res.status(401).json({ error: 'Bad webhook secret' });
    const up = req.body || {}, m = up.message || up.edited_message || {}, chat = m.chat || {}, fromU = m.from || {};
    const group = chat.type === 'group' || chat.type === 'supergroup';
    let created = 0, review = 0, ignored = 0, linked = false;
    if (m.contact && !group && String(m.contact.user_id || '') === String(fromU.id || '')) {
      // The resident shared their own number: link this Telegram id to the matching registered phone.
      const key = phoneKey(m.contact.phone_number);
      const u = q("SELECT * FROM users WHERE role='resident' AND status='approved' AND phone IS NOT NULL").find(x => phoneKey(x.phone) === key);
      if (u) { run('UPDATE users SET telegram_id=? WHERE id=?', String(fromU.id), u.id); linked = true; tgSend(chat.id, 'Thanks ' + u.name + ', your Telegram is now linked to flat ' + (u.flat || '') + '. Message us anytime to raise a request.', u.id, null, { reply_markup: { remove_keyboard: true } }); }
      else tgSend(chat.id, 'That number is not registered in the portal yet. Please register first, then share your contact again.', null, null);
    } else if (typeof m.text === 'string' && m.text.trim()) {
      const o = await handleTelegram(chat.id, fromU.id, m.text, { group });
      if (o.created) created++; else if (o.decision === 'review') review++; else if (o.decision === 'ignore') ignored++;
    }
    res.json({ ok: true, linked, created, review, ignored });
  });
  // Points the Telegram bot's webhook at this server (committee action; needs TELEGRAM_BOT_TOKEN).
  app.post('/api/admin/telegram/set-webhook', auth, admin, governance, async (req, res) => {
    const tok = process.env.TELEGRAM_BOT_TOKEN;
    if (!tok) return res.status(400).json({ error: 'Set TELEGRAM_BOT_TOKEN in the environment first' });
    const base = (str(req.body.base_url, 300) || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '');
    const url = base + '/api/telegram/webhook';
    try {
      const r = await fetch('https://api.telegram.org/bot' + tok + '/setWebhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, secret_token: tgSecret(), allowed_updates: ['message', 'edited_message'] }) });
      const j = await r.json().catch(() => ({}));
      res.status(r.ok && j.ok ? 200 : 502).json({ ok: !!j.ok, url, result: j });
    } catch { res.status(502).json({ error: 'Could not reach Telegram' }); }
  });
  // Exercise the Telegram gate without the Bot API (committee simulator, parallels the WhatsApp one).
  app.post('/api/admin/telegram/simulate', auth, admin, async (req, res) => {
    const fromId = str(req.body.from_id, 40), text = str(req.body.text, 1000);
    if (!fromId || !text) return res.status(400).json({ error: 'Sender id and message are required' });
    const out = await handleTelegram(req.body.chat_id || fromId, fromId, text, { group: req.body.group === true });
    log(req.user.id, 'telegram', out.created, 'simulated', text.slice(0, 80));
    res.json({ created: out.created, replies: out.replies, decision: out.decision || (out.created ? 'create' : 'none') });
  });
  app.get('/api/admin/ai', auth, admin, (req, res) => {
    const n = (sql, ...p) => one(sql, ...p).n;
    res.json({
      mode: AI.aiMode(), sla_hours: SLA_HOURS, whatsapp_live: !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID),
      webhook_path: '/api/whatsapp/webhook', webhook_secret: waSecret(),
      telegram_live: !!process.env.TELEGRAM_BOT_TOKEN, telegram_webhook_path: '/api/telegram/webhook', telegram_webhook_secret: tgSecret(),
      counts: { whatsapp_requests: n("SELECT COUNT(*) AS n FROM requests WHERE source='whatsapp'"), telegram_requests: n("SELECT COUNT(*) AS n FROM requests WHERE source='telegram'"), messages_in: n("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE direction='in'"), messages_out: n("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE direction='out'"), triaged: n('SELECT COUNT(*) AS n FROM requests WHERE ai_category IS NOT NULL'), messages_review: n("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE status='review'"), messages_ignored: n("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE status='ignored'") },
      messages: q('SELECT m.id,m.direction,m.channel,m.phone,m.body,m.status,m.request_id,m.created_at,u.name AS resident,u.flat FROM whatsapp_messages m LEFT JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 30'),
      review: q("SELECT m.id,m.phone,m.body,m.created_at,u.name AS resident,u.flat FROM whatsapp_messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.direction='in' AND m.status='review' ORDER BY m.id DESC LIMIT 50"),
    });
  });
  app.post('/api/admin/whatsapp/simulate', auth, admin, async (req, res) => {
    const phone = str(req.body.phone, 30), text = str(req.body.text, 1000);
    if (!digits(phone) || !text) return res.status(400).json({ error: 'Phone and message are required' });
    const out = await handleWhatsApp(phone, text, { group: req.body.group === true });
    log(req.user.id, 'whatsapp', out.created, 'simulated', text.slice(0, 80));
    res.json({ created: out.created, replies: out.replies, decision: out.decision || (out.created ? 'create' : 'none') });
  });
  // Committee review queue: messages the gate was unsure about. Approve turns one into a request, dismiss ignores it.
  const reviewMsg = id => one("SELECT * FROM whatsapp_messages WHERE id=? AND direction='in' AND status='review'", id);
  app.post('/api/admin/whatsapp/messages/:id/create-request', auth, admin, (req, res) => {
    const m = reviewMsg(req.params.id);
    if (!m) return res.status(404).json({ error: 'Message not waiting for review' });
    const u = one("SELECT * FROM users WHERE id=? AND role='resident' AND status='approved'", m.user_id);
    if (!u) return res.status(409).json({ error: 'Sender is no longer an approved resident' });
    const made = createFromMessage(u, m.phone, m.body, m.id);
    log(req.user.id, 'whatsapp', m.id, 'review_approved', 'request #' + made.id);
    res.status(201).json({ created: made.id });
  });
  app.post('/api/admin/whatsapp/messages/:id/dismiss', auth, admin, (req, res) => {
    const m = reviewMsg(req.params.id);
    if (!m) return res.status(404).json({ error: 'Message not waiting for review' });
    run("UPDATE whatsapp_messages SET status='ignored' WHERE id=?", m.id);
    log(req.user.id, 'whatsapp', m.id, 'review_dismissed', '');
    res.json({ ok: true });
  });
  app.post('/api/admin/ai/draft-notice', auth, admin, async (req, res) => {
    const text = str(req.body.text, 600);
    if (text.length < 5) return res.status(400).json({ error: 'Type a few words about the notice first' });
    res.json(await AI.draftNotice(text));
  });
  const digestStats = () => {
    const n = (sql, ...p) => one(sql, ...p).n;
    return {
      sla_hours: SLA_HOURS, open: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed'"), unassigned: n("SELECT COUNT(*) AS n FROM requests WHERE status='open' AND vendor_id IS NULL AND assignee_id IS NULL"),
      escalated: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed' AND escalated_at IS NOT NULL"), urgent: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed' AND ai_priority='urgent'"),
      pending_users: n("SELECT COUNT(*) AS n FROM users WHERE role='resident' AND status='pending'"), whatsapp_7d: n("SELECT COUNT(*) AS n FROM requests WHERE source='whatsapp' AND created_at >= datetime('now','-7 days')"),
    };
  };
  app.get('/api/admin/digest', auth, admin, async (req, res) => { escalateOverdue(); res.json({ ...(await AI.digest(digestStats())), stats: digestStats() }); });
  app.post('/api/admin/escalations/run', auth, admin, (req, res) => res.json({ escalated: escalateOverdue() }));

  // One call for the committee dashboard: every headline number across residents, requests, safety, gate, estate and leases.
  app.get('/api/admin/overview', auth, admin, (req, res) => {
    escalateOverdue();
    const n = (sql, ...p) => one(sql, ...p).n;
    const people = "role='resident'";
    const today = new Date().toISOString().slice(0, 10);
    const in60 = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
    res.json({
      residents: {
        approved: n(`SELECT COUNT(*) AS n FROM users WHERE ${people} AND status='approved'`),
        pending: n(`SELECT COUNT(*) AS n FROM users WHERE ${people} AND status='pending'`),
        suspended: n(`SELECT COUNT(*) AS n FROM users WHERE ${people} AND status='suspended'`),
        owners: n(`SELECT COUNT(*) AS n FROM users WHERE ${people} AND status='approved' AND resident_type='owner'`),
        tenants: n(`SELECT COUNT(*) AS n FROM users WHERE ${people} AND status='approved' AND resident_type='tenant'`),
        family: n(`SELECT COUNT(*) AS n FROM users WHERE ${people} AND status='approved' AND resident_type='family'`),
        flats: n(`SELECT COUNT(DISTINCT flat) AS n FROM users WHERE ${people} AND status='approved' AND flat IS NOT NULL AND flat!=''`),
      },
      requests: {
        open: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed'"),
        unassigned: n("SELECT COUNT(*) AS n FROM requests WHERE status='open' AND vendor_id IS NULL AND assignee_id IS NULL"),
        in_progress: n("SELECT COUNT(*) AS n FROM requests WHERE status='in_progress'"),
        closed_30d: n("SELECT COUNT(*) AS n FROM requests WHERE status='closed' AND updated_at >= datetime('now','-30 days')"),
      },
      emergencies: {
        active: n("SELECT COUNT(*) AS n FROM emergencies WHERE status='active'"),
        resolved_30d: n("SELECT COUNT(*) AS n FROM emergencies WHERE status='resolved' AND created_at >= datetime('now','-30 days')"),
      },
      gate: {
        admitted_today: n("SELECT COUNT(*) AS n FROM gate_log WHERE result='allowed' AND date(created_at)=date('now')"),
        denied_today: n("SELECT COUNT(*) AS n FROM gate_log WHERE result='denied' AND date(created_at)=date('now')"),
        active_passes: n("SELECT COUNT(*) AS n FROM gate_passes WHERE status='active' AND valid_until>=?", ts(new Date())),
        guards: n("SELECT COUNT(*) AS n FROM users WHERE role='guard' AND status='approved'"),
      },
      estate: {
        vehicles: n('SELECT COUNT(*) AS n FROM vehicles'),
        parking_total: n('SELECT COUNT(*) AS n FROM parking_slots'),
        parking_assigned: n("SELECT COUNT(*) AS n FROM parking_slots WHERE flat IS NOT NULL AND flat!=''"),
        workers_active: n("SELECT COUNT(*) AS n FROM workers WHERE status='active'"),
        workers_inactive: n("SELECT COUNT(*) AS n FROM workers WHERE status!='active'"),
        vendors: n('SELECT COUNT(*) AS n FROM vendors'),
      },
      leases: {
        ending_60d: n('SELECT COUNT(*) AS n FROM leases WHERE end_date>=? AND end_date<=?', today, in60),
        tenants_without_lease: n(`SELECT COUNT(*) AS n FROM users u WHERE u.role='resident' AND u.status='approved' AND u.resident_type='tenant' AND NOT EXISTS (SELECT 1 FROM leases l WHERE l.user_id=u.id)`),
      },
      notices: { last_30d: n("SELECT COUNT(*) AS n FROM notices WHERE created_at >= datetime('now','-30 days')") },
      ai: { mode: AI.aiMode(), sla_hours: SLA_HOURS, triaged: n('SELECT COUNT(*) AS n FROM requests WHERE ai_category IS NOT NULL'), urgent_open: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed' AND ai_priority='urgent'"), escalated_open: n("SELECT COUNT(*) AS n FROM requests WHERE status!='closed' AND escalated_at IS NOT NULL"), whatsapp_requests_30d: n("SELECT COUNT(*) AS n FROM requests WHERE source='whatsapp' AND created_at >= datetime('now','-30 days')"), whatsapp_messages_7d: n("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE direction='in' AND created_at >= datetime('now','-7 days')"), telegram_requests_30d: n("SELECT COUNT(*) AS n FROM requests WHERE source='telegram' AND created_at >= datetime('now','-30 days')"), telegram_messages_7d: n("SELECT COUNT(*) AS n FROM whatsapp_messages WHERE channel='telegram' AND direction='in' AND created_at >= datetime('now','-7 days')") },
    });
  });

  app.get('/api/gate/overview', auth, gate, (req, res) => {
    const t = one(`SELECT COALESCE(SUM(result='allowed'),0) AS allowed, COALESCE(SUM(result='denied'),0) AS denied,
      COALESCE(SUM(result='allowed' AND kind='visitor'),0) AS visitors, COALESCE(SUM(result='allowed' AND kind='resident'),0) AS residents
      FROM gate_log WHERE date(created_at)=date('now')`);
    const hours = Object.fromEntries(q("SELECT CAST(strftime('%H',created_at) AS INTEGER) AS h, COUNT(*) AS n FROM gate_log WHERE date(created_at)=date('now') GROUP BY h").map(r => [r.h, r.n]));
    res.json({
      today: { allowed: t.allowed, denied: t.denied, visitors: t.visitors, residents: t.residents },
      active_passes: one("SELECT COUNT(*) AS n FROM gate_passes WHERE status='active' AND valid_until>=?", ts(new Date())).n,
      inside: t.visitors, // no exit tracking: this is "visitors admitted today"
      recent: q(`SELECT l.kind,l.subject,l.flat,l.result,l.reason,u.name AS guard_name,l.created_at
        FROM gate_log l LEFT JOIN users u ON u.id=l.guard_id ORDER BY l.id DESC LIMIT 20`),
      by_hour: Array.from({ length: 24 }, (_, hour) => ({ hour, n: hours[hour] || 0 })),
    });
  });

  // ---- vehicles
  const VEHICLE_TYPES = ['car', 'bike', 'scooter', 'other'];
  const MAX_VEHICLES_PER_FLAT = 6;
  const plateKey = p => p.replace(/[\s-]/g, '');
  const residentFlat = f => !!one("SELECT 1 AS x FROM users WHERE flat=? AND role='resident' AND status='approved' LIMIT 1", f);
  const flatResidents = f => q("SELECT id FROM users WHERE flat=? AND role='resident' AND status='approved'", f);
  const VEHICLE_SELECT = `SELECT v.id, v.flat, u.name AS owner_name, v.plate, v.type, v.make, v.color, v.sticker, v.created_at
    FROM vehicles v LEFT JOIN users u ON u.id=v.user_id`;
  app.get('/api/vehicles', auth, feat('parking'), (req, res) => {
    if (req.user.role === 'admin') {
      const term = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
      if (!term) return res.json(q(`${VEHICLE_SELECT} ORDER BY v.id DESC`));
      const like = '%' + term.replace(/[\\%_]/g, m => '\\' + m) + '%';
      return res.json(q(`${VEHICLE_SELECT} WHERE v.plate LIKE ? ESCAPE '\\' OR v.flat LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' ORDER BY v.id DESC`, like, like, like));
    }
    if (req.user.role !== 'resident' || !req.user.flat) return res.status(403).json({ error: 'Only residents with a flat can use this' });
    res.json(q(`${VEHICLE_SELECT} WHERE v.flat=? ORDER BY v.id DESC`, req.user.flat));
  });
  app.post('/api/vehicles', auth, feat('parking'), can('vehicle.manage'), (req, res) => {
    const b = req.body || {}, isAdmin = req.user.role === 'admin';
    if (!isAdmin && (req.user.role !== 'resident' || !req.user.flat)) return res.status(403).json({ error: 'Only residents with a flat can use this' });
    let flat = req.user.flat;
    if (isAdmin) {
      flat = str(b.flat, 20);
      if (!flat || !residentFlat(flat)) return res.status(400).json({ error: 'Choose an existing resident flat' });
    }
    const plate = typeof b.plate === 'string' ? b.plate.trim().toUpperCase() : '';
    if (!/^[A-Z0-9 -]{4,15}$/.test(plate) || plateKey(plate).length < 3) return res.status(400).json({ error: 'Plate must be 4 to 15 characters: letters, digits, spaces or dashes' });
    const type = b.type == null || b.type === '' ? 'car' : b.type;
    if (!VEHICLE_TYPES.includes(type)) return res.status(400).json({ error: 'Choose car, bike, scooter or other' });
    const lim = (k, max) => (b[k] == null ? '' : typeof b[k] === 'string' && b[k].trim().length <= max ? b[k].trim() : null);
    const make = lim('make', 40), color = lim('color', 40), sticker = lim('sticker', 20);
    if (make === null || color === null) return res.status(400).json({ error: 'Make and color must be 40 characters or fewer' });
    if (sticker === null) return res.status(400).json({ error: 'Sticker must be 20 characters or fewer' });
    if (!isAdmin && one('SELECT COUNT(*) AS n FROM vehicles WHERE flat=?', flat).n >= MAX_VEHICLES_PER_FLAT)
      return res.status(409).json({ error: `A flat can register at most ${MAX_VEHICLES_PER_FLAT} vehicles` });
    if (one('SELECT id FROM vehicles WHERE plate_key=?', plateKey(plate))) return res.status(409).json({ error: 'This plate is already registered' });
    const r = run('INSERT INTO vehicles(flat,user_id,plate,plate_key,type,make,color,sticker) VALUES(?,?,?,?,?,?,?,?)',
      flat, isAdmin ? null : req.user.id, plate, plateKey(plate), type, make || null, color || null, sticker || null);
    const id = Number(r.lastInsertRowid);
    log(req.user.id, 'vehicle', id, 'created', `${plate} flat ${flat}`);
    res.status(201).json({ id });
  });
  app.delete('/api/vehicles/:id', auth, feat('parking'), can('vehicle.manage'), (req, res) => {
    const v = one('SELECT * FROM vehicles WHERE id=?', req.params.id);
    if (!v || (req.user.role !== 'admin' && v.flat !== req.user.flat)) return res.status(404).json({ error: 'Vehicle not found' });
    const freed = run('UPDATE parking_slots SET flat=NULL, vehicle_id=NULL WHERE vehicle_id=?', v.id).changes;
    run('DELETE FROM vehicles WHERE id=?', v.id);
    log(req.user.id, 'vehicle', v.id, 'deleted', `${v.plate} flat ${v.flat}${freed ? `; freed ${freed} slot(s)` : ''}`);
    res.json({ ok: true });
  });

  // ---- parking
  const SLOT_KINDS = ['car', 'bike', 'visitor'];
  const SLOT_SELECT = 'SELECT s.id, s.code, s.level, s.kind, s.flat, s.vehicle_id, v.plate FROM parking_slots s LEFT JOIN vehicles v ON v.id=s.vehicle_id';
  app.get('/api/parking', auth, feat('parking'), can('parking.view'), (req, res) => {
    const c = one('SELECT COUNT(*) AS total, COALESCE(SUM(flat IS NOT NULL),0) AS assigned FROM parking_slots');
    const summary = { total: c.total, assigned: c.assigned, free: c.total - c.assigned };
    if (req.user.role === 'admin') return res.json({ summary, slots: q(`${SLOT_SELECT} ORDER BY s.code`) });
    if (req.user.role !== 'resident' || !req.user.flat) return res.status(403).json({ error: 'Only residents with a flat can use this' });
    res.json({ summary, slots: q(`${SLOT_SELECT} WHERE s.flat=? ORDER BY s.code`, req.user.flat) });
  });
  app.post('/api/parking', auth, admin, (req, res) => {
    const b = req.body || {};
    const prefix = b.prefix == null ? '' : b.prefix;
    if (typeof prefix !== 'string' || !/^[A-Za-z0-9-]{0,10}$/.test(prefix.trim())) return res.status(400).json({ error: 'Prefix can have up to 10 letters, digits or dashes' });
    const from = b.from == null ? 1 : Number(b.from), count = Number(b.count);
    if (!Number.isInteger(from) || from < 0 || from > 99999) return res.status(400).json({ error: 'Start number must be a whole number from 0 to 99999' });
    if (!Number.isInteger(count) || count < 1 || count > 200) return res.status(400).json({ error: 'Count must be from 1 to 200' });
    const kind = b.kind == null || b.kind === '' ? 'car' : b.kind;
    if (!SLOT_KINDS.includes(kind)) return res.status(400).json({ error: 'Kind must be car, bike or visitor' });
    if (b.level != null && (typeof b.level !== 'string' || b.level.trim().length > 20)) return res.status(400).json({ error: 'Level must be 20 characters or fewer' });
    const level = (b.level || '').trim() || null, pre = prefix.trim();
    const width = Math.max(2, String(from + count - 1).length);
    let created = 0;
    const ins = db.prepare('INSERT OR IGNORE INTO parking_slots(code,level,kind) VALUES(?,?,?)');
    db.exec('BEGIN');
    try {
      for (let i = 0; i < count; i++) created += Number(ins.run(pre + String(from + i).padStart(width, '0'), level, kind).changes);
      log(req.user.id, 'parking', null, 'slots_created', `${pre}${String(from).padStart(width, '0')} x${count}, ${kind}: ${created} created, ${count - created} skipped`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    res.status(201).json({ created, skipped: count - created });
  });
  app.post('/api/parking/:id/assign', auth, admin, (req, res) => {
    const s = one('SELECT * FROM parking_slots WHERE id=?', req.params.id);
    if (!s) return res.status(404).json({ error: 'Slot not found' });
    const flat = str(req.body && req.body.flat, 20);
    if (!flat || !residentFlat(flat)) return res.status(400).json({ error: 'Choose an existing resident flat' });
    let vid = null;
    const rv = req.body.vehicle_id;
    if (rv != null && rv !== '') {
      const v = one('SELECT * FROM vehicles WHERE id=?', rv);
      if (!v || v.flat !== flat) return res.status(400).json({ error: 'That vehicle does not belong to this flat' });
      vid = v.id;
    }
    if (s.flat) return res.status(409).json({ error: 'Slot is already assigned. Free it first.' });
    run('UPDATE parking_slots SET flat=?, vehicle_id=? WHERE id=?', flat, vid, s.id);
    log(req.user.id, 'parking', s.id, 'assigned', `${s.code} -> flat ${flat}${vid ? ` vehicle ${vid}` : ''}`);
    for (const u of flatResidents(flat)) notify(u.id, `Parking slot ${s.code} was assigned to your flat`);
    res.json({ ok: true });
  });
  app.post('/api/parking/:id/free', auth, admin, (req, res) => {
    const s = one('SELECT * FROM parking_slots WHERE id=?', req.params.id);
    if (!s) return res.status(404).json({ error: 'Slot not found' });
    if (!s.flat) return res.status(409).json({ error: 'Slot is already free' });
    run('UPDATE parking_slots SET flat=NULL, vehicle_id=NULL WHERE id=?', s.id);
    log(req.user.id, 'parking', s.id, 'freed', `${s.code} from flat ${s.flat}`);
    for (const u of flatResidents(s.flat)) notify(u.id, `Parking slot ${s.code} was released from your flat`);
    res.json({ ok: true });
  });
  app.delete('/api/parking/:id', auth, admin, (req, res) => {
    const s = one('SELECT * FROM parking_slots WHERE id=?', req.params.id);
    if (!s) return res.status(404).json({ error: 'Slot not found' });
    if (s.flat) return res.status(409).json({ error: 'Free the slot before removing it' });
    run('DELETE FROM parking_slots WHERE id=?', s.id);
    log(req.user.id, 'parking', s.id, 'slot_deleted', s.code);
    res.json({ ok: true });
  });

  // ---- workers (committee only)
  const WORKER_ROLES = ['security', 'housekeeping', 'maintenance', 'gardener', 'other'];
  const workerFields = (b, cur) => {
    const o = cur ? { ...cur } : { name: '', role: 'other', phone: '', shift: '', status: 'active', notes: '' };
    const txt = (k, max) => { if (!(k in b)) return true; if (typeof b[k] !== 'string' || b[k].trim().length > max) return false; o[k] = b[k].trim(); return true; };
    if (!txt('name', 100) || !o.name) return { error: 'Name is required (up to 100 characters)' };
    if ('role' in b) { if (!WORKER_ROLES.includes(b.role)) return { error: 'Unknown role' }; o.role = b.role; }
    if ('status' in b) { if (!['active', 'inactive'].includes(b.status)) return { error: "Status must be 'active' or 'inactive'" }; o.status = b.status; }
    if (!txt('phone', 20) || (o.phone && !/^[+\d][\d\s()+-]{3,19}$/.test(o.phone))) return { error: 'Enter a valid phone number' };
    if (!txt('shift', 40)) return { error: 'Shift must be 40 characters or fewer' };
    if (!txt('notes', 300)) return { error: 'Notes must be 300 characters or fewer' };
    return { o };
  };
  app.get('/api/admin/workers', auth, admin, (req, res) => res.json(q('SELECT id,name,role,phone,shift,status,notes FROM workers ORDER BY status, name')));
  app.post('/api/admin/workers', auth, admin, (req, res) => {
    const r = workerFields(req.body || {});
    if (r.error) return res.status(400).json({ error: r.error });
    const w = r.o, ins = run('INSERT INTO workers(name,role,phone,shift,status,notes) VALUES(?,?,?,?,?,?)', w.name, w.role, w.phone || null, w.shift || null, w.status, w.notes || null);
    log(req.user.id, 'worker', ins.lastInsertRowid, 'created', `${w.name} (${w.role})`);
    res.status(201).json({ id: Number(ins.lastInsertRowid) });
  });
  app.put('/api/admin/workers/:id', auth, admin, (req, res) => {
    const cur = one('SELECT * FROM workers WHERE id=?', req.params.id);
    if (!cur) return res.status(404).json({ error: 'Worker not found' });
    const r = workerFields(req.body || {}, { ...cur, phone: cur.phone || '', shift: cur.shift || '', notes: cur.notes || '' });
    if (r.error) return res.status(400).json({ error: r.error });
    const w = r.o;
    run('UPDATE workers SET name=?, role=?, phone=?, shift=?, status=?, notes=? WHERE id=?', w.name, w.role, w.phone || null, w.shift || null, w.status, w.notes || null, cur.id);
    log(req.user.id, 'worker', cur.id, 'updated', w.name);
    res.json({ ok: true });
  });
  app.delete('/api/admin/workers/:id', auth, admin, (req, res) => {
    const w = one('SELECT * FROM workers WHERE id=?', req.params.id);
    if (!w) return res.status(404).json({ error: 'Worker not found' });
    run('DELETE FROM workers WHERE id=?', w.id);
    log(req.user.id, 'worker', w.id, 'deleted', w.name);
    res.json({ ok: true });
  });

  require('./roles')(app, { db, q, one, run, log, notify, notifyReq, auth, admin, governance, posOf, isGov, canApproveCost, hasHead, committeeIds, canSee, canReopen, shape, str, upload, validImage, uploadDir, approvalLimit, getSetting, getMaintenance, REQ_SELECT, REOPEN_DAYS, bcrypt });
  require('./modules')(app, { q, one, run, log, notify, auth, admin, str, committeeIds, applyTriage, desk, can, clock: opts.clock });
  require('./nfc')(app, { q, one, run, log, notify, auth, str, creditLimit, clock: opts.clock });
  require('./services')(app, { q, one, run, log, notify, auth, str, committeeIds, creditLimit, istNow: require('./modules').istNow, clock: opts.clock });
  require('./verify')(app, { db, q, one, run, log, auth, admin, governance, getSetting, mailer: opts.mailer, quiet: desk.quiet, basePath });
  require('./charts')(app, { q, auth, admin, slaHours: SLA_HOURS, clock: opts.clock });
  require('./bulk')(app, { q, one, run, log, notify, auth, admin, str, bcrypt, isGov, desk });
  require('./carpool')(app, { q, one, run, log, notify, auth, str, istNow: require('./modules').istNow, clock: opts.clock });
  require('./business')(app, { q, one, run, log, notify, auth, admin, str, committeeIds });
  require('./daycare')(app, { q, one, run, log, notify, auth, admin, str, committeeIds, istNow: require('./modules').istNow, clock: opts.clock });
  require('./chat')(app, { q, one, run, log, notify, auth, committeeIds });
  require('./wallet')(app, { q, one, run, log, notify, auth, admin, governance, str, creditLimit });
  require('./ads')(app, { db, q, one, run, log, auth, admin, governance, str, uploadDir, basePath, plan: planOf, clock: opts.clock });
  require('./rent')(app, { q, one, run, log, notify, auth, str, committeeIds, isGov, istNow: require('./modules').istNow, clock: opts.clock, uploadDir, basePath }); // docs/rent-api.md
  app.get('/healthz', (req, res) => res.json({ ok: true }));
  desk.mount(app, express);
  app.use(express.static(path.join(__dirname, 'public')));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const code = err.status || err.statusCode;
    if (code && code >= 400 && code < 500) return res.status(code).json({ error: code === 413 ? 'Request too large' : 'Bad request' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });
  app.locals.db = db;
  app.locals.desk = desk;
  app.locals.demo = !!opts.demo; // server.js runs demo.js after listen when this is set (tests opt in the same way)
  app.locals.basePath = basePath;
  app.locals.setPlan = src => { planSource = src; };
  app.locals.plan = planOf;
  return app;
}
module.exports = { createApp };
