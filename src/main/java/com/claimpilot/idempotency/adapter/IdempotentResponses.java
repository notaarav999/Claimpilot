package com.claimpilot.idempotency.adapter;

import com.claimpilot.idempotency.application.Idempotent;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

/**
 * First call answers {@code created}; a replay answers 200 with {@code Idempotent-Replayed: true}. Endpoints whose
 * original status carries meaning (approval: 200 approved vs 202 escalated) use {@link #keepingStatus}, so a retry
 * sees exactly what the first call saw.
 */
public final class IdempotentResponses {

    public static final String KEY_HEADER = "Idempotency-Key";

    private IdempotentResponses() {
    }

    public static <T> ResponseEntity<T> of(Idempotent<T> r, HttpStatus created) {
        if (r.replayed()) {
            return ResponseEntity.ok().header("Idempotent-Replayed", "true").body(r.value());
        }
        return ResponseEntity.status(created).body(r.value());
    }

    /** Like {@link #of} but a replay repeats {@code status} (still flagged with {@code Idempotent-Replayed}). */
    public static <T> ResponseEntity<T> keepingStatus(Idempotent<T> r, HttpStatus status) {
        var builder = ResponseEntity.status(status);
        if (r.replayed()) {
            builder.header("Idempotent-Replayed", "true");
        }
        return builder.body(r.value());
    }
}
