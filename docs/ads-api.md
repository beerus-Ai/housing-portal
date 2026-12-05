# Sponsored cards (ads) on the free Basic plan

Contract for 2026-12-05, implemented in `ads.js` (society app), `platform/console.js` and `platform/tenants.js`
(NerdiQ owner), `public/ads.js` + `public/css/ads.css` (web app and mobile PWA) and `platform/public/nerdiq.js`
(console). **Node, web and the `/m/` PWA only.** The Java backend (`backend/`), the React app (`frontend/`) and the
Flutter app have none of this: they show no ads and do not know the plan.

## Plans

| Plan | Price per flat | Ads |
|---|---|---|
| `basic` | ₹0 (free) | Yes: sponsored cards from local businesses, residents only |
| `standard` | ₹40 | Never |
| `premium` | ₹75 | Never |

- The plan lives in the platform DB (`tenants.plan`) and is set by the NerdiQ owner in the console (audited as
  `tenant_plan` in `platform_audit`).
- Sahyadri Heights (customer #1) is **premium**: no ads. A society created in the console defaults to **basic**.
- Older rows are migrated at boot: `founding` becomes `premium`, `trial` becomes `standard` (audited as `system`).
- The society app reads its plan live through a getter (`createApp({ plan })`, `app.locals.setPlan(getter)`), so an
  owner's change shows on the next request. A plain `createApp()` with no platform (tests, Java parity) is `premium`.
- Read-only for the society: `GET /api/settings` (public) and `GET /api/me` both carry `plan` and `ads` (`true` only
  on `basic`).

## The ad

`{ id, sponsor (business name, ≤80), headline (≤60), body (≤140), image, link, placement, starts_on, ends_on, active }`

- `placement`: `home` | `notices` | `requests` | `shop`.
- `image` (optional): a self-hosted library path (`/img/<folder>/<file>.jpg|jpeg|png|webp` that exists in `public/`), or
  an uploaded JPEG, PNG or WebP of at most 2 MB, checked by its magic bytes, stored in the society's upload folder
  (`ad-<uuid>.<ext>`) and served only through `GET /api/ads/:id/image`. Remote image URLs are refused.
- `link` (optional): `business:<id>` (an **approved** listing in that society's business directory; if the listing is
  later taken down the card stays without the link) or an `https://` address (no `http:`, no `javascript:`, no
  `user:password@`). On the web an internal link opens Businesses; an outside link is shown as its host name and
  opens in a new tab with `rel="noopener noreferrer nofollow sponsored"` (no referrer, no opener).
- `starts_on`, `ends_on` (optional, `YYYY-MM-DD`, IST): the card runs between them, both days included.
- States shown to the owner and the committee: `running`, `paused` (by the owner), `hidden` (by the committee),
  `scheduled`, `ended`.
- Ads live in the **society's own DB** (tables `ads` and `ad_stats`, created by `ads.js`).

## Who can do what

| Who | Can |
|---|---|
| NerdiQ owner (console) | Set the plan; create, edit, pause/resume ads, upload an image (Basic societies only for create and samples); add 3 sample ads; see daily counts |
| Committee head or sysadmin (governance) | See the society's ads with totals (web: Administration > Sponsored cards, shown on Basic); hide any ad with a reason; show it again |
| Committee member | Nothing (403) |
| Resident (owner, tenant, family) | See at most one card per page on Basic; their clicks are counted in the daily total |
| Guard, staff, IT, shop, laundry | Nothing: never shown, 403 on every ad route |

Nobody inside a society can create or edit an ad: those routes exist only in the console. Editing in the console
does not undo a committee hide. A business listing owner asking for an ad slot (owner approves) is **future work**:
today the owner creates the ad after agreeing it with the sponsor.

## Society routes

| Route | Who | Request | Response |
|---|---|---|---|
| `GET /api/ads?placement=` | resident | `placement` required | `{ plan, ads, ad }`. `ad` is `{ id, sponsor, headline, body, image_url, link: { kind: 'business', id, label } \| { kind: 'url', url, host } \| null, placement }` or `null`. Not Basic: `{ plan, ads: false, ad: null }`. One running ad, round-robin over the running ads for that placement (per request, not per person). Each answer with an ad adds 1 to that ad's impressions for today. 400 bad placement. |
| `POST /api/ads/:id/click` | resident | | `{ ok }`; adds 1 to today's clicks. 404 if not Basic or the ad is not running. |
| `GET /api/ads/:id/image` | resident (Basic, ad running), committee | | The uploaded image (`Cache-Control: private`). 404 when there is none. |
| `GET /api/admin/ads` | head or sysadmin | | `{ plan, ads, list: [ad + { image, uploaded_image, raw_link, starts_on, ends_on, active, state, sample, hidden, hidden_at, hidden_reason, created_at, updated_at, totals: { impressions, clicks } }] }` |
| `POST /api/admin/ads/:id/hide` | head or sysadmin | `{ reason }` (required, ≤300) | `{ ok }`. 409 already hidden. Audited (`ad`, `hidden`, actor = the committee user). |
| `POST /api/admin/ads/:id/unhide` | head or sysadmin | | `{ ok }`. 409 not hidden. Audited (`unhidden`). |

## Console routes (owner session, `docs/saas-platform.md`)

| Route | Body | Response |
|---|---|---|
| `POST /api/nerdiq/tenants/:slug/plan` | `{ plan: basic\|standard\|premium }` | `tenant`; 400 unknown plan; 409 same plan |
| `GET /api/nerdiq/tenants/:slug/ads` | | `{ plan, ads, list: [ad as above], report: [{ ad_id, sponsor, headline, day, impressions, clicks }] (last 30 days) }` |
| `POST /api/nerdiq/tenants/:slug/ads` | `{ sponsor, headline, body, placement, image?, link?, starts_on?, ends_on?, active? }` | 201 ad; 400 invalid; 409 society not on Basic |
| `PUT /api/nerdiq/tenants/:slug/ads/:id` | same; `image` omitted keeps the current one, `''` removes it | ad; 404 |
| `POST /api/nerdiq/tenants/:slug/ads/:id/active` | `{ active: true\|false }` | ad; 409 already in that state |
| `POST /api/nerdiq/tenants/:slug/ads/:id/image` | multipart, field `image` (≤2 MB) | ad; 400 not a JPEG/PNG/WebP by its bytes, or too big. Replaces (and deletes) a previous upload |
| `GET /api/nerdiq/tenants/:slug/ads/:id/image` | | the uploaded image (console preview) |
| `POST /api/nerdiq/tenants/:slug/ads/samples` | | 201 `[ad × 3]`: fictional sponsors (Green Basket Organics, Chai Corner Bakery, Sparkle Home Care) with images already in `public/img/shop/`; 409 if samples exist or not Basic |

Each console change is written twice: in `platform_audit` (`ad_created`, `ad_edited`, `ad_paused`, `ad_resumed`,
`ad_image`, `ad_samples`, `tenant_plan`; who = owner email) and in the society's `audit` (entity `ad`, actor empty,
detail starting `NerdiQ owner (<email>)`), so the committee sees what NerdiQ did in its society.

