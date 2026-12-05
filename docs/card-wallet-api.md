# Community card wallet API

Contract for 2026-11-28. Node only for now; the Java backend has no services or cards yet. Builds on `docs/nfc-api.md` (cards) and `docs/services-api.md` (shop, laundry, parcels, events).

The community card is one card per person: the gate, the tuck shop, laundry, parcel pickup and event check-in. Since 2026-12-05 it is tied to a **prepaid wallet per person**: each resident has their own balance on their own card (before that there was one wallet per flat). Dues and orders stay per flat. The wallet is a ledger of recorded money. There is no online gateway: **deposits are physical**, cash or UPI handed over in person to the committee or to a person on **wallet desk** duty, who records them. Every change is audited. Amounts are rupees with 2 decimals.

Since 2026-12-05 the tuck shop and laundry take **cash, UPI or wallet** only. Buying on credit (the maintenance account) was removed.

## Card numbers and frozen cards
- Card numbers use the same rule as `nfc.js` `normSerial`: upper-case hex, separators dropped.
- A resident can **freeze** their own card, for example when it is lost. A frozen card is refused everywhere a card is accepted, with `403 {"error":"This card is frozen. Its owner can unfreeze it under Profile > My community card."}`. Those places are gate tap, card lookup, shop counter, laundry counter, parcel collect by card and event check-in. Gate taps of a frozen card are logged as denied (reason `Card frozen`).
- Schema: `gate_cards.frozen INTEGER NOT NULL DEFAULT 0`.
- **Phone as a card (2026-12-05):** every place above that takes `{serial}` (and the wallet top-up by card) also takes `{pass}`, a 60-second single-use phone pass from the holder's Android phone. The server turns it into the holder's card serial and runs the same code, so wallet payment, balance checks, frozen refusals and audit are the same as for the plastic card. A counter may look the person up and then charge with the same pass within 5 minutes at the same desk. Rules, errors and limits: `docs/nfc-api.md` "Phone as a card". Node, web and Flutter only.

## Wallet ledger
Node and web only. The Java backend has no wallet yet.

Table `wallet_tx(id, user_id, flat, amount, kind, method, ref_type, ref_id, note, by_user, created_at)`:
- `user_id` is the wallet owner, an approved resident. `flat` is that person's flat when the row was written, kept for reports.
- `amount` is positive for money in and negative for money out.
- `kind` is `topup` | `shop` | `laundry` | `refund` | `adjust`.
- `method` is `cash` | `upi` for top-ups, null otherwise.
- `ref_type`/`ref_id` point at the order, e.g. `shop_order` 12.

Balance = SUM(amount) WHERE user_id. It can never go below 0; a spend that would do so is refused.

**Migration (one wallet per person, 2026-12-05).** `db.js` adds `wallet_tx.user_id` with the usual `ALTER TABLE` check. Rows from the old per-flat ledger that have no `user_id` go to the flat's earliest approved owner, or to its earliest approved resident when there is no owner, so no money disappears. The move is audited once (entity `wallet`, action `migrated_per_person`, detail `Flat wallets moved to one person each: A-1 -> Name (#id, n rows); …`). Rows for a flat with no approved resident keep `user_id` null until one is approved and the server restarts.

Whose wallet a request means is given by `user_id`, or by `serial` (a tapped card resolves to its holder). A flat alone is refused with `400 {"error":"Choose the person whose wallet to top up"}` (for adjust: "… to adjust"). A `user_id` that is not an approved resident with a flat is `400 {"error":"Only approved residents have a wallet"}`.

