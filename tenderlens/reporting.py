import csv
import io

from .models import Report


def findings_csv(report: Report) -> str:
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["requirement", "mandatory", "status", "evidence", "filename", "page", "quote", "explanation"])
    for finding in report.findings:
        source = finding.requirement.source
        writer.writerow([
            finding.requirement.description, finding.requirement.mandatory,
            finding.status.value, finding.profile_evidence or "", source.filename,
            source.page, source.quote, finding.explanation,
        ])
    return output.getvalue()
