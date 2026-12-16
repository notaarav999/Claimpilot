package com.claimpilot.notification.adapter;

import com.claimpilot.notification.application.NotificationService;
import com.claimpilot.outbox.application.EventEnvelope;
import com.claimpilot.outbox.application.Outbox;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.claimpilot.shared.web.CorrelationFilter;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;

/**
 * Kafka side of notifications. A record that isn't an envelope can never succeed, so it is rejected with a
 * non-retryable exception and the error handler parks it on the dead-letter topic.
 */
@Component
@ConditionalOnProperty(name = "claimpilot.jobs.enabled", havingValue = "true", matchIfMissing = true)
class NotificationListener {

    private static final Logger log = LoggerFactory.getLogger(NotificationListener.class);

    private final NotificationService notifications;
    private final ObjectMapper json;

    NotificationListener(NotificationService notifications, ObjectMapper json) {
        this.notifications = notifications;
        this.json = json;
    }

    @KafkaListener(topics = {Outbox.POLICY_EVENTS, Outbox.CLAIM_EVENTS}, groupId = "claimpilot-notifications")
    void on(ConsumerRecord<String, String> record) {
        // the request that caused this event: log lines written while handling it carry the same correlation id
        var header = record.headers().lastHeader(CorrelationFilter.HEADER);
        if (header != null) {
            MDC.put(CorrelationFilter.MDC_KEY, new String(header.value(), StandardCharsets.UTF_8));
        }
        try {
            handle(record.value());
        } finally {
            MDC.remove(CorrelationFilter.MDC_KEY);
        }
    }

    private void handle(String payload) {
        EventEnvelope event;
        try {
            event = json.readValue(payload, EventEnvelope.class);
        } catch (JsonProcessingException e) {
            log.error("rejecting a record that isn't an event envelope ({} chars)", payload.length());
            throw new IllegalArgumentException("not an event envelope", e);
        }
        notifications.handle(event);
    }
}
