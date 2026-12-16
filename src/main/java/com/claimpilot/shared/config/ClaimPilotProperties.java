package com.claimpilot.shared.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.time.Duration;
import java.util.List;
import java.util.Map;

@ConfigurationProperties("claimpilot")
public record ClaimPilotProperties(
        Security security,
        Storage storage,
        Mail mail,
        Quotes quotes,
        Renewals renewals,
        Fraud fraud,
        Jobs jobs,
        Refunds refunds,
        Retention retention,
        Redis redis) {

    /**
     * {@code partyHmacKey} keys the hashes of phone numbers and bank accounts; it never leaves the process.
     * {@code dataKeys} are base64 AES-256 keys by id for column encryption and {@code currentDataKeyId} picks the
     * one new writes use, which is what makes rotation possible. {@code audience} is the {@code aud} claim a JWT
     * must carry. {@code corsOrigins} are the browser origins allowed to call the API.
     */
    public record Security(String partyHmacKey, List<String> bootstrapManagers, Map<String, String> dataKeys,
                           String currentDataKeyId, String audience, List<String> corsOrigins) {
        public Security {
            bootstrapManagers = bootstrapManagers == null ? List.of() : List.copyOf(bootstrapManagers);
            dataKeys = dataKeys == null ? Map.of() : Map.copyOf(dataKeys);
            currentDataKeyId = currentDataKeyId == null || currentDataKeyId.isBlank() ? "k1" : currentDataKeyId;
            audience = audience == null ? "" : audience.strip();
            corsOrigins = corsOrigins == null ? List.of() : corsOrigins.stream().filter(o -> !o.isBlank()).toList();
        }
    }

    public record Storage(String endpoint, String publicEndpoint, String region, String bucket, String accessKey,
                          String secretKey, Duration presignTtl, long maxDocumentBytes) {
    }

    public record Mail(String from) {
    }

    public record Quotes(int perMinute, int burst, Duration validity) {
    }

    public record Renewals(int gridSize, int chunkSize, int graceDays, int reminderDaysBefore) {
    }

    public record Fraud(Duration rebuildInterval) {
    }

    public record Jobs(boolean enabled) {
    }

    /** Retry policy for money owed to customers: attempt n waits baseDelay * 2^(n-1), capped at maxDelay. */
    public record Refunds(int maxAttempts, Duration baseDelay, Duration maxDelay, Duration pollInterval) {
    }

    /**
     * Redis is an accelerator, never a dependency: with {@code enabled=false}, or when Redis is unreachable, every
     * feature falls back to the database or a per-instance limiter. TTLs bound how stale a cached value can be even
     * if an invalidation is missed.
     */
    public record Redis(boolean enabled, Duration roleTtl, Duration roleMissTtl, Duration productLatestTtl,
                        Duration productVersionTtl) {
    }

    /** How long processed bookkeeping is kept; {@code batchSize} bounds each delete so locks stay short. */
    public record Retention(boolean enabled, Duration outbox, Duration processedEvents, Duration idempotency,
                            Duration interval, int batchSize) {
    }
}
