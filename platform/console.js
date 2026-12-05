// NerdiQ console: the platform owner's private "SaaS pipeline" at /nerdiq (pages) and /api/nerdiq (JSON).
// Owner only: credentials come from NERDIQ_OWNER_EMAIL / NERDIQ_OWNER_PASSWORD (bcrypt-hashed at boot, never stored),
// optional TOTP (NERDIQ_TOTP_SECRET, base32). Not configured -> every /nerdiq and /api/nerdiq URL is a 404.
// The owner session is its own cookie (nq_owner, Path=/api/nerdiq, SameSite=Strict), kept in memory: a society
// session (any tenant cookie) is never accepted here. Every state change is written to platform_audit.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { totp: TOTP } = require('../auth-2fa');
const { STEPS, STEP_LABELS, PLANS } = require('./db');

const COOKIE = 'nq_owner';
const SESSION_MS = 8 * 3600e3, IDLE_MS = 60 * 60e3;
const WINDOW = 15 * 60e3;
const DEV_OWNER = { email: 'owner@nerdiq.test', password: 'NerdiQ-dev-owner-2026' }; // development only, see docs/saas-platform.md

// Resolves who the owner is. opts.owner: object (tests), null (explicitly off), undefined (read the environment).
function resolveOwner(opts, env = process.env, logger = console) {
  if (opts.owner === null) return null;
  const src = opts.owner || { email: env.NERDIQ_OWNER_EMAIL, password: env.NERDIQ_OWNER_PASSWORD, totpSecret: env.NERDIQ_TOTP_SECRET };
  const email = String(src.email || '').trim().toLowerCase(), password = typeof src.password === 'string' ? src.password : '';
  if (email && password) {
    if (password.length < 12) { logger.warn('[nerdiq] NERDIQ_OWNER_PASSWORD must be 12+ characters; the /nerdiq console is off'); return null; }
    let key = null;
    if (src.totpSecret) {
      try { key = TOTP.b32decode(src.totpSecret); } catch { key = null; }
      if (!key || key.length < 10) { logger.warn('[nerdiq] NERDIQ_TOTP_SECRET is not valid base32 (16+ characters); the /nerdiq console is off'); return null; }
    }
    return { email, hash: bcrypt.hashSync(password, 10), totpKey: key };
  }
  if (!opts.owner && env.NODE_ENV !== 'production' && !env.RENDER && !env.NODE_TEST_CONTEXT) {
    logger.log(`[nerdiq] Development platform owner ${DEV_OWNER.email} (password in docs/saas-platform.md); set NERDIQ_OWNER_EMAIL and NERDIQ_OWNER_PASSWORD to replace it.`);
    return { email: DEV_OWNER.email, hash: bcrypt.hashSync(DEV_OWNER.password, 10), totpKey: null };
  }
  return null;
}

