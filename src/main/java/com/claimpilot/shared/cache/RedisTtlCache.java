package com.claimpilot.shared.cache;

import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Optional;

/**
 * Redis-backed {@link TtlCache}. Every operation is wrapped so that a Redis problem (down, slow, partitioned)
 * becomes a cache miss plus a counted, rate-limited warning, never a failed request. Hits, misses and errors are
 * exported as {@code claimpilot_cache_total{cache,result}} so a dashboard shows the hit ratio and an alert can fire
 * on {@code result="error"}.
 */
@Component
@ConditionalOnProperty(name = "claimpilot.redis.enabled", havingValue = "true", matchIfMissing = true)
class RedisTtlCache implements TtlCache {

    private static final Logger log = LoggerFactory.getLogger(RedisTtlCache.class);
    private static final String PREFIX = "cp:";

    private final StringRedisTemplate redis;
    private final MeterRegistry meters;
    private final CircuitGate gate;
    private volatile long lastWarnNanos;

    /** The gate is one bean shared by every Redis use, so a limiter failure also spares the cache its timeouts. */
    RedisTtlCache(StringRedisTemplate redis, MeterRegistry meters, CircuitGate gate) {
        this.redis = redis;
        this.meters = meters;
        this.gate = gate;
    }

    @Override
    public Optional<String> get(String key) {
        if (!gate.allow()) {
            count(key, "skipped");
            return Optional.empty();
        }
        try {
            String v = redis.opsForValue().get(PREFIX + key);
            gate.success();
            count(key, v == null ? "miss" : "hit");
            return Optional.ofNullable(v);
        } catch (RuntimeException e) {
            failed(key, e);
            return Optional.empty();
        }
    }

    @Override
    public void put(String key, String value, Duration ttl) {
        if (!gate.allow()) {
            return;
        }
        try {
            redis.opsForValue().set(PREFIX + key, value, ttl);
            gate.success();
        } catch (RuntimeException e) {
            failed(key, e);
        }
    }

    @Override
    public void evict(String key) {
        // Eviction is attempted even while the gate is open: a missed eviction is the one failure with a correctness cost
        // (a stale role), so it is worth one timeout. The 60 s TTL still bounds the damage if Redis really is down.
        try {
            redis.delete(PREFIX + key);
            gate.success();
        } catch (RuntimeException e) {
            failed(key, e);
        }
    }

    /** The cache family is the key up to its first ':' (for example {@code role} or {@code product}). */
    private void count(String key, String result) {
        int i = key.indexOf(':');
        meters.counter("claimpilot.cache", "cache", i < 0 ? key : key.substring(0, i), "result", result).increment();
    }

    private void failed(String key, RuntimeException e) {
        gate.failure();
        count(key, "error");
        long now = System.nanoTime();
        if (now - lastWarnNanos > Duration.ofSeconds(30).toNanos()) {
            lastWarnNanos = now;
            log.warn("redis unavailable, serving from the database instead: {}", e.toString());
        }
    }
}
