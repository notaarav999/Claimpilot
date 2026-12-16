package com.claimpilot.shared.maintenance;

import com.claimpilot.support.ItBase;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class RetentionIT extends ItBase {

    @Autowired
    RetentionJob retention;

    private long count(String sql, Object... params) {
        return db.sql(sql).params(params).query(Long.class).single();
    }

    private void outbox(UUID eventId, Instant createdAt, Instant publishedAt) {
        db.sql("insert into outbox (event_id, topic, msg_key, type, payload, created_at, published_at) "
                        + "values (?, 't', 'k', 'X', '{}'::jsonb, ?, ?)")
                .params(eventId, java.sql.Timestamp.from(createdAt),
                        publishedAt == null ? null : java.sql.Timestamp.from(publishedAt)).update();
    }

    @Test
    void oldBookkeepingIsRemovedAndNothingStillNeededIs() {
        Instant now = Instant.now();
        Instant old = now.minus(Duration.ofDays(60));
        UUID oldPublished = UUID.randomUUID(), recentPublished = UUID.randomUUID(), oldUnpublished = UUID.randomUUID();
        outbox(oldPublished, old, old);
        outbox(recentPublished, now, now);
        outbox(oldUnpublished, old, null);

        UUID oldEvent = UUID.randomUUID(), recentEvent = UUID.randomUUID();
        db.sql("insert into processed_event (consumer, event_id, at) values ('it', ?, ?), ('it', ?, ?)")
                .params(oldEvent, java.sql.Timestamp.from(old), recentEvent, java.sql.Timestamp.from(now)).update();

        String tag = UUID.randomUUID().toString();
        for (var e : Map.of("old-done", old, "recent-done", now, "old-stuck", old).entrySet()) {
            db.sql("insert into idempotency_record (scope, subject, key, request_hash, status, created_at) "
                            + "values ('it', ?, ?, 'h', ?, ?)")
                    .params(tag, e.getKey(), e.getKey().endsWith("stuck") ? "IN_PROGRESS" : "DONE",
                            java.sql.Timestamp.from(e.getValue())).update();
        }

        Map<String, Integer> deleted = retention.purge(now);

        assertThat(deleted.get("outbox")).isGreaterThanOrEqualTo(1);
        assertThat(count("select count(*) from outbox where event_id = ?", oldPublished)).isZero();
        assertThat(count("select count(*) from outbox where event_id = ?", recentPublished)).isEqualTo(1);
        assertThat(count("select count(*) from outbox where event_id = ?", oldUnpublished))
                .as("an event that was never relayed must never be deleted").isEqualTo(1);
        assertThat(count("select count(*) from processed_event where event_id = ?", oldEvent)).isZero();
        assertThat(count("select count(*) from processed_event where event_id = ?", recentEvent)).isEqualTo(1);
        assertThat(count("select count(*) from idempotency_record where subject = ?", tag)).isEqualTo(1);
        assertThat(db.sql("select key from idempotency_record where subject = ?").param(tag).query(String.class).single())
                .isEqualTo("recent-done");
    }
}
