import io

import pytest
from pypdf import PdfWriter

from app import extraction, risk
from app.models import ClaimFacts
from app.providers import MockProvider, get_provider

FACTS = dict(claim_number="CL-1", coverage_code="HOSPITALISATION", claimed_minor=1_234_500,
             loss_at="2026-11-30T10:00:00Z", reported_at="2026-12-01T10:00:00Z", description="Day-care procedure",
             documents_uploaded=1, documents_required=1)


def facts(**over):
    return ClaimFacts(**{**FACTS, **over})


# ---------- authentication ----------
def test_no_key_is_401_and_wrong_key_is_401(client):
    assert client.post("/v1/claims/summary", json=FACTS).status_code == 401
    assert client.post("/v1/claims/summary", json=FACTS, headers={"X-API-Key": "nope"}).status_code == 401


def test_unconfigured_service_fails_closed(client, monkeypatch):
    monkeypatch.delenv("AI_SERVICE_API_KEY")
    assert client.post("/v1/claims/summary", json=FACTS, headers={"X-API-Key": ""}).status_code == 503


def test_health_is_open_and_names_the_provider(client):
    assert client.get("/health").json() == {"status": "UP", "provider": "mock-provider-1"}


# ---------- advisory envelope ----------
def test_every_response_is_marked_advisory(client, auth):
    s = client.post("/v1/claims/summary", json=FACTS, headers=auth).json()
    r = client.post("/v1/claims/risk-indicators", json=FACTS, headers=auth).json()
    for body in (s, r):
        assert body["advisory"] is True
        assert body["generated_by"] == "mock-provider-1"
        assert "does not approve, reject or price" in body["disclaimer"]


def test_no_response_can_carry_a_decision(client, auth):
    forbidden = {"approve", "approved", "reject", "rejected", "decision", "payout", "payable", "amount_to_pay", "settle"}
    bodies = [client.post("/v1/claims/summary", json=FACTS, headers=auth).json(),
              client.post("/v1/claims/risk-indicators", json=FACTS, headers=auth).json()]

    def keys(o):
        if isinstance(o, dict):
            for k, v in o.items():
                yield k.lower()
                yield from keys(v)
        elif isinstance(o, list):
            for v in o:
                yield from keys(v)

    for b in bodies:
        assert not forbidden & set(keys(b))


def test_schema_has_no_decision_fields():
    from app.main import app
    schema = str(app.openapi()).lower()
    for word in ("payout", "amount_to_pay", "'decision'"):
        assert word not in schema


# ---------- summary ----------
def test_summary_is_deterministic_and_uses_only_given_facts(client, auth):
    a = client.post("/v1/claims/summary", json=FACTS, headers=auth).json()
    b = client.post("/v1/claims/summary", json=FACTS, headers=auth).json()
    assert a == b
    assert "₹12,345.00" in a["key_points"][0]
    assert "Hospitalisation" in a["key_points"][0]
    assert "1 of 1 required" in a["key_points"][2]


def test_summary_mentions_limit_prior_and_linked_claims():
    text, points = MockProvider().summarise(facts(coverage_limit_minor=2_000_000, prior_claims_90d=2, linked_claims=3))
    joined = " ".join(points)
    assert "62% of the coverage limit" in joined and "2 other claim" in joined and "3 claim(s) share" in joined


def test_unknown_fields_and_bad_values_are_rejected(client, auth):
    assert client.post("/v1/claims/summary", json={**FACTS, "approve": True}, headers=auth).status_code == 422
    assert client.post("/v1/claims/summary", json={**FACTS, "claimed_minor": 0}, headers=auth).status_code == 422
    assert client.post("/v1/claims/summary", json={**FACTS, "fraud_score": 2}, headers=auth).status_code == 422


def test_unknown_provider_is_refused():
    with pytest.raises(ValueError):
        get_provider("gpt-whatever")


# ---------- risk indicators ----------
def codes(f):
    return {i.code for i in risk.indicators_for(f)}


def test_clean_claim_has_a_single_info_note_and_routine_attention():
    r = risk.assess(facts(), "m")
    assert [i.code for i in r.indicators] == ["NONE_FOUND"]
    assert r.attention == "routine"


@pytest.mark.parametrize("over,code", [
    (dict(reported_at="2027-02-01T10:00:00Z"), "LATE_REPORT"),
    (dict(policy_start="2026-11-20T00:00:00Z"), "EARLY_IN_POLICY"),
    (dict(coverage_limit_minor=1_300_000), "NEAR_LIMIT"),
    (dict(claimed_minor=500_000), "ROUND_AMOUNT"),
    (dict(documents_uploaded=0), "DOCUMENTS_MISSING"),
    (dict(prior_claims_90d=2), "FREQUENT_CLAIMS"),
    (dict(linked_claims=1), "LINKED_PARTIES"),
    (dict(fraud_score=0.7), "HIGH_RULE_SCORE"),
])
def test_each_rule_fires_with_evidence(over, code):
    f = facts(**over)
    assert code in codes(f)
    ind = next(i for i in risk.indicators_for(f) if i.code == code)
    assert ind.evidence and ind.why_it_matters


