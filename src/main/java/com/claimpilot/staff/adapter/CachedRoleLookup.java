package com.claimpilot.staff.adapter;

import com.claimpilot.shared.cache.TtlCache;
import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.security.Role;
import com.claimpilot.shared.security.RoleInvalidator;
import com.claimpilot.shared.security.RoleLookup;
import com.claimpilot.staff.application.StaffRepository;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Optional;

/**
 * Resolving a caller's role happens on every authenticated request, so it is the hottest read in the system.
 * Roles are cached in Redis, which is shared by all instances.
 *
 * <p><b>Consistency.</b> A role change calls {@link #evict}, which deletes the entry for every instance at once, so
 * a promoted or demoted user sees the new role on their next request. The TTL is a safety net, not the mechanism:
 * it bounds how long a stale value could survive only if an eviction was lost (for example Redis was unreachable
 * at that moment). Customers are not in the staff table, so "no role" is cached too (a shorter TTL), otherwise
 * every ordinary request would still hit the database.
 *
 * <p>Keys use a SHA-256 of the subject, so identity data (often an email address) never appears in Redis keys.
 */
@Component
public class CachedRoleLookup implements RoleLookup, RoleInvalidator {

    private static final String CUSTOMER = "-";

    private final StaffRepository staff;
    private final TtlCache cache;
    private final ClaimPilotProperties.Redis cfg;

    CachedRoleLookup(StaffRepository staff, TtlCache cache, ClaimPilotProperties props) {
        this.staff = staff;
        this.cache = cache;
        this.cfg = props.redis();
    }

    @Override
    public Optional<Role> staffRole(String subject) {
        String key = key(subject);
        Optional<String> hit = cache.get(key);
        if (hit.isPresent()) {
            String v = hit.get();
            return CUSTOMER.equals(v) ? Optional.empty() : Optional.of(Role.valueOf(v));
        }
        Optional<Role> fresh = staff.find(subject);
        cache.put(key, fresh.map(Enum::name).orElse(CUSTOMER), fresh.isPresent() ? cfg.roleTtl() : cfg.roleMissTtl());
        return fresh;
    }

    @Override
    public void evict(String subject) {
        cache.evict(key(subject));
    }

    /** Public so tests (and operators) can find the entry for a subject. */
    public static String key(String subject) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(subject.getBytes(StandardCharsets.UTF_8));
            return "role:" + HexFormat.of().formatHex(d, 0, 16);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
