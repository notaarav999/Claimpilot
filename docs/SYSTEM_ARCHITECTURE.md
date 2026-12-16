# System architecture

ClaimPilot is a **modular monolith** with two optional satellites (a React frontend and a Python advisory service).
One deployable Spring Boot application owns all business rules and all transactions; everything else either reads
from it or advises it.

```
 Browser (React + TS)                         Claims officer
        │  /v1/*  (Bearer JWT)                      │
        ▼                                           ▼
┌──────────────────────────── Spring Boot API (port 8940) ─────────────────────────────┐
│  filters: correlation-id · request-size · security headers · JWT (issuer, audience)  │
│                                                                                      │
│  product   quote   policy   payment   claim   document   fraud   renewal  staff     │
│  (each: domain ← application ← adapter, enforced by ArchUnit)                        │
│                                                                                      │
│  shared: outbox · idempotency · pagination · encryption · cache · retention · kafka  │
└───┬───────────────┬──────────────┬───────────────┬──────────────┬───────────────┬────┘
    │ JDBC          │ outbox relay │ S3 SDK        │ SMTP         │ HTTP (optional)│ Redis (optional)
    ▼               ▼              ▼               ▼              ▼               ▼
PostgreSQL 16     Kafka        S3 / RustFS      Mailpit      Python AI svc      Redis
(system of       (events,      (claim           (dev inbox)  (advisory only)   (cache, shared
 record)          DLTs)         documents)                                      rate limit)
   management port 8081 (never published): /actuator/health, /actuator/prometheus ──► Prometheus ──► Grafana
```

## Principles

1. **PostgreSQL is the only system of record.** Redis, Kafka and the AI service can all be down and the API still
   returns correct answers (Redis → slower, Kafka → events queue in the outbox, AI → one endpoint answers 503).
2. **Hexagonal modules.** Each module has `domain` (pure Java: no Spring, Jackson, JDBC), `application` (use cases and
   ports; no web, Kafka, JDBC, AWS) and `adapter` (controllers, JDBC repositories, clients). `ArchitectureTest`
   fails the build if a dependency points the wrong way. This is what keeps the rating engine, the approval chain,
   the triage rules and the fraud graph unit-testable without a database.
3. **No dual writes.** A state change and the event describing it are committed in one transaction (outbox); a relay
   publishes afterwards. Consumers deduplicate on event id.
4. **Every money-moving request is idempotent.** An `Idempotency-Key` plus a request hash gives replay (same answer,
   `Idempotent-Replayed: true`), conflict (same key, different body → 422) or in-progress (409).
5. **Advisory AI is structurally unable to decide.** The Python service's schemas contain no decision fields and every
   response is wrapped in an advisory envelope; the Java system only sends it facts it already verified.

## Modules

| Module | Responsibility | Notable pieces |
|---|---|---|
| `product` | Versioned product definitions, rating | `RatingEngine` (pure), `BandTable`, publish-never-edit versions, Redis read-through cache |
| `quote` | Price and store quotes | per-subject rate limiter (in-memory or Redis token bucket) |
| `policy` | Bitemporal policies, endorsements | `EndorsementPlan` (pure), `tstzrange` versions with an exclusion constraint |
| `payment` | Charge/refund through a gateway port | durable refunds with retry (`refund_due`), receipts |
| `claim` | FNOL → triage → assessment → approval → settlement | `Triage`, `ApprovalChain`, `ClaimStatus` (pure); lease-based settlement |
| `document` | Presigned upload/download, PDF rendering | S3 adapter |
| `fraud` | Union-find graph of holders and identifiers | `FraudGraph`, `UnionFind` |
| `renewal` | Partitioned Spring Batch renewal per business date | async launch + run status |
| `notification` | Kafka consumer → email | dedupe table, DLT after retries |
| `staff` | Roles | role cache with eviction on change |

## Request path (bind a quote, as an example)

1. `CorrelationFilter` assigns/echoes `X-Correlation-Id` (stored in MDC → every log line, and later a Kafka header).
2. `RequestSizeFilter` rejects bodies over 256 KiB (413). Spring Security validates the JWT (signature, issuer,
   optional audience) and resolves the role (Redis-cached `RoleLookup`).
3. The controller binds the DTO and hands a `Caller` plus the idempotency key to `QuoteService`.
4. In **one DB transaction**: idempotency row claimed → payment gateway charged → policy + first policy_version +
   payment + outbox event inserted → idempotency row completed.
5. Response `201`; the relay later publishes `PolicyIssued` to Kafka; the notification consumer emails the holder.

## Failure behaviour (what happens when X is down)

| Component down | Effect | Where tested |
|---|---|---|
| Redis | Roles/products come from the DB; quote limiter falls back to per-instance buckets; `claimpilot_cache_total{result="error"}` rises | `RedisOutageIT` (freezes the container) |
| Kafka | Writes unaffected; `claimpilot_outbox_pending` grows; relay catches up when it returns | `NotificationIT`, outbox tests |
| Poison event | Retried with backoff, then to `<topic>.DLT`, `claimpilot_events_dead_total` increments | `KafkaReliabilityIT` |
| Payment gateway (refund) | Refund recorded as owed in the same transaction, retried with exponential backoff, `FAILED`/`MANUAL` surfaced to managers | `RefundReliabilityIT` |
| AI service | `/v1/claims/{id}/advisory` → 503; nothing else changes | `AdvisoryIT` |
| Database | API unavailable (readiness probe goes DOWN so a load balancer stops routing) | health checks |

## Deployment shapes

* **Local:** `compose.yaml` (PostgreSQL, Redis, Kafka, RustFS, Mailpit, mock OAuth, app; profiles `ai`, `observability`).
* **AWS (defined, not deployed):** `infra/terraform` — see [AWS_DEPLOYMENT.md](AWS_DEPLOYMENT.md).
