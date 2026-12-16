# Database design

PostgreSQL 16, schema managed by Flyway (`src/main/resources/db/migration`). Access is plain SQL through Spring's
`JdbcClient`; there is no ORM, so every query is visible and every plan can be inspected.

| Migration | Content |
|---|---|
| `V1__core.sql` | all business tables, constraints, seed approval limits |
| `V2__spring_batch.sql` | Spring Batch metadata |
| `V3__durable_refunds.sql` | `refund_due` (refunds owed, with retry state) |
| `V4__outbox_correlation.sql` | `outbox.correlation_id` |
| `V5__search_indexes.sql` | indexes for the paged search endpoints (see [SQL_OPTIMISATION.md](SQL_OPTIMISATION.md)) |

## Entities

```
product_version ──< quote ──(bind)──> policy ──< policy_version   (bitemporal)
                                        │  └──< endorsement
                                        ├──< payment
                                        ├──< renewal ──< renewal_reminder
                                        └──< claim ──< claim_party / claim_document / claim_transition
                                                  ├──< claim_approval
                                                  └──< settlement (1:1)
staff, approval_limit            idempotency_record            outbox ─► Kafka     processed_event
refund_due (owed refunds)
```

## Decisions worth knowing

**Money is `bigint` minor units** (paise) everywhere; there is no floating point in a money path. Percentages are
applied with explicit rounding in the rating engine and every step is recorded in the quote's breakdown.

**Bitemporal policies.** `policy_version` has `valid tstzrange` (when the cover applies) and `recorded tstzrange`
(when we believed it). An exclusion constraint,
`EXCLUDE USING gist (policy_id WITH =, valid WITH &&)`, makes overlapping versions *impossible* rather than merely
unlikely, which is why concurrent endorsements can race safely (`PolicyConcurrencyIT`). Endorsements never update a
row's cover; they close the old version's `recorded` range and append a new one. `GET /v1/policies/{id}?validAt=&asOf=`
is therefore a plain range query.

**Optimistic concurrency.** `policy.lock_version` and `claim.lock_version` guard against lost updates; the API uses
`If-Match` (412 on a stale version). Settlement additionally takes a *lease* and calls the gateway outside the
transaction so a slow payment provider never holds a database lock.

**Idempotency.** `idempotency_record(key, subject, request_hash, status, response)` — the primary key includes the
subject so one user's key can never replay another's response. Records expire (retention job, default 2 days).

**Transactional outbox.** `outbox(id bigserial, topic, key, payload, correlation_id, published_at)` with the partial
index `outbox_unpublished (id) WHERE published_at IS NULL`, so the relay's poll touches only unpublished rows however
large the table grows. The relay claims rows with `FOR UPDATE SKIP LOCKED`, so several instances can run it.

**Consumer dedupe.** `processed_event(event_id, consumer)` — a redelivered event is detected by primary-key conflict.

**Privacy by construction.**
* Claim parties (phone, bank account, device) are stored only as keyed HMACs (`claim_party.party_key_hash`).
* Holder name/email, `autopay_token` and `claim.payout_token` are encrypted at the application layer
  (AES-256-GCM, key id and column label as AAD; see [SECURITY.md](SECURITY.md)). Consequence: they cannot be searched
  or sorted in SQL, which is why policy search is by number/status/product, not by holder name.

**Retention.** `RetentionJob` deletes published outbox rows (7 days), processed-event rows (14 days) and idempotency
records (2 days) in batches of 1,000, so bookkeeping tables stay small and indexes stay hot.

## Indexes (after V5)

| Index | Serves |
|---|---|
| `claim_number_key` (unique) | lookup by number |
| `claim_number_prefix` (`text_pattern_ops`) | `number LIKE 'CL-0012%'` search |
| `claim_policy (policy_id, loss_date)` | claims of a policy, prior-claim rule |
| `claim_status_reported (status, reported_at DESC NULLS LAST, id DESC)` | staff queue by status, newest first |
| `claim_party_hash (party_type, party_key_hash)` | rebuilding the fraud graph |
| `policy_holder (holder_subject)`, `policy_agent (agent_subject) WHERE NOT NULL` | customer / agent scope |
| `policy_due (status, term_end)` | renewal selection |
| `policy_version_valid` (GiST) | bitemporal queries and the exclusion constraint |
| `outbox_unpublished` (partial) | relay poll |
| `refund_due_pending (next_attempt_at) WHERE status='PENDING'` | refund retry poll |

## Paging

`count(*) OVER ()` returns the total with the page in one query (no second `SELECT count(*)`). Sorting is by a
whitelist of columns plus a unique tiebreaker (`id`), so pages are stable. Offsets are capped at 10,000: beyond that a
client should narrow the filter (deep offset paging is O(offset); see the trade-offs in
[ENGINEERING_TRADEOFFS.md](ENGINEERING_TRADEOFFS.md)).
