import json
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from tenderlens.app import app
from tenderlens.models import Report
from tenderlens.storage import StorageError


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    with TestClient(app) as client:
        yield client


def test_sample_is_end_to_end_and_citations_match(client):
    response = client.post("/api/demo")
    assert response.status_code == 200
    result = response.json()
    assert result["report_id"] is None
    report = result["report"]
    assert report["decision"] == "blocked"
    assert report["company"] == "Aster Fleet Services Ltd"
    assert report["missing_documents"] == ["Tax clearance certificate"]
    assert len(report["findings"]) == 10
    assert len(report["disqualification_risks"]) == 3
    assert len([item for item in report["findings"] if item["status"] == "fail"]) == 1
    pages = (Path(__file__).parent.parent / "demo/tender.txt").read_text().split("\f")
    for finding in report["findings"]:
        source = finding["requirement"]["source"]
        assert source["quote"] in pages[source["page"] - 1]


def upload(client, body=b"Required document: Tax clearance", profile=None, filename="tender.txt", mode="demo"):
    if profile is None:
        profile = json.dumps({"name": "Aster", "documents": ["Tax clearance"]}).encode()
    return client.post("/api/analyze", data={"mode": mode}, files=[
        ("documents", (filename, body, "text/plain")),
        ("profile", ("profile.json", profile, "application/json")),
    ])


def test_upload_returns_company_evidence(client):
    response = upload(client)
    assert response.status_code == 200
    finding = response.json()["report"]["findings"][0]
    assert finding["status"] == "pass"
    assert finding["profile_evidence"] == "documents: Tax clearance"
    assert finding["requirement"]["source"]["quote"] == "Required document: Tax clearance"


def test_invalid_company_profile_returns_422(client):
    assert upload(client, profile=b"{").status_code == 422


def test_unsupported_upload_returns_422(client):
    assert upload(client, filename="tender.exe").status_code == 422


def test_llm_mode_without_key_does_not_silently_switch_to_demo(client):
    response = upload(client, mode="llm")
    assert response.status_code == 502
    assert "OPENAI_API_KEY" in response.json()["detail"]


def test_duplicate_file_names_are_rejected(client):
    response = client.post("/api/analyze", data={"mode": "demo"}, files=[
        ("documents", ("same.txt", b"one")), ("documents", ("same.txt", b"two")),
        ("profile", ("profile.json", b'{"name":"Aster"}')),
    ])
    assert response.status_code == 422
    assert "unique" in response.json()["detail"]


def test_database_error_is_explicit(client, monkeypatch):
    def unavailable(_):
        raise StorageError("could not save the report")
    monkeypatch.setattr("tenderlens.app.save_report", unavailable)
    assert client.post("/api/demo").status_code == 503


def test_persisted_report_can_be_retrieved(client, monkeypatch):
    saved = {}
    def save(report):
        report_id = uuid4()
        saved[report_id] = report
        return report_id
    monkeypatch.setattr("tenderlens.app.save_report", save)
    monkeypatch.setattr("tenderlens.app.load_report", saved.get)
    result = client.post("/api/demo").json()
    response = client.get(f"/api/reports/{result['report_id']}")
    assert response.status_code == 200
    assert Report.model_validate(response.json()) == Report.model_validate(result["report"])
    assert client.get(f"/api/reports/{uuid4()}").status_code == 404


def test_static_dashboard_and_template(client):
    assert "TenderLens" in client.get("/").text
    assert client.get("/api/profile-template").json()["name"] == "Aster Fleet Services Ltd"


def test_windows_upload_paths_cannot_duplicate_source_names(client):
    result = client.post("/api/analyze", data={"mode": "demo"}, files=[
        ("documents", (r"C:\tenders\same.txt", b"one")),
        ("documents", ("same.txt", b"two")),
        ("profile", ("profile.json", b'{"name":"Aster"}')),
    ])
    assert result.status_code == 422


def test_csv_download_requires_existing_report(client, monkeypatch):
    imported = client.post("/api/demo").json()["report"]
    monkeypatch.setattr("tenderlens.app.load_report", lambda _: Report.model_validate(imported))
    response = client.get(f"/api/reports/{uuid4()}/findings.csv")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    assert "Tax clearance certificate" in response.text
    monkeypatch.setattr("tenderlens.app.load_report", lambda _: None)
    assert client.get(f"/api/reports/{uuid4()}/findings.csv").status_code == 404
