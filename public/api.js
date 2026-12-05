// Front-end API layer: the single place that knows the server's URLs. Both apps call API.* and never build URLs themselves.
// Every method returns parsed JSON and throws Error(message) (with .status) on failure. Loaded after common.js.
// Paths below start at the API root; HP.api prefixes the society's base path (NerdiQ: '/s/<slug>', or '' for Sahyadri
// Heights at '/'), and URL helpers (photoUrl, exportUrl) include HP.base. The platform owner console API
// (nerdiq routes) is deliberately not part of this client: see docs/saas-platform.md.
window.API = (() => {
  const call = HP.api;
  const qs = p => { const e = Object.entries(p || {}).filter(([, v]) => v !== '' && v != null); return e.length ? '?' + new URLSearchParams(e) : ''; };
  const id = x => encodeURIComponent(x);
  return {
    roles: HP.RAPI, // faculty-review roles (docs/roles-api.md): accounts, staff jobs and shifts, cost approval, reopen, reports, support, guides, IT tools; defined in common.js so /m/ can use it
    auth: {
      me: () => call('GET', '/api/me'),
      login: (email, password) => call('POST', '/api/login', { email, password }),
      logout: () => call('POST', '/api/logout'),
      register: body => call('POST', '/api/register', body),
      registerFlats: () => call('GET', '/api/register/flats'), // { flats: ['A-101', ...] } flats with an approved owner; public, codes only
      pulse: () => call('GET', '/api/pulse'), // { v: version string, a: { rq, ru, em, em_on }, chat_unread: unread chat messages } sound cues: newest request/order id, newest urgent or security request id, newest active emergency id, active emergency count
      google: credential => call('POST', '/api/auth/google', { credential }), // Google Identity Services ID token; signs in an EXISTING approved account matched by verified email
      // login and google answer { needs_2fa: true } (not signed in yet) for a user with two-factor on; see docs/auth-api.md
      login2fa: code => call('POST', '/api/login/2fa', { code }), // 6-digit authenticator code or a recovery code -> user
      passkeyOptions: () => call('POST', '/api/login/passkey/options'), // WebAuthn request options (JSON, base64url)
      passkeyVerify: response => call('POST', '/api/login/passkey/verify', { response }), // -> user (same session as password login)
    },
    security: { // sign-in security on the profile (auth-2fa.js)
      status: () => call('GET', '/api/me/2fa'), // { enabled, enabled_at, recovery_codes_left, passkeys }
      setup: () => call('POST', '/api/me/2fa/setup'), // { secret, otpauth_uri }
      enable: code => call('POST', '/api/me/2fa/enable', { code }), // { ok, recovery_codes[10] } shown once
      disable: (password, code) => call('POST', '/api/me/2fa/disable', { password, code }),
      reset: uid => call('POST', `/api/admin/users/${id(uid)}/2fa/reset`), // committee sysadmin, lost phone
      passkeys: () => call('GET', '/api/me/passkeys'), // [{ id, name, created_at, last_used_at, transports }]
      passkeyOptions: () => call('POST', '/api/me/passkeys/register/options'),
      passkeyAdd: (response, name) => call('POST', '/api/me/passkeys/register/verify', { response, name }),
      passkeyRemove: pid => call('DELETE', `/api/me/passkeys/${id(pid)}`),
    },
    profile: {
      update: body => call('PATCH', '/api/me', body), // { name, phone }
      changePassword: (current, next) => call('POST', '/api/me/password', { current, next }),
    },
    requests: {
      list: params => call('GET', '/api/requests' + qs(params)), // admin filters: { status, category, source: 'whatsapp'|'telegram'|'app' }
      aiAction: id => call('POST', `/api/requests/${encodeURIComponent(id)}/ai-action`), // approve the suggested action -> { ok, action, plate?|vendor? }
      aiDismiss: id => call('POST', `/api/requests/${encodeURIComponent(id)}/ai-action/dismiss`), // { ok }
      get: rid => call('GET', `/api/requests/${id(rid)}`),
      // list and get items carry photos: ['/api/requests/:id/photos/0', ...] (carousel order; [] when none) and has_photo (docs/attachments-api.md)
      create: formData => call('POST', '/api/requests', formData), // multipart: category, title, description, photos (up to 6, JPEG/PNG/WebP, 5 MB each; the old single "photo" still works). 201 {id}; 200 {id, duplicate: true} when the same flat raised a matching open request (same category, same or contained title) in the last 5 minutes; 400 for 7+ photos or any bad file (nothing is kept)
      photoUrl: rid => HP.base + `/api/requests/${id(rid)}/photo`, // first photo (older clients)
      photosUrl: (rid, n) => HP.base + `/api/requests/${id(rid)}/photos/${id(n)}`, // carousel photo n (0-based), same visibility as the request
      assign: (rid, vendorId) => call('POST', `/api/requests/${id(rid)}/assign`, { vendor_id: vendorId }),
      setStatus: (rid, status, note) => call('POST', `/api/requests/${id(rid)}/status`, { status, note }),
      rate: (rid, rating, comment) => call('POST', `/api/requests/${id(rid)}/rate`, { rating, comment }),
      comments: rid => call('GET', `/api/requests/${id(rid)}/comments`),
      addComment: (rid, body) => call('POST', `/api/requests/${id(rid)}/comments`, { body }),
    },
    notices: {
      list: () => call('GET', '/api/notices'), // [{ id, title, body, author, created_at, photos: ['/api/notices/:id/photos/0', ...] }]
      create: body => call('POST', '/api/notices', body), // { title, body } (JSON) or a FormData with title, body and up to 6 "photos"
      createWithPhotos: (body, files) => { // multipart notice: files = File[] (max 6, JPEG/PNG/WebP, 5 MB each). 201 { id, telegram_sent }
        const fd = new FormData(); fd.set('title', body.title || ''); fd.set('body', body.body || '');
        for (const f of files || []) fd.append('photos', f, f.name || 'photo');
        return call('POST', '/api/notices', fd);
      },
      photoUrl: (nid, n) => HP.base + `/api/notices/${id(nid)}/photos/${id(n)}`, // notice photo n: anyone who can read notices
      remove: nid => call('DELETE', `/api/notices/${id(nid)}`),
    },
    notifications: {
      list: () => call('GET', '/api/notifications'),
      unreadCount: () => call('GET', '/api/notifications/unread-count'),
      markRead: () => call('POST', '/api/notifications/read'),
    },
    household: {
      list: () => call('GET', '/api/household'),
      add: body => call('POST', '/api/household', body),
    },
    emergencies: {
      list: () => call('GET', '/api/emergencies'), // resident: own flat; committee: all. [{ id, type, note, status: 'active'|'resolved', flat, user_name, created_at, resolved_at }]
      raise: (type, note) => call('POST', '/api/emergencies', { type, note }), // 201 {id}; 200 {id, duplicate: true} when the same flat raised the same type, still active, in the last 5 minutes (no second alert)
      resolve: eid => call('POST', `/api/emergencies/${id(eid)}/resolve`),
    },
    contacts: {
      list: () => call('GET', '/api/contacts'), // [{ id, name, role, phone, icon }]
      create: body => call('POST', '/api/contacts', body), // committee: { name, role, phone, icon }
      remove: cid => call('DELETE', `/api/contacts/${id(cid)}`),
    },
    gate: {
      pass: body => call('POST', '/api/gate/passes', body), // resident: { visitor_name, purpose?, valid_from?, valid_until? } -> { id, token, code, qr: 'HSP:<token>' }
      passes: () => call('GET', '/api/gate/passes'), // resident: own flat; committee: all. [{ id, flat, visitor_name, purpose, code, qr, valid_from, valid_until, status: 'active'|'used'|'cancelled'|'expired', created_by_name, used_at }]
      cancel: pid => call('POST', `/api/gate/passes/${id(pid)}/cancel`),
      me: () => call('GET', '/api/gate/me'), // resident's permanent gate token: { token, qr: 'HSP:<token>', nfc: 'HSP:<token>' }
      rotate: () => call('POST', '/api/gate/me/rotate'),
      verify: body => call('POST', '/api/gate/verify', body), // guard/committee: { code } or { token } (token may carry the 'HSP:' prefix) -> { result: 'allowed'|'denied', kind, name, flat, purpose, reason }
      overview: () => call('GET', '/api/gate/overview'), // committee/guard: { today: { allowed, denied, visitors, residents }, active_passes, inside: n, recent: [log rows], by_hour: [{ hour, n }] }
      log: () => call('GET', '/api/gate/log'), // guard/committee: latest 100 [{ id, kind, subject, flat, result, reason, guard_name, created_at }]
      guards: () => call('GET', '/api/admin/guards'),
      addGuard: body => call('POST', '/api/admin/guards', body), // committee: { name, email, password }
      removeGuard: gid => call('DELETE', `/api/admin/guards/${id(gid)}`),
    },
    settings: {
      public: () => call('GET', '/api/settings'), // no sign-in needed: { society_name, society_kind, google_client_id ('' when off), features: { emergency, gate, contacts, notices } }
    },
    vehicles: {
      list: params => call('GET', '/api/vehicles' + qs(params)), // resident: own flat's vehicles; committee: all, optional { q } (plate/flat/owner). [{ id, flat, owner_name, plate, type, make, color, sticker, created_at }]
      add: body => call('POST', '/api/vehicles', body), // { plate, type: 'car'|'bike'|'scooter'|'other', make?, color?, sticker? } (resident flat is implied; committee may pass { flat })
      remove: vid => call('DELETE', `/api/vehicles/${id(vid)}`),
    },
    parking: {
      list: () => call('GET', '/api/parking'), // committee: { summary: { total, assigned, free }, slots: [{ id, code, level, kind: 'car'|'bike'|'visitor', flat, vehicle_id, plate }] }; resident: same shape limited to their flat's slots plus summary
      addSlots: body => call('POST', '/api/parking', body), // committee: { prefix: 'B1-', from: 1, count: 20, kind, level } creates slots B1-01..B1-20
      assign: (sid, body) => call('POST', `/api/parking/${id(sid)}/assign`, body), // committee: { flat, vehicle_id? }
      free: sid => call('POST', `/api/parking/${id(sid)}/free`),
      removeSlot: sid => call('DELETE', `/api/parking/${id(sid)}`),
    },
    lease: { get: () => call('GET', '/api/lease') },
    // Rent over UPI (docs/rent-api.md; Node, web, /m/ and Flutter only). No gateway: the tenant pays in their UPI app and
    // sends the UTR + a receipt screenshot; the owner confirms. Bill status: 'due' | 'submitted' | 'paid'.
    rent: {
      get: () => call('GET', '/api/rent'), // tenant: { role:'tenant', flat, today, terms: { rent_amount, rent_due_day, rent_start, lease_start, lease_end }|null, payee: { payee_name, vpa, has_qr, qr_read, qr_url }|null, current: bill|null, bills: [bill] } · owner: { role:'owner', flat, today, payee, tenants: [{ id, name, terms, has_lease, current, bills }], to_confirm: [bill] } · family and others 403. bill: { id, tenant_id, tenant_name, flat, period 'YYYY-MM', month 'Dec 2026', amount, due_date, status, overdue, utr, paid_on, app_status, app_status_verified: false, submitted_at, confirmed_at, confirmed_by_name, reject_reason, receipt_url, upi_link (tenant, while due), note }
      setPayee: form => call('PUT', '/api/rent/payee', form), // flat owner: FormData { vpa?, payee_name?, qr? (image, 2 MB), remove_qr? } -> { payee, qr_read, from_qr }; 400 bad UPI ID / bank account / QR and typed UPI ID disagree / no UPI ID found
      qrUrl: () => HP.url('/api/rent/payee/qr'), // the owner's uploaded QR image (owner and tenants of the flat)
      setTerms: (tenantId, body) => call('PUT', `/api/rent/terms/${id(tenantId)}`, body), // owner of the tenant's flat or committee: { rent_amount, rent_due_day (1..28), rent_start? 'YYYY-MM' } -> { terms }; 409 no lease yet
      submit: (billId, form) => call('POST', `/api/rent/bills/${id(billId)}/submit`, form), // tenant: FormData { utr (6..35 letters/digits), paid_on 'YYYY-MM-DD', receipt (image, 5 MB), app_status? } -> bill; 409 duplicate UTR or not due
      confirm: billId => call('POST', `/api/rent/bills/${id(billId)}/confirm`), // flat owner: submitted -> paid
      reject: (billId, reason) => call('POST', `/api/rent/bills/${id(billId)}/reject`, { reason }), // flat owner: submitted -> due, tenant told
      receiptUrl: billId => HP.url(`/api/rent/bills/${id(billId)}/receipt`), // tenant, flat owner, head or sysadmin
      overview: () => call('GET', '/api/admin/rent'), // committee, read-only: { month, rows: [{ tenant_id, tenant_name, flat, has_lease, rent_amount, rent_due_day, payee: { payee_name, vpa (masked) }|null, this_month, unpaid, waiting, last_paid, receipts? (head/sysadmin) }], totals }
    },
    // Email verification at onboarding (docs/email-verification-api.md). POST /api/register also returns email_verification: 'sent'|'unavailable'.
    verifyEmail: {
      resend: email => call('POST', '/api/verify-email/resend', { email }), // anyone: always { ok, message } (does not reveal accounts); at most 1 email per 5 min
      adminResend: uid => call('POST', `/api/admin/users/${id(uid)}/verify-email`), // committee: { result: 'sent'|'unavailable' }; 409 already confirmed
      required: () => call('GET', '/api/admin/settings/email-verification'), // committee: { required }
      setRequired: required => call('PUT', '/api/admin/settings/email-verification', { required }), // head or admin
    },
    charts: () => call('GET', '/api/admin/charts'), // committee: { requests_weekly, sla_weekly, open_by_category, dues_monthly, gate_daily, sla_hours } (docs/charts-api.md)
    // Bulk upload (docs/bulk-upload-api.md): the committee imports a CSV; a dry run checks every row first.
    bulk: {
      templates: () => call('GET', '/api/admin/bulk/templates'), // committee: { residents|accounts|vendors|inventory: { label, columns, required, example, help, needs_head } }
      upload: (type, rows, dryRun) => call('POST', `/api/admin/bulk/${encodeURIComponent(type)}`, { rows, dry_run: !!dryRun }), // committee (accounts: head or admin): dry run -> { total, valid, rows: [{ row, ok, error? }] }; import -> { total, imported, failed, rows: [{ row, ok, id?, error?, email?, name?, password? }] } (password only when the portal made one)
      resident: body => call('POST', '/api/admin/residents', body), // committee: { name, email, flat, resident_type, phone?, password? } -> 201 { id, password? }
    },
    // Carpool (docs/carpool-api.md): residents offer rides and ask for seats; phones shared only after acceptance. Times are IST 'YYYY-MM-DDTHH:MM'.
    carpool: {
      list: () => call('GET', '/api/carpool'), // resident or committee: upcoming rides [{ id, from_place, to_place, depart_at, seats, seats_left, cost_per_seat, note, status, past, mine, driver: { id, name, flat, phone|null }, my_request: { id, seats, status }|null, requests?: [{ id, name, flat, seats, status, created_at, phone|null }] }]
      offer: body => call('POST', '/api/carpool', body), // resident: { to_place, from_place? (default 'Sahyadri Heights'), depart_at, seats (1..6), cost_per_seat?, note? } -> 201 { id }; 409 same time twice
      cancel: rid => call('POST', `/api/carpool/${id(rid)}/cancel`), // driver, or the committee (takes it down); riders are notified
      ask: (rid, seats = 1) => call('POST', `/api/carpool/${id(rid)}/request`, { seats }), // resident: -> 201 { id, status: 'pending' }; 409 own ride, full, already asked, declined, left
      decide: (qid, decision) => call('POST', `/api/carpool/requests/${id(qid)}/decide`, { decision }), // driver: 'accept'|'decline'; 409 not enough seats
      withdraw: qid => call('POST', `/api/carpool/requests/${id(qid)}/cancel`), // rider: pending or accepted seat
    },
    // Sponsored cards on the free Basic plan (docs/ads-api.md). Created and paused only by the NerdiQ owner (console).
    ads: {
      get: placement => call('GET', '/api/ads' + qs({ placement })), // resident: 'home'|'notices'|'requests'|'shop' -> { plan, ads, ad: { id, sponsor, headline, body, image_url|null, link: { kind: 'business', id, label }|{ kind: 'url', url, host }|null, placement }|null }; 403 other roles
      click: aid => call('POST', `/api/ads/${id(aid)}/click`), // resident: aggregate count per ad per day (no user id) -> { ok }
      admin: { // committee head or sysadmin
        list: () => call('GET', '/api/admin/ads'), // { plan, ads, list: [ad + { image, uploaded_image, raw_link, starts_on, ends_on, active, state: running|paused|hidden|ended|scheduled, sample, hidden, hidden_at, hidden_reason, totals: { impressions, clicks } }] }
        hide: (aid, reason) => call('POST', `/api/admin/ads/${id(aid)}/hide`, { reason }), // reason required; 409 already hidden
        unhide: aid => call('POST', `/api/admin/ads/${id(aid)}/unhide`),
      },
    },
    // Neighbourhood business directory (docs/business-api.md): residents list, the committee moderates, residents rate 1-5.
    business: {
      list: (p = {}) => call('GET', '/api/business' + qs(p)), // resident or committee, { category?, q?, status? ('all', committee) } -> [{ id, name, category, description, phone|null, hours, website, run_by_resident, status: pending|approved|rejected|removed|withdrawn, reason, mine, listed_by: { name, flat }, rating: { count, average|null }, my_review: { stars, review }|null, reviews: [{ name, flat, stars, review, updated_at }] }]
      categories: () => call('GET', '/api/business/categories'), // ['food','tutoring','tailoring','beauty','repairs','home services','health','other']
      submit: body => call('POST', '/api/business', body), // resident: { name, category, description, phone, hours, website?, run_by_resident? } -> 201 { id, status: 'pending' }
      update: (bid, body) => call('PUT', `/api/business/${id(bid)}`, body), // owner: same body; goes back to 'pending'
      withdraw: bid => call('DELETE', `/api/business/${id(bid)}`), // owner
      decide: (bid, decision, reason) => call('POST', `/api/business/${id(bid)}/decide`, { decision, reason }), // committee: 'approve'|'reject' (reason required)
      remove: (bid, reason) => call('POST', `/api/business/${id(bid)}/remove`, { reason }), // committee: take a live listing down
      review: (bid, stars, review) => call('PUT', `/api/business/${id(bid)}/review`, { stars, review }), // resident, not the owner: one per listing, editable -> { ok, rating }
    },
    // Daycare (docs/daycare-api.md): committee registers providers and decides; parents enrol with first name and age only.
    daycare: {
      providers: () => call('GET', '/api/daycare/providers'), // resident or committee -> [{ id, name, age_min, age_max, capacity, places_left, hours, fee_month, location, phone, notes, active }]
      addProvider: body => call('POST', '/api/daycare/providers', body), // committee: { name, age_min, age_max, capacity, hours, fee_month, location, phone, notes? } -> 201 { id }
      updateProvider: (pid, body) => call('PUT', `/api/daycare/providers/${id(pid)}`, body), // committee; 409 capacity below enrolled
      closeProvider: pid => call('DELETE', `/api/daycare/providers/${id(pid)}`), // committee: open enrolments cancelled, parents told -> { ok, cancelled }
      enrolments: (p = {}) => call('GET', '/api/daycare/enrolments' + qs(p)), // resident (own flat) or committee, { status? } -> [{ id, provider: { id, name, hours, fee_month, phone }, child_name, child_age, start_date, days, status, reason, flat, parent, today: { date, scheduled, in_at, out_at } }]
      enrol: body => call('POST', '/api/daycare/enrolments', body), // resident: { provider_id, child_name (first name), child_age, start_date, days: ['mon'..'fri'] } -> 201 { id, status: 'pending' }
      decide: (eid, decision, reason) => call('POST', `/api/daycare/enrolments/${id(eid)}/decide`, { decision, reason }), // committee: 'approve'|'decline'; 409 full
      cancel: eid => call('POST', `/api/daycare/enrolments/${id(eid)}/cancel`), // a resident of the flat
      today: () => call('GET', '/api/daycare/today'), // committee -> { date, weekday, children: [enrolment] }
      checkin: eid => call('POST', `/api/daycare/enrolments/${id(eid)}/checkin`), // committee: drop-off now
      checkout: eid => call('POST', `/api/daycare/enrolments/${id(eid)}/checkout`), // committee: pick-up now; the parent is told
    },
    // Chat (docs/chat-api.md): everyone's thread with the committee desk, and resident-to-resident messages. Names and flats only, never phones or emails.
    chat: {
      list: () => call('GET', '/api/chat'), // any role: { conversations: [{ id, kind: 'desk'|'direct', title, sub, other: { id, name, flat? }|null, unread, blocked: 'me'|'them'|null, last: { body, mine, at }|null, last_at }], unread, desk_id|null, committee }
      residents: () => call('GET', '/api/chat/residents'), // resident: [{ id, name, flat, conversation_id|null }] approved residents, not yourself
      open: cid => call('GET', `/api/chat/${id(cid)}`), // participant (committee for desk threads): { conversation, messages: [{ id, mine, from, committee, body, at }] }; clears your unread
      desk: body => call('POST', '/api/chat/desk', { body }), // anyone but the committee: -> 201 { id, conversation_id }; 400 empty or over 2000 characters
      direct: (userId, body) => call('POST', '/api/chat/direct', { user_id: userId, body }), // resident: -> 201 { id, conversation_id }; 404 not an approved resident; 409 blocked
      send: (cid, body) => call('POST', `/api/chat/${id(cid)}/messages`, { body }), // participant: -> 201 { id, conversation_id }; 409 blocked either way
      block: cid => call('POST', `/api/chat/${id(cid)}/block`), // resident in a direct conversation: -> { ok, blocked: true }; 409 already blocked
      unblock: cid => call('POST', `/api/chat/${id(cid)}/unblock`), // -> { ok, blocked: false }
    },
    // Community card wallet (docs/card-wallet-api.md): prepaid ledger per PERSON (since 2026-12-05; each resident's own card and
    // wallet), frozen cards, one lookup for every counter. Amounts are rupees. The per-flat routes /wallets/:flat answer 410.
    wallet: {
      mine: () => call('GET', '/api/wallet'), // resident with a flat: { user_id, name, flat, balance, tx: [{ id, amount (+in, -out), kind: 'topup'|'shop'|'laundry'|'refund'|'adjust', method: 'cash'|'upi'|null, note, created_at }] (last 50, newest first), household?: [{ user_id, name, resident_type, balance }] (flat owner only) }
      all: () => call('GET', '/api/admin/wallets'), // committee: [{ user_id, name, flat, resident_type, cards: [serial], balance, last_at }] one row per approved resident, sorted by flat then name
      person: uid => call('GET', `/api/admin/wallets/user/${id(uid)}`), // committee: { user_id, name, flat, resident_type, balance, tx }
      topup: body => call('POST', '/api/admin/wallet/topup', body), // committee: { user_id? | serial?, amount (1..50000), method: 'cash'|'upi', reference? } -> 201 { user_id, name, flat, balance, tx_id }; 400 flat alone ('Choose the person whose wallet to top up'); 404 unknown card
      adjust: body => call('POST', '/api/admin/wallet/adjust', body), // head or sysadmin: { user_id, amount (±, not 0), note } -> 201 { user_id, name, flat, balance }; 409 if it would go below 0
      // Wallet desk (2026-12-05, Node only): deposits are cash or UPI handed over in person, recorded by the committee or by a
      // non-resident account the head or sysadmin assigned (users.wallet_desk; GET /api/me has wallet_desk: true). No adjust.
      deskPeople: () => call('GET', '/api/admin/wallet-desk'), // committee: [{ id, name, email, role, position, department, wallet_desk }] approved non-resident accounts, on duty first
      deskAssign: (uid, on) => call('PUT', `/api/admin/users/${id(uid)}/wallet-desk`, { on: !!on }), // head or sysadmin: -> { id, name, …, wallet_desk }; 400 for a resident; audited wallet_desk_assigned/_removed
      deskAll: () => call('GET', '/api/wallet-desk/wallets'), // committee or wallet desk: same as all()
      deskPerson: uid => call('GET', `/api/wallet-desk/wallets/user/${id(uid)}`), // committee or wallet desk: same as person()
      deskTopup: body => call('POST', '/api/wallet-desk/topup', body), // committee or wallet desk: same body and rules as topup(); audit names the desk person
      deskLookup: serial => call('POST', '/api/wallet-desk/lookup', { serial }), // committee or wallet desk: { user_id, name, flat, wallet: { balance } } (the holder's own); 400 not a resident card, 404 unknown, 403 frozen
    },
    card: {
      me: () => call('GET', '/api/me/card'), // { cards: [{ id, serial, frozen, created_at }], frozen, wallet: { balance }|null, money, activity: [{ at, kind (… 'wallet'), icon, text, amount }] }
      freeze: frozen => call('POST', '/api/me/card/freeze', { frozen: !!frozen }), // any signed-in user with an active card -> { frozen }
      // Phone as a card (docs/nfc-api.md; Node + web + Flutter, not Java): any approved person with an active, unfrozen card ->
      // 201 { token: 'P'+32 base32, expires_at, ttl_seconds: 60 }; 409 no card, 403 frozen, 429 more than 10 a minute.
      // Every route below that takes { serial } also takes { pass: token } (or the token in `serial`, or in place of :serial for
      // parcels()). First tap within 60 s binds it to that reader account; the same reader may finish within 5 minutes; an action
      // (gate tap, counter sale, parcel collect, check-in, top-up) spends it. 404 not recognised, 409 already used, 410 expired.
      phonePass: () => call('POST', '/api/me/phone-pass'),
      lookup: serial => call('POST', '/api/card/lookup', { serial }), // guard, committee, shop, laundry: { id, name, role, flat, department, frozen, wallet: { balance }|null, credit: { used, limit }|null, parcels_waiting: n|null }; 404 unknown, 403 frozen or not approved
      shopCard: serial => call('POST', '/api/shop/card', { serial }), // shop: { name, flat, credit_used, credit_limit, wallet_balance }
      shopCounter: body => call('POST', '/api/shop/counter', body), // shop: { serial, items: [{ id, qty }], payment: 'cash'|'upi'|'wallet' } -> 201 { id, total, payment, name, flat }; 409 short wallet; 400 'Choose cash, UPI or wallet' (credit was removed 2026-12-05)
      laundryCounter: body => call('POST', '/api/laundry/counter', body), // laundry: { serial, lines: [{ item: rateId, qty }], payment } -> 201 { id, total, payment, name, flat } (order is picked_up today)
      parcels: serial => call('GET', `/api/parcels/card/${id(serial)}`), // guard, staff, committee: waiting parcels of the card's flat [{ id, flat, carrier, note, status, created_at, logged_by_name }]
      collectParcel: (pid, serial) => call('POST', `/api/parcels/${id(pid)}/collect`, { serial }), // guard, committee: 409 'This card is not from flat X'
      checkin: (eid, serial) => call('POST', `/api/events/${id(eid)}/checkin`, { serial }), // committee, guard: 201 { name, flat, rsvp, already: false } or 200 { …, already: true }
      checkins: eid => call('GET', `/api/events/${id(eid)}/checkins`), // committee, guard: [{ user_id, name, role, flat, at, by_name, rsvp }]
    },
    vendors: {
      list: () => call('GET', '/api/vendors'),
      create: body => call('POST', '/api/vendors', body),
      update: (vid, body) => call('PUT', `/api/vendors/${id(vid)}`, body),
      remove: vid => call('DELETE', `/api/vendors/${id(vid)}`),
    },
    admin: {
      users: status => call('GET', '/api/admin/users' + qs({ status })),
      user: uid => call('GET', `/api/admin/users/${id(uid)}`),
      decide: (uid, decision) => call('POST', `/api/admin/users/${id(uid)}/${decision === 'approve' ? 'approve' : 'reject'}`),
      leases: () => call('GET', '/api/admin/leases'),
      setLease: (uid, body) => call('PUT', `/api/admin/users/${id(uid)}/lease`, body),
      stats: () => call('GET', '/api/admin/stats'),
      audit: () => call('GET', '/api/admin/audit'),
      exportUrl: HP.base + '/api/admin/export.csv',
      workers: () => call('GET', '/api/admin/workers'), // [{ id, name, role: 'security'|'housekeeping'|'maintenance'|'gardener'|'other', phone, shift, status: 'active'|'inactive', notes }]
      addWorker: body => call('POST', '/api/admin/workers', body),
      updateWorker: (wid, body) => call('PUT', `/api/admin/workers/${id(wid)}`, body),
      removeWorker: wid => call('DELETE', `/api/admin/workers/${id(wid)}`),
      overview: () => call('GET', '/api/admin/overview'), // one call for the dashboard: { residents:{approved,pending,suspended,owners,tenants,family,flats}, requests:{open,unassigned,in_progress,closed_30d}, emergencies:{active,resolved_30d}, gate:{admitted_today,denied_today,active_passes,guards}, estate:{vehicles,parking_total,parking_assigned,workers_active,workers_inactive,vendors}, leases:{ending_60d,tenants_without_lease}, notices:{last_30d} }
      ai: () => call('GET', '/api/admin/ai'), // { mode: 'rules'|'llm', sla_hours, whatsapp_live, webhook_path, webhook_secret, telegram_live, telegram_webhook_path, telegram_webhook_secret, counts: { whatsapp_requests, telegram_requests, messages_in, messages_out, triaged, messages_review, messages_ignored }, review: [{ id, phone, body, created_at, resident, flat }], messages: [{ id, direction: 'in'|'out', channel: 'whatsapp'|'telegram', phone, body, status, request_id, created_at, resident, flat }] }
      simulateWhatsApp: (phone, text, group) => call('POST', '/api/admin/whatsapp/simulate', group ? { phone, text, group: true } : { phone, text }), // { created: requestId|null, replies: [string], decision: 'create'|'review'|'ignore'|'none' }
      simulateTelegram: (fromId, text, group) => call('POST', '/api/admin/telegram/simulate', group ? { from_id: fromId, text, group: true } : { from_id: fromId, text }), // { created: requestId|null, replies: [string], decision: 'create'|'review'|'ignore'|'none' }
      setTelegramWebhook: baseUrl => call('POST', '/api/admin/telegram/set-webhook', baseUrl ? { base_url: baseUrl } : {}), // { ok: bool, url, result } — needs TELEGRAM_BOT_TOKEN
      createRequestFromMessage: id => call('POST', `/api/admin/whatsapp/messages/${encodeURIComponent(id)}/create-request`), // { created: requestId }
      dismissMessage: id => call('POST', `/api/admin/whatsapp/messages/${encodeURIComponent(id)}/dismiss`), // { ok: true }
      draftNotice: text => call('POST', '/api/admin/ai/draft-notice', { text }), // { title, body, source: 'rules'|'llm' }
      digest: () => call('GET', '/api/admin/digest'), // { text, source, stats }
      settings: () => call('GET', '/api/admin/settings'), // same shape as settings.public plus any extra admin-only keys
      setSettings: body => call('PUT', '/api/admin/settings', body), // { society_name?, society_kind?, google_client_id?, features?: { emergency?, gate?, contacts?, notices? } }
      access: () => call('GET', '/api/admin/access'), // { roles: ['owner','tenant','family'], permissions: [{ key, label }], matrix: { owner: { 'gate.pass': true, ... }, ... } }
      setAccess: matrix => call('PUT', '/api/admin/access', { matrix }),
      allUsers: params => call('GET', '/api/admin/users' + qs(params)), // { status?, q? }
      patchUser: (uid, body) => call('PATCH', `/api/admin/users/${id(uid)}`, body), // { resident_type?, flat?, name?, phone?, status?: 'approved'|'suspended' }
      resetPassword: (uid, password) => call('POST', `/api/admin/users/${id(uid)}/reset-password`, { password }),
      removeUser: uid => call('DELETE', `/api/admin/users/${id(uid)}`),
    },
  };
})();
