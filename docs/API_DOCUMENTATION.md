# API documentation

The authoritative, always-current description is generated from the code:

* **OpenAPI 3 JSON:** `GET /v3/api-docs`   **Swagger UI:** `/swagger-ui.html` (disable with `CLAIMPILOT_API_DOCS=false`)
* The frontend's types are generated from it (`npm run api:types`), so a breaking change is a compile error there.
* `ApiDocsIT` asserts the document lists the real endpoints, the bearer scheme and the shared `Problem` error schema.

This page is the human guide: conventions, and what each endpoint is for.

## Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <JWT>`; issuer (and audience, if configured) validated. Role = `/v1/me`. |
| Money | integer **minor units** (paise) — never floats. |
| Time | ISO-8601 UTC instants. |
| Errors | RFC 9457 `application/problem+json`: `{type,title,status,detail,instance,code,correlationId}`. `code` is stable and safe to switch on. |
| Correlation | send `X-Correlation-Id` (or get one); it is echoed on every response, in every log line and in Kafka headers. Quote it in bug reports. |
| Idempotency | `Idempotency-Key` on bind, endorse, FNOL, approve. Replay → original response + `Idempotent-Replayed: true`; same key with a different body → 422; still running → 409. |
| Concurrency | `If-Match: <lockVersion>` on endorsements; stale → 412. |
| Lists | body is a plain JSON array. Paging metadata in headers: `X-Total-Count`, `X-Page`, `X-Page-Size`, `X-Total-Pages`, `Link` (`rel=next/prev`). Query: `page` (1-based), `size` (default/max 200), `sort`, `dir=asc|desc`. Unknown sort column → 400 (whitelist). Offsets beyond 10,000 → 400. |
| Rate limits | `POST /v1/quotes`: token bucket per subject (defaults 30/min, burst 10); exceeded → `429` + `Retry-After`. Shared across instances when Redis is on. |
| Size | request bodies over 256 KiB → 413. |

## Roles

`CUSTOMER` (anyone without a staff role) · `AGENT` · `ASSESSOR` · `MANAGER`. Customers see only their own
policies/quotes/claims (others are **404**, not 403, so existence is not leaked). Staff roles are assigned by managers.

## Endpoints

### Identity and staff
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/v1/me` | any | `{subject, role}` |
| GET | `/v1/staff` | manager | map subject → role |
| PUT | `/v1/staff/{subject}` | manager | body `{role}`; evicts the role cache entry |
| DELETE | `/v1/staff/{subject}` | manager | a manager cannot remove themselves |

### Products and quotes
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/v1/products`, `/v1/products/{id}`, `/v1/products/{id}/versions/{n}` | any | latest / pinned version (cached) |
| POST | `/v1/products` | manager | publishes version n+1; never edits |
| POST | `/v1/quotes` | any | prices with the latest version; response has the full step-by-step `premium.breakdown` |
| GET | `/v1/quotes`, `/v1/quotes/{id}` | owner/staff | filters: status, productId, min/maxTotalMinor, scope |
| POST | `/v1/quotes/{id}/bind` | owner | charges + issues the policy; **idempotent**; `201` |

### Policies and payments
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/v1/policies` | owner/staff | filters: status, productId, number, termEndFrom/To; `scope=all` for assessor/manager |
| GET | `/v1/policies/{id}?validAt=&asOf=` | owner/staff | **bitemporal**: cover on `validAt` as believed at `asOf` |
| GET | `/v1/policies/{id}/history` | owner/staff | all versions with valid and recorded ranges |
| POST | `/v1/policies/{id}/endorsements` | owner | change sum insured/riders/cancel; charges or **owes** a pro-rata refund; idempotent; `If-Match` |
| POST | `/v1/policies/{id}/payments` | owner | pay a renewal due |
| GET | `/v1/policies/{id}/payments`, `/v1/payments/{id}/receipt` | owner/staff | receipt is a PDF |
| GET | `/v1/policies/{id}/schedule` | owner/staff | presigned link to the schedule PDF |
| GET | `/v1/policies/{id}/renewals` | owner/staff | renewal history |

### Claims
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/v1/claims` | owner | FNOL; idempotent; returns presigned upload URLs; party identifiers are HMAC'd |
| GET | `/v1/claims` | owner/staff | filters: status, policyId, coverageCode, number (prefix), min/maxClaimedMinor, reportedFrom/To, lossFrom/To, stpEligible, minFraudScore (staff only → 403 for customers); sort: reportedAt, lossAt, claimedMinor, status, number, fraudScore (staff only) |
| GET | `/v1/claims/{id}` | owner/staff | documents, timeline, approvals, settlement |
| POST | `/v1/claims/{id}/documents/{docId}/upload-url` | owner | fresh presigned PUT |
| POST | `/v1/claims/{id}/documents/{docId}/uploaded` | owner | verifies the object exists; last required document triggers triage |
| POST | `/v1/claims/{id}/triage` | assessor/manager | run triage manually |
| POST | `/v1/claims/{id}/assess` | assessor/manager | `{outcome: APPROVE\|INVESTIGATE\|REJECT, assessedMinor, note}` |
| POST | `/v1/claims/{id}/approve` | assessor/manager | approval chain: no self/duplicate approval; over an assessor's limit needs a manager; over the manager limit needs two; `202` while waiting |
| POST | `/v1/claims/{id}/settle` | assessor/manager | pays once (lease + idempotent gateway key) |
| GET | `/v1/claims/{id}/advisory` | assessor/manager | **advisory AI** summary + indicators; 503 if the service is off. See [AI_SERVICE.md](AI_SERVICE.md) |

### Operations
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/v1/renewals/run?date=&async=` | manager | per business-date batch; same date twice → first result, `replayed:true`; `async=true` → 202 + `Location` |
| GET | `/v1/renewals/runs/{id}` | manager | progress/outcome of a run |
| GET | `/v1/refunds`, `/v1/refunds/{id}` | manager | refunds owed (status PENDING/DONE/FAILED/MANUAL) |
| POST | `/v1/refunds/{id}/retry` | manager | requeue a FAILED/MANUAL refund, optionally with a new token |

Management port (default 8081, not published by compose): `/actuator/health/{liveness,readiness}`, `/actuator/prometheus`.

## Trying it

```bash
python tools/claimpilot_client.py demo      # a real end-to-end run with assertions (Windows-friendly)
```
or open Swagger UI, press *Authorize*, and paste a token from the local identity provider
(`POST http://127.0.0.1:8941/claimpilot/token` with `Host: oauth:8080`, `grant_type=client_credentials`,
`client_id=<anyone>`).
