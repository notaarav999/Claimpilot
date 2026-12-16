package com.claimpilot.payment;

import com.claimpilot.payment.application.RefundService;
import com.claimpilot.support.ItBase;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A refund the customer is owed must survive a gateway outage: it is recorded with the endorsement, retried with
 * backoff, paid exactly once, and surfaced to a manager if it cannot be paid.
 */
class RefundReliabilityIT extends ItBase {

    @Autowired
    RefundService refunds;

    private JsonNode cancel(Holder h, String paymentToken, String key) {
        var body = new LinkedHashMap<String, Object>();
        body.put("cancel", true);
        body.put("effectiveFrom", Instant.now().plus(Duration.ofDays(1)).toString());
        if (paymentToken != null) {
            body.put("paymentToken", paymentToken);
        }
        return h.api().post("/v1/policies/" + h.policyId() + "/endorsements", body, key(key)).expect(201).body();
    }

    private String refundId(Holder h) {
        return db.sql("select id::text from refund_due where policy_id = ?::uuid").param(h.policyId())
                .query(String.class).single();
    }

    private String status(String id) {
        return db.sql("select status from refund_due where id = ?::uuid").param(id).query(String.class).single();
    }

    private void dueNow(String id) {
        db.sql("update refund_due set next_attempt_at = now() - interval '1 second' where id = ?::uuid").param(id).update();
    }

    @Test
    void aGatewayOutageLeavesADurableDebtThatTheRetryJobPaysExactlyOnce() {
        Holder h = healthHolder(30_000_000, null);
        JsonNode r = cancel(h, "tok_outage_refund", "c1");

        // the endorsement itself committed and the response says the refund is still owed
        assertThat(r.path("premiumDeltaMinor").asLong()).isNegative();
        assertThat(r.path("refundStatus").asText()).isEqualTo("PENDING");
        assertThat(r.path("paymentId").isNull()).isTrue();
        assertThat(h.api().get("/v1/policies/" + h.policyId()).expect(200).text("status")).isEqualTo("CANCELLED");

        String id = refundId(h);
        assertThat(status(id)).isEqualTo("PENDING");
        assertThat(db.sql("select attempts from refund_due where id = ?::uuid").param(id).query(Integer.class).single())
                .isEqualTo(1);
        assertThat(db.sql("select last_error from refund_due where id = ?::uuid").param(id).query(String.class).single())
                .contains("payment gateway unavailable");
        assertThat(db.sql("select count(*) from payment where policy_id = ?::uuid and kind = 'REFUND'")
                .param(h.policyId()).query(Long.class).single()).isZero();
        // the stored destination is encrypted, not the token we sent
        assertThat(db.sql("select payout_token from refund_due where id = ?::uuid").param(id).query(String.class).single())
                .startsWith("enc:v1:").doesNotContain("tok_outage");

        // the retry is not due yet, so a sweep leaves it alone
        assertThat(refunds.retryDue(50)).isZero();

        // the gateway recovers (here: the destination is corrected) and the retry becomes due
        db.sql("update refund_due set payout_token = 'tok_recovered', next_attempt_at = now() - interval '1 second' "
                + "where id = ?::uuid").param(id).update();
        assertThat(refunds.retryDue(50)).isEqualTo(1);
        assertThat(status(id)).isEqualTo("DONE");
        assertThat(db.sql("select amount_minor from payment where policy_id = ?::uuid and kind = 'REFUND'")
                .param(h.policyId()).query(Long.class).single()).isEqualTo(r.path("premiumDeltaMinor").asLong());

        String gatewayKey = db.sql("select gateway_key from refund_due where id = ?::uuid").param(id)
                .query(String.class).single();
        assertThat(refunds.retryDue(50)).as("nothing left to pay").isZero();
        assertThat(gateway.approved("payout:" + gatewayKey)).isEqualTo(1);
    }

    @Test
    void aRefundThatKeepsFailingIsMarkedFailedVisibleToManagersAndCanBeRetried() {
        Holder h = healthHolder(30_000_000, null);
        cancel(h, "tok_outage_always", "c2");
        String id = refundId(h);

        // attempts 2 and 3 (max is 3 in tests); after the third the refund is FAILED, not forgotten
        for (int i = 0; i < 2; i++) {
            dueNow(id);
            refunds.retryDue(50);
        }
        assertThat(status(id)).isEqualTo("FAILED");
        assertThat(refunds.retryDue(50)).as("failed refunds are not swept again").isZero();

        JsonNode listed = manager.get("/v1/refunds?status=FAILED&policyId=" + h.policyId()).expect(200).body();
        assertThat(listed).hasSize(1);
        assertThat(listed.get(0).path("id").asText()).isEqualTo(id);
        assertThat(listed.get(0).path("lastError").asText()).isNotBlank();
        h.api().get("/v1/refunds").expect(403);
        h.api().post("/v1/refunds/" + id + "/retry", Map.of("payoutToken", "tok_new")).expect(403);

        JsonNode retried = manager.post("/v1/refunds/" + id + "/retry", Map.of("payoutToken", "tok_new_account"))
                .expect(200).body();
        assertThat(retried.path("status").asText()).isEqualTo("DONE");
        assertThat(db.sql("select count(*) from payment where policy_id = ?::uuid and kind = 'REFUND'")
                .param(h.policyId()).query(Long.class).single()).isEqualTo(1);
        manager.post("/v1/refunds/" + id + "/retry", Map.of()).expect(409);
    }

    @Test
    void aPolicyWithNoPayoutDestinationParksTheRefundForAManager() {
        String sub = unique("nopay");
        var api = as(sub);
        String quote = api.post("/v1/quotes", quoteBody("health-shield", healthInputs(30_000_000, 30))).expect(201)
                .text("id");
        String policy = api.post("/v1/quotes/" + quote + "/bind", Map.of("paymentToken", "tok_visa_x", "autopay", false),
                key("b-" + quote)).expect(201).text("policyId");
        var h = new Holder(sub, api, com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode()
                .put("policyId", policy));

        JsonNode r = cancel(h, null, "c3");
        assertThat(r.path("refundStatus").asText()).isEqualTo("MANUAL");
        String id = refundId(h);
        assertThat(status(id)).isEqualTo("MANUAL");
        assertThat(refunds.retryDue(50)).as("a refund with nowhere to go is not retried blindly").isZero();

        manager.post("/v1/refunds/" + id + "/retry", Map.of()).expect(400);
        assertThat(manager.post("/v1/refunds/" + id + "/retry", Map.of("payoutToken", "tok_bank_ok")).expect(200)
                .text("status")).isEqualTo("DONE");
    }

    @Test
    void unknownRefundIs404() {
        manager.get("/v1/refunds/" + UUID.randomUUID()).expect(404);
    }
}
