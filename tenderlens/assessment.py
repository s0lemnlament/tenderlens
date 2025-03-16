from decimal import Decimal
import re
import unicodedata

from .models import CompanyProfile, Finding, Report, Requirement, Status


def normalized(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold()
    return re.sub(r"[^\w]+", " ", value).strip()


def check(requirement: Requirement, profile: CompanyProfile) -> Finding:
    if requirement.kind == "manual":
        return Finding(requirement=requirement, status=Status.REVIEW,
                       explanation="A reviewer must interpret this requirement.", profile_evidence=None)
    key = normalized(requirement.key or "")
    if requirement.kind == "minimum":
        matched = [(name, value) for name, value in profile.metrics.items() if normalized(name) == key]
        if not matched:
            return Finding(requirement=requirement, status=Status.MISSING,
                           explanation="The required company metric was not supplied.", profile_evidence=None)
        if len(matched) != 1:
            return Finding(requirement=requirement, status=Status.REVIEW,
                           explanation="Multiple profile metrics match the requested field.", profile_evidence=None)
        name, value = matched[0]
        threshold = requirement.minimum
        assert isinstance(threshold, Decimal)
        passed = value >= threshold
        return Finding(requirement=requirement, status=Status.PASS if passed else Status.FAIL,
                       explanation=f"Company value {value} {'meets' if passed else 'is below'} minimum {threshold}.",
                       profile_evidence=f"metrics.{name} = {value}")

    field = {"document": "documents", "certification": "certifications", "capability": "capabilities"}[requirement.kind]
    matched = next((value for value in getattr(profile, field) if normalized(value) == key), None)
    return Finding(requirement=requirement, status=Status.PASS if matched else Status.MISSING,
                   explanation="Evidence listed in the company profile." if matched else "No matching evidence in the company profile.",
                   profile_evidence=f"{field}: {matched}" if matched else None)


def assess(requirements: list[Requirement], profile: CompanyProfile, mode: str,
           warnings: list[str]) -> Report:
    findings = [check(requirement, profile) for requirement in requirements]
    unresolved = [finding for finding in findings if finding.requirement.mandatory and finding.status != Status.PASS]
    blockers = [finding for finding in unresolved if finding.status in {Status.FAIL, Status.MISSING}]
    missing_by_key = {}
    for finding in unresolved:
        if finding.requirement.kind == "document" and finding.status == Status.MISSING:
            key = finding.requirement.key
            assert key is not None
            missing_by_key.setdefault(normalized(key), key)
    missing = list(missing_by_key.values())
    decision = "blocked" if blockers else "review" if unresolved or warnings or not requirements else "prequalified"
    return Report(company=profile.name, extraction_mode=mode, decision=decision, findings=findings,
                  missing_documents=missing, disqualification_risks=[
                      f"{f.requirement.description}: {f.explanation}" for f in unresolved
                  ], warnings=warnings)
