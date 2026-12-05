// Shared by the web app (/) and the mobile app (/m/). No inline scripts (strict CSP); all output is escaped with esc().
window.HP = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (name, cls = '') => `<i class="ph-duotone ph-${esc(name)} ${cls}" aria-hidden="true"></i>`;

  let toastTimer;
  function toast(m, kind) {
    const err = kind === 'error';
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.setAttribute('aria-live', err ? 'assertive' : 'polite');
    t.innerHTML = (err ? '<span class="toast-ico toast-err">' + ic('warning-circle') + '</span>' : '<span class="toast-ico" data-lottie="check" data-loop="false"></span>') + '<span class="toast-msg"></span>';
    t.querySelector('.toast-msg').textContent = m; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), err ? 4200 : 3200);
  }
  // NerdiQ (docs/saas-platform.md): each society lives under /s/<slug>/ and Sahyadri Heights also at '/'. Every
  // server URL (API, photos, downloads, /m/) goes through url(), so the client always talks to its own society.
  const base = (location.pathname.match(/^\/s\/[a-z0-9-]{3,40}(?=\/|$)/) || [''])[0];
  const url = p => (typeof p === 'string' && p[0] === '/' && p[1] !== '/' && !p.startsWith(base + '/') ? base + p : p);
  async function api(method, path, body) {
    const opt = { method, headers: {} };
    if (body instanceof FormData) opt.body = body;
    else if (body) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const r = await fetch(url(path), opt);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Request failed'); e.status = r.status; throw e; }
    return data;
  }
  const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, 'error'); } };

  const CATS = [['plumbing', 'Plumbing', 'drop'], ['electrical', 'Electrical', 'lightning'], ['lift', 'Lift', 'elevator'],
    ['housekeeping', 'Housekeeping', 'broom'], ['security', 'Security', 'shield-check'], ['other', 'Other', 'dots-three-circle']];
  const catLabel = k => (CATS.find(c => c[0] === k) || [k, k])[1];
  const catIcon = k => (CATS.find(c => c[0] === k) || [0, 0, 'wrench'])[2];
  const TYPE = { owner: 'Owner', tenant: 'Tenant', family: 'Family member' };

  // Dates arrive from SQLite as UTC 'YYYY-MM-DD HH:MM:SS'.
  const dt = s => (s ? new Date(s.replace(' ', 'T') + 'Z') : null);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = s => { const d = dt(s); return d ? `${d.getDate()} ${MON[d.getMonth()]}` : ''; };
  const stamp = s => { const d = dt(s); return d ? `${d.getDate()} ${MON[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : ''; };
  const hoursOld = s => (Date.now() - dt(s).getTime()) / 3600e3;
  const ageLabel = s => { const h = Math.max(0, Math.round(hoursOld(s))); return h < 48 ? (h < 1 ? 'now' : h + 'h') : Math.floor(h / 24) + 'd'; };
  const isOpen = r => r.status !== 'closed';
  const overdue = r => isOpen(r) && hoursOld(r.created_at) > 48;
  const todayLabel = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const initials = n => String(n || '?').replace(/\(.*\)/, '').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  const firstName = n => String(n || '').replace(/^[A-Z]\.\s*/, '').split(/\s+/)[0];

  // The lifecycle is open -> assigned -> in_progress -> closed (committee). A closed request waits for the resident's rating;
  // the rating completes the design's fifth step. So: Resolved = closed, Closed = closed and rated.
  const STEP_DEF = [['Raised', 'note-pencil'], ['Assigned', 'user-gear'], ['In progress', 'wrench'], ['Resolved', 'check'], ['Closed', 'star']];
  const stageOf = r => (r.status === 'closed' ? (r.rating ? 4 : 3) : r.status === 'in_progress' ? 2 : r.status === 'assigned' ? 1 : 0);
  function statusTag(r) {
    const m = { open: ['Open', 'tag-accent-2'], assigned: ['Assigned', 'tag-accent'], in_progress: ['In progress', 'tag-accent'] }[r.status];
    if (m) return `<span class="tag ${m[1]}">${m[0]}</span>`;
    return r.rating ? '<span class="tag tag-outline">Closed</span>' : '<span class="tag tag-neutral">Resolved: awaiting rating</span>';
  }
  function stepTimes(history) {
    const at = {};
    for (const h of history || []) {
      const d = h.detail || '';
      if (h.action === 'created') at[0] = h.created_at;
      else if (h.action === 'assigned') at[1] = at[1] || h.created_at;
      else if (h.action === 'status' && /-> in_progress/.test(d)) at[2] = h.created_at;
      else if (h.action === 'status' && /-> closed/.test(d)) at[3] = h.created_at;
      else if (h.action === 'rated') at[4] = h.created_at;
    }
    return at;
  }
  function stepper(r, history, vertical) {
    const idx = stageOf(r), at = stepTimes(history);
    const items = STEP_DEF.map(([label, icon], i) => {
      const st = i < idx ? 'done' : i === idx ? 'now' : 'todo';
      const when = i <= idx ? stamp(at[i] || (i === 0 ? r.created_at : '')) : '';
      return `<div class="step ${st}"><div class="step-top"><span class="dot">${ic(i <= idx ? icon : 'circle')}</span><span class="line"></span></div>
        <div class="step-text"><span class="step-label">${label}</span><span class="text-muted step-at">${esc(when)}</span></div></div>`;
    }).join('');
    return `<div class="steps ${vertical ? 'v' : ''}" role="list" aria-label="Progress">${items}</div>`;
  }
  const stars = (name) => [1, 2, 3, 4, 5].map(n => `<button type="button" class="btn btn-ghost star" data-act="${name}" data-n="${n}" aria-label="${n} of 5">${ic('star')}</button>`).join('');

  const NOTICE_ICONS = [[/water|tank|plumb/i, 'drop'], [/diwali|festival|light|celebrat/i, 'sparkle'], [/meeting|agm|general/i, 'users-three'],
    [/lift|elevator/i, 'elevator'], [/security|gate|cctv/i, 'shield-check'], [/fire|safety/i, 'warning']];
  const noticeIcon = n => (NOTICE_ICONS.find(([re]) => re.test(n.title)) || [0, 'megaphone'])[1];

  const photoSlot = (text, icon = 'buildings') => `<div class="photo-slot">${ic(icon)}<span>${esc(text)}</span></div>`;

  // Derived numbers shared by both apps' resident home screens.
  function residentSummary(reqs, me, notices) {
    const open = reqs.filter(isOpen), toRate = reqs.filter(r => r.can_rate);
    const track = open.find(r => r.status === 'in_progress') || open[0] || reqs[0];
    return { open, toRate, track, notices };
  }
  function adminSummary(reqs, s) {
    const open = reqs.filter(isOpen);
    const total = s.sla.total || 0;
    const pct = total ? Math.round(s.sla.within / total * 100) : 100;
    const oldest = open.length ? ageLabel(open.reduce((m, r) => (r.created_at < m ? r.created_at : m), open[0].created_at)) : '–';
    const weeks = Array.from({ length: 8 }, (_, i) => { const w = s.weekly.find(x => x.weeks_ago === 7 - i); return w ? w.n : 0; });
    return { open, pct, oldest, weeks, overdue: s.sla.overdue };
  }
  const ring = pct => `conic-gradient(var(--color-accent) 0 ${pct}%, color-mix(in srgb, var(--color-bg) 18%, transparent) ${pct}% 100%)`;

  const rid = r => 'R-' + String(1000 + Number(r.id));
  const SOCIETY = { name: 'Sahyadri Heights', kind: 'Co-operative Housing Society' };
  // Emergency types: [key, icon, label]. The server validates the key against the same list.
  const EMERGENCY_TYPES = [['lift', 'elevator', 'Stuck in lift'], ['medical', 'first-aid', 'Medical'], ['fire', 'fire', 'Fire'], ['theft', 'mask-sad', 'Theft'], ['threat', 'warning', 'Threat'], ['violence', 'hand-fist', 'Violence'], ['other', 'siren', 'Other']];
  // Icons a committee contact can use.
  const CONTACT_ICONS = ['phone', 'briefcase', 'shield-check', 'wrench', 'elevator', 'first-aid', 'fire', 'drop'];
  // QR code as an inline SVG string (vendored qrcode-generator). Payload convention: 'HSP:' + token.
  const qrSvg = (text, px = 220) => { if (!window.qrcode) return ''; const q = window.qrcode(0, 'M'); q.addData(String(text)); q.make(); const svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); return svg.replace('<svg', `<svg width="${px}" height="${px}" role="img" aria-label="QR code"`); };
  // Brand mark (public/logo.svg). Use everywhere a logo is shown.
  const logo = (px = 40, cls = '') => `<img class="logo ${cls}" src="/logo.svg" width="${px}" height="${px}" alt="">`;
  const dateLong = s => { const d = new Date(s + 'T00:00:00'); return isNaN(d) ? '' : `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
  // Lease numbers for the tenant screens.
  function leaseInfo(l) {
    if (!l) return null;
    const start = new Date(l.start_date + 'T00:00:00'), end = new Date(l.end_date + 'T00:00:00'), now = new Date();
    const total = end - start, left = Math.max(0, Math.ceil((end - now) / 864e5));
    const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((now - start) / total * 100))) : 0;
    const renew = new Date(end); renew.setMonth(renew.getMonth() - 2);
    return { left, pct, ends: dateLong(l.end_date), renewBy: dateLong(renew.toISOString().slice(0, 10)),
      rows: [['calendar', 'Lease period', `${dateLong(l.start_date)} – ${dateLong(l.end_date)}`], ['user', 'Flat owner', [l.owner_name, l.owner_phone].filter(Boolean).join(' · ') || 'Not recorded'],
        ['shield-check', 'Police verification', l.police_verified_on ? 'Verified on ' + dateLong(l.police_verified_on) : 'Pending'], ['file-text', 'Rent agreement', l.agreement || 'Not recorded'], ['car', 'Parking', l.parking || 'None allotted']] };
  }

  // ---------- sound alerts (chime for a new request or order, siren for an emergency). Tones are made with Web Audio,
  // so there are no sound files and the CSP stays 'self'. Browsers only allow sound after the first click or key press.
  const sound = (() => {
    let ctx = null, last = null, silenced = 0, sirenAt = 0, banner = null;
    const on = () => localStorage.getItem('hp.sound') !== 'off';
    const audio = () => { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ctx = null; } return ctx; };
    const unlock = () => { const c = audio(); if (c && c.state === 'suspended') c.resume(); };
    ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { capture: true, passive: true }));
    // Alarms go through a compressor so they can be loud and harsh without clipping.
    let bus = null;
    const out = c => { if (!bus) { bus = c.createDynamicsCompressor(); bus.threshold.value = -10; bus.ratio.value = 12; bus.connect(c.destination); } return bus; };
    const hush = () => { if (bus) { try { bus.disconnect(); } catch (e) { /* already gone */ } bus = null; } }; // stops an alarm mid-way
    function tone(c, t0, f0, f1, dur, type, vol, dest) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t0); if (f1 !== f0) o.frequency.linearRampToValueAtTime(f1, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(dest || c.destination); o.start(t0); o.stop(t0 + dur + 0.05);
    }
    // Emergency: about 10 s of harsh alarm. Fast wailing sweeps (square + detuned sawtooth layered), then rapid
    // klaxon blasts, then wailing again. Urgent requests get a shorter 5 s version.
    function alarm(c, t, secs) {
      const d = out(c); let x = t; const end = t + secs;
      const wail = n => { for (let i = 0; i < n && x < end; i++, x += 0.5) {
        tone(c, x, 600, 1500, 0.25, 'square', 0.5, d); tone(c, x, 610, 1520, 0.25, 'sawtooth', 0.35, d);
        tone(c, x + 0.25, 1500, 600, 0.25, 'square', 0.5, d); tone(c, x + 0.25, 1520, 610, 0.25, 'sawtooth', 0.35, d); } };
      const blasts = n => { for (let i = 0; i < n && x < end; i++, x += 0.2) { tone(c, x, 1000, 1000, 0.14, 'square', 0.6, d); tone(c, x, 1480, 1480, 0.14, 'sawtooth', 0.4, d); } };
      while (x < end) { wail(6); blasts(8); }
    }
    function play(kind) {
      if (!on()) return;
      const c = audio(); if (!c) return;
      if (c.state === 'suspended') { c.resume(); if (c.state === 'suspended') { toast('Click anywhere to turn on sound alerts'); return; } }
      const t = c.currentTime + 0.05;
      if (kind === 'siren') alarm(c, t, 10);
      else if (kind === 'urgent') alarm(c, t, 5);
      else { tone(c, t, 880, 880, 0.18, 'sine', 0.25); tone(c, t + 0.2, 1320, 1320, 0.32, 'sine', 0.25); }
    }
    function showBanner(n) {
      if (banner) { banner.querySelector('b').textContent = n > 1 ? n + ' active emergencies' : 'Active emergency'; return; }
      banner = document.createElement('div'); banner.className = 'em-alarm'; banner.setAttribute('role', 'alert');
      banner.innerHTML = `<span class="em-alarm-ic">${ic('siren')}</span><span class="em-alarm-t"><b>${n > 1 ? n + ' active emergencies' : 'Active emergency'}</b><span>Open Emergencies to respond. The alarm repeats until it is resolved or silenced.</span></span><button type="button" class="btn" data-em-silence>Silence</button>`;
      banner.querySelector('[data-em-silence]').addEventListener('click', () => { silenced = last ? last.em : 0; hideBanner(); });
      document.body.appendChild(banner);
    }
    const hideBanner = () => { if (banner) { banner.remove(); banner = null; hush(); } };
    // Called with every pulse. The first pulse only sets the baseline, so opening the page never plays old alerts,
    // except an emergency that is still active: that is announced at once.
    function check(a) {
      if (!a) return;
      const first = last === null; const prev = last || { rq: a.rq, ru: a.ru, em: 0 }; last = a;
      if (a.em_on > 0 && a.em > silenced) {
        showBanner(a.em_on);
        if (a.em > prev.em || first || Date.now() - sirenAt > 12000) { sirenAt = Date.now(); play('siren'); } // ~10 s alarm, again every 12 s
      } else hideBanner();
      if (!first && (a.ru || 0) > (prev.ru || 0) && !(a.em > prev.em)) play('urgent'); // urgent or security request: 5 s alarm, once
      else if (!first && a.rq > prev.rq && !(a.em > prev.em)) play('chime');
    }
    function toggle() { localStorage.setItem('hp.sound', on() ? 'off' : 'on'); if (on()) { unlock(); play('chime'); } else hush(); return on(); }
    return { check, play, toggle, on, hush };
  })();
  // Any element with data-sound-toggle switches sound alerts on or off and shows the state.
  const soundLabel = () => sound.on() ? 'Sound on' : 'Sound off';
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-sound-toggle]'); if (!b) return;
    sound.toggle(); b.innerHTML = `${ic(sound.on() ? 'speaker-high' : 'speaker-slash')}<span>${soundLabel()}</span>`; toast(sound.on() ? 'Sound alerts on' : 'Sound alerts off');
  });
  const soundBtn = (cls = 'top-btn') => `<button type="button" class="${cls}" data-sound-toggle title="Play a sound for new requests and emergencies">${ic(sound.on() ? 'speaker-high' : 'speaker-slash')}<span>${soundLabel()}</span></button>`;

  // Live updates: poll /api/pulse and call redraw() only when something changed and the user is not typing.
  function live(redraw, { every = 5000 } = {}) {
    let last = null, busy = false;
    const stamp = () => new Date().toLocaleTimeString('en-GB');
    const mark = (cls) => document.querySelectorAll('.live').forEach(el => { el.classList.toggle('stale', cls === 'stale'); const msg = cls === 'stale' ? 'Offline: updates paused' : 'Live · updated ' + stamp(); el.title = msg; el.setAttribute('aria-label', msg); });
    // Never redraw under the user: a focused field, or any form with unsaved typing or a chosen photo, blocks the refresh.
    const dirty = () => [...document.querySelectorAll('form input:not([type=checkbox]):not([type=file]), form textarea')].some(e => e.value !== e.defaultValue)
      || [...document.querySelectorAll('input[type=file]')].some(e => e.files && e.files.length) || pickedAny(); // photos chosen in a photo picker
    const editing = () => { const a = document.activeElement; return (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'file' && a.closest('form, td, .field, .m-card')) || dirty(); };
    async function tick() {
      if (busy || document.hidden) return; busy = true;
      try {
        const p = await API.auth.pulse();
        sound.check(p.a);
        const v = p.v + '|' + (p.chat_unread || 0); // a new chat message counts as a change too
        if (last !== null && v !== last && !editing()) { await redraw(); }
        if (last === null || !editing()) last = v;
        mark();
      } catch (e) { mark(e.status === 401 ? 'stale' : 'stale'); } finally { busy = false; }
    }
    setInterval(tick, every); document.addEventListener('visibilitychange', tick); window.addEventListener('online', tick);
    return { reset: () => { last = null; }, mark };
  }
  // Just the light: green while live updates are flowing, grey when offline. The time of the last update is in the tooltip.
  const liveBadge = () => `<span class="live live-dot" role="status" title="Live: updates automatically" aria-label="Live: updates automatically"><i></i></span>`;

  async function fileToUpload(form) { const fd = new FormData(form); const f = fd.get('photo'); if (f && !f.size) fd.delete('photo'); return fd; }

  // ---------- roles from the faculty review (docs/roles-api.md): staff, IT, committee positions. Shared by both apps.
  const POSITION = { member: 'Committee member', head: 'Head of committee', sysadmin: 'Admin' };
  const ROLE_LABEL = { staff: 'Maintenance staff', it: 'IT support', guard: 'Security guard', admin: 'Committee', shop: 'Tuck shop owner', laundry: 'Laundry service' };
  const positionLabel = me => (!me ? '' : me.role === 'admin' ? (POSITION[me.position] || 'Admin') : me.role === 'staff' ? (me.department === 'cleaning' ? 'Cleaning staff' : 'Maintenance staff') : ROLE_LABEL[me.role] || TYPE[me.resident_type] || 'Resident');
  // Governance = head or sysadmin (an empty position is an older admin account). The API decides; the UI only hides buttons.
  const isGov = me => !!me && me.role === 'admin' && (!me.position || me.position === 'head' || me.position === 'sysadmin');
  const PROGRESS = [['started', 'Started', 'play-circle'], ['waiting_parts', 'Waiting for parts', 'hourglass'], ['done', 'Work done', 'check-circle']];
  const progressLabel = k => (PROGRESS.find(p => p[0] === k) || [k, k])[1];
  const progressIcon = k => (PROGRESS.find(p => p[0] === k) || [0, 0, 'note-pencil'])[2];
  const rupees = n => (n == null || n === '' ? '' : '₹' + Number(n).toLocaleString('en-IN'));
  function costTag(r) {
    if (!r || r.est_cost == null) return '';
    const m = { approved: ['tag-accent', 'Cost approved'], pending: ['tag-accent-2', 'Cost waiting for approval'], rejected: ['tag-neutral', 'Cost rejected'] }[r.cost_status] || ['tag-outline', 'Estimate'];
    return `<span class="tag ${m[0]}">${esc(m[1])} · ${esc(rupees(r.est_cost))}</span>`;
  }
  const updatePhotoUrl = (rid, uid) => base + `/api/requests/${encodeURIComponent(rid)}/updates/${encodeURIComponent(uid)}/photo`;
  // Job updates timeline (staff progress notes). Newest first.
  function updatesList(rid, ups) {
    if (!ups || !ups.length) return '<p class="muted" style="margin:0">No job updates yet.</p>';
    return `<ol class="jt" aria-label="Job updates">${[...ups].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id).map(u => `<li class="jt-i"><span class="jt-ic">${ic(progressIcon(u.progress))}</span>
      <span class="col" style="gap:2px;min-width:0"><span><b>${esc(progressLabel(u.progress))}</b> <span class="muted sm">${esc(stamp(u.created_at))} · ${esc(u.author || '')}</span></span>${u.note ? `<span style="white-space:pre-line">${esc(u.note)}</span>` : ''}
      ${u.has_photo ? `<a href="${updatePhotoUrl(rid, u.id)}" target="_blank" rel="noopener"><img class="jt-photo" src="${updatePhotoUrl(rid, u.id)}" alt="Photo from the job update" loading="lazy"></a>` : ''}</span></li>`).join('')}</ol>`;
  }
  const TICKET_KINDS = [['bug', 'Something is broken'], ['question', 'A question'], ['access', 'Sign-in or access'], ['other', 'Something else']];
  const ticketTag = s => { const m = { open: ['tag-accent-2', 'Open'], in_progress: ['tag-accent', 'In progress'], resolved: ['tag-outline', 'Resolved'] }[s] || ['tag-neutral', s]; return `<span class="tag ${m[0]}">${esc(m[1])}</span>`; };
  const whenText = s => { const d = /T/.test(String(s)) ? new Date(s) : dt(String(s)); return d && !isNaN(d) ? `${d.getDate()} ${MON[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : String(s || ''); };
  const maintBanner = st => (st && st.maintenance && st.maintenance.message ? `<div class="maint-banner" role="status">${ic('wrench')}<span><b>Maintenance:</b> ${esc(st.maintenance.message)}${st.maintenance.until ? ` <span class="maint-until">until ${esc(whenText(st.maintenance.until))}</span>` : ''}</span></div>` : '');
  const q = p => { const e = Object.entries(p || {}).filter(([, v]) => v !== '' && v != null); return e.length ? '?' + new URLSearchParams(e) : ''; };
  const enc = encodeURIComponent;
  // Role API (docs/roles-api.md). Kept here so /m/ can use it without another script tag.
  const RAPI = {
    staff: {
      jobs: () => api('GET', '/api/staff/jobs'),
      accept: id => api('POST', `/api/staff/jobs/${enc(id)}/accept`),
      update: (id, body) => api('POST', `/api/staff/jobs/${enc(id)}/update`, body), // FormData (progress, note, photo) or JSON
      shift: () => api('GET', '/api/staff/shift'),
      punchIn: () => api('POST', '/api/staff/punch-in'),
      punchOut: body => api('POST', '/api/staff/punch-out', body),
    },
    requests: {
      updates: id => api('GET', `/api/requests/${enc(id)}/updates`),
      estimate: (id, amount, note) => api('POST', `/api/requests/${enc(id)}/estimate`, { amount, note }),
      costDecision: (id, decision, note) => api('POST', `/api/requests/${enc(id)}/cost-decision`, { decision, note }),
      reopen: (id, reason) => api('POST', `/api/requests/${enc(id)}/reopen`, { reason }),
      assignStaff: (id, staffId) => api('POST', `/api/requests/${enc(id)}/assign`, { staff_id: staffId }),
    },
    admin: {
      staff: () => api('GET', '/api/admin/staff'),
      approvals: () => api('GET', '/api/admin/approvals'),
      reports: month => api('GET', '/api/admin/reports/monthly' + q({ month })),
      attendance: days => api('GET', '/api/admin/attendance' + q({ days })),
      accounts: () => api('GET', '/api/admin/accounts'),
      createAccount: body => api('POST', '/api/admin/accounts', body),
      patchAccount: (id, body) => api('PATCH', `/api/admin/accounts/${enc(id)}`, body),
      removeAccount: id => api('DELETE', `/api/admin/accounts/${enc(id)}`),
    },
    support: {
      list: status => api('GET', '/api/support' + q({ status })),
      get: id => api('GET', `/api/support/${enc(id)}`),
      create: body => api('POST', '/api/support', body),
      reply: (id, body, status) => api('POST', `/api/support/${enc(id)}/reply`, status ? { body, status } : { body }),
    },
    help: { guides: () => api('GET', '/api/help/guides') },
    // Society modules (docs/modules-api.md): amenities, dues, inventory, waste.
    // Resident services (docs/services-api.md): tuck shop, laundry, parcel desk, community events.
    svc: {
      summary: () => api('GET', '/api/services/summary'),
      items: () => api('GET', '/api/shop/items'),
      addItem: body => api('POST', '/api/shop/items', body),
      updateItem: (id, body) => api('PATCH', `/api/shop/items/${id}`, body),
      orders: () => api('GET', '/api/shop/orders'),
      order: body => api('POST', '/api/shop/orders', body),
      orderStatus: (id, status) => api('POST', `/api/shop/orders/${id}/status`, { status }),
      rates: () => api('GET', '/api/laundry/rates'),
      addRate: body => api('POST', '/api/laundry/rates', body),
      updateRate: (id, body) => api('PATCH', `/api/laundry/rates/${id}`, body),
      laundry: () => api('GET', '/api/laundry/orders'),
      bookLaundry: body => api('POST', '/api/laundry/orders', body),
      laundryStatus: (id, status) => api('POST', `/api/laundry/orders/${id}/status`, { status }),
      parcels: () => api('GET', '/api/parcels'),
      logParcel: body => api('POST', '/api/parcels', body),
      collect: (id, by) => api('POST', `/api/parcels/${id}/collect`, { collected_by: by }),
      events: () => api('GET', '/api/events'),
      addEvent: body => api('POST', '/api/events', body),
      cancelEvent: id => api('POST', `/api/events/${id}/cancel`),
      rsvp: (id, going) => api('POST', `/api/events/${id}/rsvp`, { going }),
    },
    mod: {
      summary: () => api('GET', '/api/modules/summary'),
      amenities: () => api('GET', '/api/amenities'),
      addAmenity: body => api('POST', '/api/amenities', body),
      patchAmenity: (id, body) => api('PATCH', `/api/amenities/${enc(id)}`, body),
      slots: (id, date) => api('GET', `/api/amenities/${enc(id)}/slots` + q({ date })),
      bookings: scope => api('GET', '/api/bookings' + q({ scope })),
      book: body => api('POST', '/api/bookings', body),
      cancelBooking: (id, reason) => api('POST', `/api/bookings/${enc(id)}/cancel`, reason ? { reason } : {}),
      dues: p => api('GET', '/api/dues' + q(p)),
      due: id => api('GET', `/api/dues/${enc(id)}`),
      raiseDues: body => api('POST', '/api/admin/dues', body),
      pay: (id, body) => api('POST', `/api/admin/dues/${enc(id)}/payments`, body),
      inventory: low => api('GET', '/api/inventory' + q({ low: low ? '1' : '' })),
      addItem: body => api('POST', '/api/inventory', body),
      move: (id, body) => api('POST', `/api/inventory/${enc(id)}/move`, body),
      moves: id => api('GET', `/api/inventory/${enc(id)}/moves`),
      schedule: () => api('GET', '/api/waste/schedule'),
      addSchedule: body => api('POST', '/api/waste/schedule', body),
      removeSchedule: id => api('DELETE', `/api/waste/schedule/${enc(id)}`),
      wasteLogs: days => api('GET', '/api/waste/logs' + q({ days })),
      logWaste: body => api('POST', '/api/waste/logs', body),
      missed: body => api('POST', '/api/waste/missed', body),
    },
    it: {
      health: () => api('GET', '/api/it/health'),
      backupUrl: base + '/api/it/backup',
      maintenance: (message, until) => api('PUT', '/api/it/maintenance', until ? { message, until } : { message }),
    },
  };

  // Community card: card number, money for the flat, and the person's activity (gate, shop, laundry, payments, shifts).
  const cardPanel = (d, opts = {}) => `<div class="cardp">
    <div class="cardp-card"><span class="cardp-chip">${ic('contactless-payment')}</span><span class="cardp-k">Community card</span><b class="cardp-n">${d.cards && d.cards.length ? esc(d.cards[0].serial.replace(/(.{2})(?=.)/g, '$1 ')) : 'No card yet'}</b><span class="cardp-s">${esc(opts.name || '')}${d.cards && d.cards.length ? ' · issued ' + esc(day(d.cards[0].created_at)) : ''}</span></div>
    ${d.money ? `<div class="cardp-money"><span><b>${esc(rupees(d.money.balance))}</b><span>owed on the maintenance account</span></span><span><b>${esc(rupees(d.money.credit_used))}</b><span>of ${esc(rupees(d.money.credit_limit || 0))} shop and laundry credit used</span></span></div>` : ''}
    <div class="cardp-act"><h3>Activity</h3>${(d.activity || []).map(e => `<div class="cardp-row"><span class="ntf-ic">${ic(e.icon)}</span><span class="col" style="gap:0;flex:1;min-width:0"><b>${esc(e.text)}</b><span class="muted sm">${esc(stamp(e.at))}${e.payment ? ' · ' + esc(e.payment === 'account' ? 'on account' : e.payment.toUpperCase()) : ''}</span></span>${e.amount != null ? `<b>${esc(rupees(e.amount))}</b>` : ''}</div>`).join('') || '<p class="muted">No activity yet.</p>'}</div></div>`;
  // "⋯" row menu: keeps lists to the person or thing; actions open on demand. Items: { label, icon, act, data:{k:v}, danger }.
  const kebab = (label, items) => `<span class="kb"><button type="button" class="btn btn-ghost kb-btn" data-kb aria-haspopup="menu" aria-expanded="false" aria-label="${esc(label)}" title="More">${ic('dots-three-vertical')}</button>
    <span class="kb-menu" role="menu" hidden>${items.filter(Boolean).map(it => `<button type="button" role="menuitem" class="kb-item${it.danger ? ' danger' : ''}" data-act="${it.act}" ${Object.entries(it.data || {}).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${ic(it.icon)}<span>${esc(it.label)}</span></button>`).join('')}</span></span>`;
  const closeMenus = except => document.querySelectorAll('.kb-menu:not([hidden])').forEach(m => { if (m !== except) { m.hidden = true; const b = m.parentElement.querySelector('[data-kb]'); if (b) b.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-kb]');
    if (b) { const m = b.parentElement.querySelector('.kb-menu'); closeMenus(m); m.hidden = !m.hidden; b.setAttribute('aria-expanded', String(!m.hidden)); if (!m.hidden) { const f = m.querySelector('.kb-item'); if (f) f.focus(); } return; }
    if (e.target.closest('.kb-item')) { setTimeout(() => closeMenus(), 0); return; }
    if (!e.target.closest('.kb-menu')) closeMenus();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });

  // Calm dashboards (every role): a greeting with a moving illustration, one status line and one or two actions,
  // then a short "For you" list. Detail lives behind the top bar and the sidebar, not on the dashboard.
  const greeting = () => { const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date())); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  // theme: home | ops | gov | sys | it | clean | fix | shop | wash | gate (colours and layout per role, css/calm.css).
  const hero = ({ name, kicker, line, actions = [], theme = 'home', strip = '' }) => {
    const svg = (window.HP_ILLUS || {})[theme] || '';
    return `<section class="hero hero-${theme}">
    <div class="hero-txt"><span class="hero-k">${esc(kicker)}</span><h1>${esc(greeting())}, ${esc(firstName(name))}</h1><p class="hero-line">${line}</p>
      <div class="row hero-acts">${actions.map(([label, icon, pg, primary]) => `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'} btn-lg" data-act="nav" data-page="${pg}">${ic(icon)}${esc(label)}</button>`).join('')}</div>${strip}</div>
    <div class="hero-art" aria-hidden="true"><span class="hero-blob"></span>${svg || '<span class="hero-anim" data-lottie="building"></span>'}</div></section>`;
  };
  // A small strip of 2-4 numbers inside the hero (head and admin dashboards).
  const heroStrip = cells => `<div class="hero-strip">${cells.map(([n, l]) => `<span><b class="fig">${esc(n)}</b><span>${esc(l)}</span></span>`).join('')}</div>`;
  // items: { icon, text, sub, page, sel?, tone: 'urgent' | 'warn' | '' , cta }
  const notifier = (items, empty = "You're all caught up.") => `<section class="ntf" aria-label="For you"><h2>For you</h2>${items.length
    ? `<div class="ntf-list">${items.map((n, i) => `<button type="button" class="ntf-row ${n.tone || ''}" style="--i:${i}" data-act="${n.act || 'nav'}" data-page="${n.page}" ${n.sel ? `data-id="${n.sel}" data-sel="${n.sel}"` : ''}>
        ${n.thumb ? `<span class="ntf-ic ntf-ph"><img src="${esc(n.thumb)}" alt="" loading="lazy"></span>` : `<span class="ntf-ic">${ic(n.icon)}${n.tone === 'urgent' ? '<i class="ntf-pulse" aria-hidden="true"></i>' : ''}</span>`}<span class="ntf-txt"><b>${esc(n.text)}</b>${n.sub ? `<span>${esc(n.sub)}</span>` : ''}</span><span class="ntf-go">${esc(n.cta || 'Open')}${ic('caret-right')}</span></button>`).join('')}</div>`
    : `<div class="ntf-empty"><span class="ntf-anim" data-lottie="check" data-loop="false"></span><b>${esc(empty)}</b><span class="muted">New things will appear here.</span></div>`}</section>`;

  // ---------- photos (docs/attachments-api.md): picker for uploads, carousel, full-screen zoom viewer. No libraries and no
  // inline handlers (CSP): everything below is wired by document listeners keyed on data-pp* / data-cz* attributes, so
  // it works in both apps without touching their ACT tables.
  const MAX_PHOTOS = 6, MAX_PHOTO_BYTES = 5 * 1024 * 1024, PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  // Photo URLs of a request or notice: the API's photos list, or the single legacy photo URL when only has_photo is known.
  const photoList = (r, legacyUrl) => (r && Array.isArray(r.photos) ? r.photos : r && r.has_photo && legacyUrl ? [legacyUrl] : []);

  // Picker: chosen files live here (not in the file input), so a redraw keeps them and several picks add up.
  const picks = {}; // key -> [{ file, url }]  url = data: preview (the CSP allows data: images, not blob:)
  const pickThumbs = key => { const list = picks[key] || [];
    return list.map((p, i) => `<span class="pp-thumb">${p.url ? `<img src="${esc(p.url)}" alt="Selected photo ${i + 1} of ${list.length}">` : `<span class="pp-wait">${ic('image')}</span>`}
      <button type="button" class="pp-rm" data-pp-rm="${esc(key)}" data-i="${i}" aria-label="Remove photo ${i + 1}">${ic('x')}</button></span>`).join(''); };
  const pickCount = key => { const n = (picks[key] || []).length; return n ? `${n} of ${MAX_PHOTOS} photos added` : `Up to ${MAX_PHOTOS} · JPG, PNG or WebP · 5 MB each`; };
  // opts: { label, cls }. The file input has no name, so FormData(form) never picks it up; read HP.photoPicks(key).
  const photoPicker = (key, opts = {}) => `<div class="pp ${esc(opts.cls || '')}" data-pp="${esc(key)}">
    <label class="pp-add">${ic('camera')}<span class="pp-txt"><b>${esc(opts.label || 'Add photos')}</b><span class="sm muted" data-pp-count="${esc(key)}">${esc(pickCount(key))}</span></span>
      <input type="file" class="pp-input" data-pp-input="${esc(key)}" accept="${PHOTO_TYPES.join(',')}" multiple aria-label="${esc(opts.label || 'Add photos')}"></label>
    <div class="pp-thumbs" data-pp-thumbs="${esc(key)}">${pickThumbs(key)}</div></div>`;
  const redrawPicks = key => {
    document.querySelectorAll('[data-pp-thumbs]').forEach(el => { if (el.dataset.ppThumbs === key) el.innerHTML = pickThumbs(key); });
    document.querySelectorAll('[data-pp-count]').forEach(el => { if (el.dataset.ppCount === key) el.textContent = pickCount(key); });
  };
  const photoPicks = key => (picks[key] || []).map(p => p.file);
  const clearPhotos = key => { delete picks[key]; redrawPicks(key); };
  function addPicks(key, files) {
    const list = picks[key] = picks[key] || [];
    const errs = [];
    for (const f of files) {
      if (list.length >= MAX_PHOTOS) { errs.push(`Up to ${MAX_PHOTOS} photos`); break; }
      if (!PHOTO_TYPES.includes(f.type)) { errs.push(`${f.name}: only JPG, PNG or WebP`); continue; }
      if (f.size > MAX_PHOTO_BYTES) { errs.push(`${f.name}: larger than 5 MB`); continue; }
      const p = { file: f, url: '' }; list.push(p);
      const rd = new FileReader();
      rd.onload = () => { p.url = String(rd.result || ''); if ((picks[key] || []).includes(p)) redrawPicks(key); };
      rd.readAsDataURL(f);
    }
    redrawPicks(key);
    if (errs.length) toast(errs.join('. '), 'error');
  }
  document.addEventListener('change', e => {
    const inp = e.target.closest && e.target.closest('[data-pp-input]'); if (!inp) return;
    addPicks(inp.dataset.ppInput, [...(inp.files || [])]);
    inp.value = ''; // the files are held in picks; an empty input lets the same photo be chosen again after removing it
  });
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-pp-rm]'); if (!b) return;
    e.preventDefault();
    const key = b.dataset.ppRm, list = picks[key] || [];
    list.splice(Number(b.dataset.i), 1); redrawPicks(key);
    const next = document.querySelector(`[data-pp-rm="${CSS.escape(key)}"]`) || document.querySelector(`[data-pp-input="${CSS.escape(key)}"]`); if (next) next.focus();
  });
  const pickedAny = () => [...document.querySelectorAll('[data-pp]')].some(el => (picks[el.dataset.pp] || []).length);

  // Carousel: native horizontal scroll with snap (swipe works by itself), prev/next, dots, arrow keys, lazy images.
  // opts: { label: 'Photos of the request', alt: 'what the photos show', cls }
  const carousel = (urls, opts = {}) => {
    if (!urls || !urls.length) return '';
    const n = urls.length, label = opts.label || 'Photos', alt = opts.alt || label;
    return `<div class="cz ${esc(opts.cls || '')}" data-cz role="region" aria-roledescription="carousel" aria-label="${esc(label)}">
      <div class="cz-track" data-cz-track tabindex="0" aria-label="${esc(label)}: use the arrow keys to move between photos">${urls.map((u, i) => `<figure class="cz-slide" role="group" aria-roledescription="slide" aria-label="Photo ${i + 1} of ${n}">
        <button type="button" class="cz-open" data-cz-open="${i}" aria-label="Open photo ${i + 1} of ${n} full screen"><img src="${esc(u)}" alt="${esc(alt)}, photo ${i + 1} of ${n}" loading="lazy" decoding="async" draggable="false"></button></figure>`).join('')}</div>
      ${n > 1 ? `<button type="button" class="cz-nav cz-prev" data-cz-step="-1" aria-label="Previous photo" disabled>${ic('caret-left')}</button><button type="button" class="cz-nav cz-next" data-cz-step="1" aria-label="Next photo">${ic('caret-right')}</button>
      <div class="cz-foot"><span class="cz-dots">${urls.map((_, i) => `<button type="button" class="cz-dot" data-cz-go="${i}" aria-label="Show photo ${i + 1} of ${n}" ${i ? '' : 'aria-current="true"'}></button>`).join('')}</span><span class="cz-count" aria-live="polite">1 / ${n}</span></div>` : ''}
      <span class="cz-hint">${ic('magnifying-glass-plus')}Tap a photo to zoom</span></div>`;
  };
  // A small first-photo thumbnail for list rows (decorative: the row itself opens the item). count > 1 shows "+n".
  const photoThumb = (url, count) => (url ? `<span class="cz-mini"><img src="${esc(url)}" alt="" loading="lazy">${count > 1 ? `<b>+${esc(count - 1)}</b>` : ''}</span>` : '');
  const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const czIndex = track => (track.clientWidth ? Math.round(track.scrollLeft / track.clientWidth) : 0);
  const czGo = (cz, i) => { const t = cz.querySelector('[data-cz-track]'), n = t.children.length; i = Math.max(0, Math.min(n - 1, i));
    t.scrollTo({ left: i * t.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' }); czSync(cz, i); };
  function czSync(cz, i) {
    const t = cz.querySelector('[data-cz-track]'), n = t.children.length; if (i == null) i = czIndex(t);
    cz.querySelectorAll('[data-cz-go]').forEach((d, k) => { if (k === i) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
    const c = cz.querySelector('.cz-count'); if (c && c.textContent !== `${i + 1} / ${n}`) c.textContent = `${i + 1} / ${n}`;
    const p = cz.querySelector('.cz-prev'), x = cz.querySelector('.cz-next'); if (p) p.disabled = i <= 0; if (x) x.disabled = i >= n - 1;
  }
  let czRaf = 0;
  document.addEventListener('scroll', e => { const t = e.target; if (!t || !t.matches || !t.matches('[data-cz-track]')) return;
    cancelAnimationFrame(czRaf); czRaf = requestAnimationFrame(() => czSync(t.closest('[data-cz]'))); }, true); // scroll does not bubble: capture it
  document.addEventListener('keydown', e => {
    if (lb.isOpen() || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const cz = e.target.closest && e.target.closest('[data-cz]'); if (!cz) return;
    e.preventDefault(); czGo(cz, czIndex(cz.querySelector('[data-cz-track]')) + (e.key === 'ArrowRight' ? 1 : -1));
  });
  // Capture phase on window, so a carousel inside a clickable card never also triggers the card's data-act.
  window.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('[data-cz-open],[data-cz-step],[data-cz-go]'); if (!t) return;
    const cz = t.closest('[data-cz]'); if (!cz) return;
    e.preventDefault(); e.stopPropagation();
    const track = cz.querySelector('[data-cz-track]');
    if (t.dataset.czStep) czGo(cz, czIndex(track) + Number(t.dataset.czStep));
    else if (t.dataset.czGo) czGo(cz, Number(t.dataset.czGo));
    else lb.open([...track.querySelectorAll('img')].map(i => ({ src: i.getAttribute('src'), alt: i.getAttribute('alt') || '' })), Number(t.dataset.czOpen), t);
  }, true);

  // Lightbox: full-screen viewer with zoom (buttons, wheel, double-click/double-tap, pinch) and drag to pan.
  const lb = (() => {
    let el = null, img = null, stage = null, items = [], idx = 0, opener = null, overflow = '';
    let s = 1, x = 0, y = 0; // scale and pan (px, from the centre)
    const MAX = 5, pts = new Map(); let pinch = null, drag = null, swipe = null, lastTap = { t: 0, x: 0, y: 0 };
    const isOpen = () => !!(el && !el.hidden);
    const apply = () => { img.style.transform = `translate(${x}px, ${y}px) scale(${s})`; el.classList.toggle('zoomed', s > 1.01);
      el.querySelector('[data-lb=out]').disabled = s <= 1.01; el.querySelector('[data-lb=in]').disabled = s >= MAX - 0.01; el.querySelector('[data-lb=reset]').disabled = s <= 1.01; };
    const clampPan = () => { const w = img.offsetWidth * s, h = img.offsetHeight * s, W = stage.clientWidth, H = stage.clientHeight;
      const mx = Math.max(0, (w - W) / 2), my = Math.max(0, (h - H) / 2); x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y)); };
    // Zoom to scale ns keeping the point (cx, cy) (client coordinates) still under the finger or cursor.
    const zoomTo = (ns, cx, cy) => { ns = Math.max(1, Math.min(MAX, ns)); const r = stage.getBoundingClientRect();
      const px = (cx == null ? r.left + r.width / 2 : cx) - (r.left + r.width / 2), py = (cy == null ? r.top + r.height / 2 : cy) - (r.top + r.height / 2);
      x = px - (px - x) * (ns / s); y = py - (py - y) * (ns / s); s = ns; if (s <= 1.01) { s = 1; x = 0; y = 0; } clampPan(); apply(); };
    const reset = () => { s = 1; x = 0; y = 0; pinch = drag = swipe = null; pts.clear(); if (img) apply(); };
    function show(i) {
      idx = (i + items.length) % items.length; reset();
      const it = items[idx]; img.src = it.src; img.alt = it.alt;
      el.querySelector('.lb-count').textContent = items.length > 1 ? `Photo ${idx + 1} of ${items.length}` : 'Photo';
      el.querySelectorAll('.lb-nav').forEach(b => { b.hidden = items.length < 2; });
    }
    function build() {
      el = document.createElement('div'); el.className = 'lb'; el.hidden = true;
      el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Photo viewer');
      el.innerHTML = `<div class="lb-bar"><span class="lb-count" aria-live="polite"></span><span class="lb-tools">
          <button type="button" class="lb-btn" data-lb="out" aria-label="Zoom out">${ic('magnifying-glass-minus')}</button>
          <button type="button" class="lb-btn" data-lb="in" aria-label="Zoom in">${ic('magnifying-glass-plus')}</button>
          <button type="button" class="lb-btn" data-lb="reset" aria-label="Reset zoom">${ic('arrows-in')}</button>
          <button type="button" class="lb-btn lb-close" data-lb="close" aria-label="Close photo viewer">${ic('x')}</button></span></div>
        <div class="lb-stage"><img class="lb-img" alt="" draggable="false"></div>
        <button type="button" class="lb-btn lb-nav lb-prev" data-lb="prev" aria-label="Previous photo">${ic('caret-left')}</button>
        <button type="button" class="lb-btn lb-nav lb-next" data-lb="next" aria-label="Next photo">${ic('caret-right')}</button>
        <p class="lb-help">Pinch, scroll or double-tap to zoom. Drag to move. Esc closes.</p>`;
      img = el.querySelector('.lb-img'); stage = el.querySelector('.lb-stage');
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-lb]');
        if (!b) return;
        const a = b.dataset.lb;
        if (a === 'close') close(); else if (a === 'prev') show(idx - 1); else if (a === 'next') show(idx + 1);
        else if (a === 'in') zoomTo(s * 1.5); else if (a === 'out') zoomTo(s / 1.5); else if (a === 'reset') reset();
      });
      el.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); close(); }
        else if (e.key === 'ArrowLeft' && s <= 1.01) { e.preventDefault(); show(idx - 1); }
        else if (e.key === 'ArrowRight' && s <= 1.01) { e.preventDefault(); show(idx + 1); }
        else if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(s * 1.5); }
        else if (e.key === '-') { e.preventDefault(); zoomTo(s / 1.5); }
        else if (e.key === '0') { e.preventDefault(); reset(); }
        else if (e.key === 'Tab') { // focus stays inside the dialog
          const f = [...el.querySelectorAll('button:not([disabled]):not([hidden])')]; if (!f.length) return;
          const i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      });
      stage.addEventListener('wheel', e => { e.preventDefault(); zoomTo(s * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.002)), e.clientX, e.clientY); }, { passive: false });
      stage.addEventListener('dblclick', e => { e.preventDefault(); zoomTo(s > 1.01 ? 1 : 2, e.clientX, e.clientY); });
      stage.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); el.classList.add('moving'); // no easing while a finger moves it
        if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s }; drag = swipe = null; }
        else if (pts.size === 1) { if (s > 1.01) drag = { x: e.clientX, y: e.clientY, x0: x, y0: y }; else swipe = { x: e.clientX, y: e.clientY, onImg: e.target === img }; }
      });
      stage.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pts.size >= 2) { const [a, b] = [...pts.values()]; zoomTo(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), (a.x + b.x) / 2, (a.y + b.y) / 2); }
        else if (drag) { x = drag.x0 + e.clientX - drag.x; y = drag.y0 + e.clientY - drag.y; clampPan(); apply(); }
      });
      const up = e => {
        if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId); if (!pts.size) el.classList.remove('moving');
        if (pinch && pts.size < 2) { pinch = null; const [p] = [...pts.values()]; drag = p && s > 1.01 ? { x: p.x, y: p.y, x0: x, y0: y } : null; return; }
        if (swipe && e.type === 'pointerup') {
          const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, onImg = swipe.onImg; swipe = null;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && items.length > 1) { show(idx + (dx < 0 ? 1 : -1)); return; }
          if (!onImg && Math.abs(dx) < 10 && Math.abs(dy) < 10) { close(); return; } // a tap on the dark area around the photo closes
          if (e.pointerType !== 'mouse' && Math.abs(dx) < 10 && Math.abs(dy) < 10) { // double-tap (touch): toggle 2x at the tap
            const now = Date.now();
            if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { lastTap.t = 0; zoomTo(2, e.clientX, e.clientY); return; }
            lastTap = { t: now, x: e.clientX, y: e.clientY };
          }
        } else if (drag && !pts.size) {
          drag = null;
          if (e.pointerType !== 'mouse') { const now = Date.now(); if (now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { lastTap.t = 0; zoomTo(1); return; } lastTap = { t: now, x: e.clientX, y: e.clientY }; }
        }
      };
      stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
      window.addEventListener('resize', () => { if (isOpen()) { clampPan(); apply(); } });
      document.body.appendChild(el);
    }
    function open(list, i, from) {
      if (!list || !list.length) return;
      if (!el) build();
      items = list; opener = from || document.activeElement;
      if (!isOpen()) { overflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden'; document.body.classList.add('lb-lock'); }
      el.hidden = false; el.classList.toggle('lb-calm', reducedMotion()); show(i || 0);
      el.querySelector('.lb-close').focus();
    }
    function close() {
      if (!isOpen()) return;
      el.hidden = true; reset(); img.removeAttribute('src');
      document.documentElement.style.overflow = overflow; document.body.classList.remove('lb-lock');
      if (opener && opener.isConnected && opener.focus) opener.focus();
      opener = null;
    }
    return { open, close, isOpen };
  })();

  // Phone as a card (docs/nfc-api.md): a resident's Android phone emulates an NDEF tag whose record carries
  // `sahyadri:pass/<token>`. Readers send the token, never the phone's NFC ID (it is random and changes every tap).
  // phonePass(v): the token if v is one (P + 32 base32 characters, never a valid card number), else ''.
  const phonePass = v => { const t = String(v == null ? '' : v).trim().toUpperCase(); return /^P[A-Z2-7]{32}$/.test(t) ? t : ''; };
  const passFromNdef = message => {
    for (const r of (message && message.records) || []) {
      let s = '';
      try { s = new TextDecoder().decode(r.data); } catch { continue; }
      const m = s.match(/sahyadri:pass\/(P[A-Z2-7]{32})/i);
      if (m) return m[1].toUpperCase();
    }
    return '';
  };
  // What a Web NFC reading means: a phone pass if the tag carries one, otherwise the card serial number.
  const nfcValue = e => passFromNdef(e && e.message) || (e && e.serialNumber) || '';

  return { base, url, sound, phonePass, passFromNdef, nfcValue, soundBtn, $, esc, ic, toast, api, guard, CATS,
    MAX_PHOTOS, photoList, photoPicker, photoPicks, clearPhotos, carousel, photoThumb, lightbox: lb, catLabel, catIcon, TYPE, dt, day, stamp, hoursOld, ageLabel, isOpen, overdue, todayLabel, initials, firstName, greeting, hero, heroStrip, notifier, kebab, cardPanel,
    STEP_DEF, stageOf, statusTag, stepper, stars, noticeIcon, photoSlot, residentSummary, adminSummary, ring, fileToUpload, rid, SOCIETY, EMERGENCY_TYPES, CONTACT_ICONS, qrSvg, logo, dateLong, leaseInfo, live, liveBadge,
    POSITION, positionLabel, isGov, PROGRESS, progressLabel, rupees, costTag, updatesList, updatePhotoUrl, TICKET_KINDS, ticketTag, maintBanner, whenText, RAPI };
})();
