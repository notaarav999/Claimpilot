"""Request/response models.

Design rule: nothing here can carry a decision. There is no `approve`, `reject`, `payout` or `amount_to_pay` field
anywhere, so no code path (and no future prompt change) can make this service decide a claim. Everything it returns is
wrapped in the Advisory envelope so a consumer cannot present model output as verified data by accident.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

DISCLAIMER = (
    "Generated automatically. Advisory only: it does not approve, reject or price a claim, and it may be wrong. "
    "A claims officer decides, using the verified record."
)


class Advisory(BaseModel):
    advisory: Literal[True] = True
    generated_by: str
    disclaimer: str = DISCLAIMER


class ClaimFacts(BaseModel):
    """What the Java system already knows and verified. Only these fields are ever read by the indicators."""

    model_config = ConfigDict(extra="forbid")

    claim_number: str = Field(max_length=40)
    coverage_code: str = Field(max_length=60)
    claimed_minor: int = Field(gt=0)
    coverage_limit_minor: int | None = Field(default=None, gt=0)
    sum_insured_minor: int | None = Field(default=None, gt=0)
    loss_at: str
    reported_at: str
    policy_start: str | None = None
    description: str = Field(default="", max_length=2000)
    documents_uploaded: int = Field(default=0, ge=0)
    documents_required: int = Field(default=0, ge=0)
    prior_claims_90d: int = Field(default=0, ge=0)
    linked_claims: int = Field(default=0, ge=0, description="other claims sharing a phone/account/device")
    fraud_score: float | None = Field(default=None, ge=0, le=1, description="the rule-based score computed in Java")


class Summary(Advisory):
    summary: str
    key_points: list[str]


Severity = Literal["info", "low", "medium", "high"]


class Indicator(BaseModel):
    code: str
    severity: Severity
    evidence: str = Field(description="the verified facts this indicator is based on")
    why_it_matters: str


class RiskIndicators(Advisory):
    indicators: list[Indicator]
    attention: Literal["routine", "look-closer"] = Field(
        description="only a hint about reading order; it never gates, blocks or decides anything"
    )


class ExtractedField(BaseModel):
    name: str
    value: str
    confidence: float = Field(ge=0, le=1)
    snippet: str = Field(description="the text the value was read from, so a person can check it")


class Extraction(Advisory):
    file_name: str
    method: Literal["pdf-text", "plain-text", "ocr-unavailable"]
    text_chars: int
    fields: list[ExtractedField]
    warnings: list[str] = []
