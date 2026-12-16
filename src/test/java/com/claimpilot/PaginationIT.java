package com.claimpilot;

import com.claimpilot.support.Api;
import com.claimpilot.support.ItBase;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Paging, filtering and sorting on the list endpoints, with metadata in headers and a plain-array body. */
class PaginationIT extends ItBase {

    private void age(Holder h, int days) {
        UUID id = UUID.fromString(h.policyId());
        String i = days + " days";
        db.sql("update policy set first_start = first_start - cast(? as interval), term_start = term_start - cast(? as interval), "
                + "term_end = term_end - cast(? as interval) where id = ?").params(i, i, i, id).update();
        db.sql("update policy_version set valid = tstzrange(lower(valid) - cast(? as interval), "
                + "upper(valid) - cast(? as interval), '[)') where policy_id = ?").params(i, i, id).update();
    }

    /** Reports {@code n} unpaid-for claims of 1,000 rupees apart, each in FNOL awaiting its document. */
    private List<String> claims(Holder h, int n) {
        List<String> ids = new ArrayList<>();
        for (int i = 1; i <= n; i++) {
            var b = new LinkedHashMap<String, Object>();
            b.put("policyId", h.policyId());
            b.put("coverageCode", "HOSPITALISATION");
            b.put("lossAt", Instant.now().minus(Duration.ofDays(2)).toString());
            b.put("claimedMinor", 100_000L * i);
            b.put("description", "claim " + i + " (synthetic)");
            b.put("payoutToken", "tok_payout_pg");
            b.put("documents", List.of(Map.of("fileName", "bill.pdf", "contentType", "application/pdf", "sizeBytes", 9)));
            ids.add(h.api().post("/v1/claims", b, key("pg-" + UUID.randomUUID())).expect(201).body()
                    .at("/claim/id").asText());
        }
        return ids;
    }

    @Test
    void claimsPageFilterAndSort() {
        Holder h = healthHolder(36_500_000, null);
        age(h, 60);
        claims(h, 5);

        var first = h.api().get("/v1/claims?size=2&sort=claimedMinor&dir=asc").expect(200);
        assertThat(first.body()).hasSize(2);
        assertThat(first.body().get(0).path("claimedMinor").asLong()).isEqualTo(100_000);
        assertThat(first.body().get(1).path("claimedMinor").asLong()).isEqualTo(200_000);
        assertThat(first.header("X-Total-Count")).isEqualTo("5");
        assertThat(first.header("X-Total-Pages")).isEqualTo("3");
        assertThat(first.header("X-Page")).isEqualTo("1");
        assertThat(first.header("Link")).contains("rel=\"next\"").contains("rel=\"last\"").doesNotContain("rel=\"prev\"");

        var last = h.api().get("/v1/claims?size=2&sort=claimedMinor&dir=asc&page=3").expect(200);
        assertThat(last.body()).hasSize(1);
        assertThat(last.body().get(0).path("claimedMinor").asLong()).isEqualTo(500_000);
        assertThat(last.header("Link")).contains("rel=\"prev\"").doesNotContain("rel=\"next\"");

        var pastEnd = h.api().get("/v1/claims?size=2&page=9").expect(200);
        assertThat(pastEnd.body()).isEmpty();
        assertThat(pastEnd.header("X-Total-Count")).as("total survives an empty page").isEqualTo("5");

        // every page together is the whole set, once each, in a stable order
        List<String> seen = new ArrayList<>();
        for (int p = 1; p <= 3; p++) {
            h.api().get("/v1/claims?size=2&page=" + p + "&sort=claimedMinor&dir=desc").expect(200).body()
                    .forEach(c -> seen.add(c.path("id").asText()));
        }
        assertThat(seen).hasSize(5).doesNotHaveDuplicates();

        assertThat(h.api().get("/v1/claims?minClaimedMinor=200000&maxClaimedMinor=400000").expect(200).body()).hasSize(3);
        assertThat(h.api().get("/v1/claims?status=FNOL").expect(200).header("X-Total-Count")).isEqualTo("5");
        assertThat(h.api().get("/v1/claims?status=SETTLED").expect(200).body()).isEmpty();
        assertThat(h.api().get("/v1/claims?policyId=" + h.policyId() + "&coverageCode=HOSPITALISATION").expect(200).body())
                .hasSize(5);
        assertThat(h.api().get("/v1/claims?coverageCode=NOPE").expect(200).body()).isEmpty();
        assertThat(h.api().get("/v1/claims?reportedFrom=" + Instant.now().plus(Duration.ofDays(1))).expect(200).body())
                .isEmpty();
        assertThat(h.api().get("/v1/claims?reportedTo=" + Instant.now().plus(Duration.ofDays(1))).expect(200).body())
                .hasSize(5);
        assertThat(h.api().get("/v1/claims?stpEligible=true").expect(200).body()).isEmpty();
    }

    @Test
    void claimNumberPrefixSearchTreatsWildcardsAsText() {
        Holder h = healthHolder(36_500_000, null);
        age(h, 60);
        String id = claims(h, 1).get(0);
        String number = h.api().get("/v1/claims/" + id).expect(200).text("number");
        assertThat(h.api().get("/v1/claims?number=" + number.toLowerCase()).expect(200).body()).hasSize(1);
        assertThat(h.api().get("/v1/claims?number=" + number.substring(0, number.length() - 1)).expect(200).body())
                .as("a prefix matches").hasSize(1);
        assertThat(h.api().get("/v1/claims?number=%25").expect(200).body()).as("% is not a wildcard").isEmpty();
        assertThat(h.api().get("/v1/claims?number=CL-_").expect(200).body()).as("_ is not a wildcard").isEmpty();
    }

