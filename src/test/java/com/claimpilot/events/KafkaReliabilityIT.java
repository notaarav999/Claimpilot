package com.claimpilot.events;

import com.claimpilot.outbox.application.Outbox;
import com.claimpilot.support.Api;
import com.claimpilot.support.Containers;
import com.claimpilot.support.FaultInjectingMailer;
import com.claimpilot.support.ItBase;
import com.fasterxml.jackson.databind.JsonNode;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.common.header.Header;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.kafka.core.KafkaTemplate;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * What happens when the consumer cannot process an event: transient failures are retried and succeed, permanent
 * ones are parked on the dead-letter topic with the reason, a bad record does not block the ones behind it, and
 * the topics exist with the declared layout.
 */
class KafkaReliabilityIT extends ItBase {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @Autowired
    KafkaTemplate<String, String> kafka;

    private record Bound(String email, String policyId) {
    }

    private Bound bind(String emailPrefix, int smtpFailures) {
        String sub = unique(emailPrefix);
        String email = sub.replace("@it.example.test", "@kafka.example.test");
        if (smtpFailures > 0) {
            FaultInjectingMailer.failNext(email, smtpFailures);
        }
        Api c = as(sub);
        var q = quoteBody("health-shield", healthInputs(36_500_000, 30));
        q.put("holderEmail", email);
        String quote = c.post("/v1/quotes", q).expect(201).text("id");
        var bind = new LinkedHashMap<String, Object>();
        bind.put("paymentToken", "tok_visa_" + sub);
        String id = c.post("/v1/quotes/" + quote + "/bind", bind, key("bind-" + quote)).expect(201).text("policyId");
        return new Bound(email, id);
    }

    private int mailCount(String to, String subjectPart) throws Exception {
        String q = URLEncoder.encode("to:\"" + to + "\"", StandardCharsets.UTF_8);
        var res = HTTP.send(HttpRequest.newBuilder(URI.create(Containers.mailpitApi() + "/api/v1/search?query=" + q))
                .GET().build(), HttpResponse.BodyHandlers.ofString());
        int n = 0;
        for (JsonNode m : new com.fasterxml.jackson.databind.ObjectMapper().readTree(res.body()).path("messages")) {
            if (m.path("Subject").asText().contains(subjectPart)) {
                n++;
            }
        }
        return n;
    }

    @FunctionalInterface
    private interface Probe<T> {
        Optional<T> get() throws Exception;
    }

    private static <T> T eventually(Duration limit, Probe<T> probe) throws Exception {
        long until = System.nanoTime() + limit.toNanos();
        while (System.nanoTime() < until) {
            Optional<T> v = probe.get();
            if (v.isPresent()) {
                return v.get();
            }
            Thread.sleep(200);
        }
        throw new AssertionError("condition not met within " + limit);
    }

    /** Reads a dead-letter topic from the start until a record with {@code key} shows up. */
    private ConsumerRecord<String, String> deadLetter(String topic, String key) throws Exception {
        var props = Map.<String, Object>of(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, Containers.kafka().getBootstrapServers(),
                ConsumerConfig.GROUP_ID_CONFIG, "it-dlt-" + UUID.randomUUID(),
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest",
                ConsumerConfig.KEY_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class,
                ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, StringDeserializer.class);
        try (var consumer = new KafkaConsumer<String, String>(props)) {
            consumer.subscribe(List.of(topic));
            return eventually(Duration.ofSeconds(40), () -> {
                for (var r : consumer.poll(Duration.ofMillis(500))) {
                    if (key.equals(r.key())) {
                        return Optional.of(r);
                    }
                }
                return Optional.empty();
            });
        }
    }

    private static String header(ConsumerRecord<?, ?> r, String name) {
        Header h = r.headers().lastHeader(name);
        return h == null ? null : new String(h.value(), StandardCharsets.UTF_8);
    }

