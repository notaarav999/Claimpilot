# Java and OOP in this codebase

Java 21, Spring Boot 3.5. This page points at *real* places where each concept is used and why, so it can be defended
line by line.

## Language features actually used

| Feature | Where | Why |
|---|---|---|
| **Records** | DTOs, value objects (`ClaimView`, `Premium`, `Edge`, `RefundDue`, `PageRequest`) | immutable, `equals/hashCode` for free, compact validation in the canonical constructor (`ProductVersion` checks its own invariants and copies its lists with `List.copyOf`) |
| **Sealed/closed state** via enums with behaviour | `ClaimStatus.open()`, `.payable()`; `RefundStatus` | the transition rules live next to the states, not scattered in `if` chains |
| **Switch expressions** | `ClaimService.assess` (outcome → next state), triage route metric | exhaustive over an enum: adding an outcome is a compile error until handled |
| **Text blocks** | SQL in repositories | readable multi-line SQL; (one trap found: a trailing space inside a text block is stripped, which glued `returning` to the next token — fixed by explicit concatenation in `JdbcRefundRepository.lease`) |
| **Virtual threads** | `spring.threads.virtual.enabled`, renewal `asyncJobLauncher` | blocking JDBC/HTTP code scales without reactive rewrites; the cost is that pinned/native-blocking code and per-thread caches need care |
| **`java.time`** | `Clock` injected everywhere | tests control time (`EndorsementPlanTest`, retention, backoff) — no `Instant.now()` in business code |
| **Streams / Optional** | repositories, services | used for mapping, not for control flow with side effects |
| **Generics** | `Page<T>`, `Idempotent<T>`, `Probe<T>` (test helper that throws checked exceptions) | one paging and one replay mechanism for every resource |

## Design principles, with evidence

**Encapsulation.** Domain types guard their own invariants: `ApprovalChain.Limits` rejects `assessor > manager`;
`PageRequest` refuses sizes/offsets outside bounds; `FraudGraph.add` is `synchronized` and exposes only query methods.
Package-private adapters (`JdbcClaimRepository`, `RedisBuckets`, `AiServiceClient`) cannot be reached except through
their ports.

**Abstraction and polymorphism through ports.** `PaymentGateway`, `Mailer`, `FieldCipher`, `TtlCache`, `RoleLookup`,
`DistributedBuckets`, `RefundRepository` are interfaces in `application`; adapters implement them. Test doubles
(`FaultInjectingMailer`, `FakePaymentGateway`) and alternative implementations (`NoCache` vs `RedisTtlCache`) are chosen
by configuration, not by `if (test)` branches.

**Inheritance — sparingly, and mostly avoided.** The only deep hierarchy is the test base class `ItBase` (shared
containers/context). Production code prefers composition: `CachedRoleLookup` *has a* `StaffRepository` and a `TtlCache`
rather than extending a repository.

**SOLID in practice**
* *S* — `RefundService` owes/attempts refunds; `RefundRetryJob` only schedules; `JdbcRefundRepository` only persists.
* *O* — a new payment gateway or cache is a new class; the services do not change.
* *L* — any `TtlCache` is a miss-on-failure cache; `RedisTtlCache` honours that contract by swallowing and counting errors.
* *I* — `RoleInvalidator` (evict) is separate from `RoleLookup` (read) so `StaffService` cannot read roles through it.
* *D* — services depend on interfaces; Spring wires implementations. `ArchitectureTest` enforces the direction.

**Immutability and thread safety.** Domain objects are immutable; shared mutable state is rare and explicit:
`QuoteRateLimiter` synchronises per bucket; `FraudGraph` is guarded by one monitor; counters use Micrometer.

**Error handling.** `ApiException(status, code, message)` for expected failures (stable `code`); unexpected exceptions
become a generic 500 with a correlation id and no stack trace. Business-rule failures never use exceptions for normal
control flow in the domain (`ApprovalChain` returns a decision value).

## Concurrency model (a likely interview topic)

* **Optimistic locking** (`lock_version`) for policies/claims; conflicting writers get 409/412 and retry.
* **Pessimistic locks only where needed:** `SELECT … FOR UPDATE` on a claim during settlement, and `SKIP LOCKED` for
  work queues (outbox, refunds) so workers never contend.
* **Leases, not long transactions:** settlement marks a lease, calls the payment gateway *outside* the DB transaction,
  then records the result — a slow gateway never holds a row lock.
* **Idempotency** turns retries (client, load balancer, relay) into harmless repeats.
* **Exclusion constraint** makes overlapping policy versions impossible even when the application logic races.

## Spring specifics

Constructor injection only; `@ConfigurationProperties` records (`ClaimPilotProperties`) for typed config; no field
injection; `@Transactional` boundaries kept small and explicit (`TransactionTemplate` in services where the boundary is
part of the logic, e.g. `RefundService.owe` uses `MANDATORY` propagation so a refund can never be recorded outside the
transaction that created the obligation).
