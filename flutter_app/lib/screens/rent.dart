import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../api.dart';
import '../app_state.dart';
import '../modules_util.dart';
import '../rent_api.dart';
import '../theme.dart';
import '../upi.dart';

/// Owners and tenants have a Rent screen (docs/rent-api.md).
bool isRentRole(Map<String, dynamic>? u) =>
    u != null && u['role'] == 'resident' && (u['flat'] ?? '').toString().isNotEmpty && (u['resident_type'] == 'owner' || u['resident_type'] == 'tenant');

/// A picked image: bytes and a file name (the name decides the content type).
typedef PickedImage = ({List<int> bytes, String name});
typedef PickImage = Future<PickedImage?> Function();

Future<PickedImage?> pickFromGallery({double? maxWidth, int? quality}) async {
  final f = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: maxWidth, imageQuality: quality);
  if (f == null) return null;
  return (bytes: await f.readAsBytes(), name: f.name.isEmpty ? 'image.jpg' : f.name);
}

/// "6123 4567-8901" -> "612345678901". Valid when 6 to 35 letters or digits remain (the server's rule).
String normaliseUtr(String v) => v.replaceAll(RegExp(r'[\s-]'), '').toUpperCase();
bool validUtr(String v) => RegExp(r'^[A-Z0-9]{6,35}$').hasMatch(normaliseUtr(v));

/// What the UPI app said, in plain words (never treated as proof).
String upiMessage(UpiResult r) => switch (r.status) {
      UpiStatus.success => 'Your UPI app says the payment went through. We filled in its reference: check it against the app, then add a screenshot.',
      UpiStatus.submitted => 'Your UPI app says the payment is pending. Add the receipt once it shows as paid.',
      UpiStatus.failure => 'Your UPI app says the payment failed. If money left your account, add the receipt anyway.',
      UpiStatus.cancelled => 'You came back without paying. Pay again, or add the receipt if you paid another way.',
      UpiStatus.unknown => 'Add the reference from your UPI app and a screenshot.',
    };

/// The receipt step, on the same screen as paying: UTR / UPI reference, paid-on date, a screenshot.
class ReceiptStep extends StatefulWidget {
  const ReceiptStep({
    super.key,
    required this.title,
    required this.onSubmit,
    this.upi,
    this.pickImage,
    this.onCancel,
    this.today,
  });

  final String title;
  final UpiResult? upi;
  final Future<void> Function(String utr, String paidOn, PickedImage receipt, String? appStatus) onSubmit;
  final PickImage? pickImage;
  final VoidCallback? onCancel;

  /// IST date for "Paid on" (tests fix it).
  final String? today;

  @override
  State<ReceiptStep> createState() => _ReceiptStepState();
}

class _ReceiptStepState extends State<ReceiptStep> {
  late final TextEditingController _utr = TextEditingController(text: widget.upi?.reference ?? '');
  late String _paidOn = widget.today ?? istToday();
  PickedImage? _receipt;
  String _err = '';
  bool _busy = false;

  @override
  void dispose() {
    _utr.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final p = await (widget.pickImage ?? () => pickFromGallery(maxWidth: 1600, quality: 85))();
    if (p == null || !mounted) return;
    if (p.bytes.length > 5 * 1024 * 1024) {
      setState(() => _err = 'That screenshot is larger than 5 MB');
      return;
    }
    setState(() {
      _receipt = p;
      _err = '';
    });
  }

  Future<void> _date() async {
    final today = widget.today ?? istToday();
    final cur = DateTime.parse(_paidOn);
    final last = DateTime.parse(today);
    final d = await showDatePicker(context: context, initialDate: cur.isAfter(last) ? last : cur, firstDate: last.subtract(const Duration(days: 120)), lastDate: last);
    if (d != null && mounted) setState(() => _paidOn = ymd(d));
  }

