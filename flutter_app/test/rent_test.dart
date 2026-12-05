import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:sahyadri_heights/screens/rent.dart';
import 'package:sahyadri_heights/theme.dart';
import 'package:sahyadri_heights/upi.dart';

void main() {
  test('UTR rules match the server (6 to 35 letters or digits, spaces and dashes ignored)', () {
    expect(normaliseUtr('6123 4567-8901'), '612345678901');
    expect(validUtr('6123 4567 8901'), isTrue);
    expect(validUtr('ab12cd'), isTrue);
    expect(validUtr('12-3'), isFalse);
    expect(validUtr('X' * 36), isFalse);
    expect(validUtr('UTR#123456'), isFalse);
  });

  test('who has a Rent screen', () {
    expect(isRentRole({'role': 'resident', 'resident_type': 'tenant', 'flat': 'A-101'}), isTrue);
    expect(isRentRole({'role': 'resident', 'resident_type': 'owner', 'flat': 'A-101'}), isTrue);
    expect(isRentRole({'role': 'resident', 'resident_type': 'family', 'flat': 'A-101'}), isFalse);
    expect(isRentRole({'role': 'admin', 'flat': null}), isFalse);
    expect(isRentRole(null), isFalse);
  });

  Future<void> pumpStep(WidgetTester tester, {UpiResult? upi, PickImage? pick}) async {
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(),
      home: Scaffold(
        body: SingleChildScrollView(
          child: ReceiptStep(
            title: 'Add your receipt',
            upi: upi,
            today: '2026-12-05',
            pickImage: pick,
            onSubmit: (utr, paidOn, receipt, appStatus) async {},
          ),
        ),
      ),
    ));
  }

  testWidgets('receipt step: the UPI app answer pre-fills the UTR; a screenshot is required; then it sends', (tester) async {
    List<Object?>? sent;
    await tester.pumpWidget(MaterialApp(
      theme: buildTheme(),
      home: Scaffold(
        body: SingleChildScrollView(
          child: ReceiptStep(
            title: 'Add your receipt',
            upi: parseUpiResponse('txnId=AXI9&Status=SUCCESS&ApprovalRefNo=612345678901'),
            today: '2026-12-05',
            pickImage: () async => (bytes: <int>[1, 2, 3, 4], name: 'shot.png'),
            onSubmit: (utr, paidOn, receipt, appStatus) async {
              sent = [utr, paidOn, receipt.name, receipt.bytes.length, appStatus];
            },
          ),
        ),
      ),
    ));
    expect(find.byKey(const Key('upi-said')), findsOneWidget);
    expect(find.textContaining('says the payment went through'), findsOneWidget);
    expect(tester.widget<TextField>(find.byKey(const Key('utr'))).controller!.text, '612345678901');
    expect(find.text('Paid on Sat 5 Dec'), findsOneWidget);

    await tester.tap(find.byKey(const Key('send-receipt')));
    await tester.pump();
    expect(find.text('Add a screenshot of the payment'), findsOneWidget);
    expect(sent, isNull);

    await tester.tap(find.byKey(const Key('pick-receipt')));
    await tester.pump();
    expect(find.text('Screenshot added: shot.png'), findsOneWidget);
    await tester.tap(find.byKey(const Key('send-receipt')));
    await tester.pump();
    expect(sent, ['612345678901', '2026-12-05', 'shot.png', 4, 'success']);
  });

  testWidgets('receipt step without the UPI app: a bad UTR is refused before anything is sent', (tester) async {
    await pumpStep(tester, pick: () async => (bytes: <int>[1], name: 'r.jpg'));
    expect(find.byKey(const Key('upi-said')), findsNothing);
    await tester.enterText(find.byKey(const Key('utr')), '12-3');
    await tester.tap(find.byKey(const Key('pick-receipt')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('send-receipt')));
    await tester.pump();
    expect(find.byKey(const Key('receipt-error')), findsOneWidget);
    expect(find.textContaining('6 to 35 letters or digits'), findsOneWidget);
  });

  testWidgets('receipt step: a failed or cancelled UPI payment says so and does not invent a reference', (tester) async {
    await pumpStep(tester, upi: parseUpiResponse('Status=FAILURE&responseCode=ZD'));
    expect(find.textContaining('says the payment failed'), findsOneWidget);
    expect(tester.widget<TextField>(find.byKey(const Key('utr'))).controller!.text, '');
    await pumpStep(tester, upi: parseUpiResponse(null));
    expect(find.textContaining('came back without paying'), findsOneWidget);
  });
}
