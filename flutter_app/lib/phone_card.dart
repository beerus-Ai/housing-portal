import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Bridge to the Android host card emulation (PhonePassService.kt, docs/nfc-api.md "Phone as a card").
/// iOS has no card emulation for this, so every call is a no-op there and [status] says unsupported.
class PhoneCardStatus {
  const PhoneCardStatus({required this.nfc, required this.enabled, required this.hce});

  /// The phone has NFC, it is switched on, and it can emulate a card (HCE).
  final bool nfc, enabled, hce;
  bool get supported => nfc && hce;
  static const unsupported = PhoneCardStatus(nfc: false, enabled: false, hce: false);
}

class PhoneCard {
  static const _ch = MethodChannel('sahyadri/phone_pass');
  static bool get _android => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static Future<PhoneCardStatus> status() async {
    if (!_android) return PhoneCardStatus.unsupported;
    try {
      final m = await _ch.invokeMapMethod<String, dynamic>('status');
      if (m == null) return PhoneCardStatus.unsupported;
      return PhoneCardStatus(nfc: m['nfc'] == true, enabled: m['enabled'] == true, hce: m['hce'] == true);
    } catch (_) {
      return PhoneCardStatus.unsupported; // no native side (tests, other platforms)
    }
  }

  /// Serve [ndefFile] (see `ndefFile` in phone_pass.dart) for [ttl]; the native side stops serving it after that.
  static Future<void> set(Uint8List ndefFile, Duration ttl) async {
    if (!_android) return;
    await _ch.invokeMethod<bool>('set', {'ndef': ndefFile, 'ttl_ms': ttl.inMilliseconds});
  }

  /// Stop serving the pass (screen closed, signed out). Never throws.
  static Future<void> clear() async {
    if (!_android) return;
    try {
      await _ch.invokeMethod<bool>('clear');
    } catch (_) {/* no native side */}
  }
}