module.exports = function nerdiqConsole({ registry, owner, clock }) {
  const router = express.Router();
  const prod = process.env.NODE_ENV === 'production';
  const now = () => (clock ? clock() : Date.now());
  const headers = (req, res, next) => {
    res.set({
      'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    if (prod) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    next();
  };
  router.use(['/nerdiq', '/api/nerdiq'], headers);
  if (!owner) {
    router.use('/api/nerdiq', (req, res) => res.status(404).json({ error: 'Not found' }));
    router.use('/nerdiq', (req, res) => res.status(404).type('text').send('Not found'));
    return router;
  }

  // ---- owner session (memory only; a restart signs the owner out)
  const sessions = new Map();
  const readCookie = req => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('='); if (i < 0) continue;
      if (part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
    }
    return '';
  };
  const cookie = (res, v, maxAge) => res.append('Set-Cookie', `${COOKIE}=${v}; Path=/api/nerdiq; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${prod ? '; Secure' : ''}`);
  const ownerOf = req => {
    const id = readCookie(req), s = id && sessions.get(id);
    if (!s) return null;
    if (now() > s.exp || now() - s.seen > IDLE_MS) { sessions.delete(id); return null; }
    s.seen = now();
    return s;
  };
  const need = (req, res, next) => { const s = ownerOf(req); if (!s) return res.status(401).json({ error: 'Not signed in' }); req.owner = s; next(); };

  // ---- sign-in throttle (same pattern as app.js: 5 per IP+email, 30 per IP, per 15 minutes)
  const fails = new Map();
  const throttled = (k, max) => { const f = fails.get(k); if (!f) return false; if (now() - f.t >= WINDOW) { fails.delete(k); return false; } return f.n >= max; };
  const fail = k => {
    if (fails.size > 10000) for (const [key, f] of fails) if (now() - f.t >= WINDOW) fails.delete(key);
    const f = fails.get(k); fails.set(k, { n: (f && now() - f.t < WINDOW ? f.n : 0) + 1, t: now() });
  };
  const safeEq = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
  let lastStep = 0; // a TOTP code is accepted once

  const api = express.Router();
  api.use(express.json({ limit: '20kb' }));
  api.use((req, res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });
  // CSRF defence in depth (the cookie is SameSite=Strict): no cross-origin state changes.
  api.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.get('origin')) return next();
    let ok = false; try { ok = new URL(req.get('origin')).host === req.get('host'); } catch { /* bad origin */ }
    return ok ? next() : res.status(403).json({ error: 'Cross-origin request blocked' });
  });

  api.post('/login', (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 200);
    const pw = typeof req.body.password === 'string' ? req.body.password.slice(0, 200) : '';
    const code = String(req.body.code || '').replace(/\s/g, '');
    const key = req.ip + '|' + email, ipKey = 'ip|' + req.ip;
    if (throttled(key, 5) || throttled(ipKey, 30)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    const pwOk = bcrypt.compareSync(pw, owner.hash);
    if (!(safeEq(email, owner.email) && pwOk)) {
      fail(key); fail(ipKey);
      registry.audit(email || '(blank)', 'owner_login_failed', null, 'bad email or password');
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (owner.totpKey) {
      if (!code) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app', needs_totp: true });
      const step = TOTP.verifyTotp(owner.totpKey, code, now(), lastStep);
      if (step === null) {
        fail(key); fail(ipKey);
        registry.audit(owner.email, 'owner_login_failed', null, 'bad authenticator code');
        return res.status(401).json({ error: 'That code is not valid', needs_totp: true });
      }
      lastStep = step;
    }
    fails.delete(key);
    for (const [id, s] of sessions) if (now() > s.exp) sessions.delete(id);
    const id = crypto.randomBytes(32).toString('base64url');
    sessions.set(id, { email: owner.email, exp: now() + SESSION_MS, seen: now() });
    cookie(res, id, SESSION_MS / 1000);
    registry.audit(owner.email, 'owner_login', null, owner.totpKey ? 'password + authenticator' : 'password');
    res.json({ email: owner.email });
  });
  api.post('/logout', (req, res) => {
    const id = readCookie(req), s = id && sessions.get(id);
    if (s) { sessions.delete(id); registry.audit(s.email, 'owner_logout', null, null); }
    cookie(res, '', 0);
    res.json({ ok: true });
  });
  api.get('/me', need, (req, res) => res.json({ email: req.owner.email, totp: !!owner.totpKey }));
  api.get('/meta', need, (req, res) => res.json({ steps: STEPS.map(s => ({ step: s, label: STEP_LABELS[s] })), plans: PLANS }));
  api.get('/tenants', need, (req, res) => res.json(registry.list()));
  api.get('/tenants/:slug', need, (req, res) => {
    const t = registry.get(req.params.slug);
    if (!t) return res.status(404).json({ error: 'No such customer' });
    res.json(registry.shape(t, true));
  });
  const send = (res, r) => (r.error ? res.status(r.status).json({ error: r.error }) : res.status(r.status).json(r.admin ? { tenant: r.tenant, admin: r.admin } : r.tenant));
  api.post('/tenants', need, (req, res) => send(res, registry.provision(req.body, req.owner.email)));
  api.post('/tenants/:slug/steps/:step', need, (req, res) => send(res, registry.setStep(req.params.slug, req.params.step, req.body.done !== false, req.body.note, req.owner.email)));
  api.post('/tenants/:slug/suspend', need, (req, res) => send(res, registry.setSuspended(req.params.slug, true, req.owner.email)));
  api.post('/tenants/:slug/resume', need, (req, res) => send(res, registry.setSuspended(req.params.slug, false, req.owner.email)));
  api.post('/tenants/:slug/plan', need, (req, res) => send(res, registry.setPlan(req.params.slug, req.body.plan, req.owner.email)));

  // ---- sponsored cards (ads.js, docs/ads-api.md): the owner sells and manages slots for Basic societies.
  // The society's own app does the work (its DB, its audit); the platform audit records who did what, for which customer.
  const adsOf = (req, res) => {
    const t = registry.get(req.params.slug);
    if (!t) { res.status(404).json({ error: 'No such customer' }); return null; }
    let app; try { app = registry.appFor(t); } catch { res.status(500).json({ error: 'This society portal could not start' }); return null; }
    return { t, ads: app.locals.ads };
  };
  const adOut = (res, x, r, what, detail) => {
    if (r.error) return res.status(r.status).json({ error: r.error });
    registry.audit(x.who, what, x.t.id, detail);
    res.status(r.status).json(r.ad || r.ads);
  };
  api.get('/tenants/:slug/ads', need, (req, res) => {
    const x = adsOf(req, res); if (!x) return;
    const plan = x.ads.plan();
    res.json({ plan, ads: plan === 'basic', list: x.ads.list(), report: x.ads.report(30) });
  });
  api.post('/tenants/:slug/ads', need, (req, res) => {
    const x = adsOf(req, res); if (!x) return; x.who = req.owner.email;
    const r = x.ads.create(req.body, req.owner.email);
    adOut(res, x, r, 'ad_created', r.ad && `#${r.ad.id} ${r.ad.sponsor} on ${r.ad.placement}`);
  });
  api.post('/tenants/:slug/ads/samples', need, (req, res) => {
    const x = adsOf(req, res); if (!x) return; x.who = req.owner.email;
    const r = x.ads.addSamples(req.owner.email);
    adOut(res, x, r, 'ad_samples', '3 sample ads (fictional sponsors)');
  });
  api.put('/tenants/:slug/ads/:id', need, (req, res) => {
    const x = adsOf(req, res); if (!x) return; x.who = req.owner.email;
    const r = x.ads.update(req.params.id, req.body, req.owner.email);
    adOut(res, x, r, 'ad_edited', r.ad && `#${r.ad.id} ${r.ad.sponsor}`);
  });
  api.post('/tenants/:slug/ads/:id/active', need, (req, res) => {
    const x = adsOf(req, res); if (!x) return; x.who = req.owner.email;
    const on = req.body.active !== false;
    const r = x.ads.setActive(req.params.id, on, req.owner.email);
    adOut(res, x, r, on ? 'ad_resumed' : 'ad_paused', r.ad && `#${r.ad.id} ${r.ad.sponsor}`);
  });
  // Image upload: multipart field "image", 2 MB at most, checked by its magic bytes in ads.js; kept in memory until then.
  const adImage = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } }).single('image');
  api.post('/tenants/:slug/ads/:id/image', need, (req, res) => adImage(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Images up to 2 MB' : 'Upload one image in the field "image"' });
    const x = adsOf(req, res); if (!x) return; x.who = req.owner.email;
    const r = x.ads.setImage(req.params.id, req.file && req.file.buffer, req.owner.email);
    adOut(res, x, r, 'ad_image', r.ad && `#${r.ad.id} ${r.ad.sponsor}`);
  }));
  api.get('/tenants/:slug/ads/:id/image', need, (req, res) => {
    const x = adsOf(req, res); if (!x) return;
    const f = x.ads.imageFile(req.params.id);
    if (!f) return res.status(404).json({ error: 'No image' });
    res.sendFile(f, e => { if (e && !res.headersSent) res.status(404).end(); });
  });
  api.get('/audit', need, (req, res) => res.json(registry.q(`SELECT a.id, a.who, a.what, a.detail, a.at, t.slug, t.name AS tenant
    FROM platform_audit a LEFT JOIN tenants t ON t.id=a.tenant_id ORDER BY a.id DESC LIMIT 300`)));
  api.use((req, res) => res.status(404).json({ error: 'Not found' }));

  router.use('/api/nerdiq', api);
  router.use('/nerdiq', express.static(path.join(__dirname, 'public'), { index: 'index.html', redirect: true }));
  router.use('/nerdiq', (req, res) => res.status(404).type('text').send('Not found'));
  return router;
};
module.exports.resolveOwner = resolveOwner;
module.exports.DEV_OWNER_EMAIL = DEV_OWNER.email;
