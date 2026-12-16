package com.claimpilot.shared.cache;

import java.time.Duration;
import java.util.function.LongSupplier;

/**
 * A minimal circuit breaker for an optional dependency. After a failure the gate stays open for a short window, during
 * which callers skip the dependency entirely instead of each waiting out its timeout; when the window ends, the next call
 * goes through as a probe. A success closes the gate, another failure reopens it.
 *
 * <p>Without it, a dead Redis costs every request two client timeouts (one read, one write), about 600 ms with the
 * 300 ms setting. With it, only the first request after each window pays, and the others behave as if there were no cache.
 * The state is deliberately racy-but-safe: two threads may both probe, which only costs one extra timeout.
 */
public final class CircuitGate {

    private final long openNanos;
    private final LongSupplier nanoTime;
    private volatile boolean tripped;
    private volatile long reopenAt;

    public CircuitGate(Duration openFor) {
        this(openFor, System::nanoTime);
    }

    CircuitGate(Duration openFor, LongSupplier nanoTime) {
        this.openNanos = openFor.toNanos();
        this.nanoTime = nanoTime;
    }

    /** True when the dependency may be called (the gate is closed, or its window has passed and this call is the probe). */
    public boolean allow() {
        return !tripped || nanoTime.getAsLong() - reopenAt >= 0;
    }

    public void failure() {
        reopenAt = nanoTime.getAsLong() + openNanos;
        tripped = true;
    }

    public void success() {
        tripped = false;
    }

    public boolean open() {
        return !allow();
    }
}