| Route | Who | Request | Response |
|---|---|---|---|
| `GET /api/wallet` | resident with a flat | | `{user_id, name, flat, balance, tx:[{id, amount, kind, method, note, created_at}] (last 50, newest first)}`. The flat **owner** also gets `household: [{user_id, name, resident_type, balance}]` (everyone approved in the flat, the owner first). Tenants and family members see only their own wallet. `flat` and `balance` keep their meaning for older clients. |
| `GET /api/admin/wallets` | committee | | `[{user_id, name, flat, resident_type, cards:[serial…], balance, last_at}]`: one row per approved resident, sorted by flat then name; balance 0 and `last_at` null when nothing was recorded |
| `GET /api/admin/wallets/user/:id` | committee | | `{user_id, name, flat, resident_type, balance, tx}`; 404 if the id is not an approved resident |
| `GET /api/admin/wallets/:flat` | committee | | `410`: wallets are per person now (use `/wallets/user/:id`) |
| `POST /api/admin/wallet/topup` | committee | `{user_id? , serial?, amount, method: cash\|upi, reference?}` | `201 {user_id, name, flat, balance, tx_id}`. 400 if the amount is not 1 to 50000, the method is wrong, only a flat is given, or the person is not an approved resident; 400 for a card that is not a resident's; 404 for an unknown card; 403 for a frozen card. Only the person is notified: "₹X added to your wallet (cash)". Audited `wallet` `topup` with the recorder as actor, detail `Name (flat F): +X method [ref R]`. |
| `POST /api/admin/wallet/adjust` | committee head or sysadmin (`governance`) | `{user_id, amount (±, not 0), note (required)}` | `201 {user_id, name, flat, balance}`; 409 if that person's balance would go below 0. Never open to the wallet desk. The person is notified. |

## Wallet desk (2026-12-05)
Node and web only; the Java backend has no wallet yet. The head of committee or the sysadmin can give **wallet desk** duty to any approved non-resident account: staff, guard, IT, tuck shop, laundry, or a committee member. Those people record deposits with the same rules as the committee. They cannot adjust a wallet.

- Schema: `users.wallet_desk INTEGER NOT NULL DEFAULT 0` (added by an `ALTER TABLE` check in `db.js`).
- `GET /api/me` gains `wallet_desk: true|false` (always false for residents). The web app shows a **Wallet desk** menu item when it is true.
- Guards, staff, IT, shop and laundry have strict allow-lists in the `auth` middleware. A flagged account may also reach `/api/wallet-desk/*`. Each route checks the flag again, so an unflagged guard or staff gets 403.

| Route | Who | Request | Response |
|---|---|---|---|
| `GET /api/admin/wallet-desk` | committee | | `[{id, name, email, role, position, department, wallet_desk}]`: approved non-resident accounts, people on duty first |
| `PUT /api/admin/users/:id/wallet-desk` | head or sysadmin (`governance`) | `{on: true\|false}` | `200 {id, name, email, role, position, department, wallet_desk}`. 400 if `on` is not a boolean, the account is a resident, or (when assigning) it is not active; 404 if not found. Audited `wallet_desk_assigned` / `wallet_desk_removed` (entity `user`); the person is notified. |
| `GET /api/wallet-desk/wallets` | committee or wallet desk | | same as `GET /api/admin/wallets` |
| `GET /api/wallet-desk/wallets/user/:id` | committee or wallet desk | | same as `GET /api/admin/wallets/user/:id` |
| `GET /api/wallet-desk/wallets/:flat` | committee or wallet desk | | `410`, as for the committee route |
| `POST /api/wallet-desk/topup` | committee or wallet desk | same as `POST /api/admin/wallet/topup` | same response and errors. The audit row (`wallet`, `topup`) has the recorder as actor and says `(wallet desk: Name)`. |
| `POST /api/wallet-desk/lookup` | committee or wallet desk | `{serial}` | `{user_id, name, flat, wallet: {balance}}` (the holder's own balance); 400 if it is not a resident card, 404 unknown, 403 frozen or not approved |

## Paying with the wallet
`payment` is `cash | upi | wallet` on:
- `POST /api/shop/orders`
- `POST /api/shop/counter`
- `POST /api/laundry/orders`
- `POST /api/laundry/counter` (new)

Whose wallet pays: an online shop or laundry order debits the **buyer's** own wallet (not a flatmate's); a counter sale by card debits the **card holder's** wallet. The debit is written in the same transaction as the order: `kind` `shop`/`laundry`, `ref_type` `shop_order`/`laundry_order`. If that person's balance is short, the response is `409 {"error":"Wallet balance is ₹B. Top up at the wallet desk or pay another way."}`. A wallet order counts as paid right away (`paid_at` set). Cancelling a wallet-paid order (shop or laundry, wherever cancel is allowed today, by anyone in the flat who may cancel it) writes a `refund` of the same amount **to the person who paid** (the owner of the debit row). The flat's notification names whose wallet paid or was refunded. Any other payment, including the old `account`, is `400 {"error":"Choose cash, UPI or wallet"}`.