Nothing is auto-seeded: a new Basic society has no ads until the owner creates them or presses **Add sample ads**.

## Where cards appear (web and `/m/`)

- Only when `/api/me` says `ads: true`, only for `role = resident`.
- At most one card per page, at the end of the page, labelled **"Sponsored · <sponsor>"**, in a compact card styled
  like the calm "For you" rows (`public/css/ads.css`).
- Web: Home, Notices, Requests, Tuck shop. Mobile PWA: Home, Requests (list, not a request's detail), Notices (the
  PWA has no resident tuck shop). Never on emergency screens, the gate desk, counters, sign-in or registration, and
  never for committee, guard, staff, shop, laundry or IT accounts.
- Rotation: the server's round-robin, once per visit to a page. The card is cached for that visit and put back
  unchanged when the live poll redraws the page (it does not rotate or fade in again).
- Profile and Help (residents on Basic) carry: "Your society is on the free plan, supported by local sponsors. No
  personal data is shared with sponsors."

## Privacy rules (DPDP)

- **First-party only.** No ad network, no third-party script, iframe, pixel or remote image: the CSP stays `'self'`.
  Images are the portal's own files; the browser never contacts a sponsor unless the resident opens an outside link.
- **No profiling.** A card is chosen by placement and round-robin, never by who is looking (flat, type, history).
- **Aggregate counting only.** `ad_stats(ad_id, day, impressions, clicks)`: no user id, IP, device or session. Views
  and clicks are not written to the audit trail (that would tie them to a person).
- **Nothing goes to sponsors** but these daily totals, if the owner chooses to share them.
- Outside links carry no referrer (`noreferrer`, and the portal's `Referrer-Policy: same-origin`).
- Ads must not contain resident data; sample ads are fictional.

## Tests

`test/ads.test.js` (7): plan defaults (customer #1 premium, new society basic, plain `createApp` premium); the owner
changes the plan and the society's `ads` flag follows; ad create/edit/pause/samples by the owner only, audited in both
places; head/sysadmin hide (member, resident, guard, shop refused); serving only to residents on Basic with
round-robin, never on Standard or Premium; field, link, date, library-path and upload validation (magic bytes, 2 MB);
aggregate counting with no user id and no audit row per view. Rows in `test/integration-access-matrix.test.js`.

Not verified in a browser yet: the card layout on Home/Notices/Requests/Tuck shop, the PWA, and the console forms.
