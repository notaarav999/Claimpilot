"""Document text extraction and field parsing.

PDFs with a text layer and plain text are read directly. Scanned images need OCR, which needs the Tesseract binary; it
is not bundled, so images report `ocr-unavailable` rather than inventing text. Parsed fields always carry the snippet
they came from and a confidence, because a regex match is a hint for a person to confirm, not a fact.
"""
from __future__ import annotations

import io
import re

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from .models import ExtractedField

AMOUNT = re.compile(r"(?:₹|Rs\.?|INR)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)", re.I)
TOTAL_LINE = re.compile(r"(?:grand\s+total|total\s+(?:amount|due|payable)?|net\s+payable)\D{0,12}?(?:₹|Rs\.?|INR)?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)", re.I)
DATE = re.compile(r"\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b")
INVOICE = re.compile(r"(?:invoice|bill|receipt)\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,})", re.I)
PROVIDER = re.compile(r"^(?:[A-Z][\w&.\- ]{2,}(?:hospital|clinic|diagnostics|pharmacy|nursing home|garage|motors|workshop))\b", re.I | re.M)


def extract_text(data: bytes, content_type: str) -> tuple[str, str, list[str]]:
    if content_type == "application/pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            text = "\n".join((page.extract_text() or "") for page in reader.pages)
        except (PyPdfError, ValueError, OSError) as e:
            raise ValueError(f"not a readable PDF: {e}") from e
        warn = [] if text.strip() else ["the PDF has no text layer (probably a scan); OCR is not available"]
        return text, "pdf-text" if text.strip() else "ocr-unavailable", warn
    if content_type == "text/plain":
        return data.decode("utf-8", errors="replace"), "plain-text", []
    return "", "ocr-unavailable", ["image OCR needs the Tesseract binary, which is not installed in this service"]


def _snippet(text: str, m: re.Match[str]) -> str:
    a, b = max(0, m.start() - 25), min(len(text), m.end() + 25)
    return " ".join(text[a:b].split())


def parse_fields(text: str) -> list[ExtractedField]:
    fields: list[ExtractedField] = []
    if (m := TOTAL_LINE.search(text)):
        fields.append(ExtractedField(name="total_amount", value=m.group(1).replace(",", ""), confidence=0.8, snippet=_snippet(text, m)))
    else:
        amounts = [(float(m.group(1).replace(",", "")), m) for m in AMOUNT.finditer(text)]
        if amounts:
            top, m = max(amounts, key=lambda x: x[0])
            fields.append(ExtractedField(name="total_amount", value=f"{top:.2f}".rstrip("0").rstrip("."), confidence=0.4, snippet=_snippet(text, m)))
    if (m := INVOICE.search(text)):
        fields.append(ExtractedField(name="invoice_number", value=m.group(1), confidence=0.85, snippet=_snippet(text, m)))
    if (m := DATE.search(text)):
        fields.append(ExtractedField(name="document_date", value=m.group(1), confidence=0.6, snippet=_snippet(text, m)))
    if (m := PROVIDER.search(text)):
        fields.append(ExtractedField(name="provider", value=m.group(0).strip(), confidence=0.5, snippet=_snippet(text, m)))
    return fields
