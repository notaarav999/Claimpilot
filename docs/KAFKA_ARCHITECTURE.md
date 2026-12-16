# Kafka architecture

Kafka carries **domain events out of the system** (policy issued/changed/renewed, claim paid, reminders) to consumers
that must not be part of the request's transaction — today, email notifications. The API never waits for Kafka.

## Flow

```
request ─► [ DB tx: business rows + outbox row (+correlation_id) ] ─► 201
                                   │
                    OutboxRelay (poll 0.5s, SKIP LOCKED, batches of 100)
                                   │  send, wait for broker ack, then set published_at
                                   ▼
            claimpilot.policy-events / claimpilot.claim-events   (3 partitions, key = aggregate id)
                                   │
                  NotificationListener ── dedupe (processed_event) ── send mail
                                   │ failure
                    retry w/ exponential backoff ─► <topic>.DLT   (+ claimpilot_events_dead_total)
```

## Guarantees and how they are achieved

| Property | Mechanism |
|---|---|
| No lost events | outbox row is written in the same transaction as the state change; the relay marks it published only **after** the broker acknowledged it, so a crash re-sends instead of losing |
| At-least-once delivery | the above, plus consumer offsets committed after processing |
| Effectively-once effects | consumers dedupe on `eventId` (`processed_event` primary key); a redelivery is a no-op |
| Per-aggregate ordering | message key = aggregate id → same partition → ordered |
| Multiple relay instances | `FOR UPDATE SKIP LOCKED` — instances take disjoint rows |
| Poison messages don't block | non-retryable errors (bad JSON, unknown envelope, bad date) go straight to the DLT; retryable ones use bounded exponential backoff (4 retries) then the DLT |
| Traceability | `X-Correlation-Id` is stored with the outbox row, sent as a Kafka header, and restored into the consumer's MDC, so one id follows request → event → email in the logs |
| Topics exist before use | `KafkaReliabilityConfig` declares main topics and `.DLT` topics (partitions/replicas configurable: `claimpilot.events.*`) |

## Operating it

* **Metrics:** `claimpilot_outbox_pending` (gauge; should hover near 0), `claimpilot_outbox_published_total`,
  `claimpilot_events_dead_total{topic}`, `claimpilot_notifications_total{result}`.
* **Alerts** (`ops/prometheus/alerts.yml`): outbox backlog > 500 for 5 minutes; any DLT event in 10 minutes.
* **A message in the DLT** carries `kafka_dlt-original-topic`, exception class and message in headers. Fix the cause,
  then re-publish the payload to the main topic; the dedupe table makes replays safe.
* **Retention** (`RetentionJob`) deletes published outbox rows after 7 days.

## Tests

| Test | Proves |
|---|---|
| `KafkaReliabilityIT` | a malformed record reaches the DLT; a transient mail failure is retried and then succeeds; a permanent one is dead-lettered; the request's correlation id appears in the outbox row and in the Kafka header |
| `NotificationIT` | events produce exactly one email each, even when delivered twice |
| `FaultInjectingMailer` | wraps the real mailer in tests to fail on demand (no mocks of Kafka itself — a real broker runs in Testcontainers) |

## Known limits

* One consumer group, one consumer (notifications). Adding consumers is configuration, not redesign.
* The relay polls (0.5 s); it does not use logical decoding (Debezium). Fine at this volume; the poll interval is the
  latency floor.
* Single broker locally; production should use ≥3 brokers and `replication.factor=3`, `min.insync.replicas=2`
  (`claimpilot.events.replicas`). The Terraform deliberately does **not** provision MSK (cost); supply
  `kafka_bootstrap_servers`.
