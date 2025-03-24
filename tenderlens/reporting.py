import csv
import io

from .models import Report


def spreadsheet_cell(value: str) -> str:
    if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r")):
        return "'" + value
    return value


def findings_csv(report: Report) -> str:
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["requirement", "mandatory", "status", "evidence", "filename", "page", "quote", "explanation"])
    for finding in report.findings:
        source = finding.requirement.source
        writer.writerow([
            spreadsheet_cell(finding.requirement.description), finding.requirement.mandatory,
            finding.status.value, spreadsheet_cell(finding.profile_evidence or ""),
            spreadsheet_cell(source.filename), source.page,
            spreadsheet_cell(source.quote), spreadsheet_cell(finding.explanation),
        ])
    return output.getvalue()
