package com.claimpilot.payment.adapter;

import com.claimpilot.payment.application.RefundRepository;
import com.claimpilot.payment.domain.RefundDue;
import com.claimpilot.payment.domain.RefundKind;
import com.claimpilot.payment.domain.RefundStatus;
import com.claimpilot.shared.domain.Page;
import com.claimpilot.shared.domain.PageRequest;
import com.claimpilot.shared.security.FieldCipher;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
class JdbcRefundRepository implements RefundRepository {

    private static final String COLS = """
            id, policy_id, kind, amount_minor, gateway_key, payout_token, period_start, status, attempts,
            next_attempt_at, last_error, created_at, completed_at""";
    private static final Map<String, String> SORTS = Map.of("createdAt", "created_at", "amount", "amount_minor",
            "status", "status", "nextAttemptAt", "next_attempt_at");
    private static final String COL = "refund_due.payout_token";

    private final JdbcClient db;
    private final FieldCipher cipher;
    private final RowMapper<RefundDue> mapper = this::row;

    JdbcRefundRepository(JdbcClient db, FieldCipher cipher) {
        this.db = db;
        this.cipher = cipher;
    }

    @Override
    public void insert(RefundDue r) {
        db.sql("insert into refund_due (" + COLS + ") values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .params(r.id(), r.policyId(), r.kind().name(), r.amountMinor(), r.gatewayKey(),
                        cipher.encrypt(COL, r.payoutToken()), ts(r.periodStart()), r.status().name(), r.attempts(),
                        ts(r.nextAttemptAt()), r.lastError(), ts(r.createdAt()), ts(r.completedAt()))
                .update();
    }

    @Override
    public Optional<RefundDue> find(UUID id) {
        return db.sql("select " + COLS + " from refund_due where id = ?").param(id).query(mapper).optional();
    }

    @Override
    public Optional<RefundDue> lease(UUID id, Instant now, Instant leaseUntil) {
        return db.sql("update refund_due set attempts = attempts + 1, next_attempt_at = ? "
                        + "where id = ? and status = 'PENDING' and next_attempt_at <= ? returning " + COLS)
                .params(ts(leaseUntil), id, ts(now)).query(mapper).optional();
    }

    @Override
    public List<UUID> dueIds(Instant now, int limit) {
        return db.sql("select id from refund_due where status = 'PENDING' and next_attempt_at <= ? "
                        + "order by next_attempt_at limit ?")
                .params(ts(now), limit).query(UUID.class).list();
    }

    @Override
    public void markDone(UUID id, Instant now) {
        db.sql("update refund_due set status = 'DONE', completed_at = ?, last_error = null where id = ?")
                .params(ts(now), id).update();
    }

    @Override
    public void markRetry(UUID id, String error, Instant retryAt) {
        db.sql("update refund_due set last_error = ?, next_attempt_at = ? where id = ?")
                .params(truncate(error), ts(retryAt), id).update();
    }

    @Override
    public void markFailed(UUID id, String error, Instant now) {
        db.sql("update refund_due set status = 'FAILED', last_error = ?, completed_at = ? where id = ?")
                .params(truncate(error), ts(now), id).update();
    }

    @Override
    public boolean requeue(UUID id, String payoutToken, Instant now) {
        return db.sql("""
                        update refund_due set status = 'PENDING', attempts = 0, payout_token = ?, next_attempt_at = ?,
                            completed_at = null
                        where id = ? and status in ('MANUAL', 'FAILED')""")
                .params(cipher.encrypt(COL, payoutToken), ts(now), id).update() == 1;
    }

    @Override
    public Page<RefundDue> list(RefundStatus status, UUID policyId, PageRequest page) {
        String where = " where (cast(:status as text) is null or status = :status)"
                + " and (cast(:policy as uuid) is null or policy_id = :policy)";
        String order = SORTS.get(page.sort()) + (page.descending() ? " desc" : " asc") + ", id";
        var rows = db.sql("select " + COLS + " from refund_due" + where + " order by " + order
                        + " limit :limit offset :offset")
                .param("status", status == null ? null : status.name()).param("policy", policyId)
                .param("limit", page.size()).param("offset", page.offset()).query(mapper).list();
        long total = db.sql("select count(*) from refund_due" + where)
                .param("status", status == null ? null : status.name()).param("policy", policyId)
                .query(Long.class).single();
        return new Page<>(rows, page, total);
    }

    public static java.util.Set<String> sortKeys() {
        return SORTS.keySet();
    }

    private RefundDue row(java.sql.ResultSet rs, int i) throws java.sql.SQLException {
        return new RefundDue(rs.getObject("id", UUID.class), rs.getObject("policy_id", UUID.class),
                RefundKind.valueOf(rs.getString("kind")), rs.getLong("amount_minor"), rs.getString("gateway_key"),
                cipher.decrypt(COL, rs.getString("payout_token")), rs.getTimestamp("period_start").toInstant(),
                RefundStatus.valueOf(rs.getString("status")), rs.getInt("attempts"),
                rs.getTimestamp("next_attempt_at").toInstant(), rs.getString("last_error"),
                rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("completed_at") == null ? null : rs.getTimestamp("completed_at").toInstant());
    }

    private static Timestamp ts(Instant t) {
        return t == null ? null : Timestamp.from(t);
    }

    private static String truncate(String s) {
        return s == null || s.length() <= 500 ? s : s.substring(0, 500);
    }
}
