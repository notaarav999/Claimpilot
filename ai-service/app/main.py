"""ClaimPilot advisory AI service.

Why a separate Python service: document parsing and (eventually) model calls are where the Python ecosystem is strongest
and where the failure modes (slow, flaky, unbounded input) should stay out of the transactional Java core. The Java
system calls this service, never the reverse, and works fully without it.
"""
from __future__ import annotations

import hmac
import os
from functools import lru_cache

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from .extraction import extract_text, parse_fields
from .models import ClaimFacts, Extraction, RiskIndicators, Summary
from .providers import Provider, get_provider
from .risk import assess

MAX_UPLOAD = 5 * 1024 * 1024
ALLOWED = {"application/pdf", "text/plain", "image/png", "image/jpeg"}

app = FastAPI(title="ClaimPilot AI service", version="1.0.0",
              description="Advisory only. Never approves, rejects or prices a claim.")


@lru_cache
def provider() -> Provider:
    return get_provider(os.environ.get("AI_PROVIDER", "mock"))


def require_key(x_api_key: str | None = Header(default=None)) -> None:
    expected = os.environ.get("AI_SERVICE_API_KEY", "")
    if not expected:  # fail closed: a service with no configured key accepts nothing
        raise HTTPException(status_code=503, detail="AI_SERVICE_API_KEY is not configured")
    if x_api_key is None or not hmac.compare_digest(x_api_key.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="invalid or missing API key")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "UP", "provider": provider().name}


@app.post("/v1/claims/summary", response_model=Summary, dependencies=[Depends(require_key)])
def summarise(facts: ClaimFacts) -> Summary:
    text, points = provider().summarise(facts)
    return Summary(generated_by=provider().name, summary=text, key_points=points)


@app.post("/v1/claims/risk-indicators", response_model=RiskIndicators, dependencies=[Depends(require_key)])
def risk_indicators(facts: ClaimFacts) -> RiskIndicators:
    return assess(facts, provider().name)


@app.post("/v1/documents/extract", response_model=Extraction, dependencies=[Depends(require_key)])
async def extract(file: UploadFile = File(...)) -> Extraction:
    ctype = (file.content_type or "").split(";")[0].strip().lower()
    if ctype not in ALLOWED:
        raise HTTPException(status_code=415, detail=f"unsupported content type {ctype or 'unknown'}")
    data = await file.read(MAX_UPLOAD + 1)  # never buffer more than the limit plus one byte
    if len(data) > MAX_UPLOAD:
        raise HTTPException(status_code=413, detail="file larger than 5 MB")
    if not data:
        raise HTTPException(status_code=422, detail="empty file")
    try:
        text, method, warnings = extract_text(data, ctype)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    return Extraction(generated_by=provider().name, file_name=(file.filename or "upload")[:120], method=method,
                      text_chars=len(text), fields=parse_fields(text), warnings=warnings)


@app.exception_handler(Exception)
async def unexpected(_, exc: Exception) -> JSONResponse:  # never leak internals
    return JSONResponse(status_code=500, content={"detail": "internal error"})
