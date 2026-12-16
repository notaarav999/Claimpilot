package com.claimpilot.payment.application;

import com.claimpilot.payment.domain.RefundDue;
import com.claimpilot.payment.domain.RefundStatus;
import com.claimpilot.shared.domain.Page;
import com.claimpilot.shared.domain.PageRequest;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface RefundRepository {

    void insert(RefundDue r);

    Optional<RefundDue> find(UUID id);

    /**
     * Claims one attempt: if the refund is PENDING and due, counts the attempt and pushes {@code next_attempt_at}
     * to {@code leaseUntil}, then returns it. Concurrent workers get nothing for the same row, so two instances
     * never pay the same refund at the same moment, and a worker that dies simply lets the lease run out.
     */
    Optional<RefundDue> lease(UUID id, Instant now, Instant leaseUntil);

    List<UUID> dueIds(Instant now, int limit);

    void markDone(UUID id, Instant now);

    void markRetry(UUID id, String error, Instant retryAt);

    void markFailed(UUID id, String error, Instant now);

    /** MANUAL or FAILED back to PENDING, optionally with a new payout destination. */
    boolean requeue(UUID id, String payoutToken, Instant now);

    Page<RefundDue> list(RefundStatus status, UUID policyId, PageRequest page);
}
