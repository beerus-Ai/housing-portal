package com.sahyadri.portal;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.JsonNode;
import com.sahyadri.portal.support.ApiTestBase;
import com.sahyadri.portal.support.TestClient;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;

/** Photo carousels (test/attachments.test.js, docs/attachments-api.md). Synthetic images: PNG signatures plus a marker byte. */
class AttachmentApiTest extends ApiTestBase {
    @Value("${portal.upload-dir}")
    private String uploadDir;

    private long files() {
        try (Stream<Path> s = Files.list(Path.of(uploadDir))) {
            return s.count();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A PNG signature followed by marker byte i, so each photo is distinguishable. */
    private static byte[] png(int i) {
        return new byte[]{(byte) 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, (byte) i};
    }

    private static Object[][] photos(int n, String field) {
        Object[][] out = new Object[n][];
        for (int i = 0; i < n; i++) out[i] = new Object[]{field, "p" + i + ".png", "image/png", png(i)};
        return out;
    }

    private static List<String> texts(JsonNode arr) {
        List<String> out = new ArrayList<>();
        arr.forEach(x -> out.add(x.asText()));
        return out;
    }

    @Test
    void requestCarouselLimitsValidationAndVisibility() {
        TestClient own = person("own@example.test", "A-101", "owner");
        TestClient ten = person("ten@example.test", "A-101", "tenant");
        TestClient other = person("oth@example.test", "B-202", "owner");
        long before = files();

        var r6 = own.multipart("/api/requests", Map.of("category", "plumbing", "title", "Tap leaking in kitchen"), photos(6, "photos"));
        assertEquals(201, r6.status());
        long id = r6.body().get("id").asLong();
        assertEquals(before + 6, files());
        JsonNode d = own.get("/api/requests/" + id).body();
        List<String> urls = texts(d.get("photos"));
        assertEquals(6, urls.size());
        for (int i = 0; i < 6; i++) assertEquals("/api/requests/" + id + "/photos/" + i, urls.get(i));
        assertTrue(d.get("has_photo").asBoolean());
        assertArrayEquals(png(3), own.get(urls.get(3)).raw().getContentAsByteArray());
        assertEquals("image/png", own.get(urls.get(0)).header("Content-Type"));
        assertArrayEquals(png(0), own.get("/api/requests/" + id + "/photo").raw().getContentAsByteArray()); // legacy route = first photo
        assertEquals(404, own.get("/api/requests/" + id + "/photos/6").status());
        assertEquals(404, own.get("/api/requests/" + id + "/photos/x").status());
        boolean audited = false;
        for (JsonNode h : d.get("history")) audited |= h.get("action").asText().equals("created") && h.get("detail").asText().endsWith("(6 photos)");
        assertTrue(audited);
        assertEquals(6, own.get("/api/requests").body().get(0).get("photos").size());

        // visibility: same flat yes, other flat 404, anonymous 401, committee yes
        assertEquals(200, ten.get(urls.get(2)).status());
        assertEquals(404, other.get(urls.get(2)).status());
        assertEquals(401, client().get(urls.get(2)).status());
        assertEquals(200, admin.get(urls.get(5)).status());

        // 7 refused; one bad file refused; nothing stored
        var r7 = own.multipart("/api/requests", Map.of("category", "electrical", "title", "Seven"), photos(7, "photos"));
        assertEquals(400, r7.status());
        assertEquals("Up to 6 photos", r7.body().get("error").asText());
        Object[][] bad = {photos(2, "photos")[0], photos(2, "photos")[1], {"photos", "x.jpg", "image/jpeg", "not an image".getBytes()}};
        var rb = own.multipart("/api/requests", Map.of("category", "electrical", "title", "Bad"), bad);
        assertEquals(400, rb.status());
        assertEquals("File is not a valid JPEG, PNG or WebP image", rb.body().get("error").asText());
        assertEquals(400, own.multipart("/api/requests", Map.of("category", "nope", "title", "x"), photos(2, "photos")).status());
        assertEquals(before + 6, files());
        assertEquals(1, own.get("/api/requests").body().size());

        // old single "photo" field still works; no photos is an empty list
        long r1 = own.multipart("/api/requests", Map.of("category", "lift", "title", "Lift door"), photos(1, "photo")).body().get("id").asLong();
        assertEquals(List.of("/api/requests/" + r1 + "/photos/0"), texts(own.get("/api/requests/" + r1).body().get("photos")));
        long r0 = own.post("/api/requests", Map.of("category", "other", "title", "Corridor bulb")).body().get("id").asLong();
        assertEquals(0, own.get("/api/requests/" + r0).body().get("photos").size());

        // duplicate from the same flat: first id back, the new photos are not kept
        long mid = files();
        var dup = ten.multipart("/api/requests", Map.of("category", "plumbing", "title", "Tap leaking in kitchen"), photos(3, "photos"));
        assertEquals(200, dup.status());
        assertEquals(id, dup.body().get("id").asLong());
        assertEquals(mid, files());
    }

    @Test
    void noticePhotosPostReadDelete() {
        TestClient r = person("r@example.test", "A-1", "owner");
        long before = files();
        long n0 = admin.post("/api/notices", Map.of("title", "Water cut", "body", "Tuesday")).body().get("id").asLong();
        var n3 = admin.multipart("/api/notices", Map.of("title", "Diwali lights", "body", "Courtyard"), photos(3, "photos"));
        assertEquals(201, n3.status());
        long nid = n3.body().get("id").asLong();
        assertEquals(before + 3, files());
        assertEquals(201, admin.multipart("/api/notices", Map.of("title", "AGM", "body", "Sunday")).status()); // multipart, no photos
        assertEquals(403, r.multipart("/api/notices", Map.of("title", "x", "body", "y"), photos(1, "photos")).status());
        assertEquals(400, admin.multipart("/api/notices", Map.of("title", "x", "body", "y"), photos(7, "photos")).status());
        assertEquals(400, admin.multipart("/api/notices", Map.of("title", "", "body", "y"), photos(2, "photos")).status());
        assertEquals(before + 3, files());

        JsonNode list = r.get("/api/notices").body();
        JsonNode lights = null, water = null;
        for (JsonNode n : list) {
            if (n.get("id").asLong() == nid) lights = n;
            if (n.get("id").asLong() == n0) water = n;
        }
        assertEquals(List.of("/api/notices/" + nid + "/photos/0", "/api/notices/" + nid + "/photos/1", "/api/notices/" + nid + "/photos/2"), texts(lights.get("photos")));
        assertEquals(0, water.get("photos").size());
        assertArrayEquals(png(1), r.get("/api/notices/" + nid + "/photos/1").raw().getContentAsByteArray());
        assertEquals(401, client().get("/api/notices/" + nid + "/photos/1").status());
        assertEquals(404, r.get("/api/notices/" + nid + "/photos/3").status());
        boolean audited = false;
        for (JsonNode a : admin.get("/api/admin/audit").body()) audited |= a.get("action").asText().equals("posted") && a.get("detail").asText().equals("Diwali lights (3 photos)");
        assertTrue(audited);

        assertEquals(200, admin.delete("/api/notices/" + nid).status());
        assertEquals(before, files());
        assertEquals(404, r.get("/api/notices/" + nid + "/photos/0").status());
    }
}
