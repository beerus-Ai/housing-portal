# NerdiQ SaaS platform

The portal is now a SaaS product, **NerdiQ**. One Node process serves every customer society. Each society has its
own SQLite database file, upload folder and session cookie (strong isolation: no tenant column in any society table).
**Customer #1 is Sahyadri Heights**, the society the portal already served. The platform owner runs the customer
pipeline from a private console at **/nerdiq**.

Node only so far: the Java backend (`backend/`), React app (`frontend/`) and Flutter app still talk to one society
(Sahyadri Heights at `/`). Porting the tenant routing is future work.

## Architecture

```
                              one Node process (server.js -> platform/index.js createPlatform)
 browser ──► /nerdiq, /api/nerdiq ───► platform/console.js  ──► platform DB (PLATFORM_DB)
         ──► /s/<slug>/...        ───► platform/tenants.js dispatch ──► createApp(<slug>)  ──► TENANTS_DIR/<slug>.db
         ──► / (everything else)  ───► createApp(Sahyadri Heights, unchanged)            ──► DB_FILE
```

| Piece | File | What it does |
| --- | --- | --- |
| Platform entry | `platform/index.js` | `createPlatform(opts)`: builds the Sahyadri app, opens the platform DB, boots every tenant, mounts the console, `/s/:slug` and `/` |
| Tenant runtime | `platform/tenants.js` | Registry, one `createApp()` per society, provisioning, pipeline, suspend/resume, read-only live counts, 503 pause page |
| Platform DB | `platform/db.js` | `tenants`, `tenant_steps`, `platform_audit` |
| Owner console | `platform/console.js`, `platform/public/` | Owner sign-in and `/api/nerdiq/*`; the pages (`index.html`, `nerdiq.js`, `nerdiq.css`) use the portal's design tokens and are served only by the console router |
| Society app | `app.js` `createApp(opts)` | Unchanged for `/`; new options `basePath`, `cookieName`, `cookiePath`, `seed: false`, `integrations: false` |
| Client base path | `public/common.js` (`HP.base`, `HP.url`), `public/api.js` | Every API call, photo and export URL, `/m/` link and the service worker go through the base path (`/s/<slug>` from `location.pathname`, else `''`) |

The console pages live in `platform/public/` rather than `public/nerdiq/` on purpose: `public/` is served by every
society app (`/s/<slug>/...`), and the console must exist only at `/nerdiq`, and only when an owner is configured.

## URLs

| URL | Serves |
| --- | --- |
| `/`, `/m/`, `/api/...`, `/desk/<token>`, `/verify-email/<token>`, `/api/telegram/webhook`, `/api/whatsapp/webhook`, `/app/*.apk`, `/downloads/...` | Sahyadri Heights, exactly as before, from `DB_FILE` |
| `/s/sahyadri-heights/...` | The same Sahyadri Heights app (same session) |
| `/s/<slug>/`, `/s/<slug>/m/`, `/s/<slug>/api/...`, `/s/<slug>/desk/<token>`, `/s/<slug>/verify-email/<token>` | Society `<slug>` (`/s/<slug>` redirects to `/s/<slug>/`) |
| `/css/...`, `/vendor/...`, `/*.js`, `/img/...` | Shared static files (all societies) |
| `/nerdiq/` | Owner console pages (404 when no owner is configured) |
| `/api/nerdiq/...` | Owner console API (404 when no owner is configured) |

Slugs: 3 to 40 characters, lowercase `a-z`, `0-9` and `-`, not starting or ending with `-`. Reserved: `api`, `app`,
`admin`, `nerdiq`, `static`, `assets`, `www`, `new`, `test`, `demo`, `m`.

### Console API (owner only; JSON; `Cache-Control: no-store`)

| Method and path | Body | Answer |
| --- | --- | --- |
| `POST /api/nerdiq/login` | `{ email, password, code? }` | `{ email }` and the `nq_owner` cookie; 401 `{ needs_totp: true }` when the code is missing or wrong; 429 when throttled |
| `POST /api/nerdiq/logout` | | `{ ok }` |
| `GET /api/nerdiq/me` | | `{ email, totp }` |
| `GET /api/nerdiq/meta` | | `{ steps: [{ step, label }], plans }` |
| `GET /api/nerdiq/tenants` | | `[tenant]` with `counts` |
| `GET /api/nerdiq/tenants/:slug` | | `tenant` |
| `POST /api/nerdiq/tenants` | `{ name, slug, plan, flats_estimate?, contact_role?, admin_email?, admin_name? }` | 201 `{ tenant, admin: { email, temp_password } }` (the password is shown once); 400 invalid; 409 slug or DB file taken |
| `POST /api/nerdiq/tenants/:slug/steps/:step` | `{ done: true\|false, note? }` | `tenant`; ticking `live` makes the society live, unticking it goes back to onboarding |
| `POST /api/nerdiq/tenants/:slug/suspend` | | `tenant` (409 if already suspended) |
| `POST /api/nerdiq/tenants/:slug/resume` | | `tenant` (back to `live` if the live step is done, else `onboarding`) |
| `POST /api/nerdiq/tenants/:slug/plan` | `{ plan: basic\|standard\|premium }` | `tenant`; audited `tenant_plan` |
| `/api/nerdiq/tenants/:slug/ads...` | | Sponsored cards for Basic societies: see [ads-api.md](ads-api.md) |
| `GET /api/nerdiq/audit` | | latest 300 `{ id, who, what, detail, at, slug, tenant }` |

