# Rent over UPI API

Contract for 2026-12-05. **Node, web (`/`), mobile web (`/m/`) and Flutter only.** The Java backend and the React app do not have rent yet. Server: `rent.js` and `lib/upi-qr.js`; web and `/m/`: `public/web-rent.js`; Flutter: `flutter_app/lib/screens/rent.dart`, `lib/upi.dart`, `lib/rent_api.dart`, and the `sahyadri/upi` channel in `MainActivity.kt`. Tests: `test/rent.test.js`, rows in `test/integration-access-matrix.test.js`, `flutter_app/test/upi_test.dart` and `rent_test.dart`.

Tenants pay rent to the flat owner with their own UPI app (Google Pay, PhonePe, Paytm, BHIM and others). **There is no payment gateway.** The portal never touches money and cannot see any bank. It tells the tenant what to pay and where, opens the UPI app with everything filled in, and records what the tenant says they paid. The owner checks their own bank or UPI app and confirms. Money wording follows `docs/card-wallet-api.md`: amounts are rupees with up to 2 decimals.

## The flow

1. **Owner sets a payee** for the flat: a UPI ID (VPA) and a name, and optionally their UPI QR image. If the image is a QR with a `upi://pay?pa=...&pn=...` link, the UPI ID and the name are read from it.
2. **Rent terms** sit on the tenant's lease: `rent_amount`, `rent_due_day` (1 to 28) and `rent_start` (first month). The owner of the tenant's flat or the committee sets them. The committee still records the lease itself first (`PUT /api/admin/users/:id/lease`, unchanged).
3. **Monthly bills** are created lazily: whenever the tenant, the owner or the committee opens rent, a bill is created for every month from `rent_start` (never before the lease start) to the current month (never after the lease end), at most 24. One bill per tenant and month: `UNIQUE(tenant_id, period)` with `INSERT OR IGNORE`, so it is idempotent. Months are IST (`modules.js istNow`; tests fix the clock with `createApp({ clock })`). Due date = `YYYY-MM-<due day>`; a bill is `overdue` while it is `due` after that date.
4. **Tenant pays in the app.** The Pay rent screen shows the month, the amount and the payee, a QR we generate, and a "Pay with a UPI app" button. Both carry the same link:
   `upi://pay?pa=<vpa>&pn=<name>&am=<amount, 2 decimals>&cu=INR&tn=Rent <flat> <Mon YYYY>` (values percent-encoded, `@` kept).
   - **Web and `/m/`:** the button is a plain link to `upi://pay` (shown on phones; Android opens the UPI app chooser over the browser). On a computer the QR is scanned with a phone. When the page becomes visible again after the button was used (`visibilitychange`, `pageshow`), "Add your receipt" opens by itself.
   - **Flutter on Android:** the app starts the UPI intent with `startActivityForResult` (chooser "Pay rent with"). The UPI app hands back its response (`txnId`, `responseCode`, `Status`, `txnRef`, `ApprovalRefNo`); the app shows success, failure, pending or cancelled and pre-fills the UTR. If a UPI app hands back nothing, the receipt step still opens when the app resumes. On iOS, or with no UPI app installed, only the QR is shown ("scan with another phone").
5. **Receipt step, same screen:** UTR / UPI reference, paid-on date and a screenshot. Sending it makes the bill `submitted` and notifies the flat owner(s); if the flat has no approved owner, the committee is notified instead.
6. **Owner confirms** (bill `paid`, the tenant is notified) or **rejects with a reason** (bill back to `due`, the UTR and the screenshot are dropped, the tenant is notified with the reason and sends again).

Statuses: `due` → `submitted` → `paid`, and `submitted` → `due` on reject.

## What is verified and what is self-reported

| Item | Status |
|---|---|
| Amount, month, payee on the bill | Set by the server from the lease and the payee. The tenant cannot change the amount. |
| UPI app response (Flutter) | **Unverified.** Any app can return any text. It only pre-fills the form and is stored as `app_status` (`success`, `failure`, `submitted`, `cancelled`) with `app_status_verified: false`. It never marks a bill paid. |
| UTR, paid-on date, screenshot | **Self-reported** by the tenant. The server checks the format (6 to 35 letters or digits after removing spaces and dashes, upper-cased), the date (not in the future, not more than 60 days before the month) and the file signature (JPEG, PNG or WebP, 5 MB). A UTR already used on any rent bill in this society is refused (`409`). |
| `paid` | **Confirmed by the owner**, who checks their own bank or UPI app. This is the only confirmation. The committee cannot confirm or reject. |

## Routes

All routes need a session. Guards, staff, IT, shop and laundry accounts get `403` from their allow-lists.

