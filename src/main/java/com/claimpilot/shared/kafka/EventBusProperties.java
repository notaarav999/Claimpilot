package com.claimpilot.shared.kafka;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.time.Duration;

/**
 * Topic layout and consumer retry policy.
 *
 * @param partitions   partitions per topic; events are keyed by aggregate id, so per-policy and per-claim order holds
 * @param replicas     replication factor (1 for the single-broker dev stack, 3 on a real cluster)
 * @param maxRetries   redeliveries before a record is parked on the dead-letter topic
 * @param initialDelay first retry delay; each later retry multiplies it
 * @param multiplier   exponential factor
 * @param maxDelay     ceiling for one retry delay
 */
@ConfigurationProperties("claimpilot.events")
public record EventBusProperties(
        @DefaultValue("3") int partitions,
        @DefaultValue("1") short replicas,
        @DefaultValue("4") int maxRetries,
        @DefaultValue("500ms") Duration initialDelay,
        @DefaultValue("2.0") double multiplier,
        @DefaultValue("10s") Duration maxDelay) {

    public static final String DEAD_LETTER_SUFFIX = ".DLT";
}