    @Test
    void invalidPagingIsRejectedWithProblemJson() {
        Holder h = healthHolder(36_500_000, null);
        for (String bad : List.of("size=0", "size=201", "page=0", "sort=password", "dir=sideways", "page=500&size=200")) {
            var r = h.api().get("/v1/claims?" + bad).expect(400);
            assertThat(r.text("code")).isEqualTo("invalid-request");
        }
        // an injection attempt in a sort key never reaches SQL: it is not one of the allowed names
        h.api().get("/v1/claims?sort=claimedMinor;drop%20table%20claim").expect(400);
        assertThat(db.sql("select count(*) from claim").query(Long.class).single()).isNotNull();
    }

    @Test
    void customersSeeOnlyTheirOwnAndCannotUseStaffOnlyFilters() {
        Holder a = healthHolder(36_500_000, null);
        Holder b = healthHolder(36_500_000, null);
        age(a, 60);
        age(b, 60);
        claims(a, 2);
        claims(b, 3);
        assertThat(a.api().get("/v1/claims").expect(200).header("X-Total-Count")).isEqualTo("2");
        assertThat(b.api().get("/v1/claims").expect(200).header("X-Total-Count")).isEqualTo("3");
        a.api().get("/v1/claims?minFraudScore=0.1").expect(403);
        a.api().get("/v1/claims?sort=fraudScore").expect(403);

        Api assessor = staff("ASSESSOR");
        assertThat(assessor.get("/v1/claims?policyId=" + b.policyId()).expect(200).header("X-Total-Count"))
                .isEqualTo("3");
        // staff may filter and sort by fraud score; these claims are untriaged, so none has one yet
        assertThat(assessor.get("/v1/claims?policyId=" + b.policyId() + "&sort=fraudScore&minFraudScore=0")
                .expect(200).body()).isEmpty();
    }

    @Test
    void policiesPageFilterAndScope() {
        String sub = unique("multi");
        Api c = as(sub);
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            String q = c.post("/v1/quotes", quoteBody("health-shield", healthInputs(30_000_000L + i * 1_000_000L, 30)))
                    .expect(201).text("id");
            ids.add(c.post("/v1/quotes/" + q + "/bind", Map.of("paymentToken", "tok_visa_multi", "autopay", true),
                    key("b-" + q)).expect(201).text("policyId"));
        }
        var page = c.get("/v1/policies?size=2&sort=createdAt&dir=asc").expect(200);
        assertThat(page.body()).hasSize(2);
        assertThat(page.header("X-Total-Count")).isEqualTo("3");
        assertThat(page.body().get(0).path("id").asText()).isEqualTo(ids.get(0));

        assertThat(c.get("/v1/policies?status=ACTIVE").expect(200).body()).hasSize(3);
        assertThat(c.get("/v1/policies?status=LAPSED").expect(200).body()).isEmpty();
        assertThat(c.get("/v1/policies?productId=health-shield").expect(200).body()).hasSize(3);
        assertThat(c.get("/v1/policies?productId=motor-x").expect(200).body()).isEmpty();
        String number = c.get("/v1/policies/" + ids.get(1)).expect(200).text("number");
        assertThat(c.get("/v1/policies?number=" + number).expect(200).body()).hasSize(1);
        assertThat(c.get("/v1/policies?termEndFrom=" + Instant.now().plus(Duration.ofDays(3650))).expect(200).body())
                .isEmpty();

        c.get("/v1/policies?scope=all").expect(403);
        c.get("/v1/policies?scope=everything").expect(400);
        JsonNode all = staff("MANAGER").get("/v1/policies?scope=all&size=5").expect(200).body();
        assertThat(all.size()).isGreaterThanOrEqualTo(3);
        assertThat(as(unique("other")).get("/v1/policies").expect(200).body()).isEmpty();
    }

    @Test
    void quotesAreListedForTheirOwnerWithFilters() {
        String sub = unique("quoter");
        Api c = as(sub);
        String q1 = c.post("/v1/quotes", quoteBody("health-shield", healthInputs(20_000_000, 30))).expect(201).text("id");
        c.post("/v1/quotes", quoteBody("health-shield", healthInputs(60_000_000, 30))).expect(201);
        c.post("/v1/quotes/" + q1 + "/bind", Map.of("paymentToken", "tok_visa_q"), key("b-" + q1)).expect(201);

        assertThat(c.get("/v1/quotes").expect(200).header("X-Total-Count")).isEqualTo("2");
        assertThat(c.get("/v1/quotes?status=BOUND").expect(200).body()).hasSize(1);
        assertThat(c.get("/v1/quotes?status=QUOTED").expect(200).body()).hasSize(1);
        var byTotal = c.get("/v1/quotes?sort=totalMinor&dir=desc").expect(200).body();
        assertThat(byTotal.get(0).at("/premium/totalMinor").asLong())
                .isGreaterThan(byTotal.get(1).at("/premium/totalMinor").asLong());
        c.get("/v1/quotes?scope=all").expect(403);
        assertThat(as(unique("nobody")).get("/v1/quotes").expect(200).body()).isEmpty();
    }
}
