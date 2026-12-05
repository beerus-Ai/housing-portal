// Web app (desktop-first, responsive). Phones are sent to the mobile app at /m/ unless ?web is in the URL.
(() => {
  const { $, esc, ic, toast, api, guard, CATS, catLabel, catIcon, TYPE, stamp, day, ageLabel, isOpen, overdue, todayLabel, initials, firstName,
    statusTag, stepper, stars, noticeIcon, photoSlot, residentSummary, adminSummary, ring, rid, SOCIETY, leaseInfo, costTag, updatesList, positionLabel, RAPI } = HP;
  const EMERGENCY_TYPES = HP.EMERGENCY_TYPES || [], CONTACT_ICONS = HP.CONTACT_ICONS || [];

  if (matchMedia('(max-width: 640px)').matches && !new URLSearchParams(location.search).has('web')) { location.replace(HP.base + '/m/'); return; }

  const root = $('#root');
  const S = { nav: { pos: 'side', hidden: false }, me: null, leaseId: null, catFilter: '', srcFilter: '', page: 'home', selId: null, cat: 'plumbing', rtype: 'family', regType: 'owner', mode: 'login', filter: '', emType: null, delContact: null, editVendor: null, delVendor: null, vErr: '', gpSel: null, gpNew: null, gpCancel: null, gmRot: false, gdDel: null, gdErr: '', settings: null };
  // Menu layout is the user's choice: on the side or on top, shown or hidden. Remembered in this browser.
  const NAVKEY = 'hp.nav';
  const loadNav = () => { try { const v = JSON.parse(localStorage.getItem(NAVKEY)); return { pos: v && v.pos === 'top' ? 'top' : 'side', hidden: !!(v && v.hidden) }; } catch (e) { return { pos: 'side', hidden: false }; } };
  const saveNav = () => { try { localStorage.setItem(NAVKEY, JSON.stringify(S.nav)); } catch (e) { /* storage blocked: choice lasts for this visit only */ } };
  S.nav = loadNav();
  S.nav.pos = 'side'; // the required items are always in the top bar; the sidebar holds the extras
  const applyNav = () => {
    const w = document.querySelector('.web'); if (!w) return;
    w.classList.toggle('top-shell', S.nav.pos === 'top'); w.classList.toggle('side-shell', S.nav.pos !== 'top'); w.classList.toggle('nav-hidden', S.nav.hidden);
    const pos = document.querySelector('[data-act=navpos]'), hide = document.querySelector('.side-tools [data-act=navhide]'), show = document.querySelector('.nav-reveal');
    if (pos) { const top = S.nav.pos === 'top'; pos.title = top ? 'Move menu to the side' : 'Move menu to the top'; pos.setAttribute('aria-label', pos.title); pos.querySelector('i').className = 'ph-duotone ' + (top ? 'ph-sidebar-simple' : 'ph-align-top-simple'); pos.querySelector('.side-tt').textContent = top ? 'Menu to side' : 'Menu to top'; }
    if (hide) hide.setAttribute('aria-expanded', String(!S.nav.hidden));
    if (show) show.hidden = !S.nav.hidden;
    const aside = document.querySelector('.sidebar'); if (aside) aside.inert = S.nav.hidden;
    document.querySelectorAll('.nav-grp').forEach(g => { g.classList.remove('open'); const h = g.querySelector('.nav-grp-h'); if (h) h.setAttribute('aria-expanded', String(S.nav.pos === 'top' ? false : !g.classList.contains('collapsed'))); });
  };
  const isAdmin = () => S.me.role === 'admin';
  // Everyone (residents, committee, guards, staff) gets Help and the portal-problem form.
  const HELP = [['help', 'Help', 'question'], ['support', 'Support', 'lifebuoy']];
  // Order follows the Requirements Document: the required processes first (on-boarding, raise a request,
  // request lifecycle; committee dashboard, verification, broadcast, reports, monitoring), extras under "More".
  const NAV = {
    owner: [['home', 'Home', 'house'], ['raise', 'Raise a request', 'plus-circle'], ['requests', 'Track my requests', 'list-checks'], ['notices', 'Notices', 'megaphone'], ['emergency', 'Emergency', 'siren'], ['household', 'Household', 'users-three'],
      ['shop', 'Tuck shop', 'storefront'], ['laundry', 'Laundry', 't-shirt'], ['mywallet', 'My wallet', 'wallet'], ['rent', 'Rent', 'currency-inr'], ['parcels', 'Parcels', 'package'], ['events', 'Events', 'calendar-star'], ['carpool', 'Carpool', 'car'], ['chat', 'Chat', 'chats-circle'], ['business', 'Businesses', 'briefcase'], ['daycare', 'Daycare', 'baby'], ['amenities', 'Amenity booking', 'calendar-check'], ['dues', 'Maintenance dues', 'receipt'], ['waste', 'Waste collection', 'recycle'], ['gatepass', 'Visitor pass', 'qr-code'], ['vehicles', 'Vehicles', 'car'], ['parking', 'Parking', 'garage'], ['contacts', 'Contacts', 'phone-call'], ...HELP],
    tenant: [['home', 'Home', 'house'], ['raise', 'Raise a request', 'plus-circle'], ['requests', 'Track my requests', 'list-checks'], ['notices', 'Notices', 'megaphone'], ['emergency', 'Emergency', 'siren'],
      ['shop', 'Tuck shop', 'storefront'], ['laundry', 'Laundry', 't-shirt'], ['mywallet', 'My wallet', 'wallet'], ['rent', 'Rent', 'currency-inr'], ['parcels', 'Parcels', 'package'], ['events', 'Events', 'calendar-star'], ['carpool', 'Carpool', 'car'], ['chat', 'Chat', 'chats-circle'], ['business', 'Businesses', 'briefcase'], ['daycare', 'Daycare', 'baby'], ['lease', 'My lease', 'file-text'], ['amenities', 'Amenity booking', 'calendar-check'], ['dues', 'Maintenance dues', 'receipt'], ['waste', 'Waste collection', 'recycle'], ['gatepass', 'Visitor pass', 'qr-code'], ['vehicles', 'Vehicles', 'car'], ['parking', 'Parking', 'garage'], ['contacts', 'Contacts', 'phone-call'], ...HELP],
    family: [['home', 'Home', 'house'], ['raise', 'Raise a request', 'plus-circle'], ['requests', 'Track flat requests', 'list-checks'], ['notices', 'Notices', 'megaphone'], ['emergency', 'Emergency', 'siren'],
      ['shop', 'Tuck shop', 'storefront'], ['laundry', 'Laundry', 't-shirt'], ['mywallet', 'My wallet', 'wallet'], ['parcels', 'Parcels', 'package'], ['events', 'Events', 'calendar-star'], ['carpool', 'Carpool', 'car'], ['chat', 'Chat', 'chats-circle'], ['business', 'Businesses', 'briefcase'], ['daycare', 'Daycare', 'baby'], ['amenities', 'Amenity booking', 'calendar-check'], ['dues', 'Maintenance dues', 'receipt'], ['waste', 'Waste collection', 'recycle'], ['gatepass', 'Visitor pass', 'qr-code'], ['vehicles', 'Vehicles', 'car'], ['parking', 'Parking', 'garage'], ['contacts', 'Contacts', 'phone-call'], ...HELP],
    admin: [['dashboard', 'Dashboard', 'chart-bar'], ['approvals', 'Verification', 'user-check'], ['requests', 'Requests', 'list-checks'], ['notices', 'Broadcast', 'megaphone'], ['reports', 'Reports', 'chart-line'], ['audit', 'Monitor', 'clock-counter-clockwise'],
      ['emergencies', 'Emergencies', 'siren'], ['costs', 'Cost approvals', 'currency-inr'],
      ['users', 'Residents', 'users'], ['accounts', 'Accounts', 'user-gear'], ['bulk', 'Bulk upload', 'upload-simple'], ['settings', 'Settings', 'gear-six'], ['sponsored', 'Sponsored cards', 'megaphone-simple'], ['health', 'Upgrades and maintenance', 'heartbeat'],
      ['shop', 'Tuck shop', 'storefront'], ['laundry', 'Laundry', 't-shirt'], ['parcels', 'Parcel desk', 'package'], ['events', 'Events', 'calendar-star'], ['wallets', 'Card wallets', 'wallet'], ['carpool', 'Carpool', 'car'], ['chat', 'Chat', 'chats-circle'], ['business', 'Businesses', 'briefcase'], ['daycare', 'Daycare', 'baby'],
      ['amenities', 'Amenities', 'calendar-check'], ['dues', 'Finance', 'receipt'], ['inventory', 'Inventory', 'package'], ['waste', 'Waste', 'recycle'],
      ['gate', 'Visitors', 'shield-check'], ['cards', 'NFC gate cards', 'identification-card'], ['attendance', 'Workforce', 'clock-user'], ['workers', 'Workers', 'hard-hat'], ['guards', 'Guards', 'identification-card'],
      ['vehicles', 'Vehicles', 'car'], ['parking', 'Parking', 'garage'], ['leases', 'Leases', 'file-text'], ['rents', 'Rent overview', 'currency-inr'], ['vendors', 'Vendors', 'toolbox'], ['contacts', 'Contacts', 'phone-call'], ...HELP],
    guard: [['cards', 'Gate desk', 'identification-card'], ['gate', 'Visitor passes', 'qr-code'], ['gatelog', 'Log', 'clock-counter-clockwise'], ['parcels', 'Parcels', 'package'], ['chat', 'Chat', 'chats-circle'], ...HELP, ['profile', 'Profile', 'user-circle']],
    staff: [['myjobs', 'Assigned work', 'toolbox'], ['shift', 'Punch in and hand-over', 'clock-user'], ['inventory', 'Inventory', 'package'], ['waste', 'Waste collection', 'recycle'], ['chat', 'Chat', 'chats-circle'], ...HELP, ['profile', 'Profile', 'user-circle']],
    shop: [['shop', 'Orders and stock', 'storefront'], ['chat', 'Chat', 'chats-circle'], ...HELP, ['profile', 'Profile', 'user-circle']],
    laundry: [['laundry', 'Laundry orders', 't-shirt'], ['lcounter', 'Card counter', 'identification-card'], ['chat', 'Chat', 'chats-circle'], ...HELP, ['profile', 'Profile', 'user-circle']],
    it: [['itoverview', 'IT overview', 'gauge'], ['support', 'Support queries', 'lifebuoy'], ['help', 'Training guides', 'graduation-cap'], ['health', 'Upgrades and maintenance', 'wrench'], ['chat', 'Chat', 'chats-circle'], ['profile', 'Profile', 'user-circle']],
  };
  // Menu sections. Home and the required items ('core') are plain links at the top; Administration is the
  // head/admin governance group; everything of lesser importance sits in "More", collapsed until opened.
  const GROUPS = [['home', 'Home', 'house'], ['core', 'Daily tasks', 'list-checks'], ['admin', 'Administration', 'gear-six'], ['services', 'Services', 'storefront'], ['more', 'Modules', 'squares-four'], ['help', 'Help', 'question']];
  const GROUP_OF = { home: 'home', dashboard: 'home', raise: 'core', requests: 'core', notices: 'core', emergency: 'core', household: 'core', approvals: 'core', reports: 'core', audit: 'core', emergencies: 'core', costs: 'core',
    users: 'admin', accounts: 'admin', bulk: 'admin', settings: 'admin', sponsored: 'admin', health: 'admin', ai: 'admin', attendance: 'more',
    lease: 'more', amenities: 'more', dues: 'more', waste: 'more', inventory: 'more', gatepass: 'more', vehicles: 'more', parking: 'more', contacts: 'more', gate: 'more', guards: 'more', leases: 'more', workers: 'more', vendors: 'more',
    cards: 'more', shop: 'services', laundry: 'services', parcels: 'services', events: 'services', carpool: 'services', chat: 'services', business: 'services', daycare: 'services', wallets: 'services', rent: 'services', rents: 'more', lcounter: 'services', mywallet: 'services', walletdesk: 'services',
    help: 'help', support: 'help', profile: 'help' };
  // The required items (Requirements Document / faculty whiteboard) sit in the top bar for every role;
  // the sidebar only holds the extras.
  const CORE = { resident: ['home', 'raise', 'requests', 'notices', 'emergency', 'household'],
    admin: ['dashboard', 'approvals', 'requests', 'notices', 'reports', 'audit', 'emergencies', 'costs'],
    staff: ['myjobs', 'shift', 'inventory', 'waste'], it: ['itoverview', 'support', 'help', 'health'], guard: ['cards', 'gate', 'gatelog', 'parcels'], shop: ['shop'], laundry: ['laundry', 'lcounter'] };
  // The committee's top bar differs by position: head = governance, admin = system, member = operations.
  const CORE_POS = { head: ['dashboard', 'costs', 'reports', 'requests', 'emergencies', 'notices', 'audit'],
    sysadmin: ['dashboard', 'approvals', 'users', 'accounts', 'settings', 'health', 'audit'],
    member: ['dashboard', 'approvals', 'requests', 'notices', 'emergencies', 'reports'] };
  const coreKeys = () => (isAdmin() ? CORE_POS[S.me.position || 'sysadmin'] || CORE.admin : CORE[S.me.role] || CORE.resident);
  const COLKEY = 'hp.navc3';
  // Stores the sidebar groups whose state differs from the default (all open).
  const DEFAULT_COLLAPSED = [];
  const loadToggled = () => { try { const v = JSON.parse(localStorage.getItem(COLKEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const loadCollapsed = () => { const t = loadToggled(); return GROUPS.map(([g]) => g).filter(g => DEFAULT_COLLAPSED.includes(g) !== t.includes(g)); };
  const saveCollapsed = (g, on) => { try { const v = loadToggled().filter(x => x !== g); if (on !== DEFAULT_COLLAPSED.includes(g)) v.push(g); localStorage.setItem(COLKEY, JSON.stringify(v)); } catch (e) { /* storage blocked */ } };
  const isGuard = () => S.me.role === 'guard';
  const isStaff = () => S.me.role === 'staff', isIT = () => S.me.role === 'it';
  const isGov = () => HP.isGov(S.me);
  // Guards, staff and IT have no flat and a short menu without section headings.
  const flatNav = () => isGuard() || isStaff() || isIT() || ['shop', 'laundry'].includes(S.me.role);
  // Feature flags (GET /api/me features{}) and permissions (permissions[]) decide what a person sees. Missing data means allowed.
  const feat = f => !S.me || !S.me.features || S.me.features[f] !== false;
  const can = p => !S.me || S.me.role === 'admin' || !Array.isArray(S.me.permissions) || S.me.permissions.includes(p);
  const PAGE_RULE = { raise: () => can('request.create'), emergency: () => feat('emergency') && can('emergency.raise'), emergencies: () => feat('emergency'), gatepass: () => feat('gate') && can('gate.pass'), gate: () => isGuard() || feat('gate'),
    household: () => can('household.manage'), contacts: () => feat('contacts') && (isAdmin() || can('contacts.read')), notices: () => feat('notices') && (isAdmin() || can('notice.read')), lease: () => can('lease.view'),
    vehicles: () => feat('parking') && (isAdmin() || can('vehicle.manage')), parking: () => feat('parking') && (isAdmin() || can('parking.view')), workers: () => isAdmin(), users: () => isAdmin(), ai: () => isAdmin(),
    accounts: () => isGov(), sponsored: () => isGov() && !!S.me.ads, health: () => isIT() || (isAdmin() && (!S.me.position || S.me.position === 'sysadmin')), itoverview: () => isIT(), shop: () => ['resident', 'admin', 'shop'].includes(S.me.role), laundry: () => ['resident', 'admin', 'laundry'].includes(S.me.role), parcels: () => !isIT() && !isStaff(), events: () => !isGuard() && !isIT() && !isStaff(), costs: () => isAdmin(), reports: () => isAdmin(), attendance: () => isAdmin(), inventory: () => isAdmin() || (isStaff() && dept() === 'maintenance'),
    waste: () => !isStaff() || dept() === 'cleaning', cards: () => isGuard() || isAdmin(), wallets: () => isAdmin(), chat: () => !!S.me, business: () => ['resident', 'admin'].includes(S.me.role), daycare: () => ['resident', 'admin'].includes(S.me.role), bulk: () => isAdmin(), lcounter: () => S.me.role === 'laundry',
    mywallet: () => S.me.role === 'resident' && !!S.me.flat, rent: () => !!(window.HPRent && HPRent.isRentRole(S.me)), rents: () => isAdmin(), walletdesk: () => !isAdmin() && S.me.role !== 'resident' && !!S.me.wallet_desk };
  const allowed = k => !PAGE_RULE[k] || PAGE_RULE[k]();
  const dept = () => (S.me && S.me.department) || 'maintenance';
  // Wallet desk duty (wallet.js): a non-resident account the head or sysadmin assigned records wallet top-ups; the item sits before Help.
  const withDesk = list => { if (!PAGE_RULE.walletdesk()) return list; const i = list.findIndex(([k]) => k === 'help'), at = i < 0 ? list.length : i; return [...list.slice(0, at), ['walletdesk', 'Wallet desk', 'wallet'], ...list.slice(at)]; };
  const navFor = () => withDesk(NAV[isAdmin() ? 'admin' : flatNav() ? S.me.role : S.me.resident_type] || NAV.owner).filter(([k]) => (flatNav() && !isStaff()) || allowed(k));
  const home0 = () => isAdmin() ? 'dashboard' : isGuard() ? 'cards' : isStaff() ? 'myjobs' : isIT() ? 'itoverview' : S.me.role === 'shop' ? 'shop' : S.me.role === 'laundry' ? 'laundry' : 'home';
  // Staying on the same page (picking a request, a filter, "Show more") redraws only the page in place: no shell
  // rebuild, no badge refetch, no jump to the top. Moving to another page still renders everything.
  const go = (page, selId = null) => { const same = page === S.page && $('#page'); S.page = page; S.selId = selId; if (same) return refresh(); stopScan(); render(); window.scrollTo(0, 0); };
  async function refresh() {
    if (!S.me || !$('#page') || !PAGES[S.page]) return render();
    const y = window.scrollY, keep = [...document.querySelectorAll('#page .req-list, #page .req-detail')].map(el => el.scrollTop);
    try { await PAGES[S.page](); } catch (e) { $('#page').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
    document.querySelectorAll('#page .req-list, #page .req-detail').forEach((el, i) => { if (keep[i] != null) el.scrollTop = keep[i]; });
    window.scrollTo(0, y);
  }

  // ---------- shell
  async function render() {
    if (!S.me) { stopScan(); return authView(); }
    if (S.page !== 'gate') stopScan();
    let pending = 0, activeEm = 0, unassigned = 0, costPending = 0;
    if (isAdmin()) {
      try { const ap = await RAPI.admin.approvals(); costPending = (Array.isArray(ap) ? ap : ap.pending || []).length; } catch (e) { costPending = 0; }
      pending = (await API.admin.users('pending')).length;
      try { activeEm = (await API.emergencies.list()).filter(e => e.status === 'active').length; } catch (e) { activeEm = 0; }
      try { const ov = await API.admin.overview(); unassigned = (ov.requests && ov.requests.unassigned) || 0; } catch (e) { unassigned = 0; }
    }
    let chatN = 0; try { chatN = (await API.auth.pulse()).chat_unread || 0; } catch (e) { chatN = 0; } // unread chat messages (chat.js)
    const navBtn = (k, label, icon, extra = '', cls = '') => `<button class="btn side-link ${cls} ${S.page === k ? 'on' : ''}" data-act="nav" data-page="${k}" title="${esc(label)}" ${S.page === k ? 'aria-current="page"' : ''}>${ic(icon)}<span class="side-t">${esc(label)}</span>${extra}</button>`;
    const extra = k => k === 'approvals' && pending ? { n: pending, h: `<span class="tag tag-accent-2">${pending}</span>` }
      : k === 'emergencies' && activeEm ? { n: activeEm, danger: true, h: `<span class="tag tag-danger" aria-label="${activeEm} active emergencies">${activeEm}</span>` }
      : k === 'costs' && costPending ? { n: costPending, h: `<span class="tag tag-accent-2" aria-label="${costPending} costs waiting for approval">${costPending}</span>` }
      : k === 'chat' && chatN ? { n: chatN, h: `<span class="tag tag-accent-2" aria-label="${chatN} unread messages">${chatN}</span>` }
      : k === 'requests' && unassigned ? { n: unassigned, h: `<span class="tag tag-accent-2" aria-label="${unassigned} unassigned requests">${unassigned}</span>` }
      : { n: 0, h: '' };
    const all = navFor(), col = loadCollapsed(), core = coreKeys();
    const coreItems = core.map(k => all.find(([x]) => x === k)).filter(Boolean);
    const items = all.filter(([k]) => !core.includes(k));
    const topBtn = ([k, label, icon]) => `<button class="btn core-link ${S.page === k ? 'on' : ''} ${extra(k).danger ? 'nav-danger' : ''}" data-act="nav" data-page="${k}" ${S.page === k ? 'aria-current="page"' : ''}>${ic(icon)}<span>${esc(label)}</span>${extra(k).h}</button>`;
    const topbar = `<nav class="core-bar" aria-label="Main">${coreItems.map(topBtn).join('')}<span class="core-sp"></span>${['admin', 'guard', 'staff', 'shop', 'laundry'].includes(S.me.role) ? HP.soundBtn('btn core-link') : ''}${topBtn(['alerts', 'Alerts', 'bell'])}</nav>`;
    let nav;
    if (flatNav()) nav = items.map(([k, label, icon]) => navBtn(k, label, icon, extra(k).h)).join('');
    else nav = GROUPS.map(([g, gl, gi]) => {
      const its = items.filter(([k]) => GROUP_OF[k] === g); if (!its.length) return '';
      const ex = its.map(([k]) => extra(k)), n = ex.reduce((x, y) => x + y.n, 0), danger = ex.some(x => x.danger), on = its.some(([k]) => k === S.page), c = col.includes(g) && !on;
      return `<div class="nav-grp ${c ? 'collapsed' : ''} ${on ? 'has-on' : ''}" data-g="${g}"><button type="button" class="btn nav-grp-h" data-act="navgroup" aria-expanded="${!c}" aria-controls="ng-${g}">${ic(gi, 'nav-grp-i')}<span class="nav-grp-t">${esc(gl)}</span>${n ? `<span class="nav-grp-b ${danger ? 'danger' : ''}" aria-label="${n} need attention">${n}</span>` : ''}${ic('caret-down', 'nav-grp-c')}</button>
        <div class="nav-grp-items" id="ng-${g}">${its.map(([k, label, icon]) => navBtn(k, label, icon, extra(k).h, extra(k).danger ? 'nav-danger' : '')).join('')}</div></div>`;
    }).join('');
    const sub = isAdmin() || flatNav() ? positionLabel(S.me) : 'Flat ' + (S.me.flat || '');
    const who = `${S.me.name} · ${sub}`;
    root.innerHTML = `<div class="web side-shell core-shell">
      <button class="btn btn-primary nav-reveal" data-act="navhide" title="Show more" aria-label="Show the sidebar" hidden>${ic('list')}<span class="nav-reveal-t">More</span></button>
      ${isAdmin() && activeEm ? `<button class="emg-banner" data-act="nav" data-page="emergencies" aria-label="${activeEm} active emergencies, view now">${ic('siren')}<span><strong>${activeEm} active emergenc${activeEm > 1 ? 'ies' : 'y'}</strong> — tap to view</span></button>` : ''}
      <aside class="sidebar">
        <div class="side-brand side-brand-logo"><span class="side-logo">${HP.logo(44)}</span></div>
        ${nav ? `<nav aria-label="More" class="side-nav">${nav}</nav>` : ''}
        <div class="side-meta sm">${HP.liveBadge()}</div>
        <div class="side-tools" role="group" aria-label="Sidebar">
          <button class="btn btn-ghost side-tool" data-act="navhide" title="Hide sidebar" aria-label="Hide sidebar" aria-expanded="true">${ic('caret-double-left')}<span class="side-t">Hide sidebar</span></button></div>
        <div class="side-user"><button type="button" class="side-me" data-act="nav" data-page="profile" title="Your profile: ${esc(who)}"><span class="avatar">${esc(initials(S.me.name))}</span><span class="sm side-t side-who">${esc(S.me.name)}<span class="side-pos">${esc(sub)}</span></span></button>
          <button class="btn btn-secondary side-out" data-act="logout" title="Sign out">${ic('sign-out')}<span class="side-t">Sign out</span></button>
          <a class="side-t xs muted" href="${HP.base}/m/">Open the mobile app</a></div>
      </aside>
      ${topbar}
      <main id="page" class="page"></main></div>`;
    applyNav();
    if (!PAGES[S.page] || !allowed(S.page)) S.page = home0();
    try { await PAGES[S.page](); } catch (e) { $('#page').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  // Every page starts with the maintenance notice when IT has set one (GET /api/settings maintenance).
  const page = h => { $('#page').innerHTML = HP.maintBanner(S.settings) + h; };

  // ---------- signed out
  // Sign-in/registration building blocks: icon inside the input, show/hide password toggle.
  const authField = (id, label, icon, input) => `<div class="field af"><label for="${id}">${label}</label><div class="af-wrap"><span class="af-ic">${ic(icon)}</span>${input}</div></div>`;
  const pwField = (login) => `<div class="field af"><label for="pw">Password${login ? '' : ' (8+ characters)'}</label><div class="af-wrap"><span class="af-ic">${ic('lock-key')}</span><input class="input" id="pw" name="password" type="password" required minlength="${login ? 1 : 8}" autocomplete="${login ? 'current-password' : 'new-password'}"><button type="button" class="af-eye" data-act="pwtoggle" aria-label="Show password" aria-pressed="false">${ic('eye')}</button></div></div>`;
  let gsiLoad = null;
  const loadGsi = () => gsiLoad || (gsiLoad = new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = ok; s.onerror = () => { gsiLoad = null; no(new Error('Google sign-in could not load')); }; document.head.appendChild(s); }));
  async function initGoogle() {
    const box = $('#gbtn'); if (!box || !S.gid) return;
    try {
      await loadGsi(); if (!$('#gbtn') || !window.google || !google.accounts) throw new Error('Google sign-in could not load');
      google.accounts.id.initialize({ client_id: S.gid, callback: async resp => {
        const err = $('#autherr'); if (err) err.textContent = '';
        try { const u = await API.auth.google(resp.credential); if (u && u.needs_2fa) return HPAuth.codeStep($('#authform')); S.me = u; S.page = home0(); await render(); } catch (x) { const e2 = $('#autherr'); if (e2) e2.textContent = x.message; else toast(x.message, 'error'); }
      } });
      google.accounts.id.renderButton($('#gbtn'), { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'center', width: Math.min(360, box.clientWidth || 360) });
    } catch (x) { const b = $('#gbtn'); if (b) { b.textContent = x.message; b.classList.add('err'); } }
  }
  // Flat on registration: owners type it; tenants and family pick a flat that already has an approved owner.
  let regFlats = null;
  const flatField = () => {
    const pick = S.regType !== 'owner' && regFlats && regFlats.length;
    return pick ? authField('f', 'Flat', 'house', `<select class="input" id="f" name="flat" required><option value="">Choose</option>${regFlats.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select>`)
      : authField('f', 'Flat (e.g. B-304)', 'house', '<input class="input" id="f" name="flat" required maxlength="20">');
  };
  const syncFlat = () => { const b = $('#fbox'); if (b) b.innerHTML = flatField(); };
  const loadRegFlats = () => { if (regFlats) return; API.auth.registerFlats().then(r => { regFlats = (r && r.flats) || []; if (S.regType !== 'owner') syncFlat(); }).catch(() => {}); };
  function authView() {
    const login = S.mode === 'login';
    const tiles = [['owner', 'key', 'Owner', 'Holds the sale deed'], ['tenant', 'house-line', 'Tenant', 'Rent agreement'], ['family', 'users', 'Family', 'Added by owner']]
      .map(([k, i, l, s]) => `<button type="button" class="type-tile ${S.regType === k ? 'on' : ''}" data-act="regtype" data-t="${k}">${ic(i)}<b>${l}</b><span>${s}</span></button>`).join('');
    const google = login && S.gid ? `<div id="gbtn" class="am-google" aria-label="Continue with Google"></div><div class="am-or" role="separator"><span>or</span></div>` : '';
    root.innerHTML = `${HP.maintBanner(S.settings)}<div class="auth auth-min"><div class="am-card">
      <div class="am-brand">${HP.logo(64)}<span class="am-name">${esc(SOCIETY.name)}</span></div>
      <h2>${login ? 'Welcome back' : 'Join your society'}</h2>
      ${login ? '' : `<p class="muted am-sub">The committee approves new residents before you can sign in.</p>`}
      ${google}
      ${login && S.regDone ? `<div class="callout col ev-done" role="status" style="gap:6px"><b>${ic('envelope-simple')} Check your inbox</b><span class="sm">${S.regDone.ev === 'sent' ? `We sent a link to <b>${esc(S.regDone.email)}</b>. Open it to confirm your email; the committee then reviews your registration.` : `We could not send the confirmation email right now. The committee can still review your registration.`}</span><button type="button" class="link-btn sm" data-act="evagain" style="align-self:flex-start">Didn't get it? Send the link again</button></div>` : ''}
      <form id="authform" class="col" novalidate>
        ${login ? '' : `<div class="type-tiles" role="group" aria-label="I am a">${tiles}</div>
          <div class="two">${authField('n', 'Full name', 'user', '<input class="input" id="n" name="name" required maxlength="100" autocomplete="name">')}
          <div id="fbox" style="display:contents">${flatField()}</div></div>
          ${authField('p', 'Mobile', 'phone', '<input class="input" id="p" name="phone" maxlength="20" autocomplete="tel" inputmode="tel">')}`}
        ${authField('e', 'Email', 'envelope-simple', '<input class="input" id="e" name="email" type="email" required autocomplete="username">')}
        ${pwField(login)}
        ${login ? '' : `<label class="consent"><input type="checkbox" name="consent" required>I consent to ${esc(SOCIETY.name)} storing these details to manage society services, as required under the DPDP Act, 2023.</label>`}
        <p class="err" id="autherr" role="alert"></p>
        <button class="btn btn-primary btn-lg auth-go">${login ? 'Sign in' : 'Send for approval'}${ic('arrow-right')}<span class="auth-spin" data-lottie="loader" aria-hidden="true"></span></button>
      </form>
      ${login && window.HPAuth ? HPAuth.passkeyButton() : ''}
      <p class="am-switch">${login ? 'New here?' : 'Already have an account?'} <button type="button" class="link-btn" data-act="mode">${login ? 'Join' : 'Sign in'}</button></p>
      ${login ? `<a class="am-app" href="/app/sahyadri-heights.apk" download>${ic('device-mobile')}Get the Android app<span>APK, 27 MB</span></a><a class="am-app" href="/app/sahyadri-heights-native.apk" download>${ic('device-mobile')}Native Android app (beta)<span>APK, 52 MB</span></a>` : ''}</div></div>`;
    initGoogle();
    if (!login) loadRegFlats();
  }

  // ---------- helpers
  const heroPanels = ps => `<div class="panels" style="--cols:${ps.length}">${ps.map(p => `<button class="panel" data-act="nav" data-page="${p.go}" ${p.sel ? `data-sel="${p.sel}"` : ''}><div class="l soft">${ic(p.icon)}${esc(p.l)}</div><div class="v">${esc(p.v)}</div><div class="s">${esc(p.s)}</div></button>`).join('')}</div>`;
  const noticeRow = n => `<article class="row" style="flex-wrap:nowrap;align-items:flex-start;cursor:pointer" data-act="nav" data-page="notices" tabindex="0" role="link"><span class="tile" style="width:36px;height:36px;font-size:20px">${ic(noticeIcon(n))}</span>
    <span class="col" style="gap:2px;flex:1;min-width:0"><span class="muted xs">${esc(day(n.created_at))} · ${esc(n.author)}</span><span class="list-title">${esc(n.title)}</span></span>${HP.photoThumb((n.photos || [])[0], (n.photos || []).length)}</article>`;
  // One compact row per request: title on one line, a muted line under it, a small status tag on the right. The flat is
  // shown only to the committee (a resident's list is all their own flat).
  const reqRow = r => `<button class="list-row req-row ${S.selId === r.id ? 'on' : ''}" data-act="open" data-id="${r.id}" title="${esc(r.title)}"><span class="tile">${ic(catIcon(r.category))}</span>
    <span class="col req-txt"><span class="req-title">${esc(r.title)}</span><span class="muted xs">${rid(r)} · ${esc(day(r.created_at))}${isAdmin() ? ' · ' + esc(r.flat) : ''}</span></span><span class="req-st">${isOpen(r) ? statusTag(r) : `<span class="tag ${r.rating ? 'tag-neutral' : 'tag-accent-2'}">${r.rating ? 'Closed' : 'To rate'}</span>`}</span></button>`; // short tags in the list; the full status is in the detail
  // Active requests first; resolved ones folded under one line so the list stays short. Each group shows REQ_PAGE rows
  // at a time ("Show more" adds the next batch); the selected request is always listed.
  const REQ_PAGE = 8;
  const capRows = (rows, sel) => {
    const lim = S.reqLimit || REQ_PAGE, shown = rows.slice(0, lim);
    if (sel && rows.indexOf(sel) >= lim) shown.push(sel);
    const left = rows.length - shown.length;
    return shown.map(reqRow).join('') + (left > 0 ? `<button type="button" class="req-showmore" data-act="reqmore">Show ${Math.min(left, REQ_PAGE)} more<span class="muted">${left} hidden</span></button>` : '');
  };
  const reqGroups = (reqs, sel) => {
    const act = reqs.filter(isOpen), past = reqs.filter(r => !isOpen(r));
    if (sel && !isOpen(sel)) S.showPast = true;
    const head = (label, n) => `<div class="req-group"><span>${label}</span><span class="muted">${n}</span></div>`;
    return (act.length ? head('Active', act.length) + capRows(act, sel) : '<p class="muted sm" style="margin:4px 0">Nothing open right now.</p>')
      + (past.length ? `<button type="button" class="req-group req-toggle" data-act="reqpast" aria-expanded="${!!S.showPast}"><span>Resolved</span><span class="muted">${past.length}</span>${ic(S.showPast ? 'caret-up' : 'caret-down')}</button>${S.showPast ? capRows(past, sel) : ''}` : '');
  };
  // Secondary detail sections are folded; the open/closed choice is remembered for the session (ACT-free: native <details>).
  const fold = (key, title, body, dflt) => { const o = S.reqFold && key in S.reqFold ? S.reqFold[key] : !!dflt;
    return `<details class="req-fold" data-fold="${key}" data-d="${dflt ? 1 : 0}" ${o ? 'open' : ''}><summary>${title}${ic('caret-down', 'req-fold-caret')}</summary><div class="req-fold-body col">${body}</div></details>`; };
  // Vendors and society staff in one picker. Values are 'v:<id>' or 's:<id>' (ACT.assign sends vendor_id or staff_id).
  // A request gets a service provider (vendor) AND a society staff member who owns it. Staff are filtered by the
  // department rule (housekeeping -> cleaning, security -> anyone, everything else -> maintenance), with their workload.
  const staffDept = cat => (cat === 'housekeeping' ? 'cleaning' : cat === 'security' ? null : 'maintenance');
  const vendorPick = (vs, d) => `<option value="">No service provider yet</option>${[...vs].sort((a, b) => (b.trade === d.category) - (a.trade === d.category)).map(v => `<option value="${v.id}" ${d.vendor_id === v.id ? 'selected' : ''}>${esc(v.name)}${v.trade ? ' · ' + esc(v.trade) : ''}</option>`).join('')}`;
  const staffPick = (staff, d) => { const need = staffDept(d.category), fit = staff.filter(s => !need || (s.department || 'maintenance') === need);
    return `<option value="">${fit.length ? 'No staff member yet' : `No ${need || ''} staff yet: add them under Accounts`}</option>${fit.map(s => `<option value="${s.id}" ${d.assignee_id === s.id ? 'selected' : ''}>${esc(s.name)} · ${esc(s.department || 'maintenance')} · ${esc(s.open_jobs || 0)} open job${s.open_jobs === 1 ? '' : 's'}${s.on_shift ? ' · on shift' : ''}</option>`).join('')}`; };
  const vendorOptions = (vs, cur) => `<option value="">Unassigned</option>${vs.map(v => `<option value="${v.id}" ${cur === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}`;

  const emType = k => EMERGENCY_TYPES.find(t => t[0] === k) || [k, 'warning', 'Emergency'];
  const contactIcon = i => (CONTACT_ICONS.map(c => Array.isArray(c) ? c[0] : c).includes(i) ? i : 'phone');
  const contactRow = (c, admin) => `<div class="member" style="grid-template-columns:48px minmax(0,1fr) auto"><span class="tile lg" style="width:48px;height:48px;border-radius:50%">${ic(contactIcon(c.icon))}</span><span class="col" style="gap:0"><span class="list-title">${esc(c.name)}</span><span class="muted sm">${esc(c.role)}</span></span>
    <span class="row" style="gap:var(--space-2);flex-wrap:nowrap"><a href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ''))}" style="font-weight:600;font-size:16px">${esc(c.phone)}</a>${admin ? (S.delContact === c.id
      ? `<button class="btn btn-danger" data-act="cdel" data-id="${c.id}">Delete ${esc(c.name)}?</button><button class="btn btn-secondary" data-act="ccancel">Keep</button>`
      : `<button class="btn btn-secondary" data-act="cask" data-id="${c.id}" aria-label="Delete ${esc(c.name)}">${ic('trash')}Delete</button>`) : ''}</span></div>`;
  const emStatus = e => e.status === 'active' ? '<span class="tag tag-danger">Active</span>' : '<span class="tag tag-accent">Resolved</span>';
  const emCard = e => { const [, i, l] = emType(e.type); return `<article class="em-row ${e.status === 'active' ? 'on' : ''}"><span class="tile lg em-ic">${ic(i)}</span><span class="col" style="gap:2px"><span class="list-title" style="font-size:20px">${esc(l)} · Flat ${esc(e.flat)}</span>
    <span class="muted sm">${esc(e.user_name || '')} · ${esc(stamp(e.created_at))}${e.resolved_at ? ' · resolved ' + esc(stamp(e.resolved_at)) : ''}</span>${e.note ? `<span>${esc(e.note)}</span>` : ''}</span>
    <span class="col" style="align-items:flex-end;gap:8px">${emStatus(e)}${isAdmin() && e.status === 'active' ? `<button class="btn btn-primary" data-act="emresolve" data-id="${e.id}">Mark resolved</button>` : ''}</span></article>`; };

  // ---------- pages
  const PAGES = {
    async requests() {
      const [all, vendors, staff] = await Promise.all([API.requests.list(isAdmin() ? { status: S.filter, category: S.catFilter, source: S.srcFilter } : {}), isAdmin() ? API.vendors.list() : [], isAdmin() ? RAPI.admin.staff().catch(() => []) : []]);
      const reqs = (S.catFilter ? all.filter(isOpen) : all).sort((x, y) => isOpen(y) - isOpen(x) || y.id - x.id); // open work first
      const sel = reqs.find(r => r.id === S.selId) || reqs.find(isOpen) || reqs[0];
      const srcName = S.srcFilter === 'telegram' ? 'Telegram' : S.srcFilter === 'whatsapp' ? 'WhatsApp' : '';
      const heading = isAdmin() ? (srcName ? `${srcName} requests` : 'All requests') : S.me.resident_type === 'family' ? `Flat ${S.me.flat} requests` : 'My requests';
      let detail = '<p class="muted">Nothing here yet. Raise your first request.</p>';
      if (sel) {
        const [d, ups] = await Promise.all([API.requests.get(sel.id), RAPI.requests.updates(sel.id).catch(() => [])]);
        const next = { open: [], assigned: ['in_progress', 'closed'], in_progress: ['closed'], closed: [] }[d.status];
        const rateBlock = d.can_rate ? `<div class="col callout" style="gap:var(--space-2)"><h4>Resolved. How was the work?</h4><div class="row" style="gap:4px">${stars('rate')}</div><span class="sm" style="color:var(--color-accent-800)">Rating closes the request. The committee sees it against the vendor.</span></div>`
          : d.status === 'closed' && !d.rating && !isAdmin() ? '<p class="callout" style="margin:0">Resolved. The flat owner rates the work to close it.</p>'
          : d.rating ? `<p class="row" style="gap:6px;margin:0">${ic('star', '')}You rated this <strong>${d.rating} of 5</strong>${d.rating_comment ? ': ' + esc(d.rating_comment) : ''}.</p>` : '';
        const sv = d.ai && d.ai.vendor_id ? vendors.find(v => v.id === d.ai.vendor_id) : null;
        const chanLabel = d.source === 'whatsapp' ? ' · came in on WhatsApp' : d.source === 'telegram' ? ' · came in on Telegram' : '';
        const aiBlock = isAdmin() && d.ai ? fold('ai', `${ic('sparkle')}AI suggestion<span class="muted">${esc(d.ai.priority)} priority${d.escalated_at ? ' · escalated' : ''}</span>`,
          `<span>${esc(catLabel(d.ai.category))} · <strong>${esc(d.ai.priority)}</strong> priority${d.escalated_at ? ' · escalated' : ''}${esc(chanLabel)}</span>${d.ai.summary ? `<span class="muted sm">${esc(d.ai.summary)}</span>` : ''}
          <span class="muted xs">Suggestion only. ${esc(d.ai.source === 'llm' ? 'Written by an AI model with personal details removed.' : 'Based on keyword rules.')} The committee decides.</span>`) : '';
        // One-click suggested action the committee approves or dismisses.
        const actLabel = d.ai && d.ai.action === 'register_vehicle' ? 'Register the vehicle described in this request for Flat ' + esc(d.flat)
          : d.ai && d.ai.action === 'assign_vendor' && sv && !d.vendor_id && !d.assignee_id ? 'Assign <strong>' + esc(sv.name) + '</strong> to this request' : '';
        const actionBlock = isAdmin() && d.ai && d.ai.action && d.status !== 'closed' && actLabel ? `<div class="soft-card col" style="gap:var(--space-2);border:1px solid var(--color-accent-400)"><h6 style="margin:0">${ic('magic-wand')} Suggested action</h6>
          <p style="margin:0">${actLabel}</p><div class="row"><button class="btn btn-primary" data-act="aiaction" data-id="${d.id}">${ic('check')}Approve</button><button class="btn btn-ghost" data-act="aidismiss" data-id="${d.id}">Dismiss</button></div>
          <span class="muted xs">Nothing happens until you approve.</span></div>` : '';
        const adminBlock = isAdmin() && d.status !== 'closed' ? `<div class="soft-card col"><h6 style="margin:0">Committee</h6>
            <div class="two"><div class="field"><label for="vs">Service provider</label><select class="input" id="vs">${vendorPick(vendors, d)}</select></div>
            <div class="field"><label for="ss">Society staff (owns the job)</label><select class="input" id="ss">${staffPick(staff, d)}</select></div></div>
            <div class="row"><button class="btn btn-secondary" data-act="assign" data-id="${d.id}" data-v="${d.vendor_id || 0}" data-s="${d.assignee_id || 0}">${ic('user-plus')}Save assignment</button>${d.vendor_id && !d.assignee_id ? `<span class="muted sm">${ic('warning')} Add a staff member so the job shows on their task list.</span>` : ''}</div>
            ${d.work_done_at ? `<p class="callout" style="margin:0">${ic('check-circle')} ${esc(d.assignee_name || 'Staff')} marked the work done on ${esc(stamp(d.work_done_at))}. Check it, then mark it resolved.</p>` : ''}
            <div class="row">${next.map(s => `<button class="btn btn-primary" data-act="move" data-id="${d.id}" data-s="${s}">${s === 'closed' ? 'Mark resolved' : 'Start work'}</button>`).join('')}</div></div>` : '';
        // Cost: the estimate (committee or the assigned staff), and the head's decision when it is over the approval limit.
        const pendingCost = d.cost_status === 'pending';
        const costBlock = isAdmin() || d.est_cost != null ? fold('cost', `${ic('currency-inr')}Cost<span class="muted">${d.est_cost != null ? (pendingCost ? 'awaiting approval' : 'estimated') : 'no estimate'}</span>`, `
            ${d.est_cost != null ? `<span>${costTag(d)}</span>${d.cost_note ? `<span class="muted sm" style="white-space:pre-line">${esc(d.cost_note)}</span>` : ''}` : '<span class="muted sm">No cost estimate yet.</span>'}
            ${isAdmin() && pendingCost ? (isGov() ? `<form class="costdec col" data-id="${d.id}" style="gap:var(--space-2)"><div class="field"><label for="cdn${d.id}">Note for the decision (optional)</label><input class="input" id="cdn${d.id}" name="note" maxlength="300"></div>
              <div class="row"><button class="btn btn-primary" name="decision" value="approve">${ic('check')}Approve cost</button><button class="btn btn-secondary" name="decision" value="reject">${ic('x')}Reject cost</button></div></form>`
              : '<span class="muted sm">Waiting for the head of committee to approve. Work cannot start or close until then.</span>') : ''}
            ${isAdmin() && d.status !== 'closed' ? `<form class="estform row" data-id="${d.id}" style="align-items:flex-end"><div class="field"><label for="ea${d.id}">${d.est_cost != null ? 'Change estimate' : 'Add estimate'} (₹)</label><input class="input" id="ea${d.id}" name="amount" type="number" min="0" step="1" required inputmode="numeric" style="max-width:180px"></div>
              <div class="field grow"><label for="en${d.id}">Note</label><input class="input" id="en${d.id}" name="note" maxlength="300" placeholder="What the money is for"></div><button class="btn btn-secondary">Save estimate</button></form>` : ''}`, isAdmin() && pendingCost) : ''; // a cost waiting for the head opens itself
        const reopenBlock = d.can_reopen ? `<form class="reopenform soft-card col" data-id="${d.id}" style="gap:var(--space-2)"><h6 style="margin:0">${ic('arrow-counter-clockwise')} Not fixed?</h6>
            <div class="field"><label for="ro${d.id}">What is still wrong</label><textarea class="input" id="ro${d.id}" name="reason" required maxlength="500" placeholder="e.g. The tap started dripping again"></textarea></div>
            <div class="row"><button class="btn btn-secondary">${ic('arrow-counter-clockwise')}Reopen request</button><span class="muted sm">You can reopen within 7 days of it being resolved.</span></div></form>` : '';
        const showUpdates = ups.length || d.assignee_id;
        const updatesBlock = showUpdates ? fold('updates', `${ic('chat-text')}Job updates<span class="muted">${ups.length}</span>`, updatesList(d.id, ups)) : '';
        const historyBlock = fold('history', `${ic('clock-counter-clockwise')}History<span class="muted">${d.history.length}</span>`, d.history.map(h => `<div class="hist"><span class="muted">${esc(stamp(h.created_at))}</span><span><strong style="font-weight:600">${esc(h.action.replace('_', ' '))}</strong> ${esc(h.detail || '')} — ${esc(h.actor || 'system')}</span></div>`).join(''));
        const pics = HP.photoList(d, API.requests.photoUrl(d.id));
        const photoBlock = pics.length ? fold('photo', `${ic('images')}Photos from the resident<span class="muted">${pics.length}</span>`, HP.carousel(pics, { label: 'Photos for ' + rid(d), alt: 'Photo for ' + d.title }), true) : '';
        const assigned = [d.vendor_name, d.assignee_name ? `${d.assignee_name} (staff)` : ''].filter(Boolean).join(' + ') || 'Not yet assigned';
        const jobState = d.assignee_id ? (d.work_done_at ? 'Work done ' + stamp(d.work_done_at) : d.accepted_at ? 'Taken up ' + stamp(d.accepted_at) : 'Not taken up yet') : '';
        // At a glance: what it is, where it stands, who has it, and the one thing to do next. Everything else is folded.
        detail = `<span class="kicker">${rid(d)} · ${esc(catLabel(d.category))} · Flat ${esc(d.flat)}${d.reopen_count ? ` · reopened ${esc(d.reopen_count)}×` : ''}</span><h1 class="req-h1">${esc(d.title)}</h1>${stepper(d, d.history)}
          <div class="req-meta"><div class="col"><span class="muted xs">Assigned to</span><span>${esc(assigned)}</span>${jobState ? `<span class="muted xs">${esc(jobState)}</span>` : ''}</div>
          <div class="col"><span class="muted xs">Raised</span><span>${esc(d.resident_name)} · ${esc(day(d.created_at))}</span></div>${d.est_cost != null ? `<div class="col"><span class="muted xs">Cost</span><span>${costTag(d)}</span></div>` : ''}</div>
          <p class="req-desc">${esc(d.description)}</p>${rateBlock}${reopenBlock}${actionBlock}${adminBlock}
          <div class="req-folds">${aiBlock}${costBlock}${updatesBlock}${photoBlock}${historyBlock}</div>`;
        S.selId = d.id;
      }
      // Filters stay behind one button; what is applied shows as chips you can clear with one click.
      const nOn = (S.filter ? 1 : 0) + (S.catFilter ? 1 : 0) + (srcName ? 1 : 0);
      const filter = isAdmin() ? `<div class="req-tools"><button type="button" class="btn btn-ghost req-ftoggle" data-act="reqfilters" aria-expanded="${!!S.showFilters}">${ic('funnel-simple')}Filters${nOn ? `<span class="tag tag-accent">${nOn}</span>` : ''}${ic(S.showFilters ? 'caret-up' : 'caret-down')}</button>`
        + `${S.filter ? `<button type="button" class="tag tag-accent link-btn req-chip" data-act="clearstatus" aria-label="Clear status filter">${esc(S.filter.replace('_', ' '))} ✕</button>` : ''}${S.catFilter ? `<button type="button" class="tag tag-accent link-btn req-chip" data-act="clearcat">${esc(catLabel(S.catFilter))} ✕</button>` : ''}${srcName ? `<button type="button" class="tag tag-accent link-btn req-chip" data-act="clearsrc">Via ${esc(srcName)} ✕</button>` : ''}<a class="req-export" href="${API.admin.exportUrl}">${ic('download-simple')}CSV</a></div>`
        + (S.showFilters ? `<div class="req-filters"><div class="field"><label for="fs">Status</label><select class="input" id="fs"><option value="">Any status</option>${['open', 'assigned', 'in_progress', 'closed'].map(s => `<option value="${s}" ${S.filter === s ? 'selected' : ''}>${s.replace('_', ' ')}</option>`).join('')}</select></div>`
          + `<span class="muted xs">Category</span><span class="req-chips">${HP.CATS.map(([k, l]) => `<button type="button" class="tag ${S.catFilter === k ? 'tag-accent' : 'tag-outline'} link-btn req-chip" data-act="catfilter" data-c="${esc(k)}">${esc(l)}</button>`).join('')}</span>`
          + `<span class="muted xs">Came in on</span><span class="req-chips">${['telegram', 'whatsapp'].map(c => `<button type="button" class="tag ${S.srcFilter === c ? 'tag-accent' : 'tag-outline'} link-btn req-chip" data-act="srcfilter" data-src="${c}" data-count="0">Via ${c === 'telegram' ? 'Telegram' : 'WhatsApp'}</button>`).join('')}</span></div>` : '') : '';
      page(`<div class="split req-page"><div class="col req-list"><h2 class="req-h2">${heading}<span class="muted">${reqs.length}</span></h2>${filter}${reqs.length ? reqGroups(reqs, sel) : '<p class="muted">No requests.</p>'}</div><div class="col req-detail">${detail}</div></div>`);
    },

    async raise() {
      const tiles = CATS.map(([k, l, i]) => `<button type="button" class="cat-photo cat-pick ${S.cat === k ? 'on' : ''}" data-act="cat" data-c="${k}" aria-pressed="${S.cat === k}">${catPic(k)}<span class="cat-ic">${ic(i)}</span><span class="cat-strip"><b>${esc(l)}</b></span></button>`).join('');
      const steps = [['user-gear', 'The secretary assigns a vendor, usually the same day.'], ['bell-ringing', "You're notified of each status change."], ['star', 'Once resolved, you rate the work to close it.']];
      page(`<div class="split-eq"><form id="raiseform" class="col" style="gap:var(--space-4)"><h2>Raise a request</h2>
        <div class="field"><label id="cl">Category</label><div class="cat-pick-grid" role="group" aria-labelledby="cl">${tiles}</div></div>
        <div class="field"><label for="t">Short title</label><input class="input" id="t" name="title" required maxlength="120" placeholder="e.g. Bathroom tap dripping"></div>
        <div class="field"><label for="w">Where</label><input class="input" id="w" name="where" value="Flat ${esc(S.me.flat)}" maxlength="100"></div>
        <div class="field"><label for="d">What's happening</label><textarea class="input" id="d" name="description" maxlength="1800" placeholder="When it started, how bad it is, best time to visit"></textarea></div>
        <div class="row"><button class="btn btn-primary">${ic('paper-plane-tilt')}Submit request</button><span class="muted sm">The committee is notified straight away.</span></div></form>
        <div class="col" style="gap:var(--space-4);padding-top:52px">${HP.photoPicker('raise', { label: 'Add photos', cls: 'pp-lg' })}
        <h6 style="margin:0">What happens next</h6>${steps.map(([i, t]) => `<div class="row" style="flex-wrap:nowrap">${ic(i, '')}<span>${t}</span></div>`).join('').replace(/<i /g, '<i style="font-size:26px;color:var(--color-accent-700)" ')}</div></div>`);
    },

    async household() {
      const ms = await API.household.list();
      const tiles = [['family', 'users', 'Family member', 'Added by owner'], ['tenant', 'house-line', 'Tenant', 'Rent agreement']].map(([k, i, l, s]) => `<button type="button" class="type-tile ${S.rtype === k ? 'on' : ''}" data-act="rtype" data-t="${k}">${ic(i)}<b>${l}</b><span>${s}</span></button>`).join('');
      page(`<div class="split-eq"><div class="col" style="gap:var(--space-4)"><h2>Your household</h2>
        <div class="two">${ms.map((m, i) => `<div class="member"><span class="avatar ${i ? 'blue' : ''}" style="width:44px;height:44px">${esc(initials(m.name))}</span><span class="col" style="gap:2px"><span class="list-title" style="font-size:16px">${esc(m.name)}</span><span class="row xs" style="gap:6px">${esc(TYPE[m.resident_type] || m.resident_type)}<span class="tag ${m.status === 'approved' ? 'tag-accent' : 'tag-accent-2'}">${m.status === 'approved' ? 'Active' : 'Pending approval'}</span></span></span></div>`).join('')}</div>
        ${allowed('rent') ? `<button type="button" class="btn btn-secondary" style="align-self:flex-start" data-act="nav" data-page="rent">${ic('currency-inr')}Rent: your UPI ID and payments to confirm</button>` : ''}
        <h3 style="margin-top:var(--space-4)">Add someone to ${esc(S.me.flat)}</h3><p style="margin:0">Add a family member or a tenant. The committee approves before their account is active.</p>
        <form id="hhform" class="col"><div class="type-tiles" role="group" aria-label="Type" style="grid-template-columns:repeat(2,minmax(0,1fr))">${tiles}</div>
        <div class="two"><div class="field"><label for="hn">Full name</label><input class="input" id="hn" name="name" required maxlength="100"></div><div class="field"><label for="hp">Mobile</label><input class="input" id="hp" name="phone" maxlength="20"></div></div>
        <div class="two"><div class="field"><label for="he">Email</label><input class="input" id="he" name="email" type="email" required></div><div class="field"><label for="hw">Temporary password (8+ characters)</label><input class="input" id="hw" name="password" type="password" minlength="8" required autocomplete="new-password"></div></div>
        <label class="consent"><input type="checkbox" name="consent" required>I confirm this person agrees to ${esc(SOCIETY.name)} storing these details to manage society services (DPDP Act, 2023).</label>
        <div class="row"><button class="btn btn-primary">Send for approval</button><span class="ok" id="hhok"></span></div></form></div>
        <div style="height:420px;border-radius:22px;overflow:hidden;margin-top:52px">${photoSlot('Sahyadri Heights', 'users-three')}</div></div>`);
    },

    async lease() {
      const [lease, contacts] = await Promise.all([API.lease.get(), API.contacts.list()]); const li = leaseInfo(lease);
      if (!li) return page('<h2>Your lease</h2><p class="callout">No lease is on file yet. The committee adds it after verifying your rent agreement.</p>');
      page(`<div class="split-eq" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><div class="col" style="gap:var(--space-4)"><h2>Your lease</h2>
        <div class="hero"><div class="row soft sm" style="gap:8px;font-weight:600">${ic('calendar-check')}Lease on ${esc(S.me.flat)}</div><div class="fig" style="font-size:48px;margin-top:10px">${li.left} days left</div>
        <div class="soft" style="margin-top:6px">Ends ${esc(li.ends)} · renewal notice due by ${esc(li.renewBy)}</div>
        <div style="height:8px;border-radius:8px;background:color-mix(in srgb,var(--color-bg) 22%,transparent);margin-top:18px;overflow:hidden"><span style="display:block;height:100%;width:${li.pct}%;background:var(--color-accent-300)"></span></div></div>
        <div class="soft-card">${li.rows.map(([i, k, v]) => `<div class="kv">${ic(i)}<span class="muted">${esc(k)}</span><span style="font-weight:600">${esc(v)}</span></div>`).join('')}</div></div>
        ${contacts.length ? `<div class="col"><h6 style="margin:0;padding-top:12px">Who to call</h6>${contacts.map(c => contactRow(c, false)).join('')}</div>` : ''}</div>`);
    },

    async emergency() {
      const list = await API.emergencies.list();
      const tiles = EMERGENCY_TYPES.map(([k, i, l]) => `<button type="button" class="em-tile ${S.emType === k ? 'on' : ''}" data-act="emsel" data-k="${k}" aria-pressed="${S.emType === k}">${ic(i)}<span>${esc(l)}</span></button>`).join('');
      const [, ci, cl] = S.emType ? emType(S.emType) : [0, 'siren', ''];
      const confirm = S.emType ? `<form id="emform" class="em-confirm col" role="alertdialog" aria-label="Confirm emergency alert"><div class="row" style="gap:12px;flex-wrap:nowrap"><span class="tile lg em-ic">${ic(ci)}</span><h3 style="margin:0">Send ${esc(cl)} alert for Flat ${esc(S.me.flat)}?</h3></div>
        <p class="em-warn" style="margin:0">${ic('warning')}The committee is alerted immediately. Only send this in a real emergency. Call the emergency services yourself if someone is in danger.</p>
        <div class="field"><label for="emn">Add a note (optional)</label><textarea class="input" id="emn" name="note" maxlength="300" placeholder="Where you are, what is happening"></textarea></div>
        <div class="row"><button class="btn btn-danger">${ic('siren')}Send alert</button><button type="button" class="btn btn-secondary" data-act="emcancel">Cancel</button></div></form>` : '';
      page(`<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Emergency</h2><p style="margin:0;font-size:18px">Tap what is happening. You will be asked to confirm before the committee is alerted.</p>
        <div class="em-grid">${tiles}</div>${confirm}
        <h6 style="margin:var(--space-4) 0 0">Recent alerts for your flat</h6>${list.map(e => emCard(e)).join('') || '<p class="muted">No alerts raised.</p>'}</div>`);
    },

    async emergencies() {
      const list = await API.emergencies.list();
      const act = list.filter(e => e.status === 'active'), done = list.filter(e => e.status !== 'active');
      page(`<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Emergencies</h2>
        ${act.length ? `<div class="em-banner" role="alert">${ic('siren')}<b>${act.length} active emergenc${act.length > 1 ? 'ies' : 'y'}</b></div>${act.map(emCard).join('')}` : '<p class="callout" style="margin:0">No active emergencies.</p>'}
        <h6 style="margin:var(--space-4) 0 0">Resolved</h6>${done.map(emCard).join('') || '<p class="muted">Nothing resolved yet.</p>'}</div>`);
    },

    async contacts() {
      const cs = await API.contacts.list();
      const icons = (CONTACT_ICONS.length ? CONTACT_ICONS : ['phone']).map(c => Array.isArray(c) ? c : [c, c]);
      if (!isAdmin()) return page(`<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Who to call</h2>${cs.map(c => contactRow(c, false)).join('') || '<p class="muted">No contacts yet.</p>'}</div>`);
      page(`<div class="split-eq" style="grid-template-columns:minmax(0,1fr) minmax(0,440px)"><div class="col"><h2>Society contacts</h2><p class="muted" style="margin:0">Residents see these under "Who to call".</p>${cs.map(c => contactRow(c, true)).join('') || '<p class="muted">No contacts yet.</p>'}</div>
        <form id="cform" class="col"><h3>Add contact</h3><div class="field"><label for="cn">Name</label><input class="input" id="cn" name="name" required maxlength="100"></div><div class="field"><label for="cr">Role</label><input class="input" id="cr" name="role" required maxlength="100" placeholder="Security desk"></div>
        <div class="field"><label for="cp">Phone</label><input class="input" id="cp" name="phone" required maxlength="20" inputmode="tel"></div>
        <div class="field"><label for="ci">Icon</label><select class="input" id="ci" name="icon">${icons.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select></div>
        <p class="err" id="cerr" role="alert"></p><div><button class="btn btn-primary">Add contact</button></div></form></div>`);
    },

    async notices() {
      const ns = await API.notices.list();
      const form = isAdmin() ? `<form id="nform" class="col" style="gap:var(--space-4)"><h2>Broadcast a notice</h2><div class="field"><label for="nt">Headline</label><input class="input" id="nt" name="title" required maxlength="150" placeholder="e.g. Diwali lighting in the courtyard"></div>
        <div class="field"><label for="nb">Details</label><textarea class="input" id="nb" name="body" required maxlength="5000"></textarea></div>${HP.photoPicker('notice', { label: 'Add photos (optional)' })}<div class="row"><button class="btn btn-primary">${ic('megaphone')}Post and notify residents</button><button type="button" class="btn btn-secondary" data-act="draftnotice">${ic('sparkle')}Draft with AI</button></div><span class="muted sm">Type a few rough words in Details, then Draft with AI. Check the text before you post.</span></form>` : '';
      // Notices with photos show them as a carousel; a photo opens the full-screen zoom viewer (HP.carousel in common.js).
      const card = (n, small) => `<article class="notice-card${small ? ' sm-card' : ''}"><span class="tile lg">${ic(noticeIcon(n))}</span><span class="col" style="gap:4px;min-width:0"><span class="muted sm">${esc(day(n.created_at))} · ${esc(n.author)}</span><span class="list-title" style="font-size:${small ? 18 : 22}px">${esc(n.title)}</span><span style="white-space:pre-line">${esc(n.body)}</span>${HP.carousel(HP.photoList(n), { label: 'Photos for the notice ' + n.title, alt: n.title, cls: 'cz-notice' })}</span></article>`;
      page(isAdmin() ? `<div class="split-eq" style="grid-template-columns:minmax(0,560px) minmax(0,1fr)">${form}<div class="col" style="gap:var(--space-4)"><h6 style="margin:0">On the board</h6>${ns.map(n => card(n, true)).join('') || '<p class="muted">No notices.</p>'}</div></div>`
        : `<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Notice board</h2>${ns.map(n => card(n)).join('') || '<p class="muted">No notices.</p>'}</div>`);
    },

    async gatepass() {
      const [passes, me] = await Promise.all([API.gate.passes(), isAdmin() ? Promise.resolve(null) : API.gate.me()]);
      const loc = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      const now = new Date(), later = new Date(now.getTime() + 864e5);
      const sel = passes.find(p => p.id === S.gpSel) || (S.gpNew && S.gpNew.id === S.gpSel ? S.gpNew : null);
      const tag = p => ({ active: '<span class="tag tag-accent">Active</span>', used: '<span class="tag tag-neutral">Used</span>', cancelled: '<span class="tag tag-danger">Cancelled</span>', expired: '<span class="tag tag-neutral">Expired</span>' }[p.status] || `<span class="tag tag-neutral">${esc(p.status)}</span>`);
      const card = p => {
        const code = gateCode(p.code), when = p.valid_from ? `${stamp(p.valid_from)} to ${stamp(p.valid_until)}` : '';
        const text = `Gate pass for ${p.visitor_name || 'visitor'} at ${SOCIETY.name}. Show this code at the gate: ${code}${when ? '. Valid ' + when : ''}.`;
        const isLive = !p.status || p.status === 'active';
        return `<section class="form-card gate-card col" id="gpcard" aria-label="Gate pass"><div class="row" style="justify-content:space-between"><h3>${esc(p.visitor_name || 'Visitor')}</h3><button class="link-btn" data-act="gpclose">Close</button></div>
          <div class="gate-qr">${HP.qrSvg(p.qr || 'HSP:' + p.token, 260)}</div><div class="gate-code" aria-label="Pass code">${esc(code)}</div>
          <p class="muted" style="margin:0;text-align:center">${p.purpose ? esc(p.purpose) + ' · ' : ''}${esc(when)}</p>
          <div class="row" style="justify-content:center">${isLive ? `<button class="btn btn-primary" data-act="gshare" data-text="${esc(text)}">${ic('share-network')}Share code</button>` : tag(p)}
          ${isLive ? (S.gpCancel === p.id ? `<button class="btn btn-danger" data-act="gpcancel" data-id="${p.id}">Cancel this pass?</button><button class="btn btn-secondary" data-act="gpkeep">Keep</button>` : `<button class="btn btn-secondary" data-act="gpask" data-id="${p.id}">${ic('prohibit')}Cancel pass</button>`) : ''}</div></section>`;
      };
      const row = p => `<button class="list-row ${S.gpSel === p.id ? 'on' : ''}" data-act="gpshow" data-id="${p.id}"><span class="tile">${ic('qr-code')}</span><span class="col" style="gap:4px"><span class="muted xs">${esc(stamp(p.valid_from))} to ${esc(stamp(p.valid_until))}${p.created_by_name ? ' · ' + esc(p.created_by_name) : ''}${isAdmin() ? ' · ' + esc(p.flat) : ''}</span><span class="list-title">${esc(p.visitor_name)}</span><span style="align-self:flex-start">${tag(p)}</span></span></button>`;
      const mine = !me ? '' : `<section class="form-card gate-card col"><h3>My gate QR</h3><p class="muted" style="margin:0">Show this at the gate to walk in. The same code is what gets written to an NFC tag or key fob.</p>
        <div class="gate-qr">${HP.qrSvg(me.qr || 'HSP:' + me.token, 240)}</div>
        <div class="row">${S.gmRot ? `<button class="btn btn-danger" data-act="gmrot">Reset the QR? The old one stops working</button><button class="btn btn-secondary" data-act="gmkeep">Keep</button>` : `<button class="btn btn-secondary" data-act="gmask">${ic('arrows-clockwise')}Reset my QR</button>`}</div></section>`;
      page(`<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Gate pass</h2><div class="split-eq" style="grid-template-columns:minmax(0,480px) minmax(0,1fr);align-items:start">
        <div class="col" style="gap:var(--space-4)"><form id="gpform" class="form-card col"><h3>New visitor pass</h3>
          <div class="field"><label for="gpn">Visitor name</label><input class="input" id="gpn" name="visitor_name" required maxlength="100"></div>
          <div class="field"><label for="gpp">Purpose</label><input class="input" id="gpp" name="purpose" maxlength="100" placeholder="Delivery, guest, plumber"></div>
          <div class="two"><div class="field"><label for="gpf">Valid from</label><input class="input" id="gpf" name="valid_from" type="datetime-local" required value="${loc(now)}"></div>
          <div class="field"><label for="gpu">Valid until</label><input class="input" id="gpu" name="valid_until" type="datetime-local" required value="${loc(later)}"></div></div>
          <p class="err" id="gperr" role="alert"></p><div><button class="btn btn-primary">${ic('qr-code')}Create pass</button></div></form>${mine}</div>
        <div class="col" style="gap:var(--space-4)">${sel ? card(sel) : ''}<h3 style="margin:0">${isAdmin() ? 'All passes' : 'Passes for your flat'}</h3>${passes.map(row).join('') || '<p class="muted">No passes yet.</p>'}</div></div></div>`);
    },

    async gate() {
      page(`<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Gate</h2>
        <form id="gvform" class="gate-verify col" novalidate><label for="gcode" class="gate-lbl">Visitor code or pasted token</label>
          <input class="input gate-input" id="gcode" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="200" placeholder="000 000">
          <div class="row"><button class="btn btn-primary gate-btn">${ic('shield-check')}Verify</button><button type="button" class="btn btn-secondary gate-btn" data-act="gscan" id="gscanbtn" hidden>${ic('camera')}Scan QR</button></div>
          <p class="muted" id="gnoscan" hidden style="margin:0">Scanning is not supported in this browser; type the code.</p></form>
        <div id="gscanbox" class="gate-scan" hidden><video id="gvideo" playsinline muted></video><button type="button" class="btn btn-secondary" data-act="gscanstop">Stop scanning</button></div>
        <div id="gres" aria-live="assertive"></div>
        <h3 style="margin:0">Recent entries</h3><div id="glog"></div></div>`);
      const can = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.BarcodeDetector);
      $('#gscanbtn').hidden = !can; $('#gnoscan').hidden = can;
      const i = $('#gcode'); if (i) i.focus();
      await refreshGateLog();
    },

    async gatelog() {
      page('<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Entry log</h2><div id="glog"></div></div>');
      await refreshGateLog();
    },

    async alerts() {
      const ns = await API.notifications.list();
      page(`<div class="col" style="max-width:none"><h2>Alerts</h2>${ns.map(n => `<p class="row" style="gap:8px;margin:0">${n.is_read ? '' : '<span class="tag tag-accent-2">new</span>'}<span>${esc(n.message)}</span><span class="muted xs">${esc(stamp(n.created_at))}</span></p>`).join('') || '<p class="muted">No alerts.</p>'}</div>`);
      await API.notifications.markRead();
    },

    async approvals() {
      const us = (await API.admin.users()).filter(u => u.role !== 'admin');
      const ordered = [...us.filter(u => u.status === 'pending'), ...us.filter(u => u.status !== 'pending').slice(0, 10)];
      page(`<div class="col" style="max-width:none;gap:var(--space-4)"><h2>Verification: approval queue</h2><p style="margin:0">Check each person against the flat register before approving.</p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Resident</th><th>Flat</th><th>Type</th><th>Submitted</th><th></th></tr></thead><tbody>${ordered.map(u => `<tr><td><span class="row" style="gap:var(--space-2);flex-wrap:nowrap"><span class="avatar light">${esc(initials(u.name))}</span><span class="col" style="gap:0"><strong style="font-weight:600">${esc(u.name)}</strong><span class="muted xs">${esc(u.email)}</span>${u.email_verified ? `<span class="tag tag-accent ev-tag">${ic('seal-check')}Email confirmed</span>` : `<span class="row" style="gap:6px;flex-wrap:wrap"><span class="tag tag-accent-2 ev-tag">${ic('envelope-simple')}Email not confirmed</span>${u.status === 'pending' ? `<button class="link-btn xs" data-act="evresend" data-id="${u.id}">Resend link</button>` : ''}</span>`}</span></span></td>
          <td>${esc(u.flat)}</td><td>${esc(TYPE[u.resident_type] || '')}</td><td>${esc(day(u.created_at))}</td>
          <td>${u.status === 'pending' ? `<span class="row" style="gap:var(--space-1);justify-content:flex-end;flex-wrap:nowrap"><button class="btn btn-primary" data-act="decidecard" data-id="${u.id}" data-name="${esc(u.name)}" title="Approve, then tap the card you hand them">${ic('contactless-payment')}Approve + card</button><button class="btn btn-secondary" data-act="decide" data-id="${u.id}" data-d="approve">Approve</button><button class="btn btn-secondary" data-act="decide" data-id="${u.id}" data-d="reject">Reject</button></span>` : `<span class="tag ${u.status === 'approved' ? 'tag-accent' : 'tag-accent-2'}">${u.status === 'approved' ? 'Approved' : 'Rejected'}</span>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No residents yet.</td></tr>'}</tbody></table></div></div>`);
    },

    async leases() {
      const ts = await API.admin.leases();
      const sel = ts.find(t => t.user_id === S.leaseId) || ts[0];
      const row = t => { const li = leaseInfo(t.end_date ? t : null);
        return `<button class="lease-item ${sel && sel.user_id === t.user_id ? 'on' : ''}" data-act="lease" data-id="${t.user_id}"><span class="avatar light" style="width:40px;height:40px">${esc(initials(t.name))}</span>
          <span class="col" style="gap:2px"><span class="list-title" style="font-size:16px">${esc(t.name)}</span><span class="muted xs">Flat ${esc(t.flat)}</span>
          <span style="align-self:flex-start">${li ? `<span class="tag ${li.left < 60 ? 'tag-accent-2' : 'tag-accent'}">${li.left} days left</span>` : '<span class="tag tag-neutral">No lease on file</span>'}</span></span></button>`; };
      page(`<div class="col"><h2>Tenant leases</h2><p class="muted" style="margin:0">Record each tenant's lease after checking the rent agreement. Tenants see these details under "My lease".</p></div>
        ${ts.length ? `<div class="lease-grid"><div class="col" style="gap:var(--space-1)">${ts.map(row).join('')}</div>${leaseForm(sel)}</div>` : '<p class="callout">No approved tenants yet. Approve a tenant first.</p>'}`);
      if (sel) S.leaseId = sel.user_id;
    },

    async vendors() {
      const vs = await API.vendors.list();
      page(`<div class="split-eq" style="grid-template-columns:minmax(0,1fr) minmax(0,480px)"><div class="col"><h2>Vendors</h2>${S.vErr ? `<p class="err" role="alert">${esc(S.vErr)}</p>` : ''}${vs.map(vendorRow).join('') || '<p class="muted">No vendors yet.</p>'}</div>
        <form id="vform" class="col"><h3>Add vendor</h3><div class="field"><label for="vn">Name</label><input class="input" id="vn" name="name" required maxlength="100"></div><div class="field"><label for="vt">Trade</label><select class="input" id="vt" name="trade" required>${tradeOpts('')}</select></div>
        <div class="field"><label for="vp">Phone</label><input class="input" id="vp" name="phone" maxlength="20"></div><div><button class="btn btn-primary">Add vendor</button></div></form></div>`);
    },

    async audit() {
      const a = await API.admin.audit();
      page(`<div class="col" style="max-width:none"><h2>Monitor: audit trail</h2><p class="muted" style="margin:0">Every state change: who, what, when. Latest 200.</p>${a.map(x => `<div class="hist"><span class="muted">${esc(stamp(x.created_at))}</span><span><strong style="font-weight:600">${esc(x.action.replace('_', ' '))}</strong> · ${esc(x.entity)} ${esc(x.entity_id)} ${esc(x.detail || '')} — ${esc(x.actor || 'system')}</span></div>`).join('')}</div>`);
    },
  };
  PAGES.adminNotices = PAGES.notices;
  // A vendor's trade is a request category, so AI triage can match it; a legacy trade outside the list stays as its own option.
  const tradeOpts = cur => (cur ? '' : '<option value="" selected disabled>Choose a trade</option>')
    + (cur && !CATS.some(([k]) => k === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : '')
    + CATS.map(([k, l]) => `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const vendorRow = v => S.editVendor === v.id
    ? `<form class="member veform" data-id="${v.id}" style="grid-template-columns:minmax(0,1fr);gap:var(--space-2)"><div class="three"><div class="field"><label for="ven${v.id}">Name</label><input class="input" id="ven${v.id}" name="name" required maxlength="100" value="${esc(v.name)}"></div>
      <div class="field"><label for="vet${v.id}">Trade</label><select class="input" id="vet${v.id}" name="trade" required>${tradeOpts(v.trade)}</select></div><div class="field"><label for="vep${v.id}">Phone</label><input class="input" id="vep${v.id}" name="phone" maxlength="20" value="${esc(v.phone || '')}"></div></div>
      <div class="row"><button class="btn btn-primary">Save</button><button type="button" class="btn btn-secondary" data-act="vcancel">Cancel</button></div></form>`
    : `<div class="member" style="grid-template-columns:44px minmax(0,1fr) auto auto"><span class="avatar light" style="width:44px;height:44px">${esc(initials(v.name))}</span><span class="col" style="gap:0"><span class="list-title" style="font-size:16px">${esc(v.name)}</span><span class="muted sm">${esc(v.trade)}</span></span><span class="sm">${esc(v.phone || '')}</span>
      <span class="row" style="gap:var(--space-1);flex-wrap:nowrap">${S.delVendor === v.id ? `<button class="btn btn-danger" data-act="vdel" data-id="${v.id}">Delete ${esc(v.name)}?</button><button class="btn btn-secondary" data-act="vcancel">Keep</button>`
      : `<button class="btn btn-secondary" data-act="vedit" data-id="${v.id}" aria-label="Edit ${esc(v.name)}">${ic('pencil-simple')}Edit</button><button class="btn btn-secondary" data-act="vask" data-id="${v.id}" aria-label="Delete ${esc(v.name)}">${ic('trash')}</button>`}</span></div>`;
  const leaseForm = t => `<form id="leaseform" class="form-card" data-id="${t.user_id}"><div class="row" style="justify-content:space-between"><h3>${esc(t.name)} · Flat ${esc(t.flat)}</h3><span class="ok" id="leaseok"></span></div>
    <div class="two"><div class="field"><label for="ls">Lease starts</label><input class="input" id="ls" name="start_date" type="date" required value="${esc(t.start_date || '')}"></div>
    <div class="field"><label for="le">Lease ends</label><input class="input" id="le" name="end_date" type="date" required value="${esc(t.end_date || '')}"></div></div>
    <div class="two"><div class="field"><label for="lo">Flat owner</label><input class="input" id="lo" name="owner_name" maxlength="100" value="${esc(t.owner_name || '')}"></div>
    <div class="field"><label for="lp">Owner phone</label><input class="input" id="lp" name="owner_phone" maxlength="20" inputmode="tel" value="${esc(t.owner_phone || '')}"></div></div>
    <div class="three"><div class="field"><label for="lv">Police verified on</label><input class="input" id="lv" name="police_verified_on" type="date" value="${esc(t.police_verified_on || '')}"></div>
    <div class="field"><label for="la">Rent agreement</label><input class="input" id="la" name="agreement" maxlength="200" placeholder="Registered, on file" value="${esc(t.agreement || '')}"></div>
    <div class="field"><label for="lk">Parking</label><input class="input" id="lk" name="parking" maxlength="100" placeholder="Slot C-14" value="${esc(t.parking || '')}"></div></div>
    <div class="row"><button class="btn btn-primary">${ic('floppy-disk')}Save lease</button><span class="muted sm">The tenant is notified.</span></div></form>`;

  // ---------- gate helpers
  const gateCode = c => String(c || '').replace(/\D/g, '').replace(/(\d{3})(?=\d)/, '$1 ');
  const logTable = rows => `<div class="table-wrap"><table class="table gate-table"><thead><tr><th>Time</th><th>Who</th><th>Flat</th><th>Result</th><th>Reason</th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(stamp(x.created_at))}</td><td>${esc(x.subject || '')}</td><td>${esc(x.flat || '')}</td><td><span class="tag ${x.result === 'allowed' ? 'tag-accent' : 'tag-danger'}">${x.result === 'allowed' ? 'Allowed' : 'Denied'}</span></td><td>${esc(x.reason || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No entries yet.</td></tr>'}</tbody></table></div>`;
  async function refreshGateLog() {
    if (!$('#glog')) return;
    try { const rows = await API.gate.log(); const b = $('#glog'); if (b) b.innerHTML = logTable(rows); } catch (e) { const b = $('#glog'); if (b) b.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  let gateTimer = null;
  function showGateResult(h) {
    const r = $('#gres'); if (!r) return;
    r.innerHTML = h; clearTimeout(gateTimer); gateTimer = setTimeout(() => { const x = $('#gres'); if (x) x.innerHTML = ''; }, 8000);
    const i = $('#gcode'); if (i) { i.value = ''; i.focus(); }
  }
  async function gateVerify(body) {
    stopScan();
    let h;
    try {
      const r = await API.gate.verify(body), ok = r.result === 'allowed';
      const who = r.kind === 'resident' ? [r.name, r.flat ? 'Flat ' + r.flat : ''] : [r.name, r.flat ? 'Visiting flat ' + r.flat : '', r.purpose];
      h = ok ? `<div class="gate-res gate-ok" role="alert">${ic('check-circle')}<div class="gate-big">ALLOWED</div><div class="gate-sub">${who.filter(Boolean).map(esc).join(' · ')}</div></div>`
        : `<div class="gate-res gate-no" role="alert">${ic('x-circle')}<div class="gate-big">DENIED</div><div class="gate-sub">${esc(r.reason || 'This code is not valid.')}</div></div>`;
    } catch (x) { h = `<div class="gate-res gate-no" role="alert">${ic('x-circle')}<div class="gate-big">DENIED</div><div class="gate-sub">${esc(x.message)}</div></div>`; }
    showGateResult(h); await refreshGateLog();
  }
  let scanStream = null, scanOn = false;
  function stopScan() {
    scanOn = false;
    if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; }
    const v = document.getElementById('gvideo'); if (v) v.srcObject = null;
    const b = document.getElementById('gscanbox'); if (b) b.hidden = true;
  }
  async function startScan() {
    if (scanOn) return;
    try {
      const det = new BarcodeDetector({ formats: ['qr_code'] });
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const v = $('#gvideo'); if (!v) return stopScan();
      v.srcObject = scanStream; $('#gscanbox').hidden = false; await v.play(); scanOn = true;
      const loop = async () => {
        if (!scanOn) return;
        try { const f = await det.detect(v); if (f.length && f[0].rawValue) { const val = f[0].rawValue; stopScan(); return gateVerify({ token: val }); } } catch (e) { /* frame not ready */ }
        setTimeout(loop, 250);
      };
      loop();
    } catch (x) { stopScan(); toast('Could not open the camera: ' + (x.message || 'permission denied'), 'error'); }
  }

  // ---------- events (delegated; no inline handlers under the CSP)
  const closeGroups = () => document.querySelectorAll('.nav-grp.open').forEach(g => { g.classList.remove('open'); const h = g.querySelector('.nav-grp-h'); if (h) h.setAttribute('aria-expanded', 'false'); });
  document.addEventListener('click', e => { if (!e.target.closest('.nav-grp')) closeGroups(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeGroups(); });
  // Category photos: /img/categories/<key>.svg. If one is missing it is removed and the solid dark-teal card with the icon shows instead.
  document.addEventListener('error', e => { const t = e.target; if (t && t.classList && t.classList.contains('cat-img')) t.remove(); }, true);
  document.addEventListener('load', e => { const t = e.target; if (t && t.classList && t.classList.contains('cat-img') && t.parentElement) t.parentElement.classList.add('has-img'); }, true);
  const catPic = () => ''; // category tiles are icon cards now (no images)
  const ACT = {
    evagain: async () => { try { const r = await HP.api('POST', '/api/verify-email/resend', { email: S.regDone && S.regDone.email }); toast(r.message); } catch (x) { toast(x.message, 'error'); } },
    evresend: async el => { try { const r = await HP.api('POST', `/api/admin/users/${el.dataset.id}/verify-email`); toast(r.result === 'sent' ? 'A new confirmation link was sent' : 'No email could be sent right now'); } catch (x) { toast(x.message, 'error'); } },
    reqpast: () => { S.showPast = !S.showPast; render(); },
    reqmore: () => { S.reqLimit = (S.reqLimit || REQ_PAGE) + REQ_PAGE; refresh(); },
    reqfilters: () => { S.showFilters = !S.showFilters; refresh(); },
    clearstatus: () => { S.filter = ''; refresh(); },
    catfilter: el => { S.catFilter = el.dataset.c; S.srcFilter = ''; S.filter = ''; go('requests'); }, // a category card means all not-yet-closed work in that category
    clearcat: () => { S.catFilter = ''; S.filter = ''; refresh(); },
    srcfilter: el => { try { localStorage.setItem('hp.seen.' + el.dataset.src, el.dataset.count || '0'); } catch {} S.srcFilter = el.dataset.src; S.catFilter = ''; S.filter = ''; S.selId = null; go('requests'); }, // a "Via WhatsApp/Telegram" card lists requests from that channel
    clearsrc: () => { S.srcFilter = ''; refresh(); },
    lease: el => { S.leaseId = Number(el.dataset.id); render(); },
    navpos: () => { S.nav.pos = S.nav.pos === 'top' ? 'side' : 'top'; saveNav(); applyNav(); },
    navhide: () => { S.nav.hidden = !S.nav.hidden; saveNav(); applyNav(); if (!S.nav.hidden) { const f = document.querySelector('.side-link.on'); if (f) f.focus(); } },
    navgroup: el => {
      const g = el.closest('.nav-grp'); if (!g) return;
      if (S.nav.pos === 'top') { const was = g.classList.contains('open'); closeGroups(); if (!was) { g.classList.add('open'); el.setAttribute('aria-expanded', 'true'); } return; }
      const c = g.classList.toggle('collapsed'); el.setAttribute('aria-expanded', String(!c)); saveCollapsed(g.dataset.g, c);
    },
    nav: el => go(el.dataset.page, el.dataset.sel ? Number(el.dataset.sel) : null),
    open: el => go(el.dataset.page || 'requests', Number(el.dataset.id)),
    logout: async () => { stopScan(); await API.auth.logout(); S.me = null; S.mode = 'login'; render(); },
    pwtoggle: el => { const i = document.getElementById('pw'); if (!i) return; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; el.setAttribute('aria-pressed', String(show)); el.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); el.innerHTML = ic(show ? 'eye-slash' : 'eye'); i.focus(); },
    mode: el => { if (el && el.getAttribute('role') === 'tab' && el.classList.contains('on')) return; S.mode = S.mode === 'login' ? 'register' : 'login'; render(); },
    regtype: el => { const was = S.regType; S.regType = el.dataset.t; document.querySelectorAll('[data-act=regtype]').forEach(b => b.classList.toggle('on', b === el)); if ((was === 'owner') !== (S.regType === 'owner')) syncFlat(); },
    rtype: el => { S.rtype = el.dataset.t; document.querySelectorAll('[data-act=rtype]').forEach(b => b.classList.toggle('on', b === el)); },
    cat: el => { S.cat = el.dataset.c; document.querySelectorAll('[data-act=cat]').forEach(b => { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', b === el); }); },
    rate: async el => { await API.requests.rate(S.selId, Number(el.dataset.n)); toast('Thanks for rating. Request closed.'); render(); },
    assign: async el => {
      const v = $('#vs').value, s = $('#ss').value; if (!v && !s) return toast('Choose a service provider and a staff member', 'error');
      const done = [];
      if (v && Number(v) !== Number(el.dataset.v || 0)) { await API.requests.assign(el.dataset.id, Number(v)); done.push('service provider'); }
      if (s && Number(s) !== Number(el.dataset.s || 0)) { await RAPI.requests.assignStaff(el.dataset.id, Number(s)); done.push('staff member'); }
      toast(done.length ? 'Assigned ' + done.join(' and ') : 'No change'); render();
    },
    aiaction: async el => { try { const r = await API.requests.aiAction(el.dataset.id); toast(r.plate ? 'Registered ' + r.plate : r.vendor ? 'Assigned ' + r.vendor : 'Done'); } catch (e) { toast(e.message, 'error'); } render(); },
    aidismiss: async el => { try { await API.requests.aiDismiss(el.dataset.id); toast('Suggestion dismissed'); } catch (e) { toast(e.message, 'error'); } render(); },
    draftnotice: async el => {
      const rough = (($('#nb') || {}).value || ($('#nt') || {}).value || '').trim();
      if (rough.length < 5) return toast('Type a few words in Details first', 'error');
      el.disabled = true;
      try { const d = await API.admin.draftNotice(rough); $('#nt').value = d.title; $('#nb').value = d.body; toast('Draft ready. Check it before posting.'); } finally { el.disabled = false; }
    },
    move: async el => { await API.requests.setStatus(el.dataset.id, el.dataset.s); toast(el.dataset.s === 'closed' ? 'Marked resolved. The resident can now rate it.' : 'Work started'); render(); },
    emsel: el => { S.emType = el.dataset.k; render().then(() => { const n = $('#emn'); if (n) { n.scrollIntoView({ block: 'center' }); n.focus(); } }); },
    emcancel: () => { S.emType = null; render(); },
    emresolve: async el => { await API.emergencies.resolve(el.dataset.id); toast('Marked resolved'); render(); },
    cask: el => { S.delContact = Number(el.dataset.id); render(); },
    ccancel: () => { S.delContact = null; render(); },
    cdel: async el => { S.delContact = null; await API.contacts.remove(el.dataset.id); toast('Contact deleted'); render(); },
    vedit: el => { S.editVendor = Number(el.dataset.id); S.delVendor = null; S.vErr = ''; render(); },
    vask: el => { S.delVendor = Number(el.dataset.id); S.editVendor = null; S.vErr = ''; render(); },
    vcancel: () => { S.delVendor = S.editVendor = null; S.vErr = ''; render(); },
    vdel: async el => { try { await API.vendors.remove(el.dataset.id); S.delVendor = null; S.vErr = ''; toast('Vendor deleted'); } catch (x) { S.delVendor = null; S.vErr = x.message; } render(); },
    gpshow: el => { S.gpSel = Number(el.dataset.id); S.gpCancel = null; render().then(() => { const c = $('#gpcard'); if (c) c.scrollIntoView({ block: 'center' }); }); },
    gpclose: () => { S.gpSel = null; S.gpCancel = null; render(); },
    gpask: el => { S.gpCancel = Number(el.dataset.id); render(); },
    gpkeep: () => { S.gpCancel = null; render(); },
    gpcancel: async el => { S.gpCancel = null; try { await API.gate.cancel(el.dataset.id); toast('Pass cancelled'); } catch (x) { toast(x.message, 'error'); } render(); },
    gshare: async el => {
      const text = el.dataset.text;
      if (navigator.share) { try { await navigator.share({ title: 'Gate pass', text }); } catch (x) { /* dismissed */ } return; }
      try { await navigator.clipboard.writeText(text); toast('Pass details copied'); } catch (x) { toast('Could not copy. Read the code out instead.', 'error'); }
    },
    gmask: () => { S.gmRot = true; render(); },
    gmkeep: () => { S.gmRot = false; render(); },
    gmrot: async () => { S.gmRot = false; try { await API.gate.rotate(); toast('Your gate QR was reset. Re-write any NFC tag.'); } catch (x) { toast(x.message, 'error'); } render(); },
    gscan: () => startScan(),
    gscanstop: () => stopScan(),
    // Approve + card: tap the card in the shared full-screen scanner first, so a card that belongs to someone else is
    // caught before anything is saved; then approve and issue it.
    decidecard: async el => {
      const serial = await window.HPWeb.scanCard({ title: 'Tap the card to hand over', name: el.dataset.name, userId: Number(el.dataset.id) });
      if (!serial) return;
      el.dataset.card = serial; el.dataset.d = 'approve';
      await ACT.decide(el);
    },
    decide: async el => {
      const card = el.dataset.card || '';
      await API.admin.decide(el.dataset.id, el.dataset.d);
      if (card) { try { await HP.api('POST', `/api/admin/users/${el.dataset.id}/card`, { serial: card }); toast('Approved and community card issued'); } catch (x) { toast('Approved, but the card was not issued: ' + x.message, 'error'); } }
      else toast(el.dataset.d === 'approve' ? 'Approved. Issue a card from Residents when you have one.' : 'Rejected');
      render();
    },
  };
  document.addEventListener('click', guard(async e => { const el = e.target.closest('[data-act]'); if (el && ACT[el.dataset.act]) { e.preventDefault(); await ACT[el.dataset.act](el); } }));
  document.addEventListener('toggle', e => { const d = e.target, k = d && d.dataset && d.dataset.fold; if (!k) return; S.reqFold = S.reqFold || {}; if (!(k in S.reqFold) && d.open === (d.dataset.d === '1')) return; S.reqFold[k] = d.open; }, true); // only the user's own choices, not the initial render
  document.addEventListener('change', guard(async e => {
    const t = e.target;
    if (t.id === 'fs') { S.filter = t.value; return refresh(); }
    if (t.dataset.change === 'assign') { if (!t.value) return; await API.requests.assign(t.dataset.id, Number(t.value)); toast('Assigned'); render(); }
  }));
  document.addEventListener('submit', guard(async e => {
    const f = e.target; e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if (f.id === 'authform') {
      const err = $('#autherr'); err.textContent = ''; f.classList.remove('shake'); f.classList.add('busy'); const btn = f.querySelector('button.auth-go'); if (btn) btn.disabled = true;
      try {
        if (S.mode === 'login') { const u = await API.auth.login(d.email, d.password); if (u && u.needs_2fa) return HPAuth.codeStep(f); S.me = u; S.page = home0(); return render(); } // needs_2fa: docs/auth-api.md
        d.consent = f.consent.checked; d.resident_type = S.regType;
        const r = await API.auth.register(d); S.mode = 'login'; S.regDone = { email: d.email, ev: r.email_verification }; await render(); toast(r.message);
      } catch (x) { err.textContent = x.message; f.classList.remove('busy'); if (btn) btn.disabled = false; void f.offsetWidth; f.classList.add('shake'); }
    } else if (f.id === 'raiseform') {
      const fd = new FormData();
      fd.set('category', S.cat); fd.set('title', d.title);
      fd.set('description', [d.where ? 'Where: ' + d.where : '', d.description].filter(Boolean).join('\n'));
      for (const ph of HP.photoPicks('raise')) fd.append('photos', ph, ph.name || 'photo'); // up to 6 (docs/attachments-api.md)
      const r = await API.requests.create(fd); HP.clearPhotos('raise'); toast(r.duplicate ? 'Already reported: ' + rid({ id: r.id }) + ' is open from your flat. No duplicate was created.' : 'Request ' + rid({ id: r.id }) + ' raised'); go('requests', r.id);
    } else if (f.id === 'hhform') {
      d.consent = f.consent.checked; d.resident_type = S.rtype;
      await API.household.add(d); toast('Sent to the committee for approval'); render();
    } else if (f.id === 'leaseform') { await API.admin.setLease(f.dataset.id, d); toast('Lease saved. Tenant notified.'); render();
    } else if (f.id === 'nform') { const ph = HP.photoPicks('notice'); await (ph.length ? API.notices.createWithPhotos(d, ph) : API.notices.create(d)); HP.clearPhotos('notice'); toast('Posted. Residents notified.'); render(); }
    else if (f.id === 'emform') { const er = await API.emergencies.raise(S.emType, (d.note || '').trim()); S.emType = null; toast(er && er.duplicate ? 'Already alerted: this emergency was reported from your flat a moment ago. The committee is on it.' : 'Alert sent. The committee has been notified.'); render(); }
    else if (f.id === 'cform') { try { await API.contacts.create(d); toast('Contact added'); render(); } catch (x) { $('#cerr').textContent = x.message; } }
    else if (f.classList.contains('veform')) { try { await API.vendors.update(f.dataset.id, d); S.editVendor = null; S.vErr = ''; toast('Vendor saved'); } catch (x) { S.vErr = x.message; } render(); }
    else if (f.id === 'gpform') { try { const r = await API.gate.pass({ visitor_name: (d.visitor_name || '').trim(), purpose: (d.purpose || '').trim(), valid_from: new Date(d.valid_from).toISOString(), valid_until: new Date(d.valid_until).toISOString() }); S.gpSel = r.id; S.gpNew = r; S.gpCancel = null; toast('Gate pass created'); render(); } catch (x) { $('#gperr').textContent = x.message; } }
    else if (f.id === 'gvform') { const inp = $('#gcode'); const v = (inp.value || '').trim(); if (!v) { inp.focus(); return; } await gateVerify(/^[\d\s]+$/.test(v) ? { code: v.replace(/\s+/g, '') } : { token: v }); }
    else if (f.id === 'vform') { await API.vendors.create(d); toast('Vendor added'); render(); }
    else if (f.classList.contains('estform')) { const r = await RAPI.requests.estimate(f.dataset.id, Number(d.amount), (d.note || '').trim()); toast(r && r.cost_status === 'pending' ? 'Estimate saved. Sent to the head of committee for approval.' : 'Estimate saved'); render(); }
    else if (f.classList.contains('costdec')) { const dec = e.submitter && e.submitter.value === 'reject' ? 'reject' : 'approve'; await RAPI.requests.costDecision(f.dataset.id, dec, (d.note || '').trim()); toast(dec === 'approve' ? 'Cost approved' : 'Cost rejected'); render(); }
    else if (f.classList.contains('reopenform')) { await RAPI.requests.reopen(f.dataset.id, (d.reason || '').trim()); toast('Request reopened. The committee has been told.'); render(); }
  }));

  if (window.HPAuth) HPAuth.onSignedIn = u => { S.me = u; S.mode = 'login'; S.page = home0(); render(); }; // passkey or 2FA step done (auth-extra.js)
  window.HPWeb = { catPic, S, PAGES, ACT, render, go, page, can, feat, allowed, isAdmin, isGuard, isStaff, isIT, isGov, flatNav, home0, reqRow, noticeRow, emType, emCard, vendorOptions, noRedraw: null };

  // Live: redraw quietly (keeping the scroll position) when the server reports a change.
  const poller = HP.live(async () => {
    if (!S.me) return;
    S.settings = await API.settings.public().catch(() => S.settings); // picks up a new or cleared maintenance notice
    if (['settings', 'guards', 'users', 'vehicles', 'parking', 'workers', 'support', 'shift', 'accounts', 'health', 'profile'].includes(S.page)) return; // unsaved toggles and inline forms must not be wiped
    if (window.HPWeb.noRedraw && window.HPWeb.noRedraw()) return; // e.g. a job-update form is open on My jobs
    if (S.page === 'gate') return refreshGateLog(); // never redraw the gate page: it would wipe the typed code and the result card
    if (S.page === 'reports' && window.HPWeb.drawTrends) return window.HPWeb.drawTrends(); // charts redraw in place with the new numbers
    const pg = $('#page'), top = pg ? pg.scrollTop : 0;
    await render();
    const np = $('#page'); if (np) np.scrollTop = top;
  });

  (async () => {
    const [st, me] = await Promise.all([API.settings.public().catch(() => null), API.auth.me().catch(() => null)]);
    if (st) { S.settings = st; S.gid = st.google_client_id || ''; Object.assign(SOCIETY, { name: st.society_name || SOCIETY.name, kind: st.society_kind || SOCIETY.kind }); document.title = SOCIETY.name + ' Portal'; }
    if (me) { S.me = me; S.page = home0(); }
    render();
  })();
})();
