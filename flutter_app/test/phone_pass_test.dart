import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sahyadri_heights/api.dart';
import 'package:sahyadri_heights/phone_card.dart';
import 'package:sahyadri_heights/phone_pass.dart';
import 'package:sahyadri_heights/screens/counter.dart';
import 'package:sahyadri_heights/screens/phone_card.dart';
import 'package:sahyadri_heights/theme.dart';

/// Phone as a card (docs/nfc-api.md "Phone as a card"). Synthetic tokens only.
const token = 'PABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; // P + 32 base32 characters

typedef Seen = List<(String method, String path, Object? body)>;

Api mockApi(Seen seen, http.Response Function(String method, String path, Object? body) reply) => Api('http://x', client: MockClient((req) async {
      final body = req.body.isEmpty ? null : jsonDecode(req.body);
      seen.add((req.method, req.url.path, body));
      return reply(req.method, req.url.path, body);
    }));

http.Response jsonRes(Object body, [int status = 200]) => http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
}

void main() {
  test('a phone pass is P + 32 base32 characters and never a card number', () {
    expect(token.length, 33);
    expect(phonePass(token), token);
    expect(phonePass(' ${token.toLowerCase()} '), token);
    expect(phonePass('04A1B2C3'), '');
    expect(phonePass('P123'), '');
    expect(phonePass(null), '');
    expect(cardRef(token), {'pass': token});
    expect(cardRef('04A1B2C3'), {'serial': '04A1B2C3'});
  });

  test('the NDEF file the phone serves: NLEN, then one short well-known URI record', () {
    final m = ndefMessage(token);
    expect(m.length, 52);
    expect(m.sublist(0, 5), [0xD1, 0x01, 48, 0x55, 0x00]); // MB ME SR TNF=1, type length 1, payload 48, 'U', no prefix
    expect(utf8.decode(m.sublist(5)), 'sahyadri:pass/$token');
    final f = ndefFile(token);
    expect(f.sublist(0, 2), [0x00, 52]);
    expect(f.length, 54);
    expect(f.sublist(2), m);
  });

  test('a reader finds the pass in URI, text and other records, and nothing in an ordinary tag', () {
    final m = ndefMessage(token);
    expect(passFromNdefRecord([0x55], m.sublist(4)), token);
    // a text record: status byte (language length 2), "en", then the text
    final text = [0x02, ...utf8.encode('en'), ...utf8.encode('sahyadri:pass/${token.toLowerCase()}')];
    expect(passFromNdefRecord(utf8.encode('T'), text), token);
    expect(passFromNdefRecord(utf8.encode('T'), [0x3F]), '', reason: 'language length past the end');
    expect(passFromNdefRecord(utf8.encode('U'), [0x04, ...utf8.encode('example.org')]), '');
    expect(passFromNdefRecord(utf8.encode('U'), []), '');
    expect(passFromRecords([(utf8.encode('U'), [0x04, ...utf8.encode('example.org')]), ([0x55], m.sublist(4))]), token);
    expect(passFromRecords(const []), '');
    expect(passFromText('sahyadri:pass/P123'), '', reason: 'too short');
  });

  testWidgets('phone card: an iPhone or a phone without card emulation is told to use the plastic card', (tester) async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(),
      home: PhoneCardScreen(status: () async => PhoneCardStatus.unsupported, serve: (f, ttl) async {}, clear: () async {}),
    ));
    await settle(tester);
    expect(find.text('This phone cannot act as your card'), findsOneWidget);
    expect(find.textContaining('use your plastic card'), findsOneWidget);
  });

  testWidgets('phone card: fetches a pass and hands the NDEF file to the card emulation; a refusal stops it', (tester) async {
    final seen = <(String, String, Object?)>[];
    var refuse = false;
    final api = mockApi(seen, (m, p, b) {
      if (p == '/api/me/phone-pass') {
        return refuse
            ? http.Response(jsonEncode({'error': 'This card is frozen. Its owner can unfreeze it under Profile > My community card.'}), 403)
            : jsonRes({'token': token, 'expires_at': '2026-12-05T05:31:00.000Z', 'ttl_seconds': 60}, 201);
      }
      return jsonRes({});
    });
    final served = <(Uint8List, Duration)>[];
    var cleared = 0;
    Widget screen() => MaterialApp(
          theme: buildTheme(),
          home: PhoneCardScreen(
            api: api,
            status: () async => const PhoneCardStatus(nfc: true, enabled: true, hce: true),
            serve: (f, ttl) async => served.add((f, ttl)),
            clear: () async => cleared++,
          ),
        );
    await tester.pumpWidget(screen());
    await settle(tester);
    expect(seen.single.$2, '/api/me/phone-pass');
    expect(served.single.$1, ndefFile(token));
    expect(served.single.$2, const Duration(seconds: 60));
    expect(find.text('Phone card is on'), findsOneWidget);
    // 45 s later the next pass is fetched; then the card is frozen and the phone stops
    refuse = true;
    await tester.pump(const Duration(seconds: 45));
    await settle(tester);
    expect(seen.length, 2);
    expect(find.textContaining('frozen'), findsOneWidget);
    expect(cleared, greaterThan(0));
    await tester.pump(const Duration(seconds: 90));
    expect(seen.length, 2, reason: 'no refresh after a refusal');
    await tester.pumpWidget(const SizedBox()); // closing the screen withdraws the pass
    expect(cleared, greaterThan(1));
  });

  testWidgets('a counter that reads a phone pass sends {pass} for the lookup and for the sale', (tester) async {
    tester.view.physicalSize = const Size(1080, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    final seen = <(String, String, Object?)>[];
    final api = mockApi(seen, (m, p, b) {
      if (p == '/api/shop/items') return jsonRes([{'id': 1, 'name': 'Milk', 'category': 'dairy', 'price': 30, 'stock': 5, 'active': true}]);
      if (p == '/api/card/lookup') return jsonRes({'id': 7, 'name': 'Test Resident', 'role': 'resident', 'flat': 'A-101', 'frozen': false, 'wallet': {'balance': 100}});
      if (p == '/api/shop/counter') return jsonRes({'id': 12, 'total': 30, 'payment': 'cash', 'name': 'Test Resident', 'flat': 'A-101'}, 201);
      return jsonRes({});
    });
    await tester.pumpWidget(MaterialApp(theme: buildTheme(), home: CounterScreen(nfc: false, api: api, role: 'shop')));
    await settle(tester);
    final s = tester.state<CounterState>(find.byType(CounterScreen));
    await s.handleSerial(token); // what cardValueFromTag gives for a phone
    await settle(tester);
    expect(seen.last.$3, {'pass': token});
    expect(find.text('Test Resident'), findsOneWidget);
    await tester.tap(find.byKey(const Key('add-1')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('charge')));
    await settle(tester);
    final sale = seen.firstWhere((x) => x.$2 == '/api/shop/counter');
    expect(sale.$3, {'pass': token, 'items': [{'id': 1, 'qty': 1}], 'payment': 'cash'});
  });
}