| Route | Who | Request | Response |
|---|---|---|---|
| `GET /api/rent` | flat owner or tenant (resident with a flat) | | Tenant: `{role:'tenant', flat, today, terms, payee, current, bills}`. Owner: `{role:'owner', flat, today, payee, tenants:[{id, name, terms, has_lease, current, bills (last 12)}], to_confirm:[bill]}`. Family members and other roles: `403`. Creates missing bills (audited). |
| `PUT /api/rent/payee` | flat owner | multipart or JSON: `vpa?`, `payee_name?`, image `qr?` (JPEG/PNG/WebP, 2 MB), `remove_qr?=1` | `{payee, qr_read, from_qr}`. `400` for a bad UPI ID, a bank account or IFSC address (`<account>@<ifsc>.ifsc.npci`, or 11+ digits before `@`), a name with 9+ digits, an image that is not an image, a QR that pays a different UPI ID than the one typed, or no UPI ID at all (none typed and none read). Committee: `403` (they can view, not change). |
| `GET /api/rent/payee/qr` | owner or tenant of the flat | | the owner's uploaded QR image; `404` when none |
| `PUT /api/rent/terms/:tenantId` | owner of the tenant's flat, or committee (any position) | `{rent_amount (1..1,00,00,000), rent_due_day (1..28), rent_start? 'YYYY-MM'}` | `{terms}`. `409` when the tenant has no lease yet; `400` when `rent_start` is outside the lease. Bills still `due` from this month on take the new amount and due date; older bills keep theirs. The tenant is notified (and the owner, when the committee sets it). |
| `POST /api/rent/bills/:id/submit` | the tenant of that bill | multipart: `utr`, `paid_on` (YYYY-MM-DD), image `receipt` (5 MB), `app_status?` | the bill. `400` for a bad UTR, date or file, or no receipt; `409` when not `due` or the UTR was already used; `404` for someone else's bill. |
| `POST /api/rent/bills/:id/confirm` | owner of the bill's flat | | the bill, `paid`; `409` unless `submitted`; `404` for another flat |
| `POST /api/rent/bills/:id/reject` | owner of the bill's flat | `{reason}` (3 to 200 characters) | the bill, back to `due` with `reject_reason` |
| `GET /api/rent/bills/:id/receipt` | the tenant, an owner of the flat, the committee head or sysadmin | | the screenshot; `404` for anyone else |
| `GET /api/admin/rent` | committee (read-only) | | `{month, rows:[{tenant_id, tenant_name, flat, has_lease, rent_amount, rent_due_day, payee:{payee_name, vpa (masked)}, this_month:{period, status, overdue, amount}, unpaid, waiting, last_paid, receipts?}], totals:{tenants, with_rent, without_payee, overdue, waiting}}`. `receipts` (links to the last 6 screenshots) only for the head or sysadmin. |

Bill fields: `id, tenant_id, tenant_name, flat, period ('YYYY-MM'), month ('Dec 2026'), amount, due_date, status, overdue, utr, paid_on, app_status, app_status_verified (always false), submitted_at, confirmed_at, confirmed_by_name, reject_reason (while due), receipt_url (when the viewer may see it), upi_link (the tenant, while due and a payee exists), note`.

## Schema

Created by `rent.js` at start-up (so other branches editing `db.js` do not collide):
- `rent_payees(flat PK, owner_id, vpa, payee_name, qr_file, qr_read, updated_at)`
- `rent_bills(id, tenant_id, flat, period, amount, due_date, status, utr, paid_on, receipt_file, app_status, submitted_at, confirmed_by, confirmed_at, reject_reason, created_at, UNIQUE(tenant_id, period))`, plus a unique index on `utr` where not null
- `leases` gains `rent_amount`, `rent_due_day`, `rent_start` (`ALTER TABLE` when missing)

## Reading the QR image

- Server (`lib/upi-qr.js`): PNG is decoded on node's zlib (8 and 16-bit, grey, RGB, palette, alpha; not interlaced), shrunk to about 1.2 megapixels and read with **jsQR 1.4.0** (Apache-2.0, vendored at `public/vendor/jsqr/` with its licence; no CDN). JPEG and WebP are stored but not decoded on the server.
- Web and `/m/`: the browser draws the chosen image (any format) on a canvas and reads it with the same jsQR (loaded only when needed), then fills the UPI ID and name for the owner to check before saving. The server still checks that a QR it can read agrees with the UPI ID typed.
- Flutter: the image goes to the server; if it cannot be read, the owner types the UPI ID.

## Privacy

- The portal stores a UPI ID and a name, never a bank account number or an IFSC.
- The full UPI ID is shown only to the owner and the tenants of that flat (the tenant needs it to pay). The committee sees it masked (`ow********@okaxis`).
- Notifications never contain the UPI ID. The audit trail does (`rent_payee` `payee_set` / `payee_updated`), so the committee can trace a change.
- Receipt screenshots are served behind the same rule as `receipt_url`: the tenant, an owner of the flat, the head or the sysadmin. A rejected screenshot is deleted.
- Demo data uses `owner.demo@demoupi`: a made-up handle that no bank answers to.

## Audit

| entity | action | detail |
|---|---|---|
| `rent_payee` (id = owner) | `payee_set`, `payee_updated` | flat, UPI ID, name, whether a QR image was read |
| `lease` (id = tenant) | `rent_terms_set` | amount, due day, first month |
| `rent_bill` | `created` | flat, month, amount (actor = who opened rent) |
| `rent_bill` | `submitted` | UTR, amount, paid-on date, and "UPI app said X, unverified" when sent |
| `rent_bill` | `confirmed` / `rejected` | UTR and amount / UTR and the reason |

## Demo data

`demo.js` runs `rent.js` `demo()` on every boot: Siddharth Fictional (owner, C-401) gets the payee `owner.demo@demoupi` with a generated QR image, Rahul Rentkar's lease gets ₹18,500 due on the 5th from last month, last month is submitted with a drawn receipt (`public/img/demo/rent-receipt.png`, made by `scripts/demo-images.js`) and confirmed, and this month stays due. Each step checks first, so it is idempotent and survives redeploys.

## Not tried with a real UPI app

This was built without an Android phone or a UPI app. Before relying on it, try on an Android phone with Google Pay (and ideally PhonePe or Paytm): the chooser opens over the app, the amount and note are filled in, the app returns to the Rent screen with a status, and the reference is pre-filled. Some UPI apps refuse or limit payments started from another app to a personal UPI ID (person-to-person "collect/intent" limits); if that happens the QR and "I have paid: add the receipt" still work.
