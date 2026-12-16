package com.claimpilot.shared.kafka;

import com.claimpilot.outbox.application.Outbox;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.kafka.support.KafkaHeaders;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;

/**
 * Makes parked events visible. Each dead-lettered record is counted (alert on {@code claimpilot_events_dead_total})
 * and logged at ERROR with where it came from and why it failed. The payload is deliberately not logged: events
 * carry ids only, but a dead letter is the place a bad payload would otherwise leak into logs.
 */
@Component
@ConditionalOnProperty(name = "claimpilot.jobs.enabled", havingValue = "true", matchIfMissing = true)
class DeadLetterMonitor {

    private static final Logger log = LoggerFactory.getLogger(DeadLetterMonitor.class);

    private final MeterRegistry meters;

    DeadLetterMonitor(MeterRegistry meters) {
        this.meters = meters;
    }

    @KafkaListener(topics = {Outbox.POLICY_EVENTS + EventBusProperties.DEAD_LETTER_SUFFIX,
            Outbox.CLAIM_EVENTS + EventBusProperties.DEAD_LETTER_SUFFIX}, groupId = "claimpilot-dead-letter-monitor")
    void on(ConsumerRecord<String, String> record) {
        String origin = header(record, KafkaHeaders.DLT_ORIGINAL_TOPIC);
        meters.counter("claimpilot.events.dead", "topic", origin == null ? "unknown" : origin).increment();
        log.error("dead letter: key={} from {}-{}@{} reason={}", record.key(), origin,
                header(record, KafkaHeaders.DLT_ORIGINAL_PARTITION), header(record, KafkaHeaders.DLT_ORIGINAL_OFFSET),
                header(record, KafkaHeaders.DLT_EXCEPTION_MESSAGE));
    }

    private static String header(ConsumerRecord<?, ?> record, String name) {
        Header h = record.headers().lastHeader(name);
        if (h == null) {
            return null;
        }
        byte[] v = h.value();
        // partition and offset headers are 4- and 8-byte big-endian integers, the rest are UTF-8 text
        if (name.equals(KafkaHeaders.DLT_ORIGINAL_PARTITION) && v.length == 4) {
            return Integer.toString(java.nio.ByteBuffer.wrap(v).getInt());
        }
        if (name.equals(KafkaHeaders.DLT_ORIGINAL_OFFSET) && v.length == 8) {
            return Long.toString(java.nio.ByteBuffer.wrap(v).getLong());
        }
        return new String(v, StandardCharsets.UTF_8);
    }
}
