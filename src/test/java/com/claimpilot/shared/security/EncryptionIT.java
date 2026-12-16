package com.claimpilot.shared.security;

import com.claimpilot.support.ItBase;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Sensitive columns are ciphertext at rest, plaintext to the application, and old plaintext rows get upgraded. */
class EncryptionIT extends ItBase {

    @Autowired
    EncryptionBackfill backfill;

    @Test
    void policyAndQuoteColumnsAreEncryptedAtRestAndReadBackNormally() {
        Holder h = healthHolder(30_000_000, null);
        var row = db.sql("select holder_name, holder_email, autopay_token from policy where id = ?::uuid")
                .param(h.policyId()).query((rs, i) -> new String[]{rs.getString(1), rs.getString(2), rs.getString(3)})
                .single();
        assertThat(row).allSatisfy(v -> assertThat(v).startsWith("enc:v1:k1:"));
        assertThat(row[0] + row[1] + row[2]).doesNotContain("Asha").doesNotContain("example.test")
                .doesNotContain("tok_visa");
        assertThat(db.sql("select holder_email from quote where holder_subject = ?").param(h.subject())
                .query(String.class).single()).startsWith("enc:v1:");

        // the application still works with the real values: the autopay token drives a refund payout
        h.api().post("/v1/policies/" + h.policyId() + "/endorsements", java.util.Map.of("cancel", true,
                "effectiveFrom", java.time.Instant.now().plus(java.time.Duration.ofDays(1)).toString()), key("e"))
                .expect(201);
        assertThat(db.sql("select count(*) from payment where policy_id = ?::uuid and kind = 'REFUND' and status = 'SUCCEEDED'")
                .param(h.policyId()).query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void claimPayoutTokenIsEncryptedAtRest() throws Exception {
        // a claim row written directly with a legacy plaintext token is upgraded by the backfill, then still readable
        Holder h = healthHolder(30_000_000, null);
        UUID claim = UUID.randomUUID();
        db.sql("""
                insert into claim (id, number, policy_id, coverage_code, loss_date, reported_at, claimed_minor,
                    reserve_minor, status, payout_token, description, documents_required, created_by, lock_version)
                values (?, ?, ?::uuid, 'HOSPITALISATION', now(), now(), 1000, 0, 'FNOL', 'tok_legacy_plain', 'legacy', 1,
                    'it', 0)""").params(claim, "CL-L" + claim.toString().substring(0, 6), h.policyId()).update();
        assertThat(db.sql("select payout_token from claim where id = ?").param(claim).query(String.class).single())
                .isEqualTo("tok_legacy_plain");

        int upgraded = backfill.backfill("claim", "payout_token");

        assertThat(upgraded).isGreaterThanOrEqualTo(1);
        assertThat(db.sql("select payout_token from claim where id = ?").param(claim).query(String.class).single())
                .startsWith("enc:v1:k1:");
        assertThat(backfill.backfill("claim", "payout_token")).as("idempotent").isZero();
    }
}
