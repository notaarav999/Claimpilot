package com.claimpilot;

import com.claimpilot.support.ItBase;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** The published API description matches the real API closely enough to generate a client from. */
class ApiDocsIT extends ItBase {

    @Test
    void openApiDescribesTheRealEndpointsErrorsAndSecurity() {
        JsonNode doc = anon.get("/v3/api-docs").expect(200).body();
        assertThat(doc.path("openapi").asText()).startsWith("3.");
        JsonNode paths = doc.path("paths");
        for (String p : new String[]{"/v1/claims", "/v1/claims/{id}/approve", "/v1/policies/{id}/endorsements",
                "/v1/quotes/{id}/bind", "/v1/refunds", "/v1/renewals/run", "/v1/me"}) {
            assertThat(paths.has(p)).as(p).isTrue();
        }
        assertThat(paths.at("/~1v1~1claims/get/summary").asText()).contains("Search claims");
        assertThat(paths.at("/~1v1~1claims/get/tags/0").asText()).isEqualTo("Claims");
        assertThat(paths.at("/~1v1~1claims/get/responses/404/content/application~1problem+json/schema/$ref").asText())
                .isEqualTo("#/components/schemas/Problem");
        assertThat(doc.at("/components/securitySchemes/bearer/scheme").asText()).isEqualTo("bearer");

        // the bearer-token principal is not documented as a parameter of any operation
        paths.properties().forEach(e -> e.getValue().properties().forEach(op -> op.getValue().path("parameters")
                .forEach(par -> assertThat(par.path("name").asText()).isNotIn("caller", "role"))));
        assertThat(paths.at("/~1v1~1me/get/parameters").size()).as("/v1/me takes no parameters").isZero();
        // paging and filtering are documented parameters
        var names = new java.util.ArrayList<String>();
        paths.at("/~1v1~1claims/get/parameters").forEach(par -> names.add(par.path("name").asText()));
        assertThat(names).contains("status", "page", "size", "sort", "dir", "minClaimedMinor", "reportedFrom");
    }

    @Test
    void swaggerUiIsServed() {
        assertThat(anon.get("/swagger-ui/index.html").status()).isEqualTo(200);
    }
}
