package com.claimpilot.shared.cache;

import java.time.Duration;
import java.util.Optional;

/**
 * A string cache with per-entry expiry. It is deliberately tiny: callers own serialisation and decide what is safe
 * to cache. Implementations must never throw for an unavailable cache; a failure is a miss, so correctness always
 * rests on the database and the cache only makes things faster.
 */
public interface TtlCache {

    Optional<String> get(String key);

    void put(String key, String value, Duration ttl);

    void evict(String key);
}
