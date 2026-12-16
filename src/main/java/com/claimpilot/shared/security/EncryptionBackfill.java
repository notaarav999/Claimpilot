package com.claimpilot.shared.security;

import com.claimpilot.shared.config.ClaimPilotProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

/**
 * Brings stored values up to the current key: plaintext rows written before encryption existed, and rows
 * written under an older key after a rotation. Safe to run on every start and from several instances at once:
 * each update is a compare-and-set on the value that was read, so a row changed in between is simply left for
 * the next pass.
 */
@Component
@Order(10)
@ConditionalOnProperty(name = "claimpilot.security.encrypt-existing", havingValue = "true", matchIfMissing = true)
class EncryptionBackfill implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(EncryptionBackfill.class);
    private static final int BATCH = 200;

    /** table -> columns; every table here has a uuid primary key named id. */
    private static final Map<String, List<String>> TARGETS = Map.of(
            "policy", List.of("holder_name", "holder_email", "autopay_token"),
            "quote", List.of("holder_name", "holder_email"),
            "claim", List.of("payout_token"));

    private final JdbcClient db;
    private final FieldCipher cipher;
    private final String currentPrefix;

    EncryptionBackfill(JdbcClient db, FieldCipher cipher, ClaimPilotProperties props) {
        this.db = db;
        this.cipher = cipher;
        this.currentPrefix = "enc:v1:" + props.security().currentDataKeyId() + ":";
    }

    @Override
    public void run(ApplicationArguments args) {
        TARGETS.forEach((table, columns) -> columns.forEach(column -> {
            int done = backfill(table, column);
            if (done > 0) {
                log.info("encrypted {} value(s) in {}.{}", done, table, column);
            }
        }));
    }

    /** Table and column names come from the constant map above, never from input. */
    int backfill(String table, String column) {
        String label = table + "." + column;
        int total = 0;
        List<Row> rows;
        do {
            rows = db.sql("select id, " + column + " as v from " + table + " where " + column
                            + " is not null and " + column + " not like :prefix order by id limit " + BATCH)
                    .param("prefix", currentPrefix.replace("_", "\\_") + "%")
                    .query((rs, i) -> new Row(rs.getObject("id", java.util.UUID.class), rs.getString("v"))).list();
            for (Row r : rows) {
                String fresh = cipher.encrypt(label, cipher.decrypt(label, r.value()));
                total += db.sql("update " + table + " set " + column + " = ? where id = ? and " + column + " = ?")
                        .params(fresh, r.id(), r.value()).update();
            }
        } while (rows.size() == BATCH);
        return total;
    }

    private record Row(java.util.UUID id, String value) {
    }
}
