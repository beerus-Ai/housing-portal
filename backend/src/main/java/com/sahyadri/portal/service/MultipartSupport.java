package com.sahyadri.portal.service;

import com.sahyadri.portal.support.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.springframework.web.multipart.MultipartResolver;
import org.springframework.web.util.WebUtils;

/**
 * Lazy multipart parsing (spring.servlet.multipart.resolve-lazily) so the permission check comes first, like Node's
 * multer after auth. Also collects the photo parts of a carousel upload (docs/attachments-api.md).
 */
@Component
public class MultipartSupport {
    public static final int MAX_PHOTOS = 6;
    private final MultipartResolver resolver;

    public MultipartSupport(MultipartResolver resolver) {
        this.resolver = resolver;
    }

    /** The parsed multipart request, or null when the request is not multipart. */
    public MultipartHttpServletRequest parse(HttpServletRequest req) {
        MultipartHttpServletRequest m = WebUtils.getNativeRequest(req, MultipartHttpServletRequest.class);
        if (m != null) return m;
        if (!resolver.isMultipart(req)) return null;
        try {
            return resolver.resolveMultipart(req);
        } catch (MultipartException e) {
            String msg = String.valueOf(e.getMessage()).toLowerCase() + " " + String.valueOf(e.getCause()).toLowerCase();
            throw new ApiException(400, msg.contains("size") || msg.contains("large") || msg.contains("exceed") ? "File too large" : "Bad request");
        }
    }

    /**
     * The non-empty file parts in the allowed fields, in order ("photo" first, then "photos"). Any other file field is
     * 400 "Unexpected field"; more than MAX_PHOTOS is 400 "Up to 6 photos"; a part over 5 MB is 400 "File too large".
     */
    public List<MultipartFile> photos(MultipartHttpServletRequest m, Set<String> fields) {
        List<MultipartFile> out = new ArrayList<>();
        if (m == null) return out;
        for (Map.Entry<String, List<MultipartFile>> e : m.getMultiFileMap().entrySet()) {
            for (MultipartFile f : e.getValue()) {
                if (f.isEmpty() && (f.getOriginalFilename() == null || f.getOriginalFilename().isEmpty())) continue;
                if (!fields.contains(e.getKey())) throw new ApiException(400, "Unexpected field");
            }
        }
        for (String field : List.of("photo", "photos")) {
            if (!fields.contains(field)) continue;
            List<MultipartFile> parts = m.getMultiFileMap().get(field);
            if (parts == null) continue;
            for (MultipartFile f : parts) {
                if (f.isEmpty() && (f.getOriginalFilename() == null || f.getOriginalFilename().isEmpty())) continue;
                out.add(f);
            }
        }
        if (out.size() > MAX_PHOTOS) throw new ApiException(400, "Up to " + MAX_PHOTOS + " photos");
        for (MultipartFile f : out) if (f.getSize() > PhotoStore.MAX_BYTES) throw new ApiException(400, "File too large");
        return out;
    }

    /** A text field of a multipart request, or "" when missing. */
    public static String field(MultipartHttpServletRequest m, String name) {
        String v = m.getParameter(name);
        return v == null ? "" : v;
    }
}
