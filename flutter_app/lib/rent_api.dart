import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

import 'api.dart';

/// Rent over UPI calls (docs/rent-api.md). Kept beside [Api] so other work on api.dart does not collide; it uses the
/// same server address and session cookie.
class RentApi {
  RentApi(this.api, {http.Client? client}) : _client = client ?? http.Client();

  final Api api;
  final http.Client _client;

  Map<String, String> get _headers => {'accept': 'application/json', if (api.cookie != null) 'cookie': api.cookie!};

  static Map<String, dynamic> _decode(http.Response res) {
    dynamic body;
    try {
      body = res.body.isEmpty ? null : jsonDecode(res.body);
    } catch (_) {
      body = null;
    }
    if (res.statusCode >= 400) {
      throw ApiException(res.statusCode, body is Map && body['error'] is String ? body['error'] as String : 'Request failed (${res.statusCode})');
    }
    return body is Map ? Map<String, dynamic>.from(body) : <String, dynamic>{};
  }

  Future<Map<String, dynamic>> _send(http.BaseRequest req) async {
    try {
      return _decode(await http.Response.fromStream(await _client.send(req).timeout(Api.timeout)));
    } on TimeoutException {
      throw ApiException(0, 'The server is taking too long to answer. Try again in a minute.');
    } on http.ClientException {
      throw ApiException(0, 'Cannot reach the server. Check your connection and the server address.');
    }
  }

  static MediaType _type(String name) {
    final n = name.toLowerCase();
    return n.endsWith('.png') ? MediaType('image', 'png') : n.endsWith('.webp') ? MediaType('image', 'webp') : MediaType('image', 'jpeg');
  }

  /// Tenant or owner view (`role` says which).
  Future<Map<String, dynamic>> page() async => Map<String, dynamic>.from(await api.get('/api/rent') as Map);

  /// Owner: UPI ID, name and optionally the QR image (the server tries to read the UPI ID from it).
  Future<Map<String, dynamic>> setPayee({String vpa = '', String payeeName = '', List<int>? qrBytes, String qrName = 'upi-qr.jpg'}) {
    final req = http.MultipartRequest('PUT', api.uri('/api/rent/payee'))
      ..headers.addAll(_headers)
      ..fields['vpa'] = vpa
      ..fields['payee_name'] = payeeName;
    if (qrBytes != null) req.files.add(http.MultipartFile.fromBytes('qr', qrBytes, filename: qrName, contentType: _type(qrName)));
    return _send(req);
  }

  /// Owner of the tenant's flat (or the committee): monthly rent and due day (1 to 28).
  Future<Map<String, dynamic>> setTerms(int tenantId, {required num amount, required int dueDay, String? start}) {
    final req = http.Request('PUT', api.uri('/api/rent/terms/$tenantId'))
      ..headers.addAll({..._headers, 'content-type': 'application/json'})
      ..body = jsonEncode({'rent_amount': amount, 'rent_due_day': dueDay, if (start != null && start.isNotEmpty) 'rent_start': start});
    return _send(req);
  }

  /// Tenant: "I paid". [appStatus] is what the UPI app said (stored as unverified).
  Future<Map<String, dynamic>> submit(int billId, {required String utr, required String paidOn, required List<int> receipt, String receiptName = 'receipt.jpg', String? appStatus}) {
    final req = http.MultipartRequest('POST', api.uri('/api/rent/bills/$billId/submit'))
      ..headers.addAll(_headers)
      ..fields['utr'] = utr
      ..fields['paid_on'] = paidOn;
    if (appStatus != null) req.fields['app_status'] = appStatus;
    req.files.add(http.MultipartFile.fromBytes('receipt', receipt, filename: receiptName, contentType: _type(receiptName)));
    return _send(req);
  }

  Future<void> confirm(int billId) => api.post('/api/rent/bills/$billId/confirm');
  Future<void> reject(int billId, String reason) => api.post('/api/rent/bills/$billId/reject', {'reason': reason});

  /// Absolute URL of a server path such as `receipt_url` (the server includes a society prefix when there is one).
  Uri absolute(String path) => Uri.parse(api.baseUrl.endsWith('/') ? api.baseUrl : '${api.baseUrl}/').resolve(path);
  Map<String, String> get imageHeaders => {if (api.cookie != null) 'cookie': api.cookie!};
}
