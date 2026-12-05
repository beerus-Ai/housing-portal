// Rent over UPI (docs/rent-api.md), for both apps: the web app (/, page "rent" and the committee's "rents") and the
// mobile app (/m/, screen "rent"). No payment gateway: the tenant pays in their own UPI app from a upi://pay link (or
// our QR, scanned with another phone) and comes straight back to "Add your receipt" on the same screen. When the
// page becomes visible again after the UPI app, the receipt step opens by itself. Nothing here is a verified payment:
// the owner confirms after checking their bank. No inline handlers (CSP 'self'): data-rent-* attributes + listeners.
(() => {
  const { esc, ic, toast, rupees, dateLong, stamp } = HP;
  const API = window.API;
  const R = { put: null, redraw: null, me: null, data: null, step: null, billId: null, launched: false, err: '',
    payeeOpen: false, qrNote: '', rejectFor: null, termsFor: null, sure: null };
  const $ = (s, r = document) => r.querySelector(s);
  const android = /Android/i.test(navigator.userAgent || '');
  const phone = android || /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const isRentRole = me => !!me && me.role === 'resident' && !!me.flat && ['owner', 'tenant'].includes(me.resident_type);
  const istToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const tag = b => {
    if (!b) return '';
    const m = b.status === 'paid' ? ['tag-outline', 'Paid'] : b.status === 'submitted' ? ['tag-accent', 'Waiting for the owner'] : b.overdue ? ['tag-accent-2', 'Overdue'] : ['tag-neutral', 'Due'];
    return `<span class="tag ${m[0]}">${esc(m[1])}</span>`;
  };
  const kv = (k, v) => (v ? `<div class="rt-kv"><span class="muted">${esc(k)}</span><b>${esc(v)}</b></div>` : '');
  const errLine = () => `<p class="err" id="rterr" role="alert">${esc(R.err)}</p>`;
  const setErr = m => { R.err = m || ''; const e = $('#rterr'); if (e) e.textContent = R.err; };
  const receiptPic = (url, what) => (url ? HP.carousel([url], { label: what, alt: what, cls: 'rt-receipt' }) : '');
  const busy = () => !!(R.step === 'receipt' || R.payeeOpen || R.rejectFor || R.termsFor);

  // ---------------------------------------------------------------- tenant
  function payCard(d) {
    const b = d.current, p = d.payee;
    if (!d.terms || !d.terms.rent_amount) return '<p class="callout">Your rent is not set up yet. The flat owner or the committee adds the amount and the due day to your lease.</p>';
    if (!b) return '<p class="callout">No rent is due yet.</p>';
    if (b.status === 'paid') return `<div class="rt-card rt-done">${ic('check-circle')}<div><b>All paid</b><span class="muted">${esc(b.month)} was confirmed by ${esc(b.confirmed_by_name || 'the owner')}. Next rent is due on day ${esc(d.terms.rent_due_day)}.</span></div></div>`;
    if (b.status === 'submitted') return `<div class="rt-card"><div class="rt-top"><div><span class="muted sm">${esc(b.month)}</span><div class="rt-amt">${esc(rupees(b.amount))}</div></div>${tag(b)}</div>
      <p class="sm" style="margin:0">You sent this on ${esc(stamp(b.submitted_at))}. The owner checks their bank and confirms it; you will get a notification.</p>
      ${kv('UTR / reference', b.utr)}${kv('Paid on', dateLong(b.paid_on))}${receiptPic(b.receipt_url, 'Your receipt for ' + b.month)}</div>`;
    const receipt = R.step === 'receipt' && R.billId === b.id;
    const head = `<div class="rt-top"><div><span class="muted sm">Rent for ${esc(b.month)} · flat ${esc(b.flat)}</span><div class="rt-amt">${esc(rupees(b.amount))}</div>
      <span class="muted sm">Due ${esc(dateLong(b.due_date))}${p ? ` · to ${esc(p.payee_name)}` : ''}</span></div>${tag(b)}</div>
      ${b.reject_reason ? `<p class="callout sm" style="margin:0">${ic('warning-circle')} The owner could not confirm your last attempt: ${esc(b.reject_reason)}. Please check and send it again.</p>` : ''}`;
    if (!p) return `<div class="rt-card">${head}<p class="callout" style="margin:0">The flat owner has not added a UPI ID yet. You will be notified when they do.</p></div>`;
    if (receipt) return `<div class="rt-card">${head}${receiptForm(b)}</div>`;
    return `<div class="rt-card">${head}
      <div class="rt-pay">
        <div class="rt-qr">${HP.qrSvg(b.upi_link, 200)}<span class="muted xs">${phone ? 'Or scan with another phone' : 'Scan with any UPI app on your phone'}</span></div>
        <div class="col rt-pay-r">
          ${phone ? `<a class="btn btn-primary btn-lg" href="${esc(b.upi_link)}" data-rent-act="launch" data-id="${b.id}">${ic('device-mobile')}Pay ${esc(rupees(b.amount))} with a UPI app</a>
            <span class="muted xs">${android ? 'Google Pay, PhonePe, Paytm or BHIM opens with the amount filled in. Come back here when it is done.' : 'If no UPI app opens, scan the QR from another phone.'}</span>` : ''}
          ${kv('Pay to', p.payee_name)}${kv('UPI ID', p.vpa)}${kv('Note', b.note)}
          <button type="button" class="btn ${phone ? 'btn-secondary' : 'btn-primary'}" data-rent-act="receipt" data-id="${b.id}">${ic('receipt')}I have paid: add the receipt</button>
        </div></div></div>`;
  }
  const receiptForm = b => `<form class="col rt-form" id="rentreceipt" data-rent-form="receipt" data-id="${b.id}" novalidate>
      <h3 style="margin:0">Add your receipt</h3>
      <p class="muted sm" style="margin:0">Copy the UTR or UPI reference from the success screen of your UPI app (usually 12 digits), and add a screenshot. The owner checks it against their bank.</p>
      <div class="field"><label for="rtutr">UTR / UPI reference</label><input class="input" id="rtutr" name="utr" required minlength="6" maxlength="40" autocomplete="off" inputmode="text" autocapitalize="characters" placeholder="e.g. 612345678901" value="${esc(R.utr || '')}"></div>
      <div class="field"><label for="rtdate">Paid on</label><input class="input" id="rtdate" name="paid_on" type="date" required max="${istToday()}" value="${esc(R.paidOn || istToday())}"></div>
      ${HP.photoPicker('rent-receipt', { label: 'Add the screenshot' })}
      ${errLine()}
      <div class="row"><button class="btn btn-primary">${ic('paper-plane-tilt')}Send to the owner</button><button type="button" class="btn btn-ghost" data-rent-act="back">Back to paying</button></div></form>`;
  const historyRow = b => `<div class="rt-row"><div class="col" style="gap:2px"><b>${esc(b.month)} · ${esc(rupees(b.amount))}</b>
      <span class="muted xs">${b.status === 'paid' ? `UTR ${esc(b.utr)} · paid ${esc(dateLong(b.paid_on))} · confirmed by ${esc(b.confirmed_by_name || 'the owner')} on ${esc(stamp(b.confirmed_at))}`
        : b.status === 'submitted' ? `UTR ${esc(b.utr)} · sent ${esc(stamp(b.submitted_at))}` : `Due ${esc(dateLong(b.due_date))}`}</span></div>${tag(b)}
      ${b.status === 'paid' && b.receipt_url ? `<details class="rt-det"><summary>Receipt</summary>${receiptPic(b.receipt_url, 'Receipt for ' + b.month)}</details>` : ''}</div>`;
  const tenantView = d => `<div class="col rt">${payCard(d)}
      ${d.bills.length ? `<section class="col" style="gap:8px"><h3 style="margin:0">History</h3>${d.bills.map(historyRow).join('')}</section>` : ''}
      <p class="muted xs" style="margin:0">${ic('info')} The portal never sees your bank. Money moves in your UPI app; the owner confirms when it reaches them.</p></div>`;

  // ---------------------------------------------------------------- owner
  function payeeCard(d) {
    const p = d.payee;
    if (p && !R.payeeOpen) return `<div class="rt-card"><div class="rt-top"><div><span class="muted sm">Tenants pay rent to</span><div class="rt-name">${esc(p.payee_name)}</div><span class="sm">${esc(p.vpa)}</span>
      ${p.has_qr ? `<span class="muted xs">${p.qr_read ? 'Read from your QR image' : 'QR image saved (UPI ID typed)'}</span>` : ''}</div>
      ${p.qr_url ? `<img class="rt-ownqr" src="${esc(HP.url(p.qr_url))}" alt="Your UPI QR image">` : ''}</div>
      <button type="button" class="btn btn-secondary" data-rent-act="payee">${ic('pencil-simple')}Change</button></div>`;
    return `<form class="rt-card col rt-form" id="rentpayee" data-rent-form="payee" novalidate>
      <h3 style="margin:0">Where your tenant pays rent</h3>
      <p class="muted sm" style="margin:0">Add your UPI QR (a screenshot from Google Pay, PhonePe or Paytm works) and we read the UPI ID from it, or type it. Never enter bank account or IFSC numbers.</p>
      <label class="pp-add">${ic('qr-code')}<span class="pp-txt"><b>Your UPI QR image (optional)</b><span class="sm muted" id="rtqrnote">${esc(R.qrNote || 'JPG, PNG or WebP · 2 MB')}</span></span>
        <input type="file" class="pp-input" id="rtqr" accept="image/jpeg,image/png,image/webp" aria-label="Your UPI QR image"></label>
      <div class="two"><div class="field"><label for="rtvpa">UPI ID</label><input class="input" id="rtvpa" name="vpa" maxlength="50" autocomplete="off" autocapitalize="none" placeholder="name@okaxis" value="${esc(p ? p.vpa : '')}"></div>
      <div class="field"><label for="rtpn">Name tenants see</label><input class="input" id="rtpn" name="payee_name" maxlength="100" value="${esc(p ? p.payee_name : R.me.name)}"></div></div>
      ${p && p.has_qr ? '<label class="consent sm"><input type="checkbox" name="remove_qr" value="1">Remove the saved QR image</label>' : ''}
      ${errLine()}
      <div class="row"><button class="btn btn-primary">${ic('floppy-disk')}Save</button>${p ? '<button type="button" class="btn btn-ghost" data-rent-act="payeeclose">Cancel</button>' : ''}</div></form>`;
  }
  const confirmCard = b => `<div class="rt-card"><div class="rt-top"><div><span class="muted sm">${esc(b.tenant_name)} · ${esc(b.month)}</span><div class="rt-amt">${esc(rupees(b.amount))}</div></div>${tag(b)}</div>
      ${kv('UTR / reference', b.utr)}${kv('Paid on', dateLong(b.paid_on))}${b.app_status ? kv('UPI app said', `${b.app_status} (not verified)`) : ''}
      ${receiptPic(b.receipt_url, `Receipt from ${b.tenant_name} for ${b.month}`)}
      <p class="muted xs" style="margin:0">Check that ${esc(rupees(b.amount))} with this UTR reached your bank or UPI app before you confirm.</p>
      ${R.rejectFor === b.id ? `<form class="col" id="rentreject" data-rent-form="reject" data-id="${b.id}"><div class="field"><label for="rtwhy">Why can you not confirm it?</label><input class="input" id="rtwhy" name="reason" required minlength="3" maxlength="200" placeholder="No credit with this UTR yet"></div>${errLine()}
        <div class="row"><button class="btn btn-primary">Send back to the tenant</button><button type="button" class="btn btn-ghost" data-rent-act="rejectclose">Cancel</button></div></form>`
      : `<div class="row"><button type="button" class="btn btn-primary" data-rent-act="confirm" data-id="${b.id}">${ic('check-circle')}${R.sure === 'c' + b.id ? 'Tap again to confirm' : 'It reached me: confirm'}</button><button type="button" class="btn btn-secondary" data-rent-act="reject" data-id="${b.id}">Not received</button></div>`}</div>`;
  const termsForm = (tn, back) => `<form class="col rt-form" id="rentterms" data-rent-form="terms" data-id="${tn.id}"><div class="two">
      <div class="field"><label for="rtamt">Monthly rent (₹)</label><input class="input" id="rtamt" name="rent_amount" type="number" min="1" step="1" required value="${esc(tn.terms && tn.terms.rent_amount || '')}"></div>
      <div class="field"><label for="rtday">Due on day</label><input class="input" id="rtday" name="rent_due_day" type="number" min="1" max="28" required value="${esc(tn.terms && tn.terms.rent_due_day || 5)}"></div></div>
      <div class="field"><label for="rtstart">First month</label><input class="input" id="rtstart" name="rent_start" type="month" value="${esc(tn.terms && tn.terms.rent_start || istToday().slice(0, 7))}"></div>
      ${errLine()}<div class="row"><button class="btn btn-primary">${ic('floppy-disk')}Save rent</button><button type="button" class="btn btn-ghost" data-rent-act="${back}">Cancel</button></div></form>`;
  const tenantCard = tn => `<div class="rt-card"><div class="rt-top"><div><span class="muted sm">Tenant</span><div class="rt-name">${esc(tn.name)}</div>
      <span class="sm">${tn.terms && tn.terms.rent_amount ? `${esc(rupees(tn.terms.rent_amount))} a month, due on day ${esc(tn.terms.rent_due_day)}` : tn.has_lease ? 'Rent not set yet' : 'No lease on file yet (the committee records it)'}</span></div>${tag(tn.current)}</div>
      ${R.termsFor === tn.id ? termsForm(tn, 'termsclose') : tn.has_lease ? `<button type="button" class="btn btn-secondary" data-rent-act="terms" data-id="${tn.id}">${ic('pencil-simple')}${tn.terms && tn.terms.rent_amount ? 'Change rent' : 'Set rent'}</button>` : ''}
      ${tn.bills.length ? `<div class="col" style="gap:6px">${tn.bills.slice(0, 6).map(historyRow).join('')}</div>` : ''}</div>`;
  const ownerView = d => `<div class="col rt">
      ${d.to_confirm.length ? `<section class="col" style="gap:10px"><h3 style="margin:0">To confirm</h3>${d.to_confirm.map(confirmCard).join('')}</section>` : ''}
      ${payeeCard(d)}
      ${d.tenants.length ? `<section class="col" style="gap:10px"><h3 style="margin:0">Tenants</h3>${d.tenants.map(tenantCard).join('')}</section>` : '<p class="callout">No approved tenant in your flat yet. Add one under Household.</p>'}</div>`;

  // ---------------------------------------------------------------- committee (web): read-only overview
  async function overviewHtml() {
    const o = await API.rent.overview();
    const rows = o.rows.map(r => `<tr><td>${esc(r.flat)}</td><td>${esc(r.tenant_name)}</td><td>${r.rent_amount ? esc(rupees(r.rent_amount)) : '<span class="muted">Not set</span>'}</td><td>${esc(r.rent_due_day || '')}</td>
      <td>${r.payee ? `${esc(r.payee.payee_name)}<br><span class="muted xs">${esc(r.payee.vpa)}</span>` : '<span class="muted">No UPI ID</span>'}</td><td>${r.this_month ? tag(r.this_month) : '<span class="muted">-</span>'}</td>
      <td>${esc(r.waiting)}</td><td>${esc(r.unpaid)}</td><td>${esc(r.last_paid || '')}</td>
      ${r.receipts ? `<td>${r.receipts.map(x => `<a href="${esc(HP.url(x.url))}" target="_blank" rel="noopener">${esc(x.period)}</a>`).join(' ') || '<span class="muted">-</span>'}</td>` : ''}
      <td>${r.has_lease ? `<button type="button" class="btn btn-sm btn-ghost" data-rent-act="terms" data-id="${r.tenant_id}">${r.rent_amount ? 'Change' : 'Set'} rent</button>` : '<span class="muted xs">No lease</span>'}</td></tr>
      ${R.termsFor === r.tenant_id ? `<tr><td colspan="11">${termsForm({ id: r.tenant_id, terms: { rent_amount: r.rent_amount, rent_due_day: r.rent_due_day } }, 'termsclose')}</td></tr>` : ''}`).join('');
    const gov = o.rows.some(r => r.receipts);
    return `<div class="col rt"><div class="col"><h2>Rent overview · ${esc(o.month)}</h2><p class="muted" style="margin:0">Read only. Tenants pay owners directly by UPI; owners confirm. ${o.totals.overdue} overdue · ${o.totals.waiting} waiting for an owner · ${o.totals.without_payee} without a UPI ID.</p></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Flat</th><th>Tenant</th><th>Rent</th><th>Due day</th><th>Payee</th><th>This month</th><th>Waiting</th><th>Unpaid</th><th>Last paid</th>${gov ? '<th>Receipts</th>' : ''}<th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="11" class="muted">No approved tenants yet.</td></tr>'}</tbody></table></div></div>`;
  }

  // ---------------------------------------------------------------- draw
  // put(html) writes the screen; redraw() asks the host app to draw it again (it calls screen() again).
  async function screen(me, put, redraw, opts = {}) {
    R.me = me; R.put = put; R.redraw = redraw;
    if (opts.overview) { put(await overviewHtml()); return; }
    if (!isRentRole(me)) { put('<p class="callout">Rent is for flat owners and tenants.</p>'); return; }
    const d = await API.rent.get();
    R.data = d;
    put(`${opts.title === false ? '' : `<div class="col"><h2>Rent</h2><p class="muted" style="margin:0">Flat ${esc(d.flat)} · paid by UPI, confirmed by the owner</p></div>`}${d.role === 'tenant' ? tenantView(d) : ownerView(d)}`);
    if (R.step === 'receipt') { const u = $('#rtutr'); if (u && !u.value) u.focus(); }
  }
  // "For you" rows for the calm home (web dash.js): rent due or overdue for the tenant, payments to confirm for the owner.
  async function forYou(me) {
    if (!isRentRole(me)) return [];
    const d = await API.rent.get();
    const out = [];
    if (d.role === 'tenant') {
      const b = d.current;
      if (b && b.status === 'due' && d.payee) out.push({ icon: 'currency-inr', text: `${b.overdue ? 'Rent overdue' : 'Rent due'}: ${rupees(b.amount)} for ${b.month}`, sub: b.reject_reason ? 'The owner sent it back. Please check and send again.' : `Due ${dateLong(b.due_date)} · pay with UPI here`, page: 'rent', tone: b.overdue || b.reject_reason ? 'warn' : '', cta: 'Pay' });
    } else {
      if (d.to_confirm.length) out.push({ icon: 'currency-inr', text: `Confirm ${d.to_confirm.length} rent payment${d.to_confirm.length > 1 ? 's' : ''}`, sub: d.to_confirm.slice(0, 2).map(b => `${b.tenant_name}, ${b.month}`).join(' · '), page: 'rent', tone: 'warn', cta: 'Check' });
      if (!d.payee && d.tenants.length) out.push({ icon: 'qr-code', text: 'Add your UPI ID so your tenant can pay rent', sub: 'Upload your UPI QR or type the UPI ID', page: 'rent', cta: 'Set up' });
    }
    return out;
  }

  // ---------------------------------------------------------------- QR image read in the browser (any format the browser shows)
  let jsqrLoading = null;
  const loadJsQR = () => (window.jsQR ? Promise.resolve(window.jsQR) : jsqrLoading || (jsqrLoading = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = HP.url('/vendor/jsqr/jsQR.js'); s.onload = () => ok(window.jsQR); s.onerror = () => { jsqrLoading = null; no(new Error('QR reader did not load')); }; document.head.appendChild(s);
  })));
  const readQrFile = file => new Promise(resolve => {
    const rd = new FileReader();
    rd.onerror = () => resolve(null);
    rd.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(null);
      img.onload = async () => {
        try {
          const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
          const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
          const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(img, 0, 0, w, h);
          const jsQR = await loadJsQR(), r = jsQR(cx.getImageData(0, 0, w, h).data, w, h);
          resolve(r && r.data ? r.data : null);
        } catch { resolve(null); }
      };
      img.src = String(rd.result || '');
    };
    rd.readAsDataURL(file);
  });
  const parseUpi = text => {
    const m = /^upi:\/\/pay\?(.*)$/i.exec(String(text || '').trim()); if (!m) return null;
    const o = {}; for (const part of m[1].split('&')) { const i = part.indexOf('='); if (i < 1) continue; const k = part.slice(0, i).toLowerCase(); if (k in o) continue; try { o[k] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' ')); } catch { o[k] = part.slice(i + 1); } }
    return o.pa ? o : null;
  };
  let qrFile = null;
  document.addEventListener('change', async e => {
    if (!e.target || e.target.id !== 'rtqr') return;
    const f = e.target.files && e.target.files[0]; qrFile = null;
    const note = m => { R.qrNote = m; const n = $('#rtqrnote'); if (n) n.textContent = m; };
    if (!f) return note('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) return note('Only JPG, PNG or WebP');
    if (f.size > 2 * 1048576) return note('That image is larger than 2 MB');
    qrFile = f; note('Reading the QR…');
    const u = parseUpi(await readQrFile(f));
    if (u) {
      const v = $('#rtvpa'), n = $('#rtpn');
      if (v) v.value = String(u.pa).toLowerCase();
      if (n && u.pn) n.value = u.pn;
      note(`Read from your QR: ${String(u.pa).toLowerCase()}. Check it and save.`);
    } else note('No UPI QR found in this image. Type your UPI ID below; the image is still saved.');
  });

  // ---------------------------------------------------------------- actions
  const again = () => (R.redraw ? R.redraw() : undefined);
  const ACT = {
    launch: el => { R.launched = true; R.billId = Number(el.dataset.id); return false; }, // let the link open the UPI app
    receipt: el => { R.step = 'receipt'; R.billId = Number(el.dataset.id); R.err = ''; again(); },
    back: () => { R.step = null; R.err = ''; again(); },
    payee: () => { R.payeeOpen = true; R.qrNote = ''; qrFile = null; R.err = ''; again(); },
    payeeclose: () => { R.payeeOpen = false; R.err = ''; again(); },
    terms: el => { R.termsFor = Number(el.dataset.id); R.err = ''; again(); },
    termsclose: () => { R.termsFor = null; R.err = ''; again(); },
    reject: el => { R.rejectFor = Number(el.dataset.id); R.err = ''; again(); },
    rejectclose: () => { R.rejectFor = null; R.err = ''; again(); },
    confirm: async el => {
      const key = 'c' + el.dataset.id;
      if (R.sure !== key) { R.sure = key; again(); setTimeout(() => { if (R.sure === key) { R.sure = null; again(); } }, 4000); return; }
      R.sure = null;
      await API.rent.confirm(el.dataset.id); toast('Confirmed. The tenant is told.'); again();
    },
  };
  document.addEventListener('click', async e => {
    const el = e.target.closest && e.target.closest('[data-rent-act]');
    if (!el || !ACT[el.dataset.rentAct]) return;
    if (el.dataset.rentAct === 'launch') { ACT.launch(el); return; } // the browser follows the upi:// link
    e.preventDefault();
    try { await ACT[el.dataset.rentAct](el); } catch (x) { toast(x.message, 'error'); }
  });
  // Back from the UPI app: open "Add your receipt" by itself.
  const back = () => {
    if (document.visibilityState !== 'visible' || !R.launched) return;
    R.launched = false; R.step = 'receipt'; R.err = '';
    again();
  };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('pageshow', back);

  document.addEventListener('submit', async e => {
    const f = e.target; if (!f || !f.dataset || !f.dataset.rentForm) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f)), kind = f.dataset.rentForm, btn = f.querySelector('button.btn-primary');
    setErr(''); if (btn) btn.disabled = true;
    try {
      if (kind === 'receipt') {
        R.utr = d.utr; R.paidOn = d.paid_on;
        const pic = HP.photoPicks('rent-receipt')[0];
        if (!String(d.utr || '').trim()) throw new Error('Type the UTR / UPI reference');
        if (!pic) throw new Error('Add a screenshot of the payment');
        const fd = new FormData(); fd.append('utr', d.utr.trim()); fd.append('paid_on', d.paid_on); fd.append('receipt', pic, pic.name || 'receipt.jpg');
        await API.rent.submit(f.dataset.id, fd);
        HP.clearPhotos('rent-receipt'); R.step = null; R.utr = R.paidOn = ''; toast('Sent. The owner will confirm it.');
      } else if (kind === 'payee') {
        const fd = new FormData(); fd.append('vpa', (d.vpa || '').trim()); fd.append('payee_name', (d.payee_name || '').trim());
        if (d.remove_qr) fd.append('remove_qr', '1');
        if (qrFile) fd.append('qr', qrFile, qrFile.name || 'upi-qr.png');
        const r = await API.rent.setPayee(fd);
        qrFile = null; R.payeeOpen = false; R.qrNote = '';
        toast(r.from_qr ? 'Saved. We read your UPI ID from the QR.' : 'Saved. Your tenant can pay now.');
      } else if (kind === 'reject') {
        await API.rent.reject(f.dataset.id, (d.reason || '').trim()); R.rejectFor = null; toast('Sent back to the tenant');
      } else if (kind === 'terms') {
        const body = { rent_amount: Number(d.rent_amount), rent_due_day: Number(d.rent_due_day) }; if (d.rent_start) body.rent_start = d.rent_start;
        await API.rent.setTerms(f.dataset.id, body); R.termsFor = null; toast('Rent saved. The tenant is told.');
      }
      R.err = ''; again();
    } catch (x) { setErr(x.message); if (btn) btn.disabled = false; }
  });

  window.HPRent = { screen, forYou, busy, isRentRole };

  // ---------------------------------------------------------------- web app wiring (index.html): pages "rent" and "rents"
  const W = window.HPWeb;
  if (W) {
    W.PAGES.rent = () => screen(W.S.me, W.page, () => W.go('rent'));
    W.PAGES.rents = () => screen(W.S.me, W.page, () => W.go('rents'), { overview: true });
    const prev = W.noRedraw;
    W.noRedraw = () => (prev && prev()) || (['rent', 'rents'].includes(W.S.page) && busy());
  }
})();
