import io
from decimal import Decimal
from zipfile import ZipFile

import pytest
from pydantic import ValidationError
from pypdf import PdfWriter

from tenderlens.assessment import assess, check
from tenderlens.documents import Page, read_document
from tenderlens.extraction import ExtractionError, extract_llm
from tenderlens.models import CompanyProfile, Extraction, Requirement, Source, Status
from tenderlens.service import analyze


def requirement(kind="minimum", key="annual_turnover_eur", minimum=Decimal("500.01"), mandatory=True):
    return Requirement(description="Tender condition", kind=kind, key=key, minimum=minimum,
                       mandatory=mandatory, source=Source(filename="tender.txt", page=1, quote="Tender condition"))


def test_exact_financial_threshold():
    condition = requirement()
    profile = CompanyProfile(name="Aster", metrics={"annual_turnover_eur": "500.00"})
    assert check(condition, profile).status == Status.FAIL
    profile.metrics["annual_turnover_eur"] = Decimal("500.01")
    finding = check(condition, profile)
    assert finding.status == Status.PASS
    assert finding.profile_evidence == "metrics.annual_turnover_eur = 500.01"


def test_missing_document_and_optional_certification_are_distinct():
    doc = requirement(kind="document", key="Tax clearance", minimum=None)
    cert = requirement(kind="certification", key="ISO 9001", minimum=None, mandatory=False)
    profile = CompanyProfile(name="Aster")
    report = assess([doc, cert], profile, "llm", [])
    assert report.decision == "blocked"
    assert report.missing_documents == ["Tax clearance"]
    assert len(report.disqualification_risks) == 1
    profile.documents.append("tax clearance")
    report = assess([doc, cert], profile, "llm", [])
    assert report.decision == "prequalified"
    assert report.findings[1].status == Status.MISSING


def test_manual_conditions_require_review():
    manual = requirement(kind="manual", key=None, minimum=None)
    report = assess([manual], CompanyProfile(name="Aster"), "llm", [])
    assert report.decision == "review"
    assert report.findings[0].status == Status.REVIEW


def test_no_recognized_demo_requirements_never_prequalifies():
    report = analyze([Page("unlabelled.txt", 1, "This tender requires insurance.")], CompanyProfile(name="Aster"), "demo")
    assert report.decision == "review"
    assert not report.findings
    assert "No eligibility criteria" in report.warnings[-1]


def test_invalid_profiles_and_requirements_are_rejected():
    with pytest.raises(ValidationError):
        CompanyProfile(name="Aster", metrics={"annual_turnover_eur": "NaN"})
    with pytest.raises(ValidationError):
        CompanyProfile(name="Aster", documents=["  "])
    with pytest.raises(ValidationError):
        requirement(kind="minimum", minimum=None)
    with pytest.raises(ValidationError):
        requirement(kind="manual", key=None, minimum=Decimal(5))


def test_extract_llm_rejects_unverified_citation(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    output = Extraction(requirements=[requirement()])
    monkeypatch.setattr("tenderlens.extraction._request_extraction", lambda *_: output)
    page = Page("tender.txt", 1, "A different condition")
    with pytest.raises(ExtractionError, match="could not be verified"):
        extract_llm([page])


def test_extract_llm_accepts_grounded_structured_output(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    condition = requirement()
    output = Extraction(requirements=[condition, condition])
    monkeypatch.setattr("tenderlens.extraction._request_extraction", lambda *_: output)
    extracted, warnings = extract_llm([Page("tender.txt", 1, "The Tender\n condition applies.")])
    assert extracted == [condition]
    assert warnings == []


def test_missing_api_key_is_an_explicit_failure(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with pytest.raises(ExtractionError, match="OPENAI_API_KEY"):
        extract_llm([Page("tender.txt", 1, "Tender condition")])


def test_text_page_boundaries_are_retained():
    pages = read_document("tender.txt", b"First page\fSecond page")
    assert [(page.number, page.text) for page in pages] == [(1, "First page"), (2, "Second page")]


def test_docx_text_extraction():
    document = io.BytesIO()
    with ZipFile(document, "w") as archive:
        archive.writestr("word/document.xml", b'''<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Required document: Tax clearance</w:t></w:r></w:p></w:body></w:document>''')
    pages = read_document("tender.docx", document.getvalue())
    assert pages == [Page("tender.docx", 1, "Required document: Tax clearance")]


def test_blank_pdf_is_rejected_with_ocr_guidance():
    document = io.BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=200, height=200)
    writer.write(document)
    with pytest.raises(ValueError, match="run OCR first"):
        read_document("scanned.pdf", document.getvalue())


def test_unicode_evidence_and_duplicate_missing_documents():
    first = requirement(kind="document", key="ＩＳＯ 9001", minimum=None)
    second = requirement(kind="document", key="ISO 9001", minimum=None)
    profile = CompanyProfile(name="Aster")
    assert assess([first, second], profile, "llm", []).missing_documents == ["ＩＳＯ 9001"]
    profile.documents.append("ISO 9001")
    assert check(first, profile).status == Status.PASS


@pytest.mark.parametrize("evidence", [{"documents": ["---"]}, {"metrics": {" ": "100"}}])
def test_profile_requires_identifying_evidence(evidence):
    with pytest.raises(ValidationError):
        CompanyProfile(name="Aster", **evidence)
    with pytest.raises(ValidationError):
        requirement(kind="document", key="...", minimum=None)


def test_docx_manual_breaks_and_windows_filename():
    document = io.BytesIO()
    with ZipFile(document, "w") as archive:
        archive.writestr("word/document.xml", b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>First</w:t><w:tab/><w:t>column</w:t><w:br/><w:t>Second</w:t></w:r></w:p></w:body></w:document>')
    assert read_document(r"C:\tenders\review.docx", document.getvalue()) == [Page("review.docx", 1, "First\tcolumn\nSecond")]


def test_demo_parses_hyphenated_metric_key():
    profile = CompanyProfile(name="Aster", metrics={"years-in-business": 5})
    report = analyze([Page("tender.txt", 1, "Minimum years-in-business: 3")], profile, "demo")
    assert report.findings[0].status == Status.PASS


def test_malformed_demo_label_requires_manual_review():
    report = analyze([Page("tender.txt", 1, "Required document: ---")], CompanyProfile(name="Aster"), "demo")
    assert report.decision == "review"
    assert not report.findings
    assert any("Unusable condition identifier" in warning for warning in report.warnings)
