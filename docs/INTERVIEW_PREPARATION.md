# Interview preparation

Questions you should expect on this project, with answers grounded in the code. Each answer names where to look so you can
open it live. Be ready to say what is **not** done (see the last section) — interviewers respect an honest limit more than a
bluff. The original system is an MIT-licensed open-source project (see LICENSE); the extensions are described in the README. Say clearly which parts
you built.

## A. Architecture (1–9)

**1. Describe the system in 30 seconds.** An insurance backend: versioned products and explainable rating, quotes that
bind into bitemporal policies with idempotent payments, a claims workflow (triage rules, approval chain, once-only
settlement, fraud signals), and partitioned renewals. Spring Boot 3.5 / Java 21 modular monolith on PostgreSQL, with
Kafka (outbox), Redis (optional cache and limiter), S3, a React frontend and an optional advisory Python service.

**2. Why a modular monolith, not microservices?** One team, one transactional domain (a bind touches quote, policy,
payment, outbox). Splitting would turn ACID transactions into sagas for no scaling benefit. The hexagonal modules +
ArchUnit rules keep extraction possible. (`ArchitectureTest`, `docs/SYSTEM_ARCHITECTURE.md`.)

**3. How are module boundaries enforced?** `ArchitectureTest`: `domain` may use only the JDK; `application` may not depend
on adapters, `spring.web`, Kafka, JDBC, servlet, AWS, PDF or batch. A wrong import fails the build.

**4. What is hexagonal architecture here?** Ports are interfaces in `application` (`PaymentGateway`, `Mailer`,
`FieldCipher`, `TtlCache`); adapters implement them (`JdbcClaimRepository`, `RedisTtlCache`). Business logic never imports
infrastructure, so rules like `ApprovalChain` are tested as plain Java.

**5. What happens if Redis/Kafka/the AI service is down?** Redis: roles/products from the DB, limiter falls back per-instance
(`RedisOutageIT` pauses the container). Kafka: writes unaffected, outbox backlog grows, relay catches up. AI: one endpoint
returns 503. PostgreSQL is the only hard dependency.

**6. Where is the single source of truth?** PostgreSQL. Caches are disposable; events are derived from committed rows.

**7. How do you avoid dual-write problems?** Transactional outbox: the business rows and the event row commit together;
`OutboxRelay` publishes later and marks `published_at` only after the broker ack (`outbox/adapter/OutboxRelay.java`).

**8. How would you scale this?** Stateless API instances behind the ALB (limiter shared via Redis; relay/jobs use
`SKIP LOCKED`), read load via caching and indexes, then read replicas; renewals are already partitioned. The first
bottleneck is the DB, then the `count(*) OVER ()` on huge lists.

**9. What would you split out first?** Notifications (already an event consumer) and renewals (batch, different load
profile). Not the claim/policy core.

## B. Database and SQL (10–22)

**10. Why no ORM?** Explicit SQL makes plans, `FOR UPDATE SKIP LOCKED`, range types and exclusion constraints first-class and
inspectable. Trade-off: more mapping code.

**11. Explain the bitemporal model.** `policy_version.valid` = when cover applies, `recorded` = when we believed it. An
endorsement closes the old version's recorded range and inserts a new one. `GET …?validAt=&asOf=` answers "what cover on
date X as we knew on date Y" with a range query. (`DATABASE_DESIGN.md`, `BitemporalIT`.)

**12. How do you stop overlapping versions?** `EXCLUDE USING gist (policy_id WITH =, valid WITH &&)` (needs `btree_gist`).
The database rejects it, even if two requests race.

**13. Money type?** `bigint` minor units; no floating point. Percentages are rounded explicitly and each step is logged
in the quote breakdown so a premium is explainable.

**14. How is optimistic locking done?** `lock_version` column; updates are `… WHERE id=? AND lock_version=?`; zero rows ⇒
conflict (409/412). The API exposes it via `If-Match` on endorsements.

**15. When do you use pessimistic locks?** `SELECT … FOR UPDATE` while settling a claim, and `SKIP LOCKED` on work queues
(outbox, refunds) so workers take disjoint rows.

**16. How is paging implemented?** `QueryBuilder` builds a parameterised WHERE from non-null filters, whitelists the sort
column, adds `id` as a unique tiebreaker, and returns the total with `count(*) OVER ()`. Offsets > 10,000 are refused.

**17. What are the downsides of that?** The total forces reading all matches: 45 ms vs 0.1 ms without it on 62k rows; 340 ms
vs 0.09 ms for the full table. Alternatives: keyset paging, estimated counts, optional totals. (`SQL_OPTIMISATION.md`.)

