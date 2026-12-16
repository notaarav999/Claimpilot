package com.claimpilot.payment.domain;

public enum RefundStatus {
    /** Owed and being retried with backoff. */
    PENDING,
    /** Paid out and recorded in the ledger. */
    DONE,
    /** Retries exhausted. A manager has to look at it; it is never silently dropped. */
    FAILED,
    /** No payout destination on file, so it cannot be retried until one is supplied. */
    MANUAL
}
