package com.sahyadri.portal.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.sahyadri.portal.repository.AttachmentRepository;
import com.sahyadri.portal.repository.RequestRepository;
import com.sahyadri.portal.repository.User;
import com.sahyadri.portal.repository.VendorRepository;
import com.sahyadri.portal.support.ApiException;
import com.sahyadri.portal.support.Body;
import com.sahyadri.portal.support.Ids;
import com.sahyadri.portal.support.Text;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

/** Work requests: raise, list, detail, comments, assign, forward-only status, owner rating. */
@Service
public class RequestService {
    public static final List<String> CATEGORIES = List.of("plumbing", "electrical", "lift", "security", "housekeeping", "other");
    public static final List<String> STATUSES = List.of("open", "assigned", "in_progress", "closed");

    private final RequestRepository repo;
    private final VendorRepository vendors;
    private final AuditService audit;
    private final NotificationService notifications;
    private final PhotoStore photos;
    private final TriageService triage;
    private final RequestNotifier notifier;
    private final AttachmentRepository attachments;

    public RequestService(RequestRepository repo, VendorRepository vendors, AuditService audit,
                          NotificationService notifications, PhotoStore photos,
                          TriageService triage, RequestNotifier notifier, AttachmentRepository attachments) {
        this.attachments = attachments;
        this.triage = triage;
        this.notifier = notifier;
        this.repo = repo;
        this.vendors = vendors;
        this.audit = audit;
        this.notifications = notifications;
        this.photos = photos;
    }

    private static long num(Object o) {
        return o == null ? -1 : ((Number) o).longValue();
    }

    private static boolean sameFlat(User u, Map<String, Object> r) {
        return u.flat() != null && !u.flat().isEmpty() && u.flat().equals(r.get("flat"));
    }

    /** Residents see their own requests and any request from their own flat; the committee sees all. */
    static boolean canSee(User u, Map<String, Object> r) {
        return u.isAdmin() || num(r.get("user_id")) == u.id() || sameFlat(u, r);
    }

    /** The requester rates, except a family member's request, which the flat owner rates. Family never rates. */
    static boolean canRate(User u, Map<String, Object> r) {
        Object rating = r.get("rating");
        boolean unrated = rating == null || ((Number) rating).intValue() == 0;
        return !u.isAdmin() && "closed".equals(r.get("status")) && unrated
                && ((num(r.get("user_id")) == u.id() && !"family".equals(u.residentType()))
                || ("owner".equals(u.residentType()) && u.flat() != null && u.flat().equals(r.get("flat"))));
    }

    /** Carousel URLs (docs/attachments-api.md); a request with only requests.photo (older rows) shows that one photo. */
    static List<String> photoUrls(long id, int attachmentCount, Object photo) {
        int n = attachmentCount > 0 ? attachmentCount : (photo != null && !photo.toString().isEmpty() ? 1 : 0);
        List<String> urls = new ArrayList<>();
        for (int i = 0; i < n; i++) urls.add("/api/requests/" + id + "/photos/" + i);
        return urls;
    }

    /** Audit suffix with the photo count, as in app.js: " (3 photos)". */
    public static String photoCount(int n) {
        return n == 0 ? "" : " (" + n + " photo" + (n == 1 ? "" : "s") + ")";
    }

    private static Map<String, Object> shape(Map<String, Object> r, User u, int attachmentCount) {
        Map<String, Object> out = new LinkedHashMap<>(r);
        Object photo = out.remove("photo");
        Object aiCategory = out.remove("ai_category"), aiPriority = out.remove("ai_priority"), aiSummary = out.remove("ai_summary"),
                aiVendor = out.remove("ai_vendor_id"), aiSource = out.remove("ai_source"), aiConfidence = out.remove("ai_confidence");
        if (u != null && u.isAdmin() && aiCategory != null) {
            Map<String, Object> ai = new LinkedHashMap<>();
            ai.put("category", aiCategory);
            ai.put("priority", aiPriority);
            ai.put("summary", aiSummary);
            ai.put("vendor_id", aiVendor);
            ai.put("source", aiSource);
            ai.put("confidence", aiConfidence);
            out.put("ai", ai);
        }
        out.put("has_photo", photo != null && !photo.toString().isEmpty());
        out.put("photos", photoUrls(num(r.get("id")), attachmentCount, photo));
        out.put("can_rate", u != null && canRate(u, r));
        return out;
    }

