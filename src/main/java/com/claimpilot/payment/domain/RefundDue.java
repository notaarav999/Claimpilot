package com.claimpilot.payment.domain;

import java.time.Instant;
import java.util.UUID;

/**
 * Money the company owes a customer, recorded in the same transaction as the decision that created the debt, so
 * a crash or a gateway outage between "decide" and "pay" can no longer lose it.
 *
 * <p>{@code gatewayKey} is sent on every attempt, so however many times a retry runs the gateway pays once.
 */
public record RefundDue(UUID id, UUID policyId, RefundKind kind, long amountMinor, String gatewayKey,
                        String payoutToken, Instant periodStart, RefundStatus status, int attempts,
                        Instant nextAttemptAt, String lastError, Instant createdAt, Instant completedAt) {

    public static RefundDue owed(UUID policyId, RefundKind kind, long amountMinor, String gatewayKey,
                                 String payoutToken, Instant periodStart, Instant now) {
        return new RefundDue(UUID.randomUUID(), policyId, kind, amountMinor, gatewayKey, payoutToken, periodStart,
                payoutToken == null ? RefundStatus.MANUAL : RefundStatus.PENDING, 0, now, null, now, null);
    }
}
