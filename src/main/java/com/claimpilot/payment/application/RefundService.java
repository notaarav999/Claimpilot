package com.claimpilot.payment.application;

import com.claimpilot.payment.domain.Payment;
import com.claimpilot.payment.domain.PaymentKind;
import com.claimpilot.payment.domain.RefundDue;
import com.claimpilot.payment.domain.RefundKind;
import com.claimpilot.payment.domain.RefundStatus;
import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.domain.Page;
import com.claimpilot.shared.domain.PageRequest;
import com.claimpilot.shared.error.ApiException;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Pays what the company owes, reliably.
 *
 * <ol>
 *   <li>{@link #owe} writes the debt inside the business transaction that created it (atomic with the endorsement).</li>
 *   <li>{@link #attempt} leases the row, calls the gateway outside any transaction, then records the result. A gateway
 *       key fixed at creation makes every attempt idempotent.</li>
 *   <li>A failed attempt is rescheduled with exponential backoff; after {@code maxAttempts} the refund becomes FAILED,
 *       which is counted, logged at ERROR and listed for managers. It is never discarded.</li>
 * </ol>
 */
@Service
public class RefundService {

    private static final Logger log = LoggerFactory.getLogger(RefundService.class);
    private static final Duration LEASE = Duration.ofMinutes(2);

    private final RefundRepository refunds;
    private final PaymentService payments;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final ClaimPilotProperties.Refunds cfg;
    private final MeterRegistry meters;

    public RefundService(RefundRepository refunds, PaymentService payments, TransactionTemplate tx, Clock clock,
                         ClaimPilotProperties props, MeterRegistry meters) {
        this.refunds = refunds;
        this.payments = payments;
        this.tx = tx;
        this.clock = clock;
        this.cfg = props.refunds();
        this.meters = meters;
    }

    /** Records a debt in the caller's transaction. A missing payout token parks it as MANUAL rather than losing it. */
    @Transactional(propagation = Propagation.MANDATORY)
    public UUID owe(UUID policyId, RefundKind kind, long amountMinor, String gatewayKey, String payoutToken,
                    Instant periodStart) {
        RefundDue due = RefundDue.owed(policyId, kind, amountMinor, gatewayKey, payoutToken, periodStart,
                clock.instant());
        refunds.insert(due);
        if (due.status() == RefundStatus.MANUAL) {
            log.warn("refund {} of {} paise on policy {} has no payout token; waiting for a manager", due.id(),
                    amountMinor, policyId);
            count("manual");
        }
        return due.id();
    }

    /**
     * One attempt at one refund. Returns the ledger entry when the money moved. Never throws for gateway problems:
     * those are recorded on the row and retried.
     */
    public Optional<Payment> attempt(UUID id) {
        Instant now = clock.instant();
        Optional<RefundDue> leased = refunds.lease(id, now, now.plus(LEASE));
        if (leased.isEmpty()) {
            return Optional.empty();
        }
        RefundDue due = leased.get();
        try {
            var result = payments.payout(due.gatewayKey(), due.payoutToken(), due.amountMinor());
            if (result.approved()) {
                Payment recorded = tx.execute(s -> {
                    Payment p = payments.record(due.policyId(), PaymentKind.REFUND, due.periodStart(),
                            -due.amountMinor(), due.gatewayKey(), result);
                    refunds.markDone(due.id(), clock.instant());
                    return p;
                });
                count("done");
                return Optional.ofNullable(recorded);
            }
            failed(due, "declined: " + result.declineReason());
        } catch (RuntimeException e) {
            failed(due, e.getClass().getSimpleName() + ": " + e.getMessage());
        }
        return Optional.empty();
    }

    private void failed(RefundDue due, String error) {
        Instant now = clock.instant();
        if (due.attempts() >= cfg.maxAttempts()) {
            refunds.markFailed(due.id(), error, now);
            count("failed");
            log.error("refund {} of {} paise on policy {} FAILED after {} attempts: {}", due.id(), due.amountMinor(),
                    due.policyId(), due.attempts(), error);
            return;
        }
        long factor = 1L << Math.min(due.attempts() - 1, 20);
        Duration delay = cfg.baseDelay().multipliedBy(factor);
        if (delay.compareTo(cfg.maxDelay()) > 0) {
            delay = cfg.maxDelay();
        }
        refunds.markRetry(due.id(), error, now.plus(delay));
        count("retry");
        log.warn("refund {} attempt {} failed, retrying in {}: {}", due.id(), due.attempts(), delay, error);
    }

    /** Called by the scheduler: works through everything that is due. Returns how many refunds were paid. */
    public int retryDue(int limit) {
        int paid = 0;
        List<UUID> ids = refunds.dueIds(clock.instant(), limit);
        for (UUID id : ids) {
            if (attempt(id).isPresent()) {
                paid++;
            }
        }
        return paid;
    }

    /** Manager action: a destination for a MANUAL refund, or a second chance for a FAILED one. */
    public Optional<Payment> requeue(UUID id, String payoutToken) {
        RefundDue due = refunds.find(id).orElseThrow(() -> ApiException.notFound("refund"));
        if (due.status() == RefundStatus.DONE || due.status() == RefundStatus.PENDING) {
            throw ApiException.conflict("refund-not-stuck", "refund is already " + due.status());
        }
        String token = payoutToken != null && !payoutToken.isBlank() ? payoutToken : due.payoutToken();
        if (token == null) {
            throw ApiException.invalid("payout-token-required", "this refund has no payout destination; send payoutToken");
        }
        refunds.requeue(id, token, clock.instant());
        return attempt(id);
    }

    public Page<RefundDue> list(RefundStatus status, UUID policyId, PageRequest page) {
        return refunds.list(status, policyId, page);
    }

    public Optional<RefundDue> find(UUID id) {
        return refunds.find(id);
    }

    private void count(String result) {
        meters.counter("claimpilot.refunds", "result", result).increment();
    }
}
