import 'package:material_ui/material_ui.dart';

import '../app_state.dart';
import '../theme.dart';

/// What the committee picked: a vendor (service provider) or a society staff member.
class AssignPick {
  const AssignPick.vendor(int id, this.name) : vendorId = id, staffId = null;
  const AssignPick.staff(int id, this.name) : staffId = id, vendorId = null;
  final int? vendorId, staffId;
  final String name;
}

/// Vendors in the order the committee most likely wants: the AI suggestion first (a suggestion
/// only; the committee decides), then vendors whose trade matches the request category, then the rest.
List<Map<String, dynamic>> orderVendors(List<dynamic> vendors, {String? category, int? suggestedId}) {
  int rank(Map<String, dynamic> v) =>
      v['id'] == suggestedId ? 0 : (v['trade'] == category ? 1 : 2);
  final list = vendors.map((v) => Map<String, dynamic>.from(v as Map)).toList();
  list.sort((a, b) {
    final r = rank(a).compareTo(rank(b));
    return r != 0 ? r : '${a['name']}'.compareTo('${b['name']}');
  });
  return list;
}

int _jobs(Map<String, dynamic> s) => (s['open_jobs'] as num?)?.toInt() ?? 0;

/// Staff on shift first, then fewest open jobs.
List<Map<String, dynamic>> orderStaff(List<dynamic> staff) {
  final list = staff.map((s) => Map<String, dynamic>.from(s as Map)).toList();
  list.sort((a, b) {
    final on = (b['on_shift'] == true ? 1 : 0).compareTo(a['on_shift'] == true ? 1 : 0);
    return on != 0 ? on : _jobs(a).compareTo(_jobs(b));
  });
  return list;
}

/// Department rule (FR-RL-15, same as the server and the web): housekeeping needs cleaning staff,
/// security can go to anyone, everything else needs maintenance staff. Null means any department.
String? staffDept(String? category) => category == 'housekeeping'
    ? 'cleaning'
    : category == 'security'
        ? null
        : 'maintenance';

/// Staff who may take a request of this category (a missing department counts as maintenance), in [orderStaff] order.
List<Map<String, dynamic>> staffFor(List<dynamic> staff, String? category) {
  final need = staffDept(category);
  return orderStaff(staff).where((s) => need == null || '${s['department'] ?? 'maintenance'}' == need).toList();
}

/// "3 open jobs", "1 open job".
String openJobs(Map<String, dynamic> s) {
  final n = _jobs(s);
  return '$n open job${n == 1 ? '' : 's'}';
}

/// "Assigned to" on a request: the service provider and the staff member, or "Nobody yet".
String assignedTo(Map<String, dynamic> r) {
  final parts = [
    if (r['vendor_name'] != null && '${r['vendor_name']}'.isNotEmpty) '${r['vendor_name']} (service provider)',
    if (r['assignee_name'] != null && '${r['assignee_name']}'.isNotEmpty) '${r['assignee_name']} (society staff)',
  ];
  return parts.isEmpty ? 'Nobody yet' : parts.join(' · ');
}

enum AssignKind { vendor, staff }

/// Bottom sheet listing either vendors (service providers) or the society staff who fit the request's department.
class AssignSheet extends StatefulWidget {
  const AssignSheet({super.key, required this.request, required this.kind});
  final Map<String, dynamic> request;
  final AssignKind kind;
  @override
  State<AssignSheet> createState() => _AssignSheetState();
}

class _AssignSheetState extends State<AssignSheet> {
  late final Future<List<dynamic>> _future =
      widget.kind == AssignKind.vendor ? app.run((a) => a.vendors()) : app.run((a) => a.staff());

  @override
  Widget build(BuildContext context) {
    final r = widget.request;
    final isVendor = widget.kind == AssignKind.vendor;
    final suggested = (r['ai'] is Map) ? (r['ai'] as Map)['vendor_id'] as int? : null;
    final category = r['category'] as String?;
    final need = staffDept(category);
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.8),
        child: FutureBuilder<List<dynamic>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator()));
            }
            if (snap.hasError) return EmptyState(Icons.cloud_off, '${snap.error}');
            final raw = snap.data ?? const [];
            final vendors = isVendor ? orderVendors(raw, category: category, suggestedId: suggested) : const <Map<String, dynamic>>[];
            final staff = isVendor ? const <Map<String, dynamic>>[] : staffFor(raw, category);
            if (isVendor && vendors.isEmpty) {
              return const EmptyState(Icons.person_off_outlined, 'No service providers yet. Add them on the web dashboard.');
            }
            if (!isVendor && staff.isEmpty) {
              return EmptyState(Icons.person_off_outlined,
                  need == null ? 'No society staff yet. Add them under Accounts on the web.' : 'No $need staff yet. Add them under Accounts on the web.');
            }
            return ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), children: [
              Text(isVendor ? 'Service provider for #${r['id']}' : 'Society staff for #${r['id']}',
                  style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text('${r['title'] ?? ''}', style: const TextStyle(color: Colors.black54)),
              if (!isVendor) ...[
                const SizedBox(height: 4),
                Text(
                    need == null
                        ? 'Any department can take a security job.'
                        : 'Only $need staff can take a ${catLabel(category).toLowerCase()} job.',
                    style: const TextStyle(color: Colors.black54)),
              ],
              const SizedBox(height: 8),
              for (final v in vendors)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: CircleAvatar(
                    backgroundColor: Palette.accent100,
                    child: Icon(catIcon(v['trade'] as String?), color: Palette.accent700),
                  ),
                  title: Text('${v['name']}'),
                  subtitle: Text([
                    catLabel(v['trade'] as String?),
                    if (v['phone'] != null) '${v['phone']}',
                  ].join(' · ')),
                  trailing: v['id'] == suggested
                      ? const Chip(label: Text('AI suggestion'), visualDensity: VisualDensity.compact)
                      : (v['id'] == r['vendor_id'] ? const Icon(Icons.check, color: Palette.accent700) : null),
                  onTap: () => Navigator.pop(context, AssignPick.vendor(v['id'] as int, '${v['name']}')),
                ),
              for (final s in staff)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const CircleAvatar(
                    backgroundColor: Palette.accent100,
                    child: Icon(Icons.engineering_outlined, color: Palette.accent700),
                  ),
                  title: Text('${s['name']}'),
                  subtitle: Text([
                    '${s['department'] ?? 'maintenance'}',
                    openJobs(s),
                    if (s['on_shift'] == true) 'on shift',
                  ].join(' · ')),
                  trailing: s['id'] == r['assignee_id'] ? const Icon(Icons.check, color: Palette.accent700) : null,
                  onTap: () => Navigator.pop(context, AssignPick.staff(s['id'] as int, '${s['name']}')),
                ),
            ]);
          },
        ),
      ),
    );
  }
}