    @Test
    void aTransientFailureIsRetriedAndTheMailIsSentExactlyOnce() throws Exception {
        Bound b = bind("flaky", 2);
        eventually(Duration.ofSeconds(30), () -> mailCount(b.email(), "is active") == 1 ? Optional.of(true)
                : Optional.empty());
        assertThat(FaultInjectingMailer.attempts(b.email())).as("two failures, then the send that worked").isEqualTo(3);
        Thread.sleep(1500);
        assertThat(mailCount(b.email(), "is active")).isEqualTo(1);
        assertThat(db.sql("select count(*) from processed_event pe join outbox o on o.event_id = pe.event_id "
                + "where o.msg_key = ? and o.type = 'PolicyIssued'").param(b.policyId()).query(Long.class).single())
                .isEqualTo(1);
    }

    @Test
    void anEventThatKeepsFailingIsParkedOnTheDeadLetterTopicAndDoesNotBlockOthers() throws Exception {
        Bound doomed = bind("doomed", 1000);
        Bound healthy = bind("healthy", 0);

        ConsumerRecord<String, String> parked = deadLetter(Outbox.POLICY_EVENTS + ".DLT", doomed.policyId());
        assertThat(header(parked, "kafka_dlt-original-topic")).isEqualTo(Outbox.POLICY_EVENTS);
        assertThat(header(parked, "kafka_dlt-exception-message")).contains("injected SMTP failure");
        assertThat(parked.value()).contains("PolicyIssued");

        assertThat(mailCount(doomed.email(), "is active")).isZero();
        assertThat(FaultInjectingMailer.attempts(doomed.email())).as("initial delivery plus 4 retries").isEqualTo(5);
        assertThat(db.sql("select count(*) from processed_event pe join outbox o on o.event_id = pe.event_id "
                + "where o.msg_key = ? and o.type = 'PolicyIssued'").param(doomed.policyId()).query(Long.class).single())
                .as("the dedup row rolled back with the failed send, so a replay from the DLT can still deliver")
                .isZero();

        eventually(Duration.ofSeconds(30), () -> mailCount(healthy.email(), "is active") == 1 ? Optional.of(true)
                : Optional.empty());
    }

    @Test
    void aRecordThatIsNotAnEnvelopeGoesStraightToTheDeadLetterTopic() throws Exception {
        String key = "junk-" + UUID.randomUUID();
        kafka.send(Outbox.CLAIM_EVENTS, key, "{ definitely not an envelope").get();
        ConsumerRecord<String, String> parked = deadLetter(Outbox.CLAIM_EVENTS + ".DLT", key);
        assertThat(header(parked, "kafka_dlt-exception-message")).contains("not an event envelope");
        assertThat(parked.value()).isEqualTo("{ definitely not an envelope");
    }

    @Test
    void topicsAreDeclaredWithTheConfiguredLayout() throws Exception {
        try (var admin = AdminClient.create(Map.<String, Object>of("bootstrap.servers",
                Containers.kafka().getBootstrapServers()))) {
            var names = List.of(Outbox.POLICY_EVENTS, Outbox.CLAIM_EVENTS, Outbox.POLICY_EVENTS + ".DLT",
                    Outbox.CLAIM_EVENTS + ".DLT");
            var described = admin.describeTopics(names).allTopicNames().get();
            assertThat(described).containsOnlyKeys(names);
            described.values().forEach(t -> assertThat(t.partitions()).hasSize(3));
        }
    }

    @Test
    void theCorrelationIdOfTheRequestTravelsThroughTheOutboxToTheKafkaMessage() throws Exception {
        String sub = unique("trace");
        Api c = as(sub);
        String quote = c.post("/v1/quotes", quoteBody("health-shield", healthInputs(36_500_000, 30))).expect(201)
                .text("id");
        String cid = "req-" + UUID.randomUUID();
        String policyId = c.post("/v1/quotes/" + quote + "/bind", Map.of("paymentToken", "tok_visa_trace"),
                Map.of("Idempotency-Key", "bind-" + quote, "X-Correlation-Id", cid)).expect(201).text("policyId");

        assertThat(db.sql("select correlation_id from outbox where msg_key = ? and type = 'PolicyIssued'")
                .param(policyId).query(String.class).single()).isEqualTo(cid);
        ConsumerRecord<String, String> sent = deadLetter(Outbox.POLICY_EVENTS, policyId);
        assertThat(header(sent, "X-Correlation-Id")).isEqualTo(cid);
    }
}
