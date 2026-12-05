// Sponsored cards for the free Basic plan (2026-12-05, contract docs/ads-api.md). Basic is ₹0 per flat and is funded
// by first-party "Sponsored" cards from local businesses; Standard and Premium are ad-free. Node and web/PWA only.
//
// Privacy (DPDP): no ad network, no third-party request, no tracking pixel, no profiling. A card is chosen by
// placement and round-robin only, never by who is looking. Counting is aggregate: impressions and clicks per ad per
// day (table ad_stats has no user column). Images are self-hosted (/img/... library or an upload checked by magic
// bytes). External links open with rel="noopener noreferrer" and are shown as text, so the sponsor learns nothing.
//
// Who does what: the NerdiQ owner creates, edits and pauses ads from the console (platform/console.js calls
// app.locals.ads); the committee head or sysadmin sees them and can hide any ad with a reason; residents on a
// Basic society see at most one card per page. Every change is written to the society audit (entity 'ad').
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PLACEMENTS = ['home', 'notices', 'requests', 'shop'];
const PLANS = ['basic', 'standard', 'premium'];
const LEGACY = { founding: 'premium', trial: 'standard' }; // plans the platform used before 2026-12-05
const MAX_IMAGE = 2 * 1024 * 1024;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const LIB = /^\/img\/[a-z0-9-]+\/[a-z0-9][a-z0-9_-]*\.(jpe?g|png|webp)$/i;
const PUBLIC_DIR = path.join(__dirname, 'public');

