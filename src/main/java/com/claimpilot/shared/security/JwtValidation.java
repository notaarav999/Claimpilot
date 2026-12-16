package com.claimpilot.shared.security;

import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtValidators;

/**
 * What makes a token acceptable beyond a valid signature: the standard checks (expiry, not-before, issuer) plus,
 * when configured, that the token was minted <i>for this API</i>. Without the audience check a token issued by the
 * same identity provider for a different application would be accepted here.
 */
public final class JwtValidation {

    private JwtValidation() {
    }

    public static OAuth2TokenValidator<Jwt> validator(String issuer, String audience) {
        OAuth2TokenValidator<Jwt> standard = JwtValidators.createDefaultWithIssuer(issuer);
        if (audience == null || audience.isBlank()) {
            return standard;
        }
        return new DelegatingOAuth2TokenValidator<>(standard, new AudienceValidator(audience.strip()));
    }

    static final class AudienceValidator implements OAuth2TokenValidator<Jwt> {

        private final String required;

        AudienceValidator(String required) {
            this.required = required;
        }

        @Override
        public OAuth2TokenValidatorResult validate(Jwt jwt) {
            if (jwt.getAudience() != null && jwt.getAudience().contains(required)) {
                return OAuth2TokenValidatorResult.success();
            }
            return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token",
                    "the token is not intended for this API", null));
        }
    }
}
