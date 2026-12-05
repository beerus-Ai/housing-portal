# NFC gate cards API

Gate desk for guards (the committee can open it too), `nfc.js`, 2026-11-25. A card is registered to a person; each tap at the gate toggles check-in and check-out with a timestamp. For staff (including the tuck shop and laundry staff) the tap also starts or ends their shift. Cards are read by Web NFC (Chrome on Android over HTTPS, `NDEFReader`, the card serial number) or by a USB reader that types the card number and presses Enter. Card numbers are stored as upper-case hex without separators (`04:a1:b2` = `04A1B2`).

| Route | Who | Notes |
|---|---|---|
| `GET /api/gate/people?q=` | guard, committee | Approved residents and staff matching a name or flat, 20 at most (minimum fields). Without `q`: all of them, up to 500 (the "Who carries this card?" dropdown) |
| `GET /api/gate/cards` | guard, committee | Cards with holder |
| `POST /api/gate/cards` `{serial,user_id,label?}` | guard, committee | 4-40 hex characters; 409 if the card is active for someone else; the holder is notified |
| `DELETE /api/gate/cards/:id` | guard, committee | Deactivates the card |
| `POST /api/gate/tap` `{serial}` | guard, committee | `{direction: in\|out, at, shift: started\|ended\|null, person}`; 404 for an unknown card (logged as denied) |
| `GET /api/gate/presence` | guard, committee | `{inside, recent, cards}` |
| `POST /api/me/phone-pass` | any approved person with an active card | Phone as a card (below): `201 {token, expires_at, ttl_seconds: 60}` |

Every registration, deactivation and tap is audited; taps also appear in the gate log (kind `card`).

An unknown card number that looks like a phone's random NFC ID (8 hex characters starting `08`) gets a hint in the 404 error: "This looks like a phone (its NFC ID is random): open the Phone card screen in the Sahyadri app, or use the plastic card."

Registering: **Register a card** opens a full-screen scanner (web and Flutter). The guard taps the card; once the number is read, a "Who carries this card?" dropdown lists everyone who can carry one (`GET /api/gate/people` without `q`), and **Register card** saves it. On the web, the scanner says why the browser cannot listen when it cannot (Web NFC needs Chrome on Android and a secure page: https, or localhost). An unknown card at the tap screen offers "Register this card". The Flutter app (`flutter_app/lib/screens/gate_desk.dart`) reads the same serial number with `nfc_manager`, so one card works with both.

## Windows PCs

Browsers on a PC have no Web NFC, and most PC readers (a laptop's built-in NFC, "Microsoft IFD 0", or an ACR122U) are smart-card (PC/SC) readers that do not type anything. The Sahyadri Card Reader (`windows-reader/`, downloadable from the gate desk as `/downloads/SahyadriCardReader.zip`) reads the card UID with the PC/SC Get Data command (`FF CA 00 00 00`) and types it plus Enter into the gate desk card box, only while the portal window is in front unless told otherwise.

## Phone as a card (phone pass, 2026-12-05)

**Node, web and Flutter only. The Java backend has no NFC routes at all (no cards, no phone pass) and is not meant to get them before cutover.**

A resident's (or staff member's) Android phone running the native Flutter app can stand in for their community card. They tap it on a reader exactly like the plastic card: gate check-in/out, staff shift start/end, tuck shop and laundry counters (including wallet payment), parcel collection, event check-in, wallet desk top-up and every card lookup.

