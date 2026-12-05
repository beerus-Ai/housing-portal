package com.sahyadri.sahyadri_heights

import android.nfc.cardemulation.HostApduService
import android.os.Bundle

/**
 * The current phone pass, in memory only (never written to disk): the NDEF file Dart built for the token and when it stops
 * being served. It dies with the app process, and Dart clears it when the Phone card screen closes and on sign-out.
 */
object PhonePassStore {
    @Volatile private var file: ByteArray? = null
    @Volatile private var until = 0L

    fun set(ndefFile: ByteArray, ttlMs: Long) {
        file = ndefFile.copyOf()
        until = System.currentTimeMillis() + ttlMs
    }

    fun clear() {
        file = null
        until = 0L
    }

    /** The NDEF file while the pass is live, else null (then the tag answers 6A82 and readers see no NDEF). */
    fun current(): ByteArray? = if (System.currentTimeMillis() < until) file else null
}

/**
 * Host card emulation of a read-only Type 4 NDEF tag carrying the phone pass (res/xml/apduservice.xml: AID D2760000850101,
 * category other, requireDeviceUnlock). Android routes the reader's APDUs here while the phone is unlocked and NFC is on.
 */
class PhonePassService : HostApduService() {
    private val session = Type4Tag.Session()

    override fun processCommandApdu(commandApdu: ByteArray?, extras: Bundle?): ByteArray {
        if (commandApdu == null) return Type4Tag.NOT_FOUND
        return Type4Tag.respond(commandApdu, session, PhonePassStore.current())
    }

    override fun onDeactivated(reason: Int) {
        session.reset()
    }
}