    private Map<String, Object> visible(User u, String idStr) {
        Map<String, Object> r = repo.find(Ids.parse(idStr));
        if (r == null || !canSee(u, r)) throw new ApiException(404, "Request not found");
        return r;
    }

    private static String norm(String t) {
        return t == null ? "" : t.toLowerCase().replaceAll("[^a-z0-9]+", " ").strip();
    }

    /** Duplicate guard (same as app.js): the same flat, same category, same or contained title, not closed, in the last 5 minutes. 0 if none. */
    public long duplicateOf(User u, String category, String title) {
        if (category == null || title == null || title.isEmpty()) return 0;
        String t = norm(title);
        for (Map<String, Object> r : repo.recentOpen(u.id(), u.flat(), category, com.sahyadri.portal.support.TimeUtil.nowUtc().minusMinutes(5))) {
            String o = norm((String) r.get("title"));
            if (o.equals(t) || (t.length() >= 4 && o.contains(t)) || (o.length() >= 4 && t.contains(o))) {
                long id = ((Number) r.get("id")).longValue();
                audit.log(u.id(), "request", id, "duplicate_ignored", category + ": " + title);
                return id;
            }
        }
        return 0;
    }

    @Transactional
    public long create(User u, String category, String title, String description, List<MultipartFile> files) {
        List<String> stored = photos.saveAll(files == null ? List.of() : files); // validates type, size and magic bytes (400, nothing kept)
        if (!CATEGORIES.contains(category) || title.isEmpty()) {
            photos.deleteAll(stored);
            throw new ApiException(400, "Valid category and title are required");
        }
        long id = repo.insert(u.id(), category, title, description, stored.isEmpty() ? null : stored.get(0));
        attachments.addAll("request", id, stored);
        audit.log(u.id(), "request", id, "created", category + ": " + title + photoCount(stored.size()));
        var tri = triage.apply(id, title + ". " + description);
        notifications.notifyAdmins("New " + category + " request from flat " + u.flat() + ": " + title
                + ("urgent".equals(tri.get("priority")) ? " (AI: urgent)" : ""));
        return id;
    }

    public List<Map<String, Object>> list(User u, String status, String category) {
        Map<Long, Integer> counts = attachments.counts("request");
        return repo.search(u.isAdmin() ? null : u.id(), u.flat(),
                status != null && STATUSES.contains(status) ? status : null,
                category != null && CATEGORIES.contains(category) ? category : null)
                .stream().map(r -> shape(r, u, counts.getOrDefault(num(r.get("id")), 0))).toList();
    }

    public Map<String, Object> detail(User u, String id) {
        Map<String, Object> r = visible(u, id);
        Map<String, Object> out = shape(r, u, attachments.files("request", num(r.get("id"))).size());
        out.put("history", repo.history(num(r.get("id"))));
        return out;
    }

    public Map<String, Object> photoOf(User u, String id) {
        Map<String, Object> r = repo.find(Ids.parse(id));
        if (r == null || r.get("photo") == null || !canSee(u, r)) return null;
        return r;
    }

    /** Stored file of carousel photo n, or null (404) when the request is not visible or has no such photo. */
    public String photoAt(User u, String id, String n) {
        Map<String, Object> r = repo.find(Ids.parse(id));
        if (r == null || !canSee(u, r) || n == null || !n.matches("[0-9]{1,3}")) return null;
        int i = Integer.parseInt(n);
        List<String> files = attachments.files("request", num(r.get("id")));
        if (files.isEmpty()) return i == 0 && r.get("photo") != null ? r.get("photo").toString() : null;
        return i < files.size() ? files.get(i) : null;
    }

    public List<Map<String, Object>> comments(User u, String id) {
        return repo.comments(num(visible(u, id).get("id")));
    }