**Flow**
1. The holder opens **Profile > Phone card** (Flutter: `flutter_app/lib/screens/phone_card.dart`; shown to residents, staff, shop and laundry). While the screen is open and the app is in front, it calls `POST /api/me/phone-pass` at once and then every 45 seconds.
2. Dart builds the NDEF file (`ndefFile` in `flutter_app/lib/phone_pass.dart`): one short well-known URI record `sahyadri:pass/<token>` (bytes `D1 01 30 55 00` then the URI), preceded by its 2-byte length. It hands it to Android over the `sahyadri/phone_pass` method channel (`set {ndef, ttl_ms}`, `clear`, `status`). Kotlin keeps it **in memory only** (`PhonePassStore`) and stops serving it when the TTL passes.
3. `PhonePassService` (Kotlin `HostApduService`, `res/xml/apduservice.xml`: AID `D2760000850101`, category `other`, `requireDeviceUnlock="true"`) answers as a read-only NFC Forum Type 4 tag (`Type4Tag.kt`): SELECT the NDEF application, SELECT CC file `E103`, READ BINARY, SELECT NDEF file `E104`, READ BINARY (NLEN, then the message). Anything else is `6A82` (not found) or `6D00` (instruction not supported). With no live pass, even the application SELECT is `6A82`, so the phone shows no NDEF. Test vectors are in `Type4Tag.kt`. While the app is in front it also asks Android to prefer this service for the NDEF AID (`CardEmulation.setPreferredService`).
4. The reader reads NDEF: Chrome on Android (`NDEFReader`, `HP.nfcValue(e)` in `public/common.js`: web gate desk, counters, parcel desk, wallet desk, the `/m/` app) or the Flutter app (`cardValueFromTag` in `flutter_app/lib/nfc_tag.dart`, which reads `NdefAndroid.cachedNdefMessage`; Android reads it while discovering the tag because `nfc_manager` never sets `skipNdefCheck`). If a record carries a phone pass, the reader sends `{pass: token}` instead of `{serial}`. **The phone's NFC ID is ignored:** HCE phones show a random ID that changes on every tap, so it is never treated as a card serial. A phone with no live pass shows no NDEF, so the reader falls back to that random ID and gets the ordinary unknown-card 404 (with the phone hint above).
5. The server resolves the pass to the holder's active card serial and runs **exactly** the plastic-card code, so frozen checks, wallet balance, audit and notifications are identical.

**`POST /api/me/phone-pass`** (any signed-in role reaches it; it is in the common allow-list).
- Requires an **active community card** (the safer choice: a person without a physical card gets no pass, so issuing, replacing, freezing and retiring the card also control the phone). `409 {"error":"You have no active community card. Ask the committee or the gate desk to issue one first."}`.
- Frozen card: `403` with the usual frozen message. Not approved: the session is refused (`401`) as for every route.
- Rate limit: 10 passes per person per rolling minute, then `429 {"error":"Too many phone passes. Wait a minute and try again."}`.
- Response `201 {token, expires_at (ISO, server clock), ttl_seconds: 60}`. The token is `P` + 32 base32 characters (160 random bits from `crypto.randomBytes(20)`); `P` is not hex, so a token can never be a card number.
- Only the SHA-256 of the token is stored (table `phone_passes(id, user_id, card_id, token_hash UNIQUE, created_ms, expires_ms, reader_id, bound_ms, used_ms)`, created by `nfc.js`; rows older than 2 days are pruned on the next issue). The pass is bound to the user **and** the card that was active when it was issued.
- Issuing is audited **once per person per UTC day** (`phone_pass` `issued`), so the 45-second refresh does not flood the audit log.

**Using a pass** on any reader route: `{pass: token}` in the body; for clients whose card box submits `serial`, a token in `serial` is also recognised; `GET /api/parcels/card/:serial` takes the token in place of the serial. The routes and who may use them are unchanged:

| Route | Kind |
|---|---|
| `POST /api/gate/tap` | action |
| `POST /api/card/lookup`, `POST /api/shop/card`, `POST /api/wallet-desk/lookup`, `GET /api/parcels/card/:token` | lookup |
| `POST /api/shop/counter`, `POST /api/laundry/counter` | action |
| `POST /api/parcels/:id/collect` | action |
| `POST /api/events/:id/checkin` | action |
| `POST /api/admin/wallet/topup`, `POST /api/wallet-desk/topup` | action |