// 'basic' | 'standard' | 'premium'. Anything unknown (and no platform at all) is premium: no ads.
const normPlan = p => (PLANS.includes(p) ? p : LEGACY[p] || 'premium');
const validDate = s => YMD.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
// Real file signature, not the declared type.
const imageExt = b => {
  if (!Buffer.isBuffer(b) || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return '.png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  return null;
};

// Three fictional sponsors for the console's "Add sample ads" button. Images are already in the repo (public/img/shop).
const SAMPLES = [
  { sponsor: 'Green Basket Organics', headline: 'Fresh fruit at your gate by 8 am', body: 'Seasonal fruit and vegetables from farms near the city. Order by 9 pm, delivered next morning. Sample sponsor.', image: '/img/shop/bananas.jpg', placement: 'home' },
  { sponsor: 'Chai Corner Bakery', headline: 'Warm bread every evening', body: 'Pav, brown bread and biscuits baked in the lane behind the society. Open 4 pm to 9 pm. Sample sponsor.', image: '/img/shop/bread.jpg', placement: 'notices' },
  { sponsor: 'Sparkle Home Care', headline: 'Deep cleaning, one flat at a time', body: 'Kitchen and bathroom deep cleaning with eco detergents. Book a weekday slot. Sample sponsor.', image: '/img/shop/detergent.jpg', placement: 'requests' },
];

module.exports = function mountAds(app, c) {
  const { db, q, one, run, log, auth, admin, governance, str, uploadDir, basePath = '' } = c;
  const planOf = () => normPlan(typeof c.plan === 'function' ? c.plan() : c.plan);
  const clock = c.clock || (() => new Date());
  const today = () => require('./modules').istNow(clock()).date;
  db.exec(`
  CREATE TABLE IF NOT EXISTS ads(
    id INTEGER PRIMARY KEY, sponsor TEXT NOT NULL, headline TEXT NOT NULL, body TEXT NOT NULL,
    image TEXT, link TEXT, placement TEXT NOT NULL CHECK (placement IN ('home','notices','requests','shop')),
    starts_on TEXT, ends_on TEXT, active INTEGER NOT NULL DEFAULT 1,
    hidden_at TEXT, hidden_by INTEGER REFERENCES users(id), hidden_reason TEXT, sample INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  -- Aggregate counts only: no user id, no IP, no device. One row per ad per day (IST).
  CREATE TABLE IF NOT EXISTS ad_stats(
    ad_id INTEGER NOT NULL REFERENCES ads(id), day TEXT NOT NULL,
    impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(ad_id, day));`);

  const OWNER = 'NerdiQ owner';
  const ownerLog = (id, action, who, detail) => log(null, 'ad', id, action, `${OWNER} (${who || 'console'})${detail ? ': ' + detail : ''}`);
  const uploaded = image => (image && image.startsWith('upload:') ? image.slice(7) : null);
  const dropFile = image => { const f = uploaded(image); if (f) try { fs.unlinkSync(path.join(uploadDir, path.basename(f))); } catch { /* already gone */ } };
  const imageUrl = a => (!a.image ? null : uploaded(a.image) ? `${basePath}/api/ads/${a.id}/image` : a.image);

  // Validates an owner's create or edit. image: library path, '' (none) or undefined (keep, edits only).
  const parse = (b, existing) => {
    const sponsor = typeof b.sponsor === 'string' ? b.sponsor.trim() : '', headline = typeof b.headline === 'string' ? b.headline.trim() : '';
    const body = typeof b.body === 'string' ? b.body.trim() : '', placement = str(b.placement, 20);
    const startsOn = str(b.starts_on, 10) || null, endsOn = str(b.ends_on, 10) || null, link = str(b.link, 300);
    if (!sponsor || sponsor.length > 80) return ['Sponsor: the business name, up to 80 characters'];
    if (!headline || headline.length > 60) return ['Headline: up to 60 characters'];
    if (!body || body.length > 140) return ['Text: up to 140 characters'];
    if (!PLACEMENTS.includes(placement)) return ['Placement must be one of ' + PLACEMENTS.join(', ')];
    if ((startsOn && !validDate(startsOn)) || (endsOn && !validDate(endsOn))) return ['Dates must be YYYY-MM-DD'];
    if (startsOn && endsOn && endsOn < startsOn) return ['The end date is before the start date'];
    let image = existing ? existing.image : null;
    if (b.image !== undefined && b.image !== null) {
      const v = String(b.image).trim();
      if (!v) image = null;
      else if (LIB.test(v) && fs.existsSync(path.join(PUBLIC_DIR, ...v.split('/').filter(Boolean)))) image = v;
      else return ['Image: pick one from the library (/img/...) or upload a JPEG, PNG or WebP'];
    }
    let lk = null;
    if (link) {
      const m = /^business:(\d{1,9})$/.exec(link);
      if (m) {
        if (!one("SELECT id FROM business_listings WHERE id=? AND status='approved'", Number(m[1]))) return ['Link: that business listing is not live in this society'];
        lk = 'business:' + Number(m[1]);
      } else {
        let u = null; try { u = new URL(link); } catch { /* not a URL */ }
        if (!u || u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return ['Link: a business listing (business:<id>) or an https:// address'];
        lk = u.href;
      }
    }
    const active = b.active === undefined ? (existing ? existing.active : 1) : b.active === false || b.active === 0 ? 0 : 1;
    return [null, { sponsor, headline, body, placement, starts_on: startsOn, ends_on: endsOn, image, link: lk, active }];
  };

  const linkOf = a => {
    if (!a.link) return null;
    const m = /^business:(\d+)$/.exec(a.link);
    if (m) {
      const b = one("SELECT id, name FROM business_listings WHERE id=? AND status='approved'", Number(m[1]));
      return b ? { kind: 'business', id: b.id, label: b.name } : null; // listing taken down: the card stays, without the link
    }
    let host = ''; try { host = new URL(a.link).hostname; } catch { return null; }
    return { kind: 'url', url: a.link, host };
  };
  // What a resident sees: no dates, no status, no counts.
  const publicAd = a => ({ id: a.id, sponsor: a.sponsor, headline: a.headline, body: a.body, image_url: imageUrl(a), link: linkOf(a), placement: a.placement });
  const totals = id => one('SELECT COALESCE(SUM(impressions),0) AS impressions, COALESCE(SUM(clicks),0) AS clicks FROM ad_stats WHERE ad_id=?', id);
  const state = a => (a.hidden_at ? 'hidden' : !a.active ? 'paused' : a.ends_on && a.ends_on < today() ? 'ended' : a.starts_on && a.starts_on > today() ? 'scheduled' : 'running');
  const fullAd = a => ({ ...publicAd(a), image: a.image && !uploaded(a.image) ? a.image : null, uploaded_image: !!uploaded(a.image), raw_link: a.link,
    starts_on: a.starts_on, ends_on: a.ends_on, active: !!a.active, state: state(a), sample: !!a.sample,
    hidden: !!a.hidden_at, hidden_at: a.hidden_at, hidden_reason: a.hidden_reason, created_at: a.created_at, updated_at: a.updated_at, totals: totals(a.id) });
  const get = id => one('SELECT * FROM ads WHERE id=?', Number(id));

  const bump = (id, col) => run(`INSERT INTO ad_stats(ad_id, day, ${col}) VALUES(?,?,1) ON CONFLICT(ad_id, day) DO UPDATE SET ${col}=${col}+1`, id, today());
  const eligible = placement => q(`SELECT * FROM ads WHERE placement=? AND active=1 AND hidden_at IS NULL
    AND (starts_on IS NULL OR starts_on<=?) AND (ends_on IS NULL OR ends_on>=?) ORDER BY id`, placement, today(), today());
  const turn = new Map(); // placement -> next index (round-robin per page load; not per person)
  const servable = a => !!a && a.active && !a.hidden_at && (!a.starts_on || a.starts_on <= today()) && (!a.ends_on || a.ends_on >= today());

  // ---------- owner API (called by the NerdiQ console; never reachable from the society's own routes)
  const api = {
    plan: planOf,
    list: () => q('SELECT * FROM ads ORDER BY id DESC').map(fullAd),
    report: (days = 30) => {
      const from = new Date(Date.parse(today() + 'T00:00:00Z') - (days - 1) * 864e5).toISOString().slice(0, 10);
      return q('SELECT s.ad_id, a.sponsor, a.headline, s.day, s.impressions, s.clicks FROM ad_stats s JOIN ads a ON a.id=s.ad_id WHERE s.day>=? ORDER BY s.day DESC, s.ad_id', from);
    },
    create: (b, who) => {
      if (planOf() !== 'basic') return { status: 409, error: 'Ads run only on the Basic (free) plan' };
      const [err, f] = parse(b || {});
      if (err) return { status: 400, error: err };
      const id = Number(run('INSERT INTO ads(sponsor,headline,body,image,link,placement,starts_on,ends_on,active,sample) VALUES(?,?,?,?,?,?,?,?,?,?)',
        f.sponsor, f.headline, f.body, f.image, f.link, f.placement, f.starts_on, f.ends_on, f.active, b && b.sample ? 1 : 0).lastInsertRowid);
      ownerLog(id, 'created', who, `${f.sponsor} on ${f.placement}`);
      return { status: 201, ad: fullAd(get(id)) };
    },
    update: (id, b, who) => {
      const a = get(id);
      if (!a) return { status: 404, error: 'Ad not found' };
      const [err, f] = parse(b || {}, a);
      if (err) return { status: 400, error: err };
      if (a.image !== f.image) dropFile(a.image);
      run("UPDATE ads SET sponsor=?, headline=?, body=?, image=?, link=?, placement=?, starts_on=?, ends_on=?, active=?, updated_at=datetime('now') WHERE id=?",
        f.sponsor, f.headline, f.body, f.image, f.link, f.placement, f.starts_on, f.ends_on, f.active, a.id);
      ownerLog(a.id, 'edited', who, `${f.sponsor} on ${f.placement}`);
      return { status: 200, ad: fullAd(get(a.id)) };
    },
    setActive: (id, active, who) => {
      const a = get(id);
      if (!a) return { status: 404, error: 'Ad not found' };
      if (!!a.active === !!active) return { status: 409, error: active ? 'Already running' : 'Already paused' };
      run("UPDATE ads SET active=?, updated_at=datetime('now') WHERE id=?", active ? 1 : 0, a.id);
      ownerLog(a.id, active ? 'resumed' : 'paused', who, a.sponsor);
      return { status: 200, ad: fullAd(get(a.id)) };
    },
    // buffer: the uploaded bytes (the console caps the upload at 2 MB too).
    setImage: (id, buffer, who) => {
      const a = get(id);
      if (!a) return { status: 404, error: 'Ad not found' };
      if (!Buffer.isBuffer(buffer) || !buffer.length) return { status: 400, error: 'Choose an image to upload' };
      if (buffer.length > MAX_IMAGE) return { status: 400, error: 'Images up to 2 MB' };
      const ext = imageExt(buffer);
      if (!ext) return { status: 400, error: 'File is not a valid JPEG, PNG or WebP image' };
      fs.mkdirSync(uploadDir, { recursive: true });
      const name = 'ad-' + crypto.randomUUID() + ext;
      fs.writeFileSync(path.join(uploadDir, name), buffer);
      dropFile(a.image);
      run("UPDATE ads SET image=?, updated_at=datetime('now') WHERE id=?", 'upload:' + name, a.id);
      ownerLog(a.id, 'image_uploaded', who, `${a.sponsor} (${Math.round(buffer.length / 1024)} KB)`);
      return { status: 200, ad: fullAd(get(a.id)) };
    },
    imageFile: id => { const a = get(id), f = a && uploaded(a.image); return f ? path.join(uploadDir, path.basename(f)) : null; },
    addSamples: who => {
      if (planOf() !== 'basic') return { status: 409, error: 'Ads run only on the Basic (free) plan' };
      if (one('SELECT 1 AS x FROM ads WHERE sample=1 LIMIT 1')) return { status: 409, error: 'Sample ads are already there' };
      const ids = SAMPLES.map(s => api.create({ ...s, sample: true }, who).ad.id);
      return { status: 201, ads: ids.map(id => fullAd(get(id))) };
    },
  };
  app.locals.ads = api;

  // ---------- residents: one card for a placement (Basic only), and the aggregate click count
  const residentOnly = (req, res, next) => (req.user.role === 'resident' ? next() : res.status(403).json({ error: 'Residents only' }));
  app.get('/api/ads', auth, residentOnly, (req, res) => {
    const plan = planOf(), placement = str(req.query.placement, 20);
    if (!PLACEMENTS.includes(placement)) return res.status(400).json({ error: 'Placement must be one of ' + PLACEMENTS.join(', ') });
    if (plan !== 'basic') return res.json({ plan, ads: false, ad: null });
    const list = eligible(placement);
    if (!list.length) return res.json({ plan, ads: true, ad: null });
    const i = (turn.get(placement) || 0) % list.length;
    turn.set(placement, i + 1);
    bump(list[i].id, 'impressions');
    res.json({ plan, ads: true, ad: publicAd(list[i]) });
  });
  app.post('/api/ads/:id/click', auth, residentOnly, (req, res) => {
    const a = get(req.params.id);
    if (planOf() !== 'basic' || !servable(a)) return res.status(404).json({ error: 'Ad not found' });
    bump(a.id, 'clicks');
    res.json({ ok: true });
  });
  // Uploaded ad images: residents of a Basic society while the ad runs; the committee always (to review it).
  app.get('/api/ads/:id/image', auth, (req, res) => {
    const a = get(req.params.id), file = api.imageFile(req.params.id);
    const ok = req.user.role === 'admin' || (req.user.role === 'resident' && planOf() === 'basic' && servable(a));
    if (!ok) return res.status(req.user.role === 'resident' ? 404 : 403).json({ error: req.user.role === 'resident' ? 'Ad not found' : 'Not allowed for this account' });
    if (!file) return res.status(404).json({ error: 'No image' });
    res.set('Cache-Control', 'private, max-age=3600').sendFile(file, err => { if (err && !res.headersSent) res.status(404).end(); });
  });

  // ---------- committee head or sysadmin: see the society's ads and hide any of them (with a reason)
  app.get('/api/admin/ads', auth, admin, governance, (req, res) => {
    const plan = planOf();
    res.json({ plan, ads: plan === 'basic', list: q('SELECT * FROM ads ORDER BY id DESC').map(fullAd) });
  });
  app.post('/api/admin/ads/:id/hide', auth, admin, governance, (req, res) => {
    const a = get(req.params.id), reason = str((req.body || {}).reason, 300);
    if (!a) return res.status(404).json({ error: 'Ad not found' });
    if (!reason) return res.status(400).json({ error: 'Give a reason for hiding this ad' });
    if (a.hidden_at) return res.status(409).json({ error: 'This ad is already hidden' });
    run("UPDATE ads SET hidden_at=datetime('now'), hidden_by=?, hidden_reason=? WHERE id=?", req.user.id, reason, a.id);
    log(req.user.id, 'ad', a.id, 'hidden', `${a.sponsor}: ${reason}`);
    res.json({ ok: true });
  });
  app.post('/api/admin/ads/:id/unhide', auth, admin, governance, (req, res) => {
    const a = get(req.params.id);
    if (!a) return res.status(404).json({ error: 'Ad not found' });
    if (!a.hidden_at) return res.status(409).json({ error: 'This ad is not hidden' });
    run('UPDATE ads SET hidden_at=NULL, hidden_by=NULL, hidden_reason=NULL WHERE id=?', a.id);
    log(req.user.id, 'ad', a.id, 'unhidden', a.sponsor);
    res.json({ ok: true });
  });
  return api;
};
module.exports.PLACEMENTS = PLACEMENTS;
module.exports.PLANS = PLANS;
module.exports.normPlan = normPlan;
module.exports.imageExt = imageExt;
module.exports.MAX_IMAGE = MAX_IMAGE;
module.exports.SAMPLES = SAMPLES;
