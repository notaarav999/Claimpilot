package com.claimpilot.claim;

import com.claimpilot.support.Api;
import com.claimpilot.support.ItBase;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;

/** The advisory endpoint against a stand-in for the Python service that records what it is sent. */
class AdvisoryIT extends ItBase {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String KEY = "advisory-it-key";
    private static final List<Map<String, Object>> received = new CopyOnWriteArrayList<>();
    private static final AtomicBoolean broken = new AtomicBoolean();
    private static final HttpServer SERVER = start();

    private static HttpServer start() {
        try {
            HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            s.createContext("/", ex -> {
                byte[] in = ex.getRequestBody().readAllBytes();
                Map<String, Object> rec = new LinkedHashMap<>();
                rec.put("path", ex.getRequestURI().getPath());
                rec.put("key", ex.getRequestHeaders().getFirst("X-API-Key"));
                rec.put("body", new String(in, StandardCharsets.UTF_8));
                received.add(rec);
                int status = broken.get() ? 500 : (KEY.equals(rec.get("key")) ? 200 : 401);
                byte[] out = ("{\"advisory\":true,\"generated_by\":\"stub\",\"path\":\"" + rec.get("path") + "\"}")
                        .getBytes(StandardCharsets.UTF_8);
                ex.getResponseHeaders().add("Content-Type", "application/json");
                ex.sendResponseHeaders(status, out.length);
                ex.getResponseBody().write(out);
                ex.close();
            });
            s.start();
            return s;
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @AfterAll
    static void stop() {
        SERVER.stop(0);
    }

    @DynamicPropertySource
    static void ai(DynamicPropertyRegistry r) {
        r.add("claimpilot.ai.base-url", () -> "http://127.0.0.1:" + SERVER.getAddress().getPort());
        r.add("claimpilot.ai.api-key", () -> KEY);
        r.add("claimpilot.ai.timeout", () -> "PT2S");
    }

    private String claimOf(Holder h) {
        var body = new LinkedHashMap<String, Object>();
        body.put("policyId", h.policyId());
        body.put("coverageCode", "HOSPITALISATION");
        body.put("lossAt", Instant.now().minus(Duration.ofDays(2)).toString());
        body.put("claimedMinor", 1_234_500);
        body.put("description", "SECRET-DESCRIPTION-TEXT");
        body.put("parties", List.of(Map.of("type", "PHONE", "value", "+919811111111")));
        body.put("payoutToken", "tok_payout_SECRET");
        body.put("documents", List.of(Map.of("fileName", "bill.pdf", "contentType", "application/pdf", "sizeBytes", 9)));
        return h.api().post("/v1/claims", body, key("fnol-" + UUID.randomUUID())).expect(201).body().path("claim").path("id").asText();
    }

    /** A holder whose cover started 60 days ago (test fixture: moves the policy's dates back directly). */
    private Holder holder() {
        Holder h = healthHolder(50_000_000, null);
        UUID id = UUID.fromString(h.policyId());
        String i = "60 days";
        db.sql("""
                update policy set first_start = first_start - cast(? as interval), term_start = term_start - cast(? as interval),
                    term_end = term_end - cast(? as interval) where id = ?""").params(i, i, i, id).update();
        db.sql("""
                update policy_version set valid = tstzrange(lower(valid) - cast(? as interval), upper(valid) - cast(? as interval), '[)')
                where policy_id = ?""").params(i, i, id).update();
        return h;
    }

    @Test
    void anAssessorGetsAdvisoryOutputAndOnlyVerifiedFactsLeaveTheSystem() throws Exception {
        Holder h = holder();
        String claim = claimOf(h);
        received.clear();

        JsonNode out = staff("ASSESSOR").get("/v1/claims/" + claim + "/advisory").expect(200).body();
        assertThat(out.at("/summary/advisory").asBoolean()).isTrue();
        assertThat(out.at("/riskIndicators/path").asText()).isEqualTo("/v1/claims/risk-indicators");

        assertThat(received).hasSize(2);
        for (var r : received) {
            assertThat(r.get("key")).isEqualTo(KEY);
            JsonNode facts = JSON.readTree((String) r.get("body"));
            Iterator<String> names = facts.fieldNames();
            List<String> sent = new ArrayList<>();
            names.forEachRemaining(sent::add);
            assertThat(sent).containsExactlyInAnyOrder("claim_number", "coverage_code", "claimed_minor", "loss_at",
                    "reported_at", "documents_uploaded", "documents_required");
            assertThat((String) r.get("body")).doesNotContain("SECRET").doesNotContain("919811111111")
                    .doesNotContain(h.subject()).doesNotContain("payout");
        }
    }

    @Test
    void customersAndTheClaimantCannotAskForAdvisories() {
        Holder h = holder();
        String claim = claimOf(h);
        h.api().get("/v1/claims/" + claim + "/advisory").expect(403);
        as(unique("agent")).get("/v1/claims/" + claim + "/advisory").expect(403);
        anon.get("/v1/claims/" + claim + "/advisory").expect(401);
    }

    @Test
    void whenTheAiServiceFailsTheClaimItselfIsStillFineAndTheAnswerIsACleanServiceUnavailable() {
        Holder h = holder();
        String claim = claimOf(h);
        Api assessor = staff("ASSESSOR");
        broken.set(true);
        try {
            assertThat(assessor.get("/v1/claims/" + claim + "/advisory").expect(503).text("code"))
                    .isEqualTo("advisory-unavailable");
        } finally {
            broken.set(false);
        }
        assessor.get("/v1/claims/" + claim).expect(200);
    }

    @Test
    void anUnknownClaimIs404NotAnAdvisory() {
        staff("ASSESSOR").get("/v1/claims/" + UUID.randomUUID() + "/advisory").expect(404);
    }
}
