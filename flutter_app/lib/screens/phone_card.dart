import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../phone_card.dart';
import '../phone_pass.dart';
import '../theme.dart';

/// "Phone card": this Android phone stands in for the community card (docs/nfc-api.md "Phone as a card"). While the
/// screen is open, the app fetches a 60-second phone pass (`POST /api/me/phone-pass`) every 45 seconds and hands it to
/// the card emulation service (PhonePassService.kt); a reader (gate desk, counter, parcel desk) reads it over NFC.
/// Closing the screen, sending the app to the background or signing out stops it. iPhones and phones without NFC
/// card emulation get a note to use the plastic card.
class PhoneCardScreen extends StatefulWidget {
  const PhoneCardScreen({super.key, this.api, this.status, this.serve, this.clear});

  /// Tests pass a mock backend and fake the native side; the app uses the signed-in session and PhoneCard.
  final Api? api;
  final Future<PhoneCardStatus> Function()? status;
  final Future<void> Function(Uint8List ndefFile, Duration ttl)? serve;
  final Future<void> Function()? clear;
  @override
  State<PhoneCardScreen> createState() => PhoneCardState();
}

class PhoneCardState extends State<PhoneCardScreen> with WidgetsBindingObserver {
  static const refreshEvery = Duration(seconds: 45);
  PhoneCardStatus? support; // null while checking
  DateTime? liveUntil; // when the current pass stops working (phone clock)
  String err = '';
  bool stopped = false; // a refusal (no card, frozen): no more refreshes until the screen is opened again
  Timer? _timer;

  Future<T> _run<T>(Future<T> Function(Api a) f) => widget.api != null ? f(widget.api!) : app.run(f);
  bool get active => liveUntil != null && DateTime.now().isBefore(liveUntil!);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _clear();
    super.dispose();
  }

  Future<void> _clear() => (widget.clear ?? PhoneCard.clear)();

  // Foreground only: in the background the pass is withdrawn; back in front, a fresh one is fetched.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _start();
    } else if (state == AppLifecycleState.paused || state == AppLifecycleState.hidden) {
      _timer?.cancel();
      _timer = null;
      _clear();
      if (mounted) setState(() => liveUntil = null);
    }
  }

  Future<void> _start() async {
    final s = await (widget.status ?? PhoneCard.status)();
    if (!mounted) return;
    setState(() => support = s);
    if (!s.supported || !s.enabled || stopped) return;
    await refresh();
    _timer?.cancel();
    _timer = Timer.periodic(refreshEvery, (_) => refresh());
  }

  Future<void> refresh() async {
    if (stopped) return;
    try {
      final r = await _run((a) => a.phonePass());
      final token = phonePass('${r['token'] ?? ''}');
      if (token.isEmpty) throw ApiException(500, 'The server sent no phone pass');
      final ttl = Duration(seconds: (r['ttl_seconds'] as num?)?.toInt() ?? 60);
      await (widget.serve ?? PhoneCard.set)(ndefFile(token), ttl);
      if (mounted) setState(() { liveUntil = DateTime.now().add(ttl); err = ''; });
    } on ApiException catch (e) {
      if (e.status == 409 || e.status == 403) {
        stopped = true; // no active card, or it is frozen
        _timer?.cancel();
      }
      await _clear();
      if (mounted) setState(() { liveUntil = null; err = e.message; });
    } catch (e) {
      await _clear();
      if (mounted) setState(() { liveUntil = null; err = 'Could not turn on the phone card: $e'; });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = support;
    final (IconData icon, String title, String sub) = s == null
        ? (Icons.contactless_outlined, 'Checking this phone…', '')
        : !s.supported
            ? (Icons.credit_card_off_outlined, 'This phone cannot act as your card',
                'Phone cards need an Android phone with NFC card emulation. On an iPhone, or a phone without NFC, use your plastic card.')
            : !s.enabled
                ? (Icons.nfc, 'Turn on NFC', 'Switch on NFC in the phone settings, then come back to this screen.')
                : err.isNotEmpty
                    ? (Icons.cancel_outlined, err, 'Use your plastic card for now.')
                    : active
                        ? (Icons.contactless, 'Phone card is on', 'Hold the back of this phone to the reader at the gate, the tuck shop, laundry or the parcel desk.')
                        : (Icons.contactless_outlined, 'Turning on…', '');
    return Scaffold(
      appBar: AppBar(title: const Text('Phone card')),
      body: ListView(padding: const EdgeInsets.all(24), children: [
        Center(
          child: CircleAvatar(
            radius: 72,
            backgroundColor: active ? const Color(0xFFE3F5EC) : Palette.accent100,
            child: Icon(icon, size: 72, color: active ? const Color(0xFF12402C) : Palette.accent700),
          ),
        ),
        const SizedBox(height: 16),
        Text(title, key: const Key('phoneCardTitle'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
        const SizedBox(height: 8),
        if (sub.isNotEmpty) Text(sub, textAlign: TextAlign.center, style: const TextStyle(color: Colors.black54)),
        if (s != null && s.supported && s.enabled && err.isNotEmpty && !stopped) ...[
          const SizedBox(height: 12),
          Center(child: FilledButton.icon(onPressed: refresh, icon: const Icon(Icons.refresh), label: const Text('Try again'))),
        ],
        const SizedBox(height: 24),
        const Card(
          child: Padding(
            padding: EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('How it works', style: TextStyle(fontWeight: FontWeight.w700)),
              SizedBox(height: 8),
              Text('• Keep this screen open, the phone unlocked and NFC on.'),
              Text('• The phone shows a new one-time pass every 45 seconds. Each pass works for one tap at one desk.'),
              Text('• It works exactly like your plastic card: check in and out, pay from your wallet, collect parcels.'),
              Text('• Freezing your card stops the phone card too.'),
              Text('• Android only. Readers: the Sahyadri app or Chrome on an Android phone. A PC card reader cannot read it.'),
            ]),
          ),
        ),
      ]),
    );
  }
}
