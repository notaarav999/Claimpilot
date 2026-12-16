# Security

## Threat model in one paragraph

An internet-facing API holding personal and financial data, with three kinds of caller (customers, staff, other
services). The main risks are: broken authorisation (seeing/changing someone else's policy or claim), double-spending
(repeated payments/payouts), data exposure (database copy, logs, URLs), abuse (quote scraping, large bodies), and
supply chain. The controls below map to those.

## Authentication and authorisation

* **OAuth2 resource server (JWT).** Signature via the issuer's JWKS; `iss` always validated; `aud` validated when
  `CLAIMPILOT_AUDIENCE` is set (`AudienceIT`: a token minted for another API is a 401). The decoder is created lazily,
  so the app starts even if the identity provider is briefly unreachable.
* **Role resolution** is server-side (`staff` table), never read from a token claim a customer could influence.
* **Object-level authorisation** is in the query itself (`holder_subject = ? OR agent_subject = ?`), and a miss is a
  **404**, so a stranger cannot even learn that an id exists.
* **Staff-only data:** fraud score/reasons and the fraud filters/sort return 403 to customers (`PaginationIT`).
* **Approval chain** (domain rule, unit-tested): no self-approval, no duplicate approver, authority limit per role per
  line of business, dual control above the manager limit.
* **Sort and filter inputs are whitelisted**; values are bound parameters (no string-built SQL anywhere with user input;
  `QueryBuilder` only concatenates fixed column names).

## Data protection

* **Field encryption (AES-256-GCM)** for holder name/email, autopay and payout tokens. Format
  `enc:v1:<keyId>:<base64url(iv‖ciphertext+tag)>`; 96-bit random IV; the **column label is authenticated data (AAD)**,
  so a value copied into another column fails to decrypt; keys are identified so **rotation** works (old values stay
  readable; new writes use `current-data-key-id`); legacy plaintext is read transparently and re-encrypted by a
  start-up backfill (compare-and-set, so it never overwrites a concurrent change). The app **refuses to start without
  a key** (no silent plaintext). Tests: `AesGcmFieldCipherTest`, `EncryptionIT`.
* **Identifiers for fraud linking** (phone, account, device) are stored only as keyed HMACs.
* **Secrets** are never in the repo: compose reads them from an env file generated outside the tree (mode 600);
  AWS uses Secrets Manager (RDS manages its own password). Redis keys use hashes, not subjects.
* **Logs:** structured JSON (ECS) with `correlationId`; bodies are not logged.

## Transport and browser protections

Headers on every response: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
`Permissions-Policy`, HSTS (when behind TLS, via `forward-headers-strategy`), and a strict CSP on `/v1/**`.
**CORS is deny-by-default**; only origins listed in `CLAIMPILOT_CORS_ORIGINS` are allowed (`SecurityIT`).
Request bodies > 256 KiB → 413; form posts capped at 64 KB.

## Operational endpoints

Actuator runs on a **separate management port** that compose does not publish and the load balancer does not route to,
so `/actuator/prometheus` and health details are not reachable from the internet. (The old behaviour — actuator on the
public port — is gone; `SecurityIT` asserts the public port now returns 401/403/404 for actuator.)

## Abuse and money safety

* Quote rate limiting (per subject; shared in Redis).
* Idempotency on every money-moving endpoint; replay and conflict semantics are tested (`ClaimIT`, `PolicyConcurrencyIT`).
* Settlement takes a lease and uses a deterministic gateway key per claim, so two racing approvals pay once.
* Refunds are durable (`refund_due`), retried with backoff, and surfaced when they fail — a failed refund is never lost.

## Advisory AI safety

The AI service cannot decide: its response schemas have no decision/payout fields (asserted in `test_service.py`), every
response is an *advisory envelope*, and the Java side sends only verified facts — never names, emails, descriptions,
phone numbers or tokens (`AdvisoryIT` asserts the exact field list). The service authenticates callers with a shared
API key (constant-time compare) and fails closed if no key is configured.

## Supply chain and CI

Trivy (filesystem + images, CRITICAL/HIGH), `npm audit`, SpotBugs, Dependabot (Maven, npm, pip, Actions, Docker,
Terraform), images pinned to exact tags, non-root containers. Two known Spring MVC CVEs have no fix on the 6.2 line;
they are suppressed in `.trivyignore` **with the reason** (the app has no server-side views or SSE).

## Known gaps (honest list)

* The local sign-in uses a mock identity provider (any identity). A real deployment needs OIDC authorisation-code+PKCE.
* No WAF, no DDoS protection, no per-IP rate limiting (only per-subject on quotes).
* Field encryption keys live in an env var / Secrets Manager, not an HSM/KMS envelope scheme; KMS-wrapped data keys are
  the next step.
* Token revocation is not checked between expiry (short-lived tokens are assumed).
* Terraform puts API tasks in public subnets (no NAT, see AWS_DEPLOYMENT) — acceptable for a demo, not for production.
