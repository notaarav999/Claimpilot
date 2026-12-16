package com.claimpilot.quote.application;

import com.claimpilot.quote.domain.TokenBucket;
import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.error.RateLimitedException;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;

/**
 * Per-subject quote limit. Pricing is cheap, but quote spam is how rating tables get scraped.
 *
 * <p>With Redis the budget is shared by every instance (one atomic Lua token bucket per subject). If Redis is
 * disabled or fails, the limiter falls back to its own in-memory buckets, so the limit then applies per instance:
 * degraded, but still a limit, and the request is never failed because of the limiter's own infrastructure.
 */
@Component
public class QuoteRateLimiter {

    private final ConcurrentHashMap<String, TokenBucket> buckets = new ConcurrentHashMap<>();
    private final ClaimPilotProperties.Quotes cfg;
    private final LongSupplier nanos;
    private final DistributedBuckets shared;
    private final Counter fallbacks;

    @Autowired
    public QuoteRateLimiter(ClaimPilotProperties props, ObjectProvider<DistributedBuckets> shared,
                            MeterRegistry meters) {
        this(props.quotes(), System::nanoTime, shared.getIfAvailable(),
                Counter.builder("claimpilot.ratelimit.fallback").description("limits enforced locally because the "
                        + "shared store failed").register(meters));
    }

    /** In-memory only. */
    QuoteRateLimiter(ClaimPilotProperties.Quotes cfg, LongSupplier nanos) {
        this(cfg, nanos, null, null);
    }

    public QuoteRateLimiter(ClaimPilotProperties.Quotes cfg, LongSupplier nanos, DistributedBuckets shared,
                     Counter fallbacks) {
        this.cfg = cfg;
        this.nanos = nanos;
        this.shared = shared;
        this.fallbacks = fallbacks;
    }

    public void acquire(String subject) {
        long wait;
        if (shared != null) {
            try {
                wait = shared.tryTake("quote:" + subject, cfg.burst(), cfg.perMinute());
            } catch (RuntimeException e) {
                if (fallbacks != null) {
                    fallbacks.increment();
                }
                wait = local(subject);
            }
        } else {
            wait = local(subject);
        }
        if (wait > 0) {
            throw new RateLimitedException("too many quotes; slow down", (int) Math.min(wait, 3600));
        }
    }

    private long local(String subject) {
        long now = nanos.getAsLong();
        if (buckets.size() > 10_000) {
            buckets.entrySet().removeIf(e -> {
                synchronized (e.getValue()) {
                    return e.getValue().full(now);
                }
            });
        }
        TokenBucket b = buckets.computeIfAbsent(subject, s -> new TokenBucket(cfg.burst(), cfg.perMinute(), now));
        synchronized (b) {
            return b.tryTake(now);
        }
    }
}