**18. Tell me about an index you added and how you proved it helped.** `claim_number_prefix` (`text_pattern_ops`): the prefix
search went from a parallel seq scan over 500k claims (21 ms) to an index range scan (0.24 ms). Measured with
`EXPLAIN (ANALYZE, BUFFERS)`; raw plans in `docs/sql-explain`.

**19. Tell me about an index that did not work.** My first sort index was `reported_at DESC`, but the query used
`DESC NULLS LAST`; Postgres ignores the `NOT NULL` constraint for that, so the index was never used. Fixing the declaration
took Q7 from 18.7 ms to 1.9 ms. I only found it by reading the plan.

**20. Did any index make something slower?** Yes: `policy_agent` doubled the time of one query (an agent with ~1,000
policies, 18→40 ms) because the planner switched to a hash join. I kept it (4–19× better for the common queries) and
documented the regression instead of hiding it.

**21. How do you handle migrations?** Flyway, forward-only, numbered. V5 uses plain `CREATE INDEX` (Flyway runs in a
transaction → write lock); for a big live table create `CONCURRENTLY` by hand first, `IF NOT EXISTS` makes the migration a
no-op.

**22. How do you keep bookkeeping tables small?** `RetentionJob` deletes published outbox rows (7 d), processed events
(14 d) and idempotency records (2 d) in batches of 1,000; the outbox poll uses a partial index so it never scans history.

## C. Idempotency, concurrency, correctness (23–32)

**23. How does idempotency work?** `Idempotency-Key` + SHA-256 of the request + subject. First call claims the key and runs;
a repeat returns the stored response with `Idempotent-Replayed: true`; same key different body → 422; in-flight → 409.
(`idempotency` module.)

**24. Why is the subject part of the key?** So one user can never replay (and read) another user's stored response.

**25. How do you ensure a claim is paid once?** Settlement takes a lease under a row lock, calls the gateway *outside* the
transaction with a deterministic per-claim key, then records the result; retries are safe. `ClaimIT` races two sign-offs and
asserts one payout.

**26. Why call the gateway outside the transaction?** A slow external call must not hold a DB lock or a connection.

**27. What if the app crashes after the gateway charged but before commit?** The deterministic gateway key makes the retry
return the original result; the lease expires and another attempt reconciles. That is why the key must be deterministic.

**28. How are refunds made reliable?** `refund_due` row is written in the *same* transaction as the endorsement
(`MANDATORY` propagation); `RefundRetryJob` attempts with exponential backoff up to 8 times; failures become `FAILED` or
`MANUAL` and are visible to managers with a retry endpoint. (`RefundReliabilityIT`.)

**29. How does the approval chain work?** Pure domain: reject self/duplicate approval, then check the approver's limit for
that line of business, then require a second manager above the manager limit. Result is a decision value (approved / needs
authority), not an exception. (`ApprovalChain`, `ApprovalChainTest`.)

**30. A replayed approval that escalated — what status?** Still 202. I fixed this: `IdempotentResponses.keepingStatus`
preserves the original status on replay (`ClaimIT.replayedEscalationRepeatsTheOriginal202`).

**31. How do renewals avoid double renewing?** A Spring Batch job keyed by business date; rerunning the date reports the
first execution with `replayed:true`. It is partitioned over `policy.seq` ranges. Async runs return 202 + `Location`.

**32. What is not modelled in renewals?** Ages don't advance (no date of birth), so band factors for a member's age don't
change at renewal. Documented limitation.

## D. Kafka (33–40)

**33. At-least-once or exactly-once?** At-least-once delivery with idempotent consumers (`processed_event` PK) ⇒ effectively
once effects.

**34. What is in the DLT flow?** Non-retryable errors go straight to `<topic>.DLT`; retryable ones back off exponentially
(4 retries) then DLT; `claimpilot_events_dead_total` counts and an alert fires. (`KafkaReliabilityConfig`, `DeadLetterMonitor`.)

**35. How do you preserve ordering?** The key is the aggregate id → one partition per aggregate.

**36. Several relay instances — conflicts?** `FOR UPDATE SKIP LOCKED` hands each instance different rows.

**37. How do you trace a request through Kafka?** Correlation id stored on the outbox row, sent as `X-Correlation-Id` header,
restored into MDC by the consumer; test proves the same id appears in all three places.