  Future<void> _send() async {
    if (!validUtr(_utr.text)) {
      setState(() => _err = 'Type the UTR / UPI reference: 6 to 35 letters or digits (usually 12 digits)');
      return;
    }
    final r = _receipt;
    if (r == null) {
      setState(() => _err = 'Add a screenshot of the payment');
      return;
    }
    setState(() {
      _busy = true;
      _err = '';
    });
    try {
      await widget.onSubmit(normaliseUtr(_utr.text), _paidOn, r, widget.upi?.appStatus);
    } catch (e) {
      if (mounted) setState(() => _err = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final upi = widget.upi;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(widget.title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
      const SizedBox(height: 6),
      if (upi != null)
        Container(
          key: const Key('upi-said'),
          padding: const EdgeInsets.all(12),
          margin: const EdgeInsets.only(bottom: 10),
          decoration: BoxDecoration(color: Palette.accent100, borderRadius: BorderRadius.circular(12)),
          child: Text(upiMessage(upi)),
        )
      else
        const Padding(
          padding: EdgeInsets.only(bottom: 10),
          child: Text('Copy the UTR or UPI reference from the success screen of your UPI app, and add a screenshot.',
              style: TextStyle(color: Colors.black54)),
        ),
      TextField(
        key: const Key('utr'),
        controller: _utr,
        textCapitalization: TextCapitalization.characters,
        decoration: const InputDecoration(labelText: 'UTR / UPI reference', hintText: 'e.g. 612345678901'),
      ),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        key: const Key('paid-on'),
        onPressed: _busy ? null : _date,
        icon: const Icon(Icons.event_outlined),
        label: Text('Paid on ${dayLabel(_paidOn)}'),
      ),
      const SizedBox(height: 10),
      OutlinedButton.icon(
        key: const Key('pick-receipt'),
        onPressed: _busy ? null : _pick,
        icon: Icon(_receipt == null ? Icons.add_photo_alternate_outlined : Icons.check_circle_outline),
        label: Text(_receipt == null ? 'Add the screenshot' : 'Screenshot added: ${_receipt!.name}'),
      ),
      if (_err.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text(_err, key: const Key('receipt-error'), style: const TextStyle(color: Palette.errorText, fontWeight: FontWeight.w600)),
        ),
      const SizedBox(height: 12),
      FilledButton.icon(
        key: const Key('send-receipt'),
        onPressed: _busy ? null : _send,
        icon: const Icon(Icons.send_outlined),
        label: Text(_busy ? 'Sending…' : 'Send to the owner'),
      ),
      if (widget.onCancel != null) TextButton(onPressed: _busy ? null : widget.onCancel, child: const Text('Back to paying')),
    ]);
  }
}

String _billTag(Map? b) {
  if (b == null) return '';
  if (b['status'] == 'paid') return 'Paid';
  if (b['status'] == 'submitted') return 'Waiting for the owner';
  return b['overdue'] == true ? 'Overdue' : 'Due';
}

Widget _chip(Map? b) => b == null
    ? const SizedBox.shrink()
    : Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(color: b['overdue'] == true ? Palette.emRedBg : Palette.accent100, borderRadius: BorderRadius.circular(999)),
        child: Text(_billTag(b), style: const TextStyle(color: Palette.accent700, fontWeight: FontWeight.w600, fontSize: 13)),
      );

/// Rent: the tenant pays (QR + UPI app, then the receipt on the same screen); the owner sets the UPI ID and confirms.
class RentScreen extends StatefulWidget {
  const RentScreen({super.key, this.rentApi});

  final RentApi? rentApi;
  @override
  State<RentScreen> createState() => _RentScreenState();
}

class _RentScreenState extends State<RentScreen> with WidgetsBindingObserver {
  late final RentApi _api = widget.rentApi ?? RentApi(app.api);
  Map<String, dynamic>? _d;
  String _err = '';
  bool _loading = true;
  bool _upiApps = false;
  int? _receiptFor;
  UpiResult? _upi;
  bool _launched = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
    UpiLauncher.available().then((v) {
      if (mounted) setState(() => _upiApps = v);
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  // Back from a UPI app that did not hand a result back: open the receipt step anyway.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _launched && _receiptFor == null) {
      final cur = (_d?['current'] as Map?);
      if (cur != null && cur['status'] == 'due') setState(() => _receiptFor = cur['id'] as int);
    }
  }

  Future<T> _call<T>(Future<T> Function() f) async {
    try {
      return await f();
    } on ApiException catch (e) {
      if (e.status == 401) await app.expired();
      rethrow;
    }
  }