`tenant` = `{ id, slug, name, status: 'onboarding'|'live'|'suspended', plan, flats_estimate, contact_role, created_at,
live_at, portal_path, founder, steps: [{ step, done_at, note }], progress: { done, total }, counts: { residents, flats,
open_requests, last_activity } }`.

## Plans

| Plan | Price per flat | Ads |
| --- | --- | --- |
| `basic` | ₹0, funded by sponsored cards | First-party "Sponsored" cards from local businesses, residents only ([ads-api.md](ads-api.md)) |
| `standard` | ₹40 | None |
| `premium` | ₹75 | None |

Customer #1 (Sahyadri Heights) is `premium`; a new customer defaults to `basic`. The owner changes a plan on the
customer page (audited `tenant_plan`). The society app reads it live and shows it read-only as `plan` and `ads` on
`GET /api/settings` and `GET /api/me`. Rows from before 2026-12-05 are migrated at boot (`founding` -> `premium`,
`trial` -> `standard`).
Pipeline steps: `created`, `committee_admin_created`, `settings_configured`, `residents_imported`, `pilot`, `live`.

## Onboarding a customer

1. **New customer** in the console: name, slug, plan, flats estimate, contact role, optional committee admin email
   (default `admin@<slug>.example`; use synthetic details for demos).
2. The platform creates `TENANTS_DIR/<slug>.db` (refuses to overwrite an existing file), sets `society_name`, and
   creates one committee **sysadmin** with a 16-character temporary password, shown **once** in the console (it is
   hashed in the society DB and never stored or logged by the platform). Steps `created`, `committee_admin_created`
   and `settings_configured` are ticked.
3. Hand the portal link (`/s/<slug>/`) and the temporary password to the committee. The admin gets an in-app
   notification asking them to change it. **The portal does not force a password change at first sign-in yet**: add
   that before real customers.
4. The committee imports residents (bulk upload works inside the society: its loopback replays use the base path),
   then the owner ticks `residents_imported`, `pilot` and finally `live`.

A new society starts empty: no `SEED_PASSWORD` demo accounts, no env `ADMIN_EMAIL` admin, and no `demo.js` demo data (server.js runs `demo.run` for Sahyadri Heights only; `createPlatform({ demo })` sets it on customer #1, tenants get `demo: false`). Photo URLs the API returns (`photos` on requests and notices) carry the society prefix (`/s/<slug>/api/.../photos/<n>`); the shared `/img/shop` and `/img/demo` images are static files served from `/` for every society.

## Owner access

| Env | Meaning |
| --- | --- |
| `NERDIQ_OWNER_EMAIL` | Owner sign-in email |
| `NERDIQ_OWNER_PASSWORD` | 12+ characters. Hashed with bcrypt at boot; the plain value is never stored |
| `NERDIQ_TOTP_SECRET` | Optional base32 secret (16+ characters). When set, a 6-digit authenticator code is required; each code works once |

- Not configured: `/nerdiq` and `/api/nerdiq/*` answer 404. A password under 12 characters or a bad TOTP secret also
  turns the console off (with a warning in the log).
- Development only (`NODE_ENV` not `production`, not on Render, not under `node --test`): a dev owner is enabled and
  the log prints one line naming its email. Email `owner@nerdiq.test`, password `NerdiQ-dev-owner-2026`. Never use it
  on a shared host: set the env vars instead.
- Session: its own random 256-bit id in memory (a restart signs the owner out), cookie `nq_owner`,
  `Path=/api/nerdiq; HttpOnly; SameSite=Strict` (`Secure` in production), 8 h maximum, 1 h idle. Society session
  cookies are never read here, so a society admin gets 401 on every `/api/nerdiq` route.
- Sign-in throttling as in `app.js`: 5 failures per IP + email, 30 per IP, per 15 minutes (429).
- Headers: `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, strict CSP (`'self'` only, no inline styles or
  scripts), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`. Cross-origin state changes are refused.
- No link to `/nerdiq` exists anywhere in the society UI.
- Audited in `platform_audit`: sign-in, failed sign-in, sign-out, customer created, each pipeline step, suspend,
  resume, provisioning failures, plan changes and every ad change (`ad_*`).

## Isolation guarantees

- **Data:** each society is a separate SQLite file opened only by its own app instance. Queries cannot cross
  societies because there is nothing to join across. The console reads counts with a separate **read-only**
  connection and never writes society data, except at provisioning (society name, first admin, welcome notification).
- **Sessions:** each society app has its own session store (memory) and cookie: `connect.sid` at `/` for Sahyadri
  Heights (unchanged), `nq-<slug>.sid` with `Path=/s/<slug>` for the others. A session id from one society does not
  exist in another's store, so even a copied or renamed cookie is 401 (tested).
- **Uploads:** `TENANTS_DIR/<slug>-uploads/`, served only through that society's authenticated photo routes.
- **Email action links (`/desk/<token>`):** signed with a per-society key, so a link from one society never acts in
  another; the confirm page and the replay go to that society's base path.
- **Integrations:** WhatsApp, Telegram and the committee email desk use the platform's env (`WHATSAPP_*`,
  `TELEGRAM_*`, `ADMIN_EMAIL_WEBHOOK_URL`), which belong to Sahyadri Heights. For other societies the webhooks answer
  404 and nothing is delivered through those channels (messages are still logged and the simulators still work).
  Per-society channels are future work. Email verification (`VERIFY_EMAIL_WEBHOOK_URL`) and AI triage (PII redacted)
  stay on for every society.
