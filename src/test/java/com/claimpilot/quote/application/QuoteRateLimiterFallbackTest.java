package com.claimpilot.quote.application;

import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.error.RateLimitedException;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class QuoteRateLimiterFallbackTest {

    private final ClaimPilotProperties.Quotes cfg = new ClaimPilotProperties.Quotes(60, 2, Duration.ofMinutes(30));

    @Test
    void whenTheSharedStoreFailsTheLimiterStillLimitsLocallyAndCountsTheFallback() {
        Counter fallbacks = new SimpleMeterRegistry().counter("fallback");
        DistributedBuckets down = (key, capacity, perMinute) -> {
            throw new IllegalStateException("redis down");
        };
        var limiter = new QuoteRateLimiter(cfg, () -> 0L, down, fallbacks);

        limiter.acquire("s");
        limiter.acquire("s");
        assertThatThrownBy(() -> limiter.acquire("s")).isInstanceOf(RateLimitedException.class);
        assertThat(fallbacks.count()).isEqualTo(3);
        limiter.acquire("other");
    }

    @Test
    void theSharedStoreDecidesWhenItIsAvailableAndItsWaitBecomesRetryAfter() {
        AtomicInteger calls = new AtomicInteger();
        DistributedBuckets shared = (key, capacity, perMinute) -> {
            calls.incrementAndGet();
            assertThat(key).isEqualTo("quote:s");
            assertThat(capacity).isEqualTo(2);
            assertThat(perMinute).isEqualTo(60);
            return calls.get() > 2 ? 17 : 0;
        };
        var limiter = new QuoteRateLimiter(cfg, () -> 0L, shared, null);
        limiter.acquire("s");
        limiter.acquire("s");
        assertThatThrownBy(() -> limiter.acquire("s")).isInstanceOfSatisfying(RateLimitedException.class,
                e -> assertThat(e.retryAfterSeconds()).isEqualTo(17));
    }
}
