package com.claimpilot.payment.adapter;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import com.claimpilot.payment.application.RefundService;
import com.claimpilot.payment.domain.RefundDue;
import com.claimpilot.payment.domain.RefundStatus;
import com.claimpilot.shared.domain.PageRequest;
import com.claimpilot.shared.error.ApiException;
import com.claimpilot.shared.security.Caller;
import com.claimpilot.shared.security.Role;
import com.claimpilot.shared.web.Paged;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** Managers' view of money owed to customers, including anything stuck. */
@RestController
@Tag(name = "Refunds")
class RefundController {

    private final RefundService refunds;

    RefundController(RefundService refunds) {
        this.refunds = refunds;
    }

    record RefundView(UUID id, UUID policyId, String kind, long amountMinor, String status, int attempts,
                      Instant nextAttemptAt, String lastError, Instant createdAt, Instant completedAt) {
        static RefundView of(RefundDue r) {
            return new RefundView(r.id(), r.policyId(), r.kind().name(), r.amountMinor(), r.status().name(),
                    r.attempts(), r.nextAttemptAt(), r.lastError(), r.createdAt(), r.completedAt());
        }
    }

    record RetryRequest(String payoutToken) {
    }

    @Operation(summary = "Manager: list money owed to customers, filtered and paged")

    @GetMapping("/v1/refunds")
    ResponseEntity<List<RefundView>> list(Caller caller, @RequestParam(required = false) RefundStatus status,
                                          @RequestParam(required = false) UUID policyId,
                                          @RequestParam(required = false) Integer page,
                                          @RequestParam(required = false) Integer size,
                                          @RequestParam(required = false) String sort,
                                          @RequestParam(required = false) String dir) {
        caller.require(Role.MANAGER);
        var req = PageRequest.of(page, size, sort, dir, JdbcRefundRepository.sortKeys(), "createdAt", true);
        return Paged.of(refunds.list(status, policyId, req).map(RefundView::of));
    }

    @Operation(summary = "Manager: read one refund")

    @GetMapping("/v1/refunds/{id}")
    RefundView get(Caller caller, @PathVariable UUID id) {
        caller.require(Role.MANAGER);
        return refunds.find(id).map(RefundView::of).orElseThrow(() -> ApiException.notFound("refund"));
    }

    /** Supplies a destination for a MANUAL refund or retries a FAILED one right away. */
    @Operation(summary = "Manager: retry a failed refund or supply a payout destination for a manual one")
    @PostMapping("/v1/refunds/{id}/retry")
    RefundView retry(Caller caller, @PathVariable UUID id, @RequestBody(required = false) RetryRequest r) {
        caller.require(Role.MANAGER);
        refunds.requeue(id, r == null ? null : r.payoutToken());
        return refunds.find(id).map(RefundView::of).orElseThrow(() -> ApiException.notFound("refund"));
    }
}
