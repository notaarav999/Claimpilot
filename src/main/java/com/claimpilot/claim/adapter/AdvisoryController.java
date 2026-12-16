package com.claimpilot.claim.adapter;

import com.claimpilot.claim.application.ClaimService;
import com.claimpilot.claim.application.ClaimViews.ClaimView;
import com.claimpilot.shared.error.ApiException;
import com.claimpilot.shared.security.Caller;
import com.claimpilot.shared.security.Role;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * Advisory insights for a claims officer: a summary and risk indicators from the separate AI service.
 *
 * <p>The service only ever receives facts this system already holds and verified, and its answer is passed back inside
 * its own advisory envelope ({@code advisory: true}, disclaimer), never merged into the claim record. Nothing here
 * changes a claim's state, and the claim API works identically when the service is switched off or unreachable (the
 * officer simply gets a 503 for this one endpoint).
 */
@RestController
@Tag(name = "Advisory AI", description = "Optional, advisory-only insights; never decides a claim")
class AdvisoryController {

    private final ClaimService claims;
    private final AiServiceClient ai;
    private final ObjectMapper json;

    AdvisoryController(ClaimService claims, AiServiceClient ai, ObjectMapper json) {
        this.claims = claims;
        this.ai = ai;
        this.json = json;
    }

    @Operation(summary = "Assessor/manager: advisory summary and risk indicators for a claim (503 if the AI service is off)")
    @GetMapping("/v1/claims/{id}/advisory")
    JsonNode advisory(Caller caller, @PathVariable UUID id) {
        caller.require(Role.ASSESSOR, Role.MANAGER);
        if (!ai.enabled()) {
            throw new ApiException(503, "advisory-unavailable", "the advisory AI service is not enabled");
        }
        ClaimView c = claims.get(caller, id);
        ObjectNode facts = json.createObjectNode()
                .put("claim_number", c.number())
                .put("coverage_code", c.coverageCode())
                .put("claimed_minor", c.claimedMinor())
                .put("loss_at", c.lossAt().toString())
                .put("reported_at", c.reportedAt().toString())
                .put("documents_uploaded", c.documents().stream().filter(d -> d.uploaded()).count())
                .put("documents_required", c.documentsRequired());
        if (c.fraudScore() != null) {
            facts.put("fraud_score", c.fraudScore());
        }
        ObjectNode out = json.createObjectNode();
        out.set("summary", ai.post("/v1/claims/summary", facts));
        out.set("riskIndicators", ai.post("/v1/claims/risk-indicators", facts));
        return out;
    }
}
