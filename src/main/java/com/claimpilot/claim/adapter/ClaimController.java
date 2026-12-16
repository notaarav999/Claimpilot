package com.claimpilot.claim.adapter;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import com.claimpilot.claim.application.ClaimQuery;
import com.claimpilot.claim.application.ClaimService;
import com.claimpilot.claim.application.ClaimViews.ApproveResult;
import com.claimpilot.claim.application.ClaimViews.AssessCommand;
import com.claimpilot.claim.application.ClaimViews.ClaimView;
import com.claimpilot.claim.application.ClaimViews.FnolCommand;
import com.claimpilot.claim.application.ClaimViews.FnolResult;
import com.claimpilot.claim.application.ClaimViews.Upload;
import com.claimpilot.claim.domain.ClaimStatus;
import com.claimpilot.idempotency.adapter.IdempotentResponses;
import com.claimpilot.shared.domain.PageRequest;
import com.claimpilot.shared.security.Caller;
import com.claimpilot.shared.web.Paged;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@Tag(name = "Claims")
class ClaimController {

    private final ClaimService claims;

    ClaimController(ClaimService claims) {
        this.claims = claims;
    }

    record SettleRequest(String payoutToken) {
    }

    @Operation(summary = "Report a claim (first notice of loss) and receive presigned upload URLs")

    @PostMapping("/v1/claims")
    ResponseEntity<FnolResult> report(Caller caller,
                                      @RequestHeader(name = IdempotentResponses.KEY_HEADER, required = false) String key,
                                      @RequestBody FnolCommand cmd) {
        return IdempotentResponses.of(claims.report(caller, key, cmd), HttpStatus.CREATED);
    }

    /**
     * Claims the caller may see. Filters combine with AND; the body stays a plain array and the paging metadata is in
     * the {@code X-Total-Count}, {@code X-Page}, {@code X-Page-Size}, {@code X-Total-Pages} and {@code Link} headers.
     */
    @Operation(summary = "Search claims: filter, sort and page (metadata in X-* headers)")
    @GetMapping("/v1/claims")
    ResponseEntity<List<ClaimView>> list(Caller caller,
                                         @RequestParam(required = false) ClaimStatus status,
                                         @RequestParam(required = false) UUID policyId,
                                         @RequestParam(required = false) String coverageCode,
                                         @RequestParam(required = false) String number,
                                         @RequestParam(required = false) Long minClaimedMinor,
                                         @RequestParam(required = false) Long maxClaimedMinor,
                                         @RequestParam(required = false) Instant reportedFrom,
                                         @RequestParam(required = false) Instant reportedTo,
                                         @RequestParam(required = false) Instant lossFrom,
                                         @RequestParam(required = false) Instant lossTo,
                                         @RequestParam(required = false) Boolean stpEligible,
                                         @RequestParam(required = false) Double minFraudScore,
                                         @RequestParam(required = false) Integer page,
                                         @RequestParam(required = false) Integer size,
                                         @RequestParam(required = false) String sort,
                                         @RequestParam(required = false) String dir) {
        var query = new ClaimQuery(status, policyId, coverageCode, number, minClaimedMinor, maxClaimedMinor,
                reportedFrom, reportedTo, lossFrom, lossTo, stpEligible, minFraudScore);
        var req = PageRequest.of(page, size, sort, dir, ClaimQuery.SORTS, "reportedAt", true);
        return Paged.of(claims.search(caller, query, req));
    }

    @Operation(summary = "Read a claim with documents, history, approvals and settlement")

    @GetMapping("/v1/claims/{id}")
    ClaimView get(Caller caller, @PathVariable UUID id) {
        return claims.get(caller, id);
    }

    @Operation(summary = "Get a fresh presigned upload URL for a document")

    @PostMapping("/v1/claims/{id}/documents/{documentId}/upload-url")
    Upload uploadUrl(Caller caller, @PathVariable UUID id, @PathVariable UUID documentId) {
        return claims.uploadUrl(caller, id, documentId);
    }

    @Operation(summary = "Confirm a document was uploaded; triggers triage once all are in")

    @PostMapping("/v1/claims/{id}/documents/{documentId}/uploaded")
    ClaimView uploaded(Caller caller, @PathVariable UUID id, @PathVariable UUID documentId) {
        return claims.documentUploaded(caller, id, documentId);
    }

    @Operation(summary = "Staff: push a claim into rule-based triage now")

    @PostMapping("/v1/claims/{id}/triage")
    ClaimView triage(Caller caller, @PathVariable UUID id) {
        return claims.triage(caller, id);
    }

    @Operation(summary = "Assessor: record the assessed amount and outcome")

    @PostMapping("/v1/claims/{id}/assess")
    ClaimView assess(Caller caller, @PathVariable UUID id, @RequestBody AssessCommand cmd) {
        return claims.assess(caller, id, cmd);
    }

    /**
     * 200 when this sign-off approves the claim, 202 when it is recorded but more authority is needed. A replay
     * repeats whichever the first call returned.
     */
    @Operation(summary = "Sign off a claim; 202 when more authority is still required")
    @PostMapping("/v1/claims/{id}/approve")
    ResponseEntity<ApproveResult> approve(Caller caller, @PathVariable UUID id,
                                          @RequestHeader(name = IdempotentResponses.KEY_HEADER, required = false) String key) {
        var r = claims.approve(caller, id, key);
        HttpStatus status = "APPROVED".equals(r.value().decision()) ? HttpStatus.OK : HttpStatus.ACCEPTED;
        return IdempotentResponses.keepingStatus(r, status);
    }

    @Operation(summary = "Retry the payout of an approved claim, optionally to a new destination")

    @PostMapping("/v1/claims/{id}/settle")
    ClaimView settle(Caller caller, @PathVariable UUID id, @RequestBody(required = false) SettleRequest r) {
        return claims.settle(caller, id, r == null ? null : r.payoutToken());
    }
}
