package com.claimpilot.shared.cache;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

class CircuitGateTest {

    private final AtomicLong now = new AtomicLong(1_000_000_000L);
    private final CircuitGate gate = new CircuitGate(Duration.ofSeconds(5), now::get);

    @Test
    void startsClosed() {
        assertThat(gate.allow()).isTrue();
        assertThat(gate.open()).isFalse();
    }

    @Test
    void aFailureOpensItForTheWindowAndThenLetsOneProbeThrough() {
        gate.failure();
        assertThat(gate.allow()).as("skipped right after a failure").isFalse();
        now.addAndGet(Duration.ofSeconds(4).toNanos());
        assertThat(gate.allow()).as("still inside the window").isFalse();
        now.addAndGet(Duration.ofSeconds(1).toNanos());
        assertThat(gate.allow()).as("window over: the next call is the probe").isTrue();
    }

    @Test
    void aFailedProbeReopensItAndASuccessfulOneClosesIt() {
        gate.failure();
        now.addAndGet(Duration.ofSeconds(6).toNanos());
        gate.failure(); // the probe failed
        assertThat(gate.allow()).isFalse();
        now.addAndGet(Duration.ofSeconds(6).toNanos());
        gate.success(); // the next probe worked
        assertThat(gate.allow()).isTrue();
        now.addAndGet(1);
        assertThat(gate.open()).isFalse();
    }

    @Test
    void survivesTheNanoClockWrappingAround() {
        now.set(Long.MAX_VALUE - 1_000);
        gate.failure(); // reopenAt overflows to a negative number
        assertThat(gate.allow()).isFalse();
        now.addAndGet(Duration.ofSeconds(6).toNanos());
        assertThat(gate.allow()).isTrue();
    }
}
