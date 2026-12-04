# Demo data

The hosted demo runs on a free plan that wipes the SQLite file on every deploy and every sleep. So that testers,
faculty and the demo video always see a lived-in society, `demo.js` rebuilds a full set of **synthetic** data at
every boot. Everything is made up: fictional names with obvious surnames (Sample, Demo, Example, Testkar,
Placeholder...), `@example.test` and `@sahyadri.test` emails, `+91 90000 ...` phone numbers, drawn illustrations.
No real person's data is used, and none may be added to `demo.js`.

## Switches

| Env | Effect |
|---|---|
| `SEED_PASSWORD` (6+ characters; the demo uses `test123`) | seeds the role accounts (`db.js`) **and** turns the demo data on. Every demo account signs in with this password. |
| `DEMO_DATA=0` | turns the demo data off even when `SEED_PASSWORD` is set (role accounts are still seeded) |
| `DEMO_DATA=1` | turns the demo data on without `SEED_PASSWORD`; missing role accounts, vendors, shop items and laundry prices are then created through the routes with random passwords |

Tests never seed unless they opt in: `createApp({ demo: true })` sets `app.locals.demo`, and `server.js` runs
`demo.run(app, port)` after the server is listening (so the health check is not delayed). `test/demo.test.js` is
the only test that does.

## How it is created

Each item goes through the portal's own HTTP routes over loopback, acting as the account a person would use: a
resident registers and the committee approves; a resident places a tuck shop order and the shop owner marks it
ready; the guard logs a parcel. Validation, the audit trail and in-app notifications are exactly those of real use,
and changes to a route (for example per-person wallets or several photos per request) are picked up without editing
`demo.js`. The loopback call carries a per-process key (`email-desk.js`, `loopHeaders`) and the account's normal
role allow-list still applies.

The calls are **quiet**: no committee email (`ADMIN_EMAIL_WEBHOOK_URL`), Telegram message, WhatsApp message,
verification email or LLM call goes out while demo data is created, even when those channels are configured.
In-app notifications are still written, as for any action.

Where no route exists, `demo.js` writes directly and adds an audit line: the two past events (routes only accept
future events), spreading requests and notices over the last weeks, the demo password of the households it creates,
and the `demo_seeded_v1` marker.

Photos: `POST /api/requests` and `POST /api/notices` are first sent several `photos`, then one `photo`, then plain
JSON, so the demo uses whatever the route accepts and never fails because of it.

Wallet top-ups are sent as `{ user_id }` first (per-person wallets) and as `{ flat }` if that is refused.

## Idempotent

- Every item checks a natural key first (email, notice title, request title and requester, order note, plate,
  amenity name...). Running twice, or a run that stopped half-way, never duplicates anything.
- A finished run with no failures sets `demo_seeded_v1` in `settings`. Later boots then only top up the
  time-relative items, so the demo never looks stale: upcoming events, carpool rides and amenity bookings.
- One failing item logs a single line (`[demo] skipped ...`) and is skipped; the marker is not set, so the next
  boot retries it. The boot itself never fails.
- A wiped database gets everything back on the next start.

## What is seeded

| Area | Data |
|---|---|
| People | 8 households (A-101 Ananya Sample, A-203 Rohan Demo, A-304 Kavya Example, B-201 Vikram Testkar, B-305 Neha Sampleton, C-102 Arjun Demowala, C-204 Ishita Placeholder, C-401 Siddharth Fictional) next to the seeded owner1/tenant1/family (B-101, B-102); a family member and a tenant added by owners and approved; one registration (C-305 Tara Pending) waiting for approval |
| Notices | 5 (water tank cleaning, pest control, lift maintenance, New Year party, AGM), with images once notices take photos |
| Requests | every category and stage: open, assigned to a vendor or to staff (maintenance and cleaning), in progress with a staff job update, a cost over the approval limit approved by the head, closed and rated; drawn photos; committee comments; a missed waste pickup; a resolved lift emergency |
| Tuck shop | orders placed, ready, delivered, collected and cancelled; cash, UPI and wallet |
| Laundry | orders requested, picked up, washing, ready, delivered and cancelled |
| Wallets | top-ups for five residents (cash and UPI), spent on shop and laundry orders |
| Parcels | waiting and collected |
| Events | upcoming (Sunday yoga, children's drawing competition, AGM, New Year's Eve potluck) and past (Diwali get-together, blood donation camp), with RSVPs |
| Amenities | clubhouse, gym, swimming pool, party hall, badminton court; upcoming bookings |
| Dues | last month and this month (Rs 3,500) for the demo flats: paid, part-paid, overdue and unpaid, payments by UPI, bank, cash and cheque |
| Inventory | 7 items with stock moves (one linked to a request); garbage bags below the reorder level |
| Waste | weekly schedule (wet daily, dry twice a week, recyclable and e-waste on Sunday) and a week of collection logs |
| Estate | vehicles for six flats, basement and visitor parking slots (four assigned), four domestic workers |
| Gate | visitor passes (used, upcoming, cancelled), community cards for residents and staff, gate taps and a staff shift started by card, a staff punch-in |
| Directory | four approved business listings with reviews, one waiting for review; four extra contacts |
| Daycare | two providers, an approved place (dropped off today on weekdays) and a request waiting |
| Carpool | two rides, one with an accepted seat |
| Chat | resident messages to the committee desk with replies, one unanswered; a conversation between two neighbours |
| Lease | the tenant's lease (owner, police verification, agreement, parking) |

## Images

`public/img/demo/` holds the pictures, all drawn by code in `scripts/demo-images.js` (no downloads, no people). See
`public/img/demo/README.md`. Run `node scripts/demo-images.js` to redraw them. Shop items keep using the credited
photos in `public/img/shop/`. Amenities, events and business listings have no picture field yet, so none is set.

## Turning it off for a real society

Do not set `SEED_PASSWORD` (or set `DEMO_DATA=0`) on an instance with real residents.
