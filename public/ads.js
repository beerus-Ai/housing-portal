// Sponsored cards on the free Basic plan (docs/ads-api.md). Loaded by the web app (after every page script) and the
// mobile app. Residents only, only when /api/me says ads: true, at most one card per page, at the end of the page.
// The card for a page is fetched once per visit to that page (round-robin happens on the server) and reused when the
// live poll redraws the page, so it never flickers or rotates under the reader. No third-party request: images are
// served by the portal itself, and an outside link opens in a new tab with rel="noopener noreferrer".
window.HPAds = (() => {
  const { esc, ic } = HP;
  const NOTE = 'Your society is on the free plan, supported by local sponsors. No personal data is shared with sponsors.';
  const cache = {}; // placement -> ad | null (for the current visit to that page)
  let lastKey = null;
  const on = me => !!me && me.role === 'resident' && !!me.ads;

  const linkHtml = (ad, web) => {
    const l = ad.link;
    if (!l) return '';
    if (l.kind === 'url') return `<a class="ad-go" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow sponsored" data-ad-click="${ad.id}">${esc(l.host)} ${ic('arrow-square-out')}</a>`;
    if (l.kind === 'business') return web ? `<button type="button" class="ad-go" data-ad-click="${ad.id}" data-ad-go="business">See ${esc(l.label)} in Businesses ${ic('arrow-right')}</button>`
      : `<span class="ad-go ad-go-text">${ic('briefcase')} Listed in the society's Businesses directory</span>`;
    return '';
  };
  // isNew: fades in on a new visit only; a poll redraw puts the same card back without any animation.
  const card = (ad, web, isNew) => `<aside class="ad-card${isNew ? ' ad-new' : ''}" aria-label="Sponsored" data-ad="${ad.id}">
    ${ad.image_url ? `<img class="ad-img" src="${esc(ad.image_url)}" alt="" width="56" height="56">` : `<span class="ad-ic">${ic('storefront')}</span>`}
    <span class="ad-txt"><span class="ad-k">Sponsored · ${esc(ad.sponsor)}</span><b>${esc(ad.headline)}</b><span class="ad-b">${esc(ad.body)}</span>${linkHtml(ad, web)}</span></aside>`;

  // Puts the card for `placement` at the end of `box`. fresh: a new visit to the page (fetch the next card);
  // otherwise the cached card goes back in synchronously (same task as the redraw, so nothing flickers).
  async function place(box, placement, me, fresh, web) {
    if (!box || !placement || !on(me)) return;
    const isNew = fresh || !(placement in cache);
    if (isNew) {
      try { cache[placement] = (await API.ads.get(placement)).ad || null; } catch { cache[placement] = null; }
    }
    const ad = cache[placement];
    if (!ad || !box.isConnected || box.querySelector('.ad-card')) return;
    box.insertAdjacentHTML('beforeend', card(ad, web, isNew));
  }
  const note = (box, me) => {
    if (!box || !on(me) || box.querySelector('.ad-note')) return;
    box.insertAdjacentHTML('beforeend', `<p class="ad-note">${ic('hand-heart')} ${esc(NOTE)}</p>`);
  };

  // Clicks are counted per ad per day, nothing else (no user id). The link itself does the navigation.
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-ad-click]');
    if (!el) return;
    API.ads.click(el.dataset.adClick).catch(() => {});
    if (el.dataset.adGo === 'business' && window.HPWeb) { e.preventDefault(); HPWeb.go('business'); }
  });

  // ---------- web app: wrap every page so we know when the reader moves to another page
  const W = window.HPWeb;
  if (W && W.PAGES) {
    const PLACE = { home: 'home', notices: 'notices', requests: 'requests', shop: 'shop' };
    let depth = 0; // PAGES.users calls PAGES.settings: only the outer call counts
    for (const k of Object.keys(W.PAGES)) {
      const orig = W.PAGES[k];
      if (typeof orig !== 'function') continue;
      W.PAGES[k] = async function (...a) {
        depth++;
        let r;
        try { r = await orig.apply(this, a); } finally { depth--; }
        if (depth) return r;
        const key = W.S.page, fresh = key !== lastKey; lastKey = key;
        const box = document.querySelector('#page');
        if (PLACE[key]) await place(box, PLACE[key], W.S.me, fresh, true);
        if (key === 'profile' || key === 'help') note(box, W.S.me);
        return r;
      };
    }
  }

  // ---------- mobile app: m.js calls this after drawing a screen
  const M_PLACE = { home: 'home', requests: 'requests', notices: 'notices', 'notices-sub': 'notices' };
  function mobile(S) {
    const key = (S.sub || S.tab) + (S.selId ? ':' + S.selId : ''), fresh = key !== lastKey; lastKey = key;
    const box = document.querySelector('#screen'), name = S.sub || S.tab;
    if (M_PLACE[name] && !S.selId) return place(box, M_PLACE[name], S.me, fresh, false);
    if (name === 'profile' || name === 'help') note(box, S.me);
  }

  // ---------- committee head or sysadmin (web): see the society's sponsored cards and hide one with a reason
  if (W && W.PAGES) {
    const A = { hideFor: null, err: '' };
    W.PAGES.sponsored = async () => {
      const d = await API.ads.admin.list();
      const st = { running: ['tag-accent', 'Running'], paused: ['tag-neutral', 'Paused by NerdiQ'], hidden: ['tag-accent-2', 'Hidden by the committee'], ended: ['tag-neutral', 'Ended'], scheduled: ['tag-outline', 'Scheduled'] };
      const row = a => `<div class="card col ad-admin" data-id="${a.id}">
        <div class="row ad-admin-h">${a.image_url ? `<img class="ad-img" src="${esc(a.image_url)}" alt="">` : `<span class="ad-ic">${ic('storefront')}</span>`}
          <span class="col grow"><b>${esc(a.headline)}</b><span class="muted sm">${esc(a.sponsor)} · ${esc(a.placement)} page${a.starts_on || a.ends_on ? ' · ' + esc(a.starts_on || '…') + ' to ' + esc(a.ends_on || '…') : ''}</span></span>
          <span class="tag ${(st[a.state] || st.running)[0]}">${esc((st[a.state] || st.running)[1])}</span></div>
        <p class="sm">${esc(a.body)}</p>
        <span class="muted xs">${Number(a.totals.impressions)} views · ${Number(a.totals.clicks)} clicks (counted per day for the whole society, never per person)</span>
        ${a.hidden ? `<p class="sm">Hidden: ${esc(a.hidden_reason || '')}</p><button class="btn btn-secondary" data-ad-unhide="${a.id}">${ic('eye')} Show again</button>`
          : A.hideFor === a.id ? `<form class="col ad-hide-form" data-id="${a.id}"><div class="field"><label for="adr${a.id}">Why hide it? (kept in the audit)</label><input class="input" id="adr${a.id}" name="reason" required maxlength="300"></div>
            ${A.err ? `<p class="err">${esc(A.err)}</p>` : ''}<div class="row"><button class="btn btn-primary" type="submit">${ic('eye-slash')} Hide this ad</button><button class="btn btn-ghost" type="button" data-ad-hidecancel>Cancel</button></div></form>`
          : `<button class="btn btn-secondary" data-ad-hideask="${a.id}">${ic('eye-slash')} Hide from our society</button>`}</div>`;
      W.page(`<div class="calm col"><h1>Sponsored cards</h1>
        <p class="muted">${d.ads ? 'Your society is on the free Basic plan. NerdiQ shows at most one small "Sponsored" card from a local business on residents\' Home, Notices, Requests and Tuck shop pages. Sponsors never see who looked or clicked.' : 'Your society is on the ' + esc(d.plan) + ' plan: no sponsored cards are shown.'} You can hide any card you do not want residents to see.</p>
        ${d.list.length ? d.list.map(row).join('') : '<p class="muted">No sponsored cards yet.</p>'}</div>`);
    };
    const redraw = () => (W.S.page === 'sponsored' ? W.PAGES.sponsored() : null);
    document.addEventListener('click', async e => {
      const ask = e.target.closest('[data-ad-hideask]'), cancel = e.target.closest('[data-ad-hidecancel]'), un = e.target.closest('[data-ad-unhide]');
      if (ask) { A.hideFor = Number(ask.dataset.adHideask); A.err = ''; redraw(); }
      else if (cancel) { A.hideFor = null; A.err = ''; redraw(); }
      else if (un) { try { await API.ads.admin.unhide(un.dataset.adUnhide); HP.toast('Shown again'); } catch (x) { HP.toast(x.message, 'error'); } redraw(); }
    });
    document.addEventListener('submit', async e => {
      const f = e.target.closest('.ad-hide-form'); if (!f) return;
      e.preventDefault();
      try { await API.ads.admin.hide(f.dataset.id, new FormData(f).get('reason')); A.hideFor = null; A.err = ''; HP.toast('Hidden from your society'); } catch (x) { A.err = x.message; }
      redraw();
    });
    const prev = W.noRedraw;
    W.noRedraw = () => (prev && prev()) || (W.S.page === 'sponsored' && A.hideFor != null);
  }

  return { place, note, mobile, NOTE };
})();
