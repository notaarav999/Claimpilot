package com.claimpilot.redis;

import com.claimpilot.support.Api;
import com.claimpilot.support.Containers;
import com.claimpilot.support.ItBase;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Redis is an accelerator, so losing it must slow things down, not take the API down: roles come from the database,
 * products come from the database, the quote limiter falls back to its own buckets. The container is frozen (not
 * stopped) so the connection hangs the way a network partition does.
 */
class RedisOutageIT extends ItBase {

    @Autowired
    MeterRegistry meters;

    @Autowired
    StringRedisTemplate redis;

    @Test
    void theApiKeepsWorkingWhileRedisIsUnreachableAndRecovers() throws Exception {
        String sub = unique("outage");
        Api customer = as(sub);
        var docker = Containers.redis().getDockerClient();
        String container = Containers.redis().getContainerId();
        double errorsBefore = counter("claimpilot.cache", "result", "error");
        double fallbacksBefore = counter("claimpilot.ratelimit.fallback");

        docker.pauseContainerCmd(container).exec();
        try {
            assertThat(customer.get("/v1/me").expect(200).text("role")).isEqualTo("CUSTOMER");
            customer.post("/v1/quotes", quoteBody("health-shield", healthInputs(36_500_000, 30))).expect(201);
            assertThat(manager.get("/v1/products/health-shield").expect(200).body().path("productId").asText())
                    .isEqualTo("health-shield");
            assertThat(manager.get("/v1/me").expect(200).text("role")).isEqualTo("MANAGER");

            // The breaker is open by now, so requests no longer wait out the Redis timeouts (two of them, ~600 ms,
            // per request before the breaker existed).
            long started = System.nanoTime();
            for (int i = 0; i < 5; i++) {
                customer.get("/v1/me").expect(200);
            }
            long perRequestMs = Duration.ofNanos(System.nanoTime() - started).toMillis() / 5;
            assertThat(perRequestMs).as("average request time while Redis is unreachable").isLessThan(250);
            assertThat(counter("claimpilot.cache", "result", "skipped")).as("calls skipped by the open breaker").isGreaterThan(0);
        } finally {
            docker.unpauseContainerCmd(container).exec();
        }

        assertThat(counter("claimpilot.cache", "result", "error")).isGreaterThan(errorsBefore);
        assertThat(counter("claimpilot.ratelimit.fallback")).as("quotes were limited locally").isGreaterThan(fallbacksBefore);

        // after recovery the cache fills again
        long until = System.nanoTime() + Duration.ofSeconds(20).toNanos();
        boolean filled = false;
        while (System.nanoTime() < until && !filled) {
            customer.get("/v1/me").expect(200);
            filled = Boolean.TRUE.equals(redis.hasKey("cp:" + com.claimpilot.staff.adapter.CachedRoleLookup.key(sub)));
            if (!filled) {
                Thread.sleep(300);
            }
        }
        assertThat(filled).as("Redis is used again once it is back").isTrue();
    }

    private double counter(String name, String... tags) {
        var c = meters.find(name).tags(tags).counter();
        return c == null ? 0 : c.count();
    }
}
