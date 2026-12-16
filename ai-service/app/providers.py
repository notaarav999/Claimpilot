"""Text-generation providers.

`MockProvider` is deterministic and offline: it composes the summary from the verified facts with templates. That keeps
the whole system free to run and makes every test exact. A real LLM provider would implement the same two methods and
be selected with AI_PROVIDER; it would be handed only ClaimFacts (never free-form customer data) and its output would
still travel in the Advisory envelope.
"""
from __future__ import annotations

from typing import Protocol

from .models import ClaimFacts


def rupees(minor: int) -> str:
    return f"₹{minor / 100:,.2f}"


class Provider(Protocol):
    name: str

    def summarise(self, facts: ClaimFacts) -> tuple[str, list[str]]: ...


class MockProvider:
    name = "mock-provider-1"

    def summarise(self, facts: ClaimFacts) -> tuple[str, list[str]]:
        points = [
            f"Claimed {rupees(facts.claimed_minor)} under {facts.coverage_code.replace('_', ' ').title()}.",
            f"Loss on {facts.loss_at[:10]}, reported {facts.reported_at[:10]}.",
            f"Documents: {facts.documents_uploaded} of {facts.documents_required} required uploaded.",
        ]
        if facts.coverage_limit_minor:
            pct = round(100 * facts.claimed_minor / facts.coverage_limit_minor)
            points.append(f"This is {pct}% of the coverage limit ({rupees(facts.coverage_limit_minor)}).")
        if facts.prior_claims_90d:
            points.append(f"{facts.prior_claims_90d} other claim(s) on this policy in the last 90 days.")
        if facts.linked_claims:
            points.append(f"{facts.linked_claims} claim(s) share contact or payment details with this one.")
        desc = " ".join(facts.description.split())
        said = f' The claimant describes: "{desc[:200]}".' if desc else ""
        text = f"Claim {facts.claim_number}: {points[0]} {points[1]}{said}"
        return text, points


def get_provider(name: str) -> Provider:
    if name == "mock":
        return MockProvider()
    raise ValueError(f"unknown AI_PROVIDER '{name}' (only 'mock' ships; add a provider class to use another)")
