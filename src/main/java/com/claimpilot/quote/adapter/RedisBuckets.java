package com.claimpilot.quote.adapter;

import com.claimpilot.quote.application.DistributedBuckets;
import com.claimpilot.shared.cache.CircuitGate;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Token bucket in one atomic Lua script. Refill, check and take happen inside Redis in a single step, so two
 * instances can never both spend the last token (a read-modify-write from the application would race). Time comes
 * from Redis itself ({@code TIME}), so instances with skewed clocks still agree. An idle bucket expires after the time
 * it needs to refill completely, so abandoned subjects cost no memory (the in-memory limiter needs a sweep for that).
 */
@Component
@ConditionalOnProperty(name = "claimpilot.redis.enabled", havingValue = "true", matchIfMissing = true)
class RedisBuckets implements DistributedBuckets {

    private final StringRedisTemplate redis;
    private final CircuitGate gate;
    private final DefaultRedisScript<Long> script = new DefaultRedisScript<>();

    RedisBuckets(StringRedisTemplate redis, CircuitGate gate) {
        this.redis = redis;
        this.gate = gate;
        script.setLocation(new ClassPathResource("redis/token-bucket.lua"));
        script.setResultType(Long.class);
    }

    @Override
    public long tryTake(String key, int capacity, int perMinute) {
        if (!gate.allow()) {
            // Throwing is the contract: the limiter catches it and enforces the limit locally (counted as a fallback).
            throw new IllegalStateException("redis circuit is open");
        }
        try {
            Long wait = redis.execute(script, List.of("cp:rl:" + key), Integer.toString(capacity),
                    Double.toString(perMinute / 60.0));
            gate.success();
            return wait == null ? 0 : wait;
        } catch (RuntimeException e) {
            gate.failure();
            throw e;
        }
    }
}