**38. What would you change for production Kafka?** ≥3 brokers, RF=3, `min.insync.replicas=2`, TLS/SASL, schema registry or
versioned envelopes. Locally it is one broker.

**39. Why poll instead of CDC?** Simplicity and no extra infrastructure at this volume; the cost is ≤0.5 s latency and polling
load, mitigated by the partial index.

**40. How do you replay a dead letter?** Fix the cause, republish the payload to the main topic; the dedupe table makes it safe.

## E. Redis (41–47)

**41. What do you use Redis for?** A shared quote rate limiter, a role cache, and a product cache — all optional.

**42. Why a Lua script for the limiter?** Refill+check+take must be atomic across instances; app-side GET/SET races. It also
uses Redis `TIME`, so clock skew between instances cannot matter.

**43. What happens when Redis fails?** Limiter falls back to in-memory (counted in `claimpilot_ratelimit_fallback_total`), caches
become misses, client timeout 300 ms so requests are not stalled. `RedisOutageIT`.

**44. How do you keep the role cache consistent?** Evict on every role change (`RoleInvalidator`) *after* the DB write; the 60 s TTL
bounds staleness if an eviction is lost. Negative results are cached too.

**45. Why is product caching safe?** Published versions are immutable; only `latest` changes, and publish evicts it.

**46. What do you not cache and why?** Anything about claims/policies state — correctness and per-user authorisation matter more
than speed there.

**47. Why hash the subject in the key?** Subjects are often emails; keeping PII out of Redis keys avoids leaking it via `KEYS`/logs.

## F. Security (48–58)

**48. How is authorisation done?** JWT authenticates; role comes from the `staff` table (server-side); object access is enforced in
SQL (`holder_subject = ? OR agent_subject = ?`) and returns 404 for others.

**49. Why 404 and not 403?** 403 confirms the resource exists; 404 does not.

**50. How is data encrypted at rest?** App-level AES-256-GCM for names, emails, tokens; random IV; column label as AAD; key ids
for rotation; start-up refuses without a key; a backfill re-encrypts legacy rows safely.

**51. What is AAD for?** Binds a ciphertext to its column, so copying an encrypted value elsewhere fails authentication.

**52. Downside of field encryption?** Not searchable/sortable. That's why policy search is by number/status, not name. A blind index
(HMAC) is the fix if needed.

**53. How are phone numbers/accounts protected in the fraud graph?** Stored only as keyed HMACs: equal inputs link, raw values
never land in the DB.

**54. How do you prevent abuse?** Per-subject quote limit, body size caps, whitelisted sort/filter, parameterised SQL, CORS
deny-by-default, CSP/HSTS/nosniff/frame-deny.

**55. Why a separate management port?** So metrics/health details are never reachable on the public listener.

**56. Where are secrets kept?** Never in git: generated into an env file outside the repo (local) or Secrets Manager (AWS). RDS manages
its password.

**57. How do you handle supply chain risk?** Trivy on repo and images, `npm audit`, SpotBugs, Dependabot, pinned images, a pinned
Trivy action (the original author pinned it by commit hash), documented `.trivyignore` with reasons.

**58. What are the remaining security gaps?** Mock IdP for local, no WAF/IP limits, KMS envelope encryption not done,
no token revocation list. (`SECURITY.md`.)

## G. Java and Spring (59–66)

**59. Why records?** Immutable data carriers with built-in equality and compact-constructor validation (`ProductVersion`).

**60. Virtual threads — benefits and risks?** Blocking JDBC/HTTP scales without reactive code. Risks: pinning on `synchronized`
with blocking calls, unbounded concurrency hitting the DB pool — so pool size remains the real limit.

**61. Why inject `Clock`?** Deterministic tests for expiry, backoff, renewal dates.

**62. Constructor injection vs field?** Constructor: immutability, required dependencies, easy tests without Spring.

**63. Explain `@Transactional` choices.** Small explicit boundaries (`TransactionTemplate`); `MANDATORY` for `RefundService.owe`
so it cannot run outside the creating transaction.

**64. How do you handle exceptions?** Expected: `ApiException(status, code, msg)` → problem+json with stable `code` and a
correlation id; unexpected: generic 500, no stack trace to the client.

**65. SOLID example?** `RoleInvalidator` is a separate interface from `RoleLookup` (ISP) so `StaffService` cannot read roles through it.

**66. Where did you use polymorphism?** `TtlCache` (`RedisTtlCache`/`NoCache`), `Mailer` (SMTP vs fault-injecting wrapper in tests),
`PaymentGateway`.

## H. Domain: claims, rating, fraud (67–72)

