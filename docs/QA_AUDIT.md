# Final QA audit

Everything below was executed against the real stack (`scripts/up.ps1`, compose profile `ai`) unless stated otherwise. Numbers are measured, not estimated.

## Test results

| Suite | Result |
|---|---|
| Backend `./mvnw verify` | 63 unit/architecture + 66 integration (Testcontainers), 0 failures; JaCoCo 92.0 % instructions / 73.8 % branches; SpotBugs clean |
| Python AI service (pytest) | 27 passed |
| Frontend (Vitest) | 100 passed in 10 files; 90.3 % statements / 83.4 % branches; `tsc` clean; production build clean |
| Browser sweep (headless Edge, live API) | ~27 page/viewport combinations (customer, officer, manager; 1280, 820, 390 px; mobile drawer): 0 console errors, 0 failed `/v1` calls, 0 horizontal overflow |
| End-to-end UI claim | wizard filled, PDF attached, submitted: claim created, document stored, status FNOL, TRIAGE, ASSESSMENT |
| Live API probe (`audit_api.py`) | 53 of 54 checks pass; the one miss is an over-strict check (see L3) |
| Hostile-input fuzz | 238 requests, 0 responses of 5xx |
| AI endpoints | 25 of 25 distinct checks pass: key required, unknown fields refused, no decision or payout fields, every indicator and extracted field carries evidence, scans report `ocr-unavailable` rather than inventing text |
| Database | 5 Flyway migrations applied; 20 foreign keys; 11 consistency queries all 0 (orphans, settlement vs status, overlapping versions, stuck outbox); personal data encrypted at rest |
| actionlint, `docker compose config`, `terraform fmt` + `validate` | clean (Terraform was never planned or applied) |
| Load (`claimpilot_client.py load`, 8 workers) | 400 reads: 841 req/s, mean 9.2 ms, p50 8.2, p95 15.6, p99 31.4. Single laptop, Docker Desktop: indicative, not a capacity claim |

## Findings

### Fixed in this pass

| ID | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| H1 | HIGH | Claim wizard coverage list was empty: the policies list carries no `cover`, so claims could not be submitted from the UI | read each policy's detail | frontend regression test; live E2E |
| H2 | HIGH | `react-router` 6.x advisories (open redirect, ReDoS), no 6.x fix | upgraded to 7.18.7, `npm audit --omit=dev`: 0 vulnerabilities | all 90 frontend tests |
| M1 | MEDIUM | Redis down made every request about 600 ms slower (two client timeouts each), and the quote limiter did not limit | new `CircuitGate` breaker in front of Redis: skip it for 5 s after a failure, then probe. Live: about 7 ms per request, 20 of 30 burst requests got 429 | `CircuitGateTest` (4), `RedisOutageIT` asserts latency under 250 ms |
| M2 | MEDIUM | `datetime-local` defaults used UTC digits: wrong by the timezone offset (5.5 h in IST) | `toLocalInput`, policy-term validation | unit tests |
| L1 | LOW | FNOL with no `policyId` returned 404 instead of 400 | validation in `ClaimService.report` | `ClaimIT` |
| L2 | LOW | CI cleanup step had a shell `A && B || C` pitfall | `if` block | actionlint clean |

### Open

| ID | Severity | Finding | Why it is left |
|---|---|---|---|
| L3 | LOW | Uploaded file names keep `..` inside the object key (slashes become `_`) | not exploitable: S3 keys are flat and the key is server-built |
| L4 | LOW | Triage reasons show raw minor units ("claimed 7000000 is over ... 2500000") | wording only |
| L5 | LOW | Policies list omits `cover`, so the UI makes one detail call per row | N+1, fine at page size 20; fix is an API shape change |
| L6 | LOW | Admin renewals default to the UTC date | edge-of-day only |
| L7 | LOW (dev-only) | `npm audit` still lists test-runner and dev-server packages (vitest/esbuild/tinypool etc.) | not in the shipped bundle; fixing needs a major vitest upgrade |
| L8 | LOW | Redis eviction is still attempted while the breaker is open (costs one timeout) | deliberate: a missed eviction would leave a stale role |

No CRITICAL findings.

