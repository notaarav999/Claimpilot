# Advisory AI service (`ai-service/`)

A small FastAPI service. **It never decides anything.** It exists because document parsing and (later) model calls
are where Python is strongest, and where slow or flaky behaviour should stay out of the transactional Java core.

## Hard rules (enforced, not just promised)

1. *Advisory only.* Response models have no approve/reject/payout/decision fields; a test walks every response and the
   OpenAPI schema looking for them. Every response carries `advisory: true`, `generated_by`, and a disclaimer.
2. *Verified facts in, never raw PII.* The Java endpoint sends only claim number, coverage code, amount, two dates,
   document counts and (if present) the rule-based score. `ClaimFacts` is `extra="forbid"`, so extra fields are a 422.
   `AdvisoryIT` asserts no name, email, description, phone or token is ever sent.
3. *Distinguishable in the UI.* The frontend draws it in a dashed card with an "AI-generated · advisory only" tag, shows
   the disclaimer, never requests it automatically, and offers no action buttons inside it.
4. *Optional.* If it is off or slow (3 s timeout) the officer sees "advisory service is not running"; no other endpoint
   changes.
5. *No paid keys.* The only provider is `MockProvider`: deterministic templates over the facts. A real LLM would be a
   second `Provider` class, selected by `AI_PROVIDER`, and would still return the same envelope.

## Endpoints (all but `/health` need `X-API-Key`, compared in constant time; unconfigured ⇒ fail closed 503)

| Endpoint | Purpose |
|---|---|
| `POST /v1/claims/summary` | short summary + key points from the facts |
| `POST /v1/claims/risk-indicators` | transparent rules (late report, early in policy, near limit, round amount, documents missing, frequent claims, linked parties, high rule score); each indicator quotes its **evidence**; `attention: routine\|look-closer` is a reading-order hint only |
| `POST /v1/documents/extract` | PDF text layer / plain text → fields (`total_amount`, `invoice_number`, `document_date`, `provider`) each with confidence and the **snippet** it was read from; ≤5 MB; PDF/PNG/JPEG/text |

**OCR honesty:** scanned images need Tesseract, which is not bundled. They return `method: "ocr-unavailable"` with a
warning rather than invented text.

## Why not just do it in Java?

Honestly: the current rules could be Java. The service is justified by *document extraction* (the Python ecosystem —
pypdf now, Tesseract/layout models later) and by isolating model calls. It is deliberately small, and I would not add it
to a team that has no document-processing need.

## Run and test

```bash
cd ai-service && python -m venv .venv && .venv/Scripts/python -m pip install -r requirements-dev.txt
.venv/Scripts/python -m pytest --cov=app          # 27 tests, 99 %
AI_SERVICE_API_KEY=dev .venv/Scripts/python -m uvicorn app.main:app --port 8000
# in compose:  $env:COMPOSE_PROFILES='ai'; .\scripts\up.ps1
```