**67. How is a premium explained?** The quote stores `breakdown` steps (base, age, members, region, riders, tax) from `RatingEngine`
using the product version it was priced on; re-explainable forever.

**68. How does triage decide?** Pure rules (`Triage`): waiting period, report delay, straight-through limit, coverage limit and
deductible, prior claims window, documents, fraud score. Pass → straight-through payout; else → assessor, with reasons.

**69. What does the fraud score mean?** 0.3 per other holder linked by a shared personal identifier (cap 0.9), small weighted hub
signals for shared garages/hospitals, +0.2 if a linked holder used the same hub. It is a routing signal, never an automatic rejection.

**70. Why are garages/hospitals not unioned?** A busy garage would merge every honest customer into one giant "ring".

**71. Explain the union-find.** Disjoint sets with path halving and union by size: amortised O(α(n)) per operation, O(n) space; rebuilt from
persisted edges at start-up. Alternatives: BFS per query O(V+E), SQL recursive CTE, graph DB. Cannot split sets, fine for append-only
evidence. (`FraudGraph` javadoc, `UnionFindTest`.)

**72. How did you test it?** Against a BFS on random graphs, against a brute-force labelling over 2,000 random operations, and a
million chained unions to prove it's iterative (no stack overflow) and fast.

## I. Testing (73–77)

**73. Why Testcontainers instead of H2/mocks?** Constraints like `EXCLUDE USING gist`, `SKIP LOCKED`, JSONB, ranges, real Kafka
semantics and real Redis Lua behave differently or don't exist in fakes.

**74. What's your coverage?** Backend 92.0 % instructions / 73.6 % branches (JaCoCo, unit+IT combined), frontend 90.3 % / 83.4 %,
AI service 99 %. Coverage is a floor, not the goal: concurrency and failure tests matter more.

**75. A test that found a real bug?** SpotBugs flagged a possible NPE in my `RenewalController`; `PaginationIT` revealed a
shared-database assumption; the EXPLAIN work revealed a never-used index.

**76. How do you test failure?** Fault injection: a mailer that fails on demand, a *paused* Redis container, malformed Kafka records,
a stub AI service that returns 500.

**77. How do you test privacy?** `AdvisoryIT` records the AI request and asserts the exact allowed field list and absence of
secrets/PII strings.

## J. DevOps, cloud, frontend, AI (78–86)

**78. Walk me through the Dockerfile.** Multi-stage Maven build, layered jar extraction, JRE-only runtime, patched Alpine, non-root,
memory flags, healthcheck on the management port.

**79. Compose startup ordering?** `depends_on: condition: service_healthy` on db/redis/kafka/s3/mailpit; graceful shutdown 30 s, grace period 45 s.

**80. What does CI do?** Backend tests + JaCoCo + SpotBugs, frontend typecheck/tests/build/audit, Python tests, Terraform validate,
Trivy fs and images, a compose smoke test with the Python client, then GHCR publish on main. (Not yet executed on GitHub — say so.)

**81. What would AWS cost and what did you not deploy?** Defined only; ≈$60–90/month before Kafka (estimate). I did not apply anything
because it needs credentials and spend approval.

**82. Why Fargate tasks in public subnets?** To avoid NAT cost in a demo; SGs still allow only the ALB. Production: private + NAT/endpoints.

**83. How does the frontend avoid double-charging?** `useRef(newIdempotencyKey(...))` per purchase attempt: a retry sends the same key
and the server replays. Test: `buying twice … same idempotency key`.

**84. How are frontend types kept honest?** Generated from the live OpenAPI (`openapi-typescript`); API drift breaks `tsc`.

**85. Why is the AI service advisory-only, and how is that enforced?** Regulatory/ethical: a model must not decide a payout. Response
schemas have no decision fields (tested), envelope marks everything advisory, Java sends only verified facts, UI labels it and offers no
actions in it.

**86. Is the AI "real"?** No — a deterministic mock provider, by design (no paid keys). Real LLM would be another `Provider` class.

## K. Honest limitations — know these cold

* Renewal ages don't advance; no date of birth.
* Total counts make huge lists slow; no keyset paging yet.
* Policy holder name/email are encrypted, so unsearchable.
* Payment gateway, IdP and AI are mocks; Kafka is single-broker locally.
* Terraform validated but never planned/applied; GitHub Actions never executed; `demo.sh` not run (needs `jq`).
* No browser E2E; `ClaimNew`/`PolicyDetail` lack component tests.
* One index (`policy_agent`) regresses one query shape (documented).
