package com.claimpilot.claim.application;

import com.claimpilot.claim.domain.ClaimStatus;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

/**
 * Everything a claims list can be narrowed by; every field is optional and they combine with AND.
 *
 * @param number        claim number prefix, case-insensitive ({@code CL-00012})
 * @param minFraudScore staff only; customers never see fraud scores, so they cannot filter on them either
 */
public record ClaimQuery(ClaimStatus status, UUID policyId, String coverageCode, String number, Long minClaimedMinor,
                         Long maxClaimedMinor, Instant reportedFrom, Instant reportedTo, Instant lossFrom,
                         Instant lossTo, Boolean stpEligible, Double minFraudScore) {

    public static final Set<String> SORTS = Set.of("reportedAt", "lossAt", "claimedMinor", "status", "number",
            "fraudScore");
    public static final Set<String> STAFF_ONLY_SORTS = Set.of("fraudScore");

    public static ClaimQuery byStatus(ClaimStatus status) {
        return new ClaimQuery(status, null, null, null, null, null, null, null, null, null, null, null);
    }
}
