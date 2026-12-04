package com.sahyadri.portal.controller;

import com.sahyadri.portal.dto.Ok;
import com.sahyadri.portal.repository.User;
import com.sahyadri.portal.service.AccessGuard;
import com.sahyadri.portal.service.MultipartSupport;
import com.sahyadri.portal.service.PhotoStore;
import com.sahyadri.portal.service.RequestService;
import com.sahyadri.portal.support.Body;
import com.sahyadri.portal.support.Text;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

@RestController
public class RequestController {
    private final RequestService service;
    private final AccessGuard guard;
    private final PhotoStore photos;
    private final MultipartSupport multipart;

    public RequestController(RequestService service, AccessGuard guard, PhotoStore photos, MultipartSupport multipart) {
        this.service = service;
        this.guard = guard;
        this.photos = photos;
        this.multipart = multipart;
    }

    @PostMapping("/api/requests")
    public ResponseEntity<Map<String, Object>> create(@AuthenticationPrincipal User user, HttpServletRequest req, Body body) {
        guard.permission(user, "request.create");
        MultipartHttpServletRequest m = multipart.parse(req);
        String category, title, description;
        List<MultipartFile> files = List.of();
        if (m != null) {
            // up to 6 photos in "photos" (docs/attachments-api.md); the single "photo" field of older clients still works
            files = multipart.photos(m, Set.of("photo", "photos"));
            category = m.getParameter("category");
            title = Text.slice(orEmpty(m.getParameter("title")).strip(), 120);
            description = Text.slice(orEmpty(m.getParameter("description")).strip(), 2000);
        } else {
            category = body.text("category");
            title = body.str("title", 120);
            description = body.str("description", 2000);
        }
        if (CATEGORY_OK.test(category) && !title.isEmpty()) {
            long dup = service.duplicateOf(user, category, title);
            if (dup > 0) return ResponseEntity.ok(Map.<String, Object>of("id", dup, "duplicate", true));
        }
        long id = service.create(user, category, title, description, files); // duplicates return above, before any file is stored
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.<String, Object>of("id", id));
    }

    private static final java.util.function.Predicate<String> CATEGORY_OK = c -> c != null && RequestService.CATEGORIES.contains(c);

    private static String orEmpty(String s) {
        return s == null ? "" : s;
    }

    @GetMapping("/api/requests")
    public List<Map<String, Object>> list(@AuthenticationPrincipal User user, @RequestParam(required = false) String status,
                                          @RequestParam(required = false) String category) {
        return service.list(user, status, category);
    }

    @GetMapping("/api/requests/{id}")
    public Map<String, Object> detail(@AuthenticationPrincipal User user, @PathVariable String id) {
        return service.detail(user, id);
    }

    @GetMapping("/api/requests/{id}/photo")
    public void photo(@AuthenticationPrincipal User user, @PathVariable String id, HttpServletResponse res) throws IOException {
        Map<String, Object> r = service.photoOf(user, id);
        photos.send(r == null ? null : r.get("photo").toString(), res);
    }

    /** Carousel photo n (0-based), same visibility rule as the request. */
    @GetMapping("/api/requests/{id}/photos/{n}")
    public void photoN(@AuthenticationPrincipal User user, @PathVariable String id, @PathVariable String n, HttpServletResponse res) throws IOException {
        photos.send(service.photoAt(user, id, n), res);
    }

    @GetMapping("/api/requests/{id}/comments")
    public List<Map<String, Object>> comments(@AuthenticationPrincipal User user, @PathVariable String id) {
        return service.comments(user, id);
    }

    @PostMapping("/api/requests/{id}/comments")
    public ResponseEntity<Map<String, Long>> comment(@AuthenticationPrincipal User user, @PathVariable String id, Body body) {
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", service.comment(user, id, body)));
    }

    @PostMapping("/api/requests/{id}/assign")
    public Ok assign(@AuthenticationPrincipal User user, @PathVariable String id, Body body) {
        guard.admin(user);
        service.assign(user, id, body);
        return Ok.TRUE;
    }

    @PostMapping("/api/requests/{id}/status")
    public Ok status(@AuthenticationPrincipal User user, @PathVariable String id, Body body) {
        guard.admin(user);
        service.changeStatus(user, id, body);
        return Ok.TRUE;
    }

    @PostMapping("/api/requests/{id}/rate")
    public Ok rate(@AuthenticationPrincipal User user, @PathVariable String id, Body body) {
        service.rate(user, id, body);
        return Ok.TRUE;
    }
}
