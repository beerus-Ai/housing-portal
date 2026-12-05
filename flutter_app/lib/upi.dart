import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// UPI for rent (docs/rent-api.md). There is no payment gateway: the tenant's own UPI app moves the money.
/// On Android the app opens a `upi://pay` link with startActivityForResult (MainActivity.kt, channel `sahyadri/upi`);
/// the UPI app returns a response string to us, so the tenant never has to find their way back.
///
/// That response is NOT proof of payment (any app can return any text): it only pre-fills the receipt form.
/// The owner confirms the payment after checking their bank.

/// `upi://pay?pa=..&pn=..&am=..&cu=INR&tn=..`, the same link the server builds (lib/upi-qr.js `upiLink`):
/// amount with 2 decimals, values percent-encoded like JavaScript's encodeURIComponent, '@' kept readable.
String buildUpiLink({required String vpa, required String name, required num amount, required String note}) {
  String enc(String v) => Uri.encodeComponent(v).replaceAll('%40', '@');
  return 'upi://pay?pa=${enc(vpa.trim().toLowerCase())}&pn=${enc(name)}&am=${amount.toStringAsFixed(2)}&cu=INR&tn=${enc(note)}';
}

enum UpiStatus { success, failure, submitted, cancelled, unknown }

/// What a UPI app said when it handed control back. Unverified.
class UpiResult {
  const UpiResult({required this.status, this.txnId, this.txnRef, this.approvalRef, this.responseCode, this.raw = ''});

  final UpiStatus status;
  final String? txnId, txnRef, approvalRef, responseCode;
  final String raw;

  static const cancelled = UpiResult(status: UpiStatus.cancelled);

  /// Best guess for the UTR / UPI reference to pre-fill: a 12-digit bank reference if there is one, else any
  /// 6 to 35 letters or digits. The tenant can correct it.
  String? get reference {
    final all = [approvalRef, txnRef, txnId].whereType<String>().toList();
    for (final v in all) {
      if (RegExp(r'^\d{12}$').hasMatch(v)) return v;
    }
    for (final v in [approvalRef, txnId, txnRef].whereType<String>()) {
      if (RegExp(r'^[A-Za-z0-9]{6,35}$').hasMatch(v)) return v;
    }
    return null;
  }

  /// The value the server stores (as `app_status`, marked unverified).
  String? get appStatus => switch (status) {
        UpiStatus.success => 'success',
        UpiStatus.failure => 'failure',
        UpiStatus.submitted => 'submitted',
        UpiStatus.cancelled => 'cancelled',
        UpiStatus.unknown => null,
      };
}

/// Parses `txnId=..&responseCode=..&Status=SUCCESS&txnRef=..&ApprovalRefNo=..` (key case varies by app; values may
/// be URL-encoded; "null" means empty). An empty or missing response means the tenant came back without paying.
UpiResult parseUpiResponse(String? response) {
  final raw = (response ?? '').trim();
  if (raw.isEmpty) return UpiResult.cancelled;
  final m = <String, String>{};
  for (final part in raw.split('&')) {
    final i = part.indexOf('=');
    if (i < 1) continue;
    final k = part.substring(0, i).trim().toLowerCase();
    var v = part.substring(i + 1).trim();
    try {
      v = Uri.decodeQueryComponent(v);
    } catch (_) {/* keep it as it came */}
    if (v.isEmpty || v.toLowerCase() == 'null' || v.toLowerCase() == 'undefined') continue;
    m.putIfAbsent(k, () => v);
  }
  final s = (m['status'] ?? '').toLowerCase();
  final status = s == 'success'
      ? UpiStatus.success
      : s == 'failure' || s == 'failed'
          ? UpiStatus.failure
          : s == 'submitted' || s == 'pending'
              ? UpiStatus.submitted
              : UpiStatus.unknown;
  return UpiResult(
    status: status,
    txnId: m['txnid'],
    txnRef: m['txnref'],
    approvalRef: m['approvalrefno'] ?? m['approvalref'],
    responseCode: m['responsecode'],
    raw: raw,
  );
}

/// Bridge to MainActivity.kt. Android only; elsewhere [available] is false and the screen shows the QR instead.
class UpiLauncher {
  static const _ch = MethodChannel('sahyadri/upi');
  static bool get android => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// True when at least one installed app handles `upi://pay`.
  static Future<bool> available() async {
    if (!android) return false;
    try {
      return (await _ch.invokeMethod<int>('apps') ?? 0) > 0;
    } catch (_) {
      return false;
    }
  }

  /// Opens the UPI app chooser over our app and waits for the UPI app to hand back. Never throws: a missing UPI app
  /// or a platform error comes back as [UpiStatus.unknown] with the reason in [UpiResult.raw].
  static Future<UpiResult> pay(String link) async {
    if (!android) return const UpiResult(status: UpiStatus.unknown, raw: 'not android');
    try {
      final r = await _ch.invokeMapMethod<String, dynamic>('pay', {'url': link});
      return parseUpiResponse(r?['response'] as String?);
    } on PlatformException catch (e) {
      return UpiResult(status: UpiStatus.unknown, raw: e.code);
    } catch (_) {
      return const UpiResult(status: UpiStatus.unknown, raw: 'error');
    }
  }
}
