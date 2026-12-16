package com.claimpilot.shared.security;

/** Tells whatever caches roles that a subject's role just changed. */
public interface RoleInvalidator {

    void evict(String subject);
}
