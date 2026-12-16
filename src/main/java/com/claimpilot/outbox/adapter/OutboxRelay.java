package com.claimpilot.outbox.adapter;

import com.claimpilot.shared.web.CorrelationFilter;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.header.Header;
import org.apache.kafka.common.header.internals.RecordHeader;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Publishes committed outbox rows in id order. Rows are claimed with SKIP LOCKED so several instances can run
 * the relay; a row is marked published only after the broker acknowledged it, so a crash re-sends rather than
 * loses (consumers dedupe on eventId).
 */
@Component
@ConditionalOnProperty(name = "claimpilot.jobs.enabled", havingValue = "true", matchIfMissing = true)
class OutboxRelay {

    private static final Logger log = LoggerFactory.getLogger(OutboxRelay.class);

    private final JdbcClient db;
    private final KafkaTemplate<String, String> kafka;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final MeterRegistry meters;

    OutboxRelay(JdbcClient db, KafkaTemplate<String, String> kafka, TransactionTemplate tx, Clock clock,
                MeterRegistry meters) {
        this.db = db;
        this.kafka = kafka;
        this.tx = tx;
        this.clock = clock;
        this.meters = meters;
        // Rows committed but not yet on Kafka. Flat near zero is healthy; a rising line means Kafka is unreachable
        // or the relay is stuck (the alert in ops/prometheus/alerts.yml). Cached for 5s so a scrape is never a storm.
        io.micrometer.core.instrument.Gauge.builder("claimpilot.outbox.pending", this, OutboxRelay::pending)
                .description("outbox rows waiting to be published").register(meters);
    }

    private volatile long pendingAtNanos;
    private volatile double pendingValue;

    private double pending() {
        long now = System.nanoTime();
        if (now - pendingAtNanos > TimeUnit.SECONDS.toNanos(5)) {
            try {
                Long n = db.sql("select count(*) from outbox where published_at is null").query(Long.class).single();
                pendingValue = n == null ? 0 : n;
            } catch (RuntimeException e) {
                return pendingValue;
            }
            pendingAtNanos = now;
        }
        return pendingValue;
    }

    private record Row(long id, String topic, String key, String payload, String correlationId) {
    }

    @Scheduled(fixedDelayString = "${claimpilot.outbox.poll:PT0.5S}")
    void relay() {
        try {
            Integer sent;
            do {
                sent = tx.execute(s -> publishBatch());
            } while (sent != null && sent == 100);
        } catch (RuntimeException e) {
            log.warn("outbox relay failed, will retry: {}", e.toString());
        }
    }

    /** The correlation id of the request that caused the event travels as a header, so consumers can log it. */
    private static ProducerRecord<String, String> record(Row r) {
        List<Header> headers = r.correlationId() == null ? List.of()
                : List.of(new RecordHeader(CorrelationFilter.HEADER, r.correlationId().getBytes(StandardCharsets.UTF_8)));
        return new ProducerRecord<>(r.topic(), null, r.key(), r.payload(), headers);
    }

    private int publishBatch() {
        List<Row> rows = db.sql("""
                        select id, topic, msg_key, payload::text, correlation_id from outbox where published_at is null
                        order by id limit 100 for update skip locked""")
                .query((rs, i) -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getString(5))).list();
        if (rows.isEmpty()) {
            return 0;
        }
        try {
            var futures = rows.stream().map(r -> kafka.send(record(r))).toList();
            for (var f : futures) {
                f.get(10, TimeUnit.SECONDS);
            }
        } catch (Exception e) {
            throw new IllegalStateException("broker did not acknowledge", e);
        }
        db.sql("update outbox set published_at = :at where id in (:ids)")
                .param("at", Timestamp.from(clock.instant()))
                .param("ids", rows.stream().map(Row::id).toList()).update();
        meters.counter("claimpilot.outbox.published").increment(rows.size());
        return rows.size();
    }
}
