import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../card_wallet.dart';
import '../modules_util.dart';
import '../theme.dart';

/// Where money comes from: there is no online gateway, deposits are recorded by the wallet desk.
const walletDeskHint = 'Deposit cash or UPI at the wallet desk; it shows here once recorded';

/// Resident "My wallet": the flat's prepaid balance and its history (`GET /api/wallet`, docs/card-wallet-api.md).
class WalletScreen extends StatefulWidget {
  const WalletScreen({super.key, this.api});

  /// Tests pass a client with a mock backend; the app uses the signed-in session.
  final Api? api;
  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  Map<String, dynamic>? _wallet;
  String _err = '';
  bool _loading = true;

  Future<T> _run<T>(Future<T> Function(Api a) f) => widget.api != null ? f(widget.api!) : app.run(f);

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final w = await _run((a) => a.wallet());
      if (!mounted) return;
      setState(() {
        _wallet = w;
        _err = '';
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _err = '$e';
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final w = _wallet;
    final tx = (w?['tx'] as List?) ?? const [];
    return Scaffold(
      appBar: AppBar(title: const Text('My wallet')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_err.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(_err, key: const Key('walletError'), style: const TextStyle(color: Palette.errorText, fontWeight: FontWeight.w600)),
            ),
          if (w != null) ...[
            Card(
              color: Palette.accent700,
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(w['flat'] == null ? 'Wallet' : 'Wallet · Flat ${w['flat']}',
                      style: const TextStyle(color: Colors.white70, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 6),
                  Text(rupees(asNum(w['balance'])),
                      key: const Key('walletBalance'),
                      style: const TextStyle(color: Colors.white, fontSize: 36, fontWeight: FontWeight.w800)),
                  const SizedBox(height: 4),
                  const Text('Shared by your flat. Pay at the tuck shop and laundry with your card.',
                      style: TextStyle(color: Colors.white70)),
                ]),
              ),
            ),
            const SizedBox(height: 8),
            const ListTile(
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.savings_outlined, color: Palette.accent700),
              title: Text(walletDeskHint),
            ),
            const SizedBox(height: 12),
            const Text('History', style: sectionStyle),
            if (tx.isEmpty)
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text('No wallet activity yet.', style: TextStyle(color: Colors.black54))),
            for (final t in tx)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(cardIcon('${t['kind']}'), color: Palette.accent700),
                title: Text(walletTxLabel(t as Map)),
                subtitle: Text([
                  if (t['note'] != null && '${t['note']}'.isNotEmpty) '${t['note']}',
                  shortDate(t['created_at'] as String?),
                ].join(' · ')),
                trailing: Text(signedRupees(asNum(t['amount'])), style: const TextStyle(fontWeight: FontWeight.w700)),
              ),
          ],
        ]),
      ),
    );
  }
}
