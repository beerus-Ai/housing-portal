package com.sahyadri.portal.repository;

import com.sahyadri.portal.support.TimeUtil;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;

/** Photo carousels (docs/attachments-api.md): ordered photo files of a request or a notice. */
@Repository
public class AttachmentRepository {
    private final Db db;

    public AttachmentRepository(Db db) {
        this.db = db;
    }

    public void addAll(String entity, long entityId, List<String> files) {
        var now = TimeUtil.nowUtc();
        for (int i = 0; i < files.size(); i++) {
            db.insert("INSERT INTO attachments(entity,entity_id,file,position,created_at) VALUES(?,?,?,?,?)", entity, entityId, files.get(i), i, now);
        }
    }

    /** Stored file names in carousel order. */
    public List<String> files(String entity, long entityId) {
        return db.list("SELECT file FROM attachments WHERE entity=? AND entity_id=? ORDER BY position, id", entity, entityId).stream()
                .map(r -> (String) r.get("file")).toList();
    }

    /** Attachment count per parent id, for lists. */
    public Map<Long, Integer> counts(String entity) {
        Map<Long, Integer> out = new HashMap<>();
        for (Map<String, Object> r : db.list("SELECT entity_id, COUNT(*) AS n FROM attachments WHERE entity=? GROUP BY entity_id", entity)) {
            out.put(((Number) r.get("entity_id")).longValue(), ((Number) r.get("n")).intValue());
        }
        return out;
    }

    public void deleteAll(String entity, long entityId) {
        db.update("DELETE FROM attachments WHERE entity=? AND entity_id=?", entity, entityId);
    }
}