  Future<void> _load() async {
    try {
      final d = await _call(() => _api.page());
      if (!mounted) return;
      setState(() {
        _d = d;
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

  Future<void> _do(Future<void> Function() f, String done) async {
    try {
      await _call(f);
      if (mounted) toast(context, done);
      await _load();
    } catch (e) {
      if (mounted) toast(context, '$e', error: true);
    }
  }

  // ---------------------------------------------------------------- tenant
  Future<void> _payWithApp(Map b, String link) async {
    setState(() {
      _launched = true;
      _upi = null;
    });
    final r = await UpiLauncher.pay(link);
    if (!mounted) return;
    setState(() {
      _launched = false;
      _upi = r;
      _receiptFor = b['id'] as int;
    });
  }

  Widget _kv(String k, String? v) => v == null || v.isEmpty
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(children: [
            Expanded(child: Text(k, style: const TextStyle(color: Colors.black54))),
            Flexible(child: Text(v, textAlign: TextAlign.right, style: const TextStyle(fontWeight: FontWeight.w600))),
          ]),
        );

  Widget _receiptImage(String? url) => url == null
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.only(top: 8),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: Image.network(_api.absolute(url).toString(), headers: _api.imageHeaders, height: 260, fit: BoxFit.contain,
                errorBuilder: (_, __, ___) => const Text('The receipt image could not be loaded', style: TextStyle(color: Colors.black54))),
          ),
        );

  Widget _payCard(Map<String, dynamic> d) {
    final terms = d['terms'] as Map?;
    final b = d['current'] as Map?;
    final p = d['payee'] as Map?;
    if (terms == null || terms['rent_amount'] == null) {
      return const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('Your rent is not set up yet. The flat owner or the committee adds the amount and the due day to your lease.')));
    }
    if (b == null) return const Card(child: Padding(padding: EdgeInsets.all(16), child: Text('No rent is due yet.')));
    final head = Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('Rent for ${b['month']} · flat ${b['flat']}', style: const TextStyle(color: Colors.black54)),
          Text(rupees(b['amount'] as num?), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800)),
          Text('Due ${dayLabel('${b['due_date']}')}${p != null ? ' · to ${p['payee_name']}' : ''}', style: const TextStyle(color: Colors.black54)),
        ]),
      ),
      _chip(b),
    ]);
    final children = <Widget>[head];
    if (b['status'] == 'paid') {
      children.add(Text('${b['month']} was confirmed by ${b['confirmed_by_name'] ?? 'the owner'}. Next rent is due on day ${terms['rent_due_day']}.'));
    } else if (b['status'] == 'submitted') {
      children
        ..add(const Text('Sent. The owner checks their bank and confirms it; you will get a notification.'))
        ..add(_kv('UTR / reference', b['utr'] as String?))
        ..add(_kv('Paid on', b['paid_on'] == null ? null : dayLabel('${b['paid_on']}')))
        ..add(_receiptImage(b['receipt_url'] as String?));
    } else if (p == null) {
      children.add(const Text('The flat owner has not added a UPI ID yet. You will be notified when they do.'));
    } else if (_receiptFor == b['id']) {
      children.add(ReceiptStep(
        title: 'Add your receipt',
        upi: _upi,
        onCancel: () => setState(() {
          _receiptFor = null;
          _upi = null;
        }),
        onSubmit: (utr, paidOn, receipt, appStatus) async {
          await _call(() => _api.submit(b['id'] as int, utr: utr, paidOn: paidOn, receipt: receipt.bytes, receiptName: receipt.name, appStatus: appStatus));
          if (!mounted) return;
          setState(() {
            _receiptFor = null;
            _upi = null;
          });
          toast(context, 'Sent. The owner will confirm it.');
          await _load();
        },
      ));
    } else {
      final link = buildUpiLink(vpa: '${p['vpa']}', name: '${p['payee_name']}', amount: b['amount'] as num, note: '${b['note']}');
      if (b['reject_reason'] != null) {
        children.add(Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(color: Palette.accent100, borderRadius: BorderRadius.circular(12)),
          child: Text('The owner could not confirm your last attempt: ${b['reject_reason']}. Please check and send it again.'),
        ));
      }
      if (_upiApps) {
        children.add(FilledButton.icon(
          key: const Key('pay-upi'),
          onPressed: () => _payWithApp(b, link),
          icon: const Icon(Icons.account_balance_wallet_outlined),
          label: Text('Pay ${rupees(b['amount'] as num?)} with a UPI app'),
        ));
      }
      children
        ..add(Center(child: QrImageView(data: link, size: 200, backgroundColor: Colors.white)))
        ..add(Center(
            child: Text(_upiApps ? 'Or scan with another phone' : 'Scan this QR with a UPI app on another phone',
                style: const TextStyle(color: Colors.black54))))
        ..add(_kv('Pay to', '${p['payee_name']}'))
        ..add(_kv('UPI ID', '${p['vpa']}'))
        ..add(_kv('Note', '${b['note']}'))
        ..add(OutlinedButton.icon(
          key: const Key('have-paid'),
          onPressed: () => setState(() {
            _receiptFor = b['id'] as int;
            _upi = null;
          }),
          icon: const Icon(Icons.receipt_long_outlined),
          label: const Text('I have paid: add the receipt'),
        ));
    }
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final w in children) ...[w, const SizedBox(height: 10)],
        ]),
      ),
    );
  }

  Widget _historyRow(Map b) => ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text('${b['month']} · ${rupees(b['amount'] as num?)}', style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: Text(b['status'] == 'paid'
            ? 'UTR ${b['utr']} · confirmed by ${b['confirmed_by_name'] ?? 'the owner'} ${shortDate(b['confirmed_at'] as String?)}'
            : b['status'] == 'submitted'
                ? 'UTR ${b['utr']} · sent ${shortDate(b['submitted_at'] as String?)}'
                : 'Due ${dayLabel('${b['due_date']}')}'),
        trailing: _chip(b),
        onTap: b['receipt_url'] == null
            ? null
            : () => showDialog<void>(
                context: context,
                builder: (_) => AlertDialog(
                  title: Text('Receipt for ${b['month']}'),
                  content: Column(mainAxisSize: MainAxisSize.min, children: [
                    _kv('Amount', rupees(b['amount'] as num?)),
                    _kv('UTR', b['utr'] as String?),
                    _kv('Paid on', b['paid_on'] == null ? null : dayLabel('${b['paid_on']}')),
                    _kv('Confirmed by', b['confirmed_by_name'] as String?),
                    _receiptImage(b['receipt_url'] as String?),
                  ]),
                  actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close'))],
                ),
              ),
      );

  List<Widget> _tenant(Map<String, dynamic> d) {
    final bills = (d['bills'] as List?) ?? const [];
    return [
      _payCard(d),
      if (bills.isNotEmpty) ...[
        const SizedBox(height: 16),
        const Text('History', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        for (final b in bills) _historyRow(b as Map),
      ],
      const SizedBox(height: 12),
      const Text('The app never sees your bank. Money moves in your UPI app; the owner confirms when it reaches them.',
          style: TextStyle(color: Colors.black54, fontSize: 13)),
    ];
  }

  // ---------------------------------------------------------------- owner
  Future<void> _editPayee(Map? p) async {
    final vpa = TextEditingController(text: p?['vpa'] as String? ?? '');
    final name = TextEditingController(text: p?['payee_name'] as String? ?? (app.user?['name'] as String? ?? ''));
    PickedImage? qr;
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(ctx).viewInsets.bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Text('Where your tenant pays rent', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            const Text('Add your UPI QR (a screenshot from your UPI app) and we read the UPI ID from it, or type it. Never enter bank account or IFSC numbers.',
                style: TextStyle(color: Colors.black54)),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () async {
                final x = await pickFromGallery(maxWidth: 1400);
                if (x != null) set(() => qr = x);
              },
              icon: const Icon(Icons.qr_code_2_outlined),
              label: Text(qr == null ? 'Add your UPI QR image (optional)' : 'QR image: ${qr!.name}'),
            ),
            TextField(controller: vpa, autocorrect: false, decoration: const InputDecoration(labelText: 'UPI ID', hintText: 'name@okaxis (leave empty to read it from the QR)')),
            TextField(controller: name, decoration: const InputDecoration(labelText: 'Name tenants see')),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: () async {
                try {
                  final r = await _call(() => _api.setPayee(vpa: vpa.text.trim(), payeeName: name.text.trim(), qrBytes: qr?.bytes, qrName: qr?.name ?? 'upi-qr.jpg'));
                  if (!ctx.mounted) return;
                  Navigator.pop(ctx, true);
                  if (mounted) toast(context, r['from_qr'] == true ? 'Saved. We read your UPI ID from the QR.' : 'Saved. Your tenant can pay now.');
                } catch (e) {
                  if (mounted) toast(context, '$e', error: true);
                }
              },
              child: const Text('Save'),
            ),
          ]),
        ),
      ),
    );
    vpa.dispose();
    name.dispose();
    if (saved == true) await _load();
  }

  Future<void> _reject(Map b) async {
    final reason = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Not received?'),
        content: TextField(controller: reason, decoration: const InputDecoration(labelText: 'Tell the tenant why', hintText: 'No credit with this UTR yet')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Send back')),
        ],
      ),
    );
    final why = reason.text.trim();
    reason.dispose();
    if (ok == true) await _do(() => _api.reject(b['id'] as int, why), 'Sent back to the tenant');
  }

  Future<void> _confirm(Map b) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Confirm ${rupees(b['amount'] as num?)}?'),
        content: Text('Only confirm when ${rupees(b['amount'] as num?)} with UTR ${b['utr']} has reached your bank or UPI app.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('It reached me')),
        ],
      ),
    );
    if (ok == true) await _do(() => _api.confirm(b['id'] as int), 'Confirmed. The tenant is told.');
  }

  Future<void> _terms(Map t) async {
    final terms = t['terms'] as Map?;
    final amount = TextEditingController(text: terms?['rent_amount'] == null ? '' : '${(terms!['rent_amount'] as num).round()}');
    final day = TextEditingController(text: '${terms?['rent_due_day'] ?? 5}');
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Rent for ${t['name']}'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: amount, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Monthly rent (₹)')),
          TextField(controller: day, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Due on day (1 to 28)')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
        ],
      ),
    );
    final a = num.tryParse(amount.text.trim()), dd = int.tryParse(day.text.trim());
    amount.dispose();
    day.dispose();
    if (ok != true) return;
    if (a == null || dd == null) {
      if (mounted) toast(context, 'Type the rent and the due day as numbers', error: true);
      return;
    }
    await _do(() => _api.setTerms(t['id'] as int, amount: a, dueDay: dd), 'Rent saved. The tenant is told.');
  }

  List<Widget> _owner(Map<String, dynamic> d) {
    final p = d['payee'] as Map?;
    final toConfirm = (d['to_confirm'] as List?) ?? const [];
    final tenants = (d['tenants'] as List?) ?? const [];
    return [
      if (toConfirm.isNotEmpty) ...[
        const Text('To confirm', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        for (final x in toConfirm)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Expanded(child: Text('${(x as Map)['tenant_name']} · ${x['month']}', style: const TextStyle(fontWeight: FontWeight.w700))),
                  _chip(x),
                ]),
                Text(rupees(x['amount'] as num?), style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800)),
                _kv('UTR / reference', x['utr'] as String?),
                _kv('Paid on', x['paid_on'] == null ? null : dayLabel('${x['paid_on']}')),
                _kv('UPI app said', x['app_status'] == null ? null : '${x['app_status']} (not verified)'),
                _receiptImage(x['receipt_url'] as String?),
                const SizedBox(height: 8),
                Row(children: [
                  Expanded(child: FilledButton(onPressed: () => _confirm(x), child: const Text('It reached me'))),
                  const SizedBox(width: 10),
                  Expanded(child: OutlinedButton(onPressed: () => _reject(x), child: const Text('Not received'))),
                ]),
              ]),
            ),
          ),
        const SizedBox(height: 16),
      ],
      Card(
        child: ListTile(
          leading: const CircleAvatar(backgroundColor: Palette.accent100, child: Icon(Icons.qr_code_2, color: Palette.accent700)),
          title: Text(p == null ? 'Add your UPI ID' : '${p['payee_name']}', style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(p == null ? 'So your tenant can pay rent from the app' : '${p['vpa']}${p['has_qr'] == true ? (p['qr_read'] == true ? ' · read from your QR' : ' · QR image saved') : ''}'),
          trailing: TextButton(onPressed: () => _editPayee(p), child: Text(p == null ? 'Set up' : 'Change')),
        ),
      ),
      const SizedBox(height: 16),
      const Text('Tenants', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
      if (tenants.isEmpty) const Padding(padding: EdgeInsets.all(8), child: Text('No approved tenant in your flat yet.')),
      for (final t in tenants)
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(child: Text('${(t as Map)['name']}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700))),
                _chip(t['current'] as Map?),
              ]),
              Text((t['terms'] as Map?)?['rent_amount'] != null
                  ? '${rupees((t['terms'] as Map)['rent_amount'] as num?)} a month, due on day ${(t['terms'] as Map)['rent_due_day']}'
                  : t['has_lease'] == true
                      ? 'Rent not set yet'
                      : 'No lease on file yet (the committee records it)'),
              if (t['has_lease'] == true)
                Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: () => _terms(t), child: Text((t['terms'] as Map?)?['rent_amount'] != null ? 'Change rent' : 'Set rent'))),
              for (final b in ((t['bills'] as List?) ?? const []).take(6)) _historyRow(b as Map),
            ]),
          ),
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    return Scaffold(
      appBar: AppBar(title: const Text('Rent')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : d == null
                ? ListView(children: [EmptyState(Icons.cloud_off, '$_err\nPull down to retry.')])
                : ListView(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
                    children: [
                      Text('Flat ${d['flat']} · paid by UPI, confirmed by the owner', style: const TextStyle(color: Colors.black54)),
                      const SizedBox(height: 12),
                      ...(d['role'] == 'tenant' ? _tenant(d) : _owner(d)),
                    ],
                  ),
      ),
    );
  }
}

