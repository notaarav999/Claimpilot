package com.claimpilot.shared.security;

import com.claimpilot.shared.config.ClaimPilotProperties;
import com.claimpilot.shared.web.CorrelationFilter;
import com.claimpilot.shared.web.Paged;
import com.claimpilot.shared.web.ProblemWriter;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.boot.autoconfigure.security.oauth2.resource.OAuth2ResourceServerProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtDecoders;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.SupplierJwtDecoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.ArrayList;
import java.util.List;

/**
 * Every /v1 call needs a JWT; roles are resolved per request from the staff table, not from token claims.
 *
 * <ul>
 *   <li><b>Tokens</b> must be unexpired, from the configured issuer and, when {@code claimpilot.security.audience}
 *       is set, addressed to this API.</li>
 *   <li><b>Actuator</b> is served on its own management port (not published by the compose stack), so health and
 *       metrics are reachable by the platform and Prometheus but not through the public API port.</li>
 *   <li><b>Browsers</b> may call the API only from the origins in {@code claimpilot.security.cors-origins}; there
 *       is no wildcard and no cookie authentication, so CSRF does not apply.</li>
 *   <li><b>Headers</b>: a deny-everything CSP on API responses, nosniff, no framing, no referrer, HSTS, and a locked
 *       down permissions policy.</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http, ObjectMapper json) throws Exception {
        http.csrf(c -> c.disable())
                // picks up the bean named corsConfigurationSource below
                .cors(org.springframework.security.config.Customizer.withDefaults())
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(h -> h
                        .contentTypeOptions(o -> { })
                        .frameOptions(f -> f.deny())
                        .httpStrictTransportSecurity(s -> s.includeSubDomains(true).maxAgeInSeconds(31_536_000))
                        .referrerPolicy(r -> r.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER))
                        .addHeaderWriter(new org.springframework.security.web.header.writers.DelegatingRequestMatcherHeaderWriter(
                                request -> request.getRequestURI().startsWith("/v1/"),
                                new StaticHeadersWriter("Content-Security-Policy",
                                        "default-src 'none'; frame-ancestors 'none'")))
                        .addHeaderWriter(new StaticHeadersWriter("Permissions-Policy",
                                "geolocation=(), microphone=(), camera=(), payment=()")))
                .authorizeHttpRequests(a -> a
                        .requestMatchers(HttpMethod.OPTIONS, "/v1/**").permitAll()
                        .requestMatchers("/actuator/health/**", "/actuator/prometheus").permitAll()
                        .requestMatchers("/v3/api-docs/**", "/v3/api-docs", "/swagger-ui/**", "/swagger-ui.html")
                        .permitAll()
                        .requestMatchers("/v1/**").authenticated()
                        .anyRequest().denyAll())
                .oauth2ResourceServer(o -> o.jwt(j -> { })
                        .authenticationEntryPoint((req, res, ex) -> ProblemWriter.write(res, json,
                                HttpStatus.UNAUTHORIZED, "unauthenticated", "A valid bearer token is required")))
                .exceptionHandling(e -> e
                        .authenticationEntryPoint((req, res, ex) -> ProblemWriter.write(res, json,
                                HttpStatus.UNAUTHORIZED, "unauthenticated", "A valid bearer token is required"))
                        .accessDeniedHandler((req, res, ex) -> ProblemWriter.write(res, json,
                                HttpStatus.FORBIDDEN, "forbidden", "Not allowed")));
        return http.build();
    }

    /**
     * Resolves the identity provider's keys on first use rather than at startup, so the API can boot (and report
     * itself not-ready) while the provider is still coming up.
     */
    @Bean
    JwtDecoder jwtDecoder(OAuth2ResourceServerProperties props, ClaimPilotProperties cp) {
        String issuer = props.getJwt().getIssuerUri();
        String audience = cp.security().audience();
        return new SupplierJwtDecoder(() -> {
            NimbusJwtDecoder decoder = (NimbusJwtDecoder) JwtDecoders.fromIssuerLocation(issuer);
            decoder.setJwtValidator(JwtValidation.validator(issuer, audience));
            return decoder;
        });
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(ClaimPilotProperties cp) {
        var source = new UrlBasedCorsConfigurationSource();
        List<String> origins = cp.security().corsOrigins();
        if (origins.isEmpty()) {
            return source; // no mappings registered: cross-origin browser calls are refused
        }
        var cfg = new CorsConfiguration();
        cfg.setAllowedOrigins(origins);
        cfg.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        cfg.setAllowedHeaders(List.of("Authorization", "Content-Type", "Idempotency-Key", "If-Match",
                CorrelationFilter.HEADER));
        List<String> exposed = new ArrayList<>(Paged.HEADERS);
        exposed.addAll(List.of("Idempotent-Replayed", "Location", "ETag", CorrelationFilter.HEADER, "Retry-After"));
        cfg.setExposedHeaders(exposed);
        cfg.setAllowCredentials(false);
        cfg.setMaxAge(3600L);
        source.registerCorsConfiguration("/v1/**", cfg);
        return source;
    }
}
