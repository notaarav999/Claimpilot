package com.claimpilot.quote.application;

/**
 * Token buckets whose state lives outside the process, so several instances enforce one shared budget. Throws
 * {@link RuntimeException} when the store is unavailable; {@link QuoteRateLimiter} then falls back to its own
 * per-instance buckets rather than rejecting or admitting everything.
 */
public interface DistributedBuckets {

    /** Takes one token, or returns the whole seconds until one is available. */
    long tryTake(String key, int capacity, int perMinute);
}
