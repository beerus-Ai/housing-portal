import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sahyadri_heights/api.dart';
import 'package:sahyadri_heights/screens/assign_sheet.dart';
import 'package:sahyadri_heights/screens/emergency.dart';
import 'package:sahyadri_heights/screens/login.dart';
import 'package:sahyadri_heights/screens/new_request.dart';
import 'package:sahyadri_heights/screens/wallet.dart';
import 'package:sahyadri_heights/theme.dart';

/// Server features merged on 2026-12-05: Join with a flat dropdown, duplicate guard, vendor and staff
/// assigned separately (department rule), resident wallet. Synthetic data only.
http.Response jsonRes(Object body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
}

void bigScreen(WidgetTester tester) {
  tester.view.physicalSize = const Size(1080, 2600);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
}

void main() {
  group('registration', () {
    test('registerFlats reads {flats} and register sends the contract body', () async {
      Object? sent;
      final api = Api('http://x', client: MockClient((req) async {
        if (req.url.path == '/api/register/flats') return jsonRes({'flats': ['A-101', 'B-202']});
        expect(req.url.path, '/api/register');
        sent = jsonDecode(req.body);
        return jsonRes({'message': 'Registered. An admin will review your account.', 'email_verification': 'unavailable'}, 201);
      }));
      expect(await api.registerFlats(), ['A-101', 'B-202']);
      final r = await api.register(
          name: 'Test Tenant', email: 'tenant1@sahyadri.test', flat: 'A-101', residentType: 'tenant', password: 'longenough', consent: true);
      expect(r['message'], startsWith('Registered'));
      expect(sent, {
        'name': 'Test Tenant',
        'email': 'tenant1@sahyadri.test',
        'phone': '',
        'flat': 'A-101',
        'resident_type': 'tenant',
        'password': 'longenough',
        'consent': true,
      });
    });

    test('registerFlats copes with an empty or odd answer', () async {
      expect(await Api('http://x', client: MockClient((_) async => jsonRes({'flats': []}))).registerFlats(), isEmpty);
      expect(await Api('http://x', client: MockClient((_) async => jsonRes({}))).registerFlats(), isEmpty);
    });

    test('owners type the flat; tenants and family pick one when there are flats', () {
      expect(flatIsDropdown('owner', ['A-101']), isFalse);
      expect(flatIsDropdown('tenant', ['A-101']), isTrue);
      expect(flatIsDropdown('family', ['A-101']), isTrue);
      expect(flatIsDropdown('tenant', const []), isFalse);
      expect(flatIsDropdown('family', null), isFalse);
    });

    testWidgets('Join: tenant gets the flat dropdown, owner types the flat', (tester) async {
      bigScreen(tester);
      final api = Api('http://x', client: MockClient((req) async => jsonRes({'flats': ['A-101', 'B-202']})));
      await tester.pumpWidget(MaterialApp(theme: buildTheme(), home: LoginScreen(api: api)));
      await tester.tap(find.byKey(const Key('toggleJoin')));
      await settle(tester);
      expect(find.byKey(const Key('join')), findsOneWidget);
      expect(find.byKey(const Key('flat')), findsOneWidget); // owner is the default
      expect(find.byKey(const Key('flatPick')), findsNothing);
      await tester.tap(find.text('Tenant'));
      await settle(tester);
      expect(find.byKey(const Key('flatPick')), findsOneWidget);
      expect(find.byKey(const Key('flat')), findsNothing);
      await tester.tap(find.byKey(const Key('join')));
      await tester.pump();
      expect(find.text('Enter your name, flat and email'), findsOneWidget);
    });
  });

  group('duplicate guard', () {
    test('createRequest and raiseEmergency read duplicate:true', () async {
      final api = Api('http://x', client: MockClient((req) async {
        if (req.url.path == '/api/emergencies') return jsonRes({'id': 3, 'duplicate': true});
        return jsonRes({'id': 41, 'duplicate': true});
      }));
      final r = await api.createRequest(category: 'plumbing', title: 'Leak');
      expect((r.id, r.duplicate), (41, true));
      final e = await api.raiseEmergency('fire', '');
      expect((e.id, e.duplicate), (3, true));
      expect(parseCreated({'id': 9}).duplicate, isFalse);
    });

    test('messages: already reported or already alerted instead of a new success', () {
      expect(requestSentMessage((id: 41, duplicate: true)), startsWith('Already reported: #41 is open from your flat'));
      expect(requestSentMessage((id: 42, duplicate: false)), 'Request #42 sent to the committee');
      expect(emergencySentMessage((id: 3, duplicate: true)), startsWith('Already alerted'));
      expect(emergencySentMessage((id: 4, duplicate: false)), startsWith('Alert sent'));
    });
  });

  group('staff assignment', () {
    final staff = [
      {'id': 1, 'name': 'Cleaner One', 'department': 'cleaning', 'open_jobs': 2, 'on_shift': false},
      {'id': 2, 'name': 'Fixer Two', 'department': 'maintenance', 'open_jobs': 1, 'on_shift': false},
      {'id': 3, 'name': 'Fixer Three', 'department': null, 'open_jobs': 0, 'on_shift': true},
      {'id': 4, 'name': 'Cleaner Four', 'department': 'cleaning', 'open_jobs': 0, 'on_shift': false},
    ];

    test('department rule: housekeeping to cleaning, security to anyone, else maintenance', () {
      expect(staffDept('housekeeping'), 'cleaning');
      expect(staffDept('security'), isNull);
      expect(staffDept('plumbing'), 'maintenance');
      expect(staffFor(staff, 'housekeeping').map((s) => s['id']), [4, 1]);
      expect(staffFor(staff, 'electrical').map((s) => s['id']), [3, 2], reason: 'no department counts as maintenance');
      expect(staffFor(staff, 'security').map((s) => s['id']), [3, 4, 2, 1]);
    });

    test('open job counts and the "Assigned to" line', () {
      expect(openJobs({'open_jobs': 1}), '1 open job');
      expect(openJobs({'open_jobs': 3}), '3 open jobs');
      expect(openJobs({}), '0 open jobs');
      expect(assignedTo({}), 'Nobody yet');
      expect(assignedTo({'vendor_name': 'Aqua Fix', 'assignee_name': 'Fixer Two'}),
          'Aqua Fix (service provider) · Fixer Two (society staff)');
      expect(assignedTo({'assignee_name': 'Fixer Two'}), 'Fixer Two (society staff)');
    });

    test('assign sends vendor_id and staff_id in separate calls', () async {
      final bodies = <Object?>[];
      final api = Api('http://x', client: MockClient((req) async {
        bodies.add(jsonDecode(req.body));
        return jsonRes({'ok': true});
      }));
      await api.assign(5, vendorId: 2);
      await api.assign(5, staffId: 4);
      expect(bodies, [{'vendor_id': 2}, {'staff_id': 4}]);
    });

    test('staff list keeps department from /api/admin/staff', () async {
      final api = Api('http://x', client: MockClient((req) async {
        expect(req.url.path, '/api/admin/staff');
        return jsonRes([{'id': 2, 'name': 'Fixer Two', 'email': 'fixer2@sahyadri.test', 'status': 'approved', 'department': 'maintenance', 'on_shift': false, 'open_jobs': 1}]);
      }));
      final list = await api.staff();
      expect(staffFor(list, 'lift').single['department'], 'maintenance');
    });
  });

  testWidgets('My wallet: balance, wallet desk hint and history', (tester) async {
    bigScreen(tester);
    final api = Api('http://x', client: MockClient((req) async {
      expect(req.url.path, '/api/wallet');
      return jsonRes({
        'flat': 'A-101',
        'balance': 380,
        'tx': [
          {'id': 2, 'amount': -120, 'kind': 'laundry', 'method': null, 'note': null, 'created_at': '2026-12-01 05:00:00'},
          {'id': 1, 'amount': 500, 'kind': 'topup', 'method': 'cash', 'note': null, 'created_at': '2026-11-30 05:00:00'},
        ],
      });
    }));
    await tester.pumpWidget(MaterialApp(theme: buildTheme(), home: WalletScreen(api: api)));
    await settle(tester);
    expect(find.text('₹380'), findsOneWidget);
    expect(find.text(walletDeskHint), findsOneWidget);
    expect(walletDeskHint, 'Deposit cash or UPI at the wallet desk; it shows here once recorded');
    expect(find.text('Top-up (Cash)'), findsOneWidget);
    expect(find.text('+₹500'), findsOneWidget);
    expect(find.text('Laundry'), findsOneWidget);
  });

  testWidgets('My wallet shows the server error for an account without a flat', (tester) async {
    final api = Api('http://x', client: MockClient((_) async => jsonRes({'error': 'Residents with a flat only'}, 403)));
    await tester.pumpWidget(MaterialApp(theme: buildTheme(), home: WalletScreen(api: api)));
    await settle(tester);
    expect(find.text('Residents with a flat only'), findsOneWidget);
  });
}
