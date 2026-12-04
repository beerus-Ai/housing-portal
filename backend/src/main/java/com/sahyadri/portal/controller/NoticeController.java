package com.sahyadri.portal.controller;

import com.sahyadri.portal.dto.Ok;
import com.sahyadri.portal.repository.User;
import com.sahyadri.portal.service.AccessGuard;
import com.sahyadri.portal.service.MultipartSupport;
import com.sahyadri.portal.service.NoticeService;
import com.sahyadri.portal.service.PhotoStore;
import com.sahyadri.portal.support.Body;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

@RestController
public class NoticeController {
    private final NoticeService service;
    private final AccessGuard guard;
    private final MultipartSupport multipart;
    private final PhotoStore photos;

    public NoticeController(NoticeService service, AccessGuard guard, MultipartSupport multipart, PhotoStore photos) {
        this.service = service;
        this.guard = guard;
        this.multipart = multipart;
        this.photos = photos;
    }

    @GetMapping("/api/notices")
    public List<Map<String, Object>> list(@AuthenticationPrincipal User user) {
        guard.feature(user, "notices");
        guard.permission(user, "notice.read");
        return service.list();
    }

    /** Notice photo n (0-based): anyone who can read notices. */
    @GetMapping("/api/notices/{id}/photos/{n}")
    public void photo(@AuthenticationPrincipal User user, @PathVariable String id, @PathVariable String n, HttpServletResponse res) throws IOException {
        guard.feature(user, "notices");
        guard.permission(user, "notice.read");
        photos.send(service.photoAt(id, n), res);
    }

    /** JSON { title, body } or multipart with title, body and up to 6 "photos" (docs/attachments-api.md). */
    @PostMapping("/api/notices")
    public ResponseEntity<Map<String, Long>> post(@AuthenticationPrincipal User user, HttpServletRequest req, Body body) {
        guard.admin(user);
        MultipartHttpServletRequest m = multipart.parse(req);
        long id;
        if (m != null) {
            List<MultipartFile> files = multipart.photos(m, Set.of("photos"));
            id = service.post(user, MultipartSupport.field(m, "title"), MultipartSupport.field(m, "body"), files);
        } else {
            id = service.post(user, body.text("title"), body.text("body"), List.of());
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", id));
    }

    @DeleteMapping("/api/notices/{id}")
    public Ok delete(@AuthenticationPrincipal User user, @PathVariable String id) {
        guard.admin(user);
        service.delete(user, id);
        return Ok.TRUE;
    }
}
