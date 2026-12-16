package com.claimpilot.payment.domain;

public enum RefundKind {
    /** An endorsement lowered the premium, so the customer is owed the difference. */
    ENDORSEMENT_REFUND,
    /** The customer was charged for an endorsement that then failed to commit; give it back. */
    COMPENSATION
}
