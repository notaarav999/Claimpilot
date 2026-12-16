package com.claimpilot.security;

import com.claimpilot.support.Api;
import com.claimpilot.support.ItBase;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Who can do what over HTTP: 401 without a valid token, 403 for the wrong role, 404 for someone else's data. */
class SecurityIT extends ItBase {

    @Test
    void noOrBadTokenIs401AndUnknownPathsAreClosed() {
        anon.get("/v1/me").expect(401);
        anon.get("/v1/products").expect(401);
        Api.at(port).as("not-a-jwt").get("/v1/me").expect(401);
        assertThat(anon.get("/actuator/env").status()).isIn(401, 403);
        assertThat(manager.get("/actuator/env").status()).isEqualTo(403);
        // actuator is not served on the public API port at all; it lives on the management port
        assertThat(anon.get("/actuator/health").status()).isIn(401, 403, 404);
        assertThat(anon.get("/actuator/prometheus").status()).isIn(401, 403, 404);
        Api.at(managementPort).get("/actuator/health").expect(200);
    }

    @Test
    void rolesComeFromTheStaffTableAndOnlyManagersChangeThem() {
        String sub = unique("customer");
        Api customer = as(sub);
        assertThat(customer.get("/v1/me").expect(200).text("role")).isEqualTo("CUSTOMER");
        customer.get("/v1/staff").expect(403);
        customer.put("/v1/staff/" + sub, Map.of("role", "MANAGER")).expect(403);

        Api assessor = staff("ASSESSOR");
        assessor.put("/v1/staff/" + sub, Map.of("role", "MANAGER")).expect(403);
        assessor.post("/v1/renewals/run?date=2031-01-01", null).expect(403);

        manager.put("/v1/staff/" + sub, Map.of("role", "AGENT")).expect(204);
        assertThat(customer.get("/v1/me").expect(200).text("role")).isEqualTo("AGENT");
        manager.delete("/v1/staff/" + sub).expect(204);
        assertThat(customer.get("/v1/me").expect(200).text("role")).isEqualTo("CUSTOMER");
        manager.delete("/v1/staff/" + MANAGER).expect(409);
    }

    @Test
    void customersOnlySeeTheirOwnPoliciesAndClaimsStaffSeeAll() {
        Holder h = healthHolder(36_500_000, java.time.Instant.now());
        as(unique("stranger")).get("/v1/policies/" + h.policyId()).expect(404);
        as(unique("stranger")).get("/v1/policies/" + h.policyId() + "/history").expect(404);
        h.api().get("/v1/policies/" + h.policyId()).expect(200);
        staff("ASSESSOR").get("/v1/policies/" + h.policyId()).expect(200);
    }

    @Test
    void prometheusOnTheManagementPortExposesBusinessMetricsWithoutPersonalData() {
        Holder h = healthHolder(36_500_000, java.time.Instant.now());
        h.api().get("/v1/policies/" + h.policyId()).expect(200);
        String text = Api.at(managementPort).get("/actuator/prometheus").expect(200).body().asText();
        assertThat(text).contains("claimpilot_policy_read_seconds").contains("claimpilot_outbox_published");
        assertThat(text).doesNotContain("@it.example.test");
    }

    @Test
    void everyResponseCarriesACorrelationIdAndAnErrorBodyRepeatsIt() {
        var ok = manager.get("/v1/me").expect(200);
        assertThat(ok.header("X-Correlation-Id")).isNotBlank();

        var supplied = manager.get("/v1/me", Map.of("X-Correlation-Id", "trace-abc-12345")).expect(200);
        assertThat(supplied.header("X-Correlation-Id")).isEqualTo("trace-abc-12345");

        var hostile = manager.get("/v1/me", Map.of("X-Correlation-Id", "bad id\twith spaces")).expect(200);
        assertThat(hostile.header("X-Correlation-Id")).as("unsafe ids are replaced, not echoed")
                .isNotEqualTo("bad id\twith spaces").matches("[0-9a-f-]{36}");

        var missing = manager.get("/v1/claims/00000000-0000-0000-0000-000000000000",
                Map.of("X-Correlation-Id", "trace-err-98765")).expect(404);
        assertThat(missing.text("correlationId")).isEqualTo("trace-err-98765");
        var unauthenticated = anon.get("/v1/me", Map.of("X-Correlation-Id", "trace-401-4321x")).expect(401);
        assertThat(unauthenticated.header("X-Correlation-Id")).isEqualTo("trace-401-4321x");
        assertThat(unauthenticated.text("correlationId")).isEqualTo("trace-401-4321x");
    }

    @Test
    void apiResponsesCarrySecurityHeaders() {
        var r = manager.get("/v1/me").expect(200);
        assertThat(r.header("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(r.header("X-Frame-Options")).isEqualTo("DENY");
        assertThat(r.header("Content-Security-Policy")).contains("default-src 'none'").contains("frame-ancestors 'none'");
        assertThat(r.header("Referrer-Policy")).isEqualTo("no-referrer");
        assertThat(r.header("Permissions-Policy")).contains("geolocation=()");
        assertThat(r.header("Cache-Control")).contains("no-store");
    }

    @Test
    void crossOriginBrowserCallsAreRefusedUnlessTheOriginIsConfigured() throws Exception {
        var http = java.net.http.HttpClient.newHttpClient();
        var preflight = java.net.http.HttpRequest.newBuilder(java.net.URI.create("http://localhost:" + port + "/v1/claims"))
                .method("OPTIONS", java.net.http.HttpRequest.BodyPublishers.noBody())
                .header("Origin", "https://evil.example.test").header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "authorization").build();
        var res = http.send(preflight, java.net.http.HttpResponse.BodyHandlers.discarding());
        assertThat(res.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();
    }

    @Test
    void oversizedBodiesAreRejectedBeforeTheyAreRead() {
        String big = "x".repeat(300 * 1024);
        var r = manager.post("/v1/quotes", Map.of("holderName", big)).expect(413);
        assertThat(r.text("code")).isEqualTo("payload-too-large");
    }
}