/// Home card for owners and tenants: rent due or overdue, payments to confirm, or just the way in.
class RentHomeCard extends StatefulWidget {
  const RentHomeCard({super.key});
  @override
  State<RentHomeCard> createState() => _RentHomeCardState();
}

class _RentHomeCardState extends State<RentHomeCard> {
  Map<String, dynamic>? _d;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await RentApi(app.api).page();
      if (mounted) setState(() => _d = d);
    } catch (_) {/* no rent card */}
  }

  @override
  Widget build(BuildContext context) {
    final d = _d;
    if (d == null) return const SizedBox.shrink();
    String title = 'Rent', sub = 'Pay by UPI, add the receipt';
    var warn = false;
    if (d['role'] == 'tenant') {
      final b = d['current'] as Map?;
      if (b != null && b['status'] == 'due' && d['payee'] != null) {
        warn = b['overdue'] == true;
        title = '${warn ? 'Rent overdue' : 'Rent due'}: ${rupees(b['amount'] as num?)}';
        sub = '${b['month']} · due ${dayLabel('${b['due_date']}')} · tap to pay';
      } else if (b != null && b['status'] == 'submitted') {
        sub = '${b['month']} sent, waiting for the owner';
      }
    } else {
      final n = ((d['to_confirm'] as List?) ?? const []).length;
      if (n > 0) {
        warn = true;
        title = 'Confirm $n rent payment${n > 1 ? 's' : ''}';
        sub = 'Check your bank, then confirm';
      } else {
        sub = d['payee'] == null ? 'Add your UPI ID so your tenant can pay' : 'Your UPI ID and your tenants';
      }
    }
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Card(
        child: ListTile(
          key: const Key('rent-home'),
          leading: CircleAvatar(backgroundColor: warn ? Palette.emRedBg : Palette.accent100, child: const Icon(Icons.currency_rupee, color: Palette.accent700)),
          title: Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
          subtitle: Text(sub),
          trailing: const Icon(Icons.chevron_right),
          onTap: () async {
            await Navigator.push(context, MaterialPageRoute(builder: (_) => const RentScreen()));
            _load();
          },
        ),
      ),
    );
  }
}
