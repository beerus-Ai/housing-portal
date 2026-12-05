// Mobile app (installable PWA). Same API and data as the web app, laid out for a 390px phone with a bottom tab bar.
(() => {
  const { $, esc, ic, toast, api, guard, CATS, catLabel, catIcon, TYPE, stamp, day, ageLabel, isOpen, overdue, initials, firstName,
    statusTag, stepper, stars, noticeIcon, photoSlot, residentSummary, adminSummary, ring, rid, SOCIETY, leaseInfo } = HP;
  const EMERGENCY_TYPES = HP.EMERGENCY_TYPES || [];

  if ('serviceWorker' in navigator) navigator.serviceWorker.register(HP.base + '/m/sw.js').catch(() => {});
  const app = $('#app');
  const S = { me: null, leaseId: null, tab: 'home', sub: null, selId: null, cat: 'plumbing', rtype: 'family', regType: 'owner', mode: 'login', sheet: null, note: '', pf: null, emgActive: 0, idx: { reqs: [], notices: [] } };
  const isAdmin = () => S.me.role === 'admin';
  const isGuard = () => S.me.role === 'guard';
  const isStaff = () => S.me.role === 'staff';
  // tuck shop owner and laundry service: a card counter (docs/card-wallet-api.md)
  const isProv = () => ['shop', 'laundry'].includes(S.me.role);
  // Roles this app does not lay out (IT) get a short note and a link to the web app.
  const webOnly = () => S.me.role === 'it';
  const { RAPI, costTag, updatesList, positionLabel, PROGRESS, TICKET_KINDS, ticketTag } = HP;
  S.mj = { form: null, ticket: null };
  // permission / feature gates from GET /api/me; anything missing counts as allowed
  const can = k => isAdmin() || !Array.isArray(S.me.permissions) || S.me.permissions.includes(k);
  const feat = k => !S.me.features || S.me.features[k] !== false;
  S.set = { access: null, matrix: null, features: null, users: [], q: '', open: null, confirm: null, reset: false, guards: [], gconfirm: null };
  S.gp = { view: null, confirm: null, list: [] }; S.gRes = null;
  S.ct = { holder: null, serial: '', cart: {}, pay: 'cash', items: [], err: '', done: null, busy: false }; S.pc = { holder: null, serial: '', list: [], err: '' }; S.mc = { confirm: false };
  S.veh = { type: 'car', q: '', list: [], confirm: null }; S.pk = { data: null, vehicles: [], flats: [], sel: null, confirm: null }; S.wk = { list: [], edit: null, confirm: null };
  const TABBY = ['approvals', 'requests', 'emergency', 'notices'];
  const TABS = {
    resident: () => [['home', 'Home', 'house'], ['requests', 'Requests', 'list-checks'], ['emergency', 'Emergency', 'siren'], ['alerts', 'Alerts', 'bell'], ['menu', 'Menu', 'squares-four']],
    guard: () => [['gate', 'Gate', 'shield-check'], ['parcels', 'Parcels', 'package'], ['gatelog', 'Log', 'clock-counter-clockwise'], ['help', 'Help', 'question'], ['profile', 'Profile', 'user-circle']],
    counter: () => [['counter', 'Counter', 'contactless-payment'], ['help', 'Help', 'question'], ['profile', 'Profile', 'user-circle']],
    staff: () => [['jobs', 'My jobs', 'toolbox'], ['shift', 'Shift', 'clock-user'], ['help', 'Help', 'question'], ['support', 'Support', 'lifebuoy'], ['profile', 'Profile', 'user-circle']],
    admin: () => [['home', 'Dashboard', 'chart-bar'], ['requests', 'Requests', 'list-checks'], ['emergency', 'Emergency', 'siren'], ['approvals', 'Approvals', 'user-check'], ['menu', 'Menu', 'squares-four']],
  };
  // which bottom tab is highlighted: every sub-screen belongs to a parent tab; anything that is not a tab belongs to Menu
  const activeTab = tabs => {
    if (S.sub === 'alerts') return isAdmin() ? 'menu' : null;
    if (S.sub) return 'menu';
    const t = S.tab === 'raise' ? 'requests' : S.tab;
    return tabs.some(x => x[0] === t) ? t : 'menu';
  };
  // consistent sub-screen header: back arrow + large title
  const head = (title, to, act = 'tab') => `<div class="sub-head"><button class="back-ic" data-act="${act}" data-tab="${esc(to)}" aria-label="Back">${ic('arrow-left')}</button><h1 class="am-h1">${esc(title)}</h1></div>`;
  const go = (tab, selId = null, sub = null) => { stopScan(); S.gp.confirm = null; S.mc.confirm = false; S.ct.holder = S.ct.done = null; S.ct.err = S.pc.err = ''; S.pc.holder = null; S.mj.form = null; S.mj.ticket = null; S.veh.confirm = S.pk.confirm = S.pk.sel = S.wk.confirm = S.wk.edit = null; S.tab = tab; S.selId = selId; S.sub = sub; render(); window.scrollTo(0, 0); };
  const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const dateShort = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const back = (label, to) => `<button class="back" data-act="tab" data-tab="${to}">${ic('caret-left')}${esc(label)}</button>`;
  const vendorOpts = (vs, cur) => `<option value="">Assign a vendor…</option>${vs.map(v => `<option value="${v.id}" ${cur === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}`;
  const noticeCard = n => `<div class="member" style="grid-template-columns:48px minmax(0,1fr);border-radius:20px"><span class="tile lg" style="width:48px;height:48px;border-radius:16px;font-size:26px">${ic(noticeIcon(n))}</span>
    <span class="col" style="gap:2px;min-width:0"><span class="muted xs">${esc(day(n.created_at))} · ${esc(n.author)}</span><span class="list-title" style="font-size:16px">${esc(n.title)}</span><span class="sm" style="white-space:pre-line">${esc(n.body)}</span>${HP.carousel(HP.photoList(n), { label: 'Photos for the notice ' + n.title, alt: n.title, cls: 'cz-notice' })}</span></div>`;
  const reqCard = r => `<button class="list-row m-card" style="grid-template-columns:40px minmax(0,1fr) auto;align-items:center" data-act="open" data-id="${r.id}"><span class="tile">${ic(catIcon(r.category))}</span>
    <span class="col" style="gap:2px"><span class="list-title" style="font-size:15px">${esc(r.title)}</span><span class="muted xs">${rid(r)} · ${esc(r.flat)} · ${esc(day(r.created_at))}</span><span style="align-self:flex-start">${statusTag(r)}</span></span>
    ${isAdmin() && isOpen(r) ? `<span class="${overdue(r) ? 'late' : ''} sm">${ageLabel(r.created_at)}</span>` : ''}</button>`;

  const searchBox = () => `<div class="m-search am-search"><span class="m-search-ic">${ic('magnifying-glass')}</span><input class="input" id="hs" type="search" placeholder="Search requests and notices" autocomplete="off" aria-label="Search requests and notices"></div><div id="hres" class="col" style="gap:8px"></div>`;
  const searchResults = q => {
    q = q.trim().toLowerCase(); if (!q) return '';
    const rs = S.idx.reqs.filter(r => (r.title || '').toLowerCase().includes(q)).slice(0, 5), ns = S.idx.notices.filter(n => (n.title || '').toLowerCase().includes(q)).slice(0, 5);
    return rs.map(r => `<button class="list-row m-card m-hit" data-act="open" data-id="${r.id}"><span class="tile">${ic(catIcon(r.category))}</span><span class="col" style="gap:0"><span class="list-title" style="font-size:16px">${esc(r.title)}</span><span class="muted xs">Request ${rid(r)}</span></span></button>`).join('')
      + ns.map(n => `<button class="list-row m-card m-hit" data-act="quick" data-k="notices-sub"><span class="tile">${ic(noticeIcon(n))}</span><span class="col" style="gap:0"><span class="list-title" style="font-size:16px">${esc(n.title)}</span><span class="muted xs">Notice</span></span></button>`).join('')
      || '<p class="muted sm">No matches.</p>';
  };
  // ---------- airbnb-style building blocks
  const amHead = (title, sub, adm) => `<div class="am-head">${HP.logo(44, 'am-logo')}<div class="col grow" style="gap:0;min-width:0"><span class="am-soc">${esc(SOCIETY.name)}</span><span class="muted xs">${esc(sub)}</span></div>
    <button class="btn btn-ghost btn-icon" data-act="tab" data-tab="profile" aria-label="Profile" style="font-size:24px">${ic('user-circle')}</button><button class="btn btn-ghost btn-icon" data-act="tab" data-tab="alerts" aria-label="Alerts" style="font-size:24px">${ic('bell')}</button></div><h1 class="am-h1">${esc(title)}</h1>`;
  const amChips = list => `<div class="am-chips" role="list">${list.filter(c => c[3]).map(([i, l, k, , n]) => `<button class="am-chip ${k === 'menu' ? 'more' : ''}" role="listitem" data-act="${['approvals', 'requests', 'emergency', 'notices'].includes(k) && isAdmin() ? 'tab' : 'quick'}" data-tab="${k}" data-k="${k}"><span class="am-chip-ic">${ic(i)}${n ? `<span class="badge-pink">${n}</span>` : ''}</span><span>${esc(l)}</span></button>`).join('')}</div>`;
  const amSection = (t, cards) => `<section class="am-sec"><h2 class="am-h2">${esc(t)}</h2><div class="am-row">${cards}</div></section>`;
  // card variants (one palette): dk = dark teal, wh = white, sf = soft teal tint
  const amCard = (icon, title, sub, act, k, v) => `<button class="am-card ${v || 'wh'}" data-act="${act}" data-k="${esc(k)}"><span class="am-art">${ic(icon)}</span><span class="am-t">${esc(title)}</span><span class="am-s">${esc(sub)}</span></button>`;
  const amBig = (i, n, l, tab, v) => `<button class="am-card am-big ${v}" data-act="${tab.endsWith('-sub') ? 'quick' : 'tab'}" data-tab="${tab}" data-k="${tab}"><span class="am-art">${ic(i)}</span><span class="am-num">${esc(n)}</span><span class="am-t">${esc(l)}</span></button>`;
  const glanceCard = (i, n, l, sub, k, bar) => `<button class="gl-card" data-act="${['requests', 'notices'].includes(k) ? 'tab' : 'quick'}" data-tab="${k}" data-k="${k}"><span class="gl-ic">${ic(i)}</span><span class="gl-num">${esc(n)}</span><span class="gl-l">${esc(l)}</span>${bar == null ? '' : `<span class="gl-bar"><span style="width:${Math.max(0, Math.min(100, bar))}%"></span></span>`}<span class="gl-s">${esc(sub)}</span></button>`;
  const glanceSection = ov => {
    if (!ov || typeof ov !== 'object') return '';
    const n = v => Number(v) || 0, r = ov.residents || {}, q = ov.requests || {}, g = ov.gate || {}, e = ov.estate || {}, l = ov.leases || {}, nt = ov.notices || {};
    const gate = feat('gate'), park = feat('parking'), pt = n(e.parking_total), pa = n(e.parking_assigned);
    const cards = [glanceCard('users-three', n(r.approved), 'Residents', `${n(r.owners)} owners · ${n(r.tenants)} tenants · ${n(r.family)} family`, 'set-users'),
      glanceCard('buildings', n(r.flats), 'Flats occupied', 'With an approved resident', 'set-users'),
      glanceCard('clipboard-text', n(q.open), 'Open requests', `${n(q.unassigned)} unassigned · ${n(q.in_progress)} in progress`, 'requests'),
      gate ? glanceCard('shield-check', n(g.admitted_today), 'Gate today', `${n(g.denied_today)} denied`, 'gate') : '',
      gate ? glanceCard('qr-code', n(g.active_passes), 'Active passes', 'Visitor passes', 'gate') : '',
      gate ? glanceCard('shield-star', n(g.guards), 'Guards', 'Security accounts', 'set-guards') : '',
      park ? glanceCard('car', n(e.vehicles), 'Vehicles', 'Registered', 'parking') : '',
      park ? glanceCard('garage', `${pa}/${pt}`, 'Parking', `${Math.max(0, pt - pa)} free`, 'parking', pt ? pa * 100 / pt : 0) : '',
      glanceCard('hard-hat', n(e.workers_active), 'Workers', `${n(e.workers_inactive)} inactive`, 'workers'),
      glanceCard('storefront', n(e.vendors), 'Vendors', 'Contractors', 'vendors-sub'),
      glanceCard('file-text', n(l.ending_60d), 'Leases ending in 60 days', `${n(l.tenants_without_lease)} tenants without a lease`, 'leases-sub'),
      glanceCard('megaphone', n(nt.last_30d), 'Notices, 30 days', 'Posted', 'notices')].join('');
    return `<section class="am-sec"><h2 class="am-h2">Estate at a glance</h2><div class="gl-grid">${cards}</div></section>`;
  };
  // photo card: /img/categories/<key>.svg (or the request's own photo) with a dark label bar; solid dark-teal + icon when the image fails
  const catPhoto = () => ''; // category cards are icon cards now (no images)
  const photoCard = (src, icon, title, sub, attrs, extra) => `<button class="am-card am-photo" ${attrs}>${src ? `<img class="am-pimg" data-fb="1" src="${esc(src)}" alt="" loading="lazy">` : ''}<span class="am-pic">${ic(icon)}</span><span class="am-over"><span class="am-t">${esc(title)}</span><span class="am-s">${esc(sub)}</span>${extra || ''}</span></button>`;
  const amReq = r => photoCard(HP.photoList(r, API.requests.photoUrl(r.id))[0] || catPhoto(r.category), catIcon(r.category), r.title, `${rid(r)} · ${day(r.created_at)}`, `data-act="open" data-id="${r.id}"`, `<span class="am-tag">${statusTag(r)}</span>`);
  const catCard = (k, l, i) => `<button class="am-card am-cat wh" data-act="catgo" data-c="${esc(k)}"><span class="am-art">${ic(i)}</span><span class="am-t">${esc(l)}</span><span class="am-s">See requests</span></button>`;
  const catSection = () => amSection('By category', CATS.map(([k, l, i]) => catCard(k, l, i)).join(''));
  function wirePhotos() {
    document.querySelectorAll('img[data-fb]').forEach(img => {
      if (img.dataset.w) return; img.dataset.w = '1';
      const bad = () => { const c = img.closest('.am-photo'); if (c) c.classList.add('nophoto'); img.remove(); };
      img.addEventListener('error', bad, { once: true });
      if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) bad();
    });
  }
  const emgType = k => EMERGENCY_TYPES.find(t => t[0] === k) || [k, 'warning', k];
  const emgTag = e => e.status === 'active' ? '<span class="tag tag-accent-2">Active</span>' : '<span class="tag tag-neutral">Resolved</span>';
  const emgRow = (e, admin) => { const t = emgType(e.type); return `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="tile lg" style="width:48px;height:48px;border-radius:16px;font-size:26px">${ic(t[1])}</span>
    <span class="col grow" style="gap:2px"><span class="list-title" style="font-size:16px">${esc(t[2])}</span><span class="muted xs">${admin ? esc(e.flat) + ' · ' + esc(e.user_name || '') + ' · ' : ''}${esc(stamp(e.created_at))}</span>${e.note ? `<span class="sm">${esc(e.note)}</span>` : ''}</span>${emgTag(e)}</div>
    ${admin && e.status === 'active' ? `<button class="btn btn-primary btn-lg" data-act="emgresolve" data-id="${e.id}">${ic('check-circle')}Mark resolved</button>` : ''}</div>`; };

  // renders are queued so a slow earlier screen can never overwrite a newer one
  let rq = Promise.resolve(), rn = 0;
  function render() { const t = ++rn; rq = rq.then(() => (t === rn ? doRender() : undefined)).catch(() => {}); return rq; }
  async function doRender() {
    if (!S.me) return authView();
    stopScan();
    if (webOnly()) {
      app.innerHTML = `<div class="phone"><main class="screen" id="screen">${HP.maintBanner(S.settings)}<h1 class="am-h1">Hello, ${esc(firstName(S.me.name))}</h1>
        <div class="m-card"><h3>Use the web app</h3><p style="margin:0">The ${esc(positionLabel(S.me))} screens (support queue, system health, backups) are on the web app. It works on a phone too.</p>
        <a class="btn btn-primary btn-lg" href="${HP.base}/?web">${ic('browser')}Open the web app</a></div><button class="btn btn-secondary btn-lg" data-act="logout">${ic('sign-out')}Sign out</button></main></div>`;
      return;
    }
    if (isGuard() && !['gate', 'parcels', 'gatelog', 'profile', 'help', 'support', 'mycard'].includes(S.tab)) { S.tab = 'gate'; S.sub = null; }
    if (isStaff() && !['jobs', 'shift', 'help', 'support', 'profile', 'mycard'].includes(S.tab)) { S.tab = 'jobs'; S.sub = null; S.selId = null; }
    if (isProv() && !['counter', 'help', 'support', 'profile', 'mycard'].includes(S.tab)) { S.tab = 'counter'; S.sub = null; S.selId = null; }
    const tabs = TABS[isGuard() ? 'guard' : isStaff() ? 'staff' : isProv() ? 'counter' : isAdmin() ? 'admin' : 'resident']().filter(t => t[0] !== 'emergency' || isAdmin() || (feat('emergency') && can('emergency.raise')));
    let pending = 0;
    if (isAdmin()) {
      pending = (await API.admin.users('pending').catch(() => [])).length;
      S.emgActive = (await API.emergencies.list().catch(() => [])).filter(e => e.status === 'active').length;
    }
    const cur = activeTab(tabs);
    const bar = tabs.map(([k, l, i]) => `<button class="tab ${cur === k ? 'on' : ''}" data-act="tab" data-tab="${k}" ${cur === k ? 'aria-current="page"' : ''}>${ic(i)}${esc(l)}${k === 'approvals' && pending ? `<span class="badge-pink">${pending}</span>` : ''}${k === 'emergency' && S.emgActive ? `<span class="badge-red">${S.emgActive}</span>` : ''}</button>`).join('');
    const fab = !isAdmin() && !isGuard() && !isStaff() && !isProv() && !S.sub && !S.selId && ['home', 'requests', 'emergency', 'alerts', 'menu'].includes(S.tab) ? `<button class="fab" data-act="quick" data-k="raise" aria-label="New request">${ic('plus')}</button>` : '';
    app.innerHTML = `<div class="phone">${HP.liveBadge()}<main class="screen" id="screen"></main>${fab}<nav class="tabbar ${tabs.length > 4 ? 'five' : tabs.length < 4 ? 'three' : ''}" aria-label="Main">${bar}</nav></div>`;
    try { await (S.sub ? SUB[S.sub] : SCREENS[S.tab])(); } catch (e) { $('#screen').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    if (window.HPAds) await HPAds.mobile(S); // sponsored card on the free Basic plan, residents only (public/ads.js)
  }
  const screen = h => { $('#screen').innerHTML = HP.maintBanner(S.settings) + h; wirePhotos(); };

  // ---------- signed out
  // Sign-in/registration building blocks: icon inside the input, show/hide password toggle.
  const authField = (id, label, icon, input) => `<div class="field af"><label for="${id}">${label}</label><div class="af-wrap"><span class="af-ic">${ic(icon)}</span>${input}</div></div>`;
  const pwField = (login) => `<div class="field af"><label for="pw">Password${login ? '' : ' (8+ characters)'}</label><div class="af-wrap"><span class="af-ic">${ic('lock-key')}</span><input class="input" id="pw" name="password" type="password" required minlength="${login ? 1 : 8}" autocomplete="${login ? 'current-password' : 'new-password'}"><button type="button" class="af-eye" data-act="pwtoggle" aria-label="Show password" aria-pressed="false">${ic('eye')}</button></div></div>`;
  // Flat on registration: owners type it; tenants and family pick a flat that already has an approved owner.
  let regFlats = null;
  const flatField = () => {
    const pick = S.regType !== 'owner' && regFlats && regFlats.length;
    return authField('f', 'Flat', 'house', pick ? `<select class="input" id="f" name="flat" required><option value="">Choose</option>${regFlats.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select>`
      : '<input class="input" id="f" name="flat" required maxlength="20" placeholder="B-304">');
  };
  const syncFlat = () => { const b = $('#fbox'); if (b) b.innerHTML = flatField(); };
  const loadRegFlats = () => { if (regFlats) return; API.auth.registerFlats().then(r => { regFlats = (r && r.flats) || []; if (S.regType !== 'owner') syncFlat(); }).catch(() => {}); };
  function authView() {
    const login = S.mode === 'login';
    const tiles = [['owner', 'key', 'Owner'], ['tenant', 'house-line', 'Tenant'], ['family', 'users', 'Family']]
      .map(([k, i, l]) => `<button type="button" class="type-tile ${S.regType === k ? 'on' : ''}" style="align-items:center" data-act="regtype" data-t="${k}">${ic(i)}<b style="font-size:14px">${l}</b></button>`).join('');
    app.innerHTML = `<div class="phone auth-phone am-auth"><div class="auth-top">${HP.logo(72, 'am-auth-logo')}<h1>${esc(SOCIETY.name)}</h1></div>
      <form id="authform" class="screen auth-sheet" novalidate>
      <h2>${login ? 'Welcome back' : 'Join'}</h2>
      ${login ? '' : `<div class="type-tiles" role="group" aria-label="I am a">${tiles}</div>
        ${authField('n', 'Full name', 'user', '<input class="input" id="n" name="name" required maxlength="100" autocomplete="name">')}
        <div class="two" style="grid-template-columns:1fr 1.4fr"><div id="fbox" style="display:contents">${flatField()}</div>
        ${authField('p', 'Mobile', 'phone', '<input class="input" id="p" name="phone" maxlength="20" inputmode="tel" autocomplete="tel">')}</div>`}
      ${authField('e', 'Email', 'envelope-simple', '<input class="input" id="e" name="email" type="email" required autocomplete="username">')}
      ${pwField(login)}
      ${login ? '' : `<label class="consent sm"><input type="checkbox" name="consent" required>I consent to my details being stored (DPDP Act, 2023).</label>`}
      <p class="err" id="autherr" role="alert"></p>
      <button class="btn btn-primary btn-lg auth-go">${login ? 'Sign in' : 'Send for approval'}<span class="auth-spin" data-lottie="loader" aria-hidden="true"></span></button>
      ${login && window.HPAuth ? HPAuth.passkeyButton() : ''}
      <p class="am-switch">${login ? 'New here?' : 'Have an account?'} <button type="button" class="link-btn" data-act="mode">${login ? 'Join' : 'Sign in'}</button></p></form></div>`;
    if (!login) loadRegFlats();
  }

  // ---------- resident + committee screens
  const SCREENS = {
    async home() { return isAdmin() ? SCREENS.dashboard() : SCREENS.residentHome(); },
    // Rent over UPI (public/web-rent.js, docs/rent-api.md): the shared screen draws itself; render() draws it again.
    async rent() { await HPRent.screen(S.me, h => screen(head('Rent', 'menu') + h), render, { title: false }); },

    async residentHome() {
      const gateOn = feat('gate') && can('gate.pass'), hhOn = can('household.manage') && S.me.resident_type === 'owner', noteOn = feat('notices') && can('notice.read');
      const [reqs, notices, passes, hh] = await Promise.all([API.requests.list(), noteOn ? API.notices.list().catch(() => []) : [], gateOn ? API.gate.passes().catch(() => []) : [], hhOn ? API.household.list().catch(() => []) : []]);
      const { open } = residentSummary(reqs, S.me, notices); S.idx = { reqs, notices };
      const parkOn = feat('parking');
      const chips = [['list-checks', 'Requests', 'requests', true], ['plus-circle', 'Raise', 'raise', can('request.create')], ['siren', 'Emergency', 'emergency', feat('emergency') && can('emergency.raise')],
        ['qr-code', 'Gate pass', 'gatepass', gateOn], ['car', 'Vehicles', 'vehicles', parkOn && can('vehicle.manage')], ['megaphone', 'Notices', 'notices-sub', noteOn], ['address-book', 'Contacts', 'contacts-sub', feat('contacts') && can('contacts.read')], ['currency-inr', 'Rent', 'rent', !!(window.HPRent && HPRent.isRentRole(S.me))], ['squares-four', 'Menu', 'menu', true]];
      const sorted = [...reqs].sort((x, y) => isOpen(y) - isOpen(x) || y.id - x.id).slice(0, 8);
      const activePasses = passes.filter(p => p.status === 'active').length;
      const glance = amBig('list-checks', open.length, 'Open requests', 'requests', 'dk') + (gateOn ? amBig('qr-code', activePasses, 'Active gate passes', 'gatepass', 'dk') : '') + (noteOn ? amBig('megaphone', notices.length, 'Notices', 'notices-sub', 'dk') : '');
      const secs = [
        amSection('At a glance', glance),
        amSection('Your requests', sorted.map(amReq).join('') + (can('request.create') ? amCard('plus-circle', 'Raise a request', 'Takes a minute', 'quick', 'raise', 'dk') : '')),
        can('request.create') ? catSection() : '',
        noteOn && notices.length ? amSection('Notices', notices.slice(0, 6).map(n => (n.photos || []).length ? photoCard(n.photos[0], noticeIcon(n), n.title, `${day(n.created_at)} · ${n.photos.length} photo${n.photos.length > 1 ? 's' : ''}`, 'data-act="quick" data-k="notices-sub"') : amCard(noticeIcon(n), n.title, day(n.created_at), 'quick', 'notices-sub', 'sf')).join('')) : '',
        gateOn ? amSection('Visitors and passes', passes.slice(0, 6).map(p => amCard('qr-code', p.visitor_name, stamp(p.valid_until), 'quick', 'gatepass', 'wh')).join('') + amCard('user-plus', 'Invite a visitor', 'New gate pass', 'quick', 'gatepass', 'dk')) : '',
        hhOn ? amSection('Household', hh.slice(0, 6).map(m => amCard('user-circle', m.name, TYPE[m.resident_type] || '', 'quick', 'household', 'wh')).join('') + amCard('user-plus', 'Add someone', 'Family or tenant', 'quick', 'household', 'sf')) : ''].join('');
      screen(`${amHead(`${greet()}, ${firstName(S.me.name)}`, `${dateShort()} · ${S.me.flat}`, false)}${searchBox()}${amChips(chips)}
        <p class="am-sum"><b>${open.length}</b> open request${open.length === 1 ? '' : 's'}</p>${secs}`);
    },

    // ---------- gate: resident passes
    async gatepass() {
      const [passes, me] = await Promise.all([API.gate.passes().catch(() => []), API.gate.me().catch(() => null)]);
      S.gp.list = passes;
      const v = S.gp.view, c = S.gp.confirm;
      const now = new Date(), later = new Date(now.getTime() + 864e5);
      const inp = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
      const qrCard = v ? `<div class="m-card gp-card"><div class="gp-qr">${HP.qrSvg(v.qr || 'HSP:' + v.token, 280)}</div>
        <span class="muted xs" style="text-align:center">${esc(v.visitor_name || '')}${v.purpose ? ' · ' + esc(v.purpose) : ''}</span>
        <div class="gp-code" aria-label="Pass code">${esc(v.code)}</div>
        <span class="muted sm" style="text-align:center">Valid ${esc(stamp(v.valid_from))} to ${esc(stamp(v.valid_until))}</span>
        <span style="align-self:center">${gpTag(v.status || 'active')}</span>
        <button class="btn btn-primary btn-lg" data-act="gpshare">${ic('share-network')}Share</button>
        ${(v.status || 'active') === 'active' ? (c === 'cancel' ? `<div class="callout col" style="gap:8px"><b class="sm">Cancel this pass? The visitor will be turned away.</b><div class="two"><button class="btn btn-primary" data-act="gpcancelyes">Yes, cancel</button><button class="btn btn-secondary" data-act="gpno">Keep it</button></div></div>`
          : `<button class="btn btn-secondary btn-lg" data-act="gpcancelask">${ic('x-circle')}Cancel pass</button>`) : ''}
        <button class="link-btn" style="text-align:center;min-height:44px" data-act="gpclose">Close</button></div>` : '';
      const meCard = me ? `<div class="m-card gp-card"><h3>My gate QR</h3><div class="gp-qr">${HP.qrSvg(me.qr || 'HSP:' + me.token, 240)}</div>
        <p class="muted sm" style="margin:0;text-align:center">Show this at the gate to walk in. The same code is what is written on an NFC tag, so a tag can be tapped instead.</p>
        <div id="gpnfc" class="col" style="gap:8px"></div>
        ${c === 'rotate' ? `<div class="callout col" style="gap:8px"><b class="sm">Reset your QR? The old QR and any NFC tag stop working.</b><div class="two"><button class="btn btn-primary" data-act="gprotyes">Yes, reset</button><button class="btn btn-secondary" data-act="gpno">Keep it</button></div></div>`
          : `<button class="btn btn-secondary btn-lg" data-act="gprotask">${ic('arrows-clockwise')}Reset my QR</button>`}</div>` : '';
      screen(`${head('Gate pass', 'menu')}${qrCard}
        <form id="gpform" class="m-card col"><h3>Invite a visitor</h3><div class="field"><label for="gvn">Visitor name</label><input class="input" id="gvn" name="visitor_name" required maxlength="100"></div>
        <div class="field"><label for="gpu">Purpose (optional)</label><input class="input" id="gpu" name="purpose" maxlength="100" placeholder="e.g. Delivery, guest"></div>
        <div class="field"><label for="gvf">Valid from</label><input class="input" id="gvf" name="valid_from" type="datetime-local" required value="${inp(now)}"></div>
        <div class="field"><label for="gvu">Valid until</label><input class="input" id="gvu" name="valid_until" type="datetime-local" required value="${inp(later)}"></div>
        <p class="err" id="gperr" role="alert"></p><button class="btn btn-primary btn-lg">${ic('qr-code')}Create pass</button></form>
        <h3>Passes for Flat ${esc(S.me.flat)}</h3>${passes.map(p => `<button class="list-row m-card" style="grid-template-columns:40px minmax(0,1fr) auto;align-items:center" data-act="gpopen" data-id="${p.id}"><span class="tile">${ic('qr-code')}</span>
          <span class="col" style="gap:2px"><span class="list-title" style="font-size:15px">${esc(p.visitor_name)}</span><span class="muted xs">${esc(stamp(p.valid_from))} to ${esc(stamp(p.valid_until))}</span></span>${gpTag(p.status)}</button>`).join('') || '<p class="muted">No passes yet.</p>'}
        ${meCard}`);
      if (me) nfcSlot($('#gpnfc'), 'write', me.qr || 'HSP:' + me.token);
    },

    // ---------- gate: guard / committee verify
    async gate() {
      if (isAdmin()) return gateOverview();
      const canScan = !!MLK || !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.BarcodeDetector);
      screen(`<h1 class="am-h1">Gate</h1>
        <form id="gateform" class="col" style="gap:12px"><input class="input gate-code" id="gcode" name="code" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" placeholder="000000" aria-label="6-digit code"><button class="btn btn-primary btn-lg gate-go">${ic('shield-check')}Verify</button></form>
        ${canScan ? `<button class="btn btn-secondary btn-lg" data-act="gscan">${ic('scan')}Scan QR</button><div id="gcam"></div>` : '<p class="muted sm" style="margin:0">QR scanning is not supported on this device. Type the 6-digit code instead.</p>'}
        <div id="gnfc" class="col" style="gap:8px"></div>
        <div id="gres" aria-live="assertive"></div>`);
      nfcSlot($('#gnfc'), 'read');
      if (S.gRes) showRes(S.gRes, true);
      const i = $('#gcode'); if (i && !S.gRes) i.focus();
    },

    async gatelog() {
      const rows = await API.gate.log();
      screen(`<h1 class="am-h1">Gate log</h1>${rows.map(r => `<div class="m-card"><div class="row" style="flex-wrap:nowrap;justify-content:space-between;gap:8px"><span class="list-title" style="font-size:16px">${esc(r.subject || 'Unknown')}</span><span class="tag ${r.result === 'allowed' ? 'tag-accent' : 'tag-accent-2'}">${r.result === 'allowed' ? 'Allowed' : 'Denied'}</span></div>
        <span class="muted xs">${esc(stamp(r.created_at))}${r.flat ? ' · Flat ' + esc(r.flat) : ''}${r.guard_name ? ' · ' + esc(r.guard_name) : ''}</span>${r.result !== 'allowed' && r.reason ? `<span class="sm">${esc(reasonText(r.reason))}</span>` : ''}</div>`).join('') || '<p class="muted">No entries yet.</p>'}`);
    },

    async requests() {
      const reqs = (await API.requests.list()).sort((x, y) => isOpen(y) - isOpen(x) || y.id - x.id); // open work first
      if (S.selId) {
        const [d, ups] = await Promise.all([API.requests.get(S.selId), RAPI.requests.updates(S.selId).catch(() => [])]);
        const [vendors, staff] = isAdmin() ? await Promise.all([API.vendors.list(), RAPI.admin.staff().catch(() => [])]) : [[], []];
        const need = d.category === 'housekeeping' ? 'cleaning' : d.category === 'security' ? null : 'maintenance', fit = staff.filter(x => !need || (x.department || 'maintenance') === need);
        const reopen = d.can_reopen ? `<form id="mreopen" class="m-card" data-id="${d.id}"><h3>Not fixed?</h3><div class="field"><label for="mro">What is still wrong</label><textarea class="input" id="mro" name="reason" required maxlength="500"></textarea></div>
          <button class="btn btn-secondary btn-lg">${ic('arrow-counter-clockwise')}Reopen request</button></form>` : '';
        const who = d.assignee_name ? `${d.assignee_name} (society staff)` : d.vendor_name || '';
        const jobs = ups.length || d.assignee_id ? `<details class="m-card m-fold"><summary>Job updates<span class="muted">${ups.length}</span>${ic('caret-down')}</summary>${updatesList(d.id, ups)}</details>` : ''; // folded: the status is in the tracker above
        const next = { open: [], assigned: ['in_progress', 'closed'], in_progress: ['closed'], closed: [] }[d.status];
        const rate = d.can_rate ? `<div class="col callout" style="gap:var(--space-1)"><span class="list-title" style="font-size:16px">Rate the work to close it</span><div class="row" style="justify-content:space-between;gap:0;flex-wrap:nowrap">${stars('rate')}</div></div>`
          : d.status === 'closed' && !d.rating && !isAdmin() ? '<p class="callout sm" style="margin:0">Resolved. The flat owner rates the work to close it.</p>'
          : d.rating ? `<p class="row" style="gap:6px;margin:0">${ic('star')}You rated this <strong>${d.rating} of 5</strong>. Thank you.</p>` : '';
        const adm = isAdmin() && d.status !== 'closed' ? `<div class="m-card"><label class="muted xs" for="vs">Service provider</label><select class="input" id="vs">${vendorOpts(vendors, d.vendor_id)}</select><label class="muted xs" for="ss">Society staff (owns the job)</label><select class="input" id="ss"><option value="">${fit.length ? 'No staff member yet' : 'No ' + esc(need || '') + ' staff yet'}</option>${fit.map(x => `<option value="${x.id}" ${d.assignee_id === x.id ? 'selected' : ''}>${esc(x.name)} · ${esc(x.open_jobs || 0)} open</option>`).join('')}</select><div class="two"><button class="btn btn-secondary" data-act="assign" data-id="${d.id}" data-v="${d.vendor_id || 0}" data-s="${d.assignee_id || 0}">Assign</button>
          ${next.map(s => `<button class="btn btn-primary" data-act="move" data-id="${d.id}" data-s="${s}">${s === 'closed' ? 'Mark resolved' : 'Start work'}</button>`).join('')}</div></div>` : '';
        return screen(`${head('Request ' + rid(d), 'requests')}${HP.carousel(HP.photoList(d, API.requests.photoUrl(d.id)), { label: 'Photos for ' + rid(d), alt: 'Photo for ' + d.title, cls: 'cz-m' })}
          <span class="kicker">${rid(d)} · ${esc(catLabel(d.category))} · ${esc(d.flat)}</span><h3>${esc(d.title)}</h3><p class="sm" style="margin:0;white-space:pre-line">${esc(d.description)}</p>
          ${who ? `<span class="sm">Assigned to <b>${esc(who)}</b></span>` : ''}${d.est_cost != null ? `<span>${costTag(d)}</span>` : ''}
          ${stepper(d, d.history, true)}${adm}${rate}${reopen}${jobs}`);
      }
      // Short list: open work first, a few at a time; resolved ones folded under one line.
      const act = reqs.filter(isOpen), past = reqs.filter(r => !isOpen(r)), lim = S.reqLimit || 6;
      const more = rows => rows.length > lim ? `<button type="button" class="m-showmore" data-act="mreqmore">Show more<span class="muted">${rows.length - lim} hidden</span></button>` : '';
      const list = (act.length ? act.slice(0, lim).map(reqCard).join('') + more(act) : '<p class="muted">Nothing open right now.</p>')
        + (past.length ? `<button type="button" class="m-group" data-act="mreqpast" aria-expanded="${!!S.showPast}"><span>Resolved</span><span class="muted">${past.length}</span>${ic(S.showPast ? 'caret-up' : 'caret-down')}</button>${S.showPast ? past.slice(0, lim).map(reqCard).join('') + more(past) : ''}` : '');
      screen(`<h1 class="am-h1">${isAdmin() ? 'Requests' : S.me.resident_type === 'family' ? 'Flat requests' : 'My requests'}</h1>${reqs.length ? list : '<p class="muted">Nothing here yet.</p>'}`);
    },

    async raise() {
      const tiles = CATS.map(([k, l, i]) => `<button type="button" class="cat ${S.cat === k ? 'on' : ''}" style="font-size:11px;padding:8px 0" data-act="cat" data-c="${k}" aria-pressed="${S.cat === k}">${ic(i)}${l}</button>`).join('');
      screen(`${head('New request', 'home')}<form id="raiseform" class="col" style="gap:var(--space-3);flex:1"><div class="cat-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));gap:6px" role="group" aria-label="Category">${tiles}</div>
        ${HP.photoPicker('raise', { label: 'Take or add photos', cls: 'pp-m' })}
        <div class="field"><label for="t">Short title</label><input class="input" id="t" name="title" required maxlength="120" placeholder="e.g. Bathroom tap dripping"></div>
        <div class="field"><label for="w">Where</label><input class="input" id="w" name="where" value="Flat ${esc(S.me.flat)}" maxlength="100"></div>
        <div class="field"><label for="d">Details (optional)</label><textarea class="input" id="d" name="description" maxlength="1800"></textarea></div>
        <button class="btn btn-primary btn-lg">${ic('paper-plane-tilt')}Submit request</button></form>`);
    },

    async household() {
      const ms = await API.household.list();
      const open = S.sub === 'add';
      const tiles = [['family', 'users', 'Family member'], ['tenant', 'house-line', 'Tenant']].map(([k, i, l]) => `<button type="button" class="type-tile ${S.rtype === k ? 'on' : ''}" style="align-items:center" data-act="rtype" data-t="${k}">${ic(i)}<b style="font-size:14px">${l}</b></button>`).join('');
      screen(`${head('Household', 'menu')}<span class="muted sm">Flat ${esc(S.me.flat)}</span>${ms.map((m, i) => `<div class="member" style="grid-template-columns:44px minmax(0,1fr);padding:12px;border-radius:20px"><span class="avatar ${i ? 'blue' : ''}" style="width:44px;height:44px">${esc(initials(m.name))}</span><span class="col" style="gap:2px"><span class="list-title" style="font-size:16px">${esc(m.name)}</span><span class="row xs" style="gap:6px">${esc(TYPE[m.resident_type] || '')}<span class="tag ${m.status === 'approved' ? 'tag-accent' : 'tag-accent-2'}">${m.status === 'approved' ? 'Active' : 'Pending approval'}</span></span></span></div>`).join('')}
        <form id="hhform" class="col"><h3>Add someone</h3><div class="type-tiles" style="grid-template-columns:repeat(2,minmax(0,1fr))">${tiles}</div>
        <div class="field"><label for="hn">Full name</label><input class="input" id="hn" name="name" required maxlength="100"></div><div class="field"><label for="hp">Mobile</label><input class="input" id="hp" name="phone" inputmode="tel" maxlength="20"></div>
        <div class="field"><label for="he">Email</label><input class="input" id="he" name="email" type="email" required></div><div class="field"><label for="hw">Temporary password (8+)</label><input class="input" id="hw" name="password" type="password" minlength="8" required autocomplete="new-password"></div>
        <label class="consent sm"><input type="checkbox" name="consent" required>This person agrees to their details being stored (DPDP Act, 2023).</label><button class="btn btn-primary btn-lg">${ic('user-plus')}Send for approval</button></form>`);
      void open;
    },

    async lease() {
      const li = leaseInfo(await API.lease.get());
      screen(`${head('Your lease', 'menu')}${li ? `<div class="hero m-hero"><div class="soft sm" style="font-weight:600">Lease on ${esc(S.me.flat)}</div><div class="fig" style="font-size:36px;margin-top:6px">${li.left} days left</div><div class="soft sm" style="margin-top:4px">Ends ${esc(li.ends)}</div>
        <div style="height:6px;border-radius:6px;background:color-mix(in srgb,var(--color-bg) 22%,transparent);margin-top:12px;overflow:hidden"><span style="display:block;height:100%;width:${li.pct}%;background:var(--color-accent-300)"></span></div></div>
        <div class="soft-card" style="padding:4px 14px;border-radius:20px">${li.rows.map(([i, k, v]) => `<div class="row" style="flex-wrap:nowrap;padding:8px 0;gap:var(--space-2)">${ic(i).replace('<i ', '<i style="font-size:18px;color:var(--color-accent-700)" ')}<span class="col" style="gap:0"><span class="muted xs">${esc(k)}</span><span class="sm" style="font-weight:600">${esc(v)}</span></span></div>`).join('')}</div>`
        : '<p class="callout">No lease is on file yet. The committee adds it after verifying your rent agreement.</p>'}`);
    },

    async notices() {
      const ns = await API.notices.list();
      const form = isAdmin() ? `<form id="nform" class="m-card"><h3>Post a notice</h3><div class="field"><label for="nt">Headline</label><input class="input" id="nt" name="title" required maxlength="150"></div>
        <div class="field"><label for="nb">Details</label><textarea class="input" id="nb" name="body" required maxlength="3000"></textarea></div>${HP.photoPicker('notice', { label: 'Add photos (optional)', cls: 'pp-m' })}<button class="btn btn-primary btn-lg">${ic('megaphone')}Post and notify</button></form>` : '';
      screen(`${head('Notices', 'menu')}${form}${ns.map(noticeCard).join('') || '<p class="muted">No notices.</p>'}`);
    },

    async approvals() {
      const us = (await API.admin.users()).filter(u => u.role !== 'admin');
      const rows = [...us.filter(u => u.status === 'pending'), ...us.filter(u => u.status !== 'pending').slice(0, 6)];
      screen(`<h1 class="am-h1">Approvals</h1><span class="muted sm">Check against the flat register before approving.</span>${rows.map(u => `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:10px"><span class="avatar light" style="width:44px;height:44px">${esc(initials(u.name))}</span>
        <span class="col" style="gap:0"><span class="list-title" style="font-size:16px">${esc(u.name)}</span><span class="muted xs">${esc(u.flat)} · ${esc(TYPE[u.resident_type] || '')} · ${esc(day(u.created_at))}</span></span></div>
        ${u.status === 'pending' ? `<button class="btn btn-primary" data-act="issuecard" data-id="${u.id}" data-name="${esc(u.name)}" data-approve="1">${ic('contactless-payment')}Approve + card</button><div class="two"><button class="btn btn-secondary" data-act="decide" data-id="${u.id}" data-d="approve">Approve</button><button class="btn btn-secondary" data-act="decide" data-id="${u.id}" data-d="reject">Reject</button></div>`
          : `<span class="tag ${u.status === 'approved' ? 'tag-accent' : 'tag-accent-2'}" style="align-self:flex-start">${u.status === 'approved' ? 'Approved' : 'Rejected'}</span>`}</div>`).join('') || '<p class="muted">No residents yet.</p>'}`);
    },

    async dashboard() {
      const [s, reqs, notices, emg, pend, ov] = await Promise.all([API.admin.stats(), API.requests.list(), API.notices.list().catch(() => []), API.emergencies.list().catch(() => []), API.admin.users('pending').catch(() => []), API.admin.overview().catch(() => null)]);
      S.idx = { reqs, notices }; const act = emg.filter(e => e.status === 'active');
      const a = adminSummary(reqs, s), unList = a.open.filter(r => !r.vendor_id), un = unList.length;
      const chips = [['user-check', 'Approvals', 'approvals', true, pend.length], ['list-checks', 'Requests', 'requests', true], ['siren', 'Emergencies', 'emergency', feat('emergency')], ['shield-check', 'Gate', 'gate', feat('gate')],
        ['garage', 'Parking', 'parking', feat('parking')], ['hard-hat', 'Workers', 'workers', true], ['gear-six', 'Settings', 'settings-sub', true], ['squares-four', 'Menu', 'menu', true]];
      const attn = amBig('user-check', pend.length, 'Pending approvals', 'approvals', 'dk') + amBig('siren', act.length, 'Active emergencies', 'emergency', act.length ? 'dk has-alert' : 'dk') + amBig('user-gear', un, 'Unassigned requests', 'requests', 'dk');
      const week = amBig('clipboard-text', a.open.length, 'Open requests', 'requests', 'wh') + amBig('timer', a.overdue, 'Past 48 hours', 'requests', 'wh') + amBig('star', s.avg_rating ? s.avg_rating.toFixed(1) : '-', 'Average rating', 'requests', 'wh') + amBig('megaphone', s.notices_30d, 'Notices, 30 days', 'notices', 'wh');
      const recent = [...reqs].sort((x, y) => y.id - x.id).slice(0, 8).map(amReq).join('');
      screen(`${amHead(`${greet()}, ${firstName(S.me.name)}`, `${dateShort()} · Committee`, true)}${searchBox()}${amChips(chips)}
        ${amSection('Needs your attention', attn)}${glanceSection(ov)}${amSection('This week', week)}${recent ? amSection('Recent activity', recent) : ''}${catSection()}
        <div class="two"><button class="btn btn-secondary btn-lg" data-act="quick" data-k="gate">${ic('shield-check')}Gate</button><button class="btn btn-secondary btn-lg" data-act="quick" data-k="leases-sub">${ic('file-text')}Leases</button></div>`);
    },

    async alerts() { return SUB.alerts(!isAdmin()); },

    async menu() {
      const groups = menuGroups().map(([t, items]) => [t, items.filter(i => i[4])]).filter(g => g[1].length);
      screen(`<h1 class="am-h1">Menu</h1>${groups.map(([t, items]) => `<section class="am-sec"><h2 class="am-h2">${esc(t)}</h2>${items.map(([i, l, d, k]) => `<button class="am-list" data-act="${TABBY.includes(k) && isAdmin() ? 'tab' : 'quick'}" data-tab="${esc(k)}" data-k="${esc(k)}"><span class="am-li">${ic(i)}</span><span class="col grow" style="gap:0;text-align:left"><b>${esc(l)}</b><span class="muted sm">${esc(d)}</span></span>${ic('caret-right')}</button>`).join('')}</section>`).join('')}${isAdmin() ? `<a class="am-list" href="${HP.base}/?web"><span class="am-li">${ic('browser')}</span><span class="col grow" style="gap:0;text-align:left"><b>Committee tools on the web</b><span class="muted sm">Cost approvals, reports, attendance, accounts</span></span>${ic('caret-right')}</a>` : ''}<button class="am-list" data-act="logout"><span class="am-li">${ic('sign-out')}</span><span class="col grow" style="gap:0;text-align:left"><b>Sign out</b><span class="muted sm">${esc(S.me.name)}</span></span></button>`);
    },

    async vehicles() {
      S.veh.list = await API.vehicles.list();
      const adm = isAdmin();
      const tiles = VT.map(([k, i, l]) => `<button type="button" class="type-tile ${S.veh.type === k ? 'on' : ''}" style="align-items:center;padding:8px 2px" data-act="vtype" data-t="${k}">${ic(i)}<b style="font-size:13px">${l}</b></button>`).join('');
      const form = adm ? '' : `<form id="vform" class="m-card am-form"><h3>Add a vehicle</h3><div class="field"><label for="vpl">Number plate</label><input class="input" id="vpl" name="plate" required maxlength="20" autocapitalize="characters" autocomplete="off" placeholder="MH 12 AB 1234"></div>
        <div class="type-tiles" style="grid-template-columns:repeat(4,minmax(0,1fr))" role="group" aria-label="Type">${tiles}</div>
        <div class="two"><div class="field"><label for="vmk">Make</label><input class="input" id="vmk" name="make" maxlength="40"></div><div class="field"><label for="vcl">Colour</label><input class="input" id="vcl" name="color" maxlength="30"></div></div>
        <div class="field"><label for="vst">Parking sticker</label><input class="input" id="vst" name="sticker" maxlength="30"></div><p class="err" id="verr" role="alert"></p><button class="btn btn-primary btn-lg">${ic('plus-circle')}Add vehicle</button></form>`;
      const search = adm ? `<div class="m-search am-search"><span class="m-search-ic">${ic('magnifying-glass')}</span><input class="input" id="vq" type="search" placeholder="Search plate, flat or owner" autocomplete="off" aria-label="Search vehicles" value="${esc(S.veh.q)}"></div>` : '';
      screen(`${head('Vehicles', 'menu')}${adm ? '' : `<span class="muted sm">Flat ${esc(S.me.flat)}</span>`}${search}${form}<div id="vlist" class="col" style="gap:12px"></div>`);
      drawVehicles();
    },

    async parking() {
      S.pk.data = await API.parking.list();
      S.pk.vehicles = isAdmin() ? await API.vehicles.list().catch(() => []) : [];
      // Flats with an approved resident (the only ones the API accepts), for the assign dropdown.
      S.pk.flats = isAdmin() ? [...new Set((await API.admin.users('approved').catch(() => [])).filter(u => u.role === 'resident' && u.flat).map(u => u.flat))]
        .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })) : [];
      drawParking();
    },

    async workers() {
      S.wk.list = await API.admin.workers();
      drawWorkers();
    },


    async emergency() {
      const list = await API.emergencies.list().catch(() => []);
      if (isAdmin()) {
        const sorted = [...list.filter(e => e.status === 'active'), ...list.filter(e => e.status !== 'active')];
        return screen(`<h1 class="am-h1">Emergencies</h1>${S.emgActive ? `<div class="emg-banner static">${ic('siren')}<b>${S.emgActive} active</b></div>` : '<p class="callout">No active emergencies.</p>'}${sorted.map(e => emgRow(e, true)).join('')}`);
      }
      const sel = S.sheet ? emgType(S.sheet) : null;
      const tiles = EMERGENCY_TYPES.map(([k, i, l]) => `<button class="emg-tile" data-act="emgpick" data-k="${esc(k)}"><span class="tile lg">${ic(i)}</span><b>${esc(l)}</b></button>`).join('');
      const sheet = sel ? `<div class="sheet-back" data-act="emgcancel"></div><form id="emgform" class="sheet" role="dialog" aria-label="Confirm emergency alert"><span class="tile lg" style="align-self:center">${ic(sel[1])}</span><h3 style="text-align:center">Send ${esc(sel[2])} alert?</h3>
        <p class="muted sm" style="text-align:center;margin:0">The committee and security will be told it is from Flat ${esc(S.me.flat)}.</p>
        <div class="field"><label for="enote">Note (optional)</label><textarea class="input" id="enote" name="note" maxlength="300" style="min-height:80px">${esc(S.note)}</textarea></div>
        <button class="btn btn-primary btn-lg emg-send">${ic('paper-plane-tilt')}Send alert</button><button type="button" class="btn btn-secondary btn-lg" data-act="emgcancel">Cancel</button></form>` : '';
      screen(`<h1 class="am-h1">Emergency</h1><p class="muted sm" style="margin:0">Tap what is happening. The committee is alerted straight away.</p><div class="emg-grid">${tiles}</div>
        <h3>Recent alerts for your flat</h3>${list.map(e => emgRow(e, false)).join('') || '<p class="muted">No alerts raised.</p>'}${sheet}`);
    },

    // ---------- staff: My jobs (take up, update progress, cost estimate)
    async jobs() {
      const [j, sh] = await Promise.all([RAPI.staff.jobs(), RAPI.staff.shift().catch(() => null)]);
      const open = (j && j.open) || [], recent = (j && j.recent) || [], F = S.mj.form;
      const card = r => {
        const k = F && F.id === r.id ? F.kind : null;
        const form = k === 'update' ? `<form id="mjupd" class="col" data-id="${r.id}" style="gap:10px"><div class="field"><label for="mjp">Progress</label><select class="input" id="mjp" name="progress">${PROGRESS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></div>
            <div class="field"><label for="mjn">Note</label><textarea class="input" id="mjn" name="note" maxlength="1000" placeholder="What you did, what is left"></textarea></div>
            <div class="field"><label for="mjph">Photo (optional)</label><input class="input" id="mjph" name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></div>
            <div class="two"><button class="btn btn-primary btn-lg">Send</button><button type="button" class="btn btn-secondary btn-lg" data-act="mjclose">Cancel</button></div></form>`
          : k === 'est' ? `<form id="mjest" class="col" data-id="${r.id}" style="gap:10px"><div class="field"><label for="mja">Amount (₹)</label><input class="input" id="mja" name="amount" type="number" min="0" step="1" required inputmode="numeric"></div>
            <div class="field"><label for="mjen">What it is for</label><input class="input" id="mjen" name="note" maxlength="300"></div>
            <div class="two"><button class="btn btn-primary btn-lg">Save</button><button type="button" class="btn btn-secondary btn-lg" data-act="mjclose">Cancel</button></div></form>` : '';
        return `<div class="m-card"><span class="muted xs">${rid(r)} · ${esc(catLabel(r.category))} · Flat ${esc(r.flat)}</span><span class="list-title" style="font-size:19px">${esc(r.title)}</span>
          <div class="row" style="gap:6px">${statusTag(r)}${costTag(r)}${r.work_done_at ? '<span class="tag tag-outline">Work done</span>' : ''}</div>
          ${r.description ? `<span class="sm" style="white-space:pre-line">${esc(r.description)}</span>` : ''}
          ${r.cost_status === 'pending' ? '<p class="callout sm" style="margin:0">Cost waiting for the head of committee.</p>' : r.cost_status === 'rejected' ? '<p class="callout sm" style="margin:0">Cost rejected. Talk to the committee.</p>' : ''}
          ${!r.accepted_at ? `<button class="btn btn-primary btn-lg" data-act="mjaccept" data-id="${r.id}">${ic('hand-arrow-up')}Take up job</button>` : ''}
          ${k ? form : `<div class="two"><button class="btn btn-secondary btn-lg" data-act="mjform" data-k="update" data-id="${r.id}">${ic('note-pencil')}Progress</button><button class="btn btn-secondary btn-lg" data-act="mjform" data-k="est" data-id="${r.id}">${ic('currency-inr')}Cost</button></div>`}</div>`;
      };
      const shiftCard = sh && sh.current ? `<button class="m-card" data-act="tab" data-tab="shift" style="text-align:left;border:0;font:inherit;color:inherit;width:100%"><span class="tag tag-accent" style="align-self:flex-start">On shift</span><span class="sm">Since ${esc(stamp(sh.current.punch_in))}. Tap to punch out.</span></button>`
        : `<div class="m-card"><span class="sm">You are not on shift.</span><button class="btn btn-primary btn-lg" data-act="mjin">${ic('sign-in')}Punch in</button></div>`;
      screen(`<h1 class="am-h1">My jobs</h1>${shiftCard}${open.map(card).join('') || '<p class="callout" style="margin:0">No open jobs right now.</p>'}
        ${recent.length ? `<h2 class="am-h2">Closed this week</h2>${recent.map(r => `<div class="m-card"><span class="muted xs">${rid(r)} · Flat ${esc(r.flat)}</span><b>${esc(r.title)}</b>${r.rating ? `<span class="sm">${ic('star')} ${esc(r.rating)} / 5</span>` : ''}</div>`).join('')}` : ''}`);
    },
    // ---------- staff: Shift (punch in / out with hand-over)
    async shift() {
      const s = await RAPI.staff.shift(), cur = s.current, mates = (s.colleagues || []).filter(c => c.id !== S.me.id);
      const body = cur ? `<form id="mjout" class="m-card"><span class="tag tag-accent" style="align-self:flex-start">On shift since ${esc(stamp(cur.punch_in))}</span><h3>Punch out</h3>
          <div class="field"><label for="mjho">Hand over my open jobs to</label><select class="input" id="mjho" name="handover_to"><option value="">Nobody</option>${mates.map(c => `<option value="${c.id}">${esc(c.name)}${c.on_shift ? ' · on shift' : ''}</option>`).join('')}</select></div>
          <div class="field"><label for="mjhn">Hand-over note</label><textarea class="input" id="mjhn" name="note" maxlength="500"></textarea></div><button class="btn btn-primary btn-lg">${ic('sign-out')}Punch out</button></form>`
        : `<div class="m-card"><span class="sm">Not on shift.</span><button class="btn btn-primary btn-lg" data-act="mjin">${ic('sign-in')}Punch in</button></div>`;
      screen(`<h1 class="am-h1">Shift</h1>${body}<h2 class="am-h2">Recent shifts</h2>${(s.recent || []).map(x => `<div class="m-card"><span class="sm"><b>${esc(stamp(x.punch_in))}</b> to ${x.punch_out ? esc(stamp(x.punch_out)) : 'now'}</span>${x.hours != null ? `<span class="muted xs">${esc(Math.round(x.hours * 10) / 10)} hours</span>` : ''}${x.handover_to_name ? `<span class="xs">Handed over to ${esc(x.handover_to_name)}</span>` : ''}</div>`).join('') || '<p class="muted">No shifts yet.</p>'}`);
    },
    // ---------- everyone: Help and Support
    async help() {
      const gs = await RAPI.help.guides();
      screen(`<h1 class="am-h1">Help</h1>${gs.map(g => `<div class="m-card"><h3>${esc(g.title)}</h3><ol class="rl-steps">${(g.steps || []).map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>`).join('') || '<p class="muted">No guides yet.</p>'}
        <button class="btn btn-secondary btn-lg" data-act="tab" data-tab="support">${ic('lifebuoy')}Report a portal problem</button>`);
    },
    async support() {
      const back = isStaff() ? '' : head('Support', isGuard() || isProv() ? 'help' : 'menu');
      if (S.mj.ticket) {
        const t = await RAPI.support.get(S.mj.ticket);
        return screen(`<div class="sub-head"><button class="back-ic" data-act="mjtback" aria-label="Back">${ic('arrow-left')}</button><h1 class="am-h1">Ticket #${esc(t.id)}</h1></div>
          <div class="m-card"><b>${esc(t.subject)}</b>${ticketTag(t.status)}<span class="sm" style="white-space:pre-line">${esc(t.body)}</span></div>
          ${(t.replies || []).map(r => `<div class="m-card"><span class="muted xs"><b>${esc(r.author)}</b> · ${esc(stamp(r.created_at))}</span><span class="sm" style="white-space:pre-line">${esc(r.body)}</span></div>`).join('')}
          <form id="mjreply" class="m-card" data-id="${t.id}"><div class="field"><label for="mjrb">Reply</label><textarea class="input" id="mjrb" name="body" required maxlength="3000"></textarea></div><button class="btn btn-primary btn-lg">Send reply</button></form>`);
      }
      const list = await RAPI.support.list();
      screen(`${back || '<h1 class="am-h1">Support</h1>'}<form id="mjnew" class="m-card"><h3>Report a portal problem</h3><span class="muted xs">For the portal itself. Building repairs go in a request.</span>
        <div class="field"><label for="mjs">Subject</label><input class="input" id="mjs" name="subject" required maxlength="150"></div>
        <div class="field"><label for="mjk">Kind</label><select class="input" id="mjk" name="kind">${TICKET_KINDS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></div>
        <div class="field"><label for="mjb">What happened</label><textarea class="input" id="mjb" name="body" required maxlength="3000"></textarea></div><button class="btn btn-primary btn-lg">${ic('paper-plane-tilt')}Send to IT support</button></form>
        <h2 class="am-h2">Your tickets</h2>${list.map(t => `<button class="m-card" data-act="mjticket" data-id="${t.id}" style="text-align:left;border:0;font:inherit;color:inherit;width:100%"><span class="muted xs">#${esc(t.id)} · ${esc(day(t.updated_at || t.created_at))}</span><b>${esc(t.subject)}</b>${ticketTag(t.status)}</button>`).join('') || '<p class="muted">No tickets yet.</p>'}`);
    },

    // ---------- community card (docs/card-wallet-api.md): counter, parcels by card, My card
    async counter() {
      S.ct.items = await api('GET', S.me.role === 'shop' ? '/api/shop/items' : '/api/laundry/rates').catch(() => []);
      screen(`<h1 class="am-h1">${S.me.role === 'shop' ? 'Tuck shop counter' : 'Laundry counter'}</h1><div id="ctbody" class="col" style="gap:16px"></div>`);
      drawCounter();
    },
    async parcels() {
      screen(`${isAdmin() ? head('Parcels by card', 'menu') : '<h1 class="am-h1">Parcels</h1>'}<span class="muted sm">Tap the resident's card to see what is waiting for their flat.</span><div id="pcbody" class="col" style="gap:16px"></div>`);
      drawParcels();
    },
    // Issue a community card (committee): approve if asked, then tap the card (NFC, the Android app, or typing).
    async issuecard() {
      const I = S.iss || {};
      screen(`${head('Community card', 'approvals')}<div class="m-card col" style="gap:4px"><span class="muted xs">${I.approve ? 'Approve and hand a card to' : 'Hand a card to'}</span><b style="font-size:18px">${esc(I.name || '')}</b></div>${cardBox('issue')}${cardErrBox(I.err)}`);
      focusCard();
    },
    async mycard() {
      const res = S.me.role === 'resident' && !!S.me.flat;
      const [c, w] = await Promise.all([api('GET', '/api/me/card'), res ? api('GET', '/api/wallet').catch(() => null) : null]);
      const cards = (c && c.cards) || [], frozen = !!(c && c.frozen), conf = S.mc.confirm;
      const bal = w ? w.balance : c && c.wallet ? c.wallet.balance : null;
      // One wallet per person (2026-12-05); the flat owner also sees each household member's balance.
      const wallet = bal != null ? `<div class="hero m-hero cw-hero"><div class="soft sm" style="font-weight:600">${ic('wallet')} My wallet</div><div class="fig cw-bal">${esc(inr(bal))}</div>
        <div class="soft sm">Your own wallet on your own card. Deposit cash or UPI at the wallet desk; it shows here once recorded. Pay at the tuck shop and laundry with your card.</div></div>` : '';
      const hh = w && (w.household || []).length ? `<h2 class="am-h2">Household wallets</h2><div class="m-card col" style="gap:6px">${w.household.map(m => `<div class="row" style="flex-wrap:nowrap;gap:8px"><span class="col grow" style="gap:0"><b>${esc(m.name)}${m.user_id === w.user_id ? ' (you)' : ''}</b><span class="muted xs">${esc(String(m.resident_type || 'resident').replace(/^./, x => x.toUpperCase()))}</span></span><b>${esc(inr(m.balance))}</b></div>`).join('')}</div>` : '';
      const fz = cards.length ? `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="am-li">${ic(frozen ? 'snowflake' : 'identification-card')}</span><span class="col grow" style="gap:0"><b>${frozen ? 'Card frozen' : 'Card active'}</b><span class="muted xs">${cards.map(x => 'Card ending ' + esc(String(x.serial || '').slice(-4))).join(', ')}</span></span><span class="tag ${frozen ? 'tag-accent-2' : 'tag-accent'}">${frozen ? 'Frozen' : 'Active'}</span></div>
        <span class="sm">${frozen ? 'Nobody can use it at the gate, the tuck shop, laundry or the parcel desk until you unfreeze it.' : 'Lost your card? Freeze it so nobody else can use it.'}</span>
        ${conf ? `<div class="callout col" style="gap:8px" role="alertdialog" aria-label="Confirm"><b class="sm">${frozen ? 'Unfreeze your card? It works everywhere again.' : 'Freeze your card? It stops working at the gate, the tuck shop, laundry and the parcel desk.'}</b><div class="two"><button class="btn btn-primary" data-act="mcyes" data-f="${frozen ? '0' : '1'}">${frozen ? 'Yes, unfreeze' : 'Yes, freeze'}</button><button class="btn btn-secondary" data-act="mcno">Cancel</button></div></div>`
          : `<button class="btn ${frozen ? 'btn-primary' : 'btn-secondary'} btn-lg" data-act="mcask">${ic(frozen ? 'sun' : 'snowflake')}${frozen ? 'Unfreeze my card' : 'Freeze my card'}</button>`}</div>`
        : '<p class="callout">You have no community card yet. The guard at the gate desk registers one for you.</p>';
      const tx = w ? `<h2 class="am-h2">Wallet history</h2><div class="m-card col" style="gap:4px">${(w.tx || []).map(t => cwRow(TX_ICON[t.kind] || 'wallet', (TX_KIND[t.kind] || t.kind) + (t.method ? ` (${t.method === 'upi' ? 'UPI' : 'Cash'})` : ''), t.note, t.created_at, t.amount, true)).join('') || '<span class="muted sm">No wallet activity yet.</span>'}</div>` : '';
      const act = (c && c.activity) || [];
      const acts = `<h2 class="am-h2">Card activity</h2><div class="m-card col" style="gap:4px">${act.map(a => cwRow(a.icon || 'clock', a.text, a.payment && a.kind !== 'wallet' ? payLabel(a.payment) : '', a.at, a.amount, a.kind === 'wallet')).join('') || '<span class="muted sm">Nothing yet.</span>'}</div>`;
      screen(`${head('My community card', isGuard() || isStaff() || isProv() ? 'profile' : 'menu')}${wallet}${hh}${fz}${tx}${acts}`);
    },

    async profile() {
      if (isGuard() || isStaff() || isProv()) return screen(`<h1 class="am-h1">Profile</h1><div class="col" style="align-items:center;gap:6px;text-align:center"><span class="avatar" style="width:84px;height:84px;font-size:30px">${esc(initials(S.me.name))}</span><h2 style="margin:0">${esc(S.me.name)}</h2><span class="muted sm">${esc(positionLabel(S.me))}</span></div>
        <button class="btn btn-secondary btn-lg" data-act="tab" data-tab="mycard">${ic('identification-card')}My community card</button>
        ${isGuard() || isProv() ? `<button class="btn btn-secondary btn-lg" data-act="tab" data-tab="support">${ic('lifebuoy')}Report a portal problem</button>` : ''}
        <button class="btn btn-primary btn-lg" data-act="logout">${ic('sign-out')}Sign out</button>`);
      const m = S.me, ms = await API.household.list().catch(() => []);
      const pct = Math.round([m.name, m.phone, m.flat, m.email].filter(v => v && String(v).trim()).length / 4 * 100);
      const row = (i, k, v) => `<div class="row" style="flex-wrap:nowrap;padding:8px 0;gap:var(--space-2)">${ic(i)}<span class="col" style="gap:0"><span class="muted xs">${k}</span><span class="sm" style="font-weight:600">${v ? esc(v) : 'Not added'}</span></span></div>`;
      const f = S.pf === 'edit' ? `<form id="profform" class="m-card"><div class="field"><label for="pn1">Full name</label><input class="input" id="pn1" name="name" required maxlength="100" value="${esc(m.name)}" autocomplete="name"></div>
        <div class="field"><label for="pp1">Mobile</label><input class="input" id="pp1" name="phone" maxlength="20" inputmode="tel" value="${esc(m.phone || '')}" autocomplete="tel"></div><p class="err" id="perr" role="alert"></p>
        <div class="two"><button class="btn btn-primary btn-lg">Save</button><button type="button" class="btn btn-secondary btn-lg" data-act="pform" data-f="">Cancel</button></div></form>` : '';
      const pw = S.pf === 'pw' ? `<form id="pwform" class="m-card"><div class="field"><label for="pc">Current password</label><input class="input" id="pc" name="current" type="password" required autocomplete="current-password"></div>
        <div class="field"><label for="pnw">New password (8+ characters)</label><input class="input" id="pnw" name="next" type="password" required minlength="8" autocomplete="new-password"></div><p class="err" id="perr" role="alert"></p>
        <div class="two"><button class="btn btn-primary btn-lg">Update</button><button type="button" class="btn btn-secondary btn-lg" data-act="pform" data-f="">Cancel</button></div></form>` : '';
      screen(`${head('Profile', 'menu')}<div class="col" style="align-items:center;gap:6px;text-align:center"><span class="avatar" style="width:84px;height:84px;font-size:30px">${esc(initials(m.name))}</span><h2 style="margin:0">${esc(m.name)}</h2><span class="muted sm">Flat ${esc(m.flat)} · ${esc(TYPE[m.resident_type] || '')}</span></div>
        <div class="m-card"><b class="sm">Profile ${pct}% complete</b><div class="pbar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>${pct < 100 ? '<span class="muted xs">Add the missing details below.</span>' : ''}</div>
        <div class="soft-card" style="padding:4px 14px;border-radius:20px">${row('user', 'Name', m.name)}${row('house', 'Flat', m.flat)}${row('identification-badge', 'Resident type', TYPE[m.resident_type] || '')}${row('phone', 'Phone', m.phone)}${row('envelope-simple', 'Email', m.email)}</div>
        ${f || '<button class="btn btn-secondary btn-lg" data-act="pform" data-f="edit">' + ic('pencil-simple') + 'Edit details</button>'}
        <div class="m-card"><h3>Household</h3>${ms.map(x => `<div class="row" style="flex-wrap:nowrap;gap:10px"><span class="avatar blue" style="width:36px;height:36px;font-size:13px">${esc(initials(x.name))}</span><span class="sm">${esc(x.name)} · ${esc(TYPE[x.resident_type] || '')}</span></div>`).join('') || '<span class="muted sm">No other members yet.</span>'}
          <button class="btn btn-secondary btn-lg" data-act="tab" data-tab="household">${ic('users-three')}Manage household</button></div>
        <button class="btn btn-secondary btn-lg" data-act="tab" data-tab="mycard">${ic('identification-card')}My community card</button>
        ${isAdmin() ? `<button class="btn btn-secondary btn-lg" data-act="quick" data-k="settings-sub">${ic('gear-six')}Settings</button>` : ''}
        <button class="btn btn-secondary btn-lg" data-act="quick" data-k="contacts-sub">${ic('address-book')}Who to call</button>
        ${pw || '<button class="btn btn-secondary btn-lg" data-act="pform" data-f="pw">' + ic('lock-key') + 'Change password</button>'}
        <button class="btn btn-primary btn-lg" data-act="logout">${ic('sign-out')}Sign out</button>`);
    },
  };
  // committee: the Requests tab is the assignment queue; reuse the same list/detail screen.
  const SUB = {
    async alerts(tab) {
      const ns = await API.notifications.list();
      screen(`${tab === true ? '<h1 class="am-h1">Alerts</h1>' : head('Alerts', 'home')}${ns.map(n => `<div class="m-card"><span class="sm">${esc(n.message)}</span><span class="muted xs">${n.is_read ? '' : '<span class="tag tag-accent-2">New</span> '}${esc(stamp(n.created_at))}</span></div>`).join('') || '<p class="muted">No alerts.</p>'}`);
      await API.notifications.markRead();
    },
    async 'leases-sub'() {
      const ts = await API.admin.leases();
      screen(`${head('Tenant leases', 'menu')}${ts.map(t => { const li = leaseInfo(t.end_date ? t : null);
        return `<button class="list-row m-card" style="grid-template-columns:44px minmax(0,1fr)" data-act="leaseopen" data-id="${t.user_id}"><span class="avatar light" style="width:44px;height:44px">${esc(initials(t.name))}</span>
          <span class="col" style="gap:2px"><span class="list-title" style="font-size:16px">${esc(t.name)}</span><span class="muted xs">Flat ${esc(t.flat)}</span>
          <span style="align-self:flex-start">${li ? `<span class="tag ${li.left < 60 ? 'tag-accent-2' : 'tag-accent'}">${li.left} days left</span>` : '<span class="tag tag-neutral">No lease on file</span>'}</span></span></button>`; }).join('') || '<p class="callout">No approved tenants yet.</p>'}`);
    },
    async 'lease-edit'() {
      const t = (await API.admin.leases()).find(x => x.user_id === S.leaseId);
      if (!t) return go('home', null, 'leases-sub');
      const f = (id, label, name, val, extra = '') => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" name="${name}" value="${esc(val || '')}" ${extra}></div>`;
      screen(`${head(t.name, 'leases-sub', 'leasesback')}<span class="muted sm">Flat ${esc(t.flat)}</span>
        <form id="leaseform" class="col" data-id="${t.user_id}">${f('ls', 'Lease starts', 'start_date', t.start_date, 'type="date" required')}${f('le', 'Lease ends', 'end_date', t.end_date, 'type="date" required')}
        ${f('lo', 'Flat owner', 'owner_name', t.owner_name, 'maxlength="100"')}${f('lp', 'Owner phone', 'owner_phone', t.owner_phone, 'maxlength="20" inputmode="tel"')}
        ${f('lv', 'Police verified on', 'police_verified_on', t.police_verified_on, 'type="date"')}${f('la', 'Rent agreement', 'agreement', t.agreement, 'maxlength="200"')}${f('lk', 'Parking', 'parking', t.parking, 'maxlength="100"')}
        <button class="btn btn-primary btn-lg">${ic('floppy-disk')}Save lease</button></form>`);
    },
    async 'settings-sub'() {
      const row = (i, t, d, sub) => `<button class="am-list" data-act="quick" data-k="${sub}"><span class="am-li">${ic(i)}</span><span class="col grow" style="gap:0;text-align:left"><b>${t}</b><span class="muted sm">${d}</span></span>${ic('caret-right')}</button>`;
      screen(`${head('Settings', 'menu')}${row('buildings', 'General', 'Society name and type', 'set-general')}${row('shield-check', 'Access control', 'Who can do what', 'set-access')}
        ${row('users-three', 'Users', 'Search, edit, suspend', 'set-users')}${row('toggle-right', 'Features', 'Switch parts of the app on or off', 'set-features')}${row('shield-star', 'Guards', 'Security staff accounts', 'set-guards')}
        ${row('hard-hat', 'Workers', 'Staff, shifts and contacts', 'workers')}${feat('parking') ? row('garage', 'Parking', 'Slots and assignments', 'parking') : ''}`);
    },
    async 'set-general'() {
      const st = await API.admin.settings();
      // Same list as the web settings (admin-settings.js KINDS); a custom type already saved stays as its own option.
      const KINDS = ['Co-operative Housing Society', 'Apartment Owners Association', 'Residential Complex', 'Gated Community'];
      const kind = st.society_kind || SOCIETY.kind, kinds = !kind || KINDS.includes(kind) ? KINDS : [kind, ...KINDS];
      screen(`${head('General', 'settings-sub')}<form id="setform" class="m-card am-form"><div class="field"><label for="sn">Society name</label><input class="input" id="sn" name="society_name" required maxlength="100" value="${esc(st.society_name || SOCIETY.name)}"></div>
        <div class="field"><label for="sk">Society type</label><select class="input" id="sk" name="society_kind">${kinds.map(k => `<option value="${esc(k)}" ${k === kind ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></div><p class="err" id="serr" role="alert"></p><button class="btn btn-primary btn-lg">Save</button></form>`);
    },
    async 'set-access'() {
      const ac = await API.admin.access(); S.set.access = ac; S.set.matrix = JSON.parse(JSON.stringify(ac.matrix || {}));
      const roles = ac.roles || ['owner', 'tenant', 'family'];
      screen(`${head('Access control', 'settings-sub')}<div class="m-card am-form">${(ac.permissions || []).map(p => `<div class="am-perm"><b>${esc(p.label)}</b><div class="am-sws">${roles.map(r => `<div class="col" style="gap:2px;align-items:center"><span class="muted xs">${esc(TYPE[r] || r)}</span>${swBtn(!!(S.set.matrix[r] || {})[p.key], 'mtgl', `data-r="${esc(r)}" data-p="${esc(p.key)}"`, `${p.label}: ${TYPE[r] || r}`)}</div>`).join('')}</div></div>`).join('')}
        <p class="err" id="serr" role="alert"></p><button class="btn btn-primary btn-lg" data-act="accsave">Save access</button></div>`);
    },
    async 'set-features'() {
      const st = await API.admin.settings(); S.set.features = { emergency: true, gate: true, contacts: true, notices: true, parking: true, ...(st.features || {}) };
      const L = { emergency: ['siren', 'Emergency alerts'], gate: ['shield-check', 'Gate passes'], contacts: ['address-book', 'Society contacts'], notices: ['megaphone', 'Notices'], parking: ['garage', 'Vehicles and parking'] };
      screen(`${head('Features', 'settings-sub')}<div class="m-card am-form">${Object.keys(L).map(k => `<div class="am-perm am-frow"><span class="am-li">${ic(L[k][0])}</span><b class="grow">${L[k][1]}</b>${swBtn(S.set.features[k] !== false, 'ftgl', `data-f="${k}"`, L[k][1])}</div>`).join('')}
        <p class="err" id="serr" role="alert"></p><button class="btn btn-primary btn-lg" data-act="featsave">Save features</button></div>`);
    },
    async 'set-users'() {
      S.set.users = await API.admin.allUsers({}); S.set.q = ''; S.set.open = null; S.set.confirm = null; S.set.reset = false;
      screen(`${head('Users', 'settings-sub')}<div class="m-search am-search"><span class="m-search-ic">${ic('magnifying-glass')}</span><input class="input" id="us" type="search" placeholder="Search name, flat or email" autocomplete="off" aria-label="Search users"></div><p class="err" id="serr" role="alert"></p><div id="ulist" class="col" style="gap:12px"></div>`);
      drawUsers();
    },
    async 'set-guards'() {
      S.set.guards = await API.gate.guards(); S.set.gconfirm = null;
      screen(`${head('Guards', 'settings-sub')}<div id="glist" class="col" style="gap:12px"></div><form id="gform" class="m-card am-form"><h3>Add a guard</h3><div class="field"><label for="gn">Name</label><input class="input" id="gn" name="name" required maxlength="100"></div>
        <div class="field"><label for="ge">Email</label><input class="input" id="ge" name="email" type="email" required autocomplete="off"></div><div class="field"><label for="gw">Password (8+)</label><input class="input" id="gw" name="password" type="password" minlength="8" required autocomplete="new-password"></div>
        <p class="err" id="serr" role="alert"></p><button class="btn btn-primary btn-lg">${ic('user-plus')}Add guard</button></form>`);
      drawGuards();
    },
    async 'vendors-sub'() {
      const vs = await API.vendors.list();
      screen(`${head('Vendors', 'menu')}${vs.map(v => `<a class="m-card am-vrow" href="tel:${esc(String(v.phone || '').replace(/[^+\d]/g, ''))}"><span class="am-li">${ic('storefront')}</span><span class="col grow" style="gap:0"><b>${esc(v.name)}</b><span class="muted xs">${esc(catLabel(v.trade))}</span><span class="sm">${esc(v.phone || '')}</span></span></a>`).join('') || '<p class="muted">No vendors yet.</p>'}`);
    },
    async 'audit-sub'() {
      const rows = await API.admin.audit();
      screen(`${head('Audit trail', 'menu')}${rows.map(r => `<div class="m-card" style="gap:2px"><b class="sm">${esc(r.actor || 'System')} · ${esc(r.action)} ${esc(r.entity)}${r.entity_id ? ' #' + esc(r.entity_id) : ''}</b>${r.detail ? `<span class="sm">${esc(r.detail)}</span>` : ''}<span class="muted xs">${esc(stamp(r.created_at))}</span></div>`).join('') || '<p class="muted">Nothing recorded yet.</p>'}`);
    },
    async 'notices-sub'() { const ns = await API.notices.list(); screen(`${head('Notices', 'menu')}${ns.map(noticeCard).join('') || '<p class="muted">No notices.</p>'}`); },
    async 'contacts-sub'() {
      const CONTACTS = (await API.contacts.list().catch(() => [])).map(c => [c.icon || 'phone', c.name, c.role, c.phone || '']);
      screen(`${head('Who to call', 'menu')}${CONTACTS.length ? CONTACTS.map(([i, n, r, p]) => `<a class="member" style="grid-template-columns:48px minmax(0,1fr);text-decoration:none;color:inherit;border-radius:20px" href="tel:${esc(p.replace(/[^+\d]/g, ''))}"><span class="tile lg" style="width:48px;height:48px;border-radius:50%">${ic(i)}</span><span class="col" style="gap:0"><span class="list-title" style="font-size:16px">${esc(n)}</span><span class="muted xs">${esc(r)}</span><span class="sm" style="font-weight:600;color:var(--color-accent-700)">${esc(p)}</span></span></a>`).join('') : '<p class="muted">The committee has not added any contacts yet.</p>'}`);
    },
  };

  // ---------- settings helpers
  const swBtn = (on, act, attrs, label) => `<button type="button" class="am-sw ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-act="${act}" ${attrs}><span class="am-knob"></span><span class="am-st">${on ? 'On' : 'Off'}</span></button>`;
  const setErr = m => { const e = $('#serr'); if (e) e.textContent = m || ''; };
  const trySet = async fn => { setErr(''); try { await fn(); } catch (x) { setErr(x.message); toast(x.message, 'error'); } };
  function drawUsers() {
    const box = $('#ulist'); if (!box) return;
    const q = S.set.q.trim().toLowerCase();
    const us = S.set.users.filter(u => !q || [u.name, u.flat, u.email].some(v => (v || '').toLowerCase().includes(q)));
    box.innerHTML = us.map(u => {
      const o = S.set.open === u.id, sus = u.status === 'suspended';
      const types = ['owner', 'tenant', 'family'].map(t => `<button type="button" class="am-seg ${u.resident_type === t ? 'on' : ''}" data-act="utype" data-id="${u.id}" data-t="${t}">${esc(TYPE[t])}</button>`).join('');
      const more = o ? `<div class="am-more"><div class="am-segs" role="group" aria-label="Resident type">${types}</div>
        <div class="two"><button class="btn btn-secondary" data-act="usus" data-id="${u.id}">${sus ? 'Reactivate' : 'Suspend'}</button><button class="btn btn-secondary" data-act="ureset" data-id="${u.id}">Reset password</button></div>
        ${S.set.reset ? `<div class="am-inline"><input class="input" id="rp" type="text" minlength="8" placeholder="New password (8+)" autocomplete="off" aria-label="New password"><button class="btn btn-primary" data-act="ursave" data-id="${u.id}">Set</button></div>` : ''}
        ${S.set.confirm === u.id ? `<div class="callout col" style="gap:8px"><b class="sm">Remove ${esc(u.name)}? This cannot be undone.</b><div class="two"><button class="btn btn-primary" data-act="urmyes" data-id="${u.id}">Yes, remove</button><button class="btn btn-secondary" data-act="urmno">Keep</button></div></div>` : `<button class="btn btn-secondary" data-act="urmask" data-id="${u.id}">${ic('trash')}Remove</button>`}</div>` : '';
      return `<div class="m-card am-user"><button class="am-urow" data-act="uopen" data-id="${u.id}" aria-expanded="${o}"><span class="avatar light" style="width:44px;height:44px">${esc(initials(u.name))}</span><span class="col grow" style="gap:0;text-align:left"><b>${esc(u.name)}</b><span class="muted xs">${esc(u.flat || '')} · ${esc(TYPE[u.resident_type] || u.role || '')}</span></span><span class="tag ${u.status === 'approved' ? 'tag-accent' : 'tag-accent-2'}">${esc(u.status)}</span></button>${more}</div>`;
    }).join('') || '<p class="muted">No users found.</p>';
  }
  function drawGuards() {
    const box = $('#glist'); if (!box) return;
    box.innerHTML = S.set.guards.map(g => `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:10px"><span class="avatar light" style="width:44px;height:44px">${esc(initials(g.name))}</span><span class="col grow" style="gap:0"><b>${esc(g.name)}</b><span class="muted xs">${esc(g.email || '')}</span></span></div>
      ${S.set.gconfirm === g.id ? `<div class="callout col" style="gap:8px"><b class="sm">Remove ${esc(g.name)}?</b><div class="two"><button class="btn btn-primary" data-act="grmyes" data-id="${g.id}">Yes, remove</button><button class="btn btn-secondary" data-act="grmno">Keep</button></div></div>` : `<button class="btn btn-secondary" data-act="grmask" data-id="${g.id}">${ic('trash')}Remove</button>`}</div>`).join('') || '<p class="muted">No guards yet.</p>';
  }
  const userById = id => S.set.users.find(u => String(u.id) === String(id));

  // ---------- menu
  const menuGroups = () => {
    const adm = isAdmin(), park = feat('parking'), gateOn = feat('gate') && can('gate.pass'), noteOn = feat('notices') && (adm || can('notice.read'));
    return [
      ['Requests and safety', [
        ['list-checks', 'Requests', adm ? 'Assign and resolve' : 'Track your requests', 'requests', true],
        ['plus-circle', 'Raise', 'Report a problem', 'raise', !adm && can('request.create')],
        ['siren', 'Emergency', adm ? 'Active alerts' : 'Send an alert', 'emergency', feat('emergency') && (adm || can('emergency.raise'))],
        ['shield-check', 'Gate', 'Live entries and denials', 'gate', adm && feat('gate')],
        ['package', 'Parcels by card', 'Tap a card, hand over parcels', 'parcels', adm]]],
      ['Community', [
        ['megaphone', 'Notices', 'News from the committee', adm ? 'notices' : 'notices-sub', noteOn],
        ['address-book', 'Contacts', 'Who to call', 'contacts-sub', feat('contacts') && (adm || can('contacts.read'))],
        ['users-three', 'Household', 'Family and tenants', 'household', !adm && can('household.manage') && S.me.resident_type === 'owner'],
        ['currency-inr', 'Rent', S.me.resident_type === 'owner' ? 'Your UPI ID, payments to confirm' : 'Pay rent by UPI, add the receipt', 'rent', !adm && !!(window.HPRent && HPRent.isRentRole(S.me))]]],
      ['Property', [
        ['car', 'Vehicles', adm ? 'Every registered vehicle' : 'Vehicles of your flat', 'vehicles', park && (adm || can('vehicle.manage'))],
        ['garage', 'Parking', adm ? 'Slots and assignments' : 'Your slots', 'parking', park && (adm || can('parking.view'))],
        ['file-text', 'Leases', adm ? 'Tenant leases' : 'Your lease', adm ? 'leases-sub' : 'lease', adm || S.me.resident_type === 'tenant'],
        ['qr-code', 'Gate pass', 'Invite a visitor', 'gatepass', !adm && gateOn]]],
      ['Account', [['user-circle', 'Profile', 'Your details and password', 'profile', true], ['identification-card', adm ? 'My community card' : 'My wallet and card', adm ? 'Freeze, activity' : 'Wallet balance and history, freeze', 'mycard', true], ['question', 'Help', 'How-to guides', 'help', true], ['lifebuoy', 'Report a portal problem', 'Tell IT support', 'support', true]]],
      ['Administration', [
        ['user-check', 'Approvals', 'New residents', 'approvals', adm],
        ['users-three', 'Residents', 'Search, edit, suspend', 'set-users', adm],
        ['hard-hat', 'Workers', 'Staff and shifts', 'workers', adm],
        ['storefront', 'Vendors', 'Contractors', 'vendors-sub', adm],
        ['shield-star', 'Guards', 'Security accounts', 'set-guards', adm],
        ['clock-counter-clockwise', 'Audit trail', 'Who changed what', 'audit-sub', adm],
        ['gear-six', 'Settings', 'Society, access, features', 'settings-sub', adm]]],
    ];
  };

  // ---------- vehicles
  const VT = [['car', 'car', 'Car'], ['bike', 'motorcycle', 'Bike'], ['scooter', 'scooter', 'Scooter'], ['other', 'dots-three-circle', 'Other']];
  const vtInfo = t => VT.find(x => x[0] === t) || VT[3];
  function drawVehicles() {
    const box = $('#vlist'); if (!box) return;
    const q = S.veh.q.trim().toLowerCase();
    const vs = S.veh.list.filter(v => !q || [v.plate, v.flat, v.owner_name, v.make].some(x => (x || '').toLowerCase().includes(q)));
    box.innerHTML = vs.map(v => `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="am-li">${ic(vtInfo(v.type)[1])}</span><span class="col grow" style="gap:2px"><b class="am-plate">${esc(v.plate)}</b>
      <span class="muted xs">${esc([vtInfo(v.type)[2], v.make, v.color].filter(Boolean).join(' · '))}</span>${isAdmin() ? `<span class="sm">Flat ${esc(v.flat)}${v.owner_name ? ' · ' + esc(v.owner_name) : ''}</span>` : ''}${v.sticker ? `<span class="xs">Sticker ${esc(v.sticker)}</span>` : ''}</span></div>
      ${S.veh.confirm === v.id ? `<div class="callout col" style="gap:8px"><b class="sm">Remove ${esc(v.plate)}?</b><div class="two"><button class="btn btn-primary" data-act="vrmyes" data-id="${v.id}">Yes, remove</button><button class="btn btn-secondary" data-act="vrmno">Keep</button></div></div>` : `<button class="btn btn-secondary" data-act="vrmask" data-id="${v.id}">${ic('trash')}Remove</button>`}</div>`).join('') || '<p class="muted">No vehicles found.</p>';
  }

  // ---------- parking
  const vehOpts = flat => {
    const f = (flat || '').trim().toLowerCase(); if (!f) return '<option value="">Choose the flat first</option>';
    const vs = S.pk.vehicles.filter(v => (v.flat || '').toLowerCase() === f);
    return '<option value="">No vehicle</option>' + vs.map(v => `<option value="${v.id}">${esc(v.plate)} (${esc(vtInfo(v.type)[2])})</option>`).join('');
  };
  function drawParking() {
    const d = S.pk.data || {}, sm = d.summary || { total: 0, assigned: 0, free: 0 }, adm = isAdmin(), slots = d.slots || [];
    const stat = (n, l, v) => `<div class="am-stat ${v}"><span class="am-num">${esc(n)}</span><span class="am-t">${esc(l)}</span></div>`;
    const stats = `<div class="am-stats">${stat(sm.total, 'Total slots', 'dk')}${stat(sm.assigned, 'Assigned', 'wh')}${stat(sm.free, 'Free', 'sf')}</div>`;
    let body;
    if (!adm) {
      body = `<h2 class="am-h2">Your slots</h2>${slots.map(x => `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="am-li">${ic('garage')}</span><span class="col grow" style="gap:0"><b>${esc(x.code)}</b><span class="muted xs">${esc([x.level, x.kind].filter(Boolean).join(' · '))}</span>${x.plate ? `<span class="sm">${esc(x.plate)}</span>` : ''}</span></div></div>`).join('') || '<p class="callout">No slot is assigned to your flat yet. Ask the committee.</p>'}`;
    } else {
      const lv = {}; slots.forEach(x => { const k = x.level || 'No level'; (lv[k] = lv[k] || []).push(x); });
      const sel = slots.find(x => x.id === S.pk.sel);
      const form = `<form id="pkform" class="m-card am-form"><h3>Add slots</h3><div class="two"><div class="field"><label for="pkp">Prefix</label><input class="input" id="pkp" name="prefix" maxlength="10" placeholder="B1-" required></div><div class="field"><label for="pkl">Level</label><input class="input" id="pkl" name="level" maxlength="30" placeholder="Basement 1"></div></div>
        <div class="two"><div class="field"><label for="pkf">From number</label><input class="input" id="pkf" name="from" type="number" min="1" max="9999" value="1" required inputmode="numeric"></div><div class="field"><label for="pkc">How many</label><input class="input" id="pkc" name="count" type="number" min="1" max="200" value="10" required inputmode="numeric"></div></div>
        <div class="field"><label for="pkk">Kind</label><select class="input" id="pkk" name="kind"><option value="car">Car</option><option value="bike">Bike</option><option value="visitor">Visitor</option></select></div><p class="err" id="pkerr" role="alert"></p><button class="btn btn-primary btn-lg">${ic('plus-circle')}Add slots</button></form>`;
      const groups = Object.keys(lv).sort().map(k => `<section class="am-sec"><h3 class="am-h3">${esc(k)} <span class="muted xs">${lv[k].filter(x => x.flat).length} of ${lv[k].length} assigned</span></h3><div class="pk-grid">${lv[k].map(x => `<button class="pk-slot ${x.flat ? 'taken' : 'free'} ${sel && sel.id === x.id ? 'sel' : ''}" data-act="pkpick" data-id="${x.id}"><b>${esc(x.code)}</b><span class="xs">${x.flat ? esc(x.flat) : 'Free'}</span></button>`).join('')}</div></section>`).join('') || '<p class="muted">No slots yet. Add some below.</p>';
      const sheet = sel ? `<div class="sheet-back" data-act="pkclose"></div><div class="sheet" role="dialog" aria-label="Slot ${esc(sel.code)}"><h3>Slot ${esc(sel.code)}</h3><span class="muted sm">${esc([sel.level, sel.kind].filter(Boolean).join(' · '))}</span>
        ${sel.flat ? `<div class="callout sm">Assigned to flat <b>${esc(sel.flat)}</b>${sel.plate ? ' · ' + esc(sel.plate) : ''}</div><button class="btn btn-primary btn-lg" data-act="pkfree">${ic('arrow-u-up-left')}Free this slot</button>`
          : `<form id="pkassign" class="col" style="gap:12px"><div class="field"><label for="pkflat">Flat</label><select class="input" id="pkflat" name="flat" required><option value="">${(S.pk.flats || []).length ? 'Choose a flat' : 'No approved residents yet'}</option>${(S.pk.flats || []).map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select></div>
            <div class="field"><label for="pkveh">Vehicle</label><select class="input" id="pkveh" name="vehicle_id">${vehOpts('')}</select></div><p class="err" id="pkaerr" role="alert"></p><button class="btn btn-primary btn-lg">${ic('check-circle')}Assign</button></form>
            ${S.pk.confirm === sel.id ? `<div class="callout col" style="gap:8px"><b class="sm">Delete slot ${esc(sel.code)}?</b><div class="two"><button class="btn btn-primary" data-act="pkdelyes">Yes, delete</button><button class="btn btn-secondary" data-act="pkdelno">Keep</button></div></div>` : `<button class="btn btn-secondary" data-act="pkdelask">${ic('trash')}Delete slot</button>`}`}
        <button class="btn btn-secondary btn-lg" data-act="pkclose">Close</button></div>` : '';
      body = `${groups}${form}${sheet}`;
    }
    screen(`${head('Parking', 'menu')}${stats}${body}`);
  }

  // ---------- workers
  const WR = [['security', 'Security', 'shield-check'], ['housekeeping', 'Housekeeping', 'broom'], ['maintenance', 'Maintenance', 'wrench'], ['gardener', 'Gardener', 'plant'], ['other', 'Other', 'dots-three-circle']];
  function drawWorkers() {
    const L = S.wk.list, ed = S.wk.edit, w = ed && ed !== 'new' ? L.find(x => x.id === ed) || {} : {};
    const form = ed ? `<form id="wkform" class="m-card am-form"><h3>${ed === 'new' ? 'Add a worker' : 'Edit worker'}</h3><div class="field"><label for="wkn">Name</label><input class="input" id="wkn" name="name" required maxlength="100" value="${esc(w.name || '')}"></div>
      <div class="field"><label for="wkr">Role</label><select class="input" id="wkr" name="role">${WR.map(([k, l]) => `<option value="${k}" ${(w.role || 'security') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="two"><div class="field"><label for="wkp">Phone</label><input class="input" id="wkp" name="phone" maxlength="20" inputmode="tel" value="${esc(w.phone || '')}"></div><div class="field"><label for="wks">Shift</label><input class="input" id="wks" name="shift" maxlength="40" placeholder="6am to 2pm" value="${esc(w.shift || '')}"></div></div>
      <div class="field"><label for="wkt">Notes</label><textarea class="input" id="wkt" name="notes" maxlength="300" style="min-height:80px">${esc(w.notes || '')}</textarea></div><p class="err" id="wkerr" role="alert"></p>
      <div class="two"><button class="btn btn-primary btn-lg">Save</button><button type="button" class="btn btn-secondary btn-lg" data-act="wkcancel">Cancel</button></div></form>` : `<button class="btn btn-primary btn-lg" data-act="wkadd">${ic('user-plus')}Add a worker</button>`;
    const groups = [...WR, ['_', 'Unlisted', 'user']].map(([k, l, i]) => {
      const ws = L.filter(x => k === '_' ? !WR.some(r => r[0] === x.role) : x.role === k); if (!ws.length) return '';
      return `<section class="am-sec"><h3 class="am-h3">${esc(l)} <span class="muted xs">${ws.length}</span></h3>${ws.map(x => `<div class="m-card ${x.status === 'inactive' ? 'am-off' : ''}"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="am-li">${ic(i)}</span><span class="col grow" style="gap:2px"><b>${esc(x.name)}</b>
        <span class="muted xs">${esc(x.shift || 'No shift set')}</span>${x.phone ? `<a class="sm" href="tel:${esc(String(x.phone).replace(/[^+\d]/g, ''))}">${esc(x.phone)}</a>` : ''}${x.notes ? `<span class="xs">${esc(x.notes)}</span>` : ''}</span><span class="tag ${x.status === 'inactive' ? 'tag-neutral' : 'tag-accent'}">${x.status === 'inactive' ? 'Inactive' : 'Active'}</span></div>
        ${S.wk.confirm === x.id ? `<div class="callout col" style="gap:8px"><b class="sm">Remove ${esc(x.name)}?</b><div class="two"><button class="btn btn-primary" data-act="wkrmyes" data-id="${x.id}">Yes, remove</button><button class="btn btn-secondary" data-act="wkrmno">Keep</button></div></div>`
          : `<div class="am-acts"><button class="btn btn-secondary" data-act="wkedit" data-id="${x.id}">${ic('pencil-simple')}Edit</button><button class="btn btn-secondary" data-act="wktoggle" data-id="${x.id}">${x.status === 'inactive' ? 'Activate' : 'Set inactive'}</button><button class="btn btn-secondary" data-act="wkrmask" data-id="${x.id}" aria-label="Remove ${esc(x.name)}">${ic('trash')}</button></div>`}</div>`).join('')}</section>`;
    }).join('') || '<p class="muted">No workers yet.</p>';
    screen(`${head('Workers', 'menu')}${form}${groups}`);
  }
  const wkReload = async () => { S.wk.list = await API.admin.workers(); drawWorkers(); };

  // ---------- committee gate overview (no scanner, no code input)
  let ovTimer = null;
  const ovBody = o => {
    const t = o.today || {}, stat = (n, l, v) => `<div class="am-stat ${v}"><span class="am-num">${esc(n == null ? 0 : n)}</span><span class="am-t">${esc(l)}</span></div>`;
    const hrs = Array.from({ length: 24 }, (_, h) => { const r = (o.by_hour || []).find(x => Number(x.hour) === h); return r ? Number(r.n) || 0 : 0; }), mx = Math.max(1, ...hrs);
    const bars = hrs.map((n, h) => `<span class="ov-bar" title="${h}:00 · ${n}"><i class="ov-fill" style="height:${Math.round(n / mx * 100)}%"></i><em>${h % 6 === 0 ? h : ''}</em></span>`).join('');
    const rows = (o.recent || []).map(r => { const ok = r.result === 'allowed'; return `<div class="m-card ov-row"><div class="row" style="flex-wrap:nowrap;justify-content:space-between;gap:8px"><b>${esc(r.subject || 'Unknown')}</b><span class="chip ${ok ? 'chip-ok' : 'chip-no'}">${ok ? 'ALLOWED' : 'DENIED'}</span></div>
      <span class="muted xs">${esc(stamp(r.created_at))}${r.flat ? ' · Flat ' + esc(r.flat) : ''}${r.guard_name ? ' · ' + esc(r.guard_name) : ''}</span>${!ok && r.reason ? `<span class="sm">${esc(reasonText(r.reason))}</span>` : ''}</div>`; }).join('') || '<p class="muted">No scans yet today.</p>';
    return `<div class="am-stats">${stat(t.allowed, 'Admitted today', 'dk')}${stat(t.denied, 'Denied today', 'sf')}${stat(t.visitors, 'Visitors', 'wh')}${stat(t.residents, 'Residents', 'wh')}${stat(o.active_passes, 'Active passes', 'sf')}${o.inside != null ? stat(o.inside, 'Inside now', 'wh') : ''}</div>
      <div class="m-card"><h3>Entries by hour</h3><div class="ov-chart" role="img" aria-label="Entries by hour of day">${bars}</div></div><h3>Recent scans</h3>${rows}`;
  };
  async function gateOverview() {
    const o = await API.gate.overview();
    screen(`${head('Gate', 'menu')}<span class="muted sm">Live overview, refreshes every few seconds</span><div id="ovbody" class="col" style="gap:16px">${ovBody(o)}</div>`);
    clearInterval(ovTimer);
    ovTimer = setInterval(async () => {
      const b = $('#ovbody'); if (!b || S.tab !== 'gate' || S.sub || document.hidden) { if (!b) clearInterval(ovTimer); return; }
      try { b.innerHTML = ovBody(await API.gate.overview()); } catch { /* keep last */ }
    }, 5000);
  }

  // ---------- native helpers (Capacitor app only; plain browsers fall back)
  const CAP = window.Capacitor, NATIVE = !!(CAP && CAP.isNativePlatform && CAP.isNativePlatform());
  const MLK = NATIVE && CAP.Plugins && CAP.Plugins.BarcodeScanner;
  const NFC = NATIVE && CAP.Plugins && CAP.Plugins.SahyadriNfc;
  let nfcBusy = false, nfcWriteText = null;
  const NFC_ERR = { disabled: 'NFC is switched off. Turn it on in phone settings.', unsupported: 'This phone has no NFC.', write_failed: 'Could not write. Hold the tag steady, or it may be read-only, too small or an unsupported type.', read_failed: 'Could not read that tag. Hold it steady and try again.', cancelled: '' };
  // draws the NFC button for 'read' (guard) or 'write' (resident) into box; shows a hint when NFC is unsupported
  async function nfcSlot(box, mode, text) {
    if (!box) return;
    const hint = t => { box.innerHTML = `<p class="muted sm" style="margin:0">${t}</p>`; };
    if (!NFC) return hint('NFC tap is available in the Android app.');
    let a; try { a = await NFC.isAvailable(); } catch { return hint('NFC is not available.'); }
    if (!a.supported) return hint('This phone has no NFC.');
    nfcWriteText = text || null;
    box.innerHTML = mode === 'read'
      ? `<button class="btn btn-secondary btn-lg" data-act="nfcread">${ic('contactless-payment')}Tap to read</button>`
      : `<button class="btn btn-secondary btn-lg" data-act="nfcwrite">${ic('contactless-payment')}Write to NFC tag</button>`;
    if (!a.enabled) box.insertAdjacentHTML('beforeend', '<p class="muted xs" style="margin:0">NFC is switched off. Turn it on in phone settings.</p>');
  }
  async function nfcRun(btn, fn) {
    if (nfcBusy) { try { await NFC.cancel(); } catch { /* ignore */ } return; }
    nfcBusy = true; const old = btn.innerHTML; btn.innerHTML = `${ic('x-circle')}Hold tag to phone. Tap to cancel`;
    try { await fn(); } catch (x) { const m = NFC_ERR[x && (x.message || x.code)]; if (m === undefined) toast('NFC failed. Try again.', 'error'); else if (m) toast(m, 'error'); }
    finally { nfcBusy = false; if (btn.isConnected) btn.innerHTML = old; }
  }
  async function nativeScan() {
    try {
      let p = await MLK.checkPermissions();
      if (p.camera !== 'granted') p = await MLK.requestPermissions();
      if (p.camera !== 'granted') return toast('Camera permission is needed to scan. Allow it in app settings, or type the code.', 'error');
      const r = await MLK.scan({ formats: ['QrCode'] });
      const v = r && r.barcodes && r.barcodes[0] && r.barcodes[0].rawValue;
      if (v) doVerify({ token: v });
    } catch (x) {
      if (/cancel/i.test(String(x && x.message))) return;
      if (navigator.mediaDevices && window.BarcodeDetector) return startScan();
      toast('Scanner not available. Type the code instead.', 'error');
    }
  }

  // ---------- community card reading: the Capacitor app's NFC (tag UID as `serial`), Web NFC in Chrome on Android, or a typed box
  // (a USB or the Windows card reader types into it). Card numbers follow nfc.js normSerial: upper-case hex, separators dropped.
  // A phone pass token (docs/nfc-api.md "Phone as a card") passes through unchanged; the server accepts it in `serial`.
  const normSerial = s => { const v = String(s || '').toUpperCase().replace(/[\s:.\-]/g, ''); return HP.phonePass(v) || (/^[0-9A-F]*$/.test(v) ? v : ''); };
  const WEBNFC = !NATIVE && 'NDEFReader' in window;
  const inr = n => '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  // Credit (the maintenance account) is no longer a payment (2026-12-05); 'account' stays only as a label for older history.
  const PAYS = [['cash', 'Cash'], ['upi', 'UPI'], ['wallet', 'Wallet']];
  const payLabel = k => (k === 'account' ? 'Maintenance account' : (PAYS.find(x => x[0] === k) || [k, String(k || '').toUpperCase()])[1]);
  const TX_KIND = { topup: 'Top-up', shop: 'Tuck shop', laundry: 'Laundry', refund: 'Refund', adjust: 'Adjustment' };
  const TX_ICON = { topup: 'hand-coins', shop: 'shopping-bag', laundry: 't-shirt', refund: 'arrow-counter-clockwise', adjust: 'receipt' };
  const cwRow = (icon, title, sub, at, amount, signed) => `<div class="cw-row"><span class="am-li">${ic(icon)}</span><span class="col grow" style="gap:0;min-width:0"><b class="sm">${esc(title || '')}</b>${sub ? `<span class="muted xs">${esc(sub)}</span>` : ''}<span class="muted xs">${esc(stamp(at))}</span></span>${amount == null ? '' : `<b class="cw-amt ${signed ? (Number(amount) < 0 ? 'out' : 'in') : ''}">${signed ? (Number(amount) < 0 ? '−' : '+') : ''}${esc(inr(Math.abs(Number(amount))))}</b>`}</div>`;
  const cwStat = (n, l, v) => `<div class="am-stat ${v}"><span class="am-num">${esc(n)}</span><span class="am-t">${esc(l)}</span></div>`;
  const cardErrBox = m => (m ? `<p class="err" role="alert">${esc(m)}</p>` : '');
  const cardBox = p => `<div class="m-card col cw-read" style="gap:12px"><span class="cw-ic">${ic('contactless-payment')}</span><b style="text-align:center">Tap the community card</b>
    ${NFC ? `<button class="btn btn-primary btn-lg" data-act="cardnative" data-p="${p}">${ic('contactless-payment')}Read card</button>` : WEBNFC ? `<button class="btn btn-primary btn-lg" data-act="cardweb" data-p="${p}">${WEB_LABEL()}</button>` : '<span class="muted sm" style="text-align:center">Type the card number, or let a USB card reader type it.</span>'}
    <form class="col" id="cardform" data-p="${p}" style="gap:8px"><div class="field"><label for="cardin">Card number</label><input class="input" id="cardin" name="serial" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="60" placeholder="04A1B2C3"${NFC || WEBNFC ? '' : ' autofocus'}></div><button class="btn btn-secondary btn-lg">${ic('magnifying-glass')}Look up</button></form></div>`;
  const focusCard = () => { const i = $('#cardin'); if (i && !NFC && !WEBNFC) i.focus(); };
  const holderCard = (h, extra) => `<div class="m-card cw-holder"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="avatar" style="width:52px;height:52px">${esc(initials(h.name))}</span><span class="col grow" style="gap:2px;min-width:0"><b class="list-title" style="font-size:18px">${esc(h.name)}</b><span class="muted sm">${h.flat ? 'Flat ' + esc(h.flat) : esc(h.role || '')}</span></span>${h.frozen ? '<span class="tag tag-accent-2">Frozen</span>' : ''}</div>${extra || ''}</div>`;
  let webScan = null; // AbortController of the running Web NFC scan
  const WEB_LABEL = () => `${ic('contactless-payment')}Read card with NFC`;
  const stopWebNfc = () => { if (webScan) { try { webScan.abort(); } catch { /* ignore */ } webScan = null; } };
  async function webNfcRead(btn, p) {
    if (webScan) { stopWebNfc(); btn.innerHTML = WEB_LABEL(); return; }
    const ctl = new AbortController(); webScan = ctl;
    try {
      const reader = new window.NDEFReader();
      reader.onreading = e => {
        if (webScan !== ctl) return;
        stopWebNfc(); if (btn.isConnected) btn.innerHTML = WEB_LABEL();
        const s = normSerial(HP.nfcValue(e));
        if (!s) return toast('Could not read that card. Hold it still and try again.', 'error');
        guard(() => onCard(p, s))();
      };
      reader.onreadingerror = () => toast('Could not read that card. Hold it still and try again.', 'error');
      await reader.scan({ signal: ctl.signal });
      if (webScan === ctl) btn.innerHTML = `${ic('x-circle')}Hold the card to the back of the phone. Tap to stop`;
    } catch (x) {
      if (webScan === ctl) webScan = null;
      if (btn.isConnected) btn.innerHTML = WEB_LABEL();
      if (x && x.name === 'AbortError') return;
      toast(x && x.name === 'NotAllowedError' ? 'Allow NFC for this site to read cards, or type the card number.' : 'NFC is not available here. Type the card number.', 'error');
    }
  }
  // a card was read or typed: p is 'counter' (shop, laundry) or 'parcel' (guard, committee)
  async function onCard(p, raw) {
    const serial = normSerial(raw), bad = serial.length < 4 || serial.length > 40 ? 'Tap the card, or type its number (4 to 40 hex characters).' : '';
    if (p === 'issue') {
      const I = S.iss || {}; I.err = bad;
      if (!bad) {
        try {
          if (I.approve) { await API.admin.decide(I.id, 'approve'); I.approve = false; }
          await api('POST', `/api/admin/users/${I.id}/card`, { serial });
          toast(`Card ${serial} issued to ${I.name}`); S.iss = null; S.tab = 'approvals'; return render();
        } catch (x) { I.err = x.message; }
      }
      return render();
    }
    if (p === 'counter') {
      const C = S.ct; C.err = bad; C.done = null; C.holder = null;
      if (!bad) {
        try {
          const h = await api('POST', '/api/card/lookup', { serial });
          if (h.role !== 'resident' || !h.flat) C.err = `${h.name} is not a resident. Only a resident's card can buy here.`;
          else if (h.frozen) C.err = 'This card is frozen. Its owner can unfreeze it under Profile > My community card.';
          else { C.holder = h; C.serial = serial; C.cart = {}; C.pay = 'cash'; }
        } catch (x) { C.err = x.message; }
      }
      return drawCounter();
    }
    const P = S.pc; P.err = bad; P.holder = null; P.list = [];
    if (!bad) {
      try {
        const [h, list] = await Promise.all([api('POST', '/api/card/lookup', { serial }), api('GET', '/api/parcels/card/' + encodeURIComponent(serial))]);
        P.holder = h; P.serial = serial; P.list = Array.isArray(list) ? list : (list && list.parcels) || [];
      } catch (x) { P.err = x.message; }
    }
    drawParcels();
  }
  const ctName = it => it.name || it.item || '';
  const ctTotal = () => Math.round(S.ct.items.reduce((t, it) => t + (S.ct.cart[it.id] || 0) * (Number(it.price) || 0), 0) * 100) / 100;
  function drawCounter() {
    const box = $('#ctbody'); if (!box) return;
    const C = S.ct, h = C.holder, shop = S.me.role === 'shop';
    const done = C.done ? `<div class="callout col cw-done" role="status" style="gap:4px"><b>${ic('check-circle')} ${esc(inr(C.done.total))} from ${esc(C.done.name || '')}${C.done.flat ? ', Flat ' + esc(C.done.flat) : ''}</b><span class="sm">${esc(payLabel(C.done.payment))}${C.done.id ? ' · order #' + esc(C.done.id) : ''}</span></div>` : '';
    if (!h) { box.innerHTML = `${done}${cardBox('counter')}${cardErrBox(C.err)}`; focusCard(); return; }
    const w = h.wallet, cr = h.credit, total = ctTotal();
    const money = w || cr ? `<div class="am-stats">${w ? cwStat(inr(w.balance), 'Wallet', 'dk') : ''}${cr ? cwStat(inr(cr.used) + (cr.limit != null ? ' of ' + inr(cr.limit) : ''), 'On account', 'wh') : ''}</div>` : '';
    const items = C.items.filter(it => it.active !== false && (!shop || Number(it.stock) > 0 || C.cart[it.id]));
    const rows = items.map(it => {
      const n = C.cart[it.id] || 0, nm = ctName(it);
      return `<div class="cw-line ${n ? 'on' : ''}"><span class="col grow" style="gap:0;min-width:0"><b>${esc(nm)}</b><span class="muted xs">${esc(inr(it.price))}${it.unit ? ' / ' + esc(it.unit) : ''}${shop ? ' · ' + esc(it.stock) + ' left' : ''}</span></span>
        <button class="btn btn-secondary btn-icon" data-act="ctqty" data-id="${esc(it.id)}" data-d="-1" aria-label="One less ${esc(nm)}" ${n ? '' : 'disabled'}>${ic('minus')}</button><b class="cw-qty">${n}</b>
        <button class="btn btn-secondary btn-icon" data-act="ctqty" data-id="${esc(it.id)}" data-d="1" aria-label="One more ${esc(nm)}" ${shop && n >= Number(it.stock) ? 'disabled' : ''}>${ic('plus')}</button></div>`;
    }).join('') || `<p class="muted">${shop ? 'Nothing in stock.' : 'No laundry rates yet.'}</p>`;
    const pays = PAYS.map(([k, l]) => `<button type="button" class="am-seg ${C.pay === k ? 'on' : ''}" data-act="ctpaykind" data-k="${k}" aria-pressed="${C.pay === k}" ${k === 'wallet' && !w ? 'disabled' : ''}>${l}</button>`).join('');
    const short = C.pay === 'wallet' && w && total > Number(w.balance);
    box.innerHTML = `${holderCard(h, money)}<button class="btn btn-secondary" data-act="ctclear">${ic('arrow-counter-clockwise')}Next customer</button>
      <h2 class="am-h2">${shop ? 'Items' : 'Clothes handed over'}</h2><div class="m-card col" style="gap:8px">${rows}</div>
      <div class="m-card col"><div class="row" style="justify-content:space-between;flex-wrap:nowrap"><b>Total</b><b class="cw-total">${esc(inr(total))}</b></div>
      <div class="am-segs cw-pays" role="group" aria-label="Payment">${pays}</div>
      ${short ? `<p class="callout sm" style="margin:0">Wallet balance is ${esc(inr(w.balance))}. Choose another way, or the resident tops up with the committee.</p>` : ''}${cardErrBox(C.err)}
      <button class="btn btn-primary btn-lg" data-act="ctpay" ${total > 0 && !short ? '' : 'disabled'}>${ic('check-circle')}${shop ? 'Sell' : 'Hand over'} for ${esc(inr(total))}</button></div>`;
  }
  function drawParcels() {
    const box = $('#pcbody'); if (!box) return;
    const P = S.pc, h = P.holder;
    if (!h) { box.innerHTML = `${cardBox('parcel')}${cardErrBox(P.err)}`; focusCard(); return; }
    const rows = P.list.map(x => `<div class="m-card"><div class="row" style="flex-wrap:nowrap;gap:12px"><span class="am-li">${ic('package')}</span><span class="col grow" style="gap:0;min-width:0"><b>${esc(x.carrier || 'Parcel')}</b><span class="muted xs">#${esc(x.id)}${x.flat ? ' · Flat ' + esc(x.flat) : ''} · ${esc(stamp(x.created_at))}</span>${x.note ? `<span class="sm">${esc(x.note)}</span>` : ''}</span></div>
      <button class="btn btn-primary btn-lg" data-act="pccollect" data-id="${esc(x.id)}">${ic('hand-arrow-down')}Hand over to ${esc(firstName(h.name))}</button></div>`).join('') || '<p class="callout" style="margin:0">No parcels waiting for this flat.</p>';
    box.innerHTML = `${holderCard(h)}${cardErrBox(P.err)}<h2 class="am-h2">Waiting parcels</h2>${rows}<button class="btn btn-secondary btn-lg" data-act="pcclear">${ic('arrow-counter-clockwise')}Next card</button>`;
  }

  // ---------- gate helpers
  const gpTag = st => `<span class="tag ${st === 'active' ? 'tag-accent' : 'tag-neutral'}">${esc({ active: 'Active', used: 'Used', cancelled: 'Cancelled', expired: 'Expired' }[st] || st)}</span>`;
  const REASONS = { expired: 'This pass has expired.', used: 'This pass was already used.', cancelled: 'This pass was cancelled by the resident.', not_found: 'Code not recognised.', unknown: 'Code not recognised.', invalid: 'Code not recognised.', not_yet_valid: 'This pass is not valid yet.', inactive: 'This resident is not active.' };
  const reasonText = r => REASONS[r] || (r ? String(r).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Not allowed.');
  let resTimer = null, cam = null;
  function showRes(r, quiet) {
    const box = $('#gres'); if (!box) return;
    const ok = r.result === 'allowed';
    box.innerHTML = `<div class="gate-res ${ok ? 'ok' : 'no'}" role="status"><b class="gate-big">${ok ? 'ALLOWED' : 'DENIED'}</b>${ok
      ? `<span class="gate-name">${esc(r.name || '')}</span><span>${r.flat ? 'Flat ' + esc(r.flat) : ''}</span>${r.purpose ? `<span>${esc(r.purpose)}</span>` : ''}${r.kind === 'resident' ? '<span>Resident</span>' : ''}`
      : `<span class="gate-name">${esc(reasonText(r.reason))}</span>${r.name ? `<span>${esc(r.name)}${r.flat ? ', Flat ' + esc(r.flat) : ''}</span>` : ''}`}</div>`;
    if (!quiet && navigator.vibrate) { try { navigator.vibrate(ok ? 150 : [120, 80, 120]); } catch { /* ignore */ } }
    clearTimeout(resTimer);
    resTimer = setTimeout(() => { S.gRes = null; const b = $('#gres'); if (b) b.innerHTML = ''; const i = $('#gcode'); if (i) i.focus(); }, 8000);
  }
  async function doVerify(body) {
    let r;
    try { r = await API.gate.verify(body); } catch (x) { r = { result: 'denied', reason: x.message }; }
    S.gRes = r; showRes(r);
    const i = $('#gcode'); if (i) { i.value = ''; i.focus(); }
  }
  function stopScan() {
    clearInterval(ovTimer); stopWebNfc();
    if (!cam) return;
    clearTimeout(cam.t); if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
    cam = null; const b = $('#gcam'); if (b) b.innerHTML = '';
  }
  async function startScan() {
    if (cam) return stopScan();
    const box = $('#gcam'); if (!box) return;
    const me = cam = { stream: null, t: 0 };
    try {
      me.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (cam !== me) return me.stream.getTracks().forEach(t => t.stop());
      const v = document.createElement('video'); v.setAttribute('playsinline', ''); v.muted = true; v.className = 'gate-cam'; v.srcObject = me.stream; box.appendChild(v); await v.play();
      const det = new BarcodeDetector({ formats: ['qr_code'] });
      const tick = async () => {
        if (cam !== me) return;
        try { const f = await det.detect(v); if (f.length && f[0].rawValue) { stopScan(); return doVerify({ token: f[0].rawValue }); } } catch { /* keep scanning */ }
        if (cam === me) me.t = setTimeout(tick, 250);
      };
      tick();
    } catch { stopScan(); toast('Camera not available. Type the code instead.', 'error'); }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });

  // ---------- events
  const flipSw = (el, on) => { el.classList.toggle('on', on); el.setAttribute('aria-checked', String(on)); el.querySelector('.am-st').textContent = on ? 'On' : 'Off'; };
  const ACT = {
    gscan: () => (MLK ? nativeScan() : startScan()),
    nfcread: el => nfcRun(el, async () => { const r = await NFC.read(); const t = (r && r.text || '').trim(); if (!t) return toast(r && r.ndef_error ? NFC_ERR.read_failed : 'That tag is empty.', 'error'); await doVerify({ token: t }); }),
    cardnative: el => nfcRun(el, async () => { const r = await NFC.read(); const s = normSerial(r && r.serial); if (!s) return toast('Could not read that card. Hold it still and try again.', 'error'); await onCard(el.dataset.p, s); }),
    cardweb: el => webNfcRead(el, el.dataset.p),
    ctqty: el => { const C = S.ct, id = el.dataset.id, it = C.items.find(x => String(x.id) === id); if (!it) return; const n = Math.max(0, (C.cart[id] || 0) + Number(el.dataset.d)); C.cart[id] = S.me.role === 'shop' ? Math.min(n, Number(it.stock) || 0) : n; C.err = ''; drawCounter(); },
    ctpaykind: el => { S.ct.pay = el.dataset.k; S.ct.err = ''; drawCounter(); },
    ctclear: () => { Object.assign(S.ct, { holder: null, serial: '', cart: {}, pay: 'cash', err: '', done: null }); drawCounter(); },
    ctpay: async el => {
      const C = S.ct, shop = S.me.role === 'shop'; if (C.busy || !C.holder) return;
      const lines = Object.entries(C.cart).filter(([, n]) => n > 0).map(([id, qty]) => ({ id: Number(id), qty }));
      if (!lines.length) return toast('Add at least one item', 'error');
      C.busy = true; el.disabled = true; C.err = '';
      try {
        const r = shop ? await api('POST', '/api/shop/counter', { serial: C.serial, items: lines, payment: C.pay })
          : await api('POST', '/api/laundry/counter', { serial: C.serial, lines: lines.map(l => ({ item: l.id, id: l.id, qty: l.qty })), payment: C.pay });
        C.done = { id: r.id, total: r.total != null ? r.total : ctTotal(), payment: r.payment || C.pay, name: r.name || C.holder.name, flat: r.flat || C.holder.flat };
        toast(`${inr(C.done.total)} paid by ${payLabel(C.done.payment)}`);
        Object.assign(C, { holder: null, serial: '', cart: {}, pay: 'cash' });
        if (shop) C.items = await api('GET', '/api/shop/items').catch(() => C.items);
      } catch (x) { C.err = x.message; } finally { C.busy = false; }
      drawCounter();
    },
    pcclear: () => { Object.assign(S.pc, { holder: null, serial: '', list: [], err: '' }); drawParcels(); },
    pccollect: async el => {
      const P = S.pc; el.disabled = true; P.err = '';
      try { await api('POST', `/api/parcels/${encodeURIComponent(el.dataset.id)}/collect`, { serial: P.serial }); P.list = P.list.filter(x => String(x.id) !== el.dataset.id); toast(`Parcel handed to ${P.holder.name}`); } catch (x) { P.err = x.message; }
      drawParcels();
    },
    mcask: () => { S.mc.confirm = true; render(); },
    mcno: () => { S.mc.confirm = false; render(); },
    mcyes: async el => { const r = await api('POST', '/api/me/card/freeze', { frozen: el.dataset.f === '1' }); S.mc.confirm = false; toast(r && r.frozen ? 'Card frozen. Nobody can use it until you unfreeze it.' : 'Card unfrozen'); render(); },
    nfcwrite: el => nfcRun(el, async () => { if (!nfcWriteText) return; await NFC.write({ text: nfcWriteText }); toast('Written to NFC tag'); }),
    catgo: el => { if (isAdmin()) return go('requests'); S.cat = el.dataset.c; go('raise'); },
    vtype: el => { S.veh.type = el.dataset.t; document.querySelectorAll('[data-act=vtype]').forEach(b => b.classList.toggle('on', b === el)); },
    vrmask: el => { S.veh.confirm = Number(el.dataset.id); drawVehicles(); },
    vrmno: () => { S.veh.confirm = null; drawVehicles(); },
    vrmyes: el => trySet(async () => { await API.vehicles.remove(el.dataset.id); S.veh.list = S.veh.list.filter(v => String(v.id) !== el.dataset.id); S.veh.confirm = null; toast('Vehicle removed'); drawVehicles(); }),
    pkpick: el => { S.pk.sel = Number(el.dataset.id); S.pk.confirm = null; drawParking(); },
    pkclose: () => { S.pk.sel = null; S.pk.confirm = null; drawParking(); },
    pkfree: () => trySet(async () => { await API.parking.free(S.pk.sel); S.pk.sel = null; toast('Slot freed'); render(); }),
    pkdelask: () => { S.pk.confirm = S.pk.sel; drawParking(); },
    pkdelno: () => { S.pk.confirm = null; drawParking(); },
    pkdelyes: () => trySet(async () => { await API.parking.removeSlot(S.pk.sel); S.pk.sel = null; S.pk.confirm = null; toast('Slot deleted'); render(); }),
    wkadd: () => { S.wk.edit = 'new'; drawWorkers(); },
    wkedit: el => { S.wk.edit = Number(el.dataset.id); drawWorkers(); window.scrollTo(0, 0); },
    wkcancel: () => { S.wk.edit = null; drawWorkers(); },
    wktoggle: el => trySet(async () => { const w = S.wk.list.find(x => String(x.id) === el.dataset.id); await API.admin.updateWorker(w.id, { name: w.name, role: w.role, phone: w.phone, shift: w.shift, notes: w.notes, status: w.status === 'inactive' ? 'active' : 'inactive' }); await wkReload(); }),
    wkrmask: el => { S.wk.confirm = Number(el.dataset.id); drawWorkers(); },
    wkrmno: () => { S.wk.confirm = null; drawWorkers(); },
    wkrmyes: el => trySet(async () => { await API.admin.removeWorker(el.dataset.id); S.wk.confirm = null; toast('Worker removed'); await wkReload(); }),
    mtgl: el => { const m = S.set.matrix, r = el.dataset.r, p = el.dataset.p; m[r] = m[r] || {}; m[r][p] = !m[r][p]; flipSw(el, m[r][p]); },
    ftgl: el => { const f = el.dataset.f; S.set.features[f] = S.set.features[f] === false; flipSw(el, S.set.features[f]); },
    accsave: () => trySet(async () => { await API.admin.setAccess(S.set.matrix); toast('Access saved'); }),
    featsave: () => trySet(async () => { await API.admin.setSettings({ features: S.set.features }); S.me.features = { ...(S.me.features || {}), ...S.set.features }; toast('Features saved'); }),
    uopen: el => { const id = Number(el.dataset.id); S.set.open = S.set.open === id ? null : id; S.set.confirm = null; S.set.reset = false; drawUsers(); },
    utype: el => trySet(async () => { await API.admin.patchUser(el.dataset.id, { resident_type: el.dataset.t }); userById(el.dataset.id).resident_type = el.dataset.t; toast('Type changed'); drawUsers(); }),
    usus: el => trySet(async () => { const u = userById(el.dataset.id), st = u.status === 'suspended' ? 'approved' : 'suspended'; await API.admin.patchUser(u.id, { status: st }); u.status = st; toast(st === 'suspended' ? 'Suspended' : 'Reactivated'); drawUsers(); }),
    ureset: () => { S.set.reset = !S.set.reset; drawUsers(); const i = $('#rp'); if (i) i.focus(); },
    ursave: el => trySet(async () => { const v = ($('#rp') || {}).value || ''; if (v.length < 8) throw new Error('Password must be at least 8 characters.'); await API.admin.resetPassword(el.dataset.id, v); S.set.reset = false; toast('Password reset'); drawUsers(); }),
    urmask: el => { S.set.confirm = Number(el.dataset.id); drawUsers(); },
    urmno: () => { S.set.confirm = null; drawUsers(); },
    urmyes: el => trySet(async () => { await API.admin.removeUser(el.dataset.id); S.set.users = S.set.users.filter(u => String(u.id) !== el.dataset.id); S.set.open = null; S.set.confirm = null; toast('User removed'); drawUsers(); }),
    grmask: el => { S.set.gconfirm = Number(el.dataset.id); drawGuards(); },
    grmno: () => { S.set.gconfirm = null; drawGuards(); },
    grmyes: el => trySet(async () => { await API.gate.removeGuard(el.dataset.id); S.set.guards = S.set.guards.filter(g => String(g.id) !== el.dataset.id); S.set.gconfirm = null; toast('Guard removed'); drawGuards(); }),
    gpopen: el => { const p = (S.gp.list || []).find(x => String(x.id) === el.dataset.id); if (p) { S.gp.view = p; S.gp.confirm = null; render(); window.scrollTo(0, 0); } },
    gpclose: () => { S.gp.view = null; S.gp.confirm = null; render(); },
    gpcancelask: () => { S.gp.confirm = 'cancel'; render(); },
    gprotask: () => { S.gp.confirm = 'rotate'; render(); },
    gpno: () => { S.gp.confirm = null; render(); },
    gpcancelyes: async () => { await API.gate.cancel(S.gp.view.id); S.gp.view = { ...S.gp.view, status: 'cancelled' }; S.gp.confirm = null; toast('Pass cancelled'); render(); },
    gprotyes: async () => { await API.gate.rotate(); S.gp.confirm = null; toast('Your gate QR was reset'); render(); },
    gpshare: async () => {
      const v = S.gp.view, text = `Gate pass for ${v.visitor_name} at ${SOCIETY.name}, Flat ${S.me.flat}. Code ${v.code}. Valid until ${stamp(v.valid_until)}.`;
      if (navigator.share) { try { await navigator.share({ title: 'Gate pass', text }); } catch { /* cancelled */ } return; }
      try { await navigator.clipboard.writeText(text); toast('Pass details copied'); } catch { toast('Could not copy. Read the code out instead.', 'error'); }
    },
    tab: el => el.dataset.tab === 'settings-sub' ? go('home', null, 'settings-sub') : (el.dataset.tab === 'alerts' && isAdmin() ? go(S.tab, null, 'alerts') : go(el.dataset.tab)),
    emgpick: el => { S.sheet = el.dataset.k; S.note = ''; render(); },
    emgcancel: () => { S.sheet = null; S.note = ''; render(); },
    emgresolve: async el => { await API.emergencies.resolve(el.dataset.id); toast('Marked resolved'); render(); },
    pform: el => { S.pf = el.dataset.f || null; render(); },
    quick: el => (el.dataset.k.endsWith('-sub') || el.dataset.k.startsWith('set-') ? go('home', null, el.dataset.k) : go(el.dataset.k)),
    leaseopen: el => { S.leaseId = Number(el.dataset.id); go('home', null, 'lease-edit'); },
    leasesback: () => go('home', null, 'leases-sub'),
    open: el => go('requests', Number(el.dataset.id)),
    mreqmore: () => { S.reqLimit = (S.reqLimit || 6) + 6; render(); },
    mreqpast: () => { S.showPast = !S.showPast; render(); },
    logout: async () => { await API.auth.logout(); S.me = null; S.mode = 'login'; S.tab = 'home'; S.sub = null; S.pf = null; S.sheet = null; render(); },
    mode: el => { if (el && el.getAttribute('role') === 'tab' && el.classList.contains('on')) return; S.mode = S.mode === 'login' ? 'join' : 'login'; render(); },
    pwtoggle: el => { const i = document.getElementById('pw'); if (!i) return; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; el.setAttribute('aria-pressed', String(show)); el.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); el.innerHTML = ic(show ? 'eye-slash' : 'eye'); i.focus(); },
    regtype: el => { const was = S.regType; S.regType = el.dataset.t; document.querySelectorAll('[data-act=regtype]').forEach(b => b.classList.toggle('on', b === el)); if ((was === 'owner') !== (S.regType === 'owner')) syncFlat(); },
    rtype: el => { S.rtype = el.dataset.t; document.querySelectorAll('[data-act=rtype]').forEach(b => b.classList.toggle('on', b === el)); },
    cat: el => { S.cat = el.dataset.c; document.querySelectorAll('[data-act=cat]').forEach(b => { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', b === el); }); },
    rate: async el => { await API.requests.rate(S.selId, Number(el.dataset.n)); toast('Thank you. Request closed.'); render(); },
    assign: async el => { const v = $('#vs').value, s = $('#ss') ? $('#ss').value : ''; if (!v && !s) return toast('Choose a service provider and a staff member', 'error');
      if (v && Number(v) !== Number(el.dataset.v || 0)) await API.requests.assign(el.dataset.id, Number(v));
      if (s && Number(s) !== Number(el.dataset.s || 0)) await RAPI.requests.assignStaff(el.dataset.id, Number(s));
      toast('Assigned'); render(); },
    move: async el => { await API.requests.setStatus(el.dataset.id, el.dataset.s); toast(el.dataset.s === 'closed' ? 'Marked resolved' : 'Work started'); render(); },
    issuecard: el => { S.iss = { id: Number(el.dataset.id), name: el.dataset.name, approve: el.dataset.approve === '1', err: '' }; S.tab = 'issuecard'; render(); },
    decide: async el => { await API.admin.decide(el.dataset.id, el.dataset.d); toast(el.dataset.d === 'approve' ? 'Approved' : 'Rejected'); render(); },
    mjaccept: async el => { await RAPI.staff.accept(el.dataset.id); toast('Job taken up'); render(); },
    mjform: el => { S.mj.form = { id: Number(el.dataset.id), kind: el.dataset.k }; render(); },
    mjclose: () => { S.mj.form = null; render(); },
    mjin: async () => { await RAPI.staff.punchIn(); toast('Punched in'); render(); },
    mjticket: el => { S.mj.ticket = Number(el.dataset.id); render(); window.scrollTo(0, 0); },
    mjtback: () => { S.mj.ticket = null; render(); },
  };
  document.addEventListener('click', guard(async e => { const el = e.target.closest('[data-act]'); if (el && ACT[el.dataset.act]) { e.preventDefault(); await ACT[el.dataset.act](el); } }));
  document.addEventListener('input', e => {
    if (e.target.id === 'hs') { const r = $('#hres'); if (r) r.innerHTML = searchResults(e.target.value); }
    else if (e.target.id === 'us') { S.set.q = e.target.value; drawUsers(); }
    else if (e.target.id === 'enote') S.note = e.target.value;
    else if (e.target.id === 'vq') { S.veh.q = e.target.value; drawVehicles(); }
    else if (e.target.id === 'pkflat') { const sel = $('#pkveh'); if (sel) sel.innerHTML = vehOpts(e.target.value); }
  });
  // Photos for a new request or notice are picked with HP.photoPicker (common.js), which handles its own input events.
  document.addEventListener('submit', guard(async e => {
    const f = e.target; e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if (f.id === 'authform') {
      const err = $('#autherr'); err.textContent = ''; f.classList.remove('shake'); f.classList.add('busy'); const btn = f.querySelector('button.auth-go'); if (btn) btn.disabled = true;
      try {
        if (S.mode === 'login') { const u = await API.auth.login(d.email, d.password); if (u && u.needs_2fa) return HPAuth.codeStep(f); S.me = u; S.tab = 'home'; return render(); } // needs_2fa: docs/auth-api.md
        d.consent = f.consent.checked; d.resident_type = S.regType;
        const r = await API.auth.register(d); S.mode = 'login'; authView(); toast(r.message + ' You will be able to sign in once approved.');
      } catch (x) { err.textContent = x.message; f.classList.remove('busy'); if (btn) btn.disabled = false; void f.offsetWidth; f.classList.add('shake'); }
    } else if (f.id === 'raiseform') {
      const fd = new FormData();
      fd.set('category', S.cat); fd.set('title', d.title);
      fd.set('description', [d.where ? 'Where: ' + d.where : '', d.description].filter(Boolean).join('\n'));
      for (const ph of HP.photoPicks('raise')) fd.append('photos', ph, ph.name || 'photo'); // up to 6 (docs/attachments-api.md)
      const r = await API.requests.create(fd); HP.clearPhotos('raise'); toast(r.duplicate ? 'Already reported: ' + rid({ id: r.id }) + ' is open from your flat. No duplicate was created.' : 'Request ' + rid({ id: r.id }) + ' raised'); go('requests', r.id);
    } else if (f.id === 'cardform') {
      const i = $('#cardin'); if (i) i.value = '';
      await onCard(f.dataset.p, d.serial);
    } else if (f.id === 'gateform') {
      const code = (d.code || '').replace(/\D/g, ''); if (code.length !== 6) { toast('Enter the 6-digit code', 'error'); return; }
      await doVerify({ code });
    } else if (f.id === 'gpform') {
      const err = $('#gperr'); err.textContent = '';
      try {
        const vf = new Date(d.valid_from), vu = new Date(d.valid_until);
        if (isNaN(vf) || isNaN(vu) || vu <= vf) { err.textContent = 'Valid until must be after valid from.'; return; }
        const body = { visitor_name: d.visitor_name.trim(), purpose: (d.purpose || '').trim(), valid_from: vf.toISOString(), valid_until: vu.toISOString() };
        const r = await API.gate.pass(body);
        S.gp.view = { ...body, ...r, status: 'active' }; S.gp.confirm = null; toast('Pass created'); render(); window.scrollTo(0, 0);
      } catch (x) { err.textContent = x.message; }
    } else if (f.id === 'emgform') {
      const t = S.sheet; const er = await API.emergencies.raise(t, (d.note || '').trim()); S.sheet = null; S.note = ''; toast(er && er.duplicate ? 'Already alerted: reported from your flat a moment ago' : 'Alert sent to the committee'); render();
    } else if (f.id === 'profform' || f.id === 'pwform') {
      const err = $('#perr'); err.textContent = '';
      try {
        if (f.id === 'profform') { const u = await API.profile.update({ name: d.name, phone: d.phone }); S.me = { ...S.me, ...u }; toast('Details saved'); }
        else { await API.profile.changePassword(d.current, d.next); toast('Password changed'); }
        S.pf = null; render();
      } catch (x) { err.textContent = x.message; }
    } else if (f.id === 'hhform') {
      d.consent = f.consent.checked; d.resident_type = S.rtype; await API.household.add(d); toast('Sent to the committee for approval'); render();
    } else if (f.id === 'leaseform') { await API.admin.setLease(f.dataset.id, d); toast('Lease saved. Tenant notified.'); go('home', null, 'leases-sub');
    } else if (f.id === 'setform') {
      await trySet(async () => { const r = await API.admin.setSettings({ society_name: d.society_name.trim(), society_kind: (d.society_kind || '').trim() }); SOCIETY.name = (r && r.society_name) || d.society_name.trim(); SOCIETY.kind = (r && r.society_kind) || d.society_kind; toast('Saved'); });
    } else if (f.id === 'gform') {
      await trySet(async () => { await API.gate.addGuard({ name: d.name.trim(), email: d.email.trim(), password: d.password }); toast('Guard added'); go('home', null, 'set-guards'); });
    } else if (f.id === 'vform') {
      const err = $('#verr'); err.textContent = '';
      try { await API.vehicles.add({ plate: d.plate.trim().toUpperCase(), type: S.veh.type, make: (d.make || '').trim(), color: (d.color || '').trim(), sticker: (d.sticker || '').trim() }); toast('Vehicle added'); render(); } catch (x) { err.textContent = x.message; }
    } else if (f.id === 'pkform') {
      const err = $('#pkerr'); err.textContent = '';
      try { await API.parking.addSlots({ prefix: d.prefix.trim(), from: Number(d.from), count: Number(d.count), kind: d.kind, level: (d.level || '').trim() }); toast('Slots added'); render(); } catch (x) { err.textContent = x.message; }
    } else if (f.id === 'pkassign') {
      const err = $('#pkaerr'); err.textContent = '';
      try { const b = { flat: d.flat.trim() }; if (d.vehicle_id) b.vehicle_id = Number(d.vehicle_id); await API.parking.assign(S.pk.sel, b); S.pk.sel = null; toast('Slot assigned'); render(); } catch (x) { err.textContent = x.message; }
    } else if (f.id === 'wkform') {
      const err = $('#wkerr'); err.textContent = '';
      try {
        const body = { name: d.name.trim(), role: d.role, phone: (d.phone || '').trim(), shift: (d.shift || '').trim(), notes: (d.notes || '').trim() };
        if (S.wk.edit === 'new') await API.admin.addWorker({ ...body, status: 'active' });
        else { const w = S.wk.list.find(x => x.id === S.wk.edit) || {}; await API.admin.updateWorker(S.wk.edit, { ...body, status: w.status || 'active' }); }
        S.wk.edit = null; toast('Worker saved'); await wkReload();
      } catch (x) { err.textContent = x.message; }
    } else if (f.id === 'nform') { const ph = HP.photoPicks('notice'); await (ph.length ? API.notices.createWithPhotos(d, ph) : API.notices.create(d)); HP.clearPhotos('notice'); toast('Posted. Residents notified.'); render();
    } else if (f.id === 'mjupd') {
      await RAPI.staff.update(f.dataset.id, await HP.fileToUpload(f)); S.mj.form = null; toast(d.progress === 'done' ? 'Marked done. The committee will close it.' : 'Update sent'); render();
    } else if (f.id === 'mjest') {
      const r = await RAPI.requests.estimate(f.dataset.id, Number(d.amount), (d.note || '').trim()); S.mj.form = null; toast(r && r.cost_status === 'pending' ? 'Sent to the head of committee for approval' : 'Estimate saved'); render();
    } else if (f.id === 'mjout') {
      const b = {}; if (d.handover_to) b.handover_to = Number(d.handover_to); if ((d.note || '').trim()) b.note = d.note.trim();
      await RAPI.staff.punchOut(b); toast(b.handover_to ? 'Punched out. Jobs handed over.' : 'Punched out'); render();
    } else if (f.id === 'mjnew') {
      const r = await RAPI.support.create({ subject: d.subject.trim(), kind: d.kind, body: d.body.trim() }); toast('Sent to IT support'); S.mj.ticket = r && r.id ? r.id : null; render();
    } else if (f.id === 'mjreply') { await RAPI.support.reply(f.dataset.id, d.body.trim()); toast('Reply sent'); render();
    } else if (f.id === 'mreopen') { await RAPI.requests.reopen(f.dataset.id, (d.reason || '').trim()); toast('Request reopened'); render(); }
  }));

  if (window.HPAuth) HPAuth.onSignedIn = u => { S.me = u; S.mode = 'login'; S.tab = 'home'; render(); }; // passkey or 2FA step done (auth-extra.js)
  HP.live(async () => {
    if (!S.me) return;
    // never wipe a half-typed field, an open gate form or a visible verify result
    const ae = document.activeElement;
    if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName) && app.contains(ae)) return;
    S.settings = await API.settings.public().catch(() => S.settings); // maintenance notice
    if (S.sub && S.sub.startsWith('set-')) return;
    if (S.mj.form || (!S.sub && ['shift', 'support'].includes(S.tab))) return; // a job, shift or ticket form is open
    if (!S.sub && (S.pk.sel || S.wk.edit)) return;
    if (!S.sub && S.tab === 'rent' && window.HPRent && HPRent.busy()) return; // a rent form (receipt, UPI ID) is open
    if (!S.sub && (S.tab === 'gate' || S.tab === 'gatepass' || S.gRes || cam)) return;
    if (!S.sub && (['counter', 'parcels'].includes(S.tab) || S.mc.confirm || webScan)) return; // a card is being read or a sale is open
    const sc = $('#screen'), top = sc ? sc.scrollTop : 0;
    await render();
    const n = $('#screen'); if (n) n.scrollTop = top;
  });

  (async () => {
    try { const ps = await API.settings.public(); S.settings = ps; if (ps) Object.assign(SOCIETY, { ...(ps.society_name ? { name: ps.society_name } : {}), ...(ps.society_kind ? { kind: ps.society_kind } : {}) }); } catch { /* keep defaults */ }
    try { S.me = await API.auth.me(); } catch { S.me = null; }
    render();
  })();
})();
