import 'package:flutter_test/flutter_test.dart';
import 'package:sahyadri_heights/upi.dart';

void main() {
  group('buildUpiLink', () {
    test('matches the server link: 2 decimals, encoded note and name, @ kept', () {
      expect(
        buildUpiLink(vpa: ' Owner.Demo@okaxis ', name: 'A & B', amount: 18500, note: 'Rent A-101 Nov 2026'),
        'upi://pay?pa=owner.demo@okaxis&pn=A%20%26%20B&am=18500.00&cu=INR&tn=Rent%20A-101%20Nov%202026',
      );
    });

    test('amounts always carry two decimals', () {
      String am(num n) => Uri.parse(buildUpiLink(vpa: 'x@y', name: 'X', amount: n, note: 'n')).queryParameters['am']!;
      expect(am(1), '1.00');
      expect(am(1500.5), '1500.50');
      expect(am(99.999), '100.00');
      expect(am(0.1 + 0.2), '0.30');
    });

    test('a note with symbols cannot break out of its field', () {
      final link = buildUpiLink(vpa: 'x.y@okicici', name: 'Ravi', amount: 10, note: 'Rent & more=1?#');
      final q = Uri.parse(link).queryParameters;
      expect(q['tn'], 'Rent & more=1?#');
      expect(q['pa'], 'x.y@okicici');
      expect(q.keys.toList(), ['pa', 'pn', 'am', 'cu', 'tn']);
    });
  });

  group('parseUpiResponse', () {
    test('success with a 12-digit bank reference', () {
      final r = parseUpiResponse('txnId=AXI1a2b3c4d&responseCode=00&Status=SUCCESS&txnRef=TR998877&ApprovalRefNo=612345678901');
      expect(r.status, UpiStatus.success);
      expect(r.reference, '612345678901');
      expect(r.appStatus, 'success');
      expect(r.responseCode, '00');
    });

    test('keys in any case, URL-encoded values, "null" means empty', () {
      final r = parseUpiResponse('txnid=ICI%2F123456&status=submitted&approvalrefno=null&TXNREF=512345678901');
      expect(r.status, UpiStatus.submitted);
      expect(r.approvalRef, isNull);
      expect(r.txnId, 'ICI/123456');
      expect(r.reference, '512345678901', reason: 'the 12-digit value wins');
    });

    test('no 12-digit value: the first plain reference', () {
      final r = parseUpiResponse('Status=Success&txnId=PAYTM0012AB');
      expect(r.reference, 'PAYTM0012AB');
    });

    test('failure, pending and unknown statuses', () {
      expect(parseUpiResponse('Status=FAILURE&responseCode=ZD').status, UpiStatus.failure);
      expect(parseUpiResponse('Status=FAILED').status, UpiStatus.failure);
      expect(parseUpiResponse('Status=PENDING').status, UpiStatus.submitted);
      expect(parseUpiResponse('responseCode=U16').status, UpiStatus.unknown);
      expect(parseUpiResponse('responseCode=U16').appStatus, isNull);
    });

    test('nothing back means the tenant cancelled', () {
      expect(parseUpiResponse(null).status, UpiStatus.cancelled);
      expect(parseUpiResponse('   ').status, UpiStatus.cancelled);
      expect(parseUpiResponse('').appStatus, 'cancelled');
      expect(parseUpiResponse(null).reference, isNull);
    });

    test('junk does not throw', () {
      expect(parseUpiResponse('%%%=%%&=x&Status').status, UpiStatus.unknown);
      expect(parseUpiResponse('txnId=ab').reference, isNull, reason: 'too short to be a reference');
    });
  });
}
