package com.claimpilot.redis;

import com.claimpilot.quote.application.DistributedBuckets;
import com.claimpilot.quote.application.QuoteRateLimiter;
import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.error.RateLimitedException;
import com.claimpilot.staff.adapter.CachedRoleLookup;
import com.claimpilot.support.Api;
import com.claimpilot.support.ItBase;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** What Redis is used for, and the consistency story of each use. */
class RedisIT extends ItBase {

    @Autowired
    StringRedisTemplate redis;

    @Autowired
    MeterRegistry meters;

    @Autowired
    DistributedBuckets buckets;

    @Autowired
    ObjectMapper json;

    private double cacheCount(String cache, String result) {
        var c = meters.find("claimpilot.cache").tags("cache", cache, "result", result).counter();
        return c == null ? 0 : c.count();
    }

    @Test
    void roleIsCachedEvictedWhenItChangesAndExpiresOnItsOwn() throws Exception {
        String sub = unique("rolecache");
        Api c = as(sub);
        String key = "cp:" + CachedRoleLookup.key(sub);
        assertThat(key).as("keys hold a hash, never the subject").doesNotContain(sub).doesNotContain("@");
        assertThat(redis.hasKey(key)).isFalse();

        assertThat(c.get("/v1/me").expect(200).text("role")).isEqualTo("CUSTOMER");
        assertThat(redis.opsForValue().get(key)).as("customers are cached too (negative entry)").isEqualTo("-");
        assertThat(redis.getExpire(key)).isBetween(1L, 30L);

        // changed behind the cache's back: nothing evicted it, so the cached answer is still served
        db.sql("insert into staff (subject, role) values (?, 'ASSESSOR')").param(sub).update();
        assertThat(c.get("/v1/me").expect(200).text("role")).isEqualTo("CUSTOMER");

        // changed through the API: the entry is evicted and the new role is visible on the very next request
        manager.put("/v1/staff/" + sub, Map.of("role", "AGENT")).expect(204);
        assertThat(redis.hasKey(key)).isFalse();
        assertThat(c.get("/v1/me").expect(200).text("role")).isEqualTo("AGENT");
        assertThat(redis.opsForValue().get(key)).isEqualTo("AGENT");
        assertThat(redis.getExpire(key)).isBetween(31L, 60L);

        // a lost eviction is bounded by the TTL: change the row directly, then let the entry expire
        db.sql("update staff set role = 'MANAGER' where subject = ?").param(sub).update();
        assertThat(c.get("/v1/me").expect(200).text("role")).isEqualTo("AGENT");
        redis.expire(key, Duration.ofMillis(300));
        Thread.sleep(600);
        assertThat(c.get("/v1/me").expect(200).text("role")).isEqualTo("MANAGER");

        manager.delete("/v1/staff/" + sub).expect(204);
        assertThat(c.get("/v1/me").expect(200).text("role")).isEqualTo("CUSTOMER");
    }

    @Test
    void publishedVersionsAreCachedAndLatestIsEvictedByAPublish() throws Exception {
        String id = "cache-test-" + UUID.randomUUID().toString().substring(0, 6).replaceAll("[0-9]", "x");
        JsonNode template = manager.get("/v1/products/health-shield").expect(200).body();
        ObjectNode draft = json.createObjectNode();
        for (String f : new String[]{"line", "coverages", "riders", "rating", "claimRules"}) {
            draft.set(f, template.get(f));
        }
        draft.put("productId", id).put("name", "Cache test v1");
        assertThat(manager.post("/v1/products", draft).expect(201).body().path("version").asInt()).isEqualTo(1);

        double hits = cacheCount("product", "hit");
        for (int i = 0; i < 3; i++) {
            assertThat(manager.get("/v1/products/" + id).expect(200).body().path("version").asInt()).isEqualTo(1);
        }
        assertThat(cacheCount("product", "hit") - hits).as("first read fills, the next two hit").isEqualTo(2);
        assertThat(redis.hasKey("cp:product:" + id + ":latest")).isTrue();

        // publishing v2 must show up at once even though v1 was cached as "latest"
        draft.put("name", "Cache test v2");
        manager.post("/v1/products", draft).expect(201);
        assertThat(manager.get("/v1/products/" + id).expect(200).body().path("version").asInt()).isEqualTo(2);
        assertThat(manager.get("/v1/products/" + id).expect(200).text("name")).isEqualTo("Cache test v2");

        // published versions are immutable, so a pinned version is cached for long and always correct
        assertThat(manager.get("/v1/products/" + id + "/versions/1").expect(200).text("name")).isEqualTo("Cache test v1");
        assertThat(redis.hasKey("cp:product:" + id + ":v1")).isTrue();
        assertThat(redis.getExpire("cp:product:" + id + ":v1")).isGreaterThan(Duration.ofMinutes(50).toSeconds());
        assertThat(manager.get("/v1/products/" + id + "/versions/1").expect(200).text("name")).isEqualTo("Cache test v1");

        // a cached entry that cannot be read is treated as a miss and rebuilt from the database
        redis.opsForValue().set("cp:product:" + id + ":v1", "{not json", Duration.ofMinutes(1));
        assertThat(manager.get("/v1/products/" + id + "/versions/1").expect(200).text("name")).isEqualTo("Cache test v1");
    }

    @Test
    void twoInstancesShareOneQuoteBudget() {
        var cfg = new ClaimPilotProperties.Quotes(1, 5, Duration.ofMinutes(30));
        QuoteRateLimiter instanceA = new QuoteRateLimiter(cfg, System::nanoTime, buckets, null);
        QuoteRateLimiter instanceB = new QuoteRateLimiter(cfg, System::nanoTime, buckets, null);
        String subject = unique("shared");

        for (int i = 0; i < 3; i++) {
            instanceA.acquire(subject);
        }
        for (int i = 0; i < 2; i++) {
            instanceB.acquire(subject);
        }
        // five tokens in total across both instances, not five each
        assertThatThrownBy(() -> instanceA.acquire(subject)).isInstanceOf(RateLimitedException.class);
        assertThatThrownBy(() -> instanceB.acquire(subject)).isInstanceOf(RateLimitedException.class);
        instanceA.acquire(unique("someone-else"));

        String key = "cp:rl:quote:" + subject;
        assertThat(redis.getExpire(key, TimeUnit.SECONDS)).as("idle buckets expire by themselves")
                .isBetween(1L, 302L);
        assertThat(redis.opsForHash().get(key, "tokens")).isNotNull();
    }

    @Test
    void theBucketRefillsOverTime() throws Exception {
        // 600 per minute = one token per 100 ms
        var cfg = new ClaimPilotProperties.Quotes(600, 2, Duration.ofMinutes(30));
        QuoteRateLimiter limiter = new QuoteRateLimiter(cfg, System::nanoTime, buckets, null);
        String subject = unique("refill");
        limiter.acquire(subject);
        limiter.acquire(subject);
        assertThatThrownBy(() -> limiter.acquire(subject)).isInstanceOf(RateLimitedException.class);
        Thread.sleep(350);
        limiter.acquire(subject);
    }
}
