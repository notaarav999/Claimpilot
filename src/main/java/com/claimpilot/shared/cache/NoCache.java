package com.claimpilot.shared.cache;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Optional;

/** Used when {@code claimpilot.redis.enabled=false}: every read is a miss, so the app runs on the database alone. */
@Component
@ConditionalOnProperty(name = "claimpilot.redis.enabled", havingValue = "false")
class NoCache implements TtlCache {

    @Override
    public Optional<String> get(String key) {
        return Optional.empty();
    }

    @Override
    public void put(String key, String value, Duration ttl) {
    }

    @Override
    public void evict(String key) {
    }
}