    @Transactional
    public long comment(User u, String id, Body b) {
        Map<String, Object> r = visible(u, id);
        String body = b.str("body", 1000);
        if (body.isEmpty()) throw new ApiException(400, "Write a message first");
        long rid = num(r.get("id"));
        long cid = repo.insertComment(rid, u.id(), body);
        audit.log(u.id(), "request", rid, "commented", Text.slice(body, 80));
        if (u.isAdmin()) {
            if (num(r.get("user_id")) != u.id()) notifier.notifyRequester(r, "The committee replied on \"" + r.get("title") + "\"");
        } else {
            notifications.notifyAdmins("New message on request \"" + r.get("title") + "\" from flat " + u.flat());
        }
        return cid;
    }

    @Transactional
    public void assign(User u, String id, Body b) {
        Map<String, Object> r = repo.findRaw(Ids.parse(id));
        Map<String, Object> v = vendors.find(Ids.parse(b.get("vendor_id")));
        if (r == null || v == null) throw new ApiException(404, "Request or vendor not found");
        if ("closed".equals(r.get("status"))) throw new ApiException(409, "Request is closed");
        long rid = num(r.get("id"));
        repo.assign(rid, num(v.get("id")));
        audit.log(u.id(), "request", rid, "assigned", (String) v.get("name"));
        notifier.notifyRequester(r, "Your request \"" + r.get("title") + "\" was assigned to " + v.get("name"));
    }

    @Transactional
    public void changeStatus(User u, String id, Body b) {
        Map<String, Object> r = repo.findRaw(Ids.parse(id));
        JsonNode sn = b.get("status");
        String s = sn.isTextual() ? sn.asText() : null;
        if (r == null) throw new ApiException(404, "Request not found");
        if (s == null || !STATUSES.contains(s)) throw new ApiException(400, "Invalid status");
        String cur = (String) r.get("status");
        if ("closed".equals(cur)) throw new ApiException(409, "Request is already closed");
        if (STATUSES.indexOf(s) <= STATUSES.indexOf(cur)) throw new ApiException(409, "Cannot move from " + cur + " to " + s);
        if (r.get("vendor_id") == null) throw new ApiException(409, "Assign a vendor first");
        long rid = num(r.get("id"));
        repo.setStatus(rid, s);
        String note = b.str("note", 300);
        audit.log(u.id(), "request", rid, "status", cur + " -> " + s + (note.isEmpty() ? "" : ": " + note));
        notifier.notifyRequester(r, "Your request \"" + r.get("title") + "\" is now " + s.replace('_', ' '));
    }

    /** JS Number(x): numbers as is, numeric strings parsed, blank string 0, anything else NaN. */
    private static double jsNumber(JsonNode n) {
        if (n.isNumber()) return n.asDouble();
        if (n.isTextual()) {
            String t = n.asText().strip();
            if (t.isEmpty()) return 0;
            try {
                return Double.parseDouble(t);
            } catch (NumberFormatException e) {
                return Double.NaN;
            }
        }
        if (n.isBoolean()) return n.asBoolean() ? 1 : 0;
        if (n.isNull()) return 0;
        return Double.NaN;
    }

    @Transactional
    public void rate(User u, String id, Body b) {
        Map<String, Object> r = visible(u, id);
        double n = b.has("rating") ? jsNumber(b.get("rating")) : Double.NaN;
        if (!"closed".equals(r.get("status"))) throw new ApiException(409, "You can rate only closed requests");
        Object existing = r.get("rating");
        if (existing != null && ((Number) existing).intValue() != 0) throw new ApiException(409, "Already rated");
        if (!canRate(u, r)) throw new ApiException(403, "The flat owner rates the work");
        if (Double.isNaN(n) || n != Math.rint(n) || n < 1 || n > 5) throw new ApiException(400, "Rating must be 1 to 5");
        long rid = num(r.get("id"));
        repo.rate(rid, (int) n, b.str("comment", 500));
        audit.log(u.id(), "request", rid, "rated", String.valueOf((int) n));
        if (num(r.get("user_id")) != u.id()) {
            notifications.notify(num(r.get("user_id")), "Your request \"" + r.get("title") + "\" was rated " + (int) n + " of 5 by the flat owner");
        }
    }
}