- **Suspension:** a suspended society answers 503 on every URL: JSON `{ "error": "This society's portal is paused.
  Contact NerdiQ support." }` on `/api/...`, a small HTML page elsewhere. Data is kept. Suspending Sahyadri Heights
  pauses its pages and API at `/` and `/s/sahyadri-heights/` but keeps the shared static files and `GET /api/settings`
  (the Render health check) and `/healthz` up.

## Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `PLATFORM_DB` | `platform.db` | Customer registry, pipeline, platform audit |
| `TENANTS_DIR` | `tenants/` next to `DB_FILE` | `<slug>.db` and `<slug>-uploads/` per society |
| `NERDIQ_OWNER_EMAIL`, `NERDIQ_OWNER_PASSWORD`, `NERDIQ_TOTP_SECRET` | unset | See owner access |
| `DB_FILE`, `UPLOAD_DIR`, `SESSION_SECRET`, ... | as before | Customer #1 (Sahyadri Heights) |

## Free hosting caveat (read before real customers)

On Render's free plan the instance disk is wiped on sleep and on every redeploy. That now wipes **every** society's
database, the platform DB (customer list, pipeline, audit) and all uploads, not only Sahyadri Heights'. Customer #1
is re-registered at boot, but every other society and its data are lost. Before onboarding a real customer:

- move to a paid plan with a persistent disk and point `DB_FILE`, `UPLOAD_DIR`, `PLATFORM_DB` and `TENANTS_DIR` at it
  (`/var/data/...`, see `render.yaml`), or
- move to hosted PostgreSQL (one schema or database per society) and back the uploads with object storage.

Also plan for backups per society (the IT backup in the portal covers one society's DB file at a time).

## Known gaps

- Forced password change at the first sign-in of the provisioned admin (only a notification today).
- Per-society WhatsApp/Telegram numbers and committee email desk.
- Plans and ads: no billing yet (the plan is a label the owner sets); a business listing owner cannot request an ad
  slot from the portal yet; Java, React and Flutter neither show ads nor know the plan.
- Static titles in `public/index.html` and `public/m/index.html` still say Sahyadri Heights until the app loads the
  society name from `/api/settings`; the Android APK and the Windows card reader download are Sahyadri-branded.
- The installable PWA at `/s/<slug>/m/` uses the shared manifest (name "Sahyadri Heights").
- Java, React and Flutter clients are single-society.

## Tests

`test/platform.test.js` (`node --test`, 9 tests): console 404 when not configured; owner sign-in (wrong password, throttling,
headers, logout); TOTP (required, wrong code, single use); customer #1 live at boot and `/` still Sahyadri; a society
admin cannot reach `/api/nerdiq`; provisioning (own DB file, temporary sysadmin signs in at `/s/<slug>/api/login`,
society name, pipeline, restart); cross-society session and data isolation; suspend/resume (503) including customer
#1; tenant webhooks off.
