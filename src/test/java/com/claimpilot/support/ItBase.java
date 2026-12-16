package com.claimpilot.support;

import com.claimpilot.payment.adapter.FakePaymentGateway;
import com.fasterxml.jackson.databind.JsonNode;
import com.claimpilot.shared.mail.Mailer;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The whole app on a random port against real Postgres, Kafka, Mailpit and an S3-compatible store. Every IT
 * class shares this configuration, so Spring caches one context for the run. Tests make their own customers,
 * so they never see each other's data.
 */
@AutoConfigureObservability
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(ItBase.TestBeans.class)
public abstract class ItBase {

    public static final String MANAGER = "manager@it.example.test";
    /** Random per test run: nothing in the repository can decrypt a database produced by a test. */
    private static final String TEST_DATA_KEY = Base64.getEncoder().encodeToString(
            new java.security.SecureRandom().generateSeed(32));

    @TestConfiguration(proxyBeanMethods = false)
    static class TestBeans {
        @Bean
        @Primary
        JwtDecoder testJwtDecoder(org.springframework.core.env.Environment env) {
            // same validation the real decoder applies, including the audience check when one is configured
            var decoder = (org.springframework.security.oauth2.jwt.NimbusJwtDecoder) TestJwt.decoder();
            decoder.setJwtValidator(com.claimpilot.shared.security.JwtValidation.validator(TestJwt.ISSUER,
                    env.getProperty("claimpilot.security.audience", "")));
            return decoder;
        }

        /** Lets tests inject SMTP failures; sends to addresses nobody asked to fail go straight through. */
        @Bean
        static BeanPostProcessor faultInjectingMailer() {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String name) {
                    return bean instanceof Mailer m && !(bean instanceof FaultInjectingMailer)
                            ? new FaultInjectingMailer(m) : bean;
                }
            };
        }
    }

    @LocalServerPort
    protected int port;

    @org.springframework.boot.test.web.server.LocalManagementPort
    protected int managementPort;

    @Autowired
    protected JdbcClient db;

    @Autowired
    protected FakePaymentGateway gateway;

    @DynamicPropertySource
    static void wire(DynamicPropertyRegistry r) {
        var pg = Containers.postgres();
        r.add("spring.datasource.url", pg::getJdbcUrl);
        r.add("spring.datasource.username", pg::getUsername);
        r.add("spring.datasource.password", () -> Containers.DB_PASSWORD);
        r.add("spring.datasource.hikari.maximum-pool-size", () -> "40");
        r.add("spring.kafka.bootstrap-servers", () -> Containers.kafka().getBootstrapServers());
        r.add("spring.mail.host", () -> Containers.mailpit().getHost());
        r.add("spring.mail.port", () -> Containers.mailpit().getMappedPort(1025));
        r.add("claimpilot.storage.endpoint", Containers::s3Endpoint);
        r.add("claimpilot.storage.public-endpoint", Containers::s3Endpoint);
        r.add("claimpilot.storage.access-key", () -> Containers.S3_ACCESS_KEY);
        r.add("claimpilot.storage.secret-key", () -> Containers.S3_SECRET_KEY);
        r.add("claimpilot.security.party-hmac-key", () -> "it-only-hmac-key-" + UUID.randomUUID());
        r.add("claimpilot.security.bootstrap-managers", () -> MANAGER);
        r.add("claimpilot.security.data-keys.k1", () -> TEST_DATA_KEY);
        r.add("claimpilot.redis.enabled", () -> "true");
        r.add("spring.data.redis.host", () -> Containers.redis().getHost());
        r.add("spring.data.redis.port", () -> Containers.redis().getMappedPort(6379));
        r.add("spring.data.redis.password", () -> Containers.REDIS_PASSWORD);
        r.add("management.server.port", () -> "0");
        r.add("claimpilot.refunds.max-attempts", () -> "3");
        r.add("claimpilot.refunds.base-delay", () -> "PT1S");
        r.add("claimpilot.refunds.poll-interval", () -> "PT1H");
        r.add("claimpilot.events.initial-delay", () -> "100ms");
        r.add("claimpilot.events.max-delay", () -> "1s");
        r.add("claimpilot.quotes.per-minute", () -> "100000");
        r.add("claimpilot.quotes.burst", () -> "100000");
    }

    protected Api anon;
    protected Api manager;

    @BeforeEach
    void clients() {
        anon = Api.at(port);
        manager = as(MANAGER);
    }

    protected Api as(String subject) {
        return Api.at(port).as(TestJwt.user(subject));
    }

    protected static String unique(String prefix) {
        return prefix + "-" + UUID.randomUUID().toString().substring(0, 8) + "@it.example.test";
    }

    protected static Map<String, String> key(String k) {
        return Map.of("Idempotency-Key", k);
    }

    /** A staff member with the given role, as an API client. */
    protected Api staff(String role) {
        String sub = unique(role.toLowerCase());
        manager.put("/v1/staff/" + sub, Map.of("role", role)).expect(204);
        return as(sub);
    }

    public static Map<String, Object> healthInputs(long sumInsured, int age) {
        return Map.of("sumInsuredMinor", sumInsured,
                "numeric", Map.of("age", age, "members", 1),
                "categorical", Map.of("region", "METRO"),
                "riders", List.of());
    }

    public static Map<String, Object> quoteBody(String product, Map<String, Object> inputs) {
        var b = new LinkedHashMap<String, Object>();
        b.put("productId", product);
        b.put("holderName", "Asha Test");
        b.put("holderEmail", "asha@example.test");
        b.put("inputs", inputs);
        return b;
    }

    /** A customer holding an active health policy; returned as (client, policy json). */
    public record Holder(String subject, Api api, JsonNode policy) {
        public String policyId() {
            return policy.path("policyId").asText();
        }
    }

    protected Holder healthHolder(long sumInsured, Instant start) {
        String sub = unique("cust");
        Api c = as(sub);
        String quote = c.post("/v1/quotes", quoteBody("health-shield", healthInputs(sumInsured, 30))).expect(201).text("id");
        var bind = new LinkedHashMap<String, Object>();
        bind.put("paymentToken", "tok_visa_" + sub);
        bind.put("autopay", true);
        if (start != null) {
            bind.put("startAt", start.toString());
        }
        JsonNode p = c.post("/v1/quotes/" + quote + "/bind", bind, key("bind-" + quote)).expect(201).body();
        return new Holder(sub, c, p);
    }
}
