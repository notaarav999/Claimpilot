package com.claimpilot.policy.application;

import com.claimpilot.policy.domain.EndorsementChange;
import com.claimpilot.policy.domain.Policy;
import com.claimpilot.policy.domain.PolicyStatus;
import com.claimpilot.policy.domain.PolicyVersion;

import com.claimpilot.shared.domain.Page;
import com.claimpilot.shared.domain.PageRequest;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface PolicyRepository {

    void insert(Policy p);

    Optional<Policy> find(UUID id);

    /** Filtered page of policies; {@code scopeSubject} limits to those the subject holds or sold (null = all). */
    Page<Policy> search(PolicyQuery query, String scopeSubject, PageRequest page);

    /** Rows we currently believe, in valid-time order. */
    List<PolicyVersion> current(UUID policyId);

    /** The row valid at {@code validAt} as recorded at {@code asOf}. */
    Optional<PolicyVersion> at(UUID policyId, Instant validAt, Instant asOf);

    List<PolicyVersion> history(UUID policyId);

    /** Optimistic lock: bumps the version only if it is still {@code expected}. */
    boolean bump(UUID id, long expected);

    /** Ends the record-time of current rows; false if any of them was no longer current. */
    boolean close(List<Long> ids, Instant recordedAt);

    void insertVersions(UUID policyId, List<PolicyVersion> rows);

    void insertEndorsement(UUID id, UUID policyId, Instant effectiveFrom, EndorsementChange change,
                           long premiumDeltaMinor, Instant recordedAt, String createdBy);

    void setStatus(UUID id, PolicyStatus status, Instant graceUntil);

    /** Reads the policy row with {@code FOR UPDATE}, serialising renewals, payments and lapses on it. */
    Optional<Policy> lock(UUID id);

    /** Moves the policy into a new term (and bumps its lock version so a stale endorsement can't land). */
    void startTerm(UUID id, int productVersion, Instant termStart, Instant termEnd, PolicyStatus status,
                   Instant graceUntil);
}
