package com.sahyadri.sahyadri_heights

import android.content.ComponentName
import android.content.pm.PackageManager
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    // Phone as a card (docs/nfc-api.md): Dart hands the current pass to PhonePassService through this channel.
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "sahyadri/phone_pass").setMethodCallHandler { call, result ->
            when (call.method) {
                "status" -> result.success(status())
                "set" -> {
                    val ndef = call.argument<ByteArray>("ndef")
                    val ttl = call.argument<Number>("ttl_ms")?.toLong() ?: 0L
                    if (ndef == null || ndef.isEmpty() || ttl <= 0L) {
                        result.error("bad_args", "ndef and ttl_ms are required", null)
                    } else {
                        PhonePassStore.set(ndef, ttl)
                        result.success(true)
                    }
                }
                "clear" -> {
                    PhonePassStore.clear()
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun hasHce(): Boolean = packageManager.hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION)

    private fun status(): Map<String, Boolean> {
        val adapter = NfcAdapter.getDefaultAdapter(this)
        return mapOf("nfc" to (adapter != null), "enabled" to (adapter?.isEnabled == true), "hce" to hasHce())
    }

    // While the app is in front, prefer our service for the NDEF AID, so another app that also emulates an NDEF tag
    // does not answer instead (Android would otherwise ask the user to choose).
    override fun onResume() {
        super.onResume()
        preferred(true)
    }

    override fun onPause() {
        preferred(false)
        super.onPause()
    }

    private fun preferred(on: Boolean) {
        try {
            val adapter = NfcAdapter.getDefaultAdapter(this) ?: return
            if (!hasHce()) return
            val ce = CardEmulation.getInstance(adapter)
            if (on) ce.setPreferredService(this, ComponentName(this, PhonePassService::class.java)) else ce.unsetPreferredService(this)
        } catch (e: Exception) {
            // no NFC service on this device: nothing to prefer
        }
    }
}
