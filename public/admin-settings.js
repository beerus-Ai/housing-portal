// Committee settings hub (admin only): General, Access control, Users, Guards, Features, Sign-in.
// Loaded after web.js; registers the 'settings' and 'guards' pages and its own delegated events on window.HPWeb.
(() => {
  const W = window.HPWeb; if (!W) return;
  const { esc, ic, toast, initials, TYPE, SOCIETY } = HP;
  const { S, PAGES, ACT, page, render } = W;
  const $ = (s, r = document) => r.querySelector(s);

  const SECS = [['general', 'General', 'buildings'], ['access', 'Access control', 'lock-key'], ['users', 'Users', 'users-three'], ['guards', 'Guards', 'identification-card'], ['estate', 'Estate', 'garage'], ['features', 'Features', 'toggle-right'], ['ai', 'AI and WhatsApp', 'sparkle'], ['signin', 'Sign-in', 'sign-in']];
  const FEATS = [['emergency', 'Emergency alerts', 'Residents can raise alerts that reach the committee.'], ['gate', 'Gate and visitor passes', 'Gate passes, QR codes and the guard screen.'], ['contacts', 'Contacts', 'The "Who to call" directory.'], ['notices', 'Notices', 'The notice board.'], ['parking', 'Vehicles and parking', 'The vehicle register and parking slots.']];
  const KINDS = ['Co-operative Housing Society', 'Apartment Owners Association', 'Residential Complex', 'Gated Community'];
  const ST = { ai: null, digest: '', settings: null, access: null, draft: null, orig: null, users: [], guards: [], pw: null, del: null, gdel: null, q: '', stf: '' };
  const clone = o => JSON.parse(JSON.stringify(o || {}));
  // A committee member (position 'member') can manage residents but not settings, access rules or guard accounts (the API returns 403 anyway).
  const gov = () => HP.isGov(S.me);
  const MEMBER_SECS = ['users', 'guards', 'estate', 'ai'];
  const secs = () => (gov() ? SECS : SECS.filter(s => MEMBER_SECS.includes(s[0])));
  const sec = () => (secs().some(s => s[0] === S.setSec) ? S.setSec : secs()[0][0]);
  const setErr = m => { const e = $('#sterr'); if (e) e.textContent = m || ''; };
  const run = fn => async (...a) => { setErr(''); try { await fn(...a); } catch (x) { setErr(x.message); toast(x.message, 'error'); } };

  const sw = (attrs, label, on) => `<label class="st-sw"><input type="checkbox" role="switch" ${attrs} ${on ? 'checked' : ''}><span class="st-sw-t" aria-hidden="true"></span><span class="sr">${esc(label)}</span></label>`;
  const field = (id, label, input, hint) => `<div class="field"><label for="${id}">${label}</label>${input}${hint ? `<span class="muted sm">${hint}</span>` : ''}</div>`;
  const saveRow = label => `<div class="row"><button class="btn btn-primary">${ic('floppy-disk')}${label}</button><span class="ok" id="stok" role="status"></span></div>`;

  // ---------- sections
  const general = () => {
    const s = ST.settings, kinds = KINDS.includes(s.society_kind) || !s.society_kind ? KINDS : [s.society_kind, ...KINDS];
    return `<h2>General</h2><p class="muted">Shown on the sign-in page, the menu and in messages to residents.</p>
      <form id="stgeneral" class="col st-form">${field('stn', 'Society name', `<input class="input" id="stn" name="society_name" required maxlength="100" value="${esc(s.society_name)}">`)}
      ${field('stk', 'Type of society', `<select class="input" id="stk" name="society_kind">${kinds.map(k => `<option ${k === s.society_kind ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>`)}
      ${field('stal', 'Cost approval limit (rupees)', `<input class="input" id="stal" name="approval_limit" type="number" min="0" step="1" inputmode="numeric" style="max-width:220px" value="${esc(s.approval_limit != null ? s.approval_limit : 10000)}">`, 'Cost estimates above this amount wait for the head of committee to approve.')}
      ${field('stcl', 'Resident credit limit (rupees)', `<input class="input" id="stcl" name="credit_limit" type="number" min="0" step="1" inputmode="numeric" style="max-width:220px" value="${esc(s.credit_limit != null ? s.credit_limit : 3000)}">`, 'Buying on credit was removed on 2026-12-05 (shop and laundry take cash, UPI or wallet). This limit only describes older purchases still on the maintenance account.')}
      ${saveRow('Save')}</form>`;
  };

  const access = () => {
    const a = ST.access, roles = a.roles || ['owner', 'tenant', 'family'];
    const head = roles.map(r => `<th scope="col">${esc(TYPE[r] ? TYPE[r].replace(' member', '') : r)}</th>`).join('') + '<th scope="col">Committee</th>';
    const rows = a.permissions.map(p => `<tr><th scope="row">${esc(p.label)}</th>${roles.map(r => `<td>${sw(`data-role="${esc(r)}" data-perm="${esc(p.key)}"`, `${p.label}: ${r}`, !!(ST.draft[r] && ST.draft[r][p.key]))}</td>`).join('')}
      <td><span class="st-lock" title="The committee always has access">${ic('lock-simple')}<span class="sm">Always</span></span></td></tr>`).join('');
    return `<h2>Access control</h2><p class="muted">Choose what each kind of resident can do. The committee always has full access.</p>
      <div class="table-wrap"><table class="table st-matrix"><thead><tr><th scope="col">Permission</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      <div class="st-savebar"><span id="stdirty" class="muted" role="status"></span><button type="button" class="btn btn-secondary" data-act="stdiscard" id="stdiscard">Discard</button><button type="button" class="btn btn-primary" data-act="stsaveaccess" id="stsaveaccess">Save changes</button></div>`;
  };
  const isDirty = () => JSON.stringify(ST.draft) !== JSON.stringify(ST.orig);
  const paintDirty = () => { const d = isDirty(), t = $('#stdirty'); if (!t) return; t.innerHTML = d ? `<span class="st-dot"></span>Unsaved changes` : 'All changes saved'; $('#stdiscard').disabled = !d; $('#stsaveaccess').disabled = !d; };

  const features = () => `<h2>Features</h2><p class="muted">Switch off what your society does not use. It disappears for residents straight away.</p>
    <form id="stfeatures" class="col st-form"><div class="st-list">${FEATS.map(([k, l, d]) => `<div class="st-item"><span class="col" style="gap:0"><b>${l}</b><span class="muted sm">${d}</span></span>${sw(`name="${k}"`, l, ST.settings.features && ST.settings.features[k] !== false)}</div>`).join('')}</div>${saveRow('Save')}</form>`;

  const estate = () => `<h2>Estate</h2><p class="muted">Vehicles, parking and staff for the whole society.</p>
    <div class="st-estate">${[['vehicles', 'Vehicles', 'car', 'Every registered vehicle, searchable by plate, flat or owner.'], ['parking', 'Parking', 'garage', 'Slots by level, assign them to flats and vehicles.'], ['workers', 'Workers', 'hard-hat', 'Security, housekeeping, maintenance and gardeners.']]
      .map(([k, l, i, d]) => `<button type="button" class="st-link" data-act="nav" data-page="${k}"><span class="st-link-i">${ic(i)}</span><span class="col" style="gap:2px"><b>${l}</b><span class="muted sm">${d}</span></span>${ic('caret-right')}</button>`).join('')}</div>
    <p class="callout st-note">${ic('info')} Switch Vehicles and Parking off under Features if your society does not use them.</p>`;

  const signin = () => `<h2>Sign-in</h2><p class="muted">Let residents sign in with their Google account.</p>
    <form id="stsignin" class="col st-form">${field('stg', 'Google client ID', `<input class="input" id="stg" name="google_client_id" maxlength="200" autocomplete="off" spellcheck="false" placeholder="1234-abc.apps.googleusercontent.com" value="${esc(ST.settings.google_client_id || '')}">`, 'Leave empty to turn Google sign-in off.')}
      <ol class="st-how"><li>In Google Cloud Console, create an OAuth client of type "Web application".</li><li>Add this site's address under Authorised JavaScript origins.</li><li>Paste the client ID here and save.</li></ol>
      <p class="callout st-note">${ic('info')} Google only signs in people who already have an approved account here. It never creates one.</p>${saveRow('Save')}</form>
    <h2 style="margin-top:var(--space-6)">Email confirmation</h2><p class="muted">Everyone who registers gets a link to confirm their email. The Verification page shows who has confirmed.</p>
    <div class="row st-evreq" style="gap:10px;align-items:center">${sw('data-evreq', 'Require a confirmed email before approval', !!ST.evreq)}<span><b>Require a confirmed email before approval</b><br><span class="muted sm">When on, a resident cannot be approved until they open the link. Only the head of committee or the admin can change this.</span></span></div>`;

  const aiPanel = () => {
    const a = ST.ai, url = location.origin + a.webhook_path;
    const msgs = a.messages.map(m => `<li class="st-user"><div class="st-user-h"><span class="tag ${m.direction === 'in' ? 'tag-accent' : 'tag-outline'}">${m.direction === 'in' ? 'From' : 'To'}</span><span class="col" style="gap:0;flex:1;min-width:0"><b>${esc(m.resident || m.phone)}${m.flat ? ' · ' + esc(m.flat) : ''}</b><span class="st-ell">${esc(m.body)}</span></span><span class="muted sm">${esc(m.status)}${m.request_id ? ' · #' + m.request_id : ''}</span></div></li>`).join('');
    const rev = (a.review || []).map(m => `<li class="st-user"><div class="st-user-h"><span class="col" style="gap:0;flex:1;min-width:0"><b>${esc(m.flat || 'Flat unknown')} · ${esc(m.resident || m.phone)}</b><span>${esc(m.body)}</span><span class="muted sm">${esc(m.created_at)}</span></span><button type="button" class="btn btn-primary" data-act="stmkreq" data-id="${esc(m.id)}">Create request</button><button type="button" class="btn btn-secondary" data-act="stmdismiss" data-id="${esc(m.id)}">Dismiss</button></div></li>`).join('');
    return `<h2>AI and WhatsApp</h2><p class="muted">Residents can message the society's WhatsApp number. Each message becomes a request, sorted by AI, and status updates go back to the same chat. AI only suggests; the committee decides.</p>
    <div class="st-cards" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:var(--space-3);margin:var(--space-4) 0">
      <div class="soft-card col" style="gap:2px"><span class="muted xs">AI mode</span><b>${a.mode === 'llm' ? 'AI model' : 'Keyword rules'}</b></div>
      <div class="soft-card col" style="gap:2px"><span class="muted xs">Requests via WhatsApp</span><b>${esc(a.counts.whatsapp_requests)}</b></div>
      <div class="soft-card col" style="gap:2px"><span class="muted xs">Requests sorted by AI</span><b>${esc(a.counts.triaged)}</b></div>
      <div class="soft-card col" style="gap:2px"><span class="muted xs">Escalate after</span><b>${esc(a.sla_hours)} hours</b></div></div>
    <p class="callout st-note">${ic('info')} ${a.whatsapp_live ? 'WhatsApp is connected: replies are sent to residents.' : 'WhatsApp is not connected yet, so replies are only logged below. Set WHATSAPP_TOKEN and WHATSAPP_PHONE_ID to send them.'} ${a.mode === 'llm' ? '' : 'Set ANTHROPIC_API_KEY to let an AI model refine the sorting. Names, phone numbers and flat numbers are removed before anything is sent.'}</p>
    <p class="muted" id="stcounts">${esc((a.counts.messages_review) || 0)} waiting for review · ${esc((a.counts.messages_ignored) || 0)} ignored as chatter</p>
    <h3>Connect WhatsApp</h3><ol class="st-how"><li>In your WhatsApp provider (Meta Cloud API, Twilio or similar), set the webhook to <code>${esc(url)}?secret=${esc(a.webhook_secret)}</code>.</li><li>Make sure each resident's phone number is on their profile. The flat is found from the number.</li></ol>
    <h3>Try it</h3><form id="stsim" class="row st-form" style="align-items:flex-end;flex-wrap:wrap">${field('stsp', 'Resident phone', '<input class="input" id="stsp" name="phone" inputmode="tel" maxlength="30" placeholder="Number on a resident profile" required>')}${field('stst', 'WhatsApp message', '<input class="input" id="stst" name="text" maxlength="300" placeholder="Lift is stuck on floor 3" required>')}<label class="row" style="gap:var(--space-2)"><input type="checkbox" id="stsg" name="group"> Sent in a group</label><button class="btn btn-primary">${ic('paper-plane-tilt')}Send as resident</button></form>
    <h3>Weekly digest</h3><div class="row"><button type="button" class="btn btn-secondary" data-act="stdigest">${ic('sparkle')}Write this week's digest</button></div><p class="callout" id="stdigest" ${ST.digest ? '' : 'hidden'}>${esc(ST.digest)}</p>
    <section class="soft-card" aria-label="Needs review"><h3>Needs review</h3><ul class="st-users" style="list-style:none;padding:0;margin:0">${rev || '<li class="muted">Nothing waiting for review</li>'}</ul></section>
    <h3>Messages</h3><ul class="st-users" style="list-style:none;padding:0;margin:0">${msgs || '<li class="muted">No messages yet.</li>'}</ul>`;
  };

  // A row shows the person only; editing, password reset, suspend and remove sit behind the "⋯" menu.
  const userRow = u => {
    const stag = { approved: 'tag-accent', pending: 'tag-accent-2', suspended: 'tag-danger', rejected: 'tag-neutral' }[u.status] || 'tag-neutral';
    const ctl = u.status === 'approved' || u.status === 'suspended';
    const open = ST.card === u.id ? 'card' : ST.edit === u.id ? 'edit' : ST.pw === u.id ? 'pw' : ST.del === u.id ? 'del' : '';
    const menu = HP.kebab(`More actions for ${u.name}`, [
      { label: 'Card and activity', icon: 'identification-card', act: 'stcard', data: { id: u.id } },
      { label: 'Edit details', icon: 'pencil-simple', act: 'stedit', data: { id: u.id } },
      { label: 'Reset password', icon: 'key', act: 'stpw', data: { id: u.id } },
      ctl ? { label: u.status === 'approved' ? 'Suspend' : 'Reactivate', icon: u.status === 'approved' ? 'pause-circle' : 'play-circle', act: 'stsuspend', data: { id: u.id, to: u.status === 'approved' ? 'suspended' : 'approved' } } : null,
      { label: 'Remove', icon: 'trash', act: 'stdel', data: { id: u.id }, danger: true },
    ]);
    const panel = open === 'card' ? `<div class="st-panel-in col" style="align-items:stretch">${ST.cardData ? HP.cardPanel(ST.cardData, { name: u.name }) : '<p class="muted">Loading…</p>'}
        <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary" data-act="stcardscan" data-id="${u.id}" data-name="${esc(u.name)}">${ic('contactless-payment')}${ST.cardData && ST.cardData.cards && ST.cardData.cards.length ? 'Replace card (tap the new one)' : 'Issue card (tap it)'}</button><button type="button" class="btn btn-secondary" data-act="stclose">Close</button></div></div>`
      : open === 'edit' ? `<div class="st-user-c st-panel-in">
        <div class="field st-sel"><label for="ut${u.id}">Type</label><select class="input" id="ut${u.id}" data-utype="${u.id}">${['owner', 'tenant', 'family'].map(t => `<option value="${t}" ${u.resident_type === t ? 'selected' : ''}>${TYPE[t]}</option>`).join('')}</select></div>
        <form class="st-uflat" data-id="${u.id}"><div class="field"><label for="uf${u.id}">Flat</label><div class="row" style="flex-wrap:nowrap;gap:6px"><input class="input" id="uf${u.id}" name="flat" required maxlength="20" value="${esc(u.flat || '')}"><button class="btn btn-secondary">Save</button></div></div></form>
        <button type="button" class="btn btn-ghost" data-act="stclose" style="align-self:flex-end">Done</button></div>`
      : open === 'pw' ? `<form class="st-upw row st-panel-in" data-id="${u.id}"><div class="field grow"><label for="up${u.id}">New password (8+ characters)</label><input class="input" id="up${u.id}" name="password" type="password" required minlength="8" autocomplete="new-password"></div><button class="btn btn-primary" style="align-self:flex-end">Set password</button><button type="button" class="btn btn-secondary" data-act="stclose" style="align-self:flex-end">Cancel</button></form>`
      : open === 'del' ? `<div class="row st-panel-in"><span>Remove ${esc(u.name)}? They will no longer be able to sign in.</span><span class="row-acts"><button type="button" class="btn btn-danger" data-act="stdelok" data-id="${u.id}">Remove</button><button type="button" class="btn btn-secondary" data-act="stdelkeep">Keep</button></span></div>` : '';
    return `<li class="st-user ${open ? 'open' : ''}" data-id="${u.id}"><div class="st-user-h"><span class="avatar light">${esc(initials(u.name))}</span>
      <span class="col" style="gap:0;flex:1;min-width:0"><b>${esc(u.name)}</b><span class="muted sm st-ell">${esc(u.email)}${u.flat ? ' · Flat ' + esc(u.flat) : ''}</span></span>
      <span class="row st-tags"><span class="tag tag-outline">${esc(TYPE[u.resident_type] || u.resident_type || u.role)}</span><span class="tag ${stag}">${esc(u.status)}</span></span>${menu}</div>${panel}</li>`;
  };
  const filtered = () => { const q = ST.q.trim().toLowerCase(); return ST.users.filter(u => (!ST.stf || u.status === ST.stf) && (!q || [u.name, u.email, u.flat].some(x => String(x || '').toLowerCase().includes(q)))); };
  const drawUsers = () => { const l = $('#stlist'); if (!l) return; const f = filtered(); l.innerHTML = f.map(userRow).join('') || '<li class="muted">No residents match.</li>'; const c = $('#stcount'); if (c) c.textContent = f.length + ' of ' + ST.users.length; };
  const users = () => `<h2>Residents</h2><p class="muted">Everyone who lives in the society. Use ⋯ on a row to edit, reset a password, suspend or remove. New residents are verified on the Verification page.</p>
    <div class="row st-filters"><div class="field grow"><label class="sr" for="stq">Search residents</label><input class="input" id="stq" type="search" placeholder="Search by name, email or flat" autocomplete="off" value="${esc(ST.q)}"></div>
      <div class="field"><label class="sr" for="stsf">Status</label><select class="input" id="stsf"><option value="">Any status</option>${['approved', 'pending', 'suspended', 'rejected'].map(s => `<option value="${s}" ${ST.stf === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></div><span class="muted sm" id="stcount"></span></div>
    <ul class="st-users" id="stlist"></ul>`;

  const guards = () => `<h2>Guards</h2><p class="muted">Guards sign in to the gate screen only.${gov() ? '' : ' Only the head of committee or the admin can add or remove guards.'}</p>
    <ul class="st-users">${ST.guards.map(g => `<li class="st-user"><div class="st-user-h"><span class="avatar light">${esc(initials(g.name))}</span><span class="col" style="gap:0;flex:1;min-width:0"><b>${esc(g.name)}</b><span class="muted sm st-ell">${esc(g.email)}</span></span>
      ${!gov() ? '' : ST.gdel === g.id ? `<button type="button" class="btn btn-danger" data-act="stgdok" data-id="${g.id}">Remove ${esc(g.name)}?</button><button type="button" class="btn btn-secondary" data-act="stgdkeep">Keep</button>` : `<button type="button" class="btn btn-secondary" data-act="stgd" data-id="${g.id}" aria-label="Remove ${esc(g.name)}">${ic('trash')}Remove</button>`}</div></li>`).join('') || '<li class="muted">No guards yet.</li>'}</ul>
    ${gov() ? `<form id="stguard" class="col st-form st-card"><h3>Add a guard</h3>${field('sgn', 'Name', '<input class="input" id="sgn" name="name" required maxlength="100">')}
      ${field('sge', 'Email', '<input class="input" id="sge" name="email" type="email" required autocomplete="off">')}${field('sgp', 'Temporary password (8+ characters)', '<input class="input" id="sgp" name="password" type="password" required minlength="8" autocomplete="new-password">')}
      <div class="row"><button class="btn btn-primary">Add guard</button></div></form>` : ''}`;

  // ---------- page
  PAGES.settings = async () => {
    const s = sec();
    let loadErr = '';
    try {
      if (s === 'access') { ST.access = await API.admin.access(); ST.orig = clone(ST.access.matrix); ST.draft = clone(ST.access.matrix); }
      else if (s === 'users') { ST.users = (await API.admin.allUsers()).filter(u => u.role === 'resident'); if (S.suq != null) { ST.q = S.suq; S.suq = null; } }
      else if (s === 'guards') ST.guards = await API.gate.guards();
      else if (s === 'ai') ST.ai = await API.admin.ai();
      else { ST.settings = await API.admin.settings(); ST.evreq = (await HP.api('GET', '/api/admin/settings/email-verification').catch(() => ({ required: false }))).required; }
    } catch (x) { loadErr = x.message; }
    const body = loadErr ? '' : { general, access, users, guards, estate, features, signin, ai: aiPanel }[s]();
    page(`<div class="st"><header class="st-head"><h1>Settings</h1></header><div class="st-grid">
      <nav class="st-nav" aria-label="Settings sections">${secs().map(([k, l, i]) => `<button type="button" class="st-tab ${k === s ? 'on' : ''}" data-act="stsec" data-s="${k}" ${k === s ? 'aria-current="page"' : ''}>${ic(i)}<span>${l}</span></button>`).join('')}</nav>
      <section class="st-panel" aria-live="polite"><p class="err" id="sterr" role="alert">${esc(loadErr)}</p>${body}</section></div></div>`);
    if (!loadErr && s === 'access') paintDirty();
    if (!loadErr && s === 'users') drawUsers();
  };
  PAGES.users = () => { S.setSec = 'users'; return PAGES.settings(); };
  PAGES.guards = () => { S.setSec = 'guards'; return PAGES.settings(); };
  PAGES.ai = () => { S.setSec = 'ai'; return PAGES.settings(); };

  // ---------- events
  ACT.stsec = el => { if (el.dataset.s === sec() && S.page === 'settings') return; if (isDirty() && sec() === 'access' && S.page === 'settings' && !confirmLeave()) return; S.setSec = el.dataset.s; S.page = 'settings'; ST.pw = ST.del = ST.gdel = ST.edit = null; render(); };
  // No window.confirm: a dirty matrix just warns inline and a second click leaves.
  let warned = false;
  const confirmLeave = () => { if (warned) { warned = false; return true; } warned = true; setErr('You have unsaved changes. Save or discard them, or choose the section again to leave.'); return false; };
  ACT.stdiscard = () => { ST.draft = clone(ST.orig); document.querySelectorAll('input[data-role]').forEach(i => { i.checked = !!(ST.draft[i.dataset.role] && ST.draft[i.dataset.role][i.dataset.perm]); }); paintDirty(); };
  ACT.stsaveaccess = run(async () => { await API.admin.setAccess(ST.draft); toast('Access saved'); warned = false; render(); });
  const reload = async () => { ST.users = (await API.admin.allUsers()).filter(u => u.role === 'resident'); drawUsers(); };
  ACT.stsuspend = run(async el => { await API.admin.patchUser(el.dataset.id, { status: el.dataset.to }); toast(el.dataset.to === 'suspended' ? 'Suspended' : 'Reactivated'); await reload(); });
  ACT.stpw = el => { const id = Number(el.dataset.id); ST.pw = ST.pw === id ? null : id; ST.del = ST.edit = null; drawUsers(); const i = $(`#up${id}`); if (i) i.focus(); };
  ACT.stedit = el => { const id = Number(el.dataset.id); ST.edit = ST.edit === id ? null : id; ST.pw = ST.del = null; drawUsers(); const i = $(`#ut${id}`); if (i) i.focus(); };
  ACT.stclose = () => { ST.edit = ST.pw = ST.del = ST.card = null; drawUsers(); };
  ACT.stcard = async el => { const id = Number(el.dataset.id); ST.card = ST.card === id ? null : id; ST.edit = ST.pw = ST.del = null; ST.cardData = null; drawUsers(); if (ST.card) { try { ST.cardData = await HP.api('GET', `/api/admin/users/${id}/card`); } catch (x) { ST.cardData = { activity: [], cards: [] }; } drawUsers(); } };
  ACT.stdel = el => { ST.del = Number(el.dataset.id); ST.pw = ST.edit = null; drawUsers(); };
  ACT.stdelkeep = () => { ST.del = null; drawUsers(); };
  ACT.stdelok = run(async el => { await API.admin.removeUser(el.dataset.id); ST.del = null; toast('Removed'); await reload(); });
  ACT.stdigest = run(async () => { const d = await API.admin.digest(); ST.digest = d.text; const p = $('#stdigest'); if (p) { p.textContent = d.text; p.hidden = false; } });
  ACT.stmkreq = run(async el => { const r = await API.admin.createRequestFromMessage(el.dataset.id); toast('Request #' + r.created + ' created'); await render(); });
  ACT.stmdismiss = run(async el => { await API.admin.dismissMessage(el.dataset.id); toast('Dismissed'); await render(); });
  ACT.stgd = el => { ST.gdel = Number(el.dataset.id); render(); };
  ACT.stgdkeep = () => { ST.gdel = null; render(); };
  ACT.stgdok = run(async el => { ST.gdel = null; await API.gate.removeGuard(el.dataset.id); toast('Guard removed'); render(); });

  // Issue or replace a card: the shared full-screen card scanner (web-nfc.js) reads it (NFC, Windows reader, USB reader or typing).
  ACT.stcardscan = async el => {
    const id = Number(el.dataset.id), serial = await window.HPWeb.scanCard({ title: 'Tap the card to issue', name: el.dataset.name, userId: id });
    if (!serial) return;
    try { await HP.api('POST', `/api/admin/users/${id}/card`, { serial }); toast(`Community card ${serial} issued to ${el.dataset.name}`); ST.cardData = await HP.api('GET', `/api/admin/users/${id}/card`); drawUsers(); }
    catch (x) { toast(x.message, 'error'); }
  };
  document.addEventListener('change', async e => {
    if (!e.target.matches('[data-evreq]')) return;
    try { ST.evreq = (await HP.api('PUT', '/api/admin/settings/email-verification', { required: e.target.checked })).required; toast(ST.evreq ? 'Approval now needs a confirmed email' : 'Approval no longer needs a confirmed email'); }
    catch (x) { e.target.checked = !e.target.checked; toast(x.message, 'error'); }
  });
  document.addEventListener('input', e => {
    if (e.target.id === 'stq') { ST.q = e.target.value; drawUsers(); }
  });
  document.addEventListener('change', run(async e => {
    const t = e.target;
    if (t.matches && t.matches('input[data-role]')) { (ST.draft[t.dataset.role] = ST.draft[t.dataset.role] || {})[t.dataset.perm] = t.checked; warned = false; paintDirty(); }
    else if (t.id === 'stsf') { ST.stf = t.value; drawUsers(); }
    else if (t.dataset && t.dataset.utype) { try { await API.admin.patchUser(t.dataset.utype, { resident_type: t.value }); toast('Type updated'); } finally { await reload(); } }
  }));
  document.addEventListener('submit', async e => {
    const f = e.target; if (!(/^st/.test(f.id) || f.classList.contains('st-uflat') || f.classList.contains('st-upw'))) return;
    e.preventDefault();
    const ok = m => { const o = $('#stok'); if (o) o.textContent = m; toast(m); };
    const d = Object.fromEntries(new FormData(f));
    try {
      if (f.id === 'stgeneral') {
        const body = { society_name: d.society_name.trim(), society_kind: d.society_kind };
        if (d.approval_limit !== undefined && d.approval_limit !== '') body.approval_limit = Number(d.approval_limit);
        if (d.credit_limit !== undefined && d.credit_limit !== '') body.credit_limit = Number(d.credit_limit);
        const r = await API.admin.setSettings(body);
        if (body.approval_limit != null) (ST.settings = ST.settings || {}).approval_limit = body.approval_limit;
        ST.settings = Object.assign(ST.settings || {}, { society_name: d.society_name.trim(), society_kind: d.society_kind }, r && r.society_name ? r : {});
        Object.assign(SOCIETY, { name: ST.settings.society_name, kind: ST.settings.society_kind }); document.title = SOCIETY.name + ' Portal'; setErr(''); await render(); toast('Saved');
      } else if (f.id === 'stfeatures') {
        const features = {}; FEATS.forEach(([k]) => { features[k] = f.elements[k].checked; });
        await API.admin.setSettings({ features }); S.me.features = Object.assign({}, S.me.features, features); setErr(''); await render(); toast('Features saved');
      } else if (f.id === 'stsignin') {
        const id = (d.google_client_id || '').trim(); await API.admin.setSettings({ google_client_id: id }); S.gid = id; setErr(''); ok(id ? 'Google sign-in is on' : 'Google sign-in is off');
      } else if (f.id === 'stsim') {
        const r = await API.admin.simulateWhatsApp(d.phone.trim(), d.text.trim(), !!d.group); setErr('');
        toast(r.decision === 'ignore' ? 'Ignored as chatter' : r.decision === 'review' ? 'Sent to review' : r.created ? 'Request #' + r.created + ' created from WhatsApp' : (r.replies[0] || 'Message received')); await render();
      } else if (f.id === 'stguard') {
        await API.gate.addGuard({ name: d.name.trim(), email: d.email.trim(), password: d.password }); setErr(''); toast('Guard added'); await render();
      } else if (f.classList.contains('st-uflat')) {
        await API.admin.patchUser(f.dataset.id, { flat: d.flat.trim() }); toast('Flat updated'); await reload();
      } else if (f.classList.contains('st-upw')) {
        await API.admin.resetPassword(f.dataset.id, d.password); ST.pw = null; toast('Password reset'); drawUsers();
      }
    } catch (x) { setErr(x.message); toast(x.message, 'error'); }
  }, true);
})();
