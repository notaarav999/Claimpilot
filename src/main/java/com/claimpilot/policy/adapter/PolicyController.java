package com.claimpilot.policy.adapter;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import com.claimpilot.idempotency.adapter.IdempotentResponses;
import com.claimpilot.policy.application.PolicyQuery;
import com.claimpilot.policy.application.PolicyService;
import com.claimpilot.policy.application.PolicyService.EndorseCommand;
import com.claimpilot.policy.application.PolicyViews.EndorsementResult;
import com.claimpilot.policy.application.PolicyViews.History;
import com.claimpilot.policy.application.PolicyViews.PolicyView;
import com.claimpilot.policy.domain.EndorsementChange;
import com.claimpilot.policy.domain.PolicyStatus;
import com.claimpilot.shared.domain.PageRequest;
import com.claimpilot.shared.web.Paged;
import com.claimpilot.shared.security.Caller;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@RestController
@Tag(name = "Policies")
class PolicyController {

    private final PolicyService policies;

    PolicyController(PolicyService policies) {
        this.policies = policies;
    }

    record EndorseRequest(Instant effectiveFrom, Long sumInsuredMinor, Set<String> addRiders, Set<String> removeRiders,
                          Map<String, BigDecimal> numeric, Map<String, String> categorical, boolean cancel,
                          String paymentToken) {
    }

    /**
     * The caller's policies, filterable and sortable. Staff can pass {@code scope=all}. Paging metadata travels in
     * headers so the body stays a plain array.
     */
    @Operation(summary = "Search my policies (or all, for staff) with filters, sorting and paging")
    @GetMapping("/v1/policies")
    ResponseEntity<List<PolicyView>> list(Caller caller,
                                          @RequestParam(required = false) PolicyStatus status,
                                          @RequestParam(required = false) String productId,
                                          @RequestParam(required = false) String number,
                                          @RequestParam(required = false) Instant termEndFrom,
                                          @RequestParam(required = false) Instant termEndTo,
                                          @RequestParam(required = false) String scope,
                                          @RequestParam(required = false) Integer page,
                                          @RequestParam(required = false) Integer size,
                                          @RequestParam(required = false) String sort,
                                          @RequestParam(required = false) String dir) {
        if (scope != null && !scope.equals("all") && !scope.equals("mine")) {
            throw new IllegalArgumentException("scope must be mine or all");
        }
        var query = new PolicyQuery(status, productId, number, termEndFrom, termEndTo, "all".equals(scope));
        var req = PageRequest.of(page, size, sort, dir, PolicyQuery.SORTS, "createdAt", true);
        return Paged.of(policies.search(caller, query, req));
    }

    /** Cover valid at {@code validAt} (default now) as recorded at {@code asOf} (default now). */
    @Operation(summary = "Read a policy; validAt and asOf give a bitemporal view")
    @GetMapping("/v1/policies/{id}")
    PolicyView get(Caller caller, @PathVariable UUID id, @RequestParam(required = false) Instant validAt,
                   @RequestParam(required = false) Instant asOf) {
        return policies.get(caller, id, validAt, asOf);
    }

    @Operation(summary = "Every version of a policy ever recorded")

    @GetMapping("/v1/policies/{id}/history")
    History history(Caller caller, @PathVariable UUID id) {
        return policies.history(caller, id);
    }

    @Operation(summary = "Change a policy mid-term; charges or refunds the pro-rata premium")

    @PostMapping("/v1/policies/{id}/endorsements")
    ResponseEntity<EndorsementResult> endorse(Caller caller, @PathVariable UUID id,
                                              @RequestHeader(name = IdempotentResponses.KEY_HEADER, required = false) String key,
                                              @RequestHeader(name = "If-Match", required = false) String ifMatch,
                                              @RequestBody EndorseRequest r) {
        var change = new EndorsementChange(r.sumInsuredMinor(), r.addRiders(), r.removeRiders(), r.numeric(),
                r.categorical(), r.cancel());
        var cmd = new EndorseCommand(r.effectiveFrom(), change, r.paymentToken());
        return IdempotentResponses.of(policies.endorse(caller, id, key, parseIfMatch(ifMatch), cmd), HttpStatus.CREATED);
    }

    private static Long parseIfMatch(String h) {
        if (h == null || h.isBlank()) {
            return null;
        }
        String v = h.trim().replace("W/", "").replace("\"", "");
        try {
            return Long.parseLong(v);
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("If-Match must be the policy lockVersion");
        }
    }
}
