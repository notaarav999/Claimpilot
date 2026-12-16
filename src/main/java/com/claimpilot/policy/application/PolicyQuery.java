package com.claimpilot.policy.application;

import com.claimpilot.policy.domain.PolicyStatus;

import java.time.Instant;
import java.util.Set;

/** Optional policy filters, combined with AND. {@code number} is a case-insensitive prefix. */
public record PolicyQuery(PolicyStatus status, String productId, String number, Instant termEndFrom,
                          Instant termEndTo, boolean allPolicies) {

    public static final Set<String> SORTS = Set.of("createdAt", "termEnd", "number", "status");
}
