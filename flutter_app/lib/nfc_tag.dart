import 'package:nfc_manager/nfc_manager.dart';
import 'package:nfc_manager/nfc_manager_android.dart';
import 'package:nfc_manager/nfc_manager_ios.dart';

import 'nfc_serial.dart';

/// The card's serial (UID) from a tag read by `nfc_manager` 4: Android gives the tag id, iOS the MIFARE
/// identifier. Same upper-case hex as Web NFC and the server (docs/nfc-api.md). Empty if the tag has none.
String serialFromTag(NfcTag tag) {
  final android = NfcTagAndroid.from(tag)?.id;
  if (android != null && android.isNotEmpty) return hexOf(android);
  final ios = MiFareIos.from(tag)?.identifier;
  if (ios != null && ios.isNotEmpty) return hexOf(ios);
  return '';
}

/// Card readers: ISO 14443 (MIFARE, most access cards) and ISO 15693 (vicinity cards).
const cardPolling = {NfcPollingOption.iso14443, NfcPollingOption.iso15693};