## Dark enterprise redesign (frontend only; backend untouched)

The interface was re-themed as one token-driven system (charcoal layers, orange and magenta accents, green/blue/amber status colours, violet dashed frame reserved for AI advisory content) and given a new identity: ClaimPilot logo mark, sidebar with active indicator and user section, role pill, Ctrl+K command palette (role-aware), animated number counters, pointer-following card light, page transitions, a slow aurora background (transform-only, off under reduced motion), donut and smooth-curve charts with unified tooltips, policy cards (card/table toggle, remembered), claim financial breakdown and assigned officer, and a quote premium composition. Every number still comes from the API; where it cannot, the page says so.

Verified by screenshot against the live stack, 32 page/viewport combinations (customer, officer, administrator; 1440, 1280, 820, 390 px; mobile drawer; sign-in; command palette): 0 console errors, 0 failed API calls, 0 horizontal overflow. Two defects only visible in a real browser were found and fixed: charts drew nothing because Recharts ignores custom wrapper components around `<defs>`, and a flat trend line vanished under a gradient stroke.

Limits: the quote form still prices on the server (the API has no pricing-preview endpoint, and the client must not invent premiums), so the breakdown is shown after a quote is created, not live while typing. Customer count, officer assignment/workload and document download remain unavailable from the API and are shown as such.

## Integrity audit (originality, security, code quality)

Method and results are in `docs/PROVENANCE.md` (who wrote what) and `NOTICE` (third-party licences). Security and quality scans run in this pass:

| Check | Result |
|---|---|
| Trivy over the whole repo (dependencies, secrets, Docker, Terraform), HIGH/CRITICAL/MEDIUM | 0 dependency vulnerabilities beyond two documented, justified suppressions in `.trivyignore`; 0 secrets; 6 Terraform findings, all deliberate defaults of the demo deployment (see below) |
| Hard-coded credentials | none: every secret is injected from an env file generated outside the repo, and Compose refuses to start without it. The only fixed values are the documented demo payment token and the demo sign-in against the mock identity provider |
| SQL injection | 136 SQL call sites reviewed: user values reach the database only as bind parameters; concatenated SQL is constant column lists, a whitelisted sort column, or integers |
| Telemetry / tracking / unexpected network calls | none. `opentelemetry-api` is present only as a dependency of FastAPI/Starlette; no SDK or exporter is installed, so it is inert |
| Sensitive data in logs | none found: log lines name fields (for example "no payout token") but never print values |
| Git history | not available (the folder is not a Git repository), so history could not be scanned; the working tree was |
| Duplicate code | no repeated 9-line blocks; one duplicated test helper consolidated |
| Dead code | two unused Java imports, an unused `Stat` component, unused CSS rules, and an unrendered notification-dot style removed; strict TypeScript (`noUnusedLocals`, `noUnusedParameters`) clean |
| Generated artefacts | removed a 692 MB Terraform provider cache, coverage reports and build output created during testing; `.gitignore` now excludes them (it previously did not exclude `node_modules`, `dist`, `.venv` or coverage) |

Terraform scanner findings, all in the demo defaults and all documented rather than hidden: plain-HTTP listener when no `certificate_arn` is given (HTTPS plus redirect is built in and switches on with the variable); internet-facing load balancer (it is the public API); unrestricted egress from the app security group (needed to reach AWS APIs without a NAT-less endpoint set); S3 default encryption uses AWS-managed keys rather than a customer-managed key; no VPC flow logs; RDS IAM authentication off. None was applied to any account.

## Gaps the product states openly (not hidden)

The UI shows a "Not available from the API" panel wherever the backend has no endpoint: customer count, officer assignment and workload, settlement-date filter, time-to-decision aggregate, document download, in-app notification inbox. None is replaced with dummy data.

## Not verifiable in this environment

- GitHub Actions workflow was linted, not executed.
- Terraform was validated only, nothing planned, applied or priced.
- Throughput numbers come from one laptop and say nothing about production capacity.
- The Chrome extension could not reach localhost, so browser checks used headless Edge over the DevTools protocol.
- `scripts/demo.sh` needs `jq` (not installed here); the Python client is the verified equivalent.
