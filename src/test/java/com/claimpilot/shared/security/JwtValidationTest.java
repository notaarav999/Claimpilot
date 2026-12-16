package com.claimpilot.shared.security;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class JwtValidationTest {

    private static final String ISSUER = "https://idp.example.test/realm";

    private static Jwt.Builder token() {
        return Jwt.withTokenValue("t").header("alg", "RS256").issuer(ISSUER).subject("u1")
                .issuedAt(Instant.now().minusSeconds(10)).expiresAt(Instant.now().plusSeconds(600));
    }

    @Test
    void withoutAConfiguredAudienceOnlyTheStandardChecksApply() {
        var v = JwtValidation.validator(ISSUER, "");
        assertThat(v.validate(token().build()).hasErrors()).isFalse();
        assertThat(v.validate(token().issuer("https://other.example.test").build()).hasErrors()).isTrue();
        assertThat(v.validate(token().issuedAt(Instant.now().minusSeconds(7200)).expiresAt(Instant.now().minusSeconds(3600)).build()).hasErrors()).isTrue();
    }

    @Test
    void aTokenForAnotherApiIsRejectedWhenAnAudienceIsRequired() {
        var v = JwtValidation.validator(ISSUER, "claimpilot-api");
        assertThat(v.validate(token().audience(List.of("claimpilot-api")).build()).hasErrors()).isFalse();
        assertThat(v.validate(token().audience(List.of("other-app", "claimpilot-api")).build()).hasErrors())
                .as("one of several audiences is enough").isFalse();
        assertThat(v.validate(token().audience(List.of("other-app")).build()).hasErrors()).isTrue();
        assertThat(v.validate(token().build()).hasErrors()).as("no aud claim at all").isTrue();
    }
}
