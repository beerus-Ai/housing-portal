# Sahyadri Heights: Flutter app

Flutter 3.50 / Dart 3.14 client for the portal API. It uses the same URLs, session cookie and rules as the web app; no server change was needed. Architecture: [product and technology architecture](../docs/architecture/product-and-technology-architecture.md).

## Run
```bash
flutter pub get
flutter test                 # 40 tests: API client, Join, duplicate guard, assign (vendor + staff, department rule), modules, wallet, card counter, IST dates, rupees, menus, error colour, login, gate desk
flutter run                  # phone or emulator
flutter build apk --release  # build/app/outputs/flutter-apk/app-release.apk
# another default server: flutter build apk --release --dart-define=SERVER_URL=https://example.test
```
- Default server: `https://sahyadri-heights.onrender.com`. Change it under **Server settings** on the sign-in screen.
- Local server: emulator `http://10.0.2.2:3000`; USB phone `adb reverse tcp:3000 tcp:3000`, then `http://localhost:3000`.

## What it does
- Bottom navigation by role, required items first: residents and committee (Home, Requests, Notices, More, Profile), staff (Home, My jobs, More, Profile), guard (Home, Gate desk, Profile), IT (Home, Profile).
- More: amenities (book, cancel), maintenance dues (residents see their flat; committee raises bills and records payments), inventory (committee and staff), waste (schedule; residents report a missed pickup; staff and committee log collections), gate pass, My wallet and My card (residents). Home shows a "Society services" row at the bottom. Setting up amenities and the waste schedule stays on the web.
- Screens: sign in and **Join** (Owner, Tenant or Family; owners type the flat, tenants and family pick it from the flats that have an approved owner, `GET /api/register/flats`, or type it when there are none; the committee approves before sign-in works), home, requests, new request with photo, request detail (tracker, messages, history), notices, SOS, gate QR, profile.
- Request detail (committee): assign a **service provider** (vendor) and a **society staff member** separately. Staff follow the department rule (housekeeping -> cleaning, security -> any department, everything else -> maintenance) and show their open job count and whether they are on shift. "Assigned to" shows both names. Once someone is assigned the request moves to the next stage.
- Duplicate guard: when the same flat already has the same request open, or raised the same emergency a moment ago, the server answers `{id, duplicate: true}`. The app says "Already reported: #id is open from your flat" and opens that request, or "Already alerted", instead of a new success message.
- My wallet (More, residents): the flat's balance and history (`GET /api/wallet`). "Deposit cash or UPI at the wallet desk; it shows here once recorded" (no online gateway). Payment is cash, UPI or wallet; credit on the maintenance account was removed on 2026-12-05. The wallet desk itself is web only.

## Get the APK from CI
The workflow `.github/workflows/flutter-apk.yml` (job "Flutter APK (release build)") runs `flutter build apk --release` with the default server `https://sahyadri-heights.onrender.com` on every push to `main` that changes `flutter_app/**`, on pull requests that touch it, and by hand (Actions > Flutter APK > Run workflow, where another server can be entered). Open the run and download the artifact **sahyadri-heights-flutter-apk** (a zip holding `app-release.apk`, kept 30 days), unzip it and install it on the phone (allow installs from unknown sources). With the CLI: `gh run download <run id> -n sahyadri-heights-flutter-apk`. The release build is signed with the debug key (`android/app/build.gradle.kts`), so it is for testing, not the Play Store. APK files are never committed.

## Layout
- `lib/api.dart`: REST client (keeps the `connect.sid` cookie; multipart photo upload).
- `lib/app_state.dart`: signed-in user and stored session; a 401 signs out.
- `lib/theme.dart`: palette from `public/css/tokens.css`, categories and status labels.
- `lib/screens/`: one file per screen; `shell.dart` holds the role-based navigation.

## Status
Checked on an Android emulator against a local server. Not verified: physical phone, iOS, the live server.

Errors are neutral (red only for emergencies). Open: physical phone, iOS and live-server check. Jira: HSP-68, HSP-69 (done), HSP-70.

## Gate desk (NFC cards)
Same as the web gate desk (`public/web-nfc.js`, contract `docs/nfc-api.md`). Guards get a Gate desk tab; the committee opens it from More. The phone reads the card's serial number with `nfc_manager` (the same value Web NFC gives, stored as upper-case hex), so a card registered on the web works in the app and the other way round. A tap checks the holder in or out (staff shifts start and end). **Register a card** opens a full-screen scanner: tap the card, then choose who carries it from a dropdown; an unknown card at the tap screen offers "Register this card". A USB reader on OTG, or typing, goes into the card number box. Android only (iOS needs the NFC entitlement); not yet checked on a phone with real cards.
