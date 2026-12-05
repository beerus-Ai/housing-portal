/// Phone as a card (docs/nfc-api.md "Phone as a card"). Pure functions, no plugins, so they are unit-tested.
///
/// The server issues a short-lived token (`POST /api/me/phone-pass`): `P` + 32 base32 characters. It is never a valid
/// card number (P is not hex). The resident's Android phone emulates an NFC Forum Type 4 tag whose NDEF message is one
/// well-known URI record `sahyadri:pass/<token>`; readers send `{pass: token}` instead of `{serial}`.
library;

import 'dart:convert';
import 'dart:typed_data';

const passUriPrefix = 'sahyadri:pass/';
final _passRe = RegExp(r'^P[A-Z2-7]{32}$');
final _inText = RegExp(r'sahyadri:pass/(P[A-Z2-7]{32})', caseSensitive: false);

/// The token if [v] is a phone pass (case and surrounding spaces ignored), else ''.
String phonePass(String? v) {
  final t = (v ?? '').trim().toUpperCase();
  return _passRe.hasMatch(t) ? t : '';
}

/// The token inside a text such as `sahyadri:pass/P...`, else ''.
String passFromText(String s) {
  final m = _inText.firstMatch(s);
  return m == null ? '' : m.group(1)!.toUpperCase();
}

/// The token from one NDEF record: a well-known URI record (`U`: an identifier-code byte, then the URI), a well-known
/// text record (`T`: status byte with the language length, the language, then the text), or any other record whose
/// payload holds the URI. '' when the record carries no phone pass.
String passFromNdefRecord(List<int> type, List<int> payload) {
  if (payload.isEmpty) return '';
  final t = String.fromCharCodes(type);
  if (t == 'U') return passFromText(utf8.decode(payload.sublist(1), allowMalformed: true));
  if (t == 'T') {
    final start = 1 + (payload[0] & 0x3F);
    return start > payload.length ? '' : passFromText(utf8.decode(payload.sublist(start), allowMalformed: true));
  }
  return passFromText(utf8.decode(payload, allowMalformed: true));
}

/// The first phone pass among NDEF records given as (type, payload) pairs, else ''.
String passFromRecords(Iterable<(List<int>, List<int>)> records) {
  for (final (type, payload) in records) {
    final p = passFromNdefRecord(type, payload);
    if (p.isNotEmpty) return p;
  }
  return '';
}

/// One short NDEF record: MB, ME, SR, TNF well-known (0xD1), type `U`, identifier code 0 (no abbreviation), the URI.
Uint8List ndefMessage(String token) {
  final payload = [0x00, ...utf8.encode('$passUriPrefix$token')];
  return Uint8List.fromList([0xD1, 0x01, payload.length, 0x55, ...payload]);
}

/// The Type 4 NDEF file the phone serves: NLEN (2 bytes, big-endian) then the message. Kotlin's Type4Tag serves these bytes.
Uint8List ndefFile(String token) {
  final m = ndefMessage(token);
  return Uint8List.fromList([(m.length >> 8) & 0xFF, m.length & 0xFF, ...m]);
}

/// Request body for a card reader route: `{pass}` for a phone pass, `{serial}` for a plastic card.
Map<String, dynamic> cardRef(String value) {
  final p = phonePass(value);
  return p.isNotEmpty ? {'pass': p} : {'serial': value};
}
