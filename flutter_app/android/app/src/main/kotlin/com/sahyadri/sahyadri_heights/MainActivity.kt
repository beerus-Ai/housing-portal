package com.sahyadri.sahyadri_heights

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.nfc.NfcAdapter
import android.nfc.cardemulation.CardEmulation
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    // Rent over UPI (docs/rent-api.md): the Dart call waiting for the UPI app to hand back (one at a time).
    private var pendingUpi: MethodChannel.Result? = null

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
        // Rent over UPI: open upi://pay with startActivityForResult, so the UPI app (Google Pay, PhonePe, Paytm, BHIM)
        // returns to us with its response string. That string is unverified; Dart only pre-fills the receipt form.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "sahyadri/upi").setMethodCallHandler { call, result ->
            when (call.method) {
                "apps" -> result.success(upiApps())
                "pay" -> {
                    val url = call.argument<String>("url")
                    if (url == null || !url.startsWith("upi://pay?")) {
                        result.error("bad_args", "a upi://pay link is required", null)
                    } else if (pendingUpi != null) {
                        result.error("busy", "a UPI payment is already open", null)
                    } else {
                        val pay = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                        try {
                            pendingUpi = result
                            startActivityForResult(Intent.createChooser(pay, "Pay rent with"), UPI_REQUEST)
                        } catch (e: ActivityNotFoundException) {
                            pendingUpi = null
                            result.error("no_upi_app", "no UPI app is installed", null)
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun upiApps(): Int = try {
        packageManager.queryIntentActivities(Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay")), 0).size
    } catch (e: Exception) {
        0
    }

    // Plugins (image_picker) also receive activity results through super; only our request code is handled here.
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != UPI_REQUEST) return
        val waiting = pendingUpi ?: return
        pendingUpi = null
        waiting.success(mapOf("resultCode" to resultCode, "ok" to (resultCode == Activity.RESULT_OK), "response" to upiResponse(data)))
    }

    // Most UPI apps put "txnId=..&responseCode=..&Status=..&txnRef=.." in the "response" extra; a few send the
    // fields as separate extras, which are joined into the same form here.
    @Suppress("DEPRECATION") // Bundle.get(key): the UPI apps send strings or numbers
    private fun upiResponse(data: Intent?): String? {
        if (data == null) return null
        data.getStringExtra("response")?.let { if (it.isNotBlank()) return it }
        val extras = data.extras ?: return null
        val keys = listOf("txnId", "responseCode", "Status", "status", "txnRef", "ApprovalRefNo")
        val parts = keys.mapNotNull { k -> extras.get(k)?.toString()?.takeIf { it.isNotBlank() }?.let { "$k=$it" } }
        return if (parts.isEmpty()) null else parts.joinToString("&")
    }

    companion object {
        private const val UPI_REQUEST = 4207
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
