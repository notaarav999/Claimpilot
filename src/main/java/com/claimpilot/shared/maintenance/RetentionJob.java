package com.claimpilot.shared.maintenance;

import com.claimpilot.shared.config.ClaimPilotProperties;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;

/**
 * Keeps the bookkeeping tables bounded. All three grow with traffic and nothing reads old rows:
 *
 * <ul>
 *   <li><b>outbox</b>: rows already relayed to Kafka. Unpublished rows are never touched.</li>
 *   <li><b>processed_event</b>: consumer dedup markers. Retention must exceed the topic's own retention (7 days by
 *       default), otherwise a redelivered event would no longer be recognised as a duplicate.</li>
 *   <li><b>idempotency_record</b>: finished records past the replay window, and IN_PROGRESS records abandoned by a
 *       crashed request (far older than the 2-minute takeover threshold).</li>
 * </ul>
 *
 * Deletes run in bounded batches (a short statement each, using the primary key), so they never hold long locks or
 * bloat WAL in one burst, and any number of instances can run them: a row deleted twice is simply not found.
 */
@Component
@ConditionalOnProperty(name = "claimpilot.jobs.enabled", havingValue = "true", matchIfMissing = true)
public class RetentionJob {

    private static final Logger log = LoggerFactory.getLogger(RetentionJob.class);

    private final JdbcClient db;
    private final Clock clock;
    private final ClaimPilotProperties.Retention cfg;
    private final MeterRegistry meters;

    RetentionJob(JdbcClient db, Clock clock, ClaimPilotProperties props, MeterRegistry meters) {
        this.db = db;
        this.clock = clock;
        this.cfg = props.retention();
        this.meters = meters;
    }

    @Scheduled(fixedDelayString = "${claimpilot.retention.interval:PT1H}", initialDelayString = "PT1M")
    void scheduled() {
        if (!cfg.enabled()) {
            return;
        }
        try {
            Map<String, Integer> deleted = purge(clock.instant());
            if (deleted.values().stream().anyMatch(n -> n > 0)) {
                log.info("retention removed {}", deleted);
            }
        } catch (RuntimeException e) {
            log.warn("retention run failed, will retry next interval: {}", e.toString());
        }
    }

    /** Deletes everything past its window as of {@code now}; returns the number of rows removed per table. */
    public Map<String, Integer> purge(Instant now) {
        int outbox = batches("outbox",
                "delete from outbox where id in (select id from outbox where published_at is not null "
                        + "and published_at < ? order by id limit ?)", now.minus(cfg.outbox()));
        int processed = batches("processed_event",
                "delete from processed_event where ctid in (select ctid from processed_event where at < ? limit ?)",
                now.minus(cfg.processedEvents()));
        int idempotency = batches("idempotency_record",
                "delete from idempotency_record where ctid in (select ctid from idempotency_record "
                        + "where created_at < ? limit ?)", now.minus(cfg.idempotency()));
        return Map.of("outbox", outbox, "processed_event", processed, "idempotency_record", idempotency);
    }

    private int batches(String table, String sql, Instant cutoff) {
        int total = 0;
        int n;
        do {
            n = db.sql(sql).params(Timestamp.from(cutoff), cfg.batchSize()).update();
            total += n;
        } while (n == cfg.batchSize());
        if (total > 0) {
            meters.counter("claimpilot.retention.deleted", "table", table).increment(total);
        }
        return total;
    }
}
