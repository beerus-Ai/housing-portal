import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_state.dart';
import '../theme.dart';

/// Resident types on the Join form (same tiles as the web): value, label, hint.
const residentTypes = <(String, String, String)>[
  ('owner', 'Owner', 'Holds the sale deed'),
  ('tenant', 'Tenant', 'Rent agreement'),
  ('family', 'Family', 'Lives with the owner'),
];

/// Owners type their flat; tenants and family pick a flat that already has an approved owner
/// (`GET /api/register/flats`). With no such flat yet, everyone types it.
bool flatIsDropdown(String residentType, List<String>? flats) =>
    residentType != 'owner' && flats != null && flats.isNotEmpty;

/// Sign in, or "Join" (register; the committee approves before sign-in works), as on the web.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, this.api});

  /// Tests pass a client with a mock backend for the Join form; the app uses [app].
  final Api? api;
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _flatText = TextEditingController();
  late final _server = TextEditingController(text: app.api.baseUrl);
  bool _busy = false, _showServer = false, _join = false, _consent = false;
  String _type = 'owner';
  String? _flatPick;
  List<String>? _flats;
  String? _error, _info;

  Api get _api => widget.api ?? app.api;

  Future<void> _submit() async {
    if (_join) return _register();
    if (_email.text.trim().isEmpty || _password.text.isEmpty) {
      setState(() => _error = 'Enter your email and password');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await app.signIn(_server.text, _email.text.trim(), _password.text);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _toggleJoin() {
    setState(() {
      _join = !_join;
      _error = null;
      _info = null;
    });
    if (_join && _flats == null) _loadFlats();
  }

  Future<void> _loadFlats() async {
    if (widget.api == null) app.api.baseUrl = Api.normalise(_server.text);
    try {
      final f = await _api.registerFlats();
      if (mounted) setState(() => _flats = f);
    } catch (_) {
      if (mounted) setState(() => _flats = const []); // fall back to typing the flat
    }
  }

  Future<void> _register() async {
    final dropdown = flatIsDropdown(_type, _flats);
    final flat = (dropdown ? _flatPick : _flatText.text.trim()) ?? '';
    if (_name.text.trim().isEmpty || _email.text.trim().isEmpty || flat.isEmpty) {
      setState(() => _error = 'Enter your name, flat and email');
      return;
    }
    if (_password.text.length < 8) {
      setState(() => _error = 'Password must be at least 8 characters');
      return;
    }
    if (!_consent) {
      setState(() => _error = 'Please give your consent to continue');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (widget.api == null) app.api.baseUrl = Api.normalise(_server.text);
      final r = await _api.register(
        name: _name.text.trim(),
        email: _email.text.trim(),
        phone: _phone.text.trim(),
        flat: flat,
        residentType: _type,
        password: _password.text,
        consent: true,
      );
      if (!mounted) return;
      final sent = r['email_verification'] == 'sent';
      setState(() {
        _join = false;
        _password.clear();
        _info = '${r['message'] ?? 'Registered. An admin will review your account.'}'
            '${sent ? ' We sent a link to ${_email.text.trim()}; open it to confirm your email.' : ''}';
      });
    } catch (e) {
      if (mounted) setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  List<Widget> _joinFields() {
    final dropdown = flatIsDropdown(_type, _flats);
    return [
      SegmentedButton<String>(
        key: const Key('residentType'),
        segments: [
          for (final t in residentTypes) ButtonSegment(value: t.$1, label: Text(t.$2), tooltip: t.$3),
        ],
        selected: {_type},
        onSelectionChanged: (v) => setState(() => _type = v.first),
      ),
      const SizedBox(height: 12),
      TextField(
        key: const Key('name'),
        controller: _name,
        maxLength: 100,
        textCapitalization: TextCapitalization.words,
        decoration: const InputDecoration(labelText: 'Full name', counterText: ''),
      ),
      const SizedBox(height: 12),
      if (dropdown)
        DropdownButtonFormField<String>(
          key: const Key('flatPick'),
          initialValue: _flats!.contains(_flatPick) ? _flatPick : null,
          isExpanded: true,
          decoration: const InputDecoration(labelText: 'Flat', helperText: 'Flats with an approved owner'),
          hint: const Text('Choose'),
          items: [for (final f in _flats!) DropdownMenuItem(value: f, child: Text(f))],
          onChanged: (v) => setState(() => _flatPick = v),
        )
      else
        TextField(
          key: const Key('flat'),
          controller: _flatText,
          maxLength: 20,
          decoration: const InputDecoration(labelText: 'Flat (e.g. B-304)', counterText: ''),
        ),
      const SizedBox(height: 12),
      TextField(
        key: const Key('phone'),
        controller: _phone,
        maxLength: 20,
        keyboardType: TextInputType.phone,
        decoration: const InputDecoration(labelText: 'Mobile', counterText: ''),
      ),
      const SizedBox(height: 12),
    ];
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  const Icon(Icons.apartment_rounded, size: 72, color: Palette.accent),
                  const SizedBox(height: 12),
                  const Text('Sahyadri Heights',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 28, fontWeight: FontWeight.w800)),
                  if (_join) ...[
                    const SizedBox(height: 8),
                    const Text('Join your society. The committee approves new residents before you can sign in.',
                        textAlign: TextAlign.center, style: TextStyle(color: Colors.black54)),
                  ],
                  const SizedBox(height: 32),
                  if (_info != null) ...[
                    Card(
                      key: const Key('info'),
                      color: Palette.accent100,
                      child: Padding(padding: const EdgeInsets.all(12), child: Text(_info!)),
                    ),
                    const SizedBox(height: 12),
                  ],
                  if (_join) ..._joinFields(),
                  TextField(
                    key: const Key('email'),
                    controller: _email,
                    keyboardType: TextInputType.emailAddress,
                    autofillHints: const [AutofillHints.email],
                    decoration: const InputDecoration(labelText: 'Email'),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    key: const Key('password'),
                    controller: _password,
                    obscureText: true,
                    onSubmitted: (_) => _submit(),
                    decoration: InputDecoration(labelText: 'Password', helperText: _join ? 'At least 8 characters' : null),
                  ),
                  if (_join)
                    CheckboxListTile(
                      key: const Key('consent'),
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      value: _consent,
                      onChanged: (v) => setState(() => _consent = v == true),
                      title: const Text(
                          'I consent to Sahyadri Heights storing these details to manage society services, as required under the DPDP Act, 2023.',
                          style: TextStyle(fontSize: 13)),
                    ),
                  if (_showServer) ...[
                    const SizedBox(height: 12),
                    TextField(
                      controller: _server,
                      keyboardType: TextInputType.url,
                      decoration: const InputDecoration(
                          labelText: 'Server', helperText: 'Local test: http://localhost:3000 with adb reverse'),
                    ),
                  ],
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Row(key: const Key('error'), children: [
                      const Icon(Icons.info_outline, size: 18, color: Palette.errorText),
                      const SizedBox(width: 8),
                      Expanded(child: Text(_error!, style: const TextStyle(color: Palette.errorText))),
                    ]),
                  ],
                  const SizedBox(height: 20),
                  FilledButton(
                    key: Key(_join ? 'join' : 'signin'),
                    onPressed: _busy ? null : _submit,
                    child: _busy
                        ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5))
                        : Text(_join ? 'Send for approval' : 'Sign in'),
                  ),
                  TextButton(
                    key: const Key('toggleJoin'),
                    onPressed: _busy ? null : _toggleJoin,
                    child: Text(_join ? 'Already have an account? Sign in' : 'New here? Join'),
                  ),
                  TextButton(
                    onPressed: () => setState(() => _showServer = !_showServer),
                    child: Text(_showServer ? 'Hide server' : 'Server settings'),
                  ),
                ]),
              ),
            ),
          ),
        ),
      );
}
