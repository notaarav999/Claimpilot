# Engineering trade-offs

Each entry: what was chosen, what it costs, and what would change the decision.

| # | Decision | Alternative | Cost accepted | Revisit when |
|---|---|---|---|---|
| 1 | **Modular monolith** (hexagonal modules, ArchUnit-enforced) | microservices | one deployable and one DB: scaling is whole-app; a bad module can take the process down | a module needs independent scaling/release cadence or a separate team owns it. The module boundaries and the outbox make extraction mechanical, but nothing was split on purpose |
| 2 | **PostgreSQL is the system of record; Kafka/Redis/AI are optional** | Kafka as source of truth / event sourcing | no replayable event log for audit beyond tables; reporting reads SQL | audit/regulatory need for full event history |
| 3 | **Transactional outbox + polling relay** | Debezium CDC; dual write | up to 0.5 s publish latency; polling load on the outbox partial index | sub-100 ms event latency or very high write rates |
| 4 | **Plain SQL (`JdbcClient`), no ORM** | JPA/Hibernate | more hand-written SQL and mapping; no lazy-loading convenience | large CRUD surface where mapping dominates. Here explicit SQL made `EXPLAIN`, `SKIP LOCKED`, range types and exclusion constraints straightforward |
| 5 | **Bitemporal `tstzrange` + exclusion constraint** | SCD2 with `valid_from/to` columns | PostgreSQL-specific; range types are unfamiliar | multi-database requirement |
| 6 | **Offset paging with `count(*) OVER ()`** (offset ≤ 10,000, size ≤ 200) | keyset paging; estimated totals | the total makes big filtered lists O(matches) — measured 45 ms/340 ms vs 0.1 ms without it ([SQL_OPTIMISATION](SQL_OPTIMISATION.md)); deep paging is refused | lists > ~100k rows. Plan: keyset + optional total |
| 7 | **List bodies stay arrays; paging in headers** | `{items,total,…}` envelope | clients must read headers (CORS must expose them) | greenfield API with no existing consumers (here it preserved backward compatibility with the original API and tests) |
| 8 | **App-level field encryption (AES-GCM)** | pgcrypto / TDE / KMS envelope | encrypted columns are not searchable/sortable; key in env/Secrets Manager; rotation = lazy re-encrypt | compliance demands HSM/KMS-wrapped keys → add envelope encryption; searchable need → blind index (HMAC) column |
| 9 | **Redis as optional accelerator with fallbacks** | Redis required | during an outage the limiter is per-instance and role changes can lag up to the TTL (≤60 s) | if strict global limits or instant revocation are required, fail closed instead of open |
| 10 | **Role cache keyed by hash, TTL + eviction** | no cache; roles in JWT | bounded staleness; role changes aren't instant if eviction is lost | high-privilege revocation: shorten TTL or skip the cache for MANAGER |
| 11 | **Mock payment gateway and mock IdP in compose** | real providers | no real money-movement behaviour (timeouts, 3-D Secure) is exercised | production integration |
| 12 | **Fraud scoring = transparent rules over union-find** | ML model | weights are hand-picked ("starting point, not trained"); misses patterns not expressed as shared identifiers | labelled data exists. Rules also keep every score explainable to a claimant/regulator |
| 13 | **AI service advisory-only, mock provider, separate process** | in-process Java rules; call an LLM directly | an extra moving part for a modest gain today (honestly, most indicators could be Java) | real document OCR/LLM needs; then the isolation is worth it |
| 14 | **Actuator on a separate, unpublished port** | same port + auth | a second port to manage; Kubernetes/ECS need the probe port configured | — (cheap and strictly safer) |
| 15 | **Terraform: public-subnet tasks, no NAT; no MSK** | private subnets + NAT; managed Kafka | tasks have public IPs (SG-restricted); events need a Kafka you provide | production hardening and budget approved |
| 16 | **Frontend dev proxy + demo sign-in** | OIDC code+PKCE in the browser | the demo login lets anyone become anyone (local only) | any real deployment — swap `signIn` only |
| 17 | **Frontend types generated from OpenAPI** | hand-written types | a generator step; quality depends on springdoc inference (some `object` maps) | — |
| 18 | **Recharts lazy-loaded** | no charts / inline SVG | +390 kB chunk only for analytics users | — |
| 19 | **WASM Rollup via npm override** | native Rollup binary | slightly slower builds; an override to maintain | the Windows policy that blocked the native binary is lifted (it was an Application Control policy on the dev machine, not a project problem) |
| 20 | **Single-instance renewal ages not advanced** | model DOB | renewals reprice by product version but a member's age band doesn't advance | add date-of-birth to the model — *listed as a limitation, not hidden* |

## Principles behind most of these

* **Make illegal states unrepresentable in the database** (exclusion constraint, partial indexes, unique keys) instead of
  trusting every code path.
* **Prefer degrading to failing** for accelerators, **failing closed** for security (no key ⇒ refuse to start; unknown
  provider ⇒ refuse).
* **Measure before and after** (EXPLAIN, coverage, load) and **keep the bad news** (the regression in Q3, the unused
  index) in the record.
* **Don't build what you can't defend:** no ML, no microservices, no extra datastore without a measured reason.
