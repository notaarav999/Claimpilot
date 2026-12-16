"""Advisory risk indicators: transparent, deterministic rules over verified facts.

Each indicator quotes its evidence, so an officer can see why it fired instead of trusting a score. These deliberately
echo (and never replace) the Java triage rules: the Java system decides routing, this explains what is worth a look.
"""
from __future__ import annotations

from datetime import datetime

from .models import ClaimFacts, Indicator, RiskIndicators


def _parse(ts: str) -> datetime | None:
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def indicators_for(facts: ClaimFacts) -> list[Indicator]:
    out: list[Indicator] = []
    loss, reported = _parse(facts.loss_at), _parse(facts.reported_at)
    start = _parse(facts.policy_start) if facts.policy_start else None

    if loss and reported and reported >= loss:
        delay = (reported - loss).days
        if delay > 30:
            out.append(Indicator(code="LATE_REPORT", severity="medium", evidence=f"reported {delay} days after the loss",
                                 why_it_matters="Late reports are harder to verify and are more often disputed."))
    if loss and start and 0 <= (loss - start).days < 30:
        out.append(Indicator(code="EARLY_IN_POLICY", severity="medium",
                             evidence=f"loss {(loss - start).days} days after the policy started",
                             why_it_matters="Losses soon after purchase deserve a check that the condition did not pre-date cover."))
    if facts.coverage_limit_minor and facts.claimed_minor >= 0.9 * facts.coverage_limit_minor:
        out.append(Indicator(code="NEAR_LIMIT", severity="medium",
                             evidence=f"claim is {round(100 * facts.claimed_minor / facts.coverage_limit_minor)}% of the coverage limit",
                             why_it_matters="Claims that land just under a limit are a known pattern worth confirming against the bills."))
    if facts.claimed_minor >= 100_000 and facts.claimed_minor % 100_000 == 0:
        out.append(Indicator(code="ROUND_AMOUNT", severity="low", evidence="the claimed amount is an exact multiple of ₹1,000",
                             why_it_matters="Genuine itemised bills rarely add up to a round figure."))
    if facts.documents_required and facts.documents_uploaded < facts.documents_required:
        out.append(Indicator(code="DOCUMENTS_MISSING", severity="low",
                             evidence=f"{facts.documents_uploaded} of {facts.documents_required} required documents uploaded",
                             why_it_matters="The claim cannot be assessed against evidence yet."))
    if facts.prior_claims_90d >= 2:
        out.append(Indicator(code="FREQUENT_CLAIMS", severity="medium", evidence=f"{facts.prior_claims_90d} other claims in 90 days",
                             why_it_matters="Repeated claims in a short window can indicate a pattern."))
    if facts.linked_claims >= 1:
        sev = "high" if facts.linked_claims >= 3 else "medium"
        out.append(Indicator(code="LINKED_PARTIES", severity=sev, evidence=f"{facts.linked_claims} other claims share a phone, account or device",
                             why_it_matters="Shared identifiers across unrelated claims are the strongest fraud-ring signal the system has."))
    if facts.fraud_score is not None and facts.fraud_score >= 0.6:
        out.append(Indicator(code="HIGH_RULE_SCORE", severity="high", evidence=f"rule-based fraud score {facts.fraud_score:.2f}",
                             why_it_matters="The deterministic fraud rules already flagged this claim for investigation."))
    if not out:
        out.append(Indicator(code="NONE_FOUND", severity="info", evidence="no rule fired on the verified facts",
                             why_it_matters="Absence of indicators is not evidence of validity; normal assessment still applies."))
    return out


def assess(facts: ClaimFacts, generated_by: str) -> RiskIndicators:
    items = indicators_for(facts)
    look = any(i.severity in ("medium", "high") for i in items)
    return RiskIndicators(generated_by=generated_by, indicators=items, attention="look-closer" if look else "routine")
