import os
from pathlib import Path

import psycopg
import pytest

from tenderlens.documents import read_document
from tenderlens.models import CompanyProfile
from tenderlens.service import analyze
from tenderlens.storage import load_report, save_report


def test_postgres_roundtrip(monkeypatch):
    url = os.getenv("TENDERLENS_TEST_DATABASE_URL")
    if not url:
        pytest.skip("set TENDERLENS_TEST_DATABASE_URL to test PostgreSQL")
    monkeypatch.setenv("DATABASE_URL", url)
    demo = Path(__file__).parent.parent / "demo"
    profile = CompanyProfile.model_validate_json((demo / "profile.json").read_bytes())
    pages = read_document("tender.txt", (demo / "tender.txt").read_bytes())
    report = analyze(pages, profile, "demo")
    report_id = save_report(report)
    try:
        assert report_id is not None
        assert load_report(report_id) == report
    finally:
        if report_id:
            with psycopg.connect(url) as connection:
                connection.execute("DELETE FROM tender_reports WHERE id = %s", (report_id,))
