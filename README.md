# ClaimPilot

An insurance policy and claims platform: rating that can be explained line by line, policies whose history you can
query as of any date, claims that pay out exactly once, and renewal batches that can be rerun safely.

> **Credit and provenance.** The core backend (rating, bitemporal policies, claims workflow, outbox, fraud graph,
> renewals) is inherited from an MIT-licensed open-source project; the copyright holder is named in [LICENSE](LICENSE),
> which is unchanged. This repository adds a hardening and extension pass (reliability, security, pagination and SQL
> indexes, Redis, observability, CI/Terraform, a React frontend, an advisory Python service, tests and documentation),
> produced in an AI-assisted session directed by the repository owner. Which files are inherited, modified or new is in
> [docs/PROVENANCE.md](docs/PROVENANCE.md); third-party notices are in [NOTICE](NOTICE).

Java 21, Spring Boot 3.5, PostgreSQL 16, Kafka, Redis, S3-compatible storage, Spring Batch, React + TypeScript, FastAPI.
All data is synthetic; every email address ends in `example.test`.

## Contents

1. [The problem](#1-the-problem)
2. [Feature overview](#2-feature-overview)
3. [Architecture](#3-architecture)
4. [Technology stack](#4-technology-stack)
5. [Repository layout](#5-repository-layout)
6. [Run it](#6-run-it)
7. [Using the application](#7-using-the-application)
8. [Roles and permissions](#8-roles-and-permissions)
9. [Domain model and business rules](#9-domain-model-and-business-rules)
10. [REST API reference](#10-rest-api-reference)
11. [Database](#11-database)
12. [Events: outbox and Kafka](#12-events-outbox-and-kafka)
13. [Redis](#13-redis)
14. [Documents and object storage](#14-documents-and-object-storage)
15. [The AI advisory service](#15-the-ai-advisory-service)
16. [Frontend](#16-frontend)
17. [Security](#17-security)
18. [Configuration reference](#18-configuration-reference)
19. [Observability](#19-observability)
20. [Docker and CI/CD](#20-docker-and-cicd)
21. [AWS and Terraform](#21-aws-and-terraform)
22. [Testing and verified results](#22-testing-and-verified-results)
23. [Quality audit summary](#23-quality-audit-summary)
24. [Engineering decisions](#24-engineering-decisions)
25. [Limitations](#25-limitations)
26. [Troubleshooting](#26-troubleshooting)
27. [Documentation index](#27-documentation-index)
28. [Licence](#28-licence)

---

## 1. The problem

Insurance software is easy to get subtly wrong: a retried payment charges twice, an endorsement silently rewrites
history, a claim is paid twice by two racing approvers, a premium cannot be explained a year later, a refund is lost
when a gateway call fails. ClaimPilot is built around making those failures structurally difficult, and proving it with
tests against real PostgreSQL, Kafka and Redis.

| Failure | How it is prevented | Proved by |
|---|---|---|
| Retried request charges twice | `Idempotency-Key` header; the stored response is replayed with `Idempotent-Replayed: true` | concurrent-bind and replay integration tests |
| History silently rewritten | bitemporal policy versions: valid time plus recorded time, append-only | `EndorsementPlanTest`, endorsement ITs |
| Two approvers pay one claim twice | payouts keyed by claim; settlement is a single guarded transition | double-settlement IT |
| Premium cannot be explained later | quote stores the product version and a step-by-step breakdown | rating tests |
| Refund lost after a gateway failure | durable `refund_due` rows retried by a job, with a manual queue | `RefundReliabilityIT` |
| Event lost between DB and Kafka | transactional outbox, relayed to Kafka | outbox relay and Kafka ITs |
| Duplicate or poisoned message | processed-event table, retries with backoff, dead-letter topics | `KafkaReliabilityIT` |
| A cache outage takes the API down | Redis is optional; every use degrades to the database, behind a circuit breaker | `RedisOutageIT` |
| AI decides a claim | the AI service is advisory only and cannot approve, reject or price | AI privacy and advisory tests |

## 2. Feature overview

- **Products and rating.** Managers publish versioned products (health and motor) as JSON: coverages, riders, a rating
  table and claim rules. A quote stores the product version it was rated against plus a step-by-step premium breakdown
  (`base`, `age`, `members`, `region`, riders, `tax`), so a quote can always be re-explained later.
- **Bind and pay.** Binding a quote charges a (fake) payment gateway and issues the policy in one request, guarded by an
  `Idempotency-Key`. Receipts and a policy schedule are rendered as PDFs.
- **Bitemporal policies.** Every endorsement appends a new version with a valid-time range and a recorded-at time.
  `GET /v1/policies/{id}?validAt=…&asOf=…` answers both "what cover applies on this date" and "what did we believe on
  that date". Endorsements charge or refund the pro-rata premium difference and use `If-Match` for optimistic
  concurrency (412 on a stale version).
- **Claims.** First notice of loss (FNOL) returns presigned S3 upload URLs for the documents the claim needs. When the
  last document is uploaded the claim is triaged by pure rules (waiting period, report delay, straight-through limit,
  coverage limit and deductible, prior claims, document count, fraud score). Claims that pass everything settle straight
  through; the rest go to an assessor, and amounts over an assessor's authority need a manager's sign-off as well.
- **Fraud signals.** Party details on a claim (phone, bank account, device, garage, hospital) are stored only as HMACs. A
  union-find graph links holders who share a personal identifier; a shared garage or hospital is only a weak, weighted
  signal. The score and its reasons feed triage and route a claim to a person; they never reject one.
- **Renewals.** A partitioned Spring Batch job per business date lapses unpaid policies past grace, renews autopay
  policies at the current product version's rate, marks the rest payment-due, and sends reminders. Running the same date
  twice returns the first run (`replayed: true`).
- **Events and email.** State changes go into a transactional outbox, are relayed to Kafka, and a consumer sends emails
  (issued, changed, claim paid, renewed, reminders) with a processed-event table to skip duplicates.
- **Refunds.** Failed refunds are stored durably, retried with backoff, and surfaced to managers when they need a human.
- **AI advisory.** An optional FastAPI service summarises a claim, lists risk indicators with evidence and extracts
  fields from uploaded documents. It sees only verified facts, never personal data, and never decides anything.
- **Operations.** Prometheus metrics, alert rules, a Grafana dashboard, structured JSON logs with correlation ids,
  readiness and liveness probes on a private management port.

## 3. Architecture

```
 React + TS UI ──/v1──► Spring Boot modular monolith ──► PostgreSQL 16   (system of record)
 Python client            product quote policy payment      ├─ outbox ─► Kafka ─► notification consumer ─► email
 (demo / load)            claim document fraud renewal staff├─► Redis  (cache + shared rate limit, optional)
                          domain ← application ← adapter    ├─► S3 / RustFS (claim documents)
                          (ArchUnit-enforced)               └─► AI service (FastAPI, advisory only, optional)
                          management port 8081 ─► Prometheus ─► Grafana
```

**Modular monolith.** One deployable, twelve modules (`product`, `quote`, `policy`, `payment`, `claim`, `document`,
`fraud`, `renewal`, `notification`, `outbox`, `idempotency`, `staff`) plus `shared`. Each module is split into `domain`
(pure rules, no Spring or JDBC), `application` (use cases and repository ports) and `adapter` (controllers, JDBC, Kafka).
ArchUnit tests fail the build if the domain imports Spring or JDBC, or if one module reaches into another's adapters.

**PostgreSQL is the only system of record.** Kafka, Redis and the AI service are optional accelerators: the API still
works, more slowly or with fewer features, if any of them is down. Details: [docs/SYSTEM_ARCHITECTURE.md](docs/SYSTEM_ARCHITECTURE.md).

**Request path.** Browser → `/v1/...` (JWT) → controller → application service → repository (plain SQL via `JdbcClient`)
→ PostgreSQL. A state change also writes an `outbox` row in the same transaction; the relay publishes it to Kafka; the
consumer sends the email. A correlation id travels through all of it and appears in logs and error bodies.

## 4. Technology stack

| Layer | Technology |
|---|---|
| Backend | Java 21, Spring Boot 3.5, Spring MVC, Spring Security (OAuth2 resource server), Spring JDBC (`JdbcClient`), Spring Batch, Spring Kafka, Spring Data Redis, springdoc OpenAPI, OpenPDF, AWS SDK v2 (S3) |
| Database | PostgreSQL 16, Flyway migrations V1 to V5, range types and exclusion-style bitemporal queries |
| Messaging | Apache Kafka (KRaft), transactional outbox, dead-letter topics |
| Cache | Redis (cache-aside plus an atomic Lua token bucket) |
| Storage | S3-compatible (RustFS locally, S3 on AWS), presigned URLs |
| AI service | Python 3.12, FastAPI, Pydantic v2, pypdf, a deterministic mock provider |
| Frontend | React 18, TypeScript, Vite 5, TanStack Query v5, React Router 7, Recharts (lazy loaded), Vitest, Testing Library |
| Quality | JUnit 5, Testcontainers, ArchUnit, JaCoCo, SpotBugs, pytest, Trivy, actionlint |
| Delivery | Docker (multi-stage, non-root), Docker Compose, GitHub Actions, Terraform (AWS) |
| Observability | Micrometer, Prometheus, Grafana, JSON logs |

## 5. Repository layout

```
claimpilot/
├── src/main/java/com/claimpilot/      Spring Boot application (modules: see §3)
│   ├── <module>/{domain,application,adapter}
│   └── shared/                         cache, kafka, security, web, jdbc, config, maintenance
├── src/main/resources/
│   ├── application.yml                 all settings, each overridable by environment variable
│   ├── db/migration/                   V1 core, V2 Spring Batch, V3 durable refunds, V4 outbox correlation, V5 search indexes
│   └── redis/token-bucket.lua          atomic rate-limit script
├── src/test/java/                      unit, architecture and Testcontainers integration tests
├── ai-service/                         FastAPI advisory service (app/, tests/, Dockerfile)
├── frontend/                           React + TypeScript single-page app (src/, tests in src/test/)
├── infra/terraform/                    AWS: VPC, ALB, ECS Fargate, RDS, S3, ECR, Secrets Manager (validated only)
├── ops/                                Prometheus config and alerts, Grafana provisioning and dashboard
├── scripts/                            up.ps1 (Windows), up.sh, demo.sh, bench.sh, lib.sh
├── tools/claimpilot_client.py          cross-platform demo and load client (Python standard library only)
├── docs/                               16 documents (see §27)
├── .github/                            CI workflow and Dependabot
├── compose.yaml  Dockerfile            local stack and API image
├── pom.xml  mvnw  mvnw.cmd             Maven build and wrapper
├── LICENSE  NOTICE                     MIT licence and third-party notices
└── README.md
```

## 6. Run it

### Prerequisites

| Need | For |
|---|---|
| Docker Desktop (or Docker Engine + Compose v2) | the whole stack, and Testcontainers for the backend tests |
| Node.js 20+ and npm | the frontend dev server and its tests |
| Python 3.10+ | `tools/claimpilot_client.py`, and the AI service tests |
| JDK 21 | only to run backend tests outside Docker; the Maven Wrapper downloads Maven itself |

### Windows (PowerShell + Docker Desktop): no Maven, bash, jq or curl needed

```powershell
.\scripts\up.ps1                        # generates secrets (outside the repo), builds, starts, waits until healthy
python tools\claimpilot_client.py demo  # end-to-end walk-through with assertions
python tools\claimpilot_client.py load --policies 20 --queries 300

$env:COMPOSE_PROFILES = 'ai,observability'   # optional: advisory AI service, Prometheus + Grafana
.\scripts\up.ps1 --build

cd frontend; npm install; npm run dev        # UI on http://localhost:5173
```

> `frontend/package.json` maps `rollup` to `@rollup/wasm-node`. That is a workaround for Windows machines whose
> application-control policy blocks the native rollup binary; it is slightly slower. On other machines you can delete
> the `overrides` block and reinstall to get the native build.

`up.ps1` passes extra arguments to `docker compose up`, so `--build` rebuilds the images.

### Linux and macOS

```bash
./scripts/up.sh        # needs openssl; generates secrets, starts the stack
./scripts/demo.sh      # needs curl and jq
```

### Stopping

```powershell
docker compose --env-file "$HOME\.config\claimpilot\compose.env" stop   # stop, keep everything
docker compose --env-file "$HOME\.config\claimpilot\compose.env" down   # remove containers, keep data volumes
```

`down -v` also **deletes the database and object-storage volumes**. Only do that on purpose.

### Where things are

| Service | URL (127.0.0.1 only) |
|---|---|
| API | http://127.0.0.1:8940 (Swagger UI at `/swagger-ui.html`, OpenAPI at `/v3/api-docs`) |
| Mock identity provider | http://127.0.0.1:8941 |
| Mailpit (emails sent by the app) | http://127.0.0.1:8942 |
| Object storage | http://127.0.0.1:8943 |
| Frontend (dev server) | http://localhost:5173 |
| Prometheus (`observability` profile) | http://127.0.0.1:9090 |
| Grafana (`observability` profile) | http://127.0.0.1:3001 (admin password in the env file) |

Postgres, Redis, Kafka, the AI service and the management port (8081) are **not** published to the host.

### Secrets

`up.ps1` / `up.sh` generate every secret (database, Redis, S3, HMAC and data-encryption keys, AI key, Grafana password)
the first time and keep them in `%USERPROFILE%\.config\claimpilot\compose.env` (Windows) or `~/.config/claimpilot/compose.env`,
**outside the repository**. Re-runs reuse them; a secret added by a newer version is appended and existing values are
never changed. `compose.yaml` has no defaults for secrets and refuses to start without them. Losing
`CLAIMPILOT_DATA_KEY` makes encrypted holder names and emails unreadable.

### Without the Compose stack

```powershell
.\mvnw.cmd verify          # backend tests; needs Docker for Testcontainers
```

### Demo identities

Local sign-in uses a mock identity provider that issues a token for any name you type. It exists for development only.

| Identity | Role |
|---|---|
| `manager@demo.example.test` | MANAGER (bootstrapped). Assigns other roles under Administration, Staff |
| `customer@demo.example.test` | customer (any other name is a customer until given a role) |

To try the claims-officer experience, sign in as the manager, open Administration, and assign a role (for example
`ASSESSOR`) to another identity such as `officer@demo.example.test`; then sign in as that identity.

## 7. Using the application

1. **Sign in** at http://localhost:5173 with a demo identity.
2. **Get a quote** (Quotes, New quote): choose a product, enter the holder, sum insured, rating inputs and riders. The
   server prices it and shows the premium step by step.
3. **Buy it**: on the quote page pay with the demo token (`tok_visa_demo` succeeds; a token starting `tok_decline` is declined and `tok_outage` simulates a gateway outage).
   A policy is issued and an email appears in Mailpit.
4. **Endorse a policy** (Policies, open one): change the sum insured from a date; the pro-rata difference is charged or
   refunded, and the version history shows both valid and recorded time.
5. **Report a claim** (Report a claim): a six-step wizard (policy, incident, amount, documents, review, submit) with
   validation, drag-and-drop uploads and a clear message if the policy does not cover that date.
6. **Follow it**: Claim detail shows the progress stepper, financial breakdown, documents, timeline and approvals.
7. **As an officer**: the Claims queue lists work by status and fraud signal; open a claim to triage, assess, approve
   or settle (rejection and payout ask for confirmation). The AI advisory card is separate, dashed and labelled.
8. **As an administrator**: the dashboard shows operations-wide counts, Analytics shows fraud and status charts, and
   Administration manages products, staff roles and renewal runs.

**Keyboard**: `Ctrl+K` (or `Cmd+K`) opens the command palette: jump to any page your role can see, or type a claim or
policy number to search.

## 8. Roles and permissions

| Role | Sees | Can do |
|---|---|---|
| `CUSTOMER` (default) | only their own policies, quotes, claims (others return 404) | quote, buy, endorse, report claims, upload documents, view own history |
| `AGENT` | policies across customers | assist with policies and quotes |
| `ASSESSOR` | claims queue, fraud signal, analytics, AI advisory | triage, assess, approve within authority, settle |
| `MANAGER` | everything, including Administration | publish products, manage staff, run renewals, approve large claims, retry refunds |

Roles are stored in the database (`staff` table), cached in Redis for 60 s and evicted immediately when changed. The
frontend hides what a role cannot use, but the backend enforces every rule independently; the UI is never the control.

## 9. Domain model and business rules

### Claim lifecycle

```
FNOL ──► TRIAGE ──┬─► STP_APPROVED ───────────────► SETTLED
                  └─► ASSESSMENT ──┬─► APPROVED ──► SETTLED
                                   ├─► INVESTIGATION ─► (assess again)
                                   └─► REJECTED
```

- **FNOL**: claim reported; presigned upload URLs issued for each required document.
- **TRIAGE**: runs when the last document is marked uploaded (or on demand by an officer).
- **STP_APPROVED**: passed every rule; straight-through, no human needed.
- **ASSESSMENT / INVESTIGATION**: a person decides. A high fraud signal routes here and never rejects by itself.
- **APPROVED**: needs more senior sign-off above an assessor's authority limit.
- **SETTLED**: paid exactly once; a repeat is a safe no-op.
- **REJECTED**: a human decision with a note, logged against the person.

### Triage rules (pure functions, unit tested)

Waiting period after policy start; delay between loss and report; straight-through amount limit; per-coverage limit and
deductible; prior claims on the policy; number of documents versus required; fraud score threshold.

### Policy statuses

`ACTIVE`, `GRACE` (payment due), `LAPSED`, `CANCELLED`, `EXPIRED`. Renewal moves ACTIVE to renewed (autopay) or GRACE,
and GRACE to LAPSED after the grace period.

### Money

All amounts are integers in minor units (paise) end to end; the UI formats rupees. Tax is a rating step, so a quote's
total always equals the sum of its shown parts.

### Idempotency

Mutating endpoints that spend money take an `Idempotency-Key`. The first result is stored with a hash of the request;
a replay returns it; the same key with a different body is rejected. Bind, endorsement and claim reporting use it, and
the frontend keeps one key per form fill so a double-click replays instead of repeating.

## 10. REST API reference

Base path `/v1`. Auth: `Authorization: Bearer <JWT>`. Errors are `application/problem+json` with `code`, `detail` and a
`correlationId`, never a stack trace. Lists accept `page`, `size`, `sort`, `dir` and per-resource filters, and return
`X-Total-Count` and a `Link` header. Interactive documentation: `/swagger-ui.html`; machine-readable: `/v3/api-docs`.

| Method and path | Purpose |
|---|---|
| `GET /me` | the caller's subject and role |
| `GET /products`, `GET /products/{id}`, `GET /products/{id}/versions/{v}` | catalogue |
| `POST /products` | publish a product version (manager) |
| `GET /quotes`, `POST /quotes`, `GET /quotes/{id}` | list, price, read a quote (rate limited per subject) |
| `POST /quotes/{id}/bind` | pay and issue a policy (idempotent) |
| `GET /policies`, `GET /policies/{id}` | list; read (supports `validAt` and `asOf`) |
| `GET /policies/{id}/history` | every version, valid and recorded time |
| `POST /policies/{id}/endorsements` | change cover (idempotent, `If-Match`) |
| `GET /policies/{id}/payments`, `POST /policies/{id}/payments` | payment history; pay a renewal due |
| `GET /policies/{id}/schedule`, `GET /payments/{id}/receipt` | PDF schedule and receipt |
| `GET /policies/{id}/renewals` | renewal history |
| `POST /renewals/run`, `GET /renewals/runs/{id}` | start and poll a renewal batch (manager) |
| `GET /claims`, `POST /claims`, `GET /claims/{id}` | list (filters: status, number, coverage, fraud, dates); report; read |
| `POST /claims/{id}/documents/{docId}/upload-url` | fresh presigned upload URL |
| `POST /claims/{id}/documents/{docId}/uploaded` | confirm an upload (may trigger triage) |
| `POST /claims/{id}/triage` `/assess` `/approve` `/settle` | officer actions |
| `GET /claims/{id}/advisory` | AI advisory output (staff; disabled if the service is off) |
| `GET /refunds`, `GET /refunds/{id}`, `POST /refunds/{id}/retry` | refund queue (manager) |
| `GET /staff`, `PUT /staff/{subject}`, `DELETE /staff/{subject}` | role management (manager) |

Notable status codes: `201` created; `200` with `Idempotent-Replayed: true` on replay; `400` bad input or missing field;
`401` no or invalid token; `403` role not allowed; `404` not found *or not yours*; `412` stale `If-Match`; `413` body too
large; `422` a rule refused it (for example a document type); `429` rate limited with `Retry-After`.

## 11. Database

PostgreSQL 16, schema managed by Flyway (`V1` to `V5`, all applied and checked live):

| Migration | Content |
|---|---|
| `V1__core` | products, quotes, policies and versions (range types), payments, claims, documents, parties, outbox, processed events, idempotency, staff |
| `V2__spring_batch` | Spring Batch job repository (copied from `spring-batch-core`, Apache-2.0) |
| `V3__durable_refunds` | `refund_due` with attempts, status and next-attempt time |
| `V4__outbox_correlation` | correlation id on outbox rows |
| `V5__search_indexes` | indexes chosen from measured `EXPLAIN` output (see `docs/sql-explain/`) |

Integrity: 15 foreign keys in the application tables, uniqueness on business keys (policy and claim numbers, gateway keys, idempotency keys), check
constraints on amounts. A live consistency audit found no orphans, no settlement without a settled claim, no overlapping
versions and no stuck outbox rows. Holder name and email are stored encrypted (AES-256-GCM, key id in the ciphertext, so
keys can rotate). Party identifiers are stored only as HMACs. Detail: [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md),
[docs/SQL_OPTIMISATION.md](docs/SQL_OPTIMISATION.md).

All SQL is plain, with user values only as bind parameters; the only concatenated parts are constant column lists, a
whitelisted sort column and integers (reviewed across 136 call sites).

## 12. Events: outbox and Kafka

- **Outbox.** A state change inserts a row into `outbox` in the *same transaction* as the business change, so an event
  exists if and only if the change committed. A relay publishes pending rows to Kafka and marks them published.
- **Topics.** `claimpilot.claim-events` and `claimpilot.policy-events`, each with a `.DLT` dead-letter topic.
- **Consumer.** The notification consumer sends the email and records the event id in a processed-events table, so a
  redelivered event is skipped. Failures retry with backoff, then go to the DLT; a monitor counts and logs dead letters
  and an alert fires on any.
- **Correlation.** The request's correlation id is stored on the outbox row, sent as a Kafka header and restored in the
  consumer's logs.
- **Failure behaviour (tested live).** With Kafka stopped, claims are still accepted and the events wait in the outbox;
  when Kafka returns they drain within seconds with nothing lost. Detail: [docs/KAFKA_ARCHITECTURE.md](docs/KAFKA_ARCHITECTURE.md).

## 13. Redis

Redis is an accelerator, never a dependency:

- **Role cache** (60 s, miss-cache 30 s) with immediate eviction when a role changes, and **product cache**.
- **Rate limiting** for quote creation: an atomic Lua token bucket, with time taken from Redis itself so skewed clocks
  agree, shared across instances. Falls back to an in-process limiter if Redis is unavailable.
- **Circuit breaker** (`CircuitGate`): after a Redis failure the API skips Redis for 5 s instead of waiting out its
  timeout on every request, then probes. Measured live: with Redis stopped, requests dropped from about 600 ms to about
  7 ms, and the limiter still limited (20 of 30 burst requests got 429). Recovery after restart was automatic.

Detail: [docs/REDIS_IMPLEMENTATION.md](docs/REDIS_IMPLEMENTATION.md).

## 14. Documents and object storage

Claim documents go straight from the browser to S3-compatible storage through short-lived presigned URLs (5 minutes by
default), so the API never proxies file bytes. Rules enforced by the API: allowed content types only (PDF and common
images), size 1 byte to 10 MiB, at most a fixed number of documents per claim, file names reduced to `[A-Za-z0-9._-]`
with `/` impossible, and server-built object keys (`claims/<claim id>/<n>-<name>`). Probes confirmed executables, HTML,
oversized, zero-size, too many files and traversal-style names are all refused or neutralised.

## 15. The AI advisory service

An optional FastAPI service (`COMPOSE_PROFILES=ai`), reachable only inside the Compose network, authenticated with a
shared API key.

| Endpoint | Purpose |
|---|---|
| `GET /health` | liveness (no key) |
| `POST /v1/claims/summary` | plain-language summary and key points of verified claim facts |
| `POST /v1/claims/risk-indicators` | indicators such as round amount or missing documents, each with the evidence it rests on |
| `POST /v1/documents/extract` | invoice number, date, total and provider from a PDF text layer, each with the source snippet |

Guarantees, each tested live: every response is marked `advisory: true`; no response contains a decision, approval,
rejection or payout field; request models forbid unknown fields, so a name or email is rejected (422) rather than
processed; oversized files get 413, executables 415, corrupt PDFs a clean 422; scanned images report `ocr-unavailable`
instead of inventing text. The provider is a deterministic mock, so no paid API key is involved. In the UI, advisory
output is drawn in a dashed violet frame labelled "AI-generated · advisory only", visually distinct from verified data.
Detail: [docs/AI_SERVICE.md](docs/AI_SERVICE.md).

## 16. Frontend

React 18 + TypeScript on Vite. Types are generated from the backend's OpenAPI document, so a contract change breaks the
build instead of production. Authentication is a bearer token kept in `sessionStorage`; TanStack Query handles fetching,
caching and retry.

### Routes

| Path | Page | Roles |
|---|---|---|
| `/` | Dashboard (customer, officer or administrator layout) | all |
| `/policies`, `/policies/:id` | policy cards or table, detail with coverage, history, payments, endorsement form | all |
| `/quotes`, `/quotes/new`, `/quotes/:id` | list, quote form, premium breakdown and purchase | all |
| `/claims`, `/claims/new`, `/claims/:id` | searchable list, 6-step wizard, detail | all |
| `/documents`, `/notifications`, `/settings` | documents across claims, claim activity, profile | all |
| `/officer` | claims queue | staff |
| `/analytics` | status, policy and fraud charts | staff |
| `/admin` | products, staff, renewals, refunds | manager |

### Design system

A dark enterprise theme built from CSS custom properties in `src/styles.css`: layered charcoal surfaces; electric
orange and magenta accents; green, blue and amber for status; a violet dashed frame reserved for AI content. Notable
parts: `Logo`, collapsible sidebar with active indicator, breadcrumbs, role pill, `Ctrl+K` command palette, animated
metric counters, donut and smooth-curve charts with shared tooltips, policy cards with a remembered card/table toggle,
skeleton loaders, toasts, confirmation modals, expandable panels, page transitions and a slow background wash. Motion is
disabled under `prefers-reduced-motion`. It is responsive down to 390 px with a slide-in drawer on small screens.

### Honest data

Every number comes from the API. Where the backend has no endpoint, the page says so in a "Not available from the API"
panel instead of showing placeholder data: customer count, per-officer assignment and workload, settlement-date
filtering, time-to-decision statistics, document download, and an in-app notification inbox. The quote form prices on the
server, so the premium breakdown appears after a quote is created, not live while typing (the client must not invent
premiums).

### Frontend commands

```powershell
cd frontend
npm install
npm run dev              # dev server with proxies to the API and identity provider
npm test                 # Vitest
npm run test:coverage
npm run typecheck
npm run build
npm run api:types        # regenerate src/api/schema.d.ts from a running API
```

## 17. Security

| Area | Control |
|---|---|
| Authentication | OAuth2 resource server; JWT signature via JWKS, issuer always validated, audience validated when configured; tampered, `alg=none`, garbage and missing tokens all return 401 |
| Authorisation | role checks in the backend on every endpoint; customers get 404 (not 403) for other people's data so existence is not leaked |
| Data at rest | AES-256-GCM on holder name and email with key rotation; party identifiers only as HMACs |
| Secrets | generated per machine outside the repo; compose refuses to start without them; no secret has a default; none is in source, images or logs |
| Transport and headers | `X-Content-Type-Options`, frame denial, referrer policy, HSTS on HTTPS; CORS denies every origin unless configured |
| Input | request-size limit (413 above 256 KiB), strict JSON handling, whitelisted sort columns, bounded paging (offsets above 10,000 refused) |
| Abuse | per-subject quote rate limiting, shared through Redis |
| Operations | actuator on a private port that is never published; containers run as non-root; images pinned to exact versions |
| Errors | problem+json with a correlation id; no stack traces or SQL |
| Supply chain | Dependabot, Trivy in CI, pinned third-party action by commit, `npm audit` gate, documented suppressions |

Verified: a 54-check live probe (53 pass; the one remaining "failure" is an over-strict check, see §25), a 238-request
hostile fuzz run with zero 5xx responses, Trivy over the whole repository with no secrets and no unsuppressed
dependency vulnerabilities, and a review of every SQL call site. Detail: [docs/SECURITY.md](docs/SECURITY.md) and
[docs/QA_AUDIT.md](docs/QA_AUDIT.md).

## 18. Configuration reference

Everything is in `src/main/resources/application.yml` and overridable by environment variable.

| Variable | Default | Meaning |
|---|---|---|
| `CLAIMPILOT_DB_PASSWORD` | none (required) | PostgreSQL password |
| `CLAIMPILOT_DATA_KEY`, `CLAIMPILOT_DATA_KEY_ID` | none, `k1` | base64 AES key for field encryption, and its id |
| `CLAIMPILOT_PARTY_HMAC_KEY` | none (required) | HMAC key for party identifiers |
| `CLAIMPILOT_BOOTSTRAP_MANAGERS` | demo manager in compose | comma-separated subjects made MANAGER on startup |
| `CLAIMPILOT_AUDIENCE` | empty | required JWT audience when set |
| `CLAIMPILOT_CORS_ORIGINS` | empty (deny all) | allowed browser origins |
| `CLAIMPILOT_S3_ENDPOINT`, `_PUBLIC_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY`, `_SECRET_KEY` | local RustFS | object storage |
| `CLAIMPILOT_PRESIGN_TTL` | `PT5M` | upload URL lifetime |
| `CLAIMPILOT_MAX_DOC_BYTES` | `10485760` | per-document size limit |
| `CLAIMPILOT_QUOTES_PER_MINUTE`, `CLAIMPILOT_QUOTES_BURST` | `30`, `10` | quote rate limit |
| `CLAIMPILOT_QUOTE_VALIDITY` | `P15D` | how long a quote can be bought |
| `CLAIMPILOT_RENEWAL_GRID`, `_CHUNK`, `CLAIMPILOT_GRACE_DAYS`, `CLAIMPILOT_REMINDER_DAYS` | `4`, `50`, `15`, `30` | renewal batch and policy timing |
| `CLAIMPILOT_FRAUD_REBUILD` | `PT10M` | fraud graph rebuild interval |
| `CLAIMPILOT_JOBS_ENABLED` | `true` | scheduled jobs on or off |
| `CLAIMPILOT_AI_URL`, `CLAIMPILOT_AI_KEY` | empty | AI service address and key; empty disables advisory |
| `CLAIMPILOT_REDIS_ENABLED` | `true` | use Redis |
| `CLAIMPILOT_REDIS_CIRCUIT_OPEN` | `PT5S` | how long Redis is skipped after a failure |
| `CLAIMPILOT_ROLE_TTL`, `_ROLE_MISS_TTL`, `_PRODUCT_TTL`, `_PRODUCT_LATEST_TTL` | `PT60S`, `PT30S`, `PT1H`, `PT30S` | cache lifetimes |
| `CLAIMPILOT_PORT`, `CLAIMPILOT_MANAGEMENT_PORT` | `8080`, `8081` | API and private management ports |
| `VITE_DEMO_PAYMENT_TOKEN` (frontend, build time) | `tok_visa_demo` | demo gateway token used by the UI |

## 19. Observability

- **Health**: `/actuator/health/liveness` and `/readiness` on the management port; the container health check uses them.
- **Metrics**: Micrometer, scraped by Prometheus. Examples: `claimpilot_outbox_pending`, `claimpilot_cache_total{cache,result}`
  (hit, miss, error, skipped), `claimpilot_ratelimit_fallback`, Kafka dead-letter counts, HTTP timings.
- **Alerts** (`ops/prometheus/alerts.yml`): dead letters present, outbox backlog, Redis errors, high error rate.
- **Dashboard**: `ops/grafana/dashboards/claimpilot-overview.json`, provisioned automatically.
- **Logs**: structured JSON with a correlation id; log lines name fields but never print secrets or personal data.

Start with `COMPOSE_PROFILES=observability`.

## 20. Docker and CI/CD

**Images.** The API image is multi-stage (Maven build, JRE-only runtime), runs as UID 10001, uses Spring Boot layered
jars, ships a health check, and puts actuator on a separate unpublished port. The AI image is a slim Python image, also
non-root. Every third-party image in `compose.yaml` is pinned to an exact version, and services wait on health checks.

**Compose.** Services: `db`, `redis`, `kafka`, `s3`, `mailpit`, `oauth`, `app`; optional `ai` (profile `ai`) and
`prometheus`, `grafana` (profile `observability`). Named volumes for the database, Kafka and object storage survive
restarts. Only the API, token issuer, Mailpit and storage are published, all on 127.0.0.1.

**GitHub Actions** (`.github/workflows/ci.yml`, linted with actionlint, not executed locally):

| Job | Does |
|---|---|
| backend | `./mvnw verify` with Testcontainers and JaCoCo, SpotBugs, coverage summary |
| frontend | typecheck against generated API types, Vitest with coverage, production build, `npm audit` for production dependencies |
| ai-service | pytest with coverage |
| terraform | `fmt`, `init -backend=false`, `validate`; nothing is planned or applied |
| dependency-scan | Trivy over Maven, npm and pip lockfiles and Terraform |
| image | builds both images, scans them, runs a Compose smoke test |
| publish | pushes images to GHCR |

Dependabot is configured for Maven, npm, pip, Docker and Actions. Detail: [docs/DOCKER_AND_CICD.md](docs/DOCKER_AND_CICD.md).

## 21. AWS and Terraform

`infra/terraform` describes a VPC, an application load balancer, ECS Fargate services, RDS PostgreSQL, S3, ECR and
Secrets Manager. It is **validated only** (`terraform fmt` and `validate` pass); it has never been planned, applied or
priced, and it creates no cloud resources by itself. HTTPS and an HTTP-to-HTTPS redirect switch on when
`certificate_arn` is set; without it the listener is plain HTTP, acceptable only for a throwaway demo. Known gaps (no
Kafka, no NAT, S3 uses AWS-managed keys) are listed in [docs/AWS_DEPLOYMENT.md](docs/AWS_DEPLOYMENT.md). Trivy's six
Terraform findings are the demo defaults and are explained in [docs/QA_AUDIT.md](docs/QA_AUDIT.md).

## 22. Testing and verified results

All figures below come from actual runs, not estimates.

| Suite | Result |
|---|---|
| Backend `./mvnw verify` | 63 unit and architecture tests plus 66 integration tests, 0 failures, BUILD SUCCESS |
| Backend coverage (JaCoCo) | 92.0 % instructions, 73.7 % branches |
| SpotBugs | 0 bug instances |
| Frontend (Vitest) | 100 tests in 10 files pass; 90.3 % statements, 83.4 % branches; strict `tsc` and the production build clean |
| AI service (pytest) | 27 tests pass, 99 % coverage |
| Live API probe | 53 of 54 checks pass (the 54th is a documented, harmless over-strict check) |
| Live AI endpoint checks | 27 of 27 pass |
| Hostile-input fuzz | 238 requests, 0 server errors |
| Browser sweep (headless Edge, live stack) | 32 page and viewport combinations across customer, officer and administrator at 1440, 1280, 820 and 390 px: 0 console errors, 0 failed API calls, 0 horizontal overflow |
| Failure and recovery (live) | Redis stopped: API stayed up at about 7 ms per request; Kafka stopped: claims accepted, outbox drained after recovery |
| Database consistency (live) | 11 integrity queries all 0; 5 migrations applied |
| End-to-end demo | `claimpilot_client.py demo` passes against the running stack |
| Load (one laptop, Docker Desktop, fake gateway) | 400 reads, 8 workers: 841 req/s, mean 9.2 ms, p95 15.6 ms. Indicative only, not a capacity claim |

Integration tests use Testcontainers (PostgreSQL, Kafka, Redis, S3, Mailpit) and cover concurrent binds and
endorsements, idempotent replays, double settlement, renewal reruns, outbox relay, duplicate and poisoned Kafka
deliveries, a paused Redis, encryption and key rotation, access rules, paging and the AI privacy contract. The frontend
tests drive the real app against a mocked API for every role. Detail: [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md).

Run them yourself:

```powershell
.\mvnw.cmd verify                                   # backend (Docker required)
.\mvnw.cmd spotbugs:check                           # static analysis
cd ai-service; python -m venv .venv; .\.venv\Scripts\pip install -r requirements-dev.txt; .\.venv\Scripts\pytest -q
cd frontend; npm test
```

**Not run or not verifiable here:** GitHub Actions itself, a real `terraform plan` or `apply`, `scripts/demo.sh` (needs
`jq`; the Python client is the verified equivalent), and the Chrome extension (it could not reach localhost, so browser
checks used headless Edge).

## 23. Quality audit summary

Full results: [docs/QA_AUDIT.md](docs/QA_AUDIT.md). Provenance: [docs/PROVENANCE.md](docs/PROVENANCE.md).

- **Provenance.** Against the original archive: 123 files unchanged, 47 modified, about 170 new, none removed. About
  5,700 inherited lines are untouched and about 4,250 more survive inside modified files; about 9,600 lines of new code and
  1,800 of new documentation were added.
- **Licences.** Frontend runtime packages are MIT, ISC or BSD; Python packages MIT, BSD, Apache or PSF; Java libraries
  mostly Apache-2.0 with logback, Jakarta and OpenPDF dual-licensed (used unmodified as libraries). No GPL or AGPL is
  linked in. See [NOTICE](NOTICE).
- **Security scans.** No secrets, no telemetry, no hardcoded credentials, no injectable SQL, no unsuppressed dependency
  vulnerabilities.
- **Bugs found and fixed during the work** include: an empty claim wizard coverage list (policies list had no cover
  block), UTC-versus-local date defaults, an empty FNOL body returning 404 instead of 400, a dead Redis slowing every
  request by about 600 ms, vulnerable react-router 6.x, charts drawing nothing in a real browser, and a `.gitignore` that
  would have committed `node_modules`.

## 24. Engineering decisions

Modular monolith over microservices; PostgreSQL as the only system of record with Kafka, Redis and AI optional; plain
SQL over an ORM; outbox over dual writes; degrade-open for caches, fail-closed for security; measure and keep the bad
news (one index slows one query shape, documented). See [docs/ENGINEERING_TRADEOFFS.md](docs/ENGINEERING_TRADEOFFS.md)
and [docs/INTERVIEW_PREPARATION.md](docs/INTERVIEW_PREPARATION.md) (86 questions and answers).

## 25. Limitations

Known and not fixed:

- Renewal re-rates with the inputs captured at bind or last endorsement; ages are not advanced a year (no date of birth).
- Offset paging with a total count is O(matches): 45 ms for a 62k-row queue and 340 ms for the full 500k-row table in the
  SQL measurements; offsets deeper than 10,000 are refused. Keyset paging is the next step.
- Holder name and email are encrypted, so they cannot be searched. Products and staff lists are not paginated.
- The `policy_agent` index makes one query shape (an agent with about 1,000 policies) slower, 18 to 40 ms; documented.
- The payment gateway, identity provider and AI provider are mocks. Sign-in is a demo flow; a deployment needs OIDC with
  authorisation code and PKCE. The UI sends one documented demo payment token (`frontend/src/api/demo.ts`).
- Images attached to a claim are not OCR'd; the advisory service reports that instead of guessing.
- The fraud graph is per instance and rebuilt on a timer, so a brand-new shared party can be missed until the next rebuild.
- Replaying an FNOL returns the original upload URLs, which may have expired; request fresh ones per document.
- Emails are at-least-once; event payloads carry ids, so mail goes to the holder's current address.
- The Terraform stack is validated but never planned or applied; it has no Kafka and no NAT.
- The quote form cannot preview a premium while typing: the API has no pricing-preview endpoint.
- Uploaded file names keep `..` inside the object key (slashes are replaced; S3 keys are flat and server-built), so it is
  not exploitable, and it is left as a documented low-severity note.
- Admin refund listing uses a catch-all filter pattern that the project's own query builder avoids; correct and safe at
  current table sizes.
- `npm audit` (including dev tools) still lists test-runner and dev-server packages; they are not in the shipped bundle.
- `spring-webmvc` 6.2.x has two open CVEs (CVE-2026-47884, CVE-2026-47890) with fixes only in 7.0. They need XSLT views or
  view fragments over SSE, neither of which this app uses, so they are in `.trivyignore` until a move to Spring Boot 4.
- Git history could not be audited: the project folder is not a Git repository.

## 26. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `up.ps1` fails with `unknown shorthand flag: 'B'` | pass `--build`, not `-Build`; the script forwards arguments to `docker compose up` |
| Compose says a variable is required | the env file is missing; run `up.ps1` / `up.sh` (they generate it) rather than `docker compose up` directly |
| Port already in use | something else holds 8940 to 8943 or 5173; stop it or change the published port in `compose.yaml` |
| Frontend: "module does not provide export" after pulling changes | a stale dev server; stop it and run `npm run dev` again |
| Frontend install blocked on Windows | application control blocking native rollup; the wasm override in `package.json` is already the workaround |
| Claim submission says "Not covered… no cover on <date>" | correct behaviour: the loss date is outside the policy term; pick a date inside it |
| Quote creation returns 429 | per-subject rate limit; wait for `Retry-After`, or raise `CLAIMPILOT_QUOTES_PER_MINUTE` |
| Emails do not arrive | they go to Mailpit at http://127.0.0.1:8942, not to a real mailbox |
| Encrypted fields unreadable after a rebuild | the data key changed; keep `compose.env`, never regenerate it over an existing database |
| Backend tests fail to start | Docker is not running; Testcontainers needs it |
| Load client seems slow in setup | quote creation is rate limited and the client sleeps on `Retry-After`; this is intended |

## 27. Documentation index

| Document | Topic |
|---|---|
| [docs/SYSTEM_ARCHITECTURE.md](docs/SYSTEM_ARCHITECTURE.md) | modules, request flow, deployment shapes |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | tables, bitemporal model, constraints |
| [docs/SQL_OPTIMISATION.md](docs/SQL_OPTIMISATION.md) | measured indexes and `EXPLAIN` evidence (`docs/sql-explain/`) |
| [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) | endpoints, headers, errors |
| [docs/KAFKA_ARCHITECTURE.md](docs/KAFKA_ARCHITECTURE.md) | outbox, topics, retries, dead letters |
| [docs/REDIS_IMPLEMENTATION.md](docs/REDIS_IMPLEMENTATION.md) | caching, limiter, degradation |
| [docs/SECURITY.md](docs/SECURITY.md) | threat model and controls |
| [docs/AI_SERVICE.md](docs/AI_SERVICE.md) | advisory service contract and privacy |
| [docs/DOCKER_AND_CICD.md](docs/DOCKER_AND_CICD.md) | images, Compose, pipeline |
| [docs/AWS_DEPLOYMENT.md](docs/AWS_DEPLOYMENT.md) | Terraform stack and gaps |
| [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md) | test pyramid and results |
| [docs/QA_AUDIT.md](docs/QA_AUDIT.md) | final audit, findings by severity, redesign verification |
| [docs/PROVENANCE.md](docs/PROVENANCE.md) | inherited, modified and new code |
| [docs/JAVA_AND_OOP.md](docs/JAVA_AND_OOP.md) | language and design notes |
| [docs/ENGINEERING_TRADEOFFS.md](docs/ENGINEERING_TRADEOFFS.md) | why each choice |
| [docs/INTERVIEW_PREPARATION.md](docs/INTERVIEW_PREPARATION.md) | 86 questions and answers |

## 28. Licence

MIT. See [LICENSE](LICENSE) for the copyright notice. Third-party notices are in [NOTICE](NOTICE); which parts are
inherited, modified or new is in [docs/PROVENANCE.md](docs/PROVENANCE.md).
