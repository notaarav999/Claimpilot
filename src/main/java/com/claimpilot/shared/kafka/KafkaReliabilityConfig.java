package com.claimpilot.shared.kafka;

import com.claimpilot.outbox.application.Outbox;
import org.apache.kafka.common.TopicPartition;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.TopicBuilder;
import org.springframework.kafka.core.KafkaAdmin.NewTopics;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DeadLetterPublishingRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.ExponentialBackOffWithMaxRetries;
import org.springframework.kafka.support.serializer.DeserializationException;

import java.time.DateTimeException;

/**
 * Everything that decides what happens to an event that cannot be processed.
 *
 * <ul>
 *   <li>Topics are declared here, not auto-created by the broker, so partition counts and replication are reviewed
 *       code and every environment gets the same layout.</li>
 *   <li>A failing record is retried with exponential backoff. Spring Boot attaches a {@link CommonErrorHandler}
 *       bean to the listener container factory, so this applies to every {@code @KafkaListener}.</li>
 *   <li>When retries run out, or the failure can never succeed (a bad timestamp, a malformed payload), the record
 *       is published to {@code <topic>.DLT} together with the exception details in headers. Nothing is dropped: an
 *       operator can inspect and replay it, and {@code DeadLetterMonitor} counts and logs every arrival.</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
class KafkaReliabilityConfig {

    private static final Logger log = LoggerFactory.getLogger(KafkaReliabilityConfig.class);

    @Bean
    NewTopics eventTopics(EventBusProperties p) {
        var topics = new org.apache.kafka.clients.admin.NewTopic[4];
        String[] names = {Outbox.POLICY_EVENTS, Outbox.CLAIM_EVENTS};
        for (int i = 0; i < names.length; i++) {
            topics[i * 2] = TopicBuilder.name(names[i]).partitions(p.partitions()).replicas(p.replicas()).build();
            topics[i * 2 + 1] = TopicBuilder.name(names[i] + EventBusProperties.DEAD_LETTER_SUFFIX)
                    .partitions(p.partitions()).replicas(p.replicas()).build();
        }
        return new NewTopics(topics);
    }

    @Bean
    CommonErrorHandler eventErrorHandler(KafkaTemplate<String, String> template, EventBusProperties p) {
        var recoverer = new DeadLetterPublishingRecoverer(template,
                (record, ex) -> new TopicPartition(record.topic() + EventBusProperties.DEAD_LETTER_SUFFIX, -1));
        var backOff = new ExponentialBackOffWithMaxRetries(p.maxRetries());
        backOff.setInitialInterval(p.initialDelay().toMillis());
        backOff.setMultiplier(p.multiplier());
        backOff.setMaxInterval(p.maxDelay().toMillis());
        var handler = new DefaultErrorHandler(recoverer, backOff);
        // Retrying cannot fix these; park the record immediately instead of burning the retry budget.
        handler.addNotRetryableExceptions(DateTimeException.class, IllegalArgumentException.class,
                ClassCastException.class, DeserializationException.class);
        handler.setRetryListeners((record, ex, attempt) -> log.warn("event {}-{}@{} failed (attempt {}): {}",
                record.topic(), record.partition(), record.offset(), attempt, ex.toString()));
        return handler;
    }
}
