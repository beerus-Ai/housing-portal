import 'package:nfc_manager/nfc_manager.dart';
import 'package:nfc_manager/nfc_manager_android.dart';
import 'package:nfc_manager/nfc_manager_ios.dart';

import 'nfc_serial.dart';
import 'phone_pass.dart';

/// The card's serial (UID) from a tag read by `nfc_manager` 4: Android gives the tag id, iOS the MIFARE
/// identifier. Same upper-case hex as Web NFC and the server (docs/nfc-api.md). Empty if the tag has none.
String serialFromTag(NfcTag tag) {
  final android = NfcTagAndroid.from(tag)?.id;
  if (android != null && android.isNotEmpty) return hexOf(android);
  final ios = MiFareIos.from(tag)?.identifier;
  if (ios != null && ios.isNotEmpty) return hexOf(ios);
  return '';
}

/// A phone pass carried by the tag (a resident's phone used as a card), else ''. Android reads the NDEF message of a
/// Type 4 tag while discovering it (nfc_manager never sets skipNdefCheck), so the cached message is enough.
String passFromTag(NfcTag tag) {
  final msg = NdefAndroid.from(tag)?.cachedNdefMessage;
  if (msg == null) return '';
  return passFromRecords([for (final r in msg.records) (r.type, r.payload)]);
}

/// What a tap means for the reader: the phone pass if the tag carries one (the phone's own NFC ID is random and changes
/// every tap, so it is ignored), otherwise the card serial.
String cardValueFromTag(NfcTag tag) {
  final pass = passFromTag(tag);
  return pass.isNotEmpty ? pass : serialFromTag(tag);
}

/// Card readers: ISO 14443 (MIFARE, most access cards, and phones emulating a card) and ISO 15693 (vicinity cards).
const cardPolling = {NfcPollingOption.iso14443, NfcPollingOption.iso15693};