def test_boundaries_do_not_fire():
    assert "LATE_REPORT" not in codes(facts(reported_at="2026-12-30T10:00:00Z"))   # 30 days exactly
    assert "NEAR_LIMIT" not in codes(facts(coverage_limit_minor=1_400_000))        # 85%
    assert "FREQUENT_CLAIMS" not in codes(facts(prior_claims_90d=1))
    assert "ROUND_AMOUNT" not in codes(facts(claimed_minor=1_234_500))


def test_linked_severity_scales_and_attention_follows_severity():
    assert next(i for i in risk.indicators_for(facts(linked_claims=3)) if i.code == "LINKED_PARTIES").severity == "high"
    assert risk.assess(facts(linked_claims=1), "m").attention == "look-closer"
    assert risk.assess(facts(documents_uploaded=0), "m").attention == "routine"  # low severity only


def test_unparseable_dates_do_not_crash():
    assert codes(facts(loss_at="yesterday", reported_at="today")) == {"NONE_FOUND"}


# ---------- extraction ----------
INVOICE_TEXT = """City Care Hospital
Invoice No: INV-2026/0042
Date: 2026-11-30
Consultation Rs. 2,500.00
Surgery Rs. 9,500
Grand Total: Rs. 12,000.00
"""


def make_text_pdf(text: str) -> bytes:
    safe = text.replace("(", "[").replace(")", "]").replace("\\", "/")
    lines = safe.split("\n")
    stream = "BT /F1 12 Tf 50 750 Td 14 TL " + " ".join(f"({ln}) Tj T*" for ln in lines) + " ET"
    objs = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def test_pdf_text_layer_is_read_and_fields_parsed(client, auth):
    pdf = make_text_pdf(INVOICE_TEXT)
    r = client.post("/v1/documents/extract", headers=auth, files={"file": ("bill.pdf", pdf, "application/pdf")})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["method"] == "pdf-text" and body["advisory"] is True
    by = {f["name"]: f for f in body["fields"]}
    assert by["total_amount"]["value"] == "12000.00"
    assert by["invoice_number"]["value"].startswith("INV-2026")
    assert by["document_date"]["value"] == "2026-11-30"
    assert "City Care Hospital" in by["provider"]["value"]
    assert all(f["snippet"] for f in body["fields"])  # every value shows where it came from


def test_plain_text_and_fallback_to_largest_amount():
    text, method, _ = extraction.extract_text(b"Pharmacy bill\nRs 120\nRs 4,500", "text/plain")
    f = {x.name: x for x in extraction.parse_fields(text)}
    assert method == "plain-text" and f["total_amount"].value == "4500" and f["total_amount"].confidence < 0.5


def test_images_report_ocr_unavailable_instead_of_inventing_text(client, auth):
    r = client.post("/v1/documents/extract", headers=auth, files={"file": ("x.png", b"\x89PNG....", "image/png")})
    assert r.status_code == 200
    assert r.json()["method"] == "ocr-unavailable" and r.json()["fields"] == [] and r.json()["warnings"]


def test_blank_pdf_is_flagged_as_probably_a_scan(client, auth):
    w = PdfWriter(); w.add_blank_page(100, 100); buf = io.BytesIO(); w.write(buf)
    r = client.post("/v1/documents/extract", headers=auth, files={"file": ("scan.pdf", buf.getvalue(), "application/pdf")})
    assert r.json()["method"] == "ocr-unavailable" and "no text layer" in r.json()["warnings"][0]


def test_upload_limits_and_types(client, auth):
    assert client.post("/v1/documents/extract", headers=auth, files={"file": ("a.exe", b"MZ", "application/x-msdownload")}).status_code == 415
    assert client.post("/v1/documents/extract", headers=auth, files={"file": ("e.pdf", b"", "application/pdf")}).status_code == 422
    assert client.post("/v1/documents/extract", headers=auth, files={"file": ("big.txt", b"x" * (5 * 1024 * 1024 + 1), "text/plain")}).status_code == 413
    assert client.post("/v1/documents/extract", headers=auth, files={"file": ("bad.pdf", b"not a pdf", "application/pdf")}).status_code == 422
    assert client.post("/v1/documents/extract", files={"file": ("a.txt", b"x", "text/plain")}).status_code == 401
