package com.sahyadri.portal.service;

import com.sahyadri.portal.repository.AttachmentRepository;
import com.sahyadri.portal.repository.NoticeRepository;
import com.sahyadri.portal.repository.User;
import com.sahyadri.portal.support.ApiException;
import com.sahyadri.portal.support.Ids;
import com.sahyadri.portal.support.Text;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

@Service
public class NoticeService {
    private final NoticeRepository repo;
    private final AuditService audit;
    private final NotificationService notifications;
    private final AttachmentRepository attachments;
    private final PhotoStore photos;

    public NoticeService(NoticeRepository repo, AuditService audit, NotificationService notifications,
                         AttachmentRepository attachments, PhotoStore photos) {
        this.repo = repo;
        this.audit = audit;
        this.notifications = notifications;
        this.attachments = attachments;
        this.photos = photos;
    }

    /** Notices newest first, each with its carousel photo URLs (docs/attachments-api.md). */
    public List<Map<String, Object>> list() {
        Map<Long, Integer> counts = attachments.counts("notice");
        return repo.all().stream().map(n -> {
            Map<String, Object> out = new LinkedHashMap<>(n);
            long id = ((Number) n.get("id")).longValue();
            List<String> urls = new ArrayList<>();
            for (int i = 0; i < counts.getOrDefault(id, 0); i++) urls.add("/api/notices/" + id + "/photos/" + i);
            out.put("photos", urls);
            return out;
        }).toList();
    }

    /** title and body are raw strings (JSON or multipart); photos are validated first and nothing is kept on any 400. */
    @Transactional
    public long post(User admin, String rawTitle, String rawBody, List<MultipartFile> files) {
        List<String> stored = photos.saveAll(files == null ? List.of() : files);
        String title = Text.slice(rawTitle == null ? "" : rawTitle.strip(), 150), body = Text.slice(rawBody == null ? "" : rawBody.strip(), 5000);
        if (title.isEmpty() || body.isEmpty()) {
            photos.deleteAll(stored);
            throw new ApiException(400, "Title and body are required");
        }
        long id = repo.insert(title, body, admin.id());
        attachments.addAll("notice", id, stored);
        audit.log(admin.id(), "notice", id, "posted", title + RequestService.photoCount(stored.size()));
        // guards cannot read notices, so they are not notified
        for (long uid : repo.audience(admin.id())) notifications.notify(uid, "New notice: " + title);
        return id;
    }

    /** Stored file of notice photo n, or null (404). */
    public String photoAt(String id, String n) {
        if (n == null || !n.matches("[0-9]{1,3}")) return null;
        List<String> files = attachments.files("notice", Ids.parse(id));
        int i = Integer.parseInt(n);
        return i < files.size() ? files.get(i) : null;
    }

    @Transactional
    public void delete(User admin, String id) {
        Map<String, Object> n = repo.find(Ids.parse(id));
        if (n == null) throw new ApiException(404, "Notice not found");
        long nid = ((Number) n.get("id")).longValue();
        List<String> files = attachments.files("notice", nid);
        repo.delete(nid);
        attachments.deleteAll("notice", nid);
        photos.deleteAll(files);
        audit.log(admin.id(), "notice", nid, "deleted", n.get("title") + RequestService.photoCount(files.size()));
    }
}