Credit was removed on 2026-12-05. Orders placed on `account` before then keep their bill in Maintenance dues and show `payment_status` `on_account` until the bill is paid. `GET /api/credit` and the credit fields of the card lookups stay, read-only, for that history. The `credit_limit` setting no longer allows any new purchase.

## One lookup for every counter
`POST /api/card/lookup {serial}`: guard, committee, shop, laundry.
- Response: `{id, name, role, flat, department, frozen, wallet: {balance} | null, credit: {used, limit} | null, parcels_waiting: n | null}`.
  - `wallet` and `credit` are given for residents only. `wallet.balance` is the card holder's own balance.
  - `parcels_waiting` is given for guard and committee only.
- 404 `{"error":"Unknown card. Register it at the gate desk."}`; 403 if the card is frozen or the holder is not approved.
- `POST /api/shop/card` stays as it is and gains `wallet_balance` (the card holder's own).

## Laundry counter (card at the laundry desk)
`POST /api/laundry/counter {serial, lines:[{item, qty}], payment}`: laundry role.
- The card must be a resident's. Prices come from the laundry rates. It creates a laundry order with `status 'picked_up'` (handed over at the counter) and `pickup_date` today (IST).
- Response: `201 {id, total, payment, name, flat}`. The flat is notified, and the action is audited `counter_order`.

## Parcels by card
`POST /api/parcels/:id/collect` also accepts `{serial}`. The card must belong to an approved resident of the parcel's flat, otherwise `409 {"error":"This card is not from flat X"}`. `collected_by` is then the card holder's name. `GET /api/parcels/card/:serial` (guard, staff, committee) lists the waiting parcels for that card's flat.

## Event check-in by card
`POST /api/events/:id/checkin {serial}`: committee or guard. Table `event_checkins(event_id, user_id, at, by_user)`.
- Response: `201 {name, flat, rsvp: true|false, already: false}`. A repeat check-in returns `200 {…, already: true}`.
- `GET /api/events/:id/checkins` (committee, guard) lists who came.

## The card holder's own view
`GET /api/me/card` (already there) gains:
- `frozen` (true if any active card is frozen);
- `wallet: {balance} | null` (residents with a flat; their own balance);
- `wallet` activity rows (their own wallet only): kind `wallet`, icon `wallet`, text such as "Top-up (UPI)" or "Paid at the tuck shop", amount ±.

`POST /api/me/card/freeze {frozen: true|false}`: any signed-in user with an active card. Response `{frozen}`; audited `card_frozen`/`card_unfrozen`.

## Clients
- **Web:** resident **My wallet** page (own balance and history, with "Deposit cash or UPI at the wallet desk; it shows here once recorded"; the flat owner also sees a **Household** list with each member's balance); Profile > My community card (own wallet balance and history, freeze toggle); committee **Wallets** page (a searchable table of people: name, flat, type, card numbers, balance, last activity, and a **Top up** button on each row that opens an inline form for that person: amount, cash or UPI, reference; tap or type a card to jump to the person; total held; click a name for that person's history; for the head or sysadmin a **Wallet desk** section to assign or remove people); **Wallet desk** page for people on duty (same table and top-up, no adjust); shop counter and laundry counter (tap card, see the holder's balance, pay cash, UPI or wallet); resident checkout offers cash, UPI or "Pay from my wallet (₹B)"; parcel desk "Collect with card"; event check-in by card. Every card box autofocuses so the Windows card reader (`windows-reader/`) or a USB reader can type into it.
- **Mobile PWA (`/m/`):** the same resident wallet and freeze (menu "My wallet and card"): own balance, and for the flat owner the household's balances; counters offer cash, UPI or wallet; counters for shop, laundry, guard and committee read cards with Web NFC (`NDEFReader`, Chrome on Android) or typing. In the Capacitor app, the `SahyadriNfc.read()` result gains `serial` (the tag UID in hex).
- **Flutter:** resident "My card" screen (wallet, history, freeze; reads `balance` and `tx` from `GET /api/wallet`, unchanged, so it now shows the person's own wallet). The committee helpers in `flutter_app/lib/api.dart` (`adminWallet(flat)`, `topUpWallet(flat: …)`, `adjustWallet(flat, …)`) still use the per-flat shape; no screen calls them, and against the server they would get 410 or 400 (top-up by `serial` still works). Tuck shop and laundry roles get a Counter tab (tap card with `nfc_manager`, sell or hand over, pay cash, UPI or wallet). The wallet desk is web only so far.
