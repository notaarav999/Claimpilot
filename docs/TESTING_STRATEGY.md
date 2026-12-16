# Testing strategy

## Pyramid and what each level is for

| Level | Tooling | Count (last full run) | What it protects |
|---|---|---|---|
| Backend unit (pure domain) | JUnit 5, AssertJ | 59 | rating, triage, approval chain, endorsement plan, band tables, union-find, fraud graph, cipher, JWT validators, limiter |
| Architecture | ArchUnit | 3 (inside the 59) | module layering: domain is pure Java; application never touches web/Kafka/JDBC/AWS |
| Backend integration | Spring Boot test + **Testcontainers**: PostgreSQL 16, Kafka 3.8, Redis 7.4, RustFS (S3), Mailpit | 66 | real SQL, real transactions, real broker, real object store, real cache — no mocks of infrastructure |
| Frontend | Vitest + Testing Library (jsdom) | 47 | API client contract, form derivation, role-based UI, idempotency-key behaviour, officer actions, AI labelling |
| AI service | pytest + FastAPI TestClient | 27 | auth, advisory envelope, rules, extraction, limits |
| End-to-end (live stack) | `tools/claimpilot_client.py demo|load` | 1 scenario | the composed system: IdP → API → Postgres/Redis/Kafka |

## Results (actual, from the final runs)

```
./mvnw verify      Tests run: 59 (unit)  Failures 0   +   Tests run: 66 (integration)  Failures 0   BUILD SUCCESS
JaCoCo (unit+IT)   instructions 92.0 %   branches 73.6 %   (215 classes)
SpotBugs (High)    0 findings (2 real ones found in new code and fixed)
frontend           10 files, 100 tests passed;  statements 90.3 %, branches 83.4 %
ai-service         27 passed, 99 % line coverage
live demo          python tools/claimpilot_client.py demo → "demo passed"
live load          12 policies, 600 reads, 8 workers: ≈737 req/s, p50 10 ms, p95 15.8 ms, p99 19.7 ms (laptop, Docker Desktop)
```
Baseline before any change: 43 unit + 29 integration tests, all passing; every one of those still passes.

## Techniques worth pointing out

* **Real infrastructure in tests.** The IT base class starts the containers once per JVM and randomises secrets per run.
  The fault tests are real: `RedisOutageIT` *pauses* the Redis container (a hung connection, like a partition);
  `KafkaReliabilityIT` publishes a malformed record to a real topic and watches it reach the real DLT.
* **Property-style equivalence.** `FraudGraphTest` and `UnionFindTest` compare the union-find with a brute-force
  labelling on thousands of random operations.
* **Concurrency tests.** `PolicyConcurrencyIT` races endorsements; `ClaimIT` races sign-offs and asserts one payout.
* **Contract tests for privacy.** `AdvisoryIT` records exactly what is sent to the AI service and asserts the allow-list
  of fields and that no secret/PII string appears; `SecurityIT` asserts headers, CORS refusal, size limits, port isolation.
* **Time is injected** (`Clock`), so expiry/backoff/renewal tests are deterministic.
* **Idempotency/replay** is tested at the API level (`ClaimIT`, `RenewalIT`), including the case where a replay of an
  *escalated* approval must remain `202`.

## Bugs the tests found in my own work (so you can see they bite)

* `PaginationIT` failed in the full run only: another class left scored claims in the shared DB, so a global "empty"
  assertion was wrong → scoped to the test's own policy.
* `AesGcmFieldCipherTest` failed after I added a record component (constructor call stale).
* SpotBugs: possible null dereference in `RenewalController.run` (a replayed run with no stored execution) → guarded.
* The Python tests exposed a fixture that was itself a risk signal (a round claim amount triggers `ROUND_AMOUNT`).
* Index tests via `EXPLAIN` revealed that my first sort indexes were never used (`NULLS LAST` mismatch).

## Gaps (known)

* No browser end-to-end test (the Chrome automation could not reach local addresses in this environment); UI behaviour is
  covered by component tests plus the live API run. `ClaimNew` (file upload) and `PolicyDetail` have no component tests.
* No mutation testing; branch coverage on the backend is 73.6 %.
* Load numbers come from one laptop with Docker Desktop and a fake payment gateway; they are a regression baseline, not
  a capacity claim.
* GitHub Actions has not been executed; `scripts/demo.sh` was not run (needs `jq`).

## Running everything

```bash
./mvnw verify                       # backend (needs Docker for Testcontainers)   → target/site/jacoco/index.html
./mvnw spotbugs:check               # static analysis
cd frontend && npm ci && npm run typecheck && npm run test:coverage
cd ai-service && python -m venv .venv && .venv/Scripts/python -m pip install -r requirements-dev.txt && .venv/Scripts/python -m pytest --cov=app
```