Rules (server clock; `createApp({ clock })` fixes it in tests):
- **First presentation** must be within 60 s of issue. It **binds** the pass to that reader account (the guard, shop, laundry, committee member or wallet desk person who sent it).
- **Later presentations** must come from the same reader account within **5 minutes** of the first, so a counter can look the person up, add items and then charge with the same tap.
- An **action** spends the pass, once, and only if it succeeds (a refused sale, e.g. out of stock or a short wallet, leaves it usable at that desk). After that every presentation is refused.
- A caller whose role the route refuses gets the route's own 403 and the pass is not touched.
- Errors: `404 Phone pass not recognised: open the Phone card screen and tap again`; `409 Phone pass already used: …` (spent, or bound to another desk); `410 Phone pass expired: …` (not tapped within 60 s, or more than 5 minutes after the first tap); `410 Phone pass no longer valid (the card was replaced or retired): …`; `400 That is not a phone pass: …` (malformed `pass`). Frozen and not-approved holders get the same 403 as their card.
- The card number is never echoed back for a pass (a response field `serial` equal to the card number becomes `phone_pass: true`).
- Every presentation is audited with the reader as actor: `phone_pass` `looked_up` / `used` (detail: route and holder name) or `rejected` (with the reason). The route's own audit rows (check-in, sale, top-up…) are written as for a card.
- Registering a card (`POST /api/gate/cards`, `POST /api/admin/users/:id/card`) never accepts a pass (it is not hex); the web and Flutter register scanners say "That is a phone, not a card".

**What a sniffed or replayed token can and cannot do.** The token travels over NFC in the clear (Type 4 NDEF has no secure channel), so anyone who reads the phone at close range while the screen is open can copy it. With it they can do nothing without a signed-in reader account (guard, shop, laundry, committee, wallet desk): every route checks the role. With such an account they could use it only if they present it **before** the genuine desk, within 60 s, and only once for an action; the genuine desk then gets "already used", the attempt is in the audit log under the reader's own account, and the holder's money can only move through the normal routes (counter sales and top-ups, whose amounts the reader chooses anyway). Replaying a token later fails (spent, bound to another desk, or expired), and it never reveals the card number. A stolen database leaks only hashes. Freezing the card stops new passes and makes outstanding ones fail.

**Limits (say so to users).**
- Android only: the holder's phone needs NFC with card emulation (HCE); iPhones cannot emulate this, and the Phone card screen tells them to use the plastic card. The phone must be **unlocked**, NFC on, and the Phone card screen **open in front** (passes are withdrawn when the app goes to the background, the screen closes, or the person signs out).
- Readers: Chrome on an Android phone (Web NFC) or the Sahyadri Flutter app on Android. Reading the pass in the Flutter app on an iPhone is not supported.
- **PC readers:** the Windows card reader (`windows-reader/`) only sends the PC/SC Get Data command (`FF CA 00 00 00`) and types the UID, so for a phone it types the random ID and the gate desk answers "Unknown card … looks like a phone". It cannot read the pass unless it is extended to send the Type 4 APDUs above (SELECT AID, SELECT `E103`/`E104`, READ BINARY) and type the token instead. A USB reader that types the UID behaves the same way.
- One phone, one pass at a time: if a reader is slow (the person waited more than 60 s on the screen before tapping), the next refresh fixes it; the reader shows "Phone pass expired: open the Phone card screen and tap again".
- Another app on the phone that also emulates an NDEF tag (same AID) may answer instead when the Sahyadri app is not in front; Android may then ask which app to use.

## Staff departments

Staff accounts carry a department, chosen when the account is created (`kind`: `maintenance`, `cleaner`, `shop`, `laundry`). The server enforces what each sees: maintenance gets inventory, cleaning gets waste collection, the tuck shop and laundry staff get only their own service. None of them see the others.
