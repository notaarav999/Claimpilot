# Provenance: who wrote what

ClaimPilot was **created by Kunal Kumar** (MIT, Copyright (c) 2026 Kunal Kumar; `LICENSE` is byte-for-byte the original). This repository is an extension of that project, not a from-scratch work. This page says exactly which parts are inherited, which are modified, and which are new, and how that was measured.

## How this was measured

The original archive (`claimpilot-main.zip`, as downloaded) was unpacked into a separate directory and compared file by file (SHA-256) and line by line (`difflib`) against the current tree, excluding generated folders (`node_modules`, `target`, `dist`, `.venv`, coverage). The repository has no `.git` directory, so there is no commit history to consult; the archive is the only baseline. Figures are therefore exact for "same as the archive", and are not a statement about who typed a line.

## Inventory

| Category | Files | Lines | What it is |
|---|---|---|---|
| **Inherited, unchanged** | 123 | about 5,700 of code and config | Most of the Spring Boot modular monolith: domain model (bitemporal policy history, claim state machine, rating engine, fraud graph), migrations V1 and V2, 22 original test classes' worth of tests, `LICENSE`, `.trivyignore`, `scripts/lib.sh`, `scripts/bench.sh` |
| **Inherited, modified** | 47 | about 4,250 original lines kept; about 1,490 lines added; about 220 removed | Controllers, services and repositories extended for paging/filtering/search, caching, security hardening, outbox correlation; `pom.xml`, `compose.yaml`, `application.yml`, `ci.yml`, `Dockerfile`, `README.md` (rewritten, original credit retained) |
| **New** | about 170 | about 9,600 lines of code, plus about 1,800 lines of documentation | See below |
| Removed from the original | 0 | | Nothing was deleted |

Nothing in the original's behaviour was removed; its 22 test classes still run and pass.

## New components (not in the original archive)

* **Frontend** (`frontend/`, all new): React 18 + TypeScript + Vite single-page app, design system (`styles.css`), role-based dashboards, claim wizard, policy cards, command palette, charts, and 100 Vitest tests. API types are generated from the backend's own OpenAPI document.
* **Python AI service** (`ai-service/`, all new): advisory summary, risk indicators and document-field extraction with a mock provider; 27 pytest tests.
* **Backend additions** (about 40 classes): refund durability and retry (`payment/`), Redis cache and token-bucket limiter with a circuit breaker (`shared/cache`, `quote/adapter/RedisBuckets`, `token-bucket.lua`), Kafka reliability and dead-letter monitor (`shared/kafka`), AES-GCM field encryption, JWT validation, request-size and correlation filters, OpenAPI config, retention job, shared query/paging helpers, AI-advisory endpoints; migrations V3 to V5; 16 new test classes.
* **Delivery and operations**: Terraform for AWS (`infra/terraform`, validated only, never applied), Prometheus alerts and Grafana dashboard (`ops/`), `scripts/up.ps1`, `tools/claimpilot_client.py` (demo and load client), `.github/dependabot.yml`, Maven Wrapper, `spotbugs-exclude.xml`.
* **Documentation**: 15 documents in `docs/`.

## Authorship of the new and modified work

The extensions were produced in an AI-assisted session (Claude Code) directed by the repository owner, who set the requirements and reviewed the results. They are not independently hand-written, and nothing here should be presented as a solo, from-scratch effort. The owner's contribution is the direction, selection, integration and verification; the original architecture and domain logic are Kunal Kumar's. Anyone presenting this project should be able to explain every component, and the table above is the honest starting point for that.

## Copied or third-party material found

| Item | Where | Status |
|---|---|---|
| Spring Batch job-repository schema | `V2__spring_batch.sql` | Copied from `spring-batch-core` (Apache-2.0) by the original author; the file says so in its first line. Attribution in `NOTICE`. |
| Maven Wrapper scripts | `mvnw`, `mvnw.cmd`, `.mvn/wrapper` | Apache-2.0, unmodified Apache headers retained. Not in the original archive (added so no global Maven is needed). |
| Claim that "trivy-action tags were hijacked in March 2026" | `ci.yml` comments (and one line of `INTERVIEW_PREPARATION.md`) | Written by the original author. It could not be verified offline; the commit pin itself is sound practice regardless. |
| Anything else | | A search of all first-party source for copyright, licence, SPDX, `@author`, "copied from", "adapted from" and Stack Overflow markers found nothing else, and a repeated-block scan found no duplicated 9-line blocks (only a few shared lines between two original services, and test helpers that were consolidated). This is evidence, not proof, of originality: it cannot detect paraphrased code. |

## Third-party licences

See `NOTICE`. Summary of what ships: frontend runtime packages are MIT, ISC or BSD-3-Clause; Python packages are MIT, BSD-3-Clause, Apache-2.0 or PSF; Java runtime libraries are overwhelmingly Apache-2.0, with MIT/BSD, and four weak-copyleft or dual-licensed families (logback, Jakarta, OpenPDF) noted in `NOTICE`. No GPL or AGPL component is linked into the application. Build-time tools (JaCoCo EPL-2.0, SpotBugs LGPL) are not distributed.
