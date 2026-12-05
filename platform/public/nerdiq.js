// NerdiQ console (owner only). Talks to /api/nerdiq; every value shown is escaped with esc(). No inline scripts (CSP).
(() => {
  const $ = s => document.querySelector(s);
  const app = $('#app'), who = $('#who');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = n => `<i class="ph-duotone ph-${esc(n)}" aria-hidden="true"></i>`;
  let toastT;
  const toast = (m, err) => { const t = $('#toast'); t.textContent = m; t.className = 'nq-toast show' + (err ? ' err' : ''); clearTimeout(toastT); toastT = setTimeout(() => { t.className = 'nq-toast'; }, err ? 4200 : 3000); };
  async function api(method, url, body) {
    const r = await fetch('/api/nerdiq' + url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.error || 'Request failed'); e.status = r.status; e.data = data; throw e; }
    return data;
  }
  const S = { me: null, meta: null, tenants: [], created: null };
  const when = s => (s ? new Date(String(s).replace(' ', 'T') + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
  const statusTag = s => `<span class="tag tag-${esc(s)}">${esc(s)}</span>`;
  const bar = p => `<div class="nq-bar w${Math.max(0, Math.min(6, Math.round(p.done / p.total * 6)))}" role="img" aria-label="${p.done} of ${p.total} steps"><span></span></div>`;
  const n = v => (v == null ? '-' : esc(v));
  // Basic is free and funded by sponsored cards; Standard and Premium are ad-free (docs/ads-api.md).
  const PLAN_LABEL = { basic: 'Basic (free, sponsored cards)', standard: 'Standard (₹40 per flat, no ads)', premium: 'Premium (₹75 per flat, no ads)' };
  const PLACES = ['home', 'notices', 'requests', 'shop'];
  const AD = { edit: null }; // ad id being edited, 'new', or null

  function login(needsTotp) {
    who.innerHTML = '';
    app.innerHTML = `<section class="nq-card nq-login"><h1>Platform owner sign-in</h1>
      <form id="lf" class="nq-form" autocomplete="on">
        <div class="field"><label for="le">Email</label><input class="input" id="le" name="email" type="email" required autocomplete="username"></div>
        <div class="field"><label for="lp">Password</label><input class="input" id="lp" name="password" type="password" required autocomplete="current-password"></div>
        <div class="field${needsTotp ? '' : ' nq-hidden'}" id="lcw"><label for="lc">Authenticator code</label><input class="input" id="lc" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></div>
        <button class="btn btn-primary" type="submit">${ic('sign-in')} Sign in</button>
      </form><p class="nq-muted">Private console. Every sign-in is recorded.</p></section>`;
    $('#lf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      try {
        await api('POST', '/login', { email: f.email.value, password: f.password.value, code: f.code.value });
        await start();
      } catch (err) {
        if (err.data && err.data.needs_totp) { $('#lcw').classList.remove('nq-hidden'); $('#lc').focus(); }
        toast(err.message, true);
      }
    });
  }

  function header() {
    who.innerHTML = `<span>${esc(S.me.email)}</span><a class="btn btn-ghost" href="#/">${ic('list')} Customers</a><a class="btn btn-ghost" href="#/audit">${ic('clipboard-text')} Audit</a><button class="btn btn-ghost" data-act="logout">${ic('sign-out')} Sign out</button>`;
  }

  async function list() {
    S.tenants = await api('GET', '/tenants');
    const live = S.tenants.filter(t => t.status === 'live').length, onb = S.tenants.filter(t => t.status === 'onboarding').length;
    const residents = S.tenants.reduce((a, t) => a + ((t.counts && t.counts.residents) || 0), 0);
    app.innerHTML = `<section class="nq-kpis">
        <div class="nq-kpi"><span class="nq-muted">Customers</span><b>${S.tenants.length}</b></div>
        <div class="nq-kpi"><span class="nq-muted">Live</span><b>${live}</b></div>
        <div class="nq-kpi"><span class="nq-muted">Onboarding</span><b>${onb}</b></div>
        <div class="nq-kpi"><span class="nq-muted">Approved residents</span><b>${residents}</b></div></section>
      <section class="nq-card"><div class="nq-spread"><h1>Customers</h1><a class="btn btn-primary" href="#/new">${ic('plus')} New customer</a></div>
      <div class="nq-table-wrap"><table class="table"><thead><tr><th>Society</th><th>Status</th><th>Plan</th><th>Pipeline</th><th>Residents</th><th>Flats</th><th>Open requests</th><th>Last activity</th></tr></thead><tbody>
      ${S.tenants.map(t => `<tr><td><a href="#/t/${esc(t.slug)}"><b>${esc(t.name)}</b></a><div class="nq-muted">${esc(t.slug)}${t.founder ? ' · customer #1' : ''}</div></td>
        <td>${statusTag(t.status)}</td><td>${esc(t.plan)}</td><td>${bar(t.progress)}<span class="nq-muted">${t.progress.done}/${t.progress.total}</span></td>
        <td>${n(t.counts.residents)}</td><td>${n(t.counts.flats)}</td><td>${n(t.counts.open_requests)}</td><td class="nq-muted">${esc(when(t.counts.last_activity))}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  }

  function newForm() {
    const plans = (S.meta && S.meta.plans) || ['standard'];
    app.innerHTML = `<section class="nq-card"><h1>New customer</h1>
      <form id="nf" class="nq-form">
        <div class="nq-grid">
          <div class="field"><label for="nn">Society name</label><input class="input" id="nn" name="name" required maxlength="120"></div>
          <div class="field"><label for="ns">Slug (web address)</label><input class="input" id="ns" name="slug" required pattern="[a-z0-9][a-z0-9-]{1,38}[a-z0-9]" maxlength="40" placeholder="green-park"></div>
          <div class="field"><label for="np">Plan</label><select class="input" id="np" name="plan">${plans.map(p => `<option value="${esc(p)}"${p === 'basic' ? ' selected' : ''}>${esc(PLAN_LABEL[p] || p)}</option>`).join('')}</select></div>
          <div class="field"><label for="nfl">Flats (estimate)</label><input class="input" id="nfl" name="flats_estimate" type="number" min="1" max="100000"></div>
          <div class="field"><label for="nc">Contact role</label><input class="input" id="nc" name="contact_role" maxlength="60" placeholder="Secretary"></div>
          <div class="field"><label for="nae">Committee admin email</label><input class="input" id="nae" name="admin_email" type="email" maxlength="200" placeholder="admin@&lt;slug&gt;.example"></div>
        </div>
        <p class="nq-muted">Creates the society's own database, sets its name, and creates one committee sysadmin with a temporary password shown once. Use synthetic contact details only.</p>
        <div class="nq-row"><button class="btn btn-primary" type="submit">${ic('rocket-launch')} Create customer</button><a class="btn btn-secondary" href="#/">Cancel</a></div>
      </form></section>`;
    $('#nn').addEventListener('input', e => { const s = $('#ns'); if (!s.dataset.touched) s.value = e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); });
    $('#ns').addEventListener('input', e => { e.target.dataset.touched = '1'; });
    $('#nf').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target, body = Object.fromEntries(new FormData(f));
      if (!body.flats_estimate) delete body.flats_estimate; else body.flats_estimate = Number(body.flats_estimate);
      if (!body.admin_email) delete body.admin_email;
      try {
        const r = await api('POST', '/tenants', body);
        S.created = { slug: r.tenant.slug, admin: r.admin };
        location.hash = '#/t/' + r.tenant.slug;
      } catch (err) { toast(err.message, true); }
    });
  }

  async function detail(slug) {
    if (app.dataset.slug !== slug) AD.edit = null; // another customer: close any open ad form
    const t = await api('GET', '/tenants/' + encodeURIComponent(slug));
    const labels = Object.fromEntries(((S.meta && S.meta.steps) || []).map(s => [s.step, s.label]));
    const created = S.created && S.created.slug === t.slug ? S.created.admin : null;
    S.created = null; // shown once: leaving the page forgets it
    const portal = location.origin + t.portal_path;
    app.innerHTML = `${created ? `<section class="nq-card nq-warn"><h2>${ic('key')} Committee admin temporary password (shown once)</h2>
        <p>Email: <b>${esc(created.email)}</b></p><div class="nq-secret">${esc(created.temp_password)}</div>
        <p class="nq-muted">Copy it now and hand it over securely. It is not stored and cannot be shown again. The admin is asked (by an in-app notification) to change it at first sign-in; the portal does not force the change yet.</p></section>` : ''}
      <section class="nq-card"><div class="nq-spread"><h1>${esc(t.name)} ${statusTag(t.status)}</h1>
        <div class="nq-row"><a class="btn btn-secondary" href="${esc(t.portal_path)}" target="_blank" rel="noopener noreferrer">${ic('arrow-square-out')} Open portal</a>
        ${t.status === 'suspended' ? `<button class="btn btn-primary" data-act="resume">${ic('play')} Resume</button>` : `<button class="btn btn-secondary" data-act="suspend">${ic('pause')} Suspend</button>`}</div></div>
        <div class="nq-grid"><div><span class="nq-muted">Slug</span><div>${esc(t.slug)}</div></div><div><span class="nq-muted">Plan</span><div>${esc(t.plan)}</div></div>
          <div><span class="nq-muted">Flats estimate</span><div>${n(t.flats_estimate)}</div></div><div><span class="nq-muted">Contact role</span><div>${n(t.contact_role)}</div></div>
          <div><span class="nq-muted">Created</span><div>${esc(when(t.created_at))}</div></div><div><span class="nq-muted">Live since</span><div>${esc(when(t.live_at))}</div></div>
          <div><span class="nq-muted">Portal</span><div>${esc(portal)}</div></div></div></section>
      <section class="nq-kpis"><div class="nq-kpi"><span class="nq-muted">Approved residents</span><b>${n(t.counts.residents)}</b></div>
        <div class="nq-kpi"><span class="nq-muted">Flats</span><b>${n(t.counts.flats)}</b></div><div class="nq-kpi"><span class="nq-muted">Open requests</span><b>${n(t.counts.open_requests)}</b></div>
        <div class="nq-kpi"><span class="nq-muted">Last activity</span><div>${esc(when(t.counts.last_activity))}</div></div></section>
      <section class="nq-card"><h2>Onboarding pipeline ${bar(t.progress)}</h2><ul class="nq-steps">
        ${t.steps.map(s => `<li class="${s.done_at ? 'done' : ''}"><span>${ic(s.done_at ? 'check-circle' : 'circle')} <b>${esc(labels[s.step] || s.step)}</b>
          <span class="nq-muted">${s.done_at ? esc(when(s.done_at)) : 'not done'}${s.note ? ' · ' + esc(s.note) : ''}</span></span>
          <button class="btn ${s.done_at ? 'btn-ghost' : 'btn-secondary'}" data-act="step" data-step="${esc(s.step)}" data-done="${s.done_at ? '0' : '1'}">${s.done_at ? 'Untick' : 'Mark done'}</button></li>`).join('')}
      </ul></section>
      <section class="nq-card"><h2>${ic('tag')} Plan</h2>
        <form id="planf" class="nq-row"><label class="nq-muted" for="pl">Plan for this society</label><select class="input nq-auto" id="pl" name="plan">${((S.meta && S.meta.plans) || ['basic', 'standard', 'premium']).map(p => `<option value="${esc(p)}"${p === t.plan ? ' selected' : ''}>${esc(PLAN_LABEL[p] || p)}</option>`).join('')}</select>
        <button class="btn btn-secondary" type="submit">Change plan</button></form>
        <p class="nq-muted">Basic is free for the society and shows at most one small "Sponsored" card to residents on Home, Notices, Requests and Tuck shop. Standard and Premium never show ads. The change applies at once and is recorded in the platform audit.</p></section>
      ${await adsSection(t)}`;
    app.dataset.slug = t.slug;
  }

  // ---------- sponsored cards (Basic societies): create, edit, pause, image upload, sample ads, daily counts
  async function adsSection(t) {
    const d = await api('GET', `/tenants/${encodeURIComponent(t.slug)}/ads`);
    const slug = encodeURIComponent(t.slug);
    const img = a => (a.uploaded_image ? `/api/nerdiq/tenants/${slug}/ads/${a.id}/image` : a.image_url);
    const form = a => `<form class="nq-form nq-adform" data-id="${a ? a.id : 'new'}"><div class="nq-grid">
        <div class="field"><label for="as">Sponsor (business name)</label><input class="input" id="as" name="sponsor" required maxlength="80" value="${esc(a ? a.sponsor : '')}"></div>
        <div class="field"><label for="ah">Headline (60)</label><input class="input" id="ah" name="headline" required maxlength="60" value="${esc(a ? a.headline : '')}"></div>
        <div class="field"><label for="ab">Text (140)</label><input class="input" id="ab" name="body" required maxlength="140" value="${esc(a ? a.body : '')}"></div>
        <div class="field"><label for="ap">Placement</label><select class="input" id="ap" name="placement">${PLACES.map(p => `<option${a && a.placement === p ? ' selected' : ''}>${p}</option>`).join('')}</select></div>
        <div class="field"><label for="ai">Library image (optional)</label><input class="input" id="ai" name="image" maxlength="120" placeholder="/img/shop/tea.jpg" value="${esc(a ? a.image || '' : '')}"${a && a.uploaded_image ? ' disabled' : ''}></div>
        <div class="field"><label for="al">Link (optional)</label><input class="input" id="al" name="link" maxlength="300" placeholder="business:12 or https://..." value="${esc(a ? a.raw_link || '' : '')}"></div>
        <div class="field"><label for="a1">Starts on</label><input class="input" id="a1" name="starts_on" type="date" value="${esc(a ? a.starts_on || '' : '')}"></div>
        <div class="field"><label for="a2">Ends on</label><input class="input" id="a2" name="ends_on" type="date" value="${esc(a ? a.ends_on || '' : '')}"></div>
      </div><p class="nq-muted">Use synthetic or real business details only with the sponsor's agreement. Never put residents' names, flats or phones in an ad.</p>
      <div class="nq-row"><button class="btn btn-primary" type="submit">${ic('floppy-disk')} Save</button><button class="btn btn-ghost" type="button" data-act="adcancel">Cancel</button></div></form>`;
    const row = a => `<li class="nq-ad"><span class="nq-ad-h">${img(a) ? `<img class="nq-ad-img" src="${esc(img(a))}" alt="">` : `<span class="nq-ad-img"></span>`}
        <span><b>${esc(a.headline)}</b><span class="nq-muted"> ${esc(a.sponsor)} · ${esc(a.placement)} · ${statusTag(a.state)}${a.sample ? ' · sample' : ''}</span><br>
        <span class="nq-muted">${esc(a.body)}</span><br><span class="nq-muted">${Number(a.totals.impressions)} views · ${Number(a.totals.clicks)} clicks${a.hidden ? ' · hidden by the committee: ' + esc(a.hidden_reason || '') : ''}</span></span></span>
        <span class="nq-row"><button class="btn btn-ghost" data-act="adedit" data-id="${a.id}">${ic('pencil-simple')} Edit</button>
        <button class="btn btn-ghost" data-act="adactive" data-id="${a.id}" data-on="${a.active ? '0' : '1'}">${ic(a.active ? 'pause' : 'play')} ${a.active ? 'Pause' : 'Resume'}</button>
        <form class="nq-upload" data-id="${a.id}"><label class="btn btn-ghost">${ic('image')} Upload image<input class="nq-hidden" type="file" name="image" accept="image/jpeg,image/png,image/webp"></label></form></span>
        ${AD.edit === a.id ? form(a) : ''}</li>`;
    const report = d.report.length ? `<details><summary>Daily counts, last 30 days</summary><div class="nq-table-wrap"><table class="table"><thead><tr><th>Day</th><th>Ad</th><th>Views</th><th>Clicks</th></tr></thead><tbody>
      ${d.report.map(r => `<tr><td>${esc(r.day)}</td><td>${esc(r.sponsor)}: ${esc(r.headline)}</td><td>${Number(r.impressions)}</td><td>${Number(r.clicks)}</td></tr>`).join('')}</tbody></table></div></details>` : '';
    return `<section class="nq-card"><div class="nq-spread"><h2>${ic('megaphone-simple')} Sponsored cards</h2>
        ${d.ads ? `<div class="nq-row"><button class="btn btn-secondary" data-act="adsamples">${ic('sparkle')} Add sample ads</button><button class="btn btn-primary" data-act="adnew">${ic('plus')} New ad</button></div>` : ''}</div>
      <p class="nq-muted">${d.ads ? 'First-party cards from local businesses, shown to residents only. Counts are totals per ad per day: no names, no flats, no devices.' : 'This society is on ' + esc(d.plan) + ': no ads are shown. Existing ads stay paused in effect until the society moves to Basic.'}</p>
      ${AD.edit === 'new' ? form(null) : ''}
      ${d.list.length ? `<ul class="nq-ads">${d.list.map(row).join('')}</ul>` : '<p class="nq-muted">No ads yet.</p>'}${report}</section>`;
  }
  const adBody = f => {
    const b = Object.fromEntries(new FormData(f));
    if (f.querySelector('[name=image]').disabled) delete b.image; // keeps the uploaded image
    return b;
  };
  document.addEventListener('submit', async e => {
    const f = e.target, slug = app.dataset.slug;
    if (!slug || !f.matches('.nq-adform, #planf')) return;
    e.preventDefault();
    try {
      if (f.id === 'planf') { await api('POST', `/tenants/${encodeURIComponent(slug)}/plan`, { plan: f.plan.value }); toast('Plan changed'); }
      else if (f.dataset.id === 'new') { await api('POST', `/tenants/${encodeURIComponent(slug)}/ads`, adBody(f)); toast('Ad created'); AD.edit = null; }
      else { await api('PUT', `/tenants/${encodeURIComponent(slug)}/ads/${encodeURIComponent(f.dataset.id)}`, adBody(f)); toast('Ad saved'); AD.edit = null; }
      detail(slug);
    } catch (err) { if (err.status === 401) return login(); toast(err.message, true); }
  });
  // Image upload: multipart to the console API (2 MB, JPEG/PNG/WebP checked by the server's magic-byte test).
  document.addEventListener('change', async e => {
    const i = e.target, f = i.closest && i.closest('.nq-upload'), slug = app.dataset.slug;
    if (!f || !i.files || !i.files[0]) return;
    const fd = new FormData(); fd.append('image', i.files[0]);
    try {
      const r = await fetch(`/api/nerdiq/tenants/${encodeURIComponent(slug)}/ads/${encodeURIComponent(f.dataset.id)}/image`, { method: 'POST', body: fd, credentials: 'same-origin' });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data.error || 'Upload failed'), { status: r.status });
      toast('Image uploaded'); detail(slug);
    } catch (err) { if (err.status === 401) return login(); toast(err.message, true); }
  });

  async function audit() {
    const rows = await api('GET', '/audit');
    app.innerHTML = `<section class="nq-card"><h1>Platform audit</h1><div class="nq-table-wrap"><table class="table"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Customer</th><th>Detail</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td class="nq-muted">${esc(when(r.at))}</td><td>${esc(r.who)}</td><td>${esc(r.what)}</td><td>${r.slug ? `<a href="#/t/${esc(r.slug)}">${esc(r.tenant)}</a>` : '-'}</td><td>${esc(r.detail || '')}</td></tr>`).join('')}
      </tbody></table></div></section>`;
  }

  async function route() {
    const h = location.hash.replace(/^#/, '') || '/';
    try {
      if (h === '/new') newForm();
      else if (h === '/audit') await audit();
      else if (h.startsWith('/t/')) await detail(decodeURIComponent(h.slice(3)));
      else await list();
    } catch (e) { if (e.status === 401) return login(); toast(e.message, true); }
  }

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, slug = app.dataset.slug;
    try {
      if (act === 'logout') { await api('POST', '/logout'); S.me = null; return login(); }
      if (act === 'step') { await api('POST', `/tenants/${encodeURIComponent(slug)}/steps/${encodeURIComponent(b.dataset.step)}`, { done: b.dataset.done === '1' }); toast('Pipeline updated'); return detail(slug); }
      if (act === 'suspend') { if (!confirm('Suspend this society? Its residents and committee will see a "paused" page until you resume it.')) return; await api('POST', `/tenants/${encodeURIComponent(slug)}/suspend`); toast('Suspended'); return detail(slug); }
      if (act === 'resume') { await api('POST', `/tenants/${encodeURIComponent(slug)}/resume`); toast('Resumed'); return detail(slug); }
      if (act === 'adnew') { AD.edit = 'new'; return detail(slug); }
      if (act === 'adedit') { AD.edit = Number(b.dataset.id); return detail(slug); }
      if (act === 'adcancel') { AD.edit = null; return detail(slug); }
      if (act === 'adactive') { await api('POST', `/tenants/${encodeURIComponent(slug)}/ads/${encodeURIComponent(b.dataset.id)}/active`, { active: b.dataset.on === '1' }); toast(b.dataset.on === '1' ? 'Ad running' : 'Ad paused'); return detail(slug); }
      if (act === 'adsamples') { await api('POST', `/tenants/${encodeURIComponent(slug)}/ads/samples`); toast('3 sample ads added'); return detail(slug); }
    } catch (err) { if (err.status === 401) return login(); toast(err.message, true); }
  });
  window.addEventListener('hashchange', () => { if (S.me) route(); });

  async function start() {
    try { S.me = await api('GET', '/me'); } catch { return login(); }
    S.meta = await api('GET', '/meta').catch(() => null);
    header();
    route();
  }
  start();
})();
