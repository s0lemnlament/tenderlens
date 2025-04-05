import csv
import io

from tenderlens.assessment import assess
from tenderlens.models import CompanyProfile, Requirement, Source
from tenderlens.reporting import findings_csv


def test_csv_escapes_formula_and_preserves_multiline_source():
    condition = Requirement(
        description="=1+1", mandatory=True, kind="document",
        key="Certificate", minimum=None,
        source=Source(filename="tender.txt", page=2, quote="Certificate, signed\nby supplier"),
    )
    report = assess([condition], CompanyProfile(name="Aster"), "llm", [])
    row, = list(csv.DictReader(io.StringIO(findings_csv(report))))
    assert row["requirement"] == "'=1+1"
    assert row["quote"] == "Certificate, signed\nby supplier"
    assert row["page"] == "2"
    assert row["status"] == "missing"
