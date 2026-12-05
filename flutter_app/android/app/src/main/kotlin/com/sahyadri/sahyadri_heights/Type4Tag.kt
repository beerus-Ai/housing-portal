package com.sahyadri.sahyadri_heights

/**
 * Minimal read-only NFC Forum Type 4 Tag (mapping version 2.0) for the phone pass (docs/nfc-api.md "Phone as a card").
 * Pure Kotlin, no Android imports, so it can be unit-tested on the JVM. The NDEF file (NLEN + message) is built in Dart
 * (`ndefFile` in lib/phone_pass.dart, unit-tested there) and handed over through the `sahyadri/phone_pass` channel.
 *
 * Flow a reader runs (Android's NDEF check, Chrome Web NFC, the Flutter gate desk):
 *   SELECT the NDEF application (AID D2760000850101), SELECT the CC file E103, READ BINARY it,
 *   SELECT the NDEF file E104, READ BINARY its 2-byte NLEN, READ BINARY the message. Anything else: 6A82 or 6D00.
 *
 * Test vectors (with ndef = 54-byte file for token T, i.e. 00 34 D1 01 30 55 00 "sahyadri:pass/" T):
 *   00 A4 04 00 07 D2 76 00 00 85 01 01 00  -> 90 00          (no pass set: 6A 82)
 *   00 A4 04 00 07 A0 00 00 00 03 10 10 00  -> 6A 82          (any other AID, e.g. a payment app)
 *   00 A4 00 0C 02 E1 03                    -> 90 00          (before the AID was selected: 6A 82)
 *   00 B0 00 00 0F                          -> 00 0F 20 00 7F 00 7F 04 06 E1 04 00 36 00 FF 90 00
 *   00 A4 00 0C 02 E1 04                    -> 90 00
 *   00 B0 00 00 02                          -> 00 34 90 00
 *   00 B0 00 02 34                          -> D1 01 30 55 00 73 61 68 ... (52 bytes) 90 00
 *   00 B0 00 40 01                          -> 6B 00          (offset past the end of the file)
 *   00 A4 00 0C 02 E1 05                    -> 6A 82          (unknown file)
 *   00 D6 00 00 01 00 (UPDATE BINARY)       -> 6D 00          (read only; any other instruction too)
 */
object Type4Tag {
    val NDEF_AID: ByteArray = byteArrayOf(0xD2.toByte(), 0x76, 0x00, 0x00, 0x85.toByte(), 0x01, 0x01)
    val OK: ByteArray = byteArrayOf(0x90.toByte(), 0x00)
    val NOT_FOUND: ByteArray = byteArrayOf(0x6A, 0x82.toByte())
    val INS_NOT_SUPPORTED: ByteArray = byteArrayOf(0x6D, 0x00)
    val WRONG_OFFSET: ByteArray = byteArrayOf(0x6B, 0x00)
    val WRONG_LENGTH: ByteArray = byteArrayOf(0x67, 0x00)
    const val CC_FILE = 0xE103
    const val NDEF_FILE = 0xE104

    /** What has been selected during one reader contact (reset when the reader leaves). */
    class Session {
        var appSelected = false
        var file = 0

        fun reset() {
            appSelected = false
            file = 0
        }
    }

    /** Capability container: 15 bytes, MLe/MLc 127, one NDEF file E104 of [maxSize] bytes, free read, no write. */
    fun capabilityContainer(maxSize: Int): ByteArray = byteArrayOf(
        0x00, 0x0F, // CCLEN
        0x20, // mapping version 2.0
        0x00, 0x7F, // MLe: at most 127 bytes per READ BINARY
        0x00, 0x7F, // MLc
        0x04, 0x06, // NDEF File Control TLV
        0xE1.toByte(), 0x04, // NDEF file id
        ((maxSize shr 8) and 0xFF).toByte(), (maxSize and 0xFF).toByte(), // maximum NDEF file size
        0x00, // read access: granted
        0xFF.toByte(), // write access: none
    )

    /** Answer one command APDU. [ndefFile] is NLEN + message, or null when no phone pass is active (then nothing is served). */
    fun respond(apdu: ByteArray, s: Session, ndefFile: ByteArray?): ByteArray {
        if (apdu.size < 4) return WRONG_LENGTH
        val cla = apdu[0].toInt() and 0xFF
        val ins = apdu[1].toInt() and 0xFF
        val p1 = apdu[2].toInt() and 0xFF
        val p2 = apdu[3].toInt() and 0xFF
        if (cla != 0x00) return INS_NOT_SUPPORTED
        return when (ins) {
            0xA4 -> select(apdu, p1, s, ndefFile)
            0xB0 -> readBinary(apdu, (p1 shl 8) or p2, s, ndefFile)
            else -> INS_NOT_SUPPORTED
        }
    }

    private fun select(apdu: ByteArray, p1: Int, s: Session, ndefFile: ByteArray?): ByteArray {
        if (apdu.size < 5) return WRONG_LENGTH
        val lc = apdu[4].toInt() and 0xFF
        if (apdu.size < 5 + lc) return WRONG_LENGTH
        val data = apdu.copyOfRange(5, 5 + lc)
        if (p1 == 0x04) { // select by name (AID)
            s.reset()
            if (ndefFile == null || !data.contentEquals(NDEF_AID)) return NOT_FOUND
            s.appSelected = true
            return OK
        }
        if (p1 == 0x00 && s.appSelected && lc == 2) { // select by file id
            val fid = ((data[0].toInt() and 0xFF) shl 8) or (data[1].toInt() and 0xFF)
            if (fid == CC_FILE || fid == NDEF_FILE) {
                s.file = fid
                return OK
            }
        }
        return NOT_FOUND
    }

    private fun readBinary(apdu: ByteArray, offset: Int, s: Session, ndefFile: ByteArray?): ByteArray {
        if (!s.appSelected || s.file == 0 || ndefFile == null) return NOT_FOUND
        val content = if (s.file == CC_FILE) capabilityContainer(ndefFile.size) else ndefFile
        val le = if (apdu.size >= 5) (apdu[apdu.size - 1].toInt() and 0xFF).let { if (it == 0) 256 else it } else 256
        if (offset > content.size) return WRONG_OFFSET
        val end = minOf(content.size, offset + le)
        return content.copyOfRange(offset, end) + OK
    }
}
